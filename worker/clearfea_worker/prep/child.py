# SPDX-License-Identifier: AGPL-3.0-or-later
"""One child process per engine job, its JSON lines turned into the job's stage and log (SPEC 4.9
items 1 and 2, M20.2a).

The engine's workers write one JSON object per line on stdout (`mesh0_mesher.worker.ipc`):
``progress`` (a percentage, a phase and a message), ``log`` (a level and a text), ``stage`` (a
stage that may need a fallback), ``result`` and ``error``. ClearFEA's own child (`finish.py`)
writes the same events. Gmsh keeps global state, so every job gets a process of its own; the
worker's process never loads Gmsh or the kernel for it.
"""

import json
import queue
import subprocess
import sys
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

#: How often the reader looks at the job's stop flag while the child is quiet (seconds).
POLL_SECONDS = 0.25
#: Most characters of the child's standard error kept for the job's log.
STDERR_TAIL_CHARS = 4000


@dataclass
class Outcome:
    """What a child process said and how it ended."""

    returncode: int
    result: dict[str, Any] | None = None
    error: dict[str, Any] | None = None
    stderr: str = ""
    events: list[dict[str, Any]] = field(default_factory=list)

    @property
    def succeeded(self) -> bool:
        return self.returncode == 0 and self.result is not None and self.error is None


class Stopped(Exception):
    """The job was asked to stop while the child ran; the child was killed."""


def _read(stream: Any, lines: "queue.Queue[str | None]") -> None:
    for line in stream:
        lines.put(line)
    lines.put(None)


def run(
    module: str,
    job_dir: Path,
    *,
    on_event: Callable[[dict[str, Any]], None],
    stopped: Callable[[], bool] = lambda: False,
) -> Outcome:
    """Runs ``python -P -m <module> <job_dir>`` and passes each event to ``on_event``.

    ``stopped`` is asked between lines; once it answers True the child is killed and Stopped is
    raised. A line that is not a JSON object is passed on as a log event.
    """
    stderr_path = job_dir / f"{module.rsplit('.', 1)[-1]}.stderr"
    with stderr_path.open("w", encoding="utf-8") as stderr:
        process = subprocess.Popen(
            # -P: the job folder, the child's working folder, is never searched for modules.
            [sys.executable, "-P", "-m", module, str(job_dir)],
            stdout=subprocess.PIPE,
            stderr=stderr,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            cwd=job_dir,
        )
        lines: queue.Queue[str | None] = queue.Queue()
        reader = threading.Thread(target=_read, args=(process.stdout, lines), daemon=True)
        reader.start()
        outcome = Outcome(returncode=-1)
        try:
            while True:
                try:
                    line = lines.get(timeout=POLL_SECONDS)
                except queue.Empty:
                    if stopped():
                        raise Stopped() from None
                    continue
                if line is None:
                    break
                event = _event(line)
                if event is None:
                    continue
                outcome.events.append(event)
                kind = event.get("event")
                if kind == "result":
                    outcome.result = event
                elif kind == "error":
                    outcome.error = event
                on_event(event)
                if stopped():
                    raise Stopped()
            outcome.returncode = process.wait()
        except BaseException:
            process.kill()
            process.wait()
            raise
        finally:
            reader.join(timeout=5)
    text = stderr_path.read_text(encoding="utf-8", errors="replace")
    outcome.stderr = text[-STDERR_TAIL_CHARS:]
    return outcome


def _event(line: str) -> dict[str, Any] | None:
    text = line.strip()
    if not text:
        return None
    try:
        event = json.loads(text)
    except json.JSONDecodeError:
        return {"event": "log", "level": "info", "text": text}
    if not isinstance(event, dict):
        return {"event": "log", "level": "info", "text": text}
    return event


def emit(event: str, **payload: Any) -> None:
    """Writes one event line, as the engine's workers do (for ClearFEA's own child)."""
    payload["event"] = event
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()
