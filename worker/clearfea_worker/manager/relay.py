# SPDX-License-Identifier: AGPL-3.0-or-later
"""One try of a job whose files and messages the compute manager relays (M24.15, ADR-337): what
the manager holds of it while its container is filled, runs and is emptied, and the time it
reports for it."""

import html
import re
import threading
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from typing import Literal

from ..api import ApiClient, ClaimedJob
from ..spec.jobs_schema import Metering
from .messages import JobOutcome, OutputReader

#: Where a try is: its inputs going in (a thread of its own), its container running (the main
#: loop), its outputs going out and its outcome reported (a thread of its own), or over.
Phase = Literal["filling", "running", "finishing", "done"]

#: The most a try's time may be, as the API takes it (jobs.schema.json, Metering.billableMs).
MAX_BILLABLE_MS = 2_592_000_000


@dataclass
class LogCursor:
    """Where the manager is in a container's log store. Docker gives the frames at the time asked
    for again (its ``since`` takes them in), and a line cut into 16 KiB frames has one time for
    every frame, so the frames already read at the last time are counted and passed over."""

    at_ns: int = 0
    seen_at: int = 0

    def new(self, frames: Iterable[tuple[int, bytes]]) -> Iterator[tuple[int, bytes]]:
        skip, at = self.seen_at, self.at_ns
        for time_ns, payload in frames:
            if time_ns < at:
                continue
            if time_ns == at and skip > 0:
                skip -= 1
                continue
            if time_ns == self.at_ns:
                self.seen_at += 1
            else:
                self.at_ns, self.seen_at = time_ns, 1
            yield time_ns, payload


@dataclass
class Try:
    """One try of a relayed job in a slot."""

    #: The claim as the API gave it, with its links: the only source of the job's id, its files'
    #: names and their links. The container's output never names any of them.
    job: ClaimedJob
    #: The worker id that holds the job, and a client that speaks as it.
    holder: str
    client: ApiClient
    container: str
    phase: Phase = "filling"
    reader: OutputReader = field(default_factory=OutputReader)
    cursor: LogCursor = field(default_factory=LogCursor)
    #: When the manager began the job's first download and ended its last upload (seconds on the
    #: wall clock): the span ADR-033's meter covers, measured by the manager.
    began: float | None = None
    ended: float | None = None
    #: Seconds between the container's end, by Docker's clock, and the start of its outputs'
    #: upload, which nobody's work filled: the wait for the manager's next look, or for a manager
    #: to be there at all when the job ended while none ran. Left out of the time reported.
    unwatched: float = 0.0
    #: The job's time limit in seconds, as its claim gave it (M24.17, ADR-345), and when the
    #: claim was made (the manager's wall clock; for a try taken over after a restart, when its
    #: container was created): a grace period past the limit the manager ends the container, and
    #: for any job but a solve its transfers too. None for a job without a limit, or claimed from
    #: an API that gives none, which is held to the manager's ceiling alone.
    limit: float | None = None
    claimed: float | None = None
    #: Set once the manager ended the container or a transfer because the limit and the grace
    #: had passed: the try is then reported as stopped at its limit, never as a machine's fault.
    past_limit: bool = False
    #: Seconds past the limit and the grace at which the manager ended the try for its limit:
    #: its own lateness, left out of the time reported as ``unwatched`` is.
    overrun: float = 0.0
    #: The most the job may hold in its scratch, and so the most its outputs may be in all, as
    #: its slot gives it (M24.16, ADR-347); None for a try whose slot is not known.
    scratch_bytes: int | None = None
    scratch_files: int | None = None
    #: Why the try is the job's own failure for its scratch: its file system was full when it
    #: ended without success ("bytes" or "files"), or its outputs are longer than its slot
    #: holds ("outputs").
    scratch_over: str | None = None
    #: Set once the manager stopped the container because the host's disk ran short.
    disk_low: bool = False
    #: Whether the container was started, and why the manager could not fill it.
    started: bool = False
    fill_failed: str | None = None
    #: When a stop or a cancel was asked (the manager's clock), and whether the container was
    #: killed after the grace that followed it, or after the manager's ceiling.
    stop_asked: float | None = None
    killed_after_grace: bool = False
    timed_out: bool = False
    #: Set once the API answers that this worker no longer holds the job: nothing more is sent.
    gone: bool = False
    #: When the next heartbeat is due (the manager's clock); none is sent once reporting begins.
    next_beat: float = 0.0
    reporting: bool = False
    beat_lock: threading.Lock = field(default_factory=threading.Lock)

    @property
    def stage(self) -> str | None:
        """The stage a heartbeat names: the manager's own while it moves the files, the job's
        while it runs."""
        if self.phase == "filling":
            return "downloading"
        if self.phase == "finishing":
            return "uploading"
        return self.reader.stage

    def metering(self, outcome: JobOutcome | None, memory_limit: int | None) -> Metering:
        """The time the manager measured, from its first download to its last upload, less a
        solve's crashed attempt as the job reports it, never more than the manager's measure
        (ADR-033, ADR-108); and the job's peak memory, which no container holds past its limit."""
        measured = 0
        if self.began is not None and self.ended is not None:
            span = self.ended - self.began - max(0.0, self.unwatched) - max(0.0, self.overrun)
            measured = -(-max(0, round(span * 1e6)) // 1000)
        uncharged = 0
        if outcome is not None and self.job.type == "solve":
            uncharged = min(outcome.uncharged_ms, measured)
        billable = min(measured - uncharged, MAX_BILLABLE_MS)
        peak = None if outcome is None else outcome.peak_memory_bytes
        if peak is not None and memory_limit:
            peak = min(peak, memory_limit)
        if peak is None:
            return Metering(billable_ms=billable)
        return Metering(billable_ms=billable, peak_memory_bytes=peak)


def scratch_words(over: str, slot_bytes: int | None, files: int | None, job_type: str) -> str:
    """The failure's words for a job that met its slot's scratch cap: what it met, and what to
    change."""
    if slot_bytes is None:
        room = ""
    elif slot_bytes >= 1024**3:
        room = f" ({slot_bytes / 1024**3:.1f} GiB)"
    else:
        room = f" ({slot_bytes / 1024**2:.0f} MiB)"
    if over == "files":
        met = "made more files than its slot holds" + ("" if files is None else f" ({files})")
    elif over == "outputs":
        met = f"left results larger than the disk space its slot holds{room}"
    else:
        met = f"needed more disk space than its slot holds{room}"
    change = {
        "solve": "Use a coarser mesh, fewer output requests, or fewer load cases or modes, and "
        "run it again.",
        "mesh": "Use a coarser mesh, and mesh it again.",
        "report": "A report reads its run's results: run the simulation with a coarser mesh or "
        "fewer load cases or modes, and make the report of that run.",
    }.get(job_type, "Use a smaller or simpler model, and try again.")
    return f"The job {met}, so it could not be finished. {change}"


def refused_words(what: str) -> str:
    """The failure's words for an output the manager does not upload."""
    return (
        f"{what} The compute manager uploads only the files the job was given to write, so this "
        "try's results were not kept. This is a fault in ClearFEA, not in your setup; run it "
        "again, and report it if it fails the same way."
    )


#: A link in a transfer's error: an upload link carries its signature, which may write the file
#: until it runs out, so it never goes into a failure's words, which the job's owner reads.
_LINK = re.compile(r"[a-z][a-z0-9+.-]*://\S+", re.IGNORECASE)
#: A link's query told without its scheme (a storage echoing a path), which may hold a signature.
_QUERY = re.compile(r"\?\S*=\S*")
#: The code and message of a storage's XML answer (`<Error><Code>...</Code><Message>...`).
_XML_CODE = re.compile(r"<Code>([^<]*)</Code>")
_XML_MESSAGE = re.compile(r"<Message>([^<]*)</Message>")
#: The longest reason a failure's words carry.
TRANSFER_REASON_CHARS = 300


def _plain(why: str) -> str:
    """A storage's XML answer cut down to its code and its message, which is what the owner
    reads of it in the Messages panel; the rest of it is markup, ids and the request's echo."""
    start = why.find("<")
    if start < 0:
        return why
    told = [m.group(1).strip() for m in (_XML_CODE.search(why), _XML_MESSAGE.search(why)) if m]
    return " ".join([why[:start].rstrip(), html.unescape(", ".join(t for t in told if t))]).strip()


def transfer_words(why: str) -> str:
    """The failure's words for a try whose outputs could not be uploaded (M24.43, ADR-428): which
    output and what failed, with every link taken out and a storage's XML answer cut down to its
    code and message. The job's owner reads them in the Messages panel and on the job's chip, as
    the admin does in the jobs list and the events."""
    reason = " ".join(_plain(_QUERY.sub("", _LINK.sub("its link", why))).split()).rstrip(".")
    if len(reason) > TRANSFER_REASON_CHARS:
        reason = reason[: TRANSFER_REASON_CHARS - 3].rstrip() + "..."
    return (
        f"The results of this try could not be sent to storage ({reason}). This is a fault in "
        "ClearFEA, not in your setup; run it again, and report it if it fails the same way."
    )
