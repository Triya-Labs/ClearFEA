# SPDX-License-Identifier: AGPL-3.0-or-later
"""Client for the API's internal job routes (docs/ARCHITECTURE.md section 6).

HTTP through the standard library. Request and response shapes are the Pydantic models
generated from packages/spec/schemas/jobs.schema.json.
"""

import http.client
import io
import json
import logging
import re
import shutil
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from contextlib import AbstractContextManager
from pathlib import Path
from typing import Any, BinaryIO

from pydantic import BaseModel, ValidationError

from .spec.jobs_schema import (
    ClaimedJob,
    ClaimRequest,
    ClaimResponse,
    CompleteFailed,
    CompleteStopped,
    CompleteSucceeded,
    ContainerStats,
    FailureCategory,
    FailureEvidence,
    HeartbeatAction,
    HeartbeatRequest,
    HeartbeatResponse,
    HostCheckIn,
    HostCheckInResponse,
    HostLoad,
    HostSlots,
    JobProgress,
    JobType,
    Metering,
    SlotClass,
    WorkerSoftware,
)

log = logging.getLogger(__name__)

#: The most steps a heartbeat's progress names (JobProgress in jobs.schema.json); a deck of more
#: sends none.
MAX_STEPS = 10000

__all__ = ["AccessBlocked", "ApiClient", "ApiError", "ClaimedJob", "HeartbeatAction"]


def _metering(billable_ms: int, peak_memory_bytes: int | None) -> Metering:
    """The job's measured time, with its peak memory only where it was measured (M12.2)."""
    if peak_memory_bytes is None:
        return Metering(billable_ms=billable_ms)
    return Metering(billable_ms=billable_ms, peak_memory_bytes=peak_memory_bytes)


class ApiError(Exception):
    """The API could not be reached or answered with an error; ``status`` is its HTTP status
    when it answered."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class AccessBlocked(ApiError):
    """The API's address answered with a web page instead of JSON: Cloudflare Access's sign-in
    page in front of the live site (ADR-111), or something else in the way. Retrying at the
    usual pace cannot help, so the worker backs off."""


#: Pauses before each further try of a file transfer that failed in a way a retry can fix (M9.1,
#: M24.44): the local API (wrangler dev) drops the next request after a transfer of about a
#: gigabyte, the raw output of a modal run at its element limit, and storage in the cloud or the
#: network to it can fail a request now and then, for longer than a few seconds. Five tries in
#: about 80 s. A transfer sends or fetches the whole file again from its start, so a retry cannot
#: store half of one or one twice: an upload replaces the object whole, and storage keeps no
#: object of a request whose body did not reach its length (ADR-429).
TRANSFER_RETRY_PAUSES = (1.0, 4.0, 15.0, 60.0)

#: The longest a 429's or a 503's Retry-After lengthens a pause to, in seconds (M24.44).
RETRY_AFTER_MAX = 60.0

#: The codes in a storage's XML answer of 400 that say the request was cut off or too slow on
#: its way, not refused: S3's and R2's RequestTimeout (the body stopped coming) and IncompleteBody
#: (it ended before its length). Any other 400, and every 401, 403 and 404 (a link expired,
#: wrong or refused), is a refusal that a retry would only repeat (M24.44).
RETRYABLE_400_CODES = ("RequestTimeout", "IncompleteBody")

#: Sent with every request. Cloudflare, in front of the live site, refuses urllib's default
#: "Python-urllib/3.x" agent with "error code: 1010" (M10.9), so a machine with it never gets a job.
USER_AGENT = "ClearFEA-worker/1.0 (+https://github.com/Triya-Labs/ClearFEA)"


def _is_json(content_type: str | None) -> bool:
    return (content_type or "").split(";")[0].strip().lower() == "application/json"


def _storage_code(body: bytes) -> str | None:
    """The Code of a storage's XML error answer, or None."""
    match = re.search(rb"<Code>\s*([A-Za-z]+)\s*</Code>", body)
    return match.group(1).decode() if match else None


def _retryable(error: Exception, body: bytes = b"") -> bool:
    """Whether a retry can fix a failed transfer (M24.44): a 5xx answer; a 408 or a 429; a 400
    whose storage code says the body was cut off or too slow (RETRYABLE_400_CODES); or no answer
    at all (a connection refused, reset or timed out, a name not found, an answer cut off). Any
    other 4xx answer would only be repeated."""
    if isinstance(error, urllib.error.HTTPError):
        if error.code >= 500 or error.code in (408, 429):
            return True
        return error.code == 400 and _storage_code(body) in RETRYABLE_400_CODES
    return isinstance(error, urllib.error.URLError | OSError | http.client.HTTPException)


def _retry_after(error: Exception) -> float | None:
    """A 429's or a 503's Retry-After in seconds, at most RETRY_AFTER_MAX; None without one."""
    if not isinstance(error, urllib.error.HTTPError) or error.code not in (429, 503):
        return None
    value = (error.headers.get("Retry-After") or "").strip() if error.headers else ""
    if not value.isdigit():
        return None
    return min(float(value), RETRY_AFTER_MAX)


class _Exact(io.RawIOBase):
    """A body that gives exactly ``size`` bytes of ``stream`` (M24.44): a stream that ends early
    fails the try with an OSError, which a retry sends again from the start, before the request
    could reach its end short; a longer one is cut at its length, which the request names."""

    def __init__(self, stream: BinaryIO, size: int) -> None:
        super().__init__()
        self._stream = stream
        self._left = size

    def readable(self) -> bool:
        return True

    def read(self, size: int = -1) -> bytes:  # type: ignore[override]
        if self._left <= 0:
            return b""
        want = self._left if size is None or size < 0 else min(size, self._left)
        chunk = self._stream.read(want)
        if not chunk:
            raise OSError(f"The file to send ended {self._left} bytes before its length.")
        self._left -= len(chunk)
        return chunk


class ApiClient:
    def __init__(
        self,
        base_url: str,
        token: str,
        worker_id: str,
        timeout: float = 30.0,
        software: WorkerSoftware | None = None,
        machine_size: str | None = None,
        access: tuple[str, str] | None = None,
    ) -> None:
        """``software`` is sent with every claim, so the API records what ran each job.
        ``machine_size`` limits claims to that size's jobs (M10.6); None claims any size's.
        ``access`` is the Cloudflare Access service token (client id, secret), sent with every
        request to the API's address (ADR-111)."""
        self._base_url = base_url.rstrip("/")
        self._token = token
        self._worker_id = worker_id
        self._timeout = timeout
        self._software = software
        self._machine_size = machine_size
        self._access = access

    def _headers(self, url: str) -> dict[str, str]:
        """The worker token goes only to the API's own internal routes, and the Access service
        token only to the API's address, never elsewhere (such as a signed storage link)."""
        headers = {"User-Agent": USER_AGENT}
        if self._access is not None and url.startswith(f"{self._base_url}/"):
            headers["CF-Access-Client-Id"], headers["CF-Access-Client-Secret"] = self._access
        if url.startswith(f"{self._base_url}/internal/"):
            headers["Authorization"] = f"Bearer {self._token}"
        return headers

    def _blocked(self, status: int) -> AccessBlocked:
        hint = (
            "the Cloudflare Access service token it was given is wrong or not admitted by the "
            "application's Service Auth policy"
            if self._access is not None
            else "set CLEARFEA_ACCESS_CLIENT_ID and CLEARFEA_ACCESS_CLIENT_SECRET to the Access "
            "service token"
        )
        return AccessBlocked(
            f"The API at {self._base_url} answered with a web page instead of JSON "
            f"(HTTP {status}), most likely Cloudflare Access's sign-in page: {hint} "
            "(docs/DEPLOYMENT.md section 1.8)."
        )

    def _transfer_error(self, url: str, error: Exception, body: bytes = b"") -> ApiError:
        if isinstance(error, urllib.error.HTTPError):
            try:
                message = json.loads(body).get("error", body.decode(errors="replace"))
            except (ValueError, AttributeError):
                message = body.decode(errors="replace")
            return ApiError(f"Transfer {url} answered {error.code}: {message}")
        return ApiError(f"Transfer {url} failed: {getattr(error, 'reason', error)}")

    def download(self, url: str, destination: Path) -> None:
        """Streams the file at a transfer URL to ``destination``."""

        def fetch() -> None:
            request = urllib.request.Request(url, method="GET", headers=self._headers(url))
            with urllib.request.urlopen(request, timeout=self._timeout) as response:
                # The API serves files as octet-stream; a web page there is Access's sign-in.
                kind = response.headers.get("Content-Type", "")
                if url.startswith(f"{self._base_url}/") and kind.startswith("text/html"):
                    raise self._blocked(response.status)
                length = response.headers.get("Content-Length")
                with destination.open("wb") as f:
                    shutil.copyfileobj(response, f)
                    written = f.tell()
                # http.client gives a body cut off half way as its end, without IncompleteRead,
                # when it is read in pieces: a short file is tried again, never kept (M24.44).
                if length is not None and length.isdigit() and written != int(length):
                    raise OSError(
                        f"The download ended at {written} bytes of the {length} it names."
                    )

        self._transfer(url, fetch)

    def upload(self, url: str, source: Path) -> None:
        """Sends ``source`` to a transfer URL."""
        headers = {
            **self._headers(url),
            "Content-Type": "application/octet-stream",
            "Content-Length": str(source.stat().st_size),
        }

        def send() -> None:
            with source.open("rb") as f:
                body = _Exact(f, int(headers["Content-Length"]))
                request = urllib.request.Request(url, data=body, method="PUT", headers=headers)
                with urllib.request.urlopen(request, timeout=self._timeout) as response:
                    response.read()

        self._transfer(url, send)

    def fetch(
        self,
        url: str,
        into: Callable[[BinaryIO, int], None],
        pause: Callable[[float], None] | None = None,
    ) -> None:
        """Streams the file at a transfer URL into ``into`` with its length in bytes, read as it
        comes: the compute manager writes it into a job container's scratch volume (M24.15).
        Tried again as a download is; ``into`` writes the whole file again each time. ``pause``
        waits between tries as ``send``'s does."""

        def fetch() -> None:
            request = urllib.request.Request(url, method="GET", headers=self._headers(url))
            with urllib.request.urlopen(request, timeout=self._timeout) as response:
                kind = response.headers.get("Content-Type", "")
                if url.startswith(f"{self._base_url}/") and kind.startswith("text/html"):
                    raise self._blocked(response.status)
                length = response.headers.get("Content-Length")
                if length is None or not length.isdigit():
                    raise ApiError(f"Transfer {url} came without its length (Content-Length).")
                into(response, int(length))

        self._transfer(url, fetch, pause)

    def send(
        self,
        url: str,
        source: Callable[[int], AbstractContextManager[tuple[BinaryIO, int]]],
        pause: Callable[[float], None] | None = None,
    ) -> None:
        """Sends a file to a transfer URL from a stream: ``source(attempt)`` opens the stream and
        gives its length for each try, the first one counted 0 (M24.15: the manager sends a job's
        output as Docker's archive hands it over, and reads it again from its start for a later
        try, never resuming one half way). Exactly that many bytes are sent (``_Exact``).
        ``pause`` waits between tries in place of ``time.sleep``: the manager's ends the wait
        when the try's uploads go no further (M24.44)."""
        tries = iter(range(len(TRANSFER_RETRY_PAUSES) + 1))

        def send() -> None:
            with source(next(tries)) as (stream, size):
                headers = {
                    **self._headers(url),
                    "Content-Type": "application/octet-stream",
                    "Content-Length": str(size),
                }
                body = _Exact(stream, size)
                request = urllib.request.Request(url, data=body, method="PUT", headers=headers)
                with urllib.request.urlopen(request, timeout=self._timeout) as response:
                    response.read()

        self._transfer(url, send, pause)

    def _transfer(
        self, url: str, attempt: Callable[[], None], pause: Callable[[float], None] | None = None
    ) -> None:
        """Runs ``attempt``, again after each pause of TRANSFER_RETRY_PAUSES (or a longer
        Retry-After) while it fails in a way a retry can fix; a refusal fails at once, with the
        answer's words."""
        wait = pause if pause is not None else time.sleep
        for after in (*TRANSFER_RETRY_PAUSES, None):
            try:
                attempt()
                return
            except (urllib.error.URLError, OSError, http.client.HTTPException) as error:
                body = b""
                if isinstance(error, urllib.error.HTTPError):
                    try:
                        body = error.read()
                    except (OSError, http.client.HTTPException):
                        body = b""
                if after is None or not _retryable(error, body):
                    raise self._transfer_error(url, error, body) from None
                told = _retry_after(error)
                seconds = after if told is None else max(after, told)
                # The link is not logged: an upload link carries the signature that writes it.
                what = error.code if isinstance(error, urllib.error.HTTPError) else repr(error)
                log.info("A transfer failed (%s); trying again in %.0f s", what, seconds)
                wait(seconds)

    def _post(self, path: str, body: BaseModel) -> tuple[int, Any]:
        data = body.model_dump_json(by_alias=True, exclude_unset=True).encode()
        request = urllib.request.Request(
            f"{self._base_url}/internal{path}",
            data=data,
            method="POST",
            headers={
                **self._headers(f"{self._base_url}/internal{path}"),
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as response:
                raw = response.read()
                if not raw:
                    return response.status, None
                # Access answers with a redirect to its sign-in page, which urllib follows.
                if not _is_json(response.headers.get("Content-Type")):
                    raise self._blocked(response.status)
                try:
                    return response.status, json.loads(raw)
                except ValueError:
                    raise self._blocked(response.status) from None
        except urllib.error.HTTPError as error:
            raw = error.read()
            if error.headers.get("Content-Type", "").startswith("text/html"):
                raise self._blocked(error.code) from None
            try:
                message = json.loads(raw).get("error", raw.decode(errors="replace"))
            except (ValueError, AttributeError):
                message = raw.decode(errors="replace")
            raise ApiError(
                f"The API answered {error.code} on {path}: {message}", error.code
            ) from None
        except (urllib.error.URLError, OSError) as error:
            reason = getattr(error, "reason", error)
            raise ApiError(
                f"Cannot reach the API at {self._base_url}: {reason}. "
                "Start it with `pnpm --filter @clearfea/api dev`."
            ) from None

    def _parse[T: BaseModel](self, model: type[T], path: str, body: Any) -> T:
        try:
            return model.model_validate(body)
        except ValidationError as error:
            raise ApiError(
                f"The API answered {path} with a body that is not a valid {model.__name__} "
                f"(packages/spec/schemas/jobs.schema.json): {error}"
            ) from None

    def claim(
        self,
        job_types: list[JobType],
        software: WorkerSoftware | None = None,
        slot_class: SlotClass | None = None,
        limits: bool = False,
    ) -> ClaimedJob | None:
        """Claims a job of one of these types. ``software`` replaces the client's own for this
        claim: the compute manager names the software of the image that will run the job, and
        the class of the free slot it claims for (M23.1b), which an API from before M23.1a
        refuses (HTTP 400). With ``limits`` it asks for the job's time limit in the answer
        (M24.17), which an API from before M24.17 refuses the same way."""
        software = software or self._software
        extra: dict[str, Any] = {} if software is None else {"software": software}
        if self._machine_size is not None:
            extra["machine_size"] = self._machine_size
        if slot_class is not None:
            extra["slot_class"] = slot_class
        if limits:
            extra["limits"] = True
        request = ClaimRequest(worker_id=self._worker_id, job_types=job_types, **extra)
        status, body = self._post("/jobs/claim", request)
        if status == 204 or body is None:
            return None
        return self._parse(ClaimResponse, "/jobs/claim", body).job

    def check_in(
        self,
        host: str,
        manager_version: str | None = None,
        load: HostLoad | None = None,
        started_at: str | None = None,
        slots: list[HostSlots] | None = None,
        image_tag: str | None = None,
    ) -> int:
        """Says the solver host is up (M12.4, ADR-120), with its load (M12.3, ADR-109), when the
        manager started (M13.1, ADR-125), and its slot table and image tag (M23.1b), which an
        API from before M23.1a refuses (HTTP 400). Returns the seconds until the next check-in
        is due."""
        extra: dict[str, Any] = {}
        if manager_version is not None:
            extra["manager_version"] = manager_version
        if started_at is not None:
            extra["started_at"] = started_at
        if load is not None:
            extra["load"] = load
        if slots is not None:
            extra["slots"] = slots
        if image_tag is not None:
            extra["image_tag"] = image_tag
        _, body = self._post("/hosts/check-in", HostCheckIn(host=host, **extra))
        return self._parse(HostCheckInResponse, "/hosts/check-in", body).interval_seconds

    def container_stats(self, job_id: str, stats: ContainerStats) -> None:
        """Sends what the compute manager measured of a job's container once it has ended
        (M12.3, ADR-109). ``stats`` names this client's worker id."""
        self._post(f"/jobs/{job_id}/stats", stats)

    def heartbeat(
        self,
        job_id: str,
        stage: str | None,
        log: str = "",
        progress: tuple[int, int] | None = None,
    ) -> HeartbeatAction:
        """Reports the job alive at ``stage``, with any log text written since the last one and,
        for a solve of several steps, its steps finished of steps (M23.2c)."""
        # None: this worker no longer holds the job. It was queued again after the worker went
        # silent (M12.2, ADR-108) and may be another's now, so this worker gives up on it.
        return self.held_heartbeat(job_id, stage, log, progress) or "cancel"

    def held_heartbeat(
        self,
        job_id: str,
        stage: str | None,
        log: str = "",
        progress: tuple[int, int] | None = None,
    ) -> HeartbeatAction | None:
        """A heartbeat that tells a job this worker no longer holds (cancelled meanwhile, failed
        as lost, claimed again: HTTP 404 or 409) apart from one asked to stop or cancel: None.
        The compute manager kills a job container at once on None (M24.15). ``progress`` is a
        solve's (steps finished, steps), sent only for two steps or more (M23.2c, ADR-374). An
        API from before M23.2c refuses a heartbeat that carries it (400, the property is not in
        its schema): the heartbeat is sent again without it, and this client sends none after."""
        path = f"/jobs/{job_id}/heartbeat"
        extra: dict[str, Any] = {"log": log} if log else {}
        sent = self._progress_taken and progress is not None and 2 <= progress[1] <= MAX_STEPS
        if sent:
            assert progress is not None
            done, steps = progress
            extra["progress"] = JobProgress(steps_done=min(max(done, 0), steps), steps=steps)
        request = HeartbeatRequest(worker_id=self._worker_id, stage=stage, **extra)
        try:
            _, body = self._post(path, request)
        except ApiError as error:
            if error.status == 400 and sent:
                # (``log`` is the heartbeat's text here, not the module's logger.)
                logging.getLogger(__name__).info(
                    "The API takes no progress in a heartbeat; sending none from now on"
                )
                self._progress_taken = False
                return self.held_heartbeat(job_id, stage, log)
            if error.status not in (404, 409):
                raise
            return None
        return self._parse(HeartbeatResponse, path, body).action

    #: Whether the API takes a heartbeat's progress: until it refuses one (an API from before
    #: M23.2c).
    _progress_taken = True

    def succeed(
        self,
        job_id: str,
        result: dict[str, Any],
        billable_ms: int,
        *,
        peak_memory_bytes: int | None = None,
    ) -> None:
        """Reports success with the job's measured time on the machine (ADR-033)."""
        request = CompleteSucceeded(
            worker_id=self._worker_id,
            status="succeeded",
            metering=_metering(billable_ms, peak_memory_bytes),
            result=result,
        )
        self._post(f"/jobs/{job_id}/complete", request)

    def fail(
        self,
        job_id: str,
        category: FailureCategory,
        cause: str,
        message: str | None = None,
        *,
        billable_ms: int,
        peak_memory_bytes: int | None = None,
        evidence: dict[str, Any] | None = None,
    ) -> None:
        """Reports failure with the job's measured time, and its peak memory where it was
        measured (M12.2); the API decides who pays (ADR-033). A mesh job's ``evidence`` (SPEC
        4.5, M20.9d) goes with it; an API from before refuses the field (HTTP 400), and the
        failure is then reported again without it."""
        extra: dict[str, Any] = {} if message is None else {"failure_message": message}

        def request(with_evidence: bool) -> CompleteFailed:
            return CompleteFailed(
                worker_id=self._worker_id,
                status="failed",
                failure_category=category,
                failure_cause=cause,
                metering=_metering(billable_ms, peak_memory_bytes),
                **extra,
                **(
                    {"failure_evidence": FailureEvidence.model_validate(evidence)}
                    if with_evidence and evidence is not None
                    else {}
                ),
            )

        try:
            with_evidence = request(True)
        except ValidationError as error:
            # Evidence the worker's own schema refuses costs the evidence only, never the failure.
            log.warning("Job %s: its failure's evidence left out (%s)", job_id, error)
            with_evidence, evidence = request(False), None
        try:
            self._post(f"/jobs/{job_id}/complete", with_evidence)
        except ApiError as error:
            if evidence is None or error.status != 400:
                raise
            log.warning("Job %s: the API refused its failure's evidence (%s)", job_id, error)
            self._post(f"/jobs/{job_id}/complete", request(False))

    def stopped(
        self, job_id: str, *, billable_ms: int, peak_memory_bytes: int | None = None
    ) -> None:
        """Reports that the job ended because a heartbeat asked it to (M8.2), with the time it
        used; the API records it as cancelled or stopped at its limit and charges the time."""
        request = CompleteStopped(
            worker_id=self._worker_id,
            status="stopped",
            metering=_metering(billable_ms, peak_memory_bytes),
        )
        self._post(f"/jobs/{job_id}/complete", request)
