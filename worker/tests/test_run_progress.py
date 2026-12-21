# SPDX-License-Identifier: AGPL-3.0-or-later
"""A run's progress from the solver's status file (M23.2c, SPEC 10.6, 17.5; ADR-321 reading 10,
ADR-374): steps finished of steps for a deck of several, read from CalculiX's ``.sta`` file while
it runs, and carried by the heartbeat, the plain worker's and the compute manager's."""

import sys
import threading
from pathlib import Path
from typing import Any

from clearfea_worker.api import ApiClient, ClaimedJob
from clearfea_worker.jobs import JobContext
from clearfea_worker.manager.messages import OutputReader, progress_line, stage_line
from clearfea_worker.runner import run_job, run_relayed_job
from clearfea_worker.solver import deck_steps, run_calculix, steps_done

from .fake_api import FakeApi
from .test_manager import FakeDocker, started
from .test_manager_relay import heartbeats, running

SNAPSHOTS = Path(__file__).parent / "snapshots" / "deck"
FIXTURES = Path(__file__).parent / "fixtures" / "run-progress"

HEADING = (
    " SUMMARY OF JOB INFORMATION\n"
    "  STEP      INC     ATT   ITRS     TOT TIME     STEP TIME           INC TIME\n"
)


def line(step: int, inc: int, step_time: float, total: float, att: str = "1") -> str:
    return f"{step:6d}{inc:9d}{att:>8}{1:7d}  {total:.7E}  {step_time:.7E}  {step_time:.7E}\n"


# The status file ---------------------------------------------------------------------------------


def test_a_decks_steps_are_its_step_lines() -> None:
    assert deck_steps(SNAPSHOTS / "load-cases-c3d10.inp") == 3
    assert deck_steps(SNAPSHOTS / "thermal-stress-c3d10.inp") == 2
    assert deck_steps(SNAPSHOTS / "load-cases-thermal-c3d4.inp") == 2


def test_the_status_file_of_three_load_cases_reads_one_two_and_three_of_three() -> None:
    # As CalculiX writes it, one line as each step's one increment ends (checked against a solve
    # of load-cases-c3d10.inp in the worker image: the fixture beside this test).
    recorded = (FIXTURES / "load-cases-c3d10.sta").read_text()
    lines = recorded.splitlines(keepends=True)
    heading = [x for x in lines if not x.split() or not x.split()[0].isdigit()]
    rows = [x for x in lines if x.split() and x.split()[0].isdigit()]
    assert len(rows) == 3
    assert steps_done("".join(heading), 3) == 0
    for k in range(1, 4):
        assert steps_done("".join(heading + rows[:k]), 3) == k


def test_the_status_file_of_a_thermal_stress_run_reads_its_heat_and_static_steps() -> None:
    recorded = (FIXTURES / "thermal-stress-c3d10.sta").read_text()
    assert steps_done(recorded, 2) == 2
    assert steps_done(recorded.rsplit("     2 ", 1)[0], 2) == 1


def test_a_step_of_several_increments_is_finished_at_its_period_or_when_the_next_begins() -> None:
    text = HEADING + line(1, 1, 0.25, 0.25) + line(1, 2, 0.5, 0.5)
    assert steps_done(text, 2) == 0
    assert steps_done(text + line(2, 1, 0.5, 1.5), 2) == 1
    assert steps_done(text + line(1, 3, 1.0, 1.0), 2) == 1
    assert steps_done(text + line(1, 3, 1.0, 1.0) + line(2, 1, 1.0, 2.0), 2) == 2


def test_an_unconverged_attempt_a_cut_line_and_other_text_are_passed_over() -> None:
    text = HEADING + line(1, 1, 1.0, 1.0) + line(2, 1, 1.0, 2.0, att="1U")
    assert steps_done(text, 3) == 1
    assert steps_done(text + "     2        1       1", 3) == 1
    assert steps_done(text + "garbage that is not a row of seven\n", 3) == 1
    # Never more than the deck's steps.
    assert steps_done(HEADING + line(5, 1, 1.0, 5.0), 3) == 3


# The solver's supervisor ------------------------------------------------------------------------


def fake_solver(tmp_path: Path, steps: int, pause: float = 0.4) -> str:
    """A stand-in for ccx that writes one status line a step, ``pause`` seconds apart."""
    rows = "".join(line(k, 1, 1.0, float(k)) for k in range(1, steps + 1))
    script = tmp_path / "fake-ccx"
    script.write_text(
        f"#!{sys.executable}\nimport sys, time\nname = sys.argv[2]\n"
        f"rows = {rows!r}.splitlines(keepends=True)\n"
        f"with open(name + '.sta', 'w') as sta:\n"
        f"    sta.write({HEADING!r}); sta.flush()\n"
        f"    for row in rows:\n"
        f"        time.sleep({pause}); sta.write(row); sta.flush()\n"
        f"    time.sleep({pause})\n",
        encoding="utf-8",
    )
    script.chmod(0o755)
    return str(script)


def deck_of(tmp_path: Path, snapshot: str) -> Path:
    work = tmp_path / "solve"
    work.mkdir()
    deck = work / "job.inp"
    deck.write_text((SNAPSHOTS / snapshot).read_text())
    # A status file left from another solve is not read.
    (work / "job.sta").write_text(HEADING + line(1, 1, 1.0, 1.0) + line(2, 1, 1.0, 2.0))
    return deck


def test_a_solve_of_three_load_cases_says_none_then_one_two_and_three_of_three(
    tmp_path: Path,
) -> None:
    told: list[tuple[int, int]] = []
    run = run_calculix(
        deck_of(tmp_path, "load-cases-c3d10.inp"),
        lambda text: None,
        threading.Event(),
        executable=fake_solver(tmp_path, 3),
        on_progress=lambda done, steps: told.append((done, steps)),
        clock=iter_clock(),
    )
    assert run.returncode == 0
    assert told == [(0, 3), (1, 3), (2, 3), (3, 3)]


def iter_clock() -> Any:
    """A clock that moves a status period on at every look, so each poll reads the file."""
    now = [0.0]

    def clock() -> float:
        now[0] += 1.0
        return now[0]

    return clock


def test_a_progress_callback_that_fails_changes_nothing_of_the_solve(tmp_path: Path) -> None:
    """Progress is only shown (M23.2c): a callback that raises, at the start or on a later step,
    leaves the solver supervised to its end, with the exit it would have had."""
    for fails_at in (0, 1):
        told: list[tuple[int, int]] = []

        def broken(
            done: int, steps: int, fails_at: int = fails_at, told: list[tuple[int, int]] = told
        ) -> None:
            told.append((done, steps))
            if done >= fails_at:
                raise RuntimeError("the progress callback broke")

        work = tmp_path / f"at-{fails_at}"
        work.mkdir()
        run = run_calculix(
            deck_of(work, "load-cases-c3d10.inp"),
            lambda text: None,
            threading.Event(),
            executable=fake_solver(work, 3, pause=0.2),
            on_progress=broken,
            clock=iter_clock(),
        )
        assert run.returncode == 0
        # Told once more after it broke? Never: it is given up on at once.
        assert told == [(k, 3) for k in range(fails_at + 1)]


def test_a_one_step_run_reports_no_progress(tmp_path: Path) -> None:
    assert deck_steps(SNAPSHOTS / "fixture-c3d10.inp") == 1
    told: list[tuple[int, int]] = []
    run = run_calculix(
        deck_of(tmp_path, "fixture-c3d10.inp"),
        lambda text: None,
        threading.Event(),
        executable=fake_solver(tmp_path, 1, pause=0.2),
        on_progress=lambda done, steps: told.append((done, steps)),
        clock=iter_clock(),
    )
    assert run.returncode == 0
    assert told == []


# The heartbeat ----------------------------------------------------------------------------------


def a_solve(api: FakeApi, client: ApiClient) -> ClaimedJob:
    api.enqueue("s1", "solve")
    job = client.claim(["solve"])
    assert job is not None
    return job


def steps_handler(*progress: tuple[int, int], pause: float = 0.1) -> Any:
    """A handler that says each of ``progress`` in turn, a few heartbeats apart."""

    def handler(job: ClaimedJob, context: JobContext) -> dict[str, Any]:
        context.set_stage("solving")
        for done, steps in progress:
            context.set_progress(done, steps)
            threading.Event().wait(pause)
        return {"message": "solved"}

    return handler


def test_the_heartbeat_carries_the_steps_and_an_older_workers_carries_none() -> None:
    with FakeApi() as api:
        client = ApiClient(api.url, "t", "w1")
        job = a_solve(api, client)
        handler = steps_handler((0, 3), (1, 3), (2, 3), (3, 3))
        assert run_job(client, job, {"solve": handler}, 0.01) == "succeeded"
        sent = [b["progress"] for b in heartbeats(api, "s1") if "progress" in b]
        assert sent[0] == {"stepsDone": 0, "steps": 3}
        assert sent[-1] == {"stepsDone": 3, "steps": 3}
        assert [s["stepsDone"] for s in sent] == sorted(s["stepsDone"] for s in sent)
        # Before the solver says anything, no progress is sent at all.
        assert "progress" not in heartbeats(api, "s1")[0]


def test_an_api_from_before_it_is_sent_the_heartbeat_again_without_it_and_none_after() -> None:
    with FakeApi() as api:
        api.before_progress = True
        client = ApiClient(api.url, "t", "w1")
        job = a_solve(api, client)
        assert client.heartbeat(job.id, "solving", "line\n", (1, 3)) == "continue"
        assert client.heartbeat(job.id, "solving", "", (2, 3)) == "continue"
        beats = heartbeats(api, "s1")
        assert [("progress" in b, b.get("log")) for b in beats] == [
            (True, "line\n"),
            (False, "line\n"),
            (False, None),
        ]
        assert api.jobs["s1"]["log"] == "line\n"


def test_a_count_of_one_step_or_none_is_never_sent() -> None:
    with FakeApi() as api:
        client = ApiClient(api.url, "t", "w1")
        job = a_solve(api, client)
        client.heartbeat(job.id, "solving", "", (0, 1))
        client.heartbeat(job.id, "solving", "", None)
        assert all("progress" not in b for b in heartbeats(api, "s1"))


# The relayed job and the compute manager --------------------------------------------------------


def test_a_relayed_job_writes_its_steps_once_each_as_they_change(tmp_path: Path) -> None:
    out = tmp_path / "out"
    with out.open("wb") as stream:
        job = ClaimedJob.model_validate(
            {"id": "s1", "type": "solve", "targetId": None, "params": None, "transfers": []}
        )
        handler = steps_handler((0, 2), (0, 2), (1, 2), (2, 2), pause=0.6)
        assert run_relayed_job(job, {"solve": handler}, stream, tmp_path) == "succeeded"
    reader = OutputReader()
    told: list[tuple[int, int] | None] = []
    for raw in out.read_bytes().splitlines(keepends=True):
        reader.frame(raw)
        if b'"progress"' in raw:
            told.append(reader.progress)
    assert told == [(0, 2), (1, 2), (2, 2)]
    assert reader.log.take() == ""


def test_the_reader_takes_only_a_count_a_heartbeat_may_carry() -> None:
    reader = OutputReader()
    for bad in (
        b'{"progress":[3,2]}',
        b'{"progress":[0,1]}',
        b'{"progress":"1/2"}',
        b'{"progress":[1.0,2]}',
        b'{"progress":[true,2]}',
    ):
        reader.frame(bad + b"\n")
        assert reader.progress is None
    reader.frame(progress_line(1, 2))
    assert reader.progress == (1, 2)


def test_the_jobs_steps_go_with_the_managers_heartbeats() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker)
        container = running(manager, docker, "s1")
        docker.say(container, stage_line("solving"), progress_line(1, 3))
        clock.now += 5
        manager.tick()
        docker.say(container, progress_line(2, 3))
        clock.now += 5
        manager.tick()
        # Nothing new from the job: the next heartbeat names what it said last.
        clock.now += 5
        manager.tick()
    beats = heartbeats(api, "s1")
    assert [b.get("progress") for b in beats[-3:]] == [
        {"stepsDone": 1, "steps": 3},
        {"stepsDone": 2, "steps": 3},
        {"stepsDone": 2, "steps": 3},
    ]
    assert "progress" not in beats[0]
    assert "progress" not in (api.jobs["s1"].get("log") or "")
