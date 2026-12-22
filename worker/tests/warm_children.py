# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine's child processes, started warm for the tests (M24.31, ADR-393).

Every import, prepare and mesh job runs two to five child processes, ``python -P -m <module>
<job folder>`` (`clearfea_worker.prep.child`), and each spends a second or more loading the
OpenCASCADE bindings, Gmsh, numpy and the schemas before it reads its job. For a real part that is
little; in the tests, whose models are small, it was most of the time.

So each test process keeps one *template*: this file, run by ``python -P``, which has loaded those
libraries and done nothing with them. A child is a fork of it that takes the job's working folder,
environment, standard input, output and error, and runs the module as ``__main__`` with the
arguments it was given. It is still a process of its own per job, ended by the module's own exit,
by a signal, or by the job being stopped, and the template never opens a model, so nothing passes
from one job to the next.

What a fork cannot show is what differs from one start of Python to the next: the children of one
template have the libraries at the same addresses and the same seed for the order of sets. A test
that a job writes the same file every time, or that is about how a child starts, therefore takes
the fixture ``cold_children`` (`conftest.py`), which starts each child as the worker does.
``CLEARFEA_COLD_CHILDREN=1`` does so for a whole run, and so does any system but Linux, whose
sockets and safe forks this is written for. `test_warm_children.py` holds the two ways to the same
files, module by module.
"""

import contextlib
import gc
import io
import json
import os
import runpy
import selectors
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import warnings
from typing import IO, Any

#: What the children load, loaded once in the template: the modules they run, and the libraries
#: those import when they first need them.
LIBRARIES = (
    "numpy",
    "scipy.spatial",
    "gmsh",
    "OCP.OCP",
    "mesh0_mesher.worker.geometry_worker",
    "mesh0_mesher.worker.mesh_worker",
    "clearfea_worker.prep.references",
    "clearfea_worker.prep.apply",
    "clearfea_worker.prep.finish",
    "clearfea_worker.prep.mesh_engine",
    "clearfea_worker.prep.mesh_finish",
)
#: The longest request (its environment is most of it).
REQUEST_BYTES = 1 << 17


# ---- the template (a process of its own) ---------------------------------------------------------


def _tell(report: int, number: int) -> None:
    """A line for the test process, which may have stopped listening."""
    with contextlib.suppress(BrokenPipeError):
        os.write(report, f"{number}\n".encode())


def _serve(control: socket.socket) -> dict[str, Any]:
    """Forks a child for each request until the test process is gone. Returns only in a fork,
    with its request."""
    reports: dict[int, int] = {}
    awake, wake = os.pipe()
    os.set_blocking(wake, False)
    signal.signal(signal.SIGCHLD, lambda *_: None)
    signal.set_wakeup_fd(wake)
    ready = selectors.DefaultSelector()
    ready.register(control, selectors.EVENT_READ)
    ready.register(awake, selectors.EVENT_READ)
    while True:
        for key, _ in ready.select():
            if key.fd == awake:
                os.read(awake, 512)
                while reports:
                    pid, status = os.waitpid(-1, os.WNOHANG)
                    if pid == 0:
                        break
                    report = reports.pop(pid)
                    _tell(report, os.waitstatus_to_exitcode(status))
                    os.close(report)
                continue
            message, fds, _, _ = socket.recv_fds(control, REQUEST_BYTES, 4)
            if not message:
                os._exit(0)
            pid = os.fork()
            if pid == 0:
                signal.set_wakeup_fd(-1)
                signal.signal(signal.SIGCHLD, signal.SIG_DFL)
                for target, fd in enumerate(fds[:3]):
                    os.dup2(fd, target)
                ready.close()
                os.closerange(3, max([*fds, *reports.values(), control.fileno(), wake]) + 1)
                control.detach()
                return dict(json.loads(message))
            for fd in fds[:3]:
                os.close(fd)
            reports[pid] = fds[3]
            _tell(fds[3], pid)


def _main() -> None:
    for name in sys.argv[2:]:
        __import__(name)
    # What is loaded is left out of a child's garbage collections, the last one at its end above
    # all, which would otherwise walk and copy every object of the libraries (0.35 s a child).
    gc.collect()
    gc.freeze()
    request = _serve(socket.socket(fileno=int(sys.argv[1])))
    # From here on this is the child.
    os.chdir(request["cwd"])
    os.environ.clear()
    os.environ.update(request["env"])
    sys.argv = ["-m", *request["arguments"]]
    # runpy warns of a module the template has loaded; it runs it afresh all the same.
    warnings.filterwarnings("ignore", message=".*found in sys.modules after import", append=True)
    runpy.run_module(request["module"], run_name="__main__", alter_sys=True)


# ---- in the test process -------------------------------------------------------------------------


class Child:
    """What `clearfea_worker.prep.child` uses of `subprocess.Popen`, for a fork of the template."""

    def __init__(self, pid: int, stdout: IO[str], report: IO[bytes]) -> None:
        self.pid = pid
        self.stdout = stdout
        self.returncode: int | None = None
        self._report = report

    def wait(self) -> int:
        if self.returncode is None:
            self.returncode = int(self._report.readline())
            self._report.close()
        return self.returncode

    def kill(self) -> None:
        if self.returncode is None:
            try:
                os.kill(self.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass


class Template:
    """The template of this test process, started at its first child."""

    def __init__(self, libraries: tuple[str, ...] = LIBRARIES) -> None:
        self._libraries = libraries
        self._control: socket.socket | None = None
        self._process: subprocess.Popen[bytes] | None = None
        self._errors: IO[bytes] = tempfile.TemporaryFile()  # noqa: SIM115 (closed by `close`)
        self._lock = threading.Lock()  # a fixture may start several children at once
        #: How many children it has started.
        self.started = 0

    def _start(self) -> socket.socket:
        ours, theirs = socket.socketpair(socket.AF_UNIX, socket.SOCK_SEQPACKET)
        # Standard streams of the kinds a child's are (a pipe out, a file for errors), so that
        # Python sets them up as it does a child's; every fork puts its own in their place.
        with theirs:
            self._process = subprocess.Popen(
                [sys.executable, "-P", __file__, str(theirs.fileno()), *self._libraries],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=self._errors,
                pass_fds=[theirs.fileno()],
                # One BLAS thread: a process is forked safely only while it has a single thread.
                env={**os.environ, "OPENBLAS_NUM_THREADS": "1"},
            )
        self._control = ours
        return ours

    def popen(self, command: list[str], **options: Any) -> Any:
        """A child for ``command``, as `subprocess.Popen` would start it; the real one for
        anything but the engine's ``python -P -m <module>``."""
        if command[:3] != [sys.executable, "-P", "-m"] or command[3] not in self._libraries:
            return subprocess.Popen(command, **options)
        with self._lock:
            control = self._control or self._start()
            self.started += 1
        request = {
            "module": command[3],
            "arguments": command[4:],
            "cwd": str(options["cwd"]),
            "env": dict(os.environ),
        }
        out, their_out = os.pipe()
        report, their_report = os.pipe()
        nothing = os.open(os.devnull, os.O_RDONLY)
        fds = [nothing, their_out, options["stderr"].fileno(), their_report]
        try:
            with contextlib.suppress(BrokenPipeError):  # an ended template: said below
                socket.send_fds(control, [json.dumps(request).encode()], fds)
        finally:
            for fd in (nothing, their_out, their_report):
                os.close(fd)
        said = os.fdopen(report, "rb")
        pid = said.readline()
        if not pid:
            self._errors.seek(0)
            words = self._errors.read().decode(errors="replace")
            raise RuntimeError(f"the template of the engine's child processes has ended: {words}")
        stdout = io.open(out, encoding=options["encoding"], errors=options["errors"])  # noqa: UP020
        return Child(int(pid), stdout, said)

    def close(self) -> None:
        if self._control is not None and self._process is not None:
            self._control.close()
            self._control = None
            self._process.wait(timeout=10)
            if self._process.stdout is not None:
                self._process.stdout.close()
        self._errors.close()


if __name__ == "__main__":
    _main()
