# SPDX-License-Identifier: AGPL-3.0-or-later
"""A job whose files and messages the compute manager relays (M24.15, ADR-337), against a stand-in
Docker daemon and the fake API: the job container has no network and no credential, so the
manager writes its downloads into it, reads its messages, sends its heartbeats, passes a stop on,
uploads its outputs and reports its outcome with the time it measured itself."""

import io
import json
import os
import signal
import subprocess
import sys
import tarfile
import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.jobs import (
    LOG_CHUNK_CHARS,
    LOG_CUT_NOTE,
    LOG_STREAM_CHARS,
    JobContext,
    JobFailure,
)
from clearfea_worker.manager import messages
from clearfea_worker.manager.archive import (
    FileTar,
    OutputRefused,
    folders_tar,
    one_output,
    outputs,
    plain_name,
)
from clearfea_worker.manager.containers import (
    CLAIM_LABEL,
    JOB_LABEL,
    JOB_VARIABLE,
    container_spec,
    decode_job,
    encode_job,
    without_links,
)
from clearfea_worker.manager.docker import frame_time
from clearfea_worker.manager.manager import Manager, _Clocks
from clearfea_worker.manager.messages import (
    JOB_IO,
    LINE_CUT_NOTE,
    MAX_LINE_BYTES,
    RELAYED,
    JobOutcome,
    OutputReader,
    log_lines,
    outcome_lines,
    stage_line,
)
from clearfea_worker.manager.relay import TRANSFER_REASON_CHARS, LogCursor, transfer_words
from clearfea_worker.runner import run_relayed_job

from .fake_api import FakeApi
from .test_manager import (
    FRAME,
    LIGHT_1,
    STANDARD_1,
    Clock,
    FakeDocker,
    a_job,
    claims,
    manager_settings,
    outcomes,
    started,
)

MESH_RESULT = {"nodes": 10, "elements": 4}


def heartbeats(api: FakeApi, job_id: str | None = None) -> list[dict[str, Any]]:
    return [
        body
        for path, body in api.calls
        if path.endswith("/heartbeat") and (job_id is None or path.split("/")[3] == job_id)
    ]


def a_mesh_job(api: FakeApi, job_id: str = "m1") -> None:
    api.enqueue(
        job_id,
        "mesh",
        downloads={"model.step": b"ISO-10303-21;" * 1000, "topology.json": b"{}"},
        uploads=("mesh.bin", "display.bin"),
    )


def running(manager: Manager, docker: FakeDocker, job_id: str) -> str:
    """Ticks once, which claims, fills and starts the job's container; returns the container."""
    manager.tick()
    docker.wall = manager.clocks.wall
    record = docker.jobs()[job_id]
    assert record["State"]["Status"] == "running"
    return str(record["Id"])


# Files in and out ------------------------------------------------------------------------------


def test_a_jobs_downloads_are_written_into_its_container_before_it_starts() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker)
        running(manager, docker, "m1")
        record = docker.jobs()["m1"]
    # Three writes, the folders and one per download, each while the container was created and
    # not started; every entry owned by the job's user.
    assert record["Writes"] == ["created", "created", "created"]
    files = record["Files"]
    assert set(files) == {"inputs", "outputs", "inputs/model.step", "inputs/topology.json"}
    assert {(uid, gid) for uid, gid, _, _ in files.values()} == {(10001, 10001)}
    assert files["inputs/model.step"][3] == b"ISO-10303-21;" * 1000
    assert files["inputs/topology.json"][3] == b"{}"
    assert files["inputs"][2] == files["outputs"][2] == 0o755
    # The first heartbeat, before any download, moved the job to running.
    assert heartbeats(api)[0]["stage"] == "downloading"


def test_its_outputs_go_to_the_claims_links_once_its_container_has_ended() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        manager.tick()
        assert docker.archive_reads == []
        outcome = JobOutcome(status="succeeded", result=MESH_RESULT)
        docker.finish(container, outcome, {"mesh.bin": b"mesh" * 5000, "display.bin": b"d"})
        manager.tick()
    assert api.uploads == {("m1", "mesh.bin"): b"mesh" * 5000, ("m1", "display.bin"): b"d"}
    # Read once, from the ended container.
    assert docker.archive_reads == [("/scratch/outputs", "exited")]
    [(job_id, body)] = outcomes(api)
    assert (job_id, body["status"], body["result"]) == ("m1", "succeeded", MESH_RESULT)
    assert body["workerId"] == "vps1-light-1"
    assert docker.jobs() == {} and docker.volumes == set()


def test_an_output_the_job_did_not_leave_is_not_asked_for() -> None:
    # A failed mesh leaves nothing to upload; its failure is reported as the job said.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        failed = JobOutcome(
            status="failed",
            category="user_fault",
            cause="mesh_failed",
            message="The mesh could not be made.",
        )
        docker.finish(container, failed)
        manager.tick()
    assert api.uploads == {}
    [(_, body)] = outcomes(api)
    assert (body["failureCategory"], body["failureCause"], body["failureMessage"]) == (
        "user_fault",
        "mesh_failed",
        "The mesh could not be made.",
    )


@pytest.mark.parametrize(
    ("name", "entry", "words"),
    [
        ("display.bin", ("symlink", "/etc/shadow"), "'display.bin' is a link"),
        ("mesh.bin", ("hardlink", "outputs/display.bin"), "'mesh.bin' is a second name"),
        ("mesh.bin", ("fifo", ""), "'mesh.bin' is a named pipe"),
        ("mesh.bin", ("folder", ""), "'mesh.bin' is a folder"),
        ("passwd", b"root:x:0:0", "left 'passwd' in outputs, which is not a file it uploads"),
    ],
)
def test_an_output_that_is_not_a_regular_file_at_a_listed_name_fails_the_try(
    name: str, entry: Any, words: str
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        outcome = JobOutcome(status="succeeded", result=MESH_RESULT)
        docker.finish(container, outcome, {name: entry})
        manager.tick()
    assert api.uploads == {}
    [(_, body)] = outcomes(api)
    assert (body["status"], body["failureCategory"], body["failureCause"]) == (
        "failed",
        "platform_fault",
        "output_refused",
    )
    assert words in body["failureMessage"]
    assert "not in your setup" in body["failureMessage"]


def test_an_upload_that_fails_is_tried_again_from_the_file_read_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("clearfea_worker.api.TRANSFER_RETRY_PAUSES", (0.0, 0.0))
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.transfer_failures["mesh.bin"] = 1
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m" * 9}
        )
        manager.tick()
    assert api.uploads == {("m1", "mesh.bin"): b"m" * 9}
    assert docker.archive_reads == [
        ("/scratch/outputs", "exited"),
        ("/scratch/outputs/mesh.bin", "exited"),
    ]
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded"


def test_an_upload_that_keeps_failing_fails_the_try_as_a_transfer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("clearfea_worker.api.TRANSFER_RETRY_PAUSES", (0.0, 0.0))
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.transfer_failures["mesh.bin"] = 3
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        manager.tick()
    [(_, body)] = outcomes(api)
    assert (body["failureCategory"], body["failureCause"]) == ("platform_fault", "transfer_failed")
    # Its words say which output and what failed (M24.43), and hold no link: an upload link may
    # carry the signature that writes the file.
    words = body["failureMessage"]
    assert "mesh.bin" in words and "answered 500" in words and "Network connection lost" in words
    assert "://" not in words and api.url not in words
    assert words.endswith("run it again, and report it if it fails the same way.")


def test_a_failed_uploads_words_hold_no_link_and_are_kept_short() -> None:
    signed = (
        "https://account.r2.example/bucket/runs/r1/results.frd?X-Amz-Algorithm=AWS4-HMAC-SHA256"
        "&X-Amz-Signature=" + "ab" * 32
    )
    words = transfer_words(f"results.frd: Transfer {signed} answered 403: {'x ' * 400}")
    assert "X-Amz" not in words and "://" not in words and "ab" * 32 not in words
    assert "results.frd: Transfer its link answered 403" in words
    reason = words[words.index("(") + 1 : words.index(")")]
    assert len(reason) <= TRANSFER_REASON_CHARS
    assert transfer_words("the try is past the 46800 s a job may take.").startswith(
        "The results of this try could not be sent to storage (the try is past the 46800 s a job "
        "may take). This is a fault in ClearFEA"
    )


@pytest.mark.parametrize(
    "why",
    [
        "a: Transfer x_https://h/x?X-Amz-Signature={sig} failed",
        "a: Transfer 1https://h/x?X-Amz-Signature={sig} failed",
        "a: answered 403: path /bucket/x?X-Amz-Signature={sig}",
    ],
)
def test_a_signature_outside_a_plain_link_is_taken_out(why: str) -> None:
    assert "ef" * 32 not in transfer_words(why.format(sig="ef" * 32))


def test_a_storages_xml_answer_is_cut_down_to_its_code_and_message() -> None:
    """The owner reads these words in the Messages panel: the storage's code and message, not its
    markup, ids or its echo of the request."""
    body = (
        '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Request '
        "has expired</Message><X-Amz-Expires>3600</X-Amz-Expires><RequestId>4442587FB7D0A2F9"
        "</RequestId><Resource>https://account.r2.example/bucket/runs/r1/results.frd?"
        "X-Amz-Signature=" + "cd" * 32 + "</Resource></Error>"
    )
    link = "https://account.r2.example/x"
    words = transfer_words(f"results.frd: Transfer {link} answered 403: {body}")
    told = "(results.frd: Transfer its link answered 403: AccessDenied, Request has expired)"
    assert told in words
    assert "<" not in words and "RequestId" not in words and "cd" * 32 not in words


@pytest.fixture
def pipes_ignored() -> Iterator[None]:
    """The fake API answers an upload the manager gave up on a connection the manager has closed
    by then. Python ignores the signal that brings, but a test process that loaded Gmsh earlier
    (a file's tests share a process under --dist loadfile) does not, and would end with it."""
    before = signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    yield
    signal.signal(signal.SIGPIPE, before)


@pytest.mark.usefixtures("pipes_ignored")
def test_the_managers_ceiling_holds_the_uploads_as_it_holds_the_container() -> None:
    # The uploads come after the container's end, and an output is as long as the job made it (a
    # file of holes costs it no disk): each read of an output asks whether the try is still
    # inside CLEARFEA_JOB_MAX_SECONDS, which the job's own uploads were held to before M24.15.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, clock = started(api, docker)
        container = running(manager, docker, "m1")
        # The job ends just inside the ceiling; its uploads would start past it.
        clock.now += manager.settings.job_max_seconds + 10
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m" * 100}
        )
        manager.tick()
    assert not any(api.uploads.values())
    [(_, body)] = outcomes(api)
    assert (body["status"], body["failureCause"]) == ("failed", "transfer_failed")


def test_a_download_that_fails_is_left_out_and_the_job_fails_on_it_as_before(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("clearfea_worker.api.TRANSFER_RETRY_PAUSES", (0.0, 0.0))
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.transfer_failures["model.step"] = 3
        manager, _ = started(api, docker)
        running(manager, docker, "m1")
        record = docker.jobs()["m1"]
    assert "inputs/model.step" not in record["Files"]
    assert "inputs/topology.json" in record["Files"]


# Messages and heartbeats -----------------------------------------------------------------------


def test_the_jobs_stage_and_log_text_go_with_the_managers_heartbeats() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, clock = started(api, docker)
        container = running(manager, docker, "m1")
        docker.say(container, stage_line("meshing"), *log_lines("Meshing 4 bodies\n"))
        docker.say(container, b"not a message, said by a library\n")
        clock.now += 5
        manager.tick()
        # Nothing new: the next heartbeat carries no log text, and repeats nothing.
        clock.now += 5
        manager.tick()
    beats = heartbeats(api, "m1")
    assert [(b.get("stage"), b.get("log")) for b in beats[-2:]] == [
        ("meshing", "Meshing 4 bodies\nnot a message, said by a library\n"),
        ("meshing", None),
    ]
    assert all(b["workerId"] == "vps1-light-1" for b in beats)


def test_heartbeats_go_on_the_managers_clock_while_the_job_says_nothing() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker)
        running(manager, docker, "s1")
        for _ in range(10):
            clock.now += 5
            manager.tick()
        # Ticks between heartbeats send none.
        clock.now += 1
        manager.tick()
    assert len(heartbeats(api, "s1")) == 11


def test_a_line_of_a_mebibyte_is_cut_to_64_kib_and_what_follows_it_is_read() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, clock = started(api, docker)
        container = running(manager, docker, "m1")
        docker.say(container, b"x" * 1024**2 + b"\n", stage_line("meshing"))
        assert len(docker.jobs()["m1"]["Frames"]) == 1024**2 // FRAME + 1 + 1
        clock.now += 5
        manager.tick()
        docker.finish(container, JobOutcome(status="succeeded", result=MESH_RESULT))
        manager.tick()
        job = api.jobs["m1"]
    assert job["log"] == "x" * MAX_LINE_BYTES + LINE_CUT_NOTE
    # The stage after the long line was read, twice as the cut line and its note take two posts
    # of at most 64 KiB; then the manager's own while it uploads.
    assert [b.get("stage") for b in heartbeats(api, "m1")] == [
        "downloading",
        "meshing",
        "meshing",
        "uploading",
        "uploading",
    ]
    assert job["status"] == "succeeded"


def test_the_log_text_is_held_to_the_jobs_cap_whatever_the_job_writes() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, clock = started(api, docker)
        container = running(manager, docker, "m1")
        line = "y" * 60000 + "\n"
        for _ in range(20):
            docker.say(container, *log_lines(line))
        clock.now += 5
        manager.tick()
        clock.now += 5
        manager.tick()
        log = api.jobs["m1"]["log"]
    assert log == (line * 20)[:LOG_STREAM_CHARS] + LOG_CUT_NOTE
    assert all(len(b.get("log", "")) <= LOG_CHUNK_CHARS for b in heartbeats(api, "m1"))


def test_a_heartbeat_answered_404_kills_the_container_at_once_and_reports_nothing() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, clock = started(api, docker)
        container = running(manager, docker, "m1")
        api.heartbeat_gone = True
        clock.now += 5
        manager.tick()
        assert docker.signals == [(container, "SIGKILL")]
        docker.containers_by_id[container]["Outputs"] = {"mesh.bin": b"late"}
        manager.tick()
        manager.tick()
    # Nothing uploaded and no outcome: another worker may hold the job now.
    assert api.uploads == {} and outcomes(api) == []
    assert docker.archive_reads == []
    assert docker.jobs() == {} and docker.volumes == set()


@pytest.mark.parametrize("action", ["stop", "cancel"])
def test_a_stop_or_a_cancel_reaches_the_job_as_sigterm_and_its_stop_is_reported(
    action: str,
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve", uploads=("solver.log", "deck.inp"))
        manager, clock = started(api, docker)
        container = running(manager, docker, "s1")
        docker.on_sigterm = lambda c: docker.finish(
            c,
            JobOutcome(status="stopped"),
            {"solver.log": b"stopped at step 3", "deck.inp": b"*NODE"},
            code=0,
        )
        api.heartbeat_action = action
        clock.now += 5
        manager.tick()
        assert docker.signals == [(container, "SIGTERM")]
        manager.tick()
    # The deck and the log so far stay with the cancelled run.
    assert api.uploads == {("s1", "solver.log"): b"stopped at step 3", ("s1", "deck.inp"): b"*NODE"}
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"
    assert api.jobs["s1"]["status"] == "cancelled"


def test_a_job_that_ignores_sigterm_is_killed_after_the_grace_and_reported_stopped() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker, stop_grace_seconds=60.0)
        container = running(manager, docker, "s1")
        api.heartbeat_action = "stop"
        clock.now += 5
        manager.tick()
        clock.now += 59
        manager.tick()
        assert docker.signals == [(container, "SIGTERM")]
        clock.now += 1
        manager.tick()
        assert docker.signals == [(container, "SIGTERM"), (container, "SIGKILL")]
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"
    # From the first download to the report: the 65 s it held the machine.
    assert body["metering"]["billableMs"] == 65000


def test_a_stop_asked_before_the_container_starts_ends_the_try_unstarted() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.heartbeat_action = "cancel"
        manager, _ = started(api, docker)
        manager.tick()
    record_writes = docker.signals
    assert record_writes == []
    assert api.calls[-2][0].endswith("/complete")
    [(_, body)] = outcomes(api)
    assert body["status"] == "stopped"
    assert docker.jobs() == {} and docker.volumes == set()


# A container that ends without its outcome -----------------------------------------------------


@pytest.mark.parametrize(
    ("said", "code"),
    [
        ([], 0),
        ([], 1),
        # An outcome whose pieces do not add up, or that is not one.
        ([b'{"outcome":"{\\"status\\":\\"succeeded\\""}\n', b'{"outcomeEnd":99}\n'], 0),
        ([b'{"outcome":"{\\"status\\":\\"won\\"}"}\n', b'{"outcomeEnd":16}\n'], 0),
        # One that never ends.
        ([b'{"outcome":"{}"}\n'], 0),
    ],
)
def test_a_container_that_ends_without_its_outcome_fails_its_job_as_before(
    said: list[bytes], code: int
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve", uploads=("solver.log",))
        manager, _ = started(api, docker)
        container = running(manager, docker, "s1")
        docker.say(container, *said)
        docker.finish(container, None, {"solver.log": b"x"}, code=code)
        manager.tick()
    # The API queues the job again (RETRIED_CAUSES); nothing it left is uploaded.
    assert api.uploads == {}
    [(_, body)] = outcomes(api)
    assert (body["failureCategory"], body["failureCause"]) == ("platform_fault", "container_exited")
    # The container's run time by Docker's clock, which is two seconds on from its start here.
    assert body["metering"] == {"billableMs": 2000}


def test_a_container_stopped_at_its_memory_limit_reports_the_limit_as_its_peak() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        container = running(manager, docker, "s1")
        docker.exit(container, 137, oom=True)
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["failureCause"] == "out_of_memory"
    assert body["metering"]["peakMemoryBytes"] == STANDARD_1.memory_bytes


# The time reported -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("job_type", "uncharged_ms", "peak", "billable_ms", "peak_reported"),
    [
        ("solve", 0, 2**30, 100_000, 2**30),
        # A solve's crashed attempt (ADR-108) is left out, as the job says ...
        ("solve", 30_000, None, 70_000, None),
        # ... never more than the manager measured.
        ("solve", 10**12, None, 0, None),
        # Only a solve has one.
        ("mesh", 30_000, None, 100_000, None),
        # No peak above the container's memory limit.
        ("solve", 0, 10**15, 100_000, STANDARD_1.memory_bytes),
    ],
)
def test_the_time_reported_is_the_managers_own_from_first_download_to_last_upload(
    job_type: str, uncharged_ms: int, peak: int | None, billable_ms: int, peak_reported: int | None
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("j1", job_type)
        manager, clock = started(api, docker)
        container = running(manager, docker, "j1")
        clock.now += 100
        outcome = JobOutcome(
            status="succeeded",
            result=MESH_RESULT,
            uncharged_ms=uncharged_ms,
            peak_memory_bytes=peak,
        )
        docker.finish(container, outcome)
        manager.tick()
    [(_, body)] = outcomes(api)
    expected = {"billableMs": billable_ms}
    if peak_reported is not None:
        expected["peakMemoryBytes"] = peak_reported
    assert body["metering"] == expected


def test_the_time_after_the_container_ended_is_not_counted_even_while_no_manager_ran() -> None:
    # A job runs ten seconds and ends; no manager runs for an hour; the next one uploads and
    # reports. The wait from the container's end, by Docker's clock (the host's, as the manager's
    # is), to the uploads is nobody's work: in ordinary running it is up to one look of the manager.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        first, clock = started(api, docker)
        container = running(first, docker, "m1")
        clock.now += 10
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        later = Clock()
        second = Manager(
            manager_settings(api),
            docker,
            clocks=_Clocks(later, lambda: 1792663202.0 + 3600.0 + later.now - 1000.0),
            background=lambda work: work(),
        )
        second.start()
        second.tick()
    [(_, body)] = outcomes(api)
    # From the container's creation, where a restarted manager's measure starts (the stand-in
    # Docker made it three seconds before the first manager's clock), to its end: 13 s, not the
    # hour no manager ran.
    assert (body["status"], body["metering"]) == ("succeeded", {"billableMs": 13_000})


def test_the_job_cannot_name_its_time_a_job_id_or_a_link() -> None:
    # Whatever it writes, the outcome has no field for any of them, and the manager reports the
    # claim's job under the claim's worker id.
    with pytest.raises(ValueError, match="billable_ms|Extra inputs"):
        JobOutcome.model_validate({"status": "succeeded", "result": {}, "billable_ms": 1})
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        api.enqueue("s2", "solve")
        manager, clock = started(api, docker)
        container = running(manager, docker, "s1")
        docker.say(container, b'{"jobId":"s2","workerId":"someone-else"}\n')
        clock.now += 10
        docker.finish(container, JobOutcome(status="succeeded", result={}))
        manager.tick()
    [(job_id, body)] = outcomes(api)
    assert (job_id, body["workerId"], body["metering"]) == (
        "s1",
        "vps1-standard-1",
        {"billableMs": 10000},
    )


# A restarted manager ---------------------------------------------------------------------------


def test_a_restarted_manager_finishes_a_relayed_job_from_its_claims_label() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        first, clock = started(api, docker)
        container = running(first, docker, "m1")
        docker.say(container, stage_line("meshing"), *log_lines("before the restart\n"))
        clock.now += 5
        first.tick()
        # The manager is restarted; the job says more, and ends while none runs.
        docker.say(container, *log_lines("after it\n"))
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        second, _ = started(api, docker)
        [slot] = [s for s in second.slots if s.relay is not None]
        assert slot.slot.name == "light-1" and slot.relay.job.transfers[0].url.startswith("http")
        second.tick()
    assert api.uploads == {("m1", "mesh.bin"): b"m"}
    [(_, body)] = outcomes(api)
    assert (body["status"], body["workerId"]) == ("succeeded", "vps1-light-1")
    # The log text the first manager sent is not sent again; what came after its last read is
    # not sent either, as it was written before this manager started.
    assert api.jobs["m1"]["log"] == "before the restart\n"


def test_a_relayed_container_whose_claim_cannot_be_read_is_stopped_and_failed() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        first, _ = started(api, docker)
        container = running(first, docker, "s1")
        docker.containers_by_id[container]["Labels"][CLAIM_LABEL] = "not a claim"
        started(api, docker)
    assert docker.signals == [(container, "SIGKILL")]
    [(job_id, body)] = outcomes(api)
    assert (job_id, body["failureCause"]) == ("s1", "container_exited")
    assert docker.jobs() == {} and docker.volumes == set()


# Old and new side by side ----------------------------------------------------------------------


def test_a_worker_image_from_before_the_relay_is_never_given_a_job() -> None:
    # A manager moved onto this version before its host's image (docs/DEPLOYMENT.md 4.3).
    docker = FakeDocker()
    docker.image_relays = False
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager.tick()
    assert claims(api) == [] and docker.jobs() == {}


def test_a_container_of_a_manager_from_before_the_relay_is_watched_as_it_was() -> None:
    # It does its own transfers and heartbeats, and reports its own outcome.
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        api.queue.clear()
        spec = container_spec(manager_settings(api), STANDARD_1, a_job("s1"), "i", 8)
        spec["Labels"] = {k: v for k, v in spec["Labels"].items() if k.startswith("clearfea.")}
        for key in ("clearfea.job.io", "clearfea.worker", "clearfea.claim"):
            del spec["Labels"][key]
        spec["Env"] = [
            f"CLEARFEA_API_URL={api.url}",
            "CLEARFEA_WORKER_ID=vps1-standard-1",
            f"{JOB_VARIABLE}={encode_job(a_job('s1'))}",
        ]
        docker.start(docker.create_container("clearfea-job-s1", spec))
        manager, _ = started(api, docker)
        assert manager.slots[0].container is not None and manager.slots[0].relay is None
        docker.exit(docker.jobs()["s1"]["Id"], 0)
        manager.tick()
    assert outcomes(api) == [] and docker.archive_reads == []
    assert heartbeats(api) == []


# The job's side --------------------------------------------------------------------------------


def read_messages(raw: bytes) -> OutputReader:
    reader = OutputReader()
    for line in raw.splitlines(keepends=True):
        assert len(line) <= MAX_LINE_BYTES + 1
        reader.frame(line)
    reader.ended()
    return reader


def relayed_job(tmp_path: Path, transfers: list[dict[str, str]], job_type: str = "noop") -> Any:
    job = a_job("j1", job_type, transfers=transfers)
    return without_links(job)


def test_a_relayed_job_reads_its_downloads_and_leaves_its_uploads_for_the_manager(
    tmp_path: Path,
) -> None:
    transfers = [
        {"name": "in.txt", "direction": "download", "url": "https://x/in"},
        {"name": "a.txt", "direction": "upload", "url": "https://x/a"},
        {"name": "b.txt", "direction": "upload", "url": "https://x/b"},
    ]
    (tmp_path / "inputs").mkdir()
    (tmp_path / "outputs").mkdir()
    (tmp_path / "inputs" / "in.txt").write_text("given")

    def handler(job: Any, context: JobContext) -> dict[str, Any]:
        context.set_stage("working")
        context.log("Read the input\n")
        files = context.files
        assert files is not None
        text = files.download("in.txt").read_text()
        made = files.workdir / "made.txt"
        made.write_text(text + " and made")
        files.upload("a.txt", made)
        # The same file under a second name is a file of its own, never a hard link.
        files.upload("b.txt", made)
        return {"read": text}

    out = io.BytesIO()
    status = run_relayed_job(
        relayed_job(tmp_path, transfers), {"noop": handler}, out, tmp_path, JobContext()
    )
    assert status == "succeeded"
    reader = read_messages(out.getvalue())
    assert reader.outcome == JobOutcome(status="succeeded", result={"read": "given"})
    assert (reader.stage, reader.log.take()) == ("working", "Read the input\n")
    a, b = tmp_path / "outputs" / "a.txt", tmp_path / "outputs" / "b.txt"
    assert a.read_text() == b.read_text() == "given and made"
    assert a.stat().st_ino != b.stat().st_ino
    # The manager's archive of the folder holds two regular files.
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        tar.add(tmp_path / "outputs", arcname="outputs")
    buffer.seek(0)
    found = {o.name: o.stream.read() for o in outputs(buffer, frozenset({"a.txt", "b.txt"}))}
    assert found == {"a.txt": b"given and made", "b.txt": b"given and made"}


def test_a_relayed_jobs_missing_download_and_unlisted_upload_fail_as_before(
    tmp_path: Path,
) -> None:
    transfers = [{"name": "in.txt", "direction": "download", "url": "https://x/in"}]

    def downloads(job: Any, context: JobContext) -> dict[str, Any]:
        assert context.files is not None
        context.files.download("in.txt")
        return {}

    def uploads(job: Any, context: JobContext) -> dict[str, Any]:
        assert context.files is not None
        context.files.upload("other.txt", Path(__file__))
        return {}

    for handler, cause in ((downloads, "transfer_failed"), (uploads, "transfer_missing")):
        out = io.BytesIO()
        run_relayed_job(relayed_job(tmp_path, transfers), {"noop": handler}, out, tmp_path)
        outcome = read_messages(out.getvalue()).outcome
        assert outcome is not None
        assert (outcome.status, outcome.category, outcome.cause) == (
            "failed",
            "platform_fault",
            cause,
        )


def test_a_relayed_jobs_failure_and_stop_are_written_as_the_job_says(tmp_path: Path) -> None:
    def fails(job: Any, context: JobContext) -> dict[str, Any]:
        raise JobFailure("user_fault", "bad_input", "The input is wrong.")

    def stops(job: Any, context: JobContext) -> dict[str, Any]:
        context.cancelled.set()
        context.check_stopped()
        return {}

    out = io.BytesIO()
    run_relayed_job(relayed_job(tmp_path, []), {"noop": fails}, out, tmp_path)
    failed = read_messages(out.getvalue()).outcome
    assert failed is not None
    assert (failed.category, failed.cause, failed.message) == (
        "user_fault",
        "bad_input",
        "The input is wrong.",
    )
    out = io.BytesIO()
    assert run_relayed_job(relayed_job(tmp_path, []), {"noop": stops}, out, tmp_path) == "stopped"
    out = io.BytesIO()
    run_relayed_job(relayed_job(tmp_path, [], "solve"), {}, out, tmp_path)
    unknown = read_messages(out.getvalue()).outcome
    assert unknown is not None and unknown.cause == "unsupported_job_type"


def test_an_outcome_larger_than_a_line_is_written_in_pieces_and_read_whole() -> None:
    result = {"rows": ['é\u2028"\\' * 3000 for _ in range(40)]}
    outcome = JobOutcome(status="succeeded", result=result)
    lines = list(outcome_lines(outcome))
    assert len(lines) > 2
    assert all(len(line) <= MAX_LINE_BYTES for line in lines)
    reader = read_messages(b"".join(lines))
    assert reader.outcome == outcome and reader.outcome_problem is None


def test_a_second_outcome_voids_the_first() -> None:
    first = list(outcome_lines(JobOutcome(status="succeeded", result={})))
    second = list(outcome_lines(JobOutcome(status="succeeded", result={"x": 1})))
    reader = read_messages(b"".join(first + second))
    assert reader.outcome is None and reader.outcome_problem


def test_an_outcome_is_held_to_what_a_row_of_the_api_can_record(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The API keeps a job's result in one database row; the manager reads an outcome into memory
    # whole, in every slot at once, so it takes none longer than a row can hold, and keeps none of
    # one that is.
    assert messages.MAX_OUTCOME_CHARS <= 2_000_000
    monkeypatch.setattr(messages, "MAX_OUTCOME_CHARS", 1000)
    outcome = JobOutcome(status="succeeded", result={"rows": ["x" * 400] * 4})
    reader = read_messages(b"".join(outcome_lines(outcome)))
    assert reader.outcome is None and "over 1000 characters" in str(reader.outcome_problem)
    assert reader._outcome == []


@pytest.mark.parametrize(
    "name",
    [
        "outputs/../mesh.bin",
        "outputs/./mesh.bin",
        "/outputs/mesh.bin",
        "outputs//mesh.bin",
        "outputs/sub/mesh.bin",
        "other/mesh.bin",
        "outputs\\mesh.bin",
    ],
)
def test_an_output_named_anything_but_a_listed_file_in_outputs_is_refused(name: str) -> None:
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w") as tar:
        folder = tarfile.TarInfo("outputs")
        folder.type = tarfile.DIRTYPE
        tar.addfile(folder)
        info = tarfile.TarInfo(name)
        info.size = 1
        tar.addfile(info, io.BytesIO(b"x"))
    raw.seek(0)
    with pytest.raises(OutputRefused):
        list(outputs(raw, frozenset({"mesh.bin"})))


def test_the_output_reader_joins_docker_frames_and_passes_other_lines_on_as_log_text() -> None:
    reader = OutputReader()
    line = stage_line("s" * 50) + b'{"log":"' + b"z" * 40000 + b'"}\n'
    for at in range(0, len(line), FRAME):
        reader.frame(line[at : at + FRAME])
    reader.frame(b"[1, 2]\n{bad json\n" + b'{"stage":"a","log":"b"}\n' + b"tail")
    reader.ended()
    assert reader.stage == "s" * 50
    assert reader.log.take(10**6) == (
        "z" * 40000 + '[1, 2]\n{bad json\n{"stage":"a","log":"b"}\ntail\n'
    )


def test_log_frames_already_read_at_the_last_time_are_passed_over() -> None:
    cursor = LogCursor()
    first = [(5, b"a"), (6, b"b1"), (6, b"b2")]
    assert list(cursor.new(first)) == first
    # Docker gives the frames at time 6 again, and one more of that time, and a later one.
    again = [(6, b"b1"), (6, b"b2"), (6, b"b3"), (7, b"c")]
    assert list(cursor.new(again)) == [(6, b"b3"), (7, b"c")]
    assert (cursor.at_ns, cursor.seen_at) == (7, 1)
    second = int(datetime(2026, 12, 18, 19, 28, 54, tzinfo=UTC).timestamp())
    assert frame_time(b"2026-12-18T19:28:54.419130490Z hello") == (
        second * 10**9 + 419130490,
        b"hello",
    )
    assert frame_time(b"2026-12-18T19:28:54Z x") == (second * 10**9, b"x")
    assert frame_time(b"no time") == (0, b"no time")


def test_a_files_tar_is_one_file_owned_by_the_job_and_a_short_body_fails() -> None:
    tar = FileTar("model.step", io.BytesIO(b"abc"), 3)
    data = tar.read(10**6) + tar.read(10**6) + tar.read(10**6) + tar.read(10**6)
    assert len(data) == tar.length
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        [member] = archive.getmembers()
        assert (member.name, member.uid, member.gid, member.size) == (
            "inputs/model.step",
            10001,
            10001,
            3,
        )
    short = FileTar("model.step", io.BytesIO(b"ab"), 3)
    with pytest.raises(Exception, match="ended 1 bytes early"):
        while short.read(10**6):
            pass
    with tarfile.open(fileobj=io.BytesIO(folders_tar())) as archive:
        assert [(m.name, m.isdir()) for m in archive.getmembers()] == [
            ("inputs", True),
            ("outputs", True),
        ]
    for name, plain in (("mesh.bin", True), ("../x", False), ("a/b", False), ("..", False)):
        assert plain_name(name) is plain


def test_a_second_try_of_an_upload_reads_one_regular_file() -> None:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        info = tarfile.TarInfo("mesh.bin")
        info.type = tarfile.SYMTYPE
        info.linkname = "/etc/shadow"
        tar.addfile(info)
    buffer.seek(0)
    with pytest.raises(OutputRefused, match="not a regular file"):
        one_output(buffer, "mesh.bin")


def test_the_job_command_writes_only_messages_to_its_standard_output(tmp_path: Path) -> None:
    # The job's own process, as its container runs it: the claim without links, the scratch
    # volume in place of /scratch, and a library that prints to standard output.
    scratch = tmp_path / "scratch"
    (scratch / "inputs").mkdir(parents=True)
    (scratch / "outputs").mkdir()
    job = without_links(a_job("n1", "noop"))
    program = (
        "import builtins, sys\n"
        "import clearfea_worker.manager.containers as c\n"
        f"c.SCRATCH = {str(scratch)!r}\n"
        "import clearfea_worker.jobs as j\n"
        "plain = j.run_noop\n"
        "def noisy(job, context):\n"
        "    print('a library speaking', flush=True)\n"
        "    return plain(job, context)\n"
        "j.HANDLERS['noop'] = noisy\n"
        "import clearfea_worker.__main__ as m\n"
        "m.HANDLERS['noop'] = noisy\n"
        "sys.exit(m.main(['job']))\n"
    )
    env = {**os.environ, JOB_IO: RELAYED, JOB_VARIABLE: encode_job(job)}
    for name in ("CLEARFEA_API_URL", "CLEARFEA_WORKER_TOKEN", "CLEARFEA_WORKER_ID"):
        env.pop(name, None)
    done = subprocess.run(
        [sys.executable, "-c", program], env=env, capture_output=True, timeout=120, check=False
    )
    assert done.returncode == 0, done.stderr.decode()
    assert b"a library speaking" in done.stderr
    lines = done.stdout.splitlines()
    assert all(json.loads(line) for line in lines)
    reader = read_messages(done.stdout)
    assert reader.stage == "noop"
    assert reader.outcome == JobOutcome(
        status="succeeded", result={"message": "No-op job completed."}
    )


def test_a_light_slots_container_is_given_its_claim_without_links() -> None:
    with FakeApi() as api:
        settings = manager_settings(api)
        api.enqueue("m1", "mesh", downloads={"model.step": b"x"})
        job = api.jobs["m1"]
    claimed = a_job("m1", "mesh", transfers=job["transfers"])
    spec = container_spec(settings, LIGHT_1, claimed, "i", 8)
    labels = spec["Labels"]
    assert labels[JOB_LABEL] == "m1"
    assert api.url not in json.dumps(spec["Env"])
    assert [t.url for t in decode_job(labels[CLAIM_LABEL]).transfers] == [
        f"{api.url}/internal/jobs/m1/files/model.step"
    ]


def test_a_stopping_manager_waits_for_a_try_whose_files_are_moving() -> None:
    docker = FakeDocker()
    pending: list[Any] = []
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker)
        manager.background = pending.append
        manager.tick()
        [slot] = [s for s in manager.slots if s.relay is not None]
        assert slot.relay is not None and slot.relay.phase == "filling"
        # The fill goes on in its own thread while the stopping manager waits for it.
        threading.Timer(0.3, pending.pop()).start()
        manager._drain(pause=0.05)
        assert slot.relay.phase == "running"
    assert docker.jobs()["m1"]["State"]["Status"] == "running"
