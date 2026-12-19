# SPDX-License-Identifier: AGPL-3.0-or-later
"""A time limit for every job, held by the compute manager (M24.17, ADR-345), against a stand-in
Docker daemon and the fake API: the claim names the job's limit; the manager counts it from the
claim on its own clock and, a grace period past it, ends the container and, for any job but a
solve, its downloads and uploads, whether or not the API asked the job to stop; and it reports
the try as stopped, or as the limit's failure where the API will not take that, never as a
container that ended without its outcome, which the API tries again."""

from collections.abc import Callable
from typing import Any

import pytest

from clearfea_worker.manager.containers import (
    CLAIM_LABEL,
    JOB_VARIABLE,
    LIMIT_LABEL,
    container_spec,
    decode_job,
    limit_of,
    without_limit,
)
from clearfea_worker.manager.docker import DockerError
from clearfea_worker.manager.manager import Manager, _Clocks
from clearfea_worker.manager.messages import JobOutcome

from .fake_api import FakeApi
from .test_manager import (
    LIGHT_1,
    Clock,
    FakeDocker,
    a_job,
    claims,
    manager_settings,
    outcomes,
    started,
)
from .test_manager_relay import MESH_RESULT, outcome_lines, pipes_ignored, running

__all__ = ["pipes_ignored"]

#: The grace the tests' managers give: the manager's default.
GRACE = 60.0


def an_import(api: FakeApi, job_id: str = "i1", limit: int | None = 600) -> None:
    api.enqueue(
        job_id,
        "import",
        downloads={"model.step": b"ISO-10303-21;" * 1000},
        uploads=("topology.json", "display.bin"),
        stop_after_seconds=limit,
    )


def a_mesh(api: FakeApi, job_id: str = "m1", limit: int | None = 900) -> None:
    api.enqueue(
        job_id,
        "mesh",
        downloads={"model.step": b"ISO-10303-21;" * 1000, "topology.json": b"{}"},
        uploads=("mesh.bin", "display.bin"),
        stop_after_seconds=limit,
    )


# The claim -------------------------------------------------------------------------------------


def test_a_claim_asks_for_the_limit_and_the_job_container_is_not_told_it() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api)
        manager, _ = started(api, docker)
        running(manager, docker, "i1")
        assert all(body.get("limits") is True for body in claims(api))
        record = docker.jobs()["i1"]
        env = dict(item.split("=", 1) for item in record["Config"]["Env"])
        # The limit is the manager's to hold: the job reads its claim as it did before, and so
        # does a manager from before M24.17 that finds the container after a rollback.
        for encoded in (env[JOB_VARIABLE], record["Labels"][CLAIM_LABEL]):
            claim = decode_job(encoded)
            assert claim.stop_after_seconds is None
            assert "stopAfterSeconds" not in claim.model_dump(by_alias=True, exclude_unset=True)
        assert record["Labels"][LIMIT_LABEL] == "600"
        assert manager.slots[1].relay is not None
        assert manager.slots[1].relay.limit == 600


def test_a_claim_without_a_limit_gives_a_container_without_the_label() -> None:
    job = a_job("n1", "noop")
    api_settings = manager_settings(FakeApi())
    spec = container_spec(api_settings, LIGHT_1, job, "sha256:" + "a" * 64, 8)
    assert LIMIT_LABEL not in spec["Labels"]
    assert without_limit(job) is job


@pytest.mark.parametrize(
    ("label", "limit"),
    [("600", 600.0), ("0", None), ("-5", None), ("soon", None), ("inf", None), ("nan", None)],
)
def test_a_limit_label_that_is_not_seconds_above_zero_is_no_limit(
    label: str, limit: float | None
) -> None:
    assert limit_of({LIMIT_LABEL: label}) == limit
    assert limit_of({}) is None


# The container ---------------------------------------------------------------------------------


def test_a_job_still_running_the_grace_past_its_limit_is_killed_whatever_the_api_answers() -> None:
    # The API answers every heartbeat "continue": it is behind, or wrong, or the limit was
    # lowered after the claim. The manager counts from the claim itself.
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=600)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "i1")
        clock.now += 600 + GRACE - 1
        manager.tick()
        assert docker.signals == []
        clock.now += 1
        manager.tick()
        assert docker.signals == [(container, "SIGKILL")]
        manager.tick()
    [(job_id, body)] = outcomes(api)
    # Stopped, which the API records as the limit's: never container_exited, which it would try
    # again up to three times, each holding the slot for the limit again.
    assert (job_id, body["status"]) == ("i1", "stopped")
    # What ran: from the first download to the kill.
    assert body["metering"]["billableMs"] == 660000
    assert docker.jobs() == {} and docker.volumes == set()


def test_a_kill_that_docker_does_not_take_is_asked_again_at_the_next_look() -> None:
    # Docker answers the kill with an error once (a daemon under load answers late or not at
    # all): the container is still held to its limit, not left to the manager's 13-hour ceiling.
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=600)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "i1")
        kill, refusals = docker.kill, [1]

        def refused_once(found: str, signal: str = "SIGKILL") -> None:
            if refusals:
                refusals.pop()
                raise DockerError("Docker answered 500 on POST /containers/kill", 500)
            kill(found, signal)

        docker.kill = refused_once  # type: ignore[method-assign]
        clock.now += 600 + GRACE
        with pytest.raises(DockerError):
            manager.tick()
        assert docker.signals == []
        clock.now += 2
        manager.tick()
        assert docker.signals == [(container, "SIGKILL")]
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"


def test_a_job_the_api_asks_to_stop_at_its_limit_is_killed_a_grace_after_the_limit() -> None:
    # The API's answer came 5 s past the limit (one heartbeat): the kill is still the grace after
    # the limit, not the grace after the answer.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh(api, limit=900)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "m1")
        clock.now += 905
        api.heartbeat_action = "stop"
        manager.tick()
        assert docker.signals == [(container, "SIGTERM")]
        clock.now += GRACE - 5
        manager.tick()
        assert docker.signals == [(container, "SIGTERM"), (container, "SIGKILL")]
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"
    assert body["metering"]["billableMs"] == 960000


def test_a_job_that_stops_when_asked_at_its_limit_is_reported_stopped() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=600)
        manager, clock = started(api, docker)
        container = running(manager, docker, "i1")
        docker.on_sigterm = lambda c: docker.finish(c, JobOutcome(status="stopped"), {}, code=0)
        clock.now += 600
        api.heartbeat_action = "stop"
        manager.tick()
        assert docker.signals == [(container, "SIGTERM")]
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"
    assert not any(api.uploads.values())


def test_a_try_ended_past_its_limit_is_the_limits_failure_where_the_api_refuses_a_stop() -> None:
    # The API would not take "stopped" (it asked nothing and does not find the job at its
    # limit): the manager says whose the failure is itself.
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=600)
        api.stop_not_asked = True
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        running(manager, docker, "i1")
        clock.now += 600 + GRACE
        manager.tick()
        manager.tick()
    [(_, refused), (_, body)] = outcomes(api)
    assert refused["status"] == "stopped"
    assert (body["status"], body["failureCategory"], body["failureCause"]) == (
        "failed",
        "user_fault",
        "time_limit",
    )
    assert body["metering"]["billableMs"] == 660000
    # With words of its own: the API puts its own to a job it finds at its limit, and where its
    # clock disagrees these are what the owner reads.
    assert "time limit of 600 s" in body["failureMessage"]


def test_a_failure_the_job_wrote_before_it_was_ended_at_its_limit_is_not_its_outcome() -> None:
    # The job ignores the stop, writes that it failed through a fault of the machine and waits
    # to be killed. What the manager did is what it reports.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh(api, limit=900)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "m1")
        said = JobOutcome(
            status="failed", category="platform_fault", cause="container_exited", message="x"
        )
        docker.say(container, *outcome_lines(said))
        clock.now += 900 + GRACE
        manager.tick()
        assert docker.signals == [(container, "SIGKILL")]
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"


def test_a_try_ended_late_for_its_limit_counts_the_limit_and_the_grace_at_most() -> None:
    # A mesh that cannot stop, found by a manager that starts an hour after its claim: it is
    # ended at once, and the hour nobody held it to its limit is not its owner's time.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh(api, limit=900)
        first, _ = started(api, docker)
        running(first, docker, "m1")
        clock = Clock()
        created = 1792663199.0
        second = Manager(
            manager_settings(api, stop_grace_seconds=GRACE),
            docker,  # type: ignore[arg-type]
            clocks=_Clocks(clock, lambda: created + 3600 + clock.now - 1000.0),
            background=lambda work: work(),
        )
        docker.wall = second.clocks.wall
        second.start()
        second.tick()
        second.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"
    assert body["metering"]["billableMs"] == (900 + GRACE) * 1000


def test_a_solve_is_held_to_its_runs_stop_limit_from_the_claim_too() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve", uploads=("solver.log",), stop_after_seconds=30)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "s1")
        clock.now += 30 + GRACE
        manager.tick()
        assert docker.signals == [(container, "SIGKILL")]
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"


def test_a_job_without_a_limit_runs_on_under_the_managers_ceiling() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=None)
        manager, clock = started(api, docker)
        running(manager, docker, "i1")
        clock.now += 12 * 3600
        manager.tick()
        assert docker.signals == []
        assert outcomes(api) == []


# Its downloads and uploads ---------------------------------------------------------------------


def late(manager: Manager, clock: Clock, seconds: float) -> None:
    """Has the try's transfers begin ``seconds`` after its claim."""

    def background(work: Callable[[], None]) -> None:
        clock.now += seconds
        work()

    manager.background = background


def test_downloads_that_begin_past_the_limit_and_the_grace_are_not_made() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=600)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        late(manager, clock, 600 + GRACE)
        manager.tick()
        # Never started, and nothing of the file written into it.
        assert docker.signals == []
        assert docker.jobs() == {} and docker.volumes == set()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"


@pytest.mark.usefixtures("pipes_ignored")
def test_a_download_is_ended_in_its_middle_once_the_limit_and_the_grace_have_passed() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=600)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        # The limit passes while the file is being written into the container.
        writes: list[int] = []
        put = docker.put_archive

        def slow(container: str, path: str, tar: Any, length: int) -> None:
            writes.append(length)
            if len(writes) == 2:  # the folders first, then model.step
                clock.now += 600 + GRACE
            put(container, path, tar, length)

        docker.put_archive = slow  # type: ignore[method-assign]
        manager.tick()
        assert len(writes) == 2
        assert docker.jobs() == {}
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"


@pytest.mark.usefixtures("pipes_ignored")
def test_uploads_are_ended_the_grace_past_the_limit_and_the_try_is_the_limits() -> None:
    # The job ended inside its limit, but its outputs are as long as it made them: the uploads
    # are inside the limit and the grace too, and a try they are ended for is the limit's, not a
    # failed transfer.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh(api, limit=900)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "m1")
        clock.now += 899
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m" * 100}
        )
        clock.now += GRACE + 1
        manager.tick()
    assert not any(api.uploads.values())
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"


def test_a_job_that_ended_inside_its_limit_uploads_inside_the_grace_and_succeeds() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh(api, limit=900)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "m1")
        clock.now += 899
        docker.finish(
            container,
            JobOutcome(status="succeeded", result=MESH_RESULT),
            {"mesh.bin": b"m" * 100, "display.bin": b"d"},
        )
        # The API asks it to stop meanwhile; its work is done, so its result stands.
        api.heartbeat_action = "stop"
        clock.now += GRACE - 1
        manager.tick()
    assert api.uploads[("m1", "mesh.bin")] == b"m" * 100
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded"


def test_a_solves_results_are_uploaded_past_its_stop_limit_as_they_always_were() -> None:
    # A solve's limit is its run's stop limit, which may be 30 s: one that ended inside it
    # uploads its results under the manager's ceiling, as before M24.17.
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve", uploads=("results.frd",), stop_after_seconds=30)
        manager, clock = started(api, docker, stop_grace_seconds=GRACE)
        container = running(manager, docker, "s1")
        clock.now += 29
        docker.finish(
            container, JobOutcome(status="succeeded", result={}), {"results.frd": b"r" * 100}
        )
        clock.now += GRACE + 600
        manager.tick()
    assert api.uploads[("s1", "results.frd")] == b"r" * 100
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded"


# A restart, and an API from before ---------------------------------------------------------------


def test_a_restarted_manager_holds_a_job_to_the_limit_on_its_containers_label() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        an_import(api, limit=600)
        first, _ = started(api, docker)
        container = running(first, docker, "i1")
        clock = Clock()
        # A new manager, 500 s after the container was created (Docker's clock: 09:59:59).
        created = 1792663199.0
        second = Manager(
            manager_settings(api, stop_grace_seconds=GRACE),
            docker,  # type: ignore[arg-type]
            clocks=_Clocks(clock, lambda: created + 500 + clock.now - 1000.0),
            background=lambda work: work(),
        )
        second.start()
        relay = second.slots[1].relay
        assert relay is not None and (relay.limit, relay.claimed) == (600, created)
        clock.now += 100 + GRACE - 1
        second.tick()
        assert docker.signals == []
        clock.now += 1
        second.tick()
        assert docker.signals == [(container, "SIGKILL")]
        second.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"


def test_an_api_from_before_the_limits_is_claimed_from_without_them_and_asked_again(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.before_limits = True
        an_import(api, limit=600)
        manager, clock = started(api, docker)
        running(manager, docker, "i1")
        # Refused with the question, taken without: the job runs, with no limit to hold.
        asked = [body.get("limits") for body in claims(api)]
        assert asked[:2] == [True, None]
        assert "before M24.17" in caplog.text
        relay = manager.slots[1].relay
        assert relay is not None and relay.limit is None
        assert LIMIT_LABEL not in docker.jobs()["i1"]["Labels"]
        # Until the next check-in the slots do not ask again; after it they do, so an API that
        # is deployed again gives its limits within a check-in's interval.
        before = len(claims(api))
        clock.now += 20
        manager.tick()
        assert all(body.get("limits") is None for body in claims(api)[before:])
        api.before_limits = False
        clock.now += 30
        before = len(claims(api))
        manager.tick()
        assert claims(api)[before:] and all(
            body.get("limits") is True for body in claims(api)[before:]
        )
