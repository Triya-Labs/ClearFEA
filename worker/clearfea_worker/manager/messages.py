# SPDX-License-Identifier: AGPL-3.0-or-later
"""What a job container tells the compute manager, and how the manager reads it (M24.15, ADR-337).

A job container has no network and no credential: the manager moves its files and speaks to the
API for it. The job tells the manager its stage, its log text and, at the end, its outcome, as
lines of JSON on its standard output, which Docker keeps in the container's log store (held by
the container's log options) and the manager reads back. Each line is at most MAX_LINE_BYTES, the
heartbeat's log limit; Docker cuts a longer line into frames of 16 KiB, which the manager joins
again. Whatever is not a message, and any line longer than the limit, is passed on as log text,
up to the job's log cap (LOG_STREAM_CHARS). The job's id, its worker id, its files' names and
their links are the manager's own claim's, never anything the job says.

    {"stage": "meshing"}
    {"progress": [1, 3]}                                  a solve's steps finished of steps (M23.2c)
    {"log": "text, as the job's log shows it"}
    {"outcome": "a piece of the outcome's JSON text"}    as many as it takes, in order
    {"outcomeEnd": 1234}                                  the outcome's length in characters
"""

import json
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from ..jobs import LogQueue
from ..spec.jobs_schema import FailureCategory

#: Set in a job container's environment by a manager that moves its files and relays its messages.
#: A job without it was started by a manager from before M24.15, which gave it the API's address
#: and the worker token, and does its own transfers and heartbeats as it did then.
JOB_IO = "CLEARFEA_JOB_IO"
RELAYED = "manager"

#: Where the manager writes the job's downloads, and where the job leaves the files the manager
#: uploads, below the container's scratch volume (containers.SCRATCH).
INPUTS = "inputs"
OUTPUTS = "outputs"

#: The longest line the manager takes as a message, its newline left out: the heartbeat's log limit
#: (HeartbeatRequest.log in jobs.schema.json, 64 KiB).
MAX_LINE_BYTES = 65536
#: The longest stage the manager passes on; a stage is a word or two (downloading, meshing).
MAX_STAGE_CHARS = 200
#: The longest outcome the manager takes, in characters of its JSON text. The API keeps a job's
#: result in one database row, which holds 2 MB at most, so a longer one could not be recorded;
#: and the manager reads an outcome into memory whole, in every slot at once, in a container of
#: 1 GiB (infra/vps/clearfea-manager.service), where 9 MiB of text can take 370 MiB.
MAX_OUTCOME_CHARS = 2_000_000
#: Said in the job's log where a line of its output was longer than MAX_LINE_BYTES.
LINE_CUT_NOTE = "\n[ClearFEA] A line of the job's output was longer than 64 KiB; the rest is cut.\n"


class JobOutcome(BaseModel):
    """How the job ended, as the job says. The manager reports it with the time it measured
    itself; the failure's category stays the job's word (ADR-334 item 3)."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["succeeded", "failed", "stopped"]
    result: dict[str, Any] | None = None
    category: FailureCategory | None = None
    cause: str | None = Field(None, min_length=1)
    message: str | None = Field(None, min_length=1)
    #: A mesh job's evidence (FailureEvidence), checked by the API client when it is sent.
    evidence: dict[str, Any] | None = None
    #: The largest resident memory of the job's solver, as the job measured it (M12.2).
    peak_memory_bytes: int | None = Field(None, ge=0)
    #: A solve's crashed attempt (ADR-108), as the job measured it: left out of the time the
    #: manager measured, never more than that.
    uncharged_ms: int = Field(0, ge=0)

    @model_validator(mode="after")
    def _complete(self) -> "JobOutcome":
        if self.status == "failed" and (self.category is None or self.cause is None):
            raise ValueError("A failed job names its category and cause.")
        if self.status == "succeeded" and self.result is None:
            raise ValueError("A job that succeeded has a result.")
        return self


# The job's side ----------------------------------------------------------------------------------


def _line(message: dict[str, Any]) -> bytes:
    text = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
    # A lone surrogate (text read from a process with surrogate escapes) becomes a "?".
    return (text + "\n").encode(errors="replace")


def _pieces(key: str, text: str) -> Iterator[bytes]:
    """``text`` as lines {key: piece}, each within MAX_LINE_BYTES with its newline, whatever JSON's
    escapes make of it."""
    at = 0
    size = 16384
    while at < len(text):
        while True:
            line = _line({key: text[at : at + size]})
            if len(line) <= MAX_LINE_BYTES or size == 1:
                break
            size //= 2
        yield line
        at += size
        size = 16384


def stage_line(stage: str) -> bytes:
    return _line({"stage": stage[:MAX_STAGE_CHARS]})


def progress_line(steps_done: int, steps: int) -> bytes:
    """A solve of several steps: its steps finished of steps (M23.2c, ADR-374). A manager from
    before M23.2c passes the line on as log text."""
    return _line({"progress": [steps_done, steps]})


def log_lines(text: str) -> Iterator[bytes]:
    return _pieces("log", text)


def outcome_lines(outcome: JobOutcome) -> Iterator[bytes]:
    text = outcome.model_dump_json(exclude_none=True)
    yield from _pieces("outcome", text)
    yield _line({"outcomeEnd": len(text)})


# The manager's side ------------------------------------------------------------------------------


def _is_progress(value: object) -> bool:
    """Two whole numbers, steps finished of steps, the first no more than the second, and at
    least two steps: what a heartbeat's progress may carry (JobProgress in jobs.schema.json)."""
    return (
        isinstance(value, list)
        and len(value) == 2
        and all(type(n) is int for n in value)
        and 0 <= value[0] <= value[1]
        and 2 <= value[1] <= 10000
    )


@dataclass
class OutputReader:
    """Reads a job container's output, frame by frame as Docker's log store hands it back, into
    the job's stage, its log text (held to the job's log cap) and its outcome. Frames written
    before ``forward_from_ns`` (a container a restarted manager follows again, whose earlier log
    text an earlier manager sent) give their stage and outcome but no log text."""

    forward_from_ns: int = 0
    stage: str | None = None
    #: A solve's (steps finished, steps), as the job last said (M23.2c); None until it says.
    progress: tuple[int, int] | None = None
    log: LogQueue = field(default_factory=LogQueue)
    #: The outcome once its last piece has come, or why it could not be read.
    outcome: JobOutcome | None = None
    outcome_problem: str | None = None
    _line: bytearray = field(default_factory=bytearray)
    _cut: bool = False
    _outcome: list[str] = field(default_factory=list)
    _outcome_chars: int = 0

    def frame(self, payload: bytes, at_ns: int = 0) -> None:
        """One frame of the container's standard output: a whole line with its newline, a piece
        of a longer one, or any other bytes."""
        forward = at_ns >= self.forward_from_ns
        while payload:
            end = payload.find(b"\n")
            piece, payload = (payload, b"") if end < 0 else (payload[:end], payload[end + 1 :])
            if not self._cut:
                room = MAX_LINE_BYTES - len(self._line)
                if len(piece) > room:
                    self._line += piece[:room]
                    self._text(bytes(self._line).decode(errors="replace") + LINE_CUT_NOTE, forward)
                    self._line.clear()
                    self._cut = True
                else:
                    self._line += piece
            if end >= 0:
                if not self._cut:
                    self._message(bytes(self._line), forward)
                self._line.clear()
                self._cut = False

    def ended(self) -> None:
        """The container has ended: a last line without its newline is read as it is."""
        if self._line and not self._cut:
            self._message(bytes(self._line), True)
        self._line.clear()
        self._cut = False

    def _text(self, text: str, forward: bool) -> None:
        if forward and text:
            self.log.add(text)

    def _message(self, raw: bytes, forward: bool) -> None:
        text = raw.decode(errors="replace")
        try:
            message = json.loads(text) if text.startswith("{") else None
        except ValueError:
            message = None
        if not isinstance(message, dict) or len(message) != 1:
            self._text(text + "\n", forward)
            return
        [(key, value)] = message.items()
        if key == "stage" and isinstance(value, str):
            self.stage = value[:MAX_STAGE_CHARS] or None
        elif key == "progress" and _is_progress(value):
            self.progress = (value[0], value[1])
        elif key == "log" and isinstance(value, str):
            self._text(value, forward)
        elif key == "outcome" and isinstance(value, str):
            self._outcome_piece(value)
        elif key == "outcomeEnd" and isinstance(value, int):
            self._outcome_end(value)
        else:
            self._text(text + "\n", forward)

    def _outcome_piece(self, piece: str) -> None:
        if self._outcome_chars > MAX_OUTCOME_CHARS:
            # Refused already, and nothing of it kept: the rest of it is passed over.
            return
        if self.outcome is not None or self.outcome_problem is not None:
            self.outcome, self.outcome_problem = None, "The job wrote more after its outcome."
            return
        self._outcome_chars += len(piece)
        if self._outcome_chars > MAX_OUTCOME_CHARS:
            self.outcome_problem = f"The job's outcome is over {MAX_OUTCOME_CHARS} characters."
            self._outcome.clear()
            return
        self._outcome.append(piece)

    def _outcome_end(self, length: int) -> None:
        if self._outcome_chars > MAX_OUTCOME_CHARS:
            return
        if self.outcome is not None or self.outcome_problem is not None:
            self.outcome, self.outcome_problem = None, "The job wrote more after its outcome."
            return
        text = "".join(self._outcome)
        self._outcome.clear()
        if len(text) != length:
            self.outcome_problem = (
                f"The job's outcome is {len(text)} characters, not the {length} it said."
            )
            return
        try:
            self.outcome = JobOutcome.model_validate_json(text)
        except ValidationError as error:
            self.outcome_problem = f"The job's outcome is not one: {error}"
