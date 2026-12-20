# SPDX-License-Identifier: AGPL-3.0-or-later
"""Claim loop: claim a job, run its handler with heartbeats, report the outcome; and the job's side
of a job container whose files and messages the compute manager relays (M24.15, ADR-337)."""

import logging
import tempfile
import threading
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, BinaryIO

from .api import AccessBlocked, ApiClient, ApiError, ClaimedJob
from .config import Settings
from .jobs import HANDLERS, Files, Handler, JobContext, JobFailure, JobStopped, RelayedFiles
from .manager.messages import (
    INPUTS,
    OUTPUTS,
    JobOutcome,
    log_lines,
    outcome_lines,
    progress_line,
    stage_line,
)
from .versions import worker_software

log = logging.getLogger(__name__)

#: Longest pause between claims while the API's address answers with a web page (ADR-111).
ACCESS_BACKOFF_MAX_SECONDS = 300.0


class _Heartbeat:
    """Sends a heartbeat on a timer while a handler runs; sets context.cancelled when told."""

    def __init__(
        self, client: ApiClient, job: ClaimedJob, context: JobContext, interval: float
    ) -> None:
        self._client = client
        self._job = job
        self._context = context
        self._interval = interval
        self._done = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)

    #: Most heartbeats one beat sends to catch up on queued log text.
    MAX_LOG_POSTS = 16

    def beat(self) -> None:
        for _ in range(self.MAX_LOG_POSTS):
            text = self._context.take_log()
            try:
                action = self._client.heartbeat(
                    self._job.id, self._context.stage, text, self._context.progress
                )
            except ApiError as error:
                self._context.unread_log(text)
                log.warning("Heartbeat for job %s failed: %s", self._job.id, error)
                return
            if action != "continue":
                log.info("API asked to %s job %s", action, self._job.id)
                self._context.cancelled.set()
                return
            if not self._context.has_log():
                return

    def _loop(self) -> None:
        while not self._done.wait(self._interval):
            self.beat()

    def __enter__(self) -> "_Heartbeat":
        self.beat()  # moves the job from claimed to running
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self._done.set()
        self._thread.join()
        if self._context.has_log():
            self.beat()  # the last log lines, before the job is completed


class _Meter:
    """Measures the billable phase (ADR-033): wall-clock time from the start to the end of the
    job's handler, which covers its downloads, the work and its uploads. Claiming, queue time and
    the worker's start-up are outside it."""

    def __init__(self, clock: Callable[[], int] = time.monotonic_ns) -> None:
        self._clock = clock
        self._start = clock()
        self._end: int | None = None

    def stop(self, uncharged_ns: int = 0) -> None:
        if self._end is None:
            self._end = self._clock()
            self.uncharged_ns = uncharged_ns

    #: Time within the handler that is ClearFEA's fault and is left out (M12.2, ADR-108).
    uncharged_ns: int = 0

    @property
    def billable_ms(self) -> int:
        """Whole milliseconds, rounded up, so a started millisecond counts."""
        end = self._end if self._end is not None else self._clock()
        return -(-max(0, end - self._start - self.uncharged_ns) // 1_000_000)


@dataclass
class _Ended:
    """How a handler ended, before anyone is told."""

    outcome: JobOutcome
    meter: _Meter


def _run_handler(
    handler: Handler, job: ClaimedJob, context: JobContext, clock: Callable[[], int]
) -> _Ended:
    """Runs the job's handler under its meter, and says how it ended in the words the API takes."""
    meter = _Meter(clock)

    def ended(status: str, **fields: Any) -> _Ended:
        meter.stop(context.uncharged_ns)
        outcome = JobOutcome(
            status=status,
            peak_memory_bytes=context.peak_memory_bytes,
            uncharged_ms=-(-max(0, context.uncharged_ns) // 1_000_000),
            **fields,
        )
        return _Ended(outcome, meter)

    try:
        result = handler(job, context)
    except JobStopped:
        log.info("Job %s (%s) stopped as the API asked", job.id, job.type)
        return ended("stopped")
    except JobFailure as failure:
        log.info("Job %s (%s) failed: %s", job.id, job.type, failure.message)
        return ended(
            "failed",
            category=failure.category,
            cause=failure.cause,
            message=failure.message,
            evidence=failure.evidence,
        )
    except ApiError as error:
        log.warning("Job %s (%s): %s", job.id, job.type, error)
        return ended("failed", category="platform_fault", cause="transfer_failed")
    except Exception:
        log.exception("Job %s (%s) raised an error", job.id, job.type)
        return ended("failed", category="platform_fault", cause="internal_error")
    return ended("succeeded", result=result)


def run_job(
    client: ApiClient,
    job: ClaimedJob,
    handlers: dict[str, Handler],
    heartbeat_seconds: float,
    clock: Callable[[], int] = time.monotonic_ns,
) -> str:
    """Runs one claimed job and reports its outcome with its measured time. Returns the final
    status. The plain worker's way, and a job container's under a compute manager from before
    M24.15: the job holds the worker token and moves its own files."""
    handler = handlers.get(job.type)
    if handler is None:
        client.fail(job.id, "platform_fault", "unsupported_job_type", billable_ms=0)
        return "failed"
    with (
        tempfile.TemporaryDirectory(prefix=f"job-{job.id}-") as workdir,
        _Heartbeat(client, job, context := JobContext(), heartbeat_seconds),
    ):
        context.files = Files(job, client, Path(workdir))
        ended = _run_handler(handler, job, context, clock)
        outcome, billable_ms = ended.outcome, ended.meter.billable_ms
        if outcome.status == "stopped":
            client.stopped(
                job.id, billable_ms=billable_ms, peak_memory_bytes=outcome.peak_memory_bytes
            )
            return "stopped"
        if outcome.status == "failed":
            assert outcome.category is not None and outcome.cause is not None
            client.fail(
                job.id,
                outcome.category,
                outcome.cause,
                outcome.message,
                billable_ms=billable_ms,
                peak_memory_bytes=outcome.peak_memory_bytes,
                evidence=outcome.evidence,
            )
            return "failed"
    # A handler that finished before it saw a cancel reports its result all the same: the work
    # is done. Only a job the API has already ended refuses it.
    assert outcome.result is not None
    try:
        client.succeed(
            job.id, outcome.result, billable_ms, peak_memory_bytes=outcome.peak_memory_bytes
        )
    except ApiError as error:
        if not context.cancelled.is_set():
            raise
        log.info("Job %s was ended by the API before its result: %s", job.id, error)
        return "cancelled"
    return "succeeded"


class _Messages:
    """The job's side of a relayed job (M24.15, ADR-337): writes its stage, its progress (a solve of
    several steps, M23.2c) and log text to the compute manager every RELAY_SECONDS, and its outcome
    at the end, as lines on ``out``."""

    def __init__(self, out: BinaryIO, context: JobContext) -> None:
        self._out = out
        self._context = context
        self._stage: str | None = None
        self._progress: tuple[int, int] | None = None
        self._lock = threading.Lock()
        self._done = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)

    def _write(self, lines: Iterable[bytes]) -> None:
        with self._lock:
            for line in lines:
                self._out.write(line)
            self._out.flush()

    def flush(self) -> None:
        stage = self._context.stage
        if stage is not None and stage != self._stage:
            self._stage = stage
            self._write([stage_line(stage)])
        progress = self._context.progress
        if progress is not None and progress != self._progress:
            self._progress = progress
            self._write([progress_line(*progress)])
        while self._context.has_log():
            self._write(log_lines(self._context.take_log()))

    def outcome(self, outcome: JobOutcome) -> None:
        self._write(outcome_lines(outcome))

    def _loop(self) -> None:
        while not self._done.wait(RELAY_SECONDS):
            self.flush()

    def __enter__(self) -> "_Messages":
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self._done.set()
        self._thread.join()
        self.flush()


#: How often a relayed job writes its stage and log text; the manager sends them on its own clock.
RELAY_SECONDS = 0.5


def run_relayed_job(
    job: ClaimedJob,
    handlers: dict[str, Handler],
    out: BinaryIO,
    scratch: Path,
    context: JobContext | None = None,
    clock: Callable[[], int] = time.monotonic_ns,
) -> str:
    """Runs one job in a container of a compute manager that moves its files and relays its
    messages (M24.15, ADR-337): its downloads are in ``scratch``/inputs, the files it uploads
    are left in ``scratch``/outputs, and its stage, log text and outcome go to ``out`` as lines
    of JSON (manager/messages.py). The container has no network and no credential; a stop or a
    cancel reaches it as SIGTERM, which the caller turns into ``context.cancelled``. Returns the
    final status as the job sees it; the manager reports it."""
    context = context if context is not None else JobContext()
    handler = handlers.get(job.type)
    with _Messages(out, context) as messages:
        if handler is None:
            outcome = JobOutcome(
                status="failed", category="platform_fault", cause="unsupported_job_type"
            )
        else:
            inputs = scratch / INPUTS
            inputs.mkdir(exist_ok=True)
            context.files = RelayedFiles(job, None, inputs, outputs=scratch / OUTPUTS)
            outcome = _run_handler(handler, job, context, clock).outcome
    messages.outcome(outcome)
    return outcome.status


def run_once(client: ApiClient, settings: Settings, handlers: dict[str, Handler]) -> bool:
    """Claims and runs at most one job. Returns True if a job was claimed."""
    job = client.claim(sorted(handlers))
    if job is None:
        return False
    log.info("Claimed job %s (%s)", job.id, job.type)
    status = run_job(client, job, handlers, settings.heartbeat_seconds)
    log.info("Job %s finished: %s", job.id, status)
    return True


def run_forever(
    settings: Settings,
    handlers: dict[str, Handler] = HANDLERS,
    stop: threading.Event | None = None,
    client_factory: Callable[[Settings], ApiClient] | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> str:
    """Polls for jobs until `stop` is set, the worker has been idle for
    `settings.idle_exit_seconds`, or it has been up for `settings.max_lifetime_seconds` (checked
    between jobs, so a job it holds always finishes). API errors are logged and retried after a
    pause; they count as idle time, so a worker that cannot reach the API exits too. While
    Cloudflare Access blocks the claims, the pause doubles up to ACCESS_BACKOFF_MAX_SECONDS
    instead of asking again every poll (ADR-111). Returns why it stopped: "stopped", "idle" or
    "lifetime"."""
    stop = stop or threading.Event()
    client = (client_factory or _default_client)(settings)
    size = settings.machine_size or "any size"
    log.info(
        "Worker %s polling %s for %s on %s",
        settings.worker_id,
        settings.api_url,
        sorted(handlers),
        size,
    )
    started = last_job = clock()
    blocked = 0
    while not stop.is_set():
        now = clock()
        lifetime = settings.max_lifetime_seconds
        if lifetime is not None and now - started >= lifetime:
            up = now - started
            log.info(
                "Worker %s has been up %.0f s, its maximum lifetime; exiting",
                settings.worker_id,
                up,
            )
            return "lifetime"
        idle = settings.idle_exit_seconds
        if idle is not None and now - last_job >= idle:
            log.info("Worker %s had no job for %.0f s; exiting", settings.worker_id, now - last_job)
            return "idle"
        try:
            claimed = run_once(client, settings, handlers)
            blocked = 0
        except AccessBlocked as error:
            blocked += 1
            pause = min(settings.poll_seconds * 2**blocked, ACCESS_BACKOFF_MAX_SECONDS)
            log.error("%s Trying again in %.0f s.", error, pause)
            stop.wait(pause)
            continue
        except ApiError as error:
            log.warning("%s", error)
            claimed = False
            blocked = 0
        if claimed:
            last_job = clock()
        else:
            stop.wait(settings.poll_seconds)
    return "stopped"


def _default_client(settings: Settings) -> ApiClient:
    software = worker_software()
    log.info("Worker software: %s", software.model_dump_json(by_alias=True))
    access = None
    if settings.access_client_id and settings.access_client_secret:
        access = (settings.access_client_id, settings.access_client_secret)
        log.info("Sending the Cloudflare Access service token %s", settings.access_client_id)
    return ApiClient(
        settings.api_url,
        settings.worker_token,
        settings.worker_id,
        software=software,
        machine_size=settings.machine_size,
        access=access,
    )
