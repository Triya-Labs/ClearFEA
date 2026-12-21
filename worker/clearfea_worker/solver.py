# SPDX-License-Identifier: AGPL-3.0-or-later
"""Runs CalculiX on a deck as a supervised child process and passes its output on (ADR-030).

The solver's console output is the run's log: each line goes to ``on_output`` as it is
written, so the API can stream it, and the whole log is kept in ``solver.log`` beside the
deck. A crash of the solver ends only the child process, never the worker.

A run of several steps (load cases, or a thermal stress run's heat and stress steps) says how far
it has got, as steps finished of steps, from CalculiX's status file (M23.2c, ADR-374, ADR-321
reading 10); a run of one step says nothing until it ends.

On one physical machine a run's machine size is simulated (M8.5, ADR-082): the solver is held
to the size's cores and stopped as out of memory when its resident memory passes the size's
usable memory, as the kernel would stop it on a real machine of that size.
"""

import logging
import os
import shutil
import signal
import subprocess
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from .spec.simulation_schema import SimulatedMachine

#: How often the supervisor checks for a cancellation, and the solver's memory, while it runs.
POLL_SECONDS = 0.1
#: How long a cancelled solver may take to stop before it is killed.
TERMINATE_SECONDS = 5.0
#: What SPOOLES writes to spooles.out when it meets a zero pivot (ccx 2.21, spooles.c).
SPOOLES_SINGULAR = "matrix found to be singular"

log = logging.getLogger(__name__)
#: How often the supervisor reads the solver's status file while it runs (M23.2c).
STATUS_SECONDS = 1.0
#: How close to its period a step's time must be for the step to be finished: every step the deck
#: generator writes has CalculiX's default period, 1 (``*STATIC``, ``*HEAT TRANSFER``, ``1.0,
#: 1.0``), which the status file prints as 0.1000000E+01.
STEP_PERIOD = 1.0
STEP_TIME_TOLERANCE = 1e-6


def deck_steps(deck: Path) -> int:
    """The steps of a deck: its ``*STEP`` lines, in any case (CalculiX's keywords are not case
    sensitive). ``*INCLUDE`` is never written by the deck generator, so the deck holds them all."""
    count = 0
    with deck.open(encoding="utf-8", errors="replace") as text:
        for line in text:
            if line[:1] != "*":
                continue
            head = line.strip().upper()
            if head.startswith("*STEP") and (len(head) == 5 or head[5] in " ,"):
                count += 1
    return count


def steps_done(status: str, steps: int) -> int:
    """The steps of ``steps`` that the solver has finished, by its status file (``<deck>.sta``).

    CalculiX writes a line to it for each increment it has finished, after a heading:

        SUMMARY OF JOB INFORMATION
         STEP      INC     ATT   ITRS     TOT TIME     STEP TIME           INC TIME
            1        1       1       1  0.1000000E+01  0.1000000E+01  0.1000000E+01

    A step is finished once a later step has a line, or its own last line reaches its period
    (STEP_PERIOD). A line whose attempt did not converge (its ATT column carries a ``U``) and any
    line that is not one of these, such as the heading or a line cut while it is written, are
    passed over. Never more than ``steps``."""
    last_step = 0
    last_time = 0.0
    for line in status.splitlines():
        fields = line.split()
        if len(fields) != 7 or not all(f.isdigit() for f in fields[:4]):
            continue
        try:
            step, step_time = int(fields[0]), float(fields[5])
        except ValueError:
            continue
        if step >= last_step:
            last_step, last_time = step, step_time
    if last_step == 0:
        return 0
    finished = last_time >= STEP_PERIOD * (1 - STEP_TIME_TOLERANCE)
    return max(0, min(steps, last_step - 1 + (1 if finished else 0)))


class _StatusWatch:
    """Reads the solver's status file every STATUS_SECONDS while it runs, and tells
    ``on_progress`` the steps finished of steps whenever that changes: at the start too, with
    none finished, so a solve begun again (the fallback solver) starts from nothing. Only for a
    deck of two steps or more."""

    def __init__(
        self,
        deck: Path,
        on_progress: Callable[[int, int], None] | None,
        clock: Callable[[], float],
    ) -> None:
        self._status = deck.with_suffix(".sta")
        self._clock = clock
        self._on_progress = on_progress
        self._done: int | None = None
        self._next = 0.0
        self._steps = 0
        try:
            self._steps = deck_steps(deck) if on_progress is not None else 0
            if self._steps >= 2:
                self._tell(0)
        except Exception:  # noqa: BLE001 - progress never changes a solve (M23.2c)
            self._give_up()

    def _give_up(self) -> None:
        """Progress is only shown: whatever goes wrong with it, the solve goes on as if it had
        none, and nothing more is read or told."""
        log.warning("The solve's progress cannot be read; it goes on without", exc_info=True)
        self._steps = 0

    def _tell(self, done: int) -> None:
        if done != self._done and self._on_progress is not None:
            self._done = done
            self._on_progress(done, self._steps)

    def look(self) -> None:
        if self._steps < 2 or self._clock() < self._next:
            return
        try:
            self._next = self._clock() + STATUS_SECONDS
            try:
                text = self._status.read_text(encoding="utf-8", errors="replace")
            except OSError:
                return  # Not written yet.
            # Steps are never taken back while the solver runs.
            self._tell(max(self._done or 0, steps_done(text, self._steps)))
        except Exception:  # noqa: BLE001 - progress never changes a solve (M23.2c)
            self._give_up()


#: The one solver that is given more than one thread when a job asks for it (ADR-321 reading 8,
#: ADR-324); every other solver runs on one.
THREADED_SOLVER = "pastix"


#: The worker's setting, and the variable the compute manager gives each job container, that is
#: the solver threads of the slot the job runs in (M23.5b, ADR-378): 2 in a Standard slot of table
#: 1, 1 in a Quick or Light slot, and 1 where it is not set.
SLOT_THREADS = "CLEARFEA_SOLVER_THREADS"
#: The most a slot may give: the manager's own MAX_THREADS.
MAX_SLOT_THREADS = 256


def slot_threads(env: dict[str, str] | None = None) -> int:
    """The solver threads of the slot this job runs in, from SLOT_THREADS; 1 where it is not set.
    Raises ValueError for anything but a whole number from 1 to MAX_SLOT_THREADS, which the
    worker's settings check at its start."""
    raw = (os.environ if env is None else env).get(SLOT_THREADS, "").strip()
    if raw == "":
        return 1
    if not (raw.isascii() and raw.isdigit()) or not 1 <= int(raw) <= MAX_SLOT_THREADS:
        raise ValueError(
            f"{SLOT_THREADS} must be a whole number from 1 to {MAX_SLOT_THREADS}, got {raw!r}."
        )
    return int(raw)


def solver_threads(
    solver: str | None,
    threads: int | None,
    slot: int = 1,
    machine: SimulatedMachine | None = None,
) -> int:
    """The equation solver's threads for a job of ``solver`` that asked for ``threads``: PaStiX
    gets the count asked, or else its slot's ``slot`` (M23.5b; the run's own count, the
    verification account's, wins over the slot's), never more than the cores of the ``machine``
    size it is held to; every other solver one, whatever the job or the slot says."""
    if solver != THREADED_SOLVER:
        return 1
    count = max(1, threads or slot or 1)
    return count if machine is None else max(1, min(count, machine.cores))


def solver_environment(
    base: dict[str, str] | None = None, solver: str | None = None, threads: int | None = None
) -> dict[str, str]:
    """CalculiX's environment: one thread for everything, whatever else is set (ADR-048,
    ADR-063), except PaStiX when the job asks for more (M23.4a, ADR-324).

    ccx 2.21's multithreaded SPOOLES (CCX_NPROC_EQUATION_SOLVER, or OMP_NUM_THREADS when that
    is unset) now and then returns a wrong solution: solved 20 times on 4 threads, two of the
    support check's decks (elastic support, turned support) came out off by up to 240 and 25
    percent of their largest value, and V-07 and V-24 once failed make verify by up to 200
    percent, while every single-threaded solve was identical (M2.11). PaStiX's own OpenMP loops
    follow OMP_NUM_THREADS; left unset, OpenMP starts a thread per core that spins against
    PaStiX's single worker, which cost 8 to 14 s on a 3,000-element mesh (ADR-063). So
    OMP_NUM_THREADS is 1 too: a run takes the same time on every machine size (ADR-049).

    A PaStiX job gets its slot's count (``slot_threads``: two in a Standard slot since M23.5b,
    where the host benchmark, with every slot busy, measured two threads 23 and 37 percent sooner
    with the same answers, ADR-377, ADR-378), or the N a job asks for (the verification account's
    host benchmark, M23.4a), in both; CalculiX's element loops then follow
    OMP_NUM_THREADS too. Two more settings come with more than one thread, measured on a 50,000
    element block held to two cores (ADR-324 item 1): OpenBLAS, which reads OMP_NUM_THREADS when
    OPENBLAS_NUM_THREADS is unset, would start threads of its own inside each of PaStiX's (its
    factorization took 61 s against 14 s on one thread), so it is held to one; and OpenMP's
    threads, which spin while they wait, held PaStiX's set-up of its matrix for 19 s against
    under 1 s, so they wait passively (OMP_WAIT_POLICY). With both the run took 17 s against 25 s.
    SPOOLES and the iterative solvers stay on one thread, and a one-thread environment is the
    same as before.
    """
    count = solver_threads(solver, threads)
    env = dict(os.environ if base is None else base)
    env["CCX_NPROC_EQUATION_SOLVER"] = str(count)
    env["OMP_NUM_THREADS"] = str(count)
    if count > 1:
        env["OPENBLAS_NUM_THREADS"] = "1"
        env["OMP_WAIT_POLICY"] = "PASSIVE"
    return env


@dataclass(frozen=True)
class SolverRun:
    """How a solver process ended. ``returncode`` is None when it was cancelled.
    ``peak_memory_bytes`` is the largest resident memory seen, None where it cannot be read."""

    returncode: int | None
    log_path: Path
    out_of_memory: bool = False
    peak_memory_bytes: int | None = None

    @property
    def cancelled(self) -> bool:
        return self.returncode is None and not self.out_of_memory

    @property
    def crashed(self) -> bool:
        """Whether the solver was ended by a signal it did not get from the worker or the kernel's
        out-of-memory killer: a crash, such as the 32-bit PaStiX build's SIGSEGV at about 331,000
        nodes (ADR-048) or its heap assertion on a frequency step (ADR-072). A deck CalculiX
        refuses ends with an exit status and ``*ERROR`` lines instead (ADR-030)."""
        return self.returncode is not None and self.returncode < 0

    def singular(self) -> bool:
        """Whether the equation solver found the stiffness matrix singular (M8.4): the supports
        and bonds leave part of the model free to move, which the deck generator's rigid-body
        check (ADR-039, ADR-061) does not always catch. Only SPOOLES says so: it writes it to
        ``spooles.out`` beside the deck and exits with status 255 (spooles.c; checked with ccx
        2.21 on a body that nothing joins to the held one). PaStiX and the iterative solvers
        return a solution all the same (checked on the same deck in the worker image), so a
        singular model on them is not caught here."""
        if self.returncode in (None, 0):
            return False
        spooles = self.log_path.with_name("spooles.out")
        return spooles.is_file() and SPOOLES_SINGULAR in spooles.read_text(
            encoding="utf-8", errors="replace"
        )

    def errors(self) -> list[str]:
        """CalculiX's ``*ERROR`` lines, which it prints for every fatal problem."""
        text = self.log_path.read_text(encoding="utf-8", errors="replace")
        return [line.strip() for line in text.splitlines() if "*ERROR" in line]


def solver_command(deck: Path, executable: str = "ccx") -> list[str]:
    """``ccx -i <name>``, line-buffered through ``stdbuf`` when it is available, so the log
    arrives line by line instead of in blocks of a pipe buffer."""
    command = [executable, "-i", deck.stem]
    stdbuf = shutil.which("stdbuf")
    return [stdbuf, "-oL", "-eL", *command] if stdbuf else command


def resident_bytes(pid: int) -> int | None:
    """The process's resident memory, from /proc; None where there is no /proc or no process."""
    try:
        pages = int(Path(f"/proc/{pid}/statm").read_text().split()[1])
    except (OSError, IndexError, ValueError):
        return None
    return pages * os.sysconf("SC_PAGE_SIZE")


def in_a_slot() -> bool:
    """Whether this job runs in a slot's container of the compute manager, whose CPUs (a CPU set
    or a share of the host's) hold the solver already. An unpinned slot's container sees every CPU
    of the host, so holding the solver to the first of them would put every unpinned slot's solver
    on the same CPUs (M23.5b's second read)."""
    from .manager.messages import JOB_IO, RELAYED

    return os.environ.get(JOB_IO) == RELAYED


def hold_to_cores(pid: int, cores: int) -> None:
    """Lets the process run on ``cores`` of the processors the worker may use, the first ones;
    on all of them when it has fewer. It keeps the simulated size honest about its processors: a
    PaStiX run on more threads (ADR-324, ADR-378) never asks for more than its size's cores (the
    API refuses a run's own count over them, and ``solver_threads`` holds a slot's to them)."""
    if not hasattr(os, "sched_setaffinity"):
        return
    available = sorted(os.sched_getaffinity(0))
    if cores < len(available):
        try:
            os.sched_setaffinity(pid, available[:cores])
        except OSError:
            pass  # The solver ended already.


def killed_by_kernel(returncode: int) -> bool:
    """A solver killed outright by SIGKILL that the worker did not send: on Linux the kernel's
    out-of-memory killer, when the real machine (or the container) runs out before the limit."""
    return returncode == -signal.SIGKILL


def run_calculix(
    deck: Path,
    on_output: Callable[[str], None],
    cancelled: threading.Event,
    executable: str = "ccx",
    machine: SimulatedMachine | None = None,
    solver: str | None = None,
    threads: int | None = None,
    on_progress: Callable[[int, int], None] | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> SolverRun:
    """Solves ``deck`` (a ``.inp`` file) in its own directory; results land beside it. With a
    ``machine``, the solver runs on its cores and is killed once its resident memory passes the
    machine's limit, which the result reports as ``out_of_memory``. ``solver`` is the equation
    solver the deck names and ``threads`` the count ``solver_threads`` gave the job, which only
    PaStiX is given (``solver_environment``). For a deck of several steps, ``on_progress`` is told
    the steps finished of steps as the status file shows them (``_StatusWatch``)."""
    log_path = deck.with_name("solver.log")
    deck.with_suffix(".sta").unlink(missing_ok=True)
    watch = _StatusWatch(deck, on_progress, clock)
    with log_path.open("w", encoding="utf-8") as log:
        process = subprocess.Popen(
            solver_command(deck, executable),
            cwd=deck.parent,
            stdin=subprocess.DEVNULL,
            env=solver_environment(solver=solver, threads=threads),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )

        def pump() -> None:
            assert process.stdout is not None
            for line in process.stdout:
                log.write(line)
                on_output(line)

        reader = threading.Thread(target=pump, daemon=True)
        reader.start()
        if machine is not None and not in_a_slot():
            hold_to_cores(process.pid, machine.cores)
        peak: int | None = None
        out_of_memory = False
        while True:
            try:
                returncode: int | None = process.wait(timeout=POLL_SECONDS)
                break
            except subprocess.TimeoutExpired:
                watch.look()
                resident = resident_bytes(process.pid)
                if resident is not None:
                    peak = max(peak or 0, resident)
                limit = None if machine is None else machine.memory_limit_bytes
                if resident is not None and limit is not None and resident > limit:
                    # As the kernel would on a machine of this size: no warning, no clean-up.
                    process.kill()
                    process.wait()
                    out_of_memory = True
                    returncode = None
                    break
                if cancelled.is_set():
                    process.terminate()
                    try:
                        process.wait(timeout=TERMINATE_SECONDS)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()
                    returncode = None
                    break
        reader.join()
    if returncode is not None and killed_by_kernel(returncode):
        out_of_memory, returncode = True, None
    return SolverRun(returncode, log_path, out_of_memory, peak)
