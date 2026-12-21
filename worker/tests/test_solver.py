# SPDX-License-Identifier: AGPL-3.0-or-later
"""Solver supervision, with small scripts standing in for CalculiX."""

import os
import sys
import threading
import time
from pathlib import Path

import pytest

from clearfea_worker.solver import (
    SLOT_THREADS,
    resident_bytes,
    run_calculix,
    slot_threads,
    solver_environment,
    solver_threads,
)
from clearfea_worker.spec.simulation_schema import SimulatedMachine


def fake_solver(tmp_path: Path, body: str) -> str:
    """An executable that runs ``body`` as Python with the job name in ``name``."""
    script = tmp_path / "fake-ccx"
    script.write_text(
        f"#!{sys.executable}\nimport sys, time\nname = sys.argv[2]\n{body}\n", encoding="utf-8"
    )
    script.chmod(0o755)
    return str(script)


def deck(tmp_path: Path) -> Path:
    work = tmp_path / "solve"
    work.mkdir()
    path = work / "job.inp"
    path.write_text("*HEADING\n")
    return path


def test_passes_each_line_on_and_keeps_the_whole_log(tmp_path: Path) -> None:
    ccx = fake_solver(
        tmp_path,
        'print("one", flush=True)\nprint("*ERROR in two", flush=True)\n'
        'open(name + ".frd", "w").write("x")\nsys.exit(3)',
    )
    lines: list[str] = []
    run = run_calculix(deck(tmp_path), lines.append, threading.Event(), executable=ccx)
    assert run.returncode == 3
    assert not run.cancelled
    assert lines == ["one\n", "*ERROR in two\n"]
    assert run.log_path.read_text() == "one\n*ERROR in two\n"
    assert run.errors() == ["*ERROR in two"]
    assert (run.log_path.parent / "job.frd").read_text() == "x"


def test_lines_arrive_while_the_solver_runs(tmp_path: Path) -> None:
    ccx = fake_solver(tmp_path, 'print("started")\nsys.stdout.flush()\ntime.sleep(2)')
    started = time.monotonic()
    arrived: list[float] = []

    def output(line: str) -> None:
        arrived.append(time.monotonic() - started)

    run = run_calculix(deck(tmp_path), output, threading.Event(), executable=ccx)
    assert run.returncode == 0
    assert arrived and arrived[0] < 1.5


def test_a_cancel_stops_the_solver(tmp_path: Path) -> None:
    ccx = fake_solver(tmp_path, 'print("working", flush=True)\ntime.sleep(60)')
    cancelled = threading.Event()

    def output(line: str) -> None:
        cancelled.set()

    started = time.monotonic()
    run = run_calculix(deck(tmp_path), output, cancelled, executable=ccx)
    assert run.cancelled
    assert time.monotonic() - started < 10


def test_the_solver_runs_on_one_thread_whatever_the_environment_says(tmp_path: Path) -> None:
    ccx = fake_solver(
        tmp_path,
        "import os\n"
        'print(os.environ.get("CCX_NPROC_EQUATION_SOLVER"), os.environ.get("OMP_NUM_THREADS"), '
        "flush=True)",
    )
    lines: list[str] = []
    run_calculix(deck(tmp_path), lines.append, threading.Event(), executable=ccx)
    assert lines == ["1 1\n"]
    env = solver_environment({"CCX_NPROC_EQUATION_SOLVER": "4", "OMP_NUM_THREADS": "4"})
    assert env == {"CCX_NPROC_EQUATION_SOLVER": "1", "OMP_NUM_THREADS": "1"}


def test_pastix_alone_is_given_the_jobs_thread_count(tmp_path: Path) -> None:
    """M23.4a (ADR-324): the host benchmark's PaStiX runs on the count the job asked for; SPOOLES
    and the iterative solvers on one whatever it says (ADR-048)."""
    ccx = fake_solver(
        tmp_path,
        "import os\n"
        'print(os.environ.get("CCX_NPROC_EQUATION_SOLVER"), os.environ.get("OMP_NUM_THREADS"), '
        "flush=True)",
    )
    lines: list[str] = []
    path = deck(tmp_path)
    run_calculix(path, lines.append, threading.Event(), ccx, solver="pastix", threads=2)
    for name in ("spooles", "iterative_cholesky", "iterative_scaling", None):
        run_calculix(path, lines.append, threading.Event(), ccx, solver=name, threads=2)
    run_calculix(path, lines.append, threading.Event(), ccx, solver="pastix")
    assert lines == ["2 2\n", "1 1\n", "1 1\n", "1 1\n", "1 1\n", "1 1\n"]
    base = {"CCX_NPROC_EQUATION_SOLVER": "4", "OMP_NUM_THREADS": "4", "OTHER": "x"}
    # OpenBLAS held to one thread inside PaStiX's, and OpenMP's threads waiting passively: both
    # measured (ADR-324 item 1). A one-thread environment gains neither.
    assert solver_environment(base, "pastix", 3) == {
        "CCX_NPROC_EQUATION_SOLVER": "3",
        "OMP_NUM_THREADS": "3",
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_WAIT_POLICY": "PASSIVE",
        "OTHER": "x",
    }
    assert solver_environment(base, "spooles", 3) == {
        "CCX_NPROC_EQUATION_SOLVER": "1",
        "OMP_NUM_THREADS": "1",
        "OTHER": "x",
    }
    assert solver_environment(base, "pastix", 1) == solver_environment(base)
    assert solver_threads("pastix", None) == 1
    assert solver_threads("pastix", 0) == 1
    assert solver_threads("iterative_scaling", 8) == 1


def test_pastix_takes_its_slots_threads_unless_the_run_names_its_own() -> None:
    """M23.5b (ADR-378): PaStiX runs on its slot's count, or on the run's own count where it names
    one, never more than the cores of the size it is held to; every other solver on one."""
    machine = SimulatedMachine(size="small", cores=1, memoryLimitBytes=10**9)
    assert solver_threads("pastix", None, 2) == 2
    assert solver_threads("pastix", 1, 2) == 1
    assert solver_threads("pastix", 3, 2) == 3
    assert solver_threads("pastix", None, 2, machine) == 1
    assert solver_threads("spooles", None, 2) == 1
    assert solver_threads("iterative_cholesky", 2, 2) == 1
    assert slot_threads({}) == 1
    assert slot_threads({SLOT_THREADS: " 2 "}) == 2
    for bad in ("0", "two", "1.5", "²", "257"):
        with pytest.raises(ValueError, match="whole number from 1 to 256"):
            slot_threads({SLOT_THREADS: bad})


needs_proc = pytest.mark.skipif(resident_bytes(os.getpid()) is None, reason="needs /proc")

#: Resident memory the memory test's stand-in grows to, far past its limit.
GROWS_TO = 400 * 2**20


@needs_proc
def test_a_solver_past_its_machines_memory_is_stopped_as_out_of_memory(tmp_path: Path) -> None:
    # Grows its resident memory 20 MiB at a time, then would sleep long past the test.
    ccx = fake_solver(
        tmp_path,
        "held = []\n"
        f"for _ in range({GROWS_TO // (20 * 2**20)}):\n"
        "    held.append(bytearray(20 * 2**20))\n"
        "    time.sleep(0.05)\n"
        'print("never", flush=True)\ntime.sleep(60)',
    )
    machine = SimulatedMachine(size="tiny", cores=1, memoryLimitBytes=100 * 2**20)
    started = time.monotonic()
    run = run_calculix(deck(tmp_path), lambda line: None, threading.Event(), ccx, machine)
    assert run.out_of_memory
    assert not run.cancelled
    assert run.returncode is None
    assert run.peak_memory_bytes is not None and run.peak_memory_bytes > 100 * 2**20
    assert time.monotonic() - started < 10


@needs_proc
def test_a_solver_within_its_machines_memory_runs_to_the_end(tmp_path: Path) -> None:
    ccx = fake_solver(tmp_path, "held = bytearray(20 * 2**20)\ntime.sleep(0.5)\nsys.exit(0)")
    machine = SimulatedMachine(size="tiny", cores=1, memoryLimitBytes=200 * 2**20)
    run = run_calculix(deck(tmp_path), lambda line: None, threading.Event(), ccx, machine)
    assert (run.returncode, run.out_of_memory) == (0, False)
    assert run.peak_memory_bytes is not None and run.peak_memory_bytes > 20 * 2**20


@pytest.mark.skipif(not hasattr(os, "sched_getaffinity"), reason="needs processor affinity")
def test_the_solver_runs_on_its_machines_cores(tmp_path: Path) -> None:
    available = len(os.sched_getaffinity(0))
    lines: list[str] = []
    # Sleep first so the affinity is set before the stand-in reads it.
    ccx = fake_solver(
        tmp_path, "import os\ntime.sleep(0.5)\nprint(len(os.sched_getaffinity(0)), flush=True)"
    )
    machine = SimulatedMachine(size="one", cores=1, memoryLimitBytes=2**40)
    path = deck(tmp_path)
    run_calculix(path, lines.append, threading.Event(), ccx, machine)
    assert lines == ["1\n"]
    lines.clear()
    wide = SimulatedMachine(size="wide", cores=available + 8, memoryLimitBytes=2**40)
    run_calculix(path, lines.append, threading.Event(), ccx, wide)
    assert lines == [f"{available}\n"]


@pytest.mark.skipif(not hasattr(os, "sched_getaffinity"), reason="needs processor affinity")
def test_a_slot_job_is_not_held_to_the_first_cpus(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """M23.5b's second read: in a compute manager's slot the container's own CPUs hold the solver;
    holding it to the first CPUs of the host would put every unpinned slot's solver on them."""
    from clearfea_worker import solver
    from clearfea_worker.manager.messages import JOB_IO, RELAYED

    available = len(os.sched_getaffinity(0))
    lines: list[str] = []
    ccx = fake_solver(
        tmp_path, "import os\ntime.sleep(0.5)\nprint(len(os.sched_getaffinity(0)), flush=True)"
    )
    machine = SimulatedMachine(size="one", cores=1, memoryLimitBytes=2**40)
    monkeypatch.setenv(JOB_IO, RELAYED)
    assert solver.in_a_slot()
    run_calculix(deck(tmp_path), lines.append, threading.Event(), ccx, machine)
    assert lines == [f"{available}\n"]
    monkeypatch.delenv(JOB_IO)
    assert not solver.in_a_slot()
