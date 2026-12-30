# SPDX-License-Identifier: AGPL-3.0-or-later
"""A file transfer that fails briefly is tried again until it goes through (M24.44, ADR-429).

Storage, or the network to it, can fail a request for longer than the few seconds the two
retries of before covered, and can answer a body that stopped coming with a 400 or a 408 rather
than a 5xx. Each try sends the whole file again from its start, so a retry never stores half of
one or one twice, and a refusal (an expired, wrong or refused link) fails at once with its words.
"""

import http.client
import io
import json
import signal
import threading
import time
import urllib.error
from collections.abc import Iterator
from contextlib import contextmanager
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, BinaryIO

import pytest

from clearfea_worker.api import (
    RETRY_AFTER_MAX,
    TRANSFER_RETRY_PAUSES,
    ApiClient,
    ApiError,
    _retryable,
)
from clearfea_worker.manager.messages import JobOutcome

from .fake_api import FakeApi
from .test_manager import FakeDocker, outcomes, started
from .test_manager_relay import MESH_RESULT, a_mesh_job, running


@pytest.fixture(autouse=True)
def pipes_ignored() -> Iterator[None]:
    """A storage that drops a connection half way, or answers before it has read the whole body,
    makes the client's next write meet a closed connection. Python ignores the signal that brings,
    as the worker and the manager do, but a test process that loaded Gmsh earlier (another file's
    tests, run in the same process) does not, and would end with it rather than try again."""
    before = signal.signal(signal.SIGPIPE, signal.SIG_IGN)
    yield
    signal.signal(signal.SIGPIPE, before)


def _xml(code: str, message: str) -> bytes:
    return (
        f'<?xml version="1.0" encoding="UTF-8"?><Error><Code>{code}</Code>'
        f"<Message>{message}</Message></Error>"
    ).encode()


def _http_error(code: int, body: bytes = b"", headers: dict[str, str] | None = None) -> Any:
    message = Message()
    for name, value in (headers or {}).items():
        message[name] = value
    return urllib.error.HTTPError("https://storage.example/x", code, "", message, io.BytesIO(body))


# Which failures are tried again -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("code", "body"),
    [
        (500, b""),
        (502, b"Bad Gateway"),
        (503, _xml("SlowDown", "Reduce your request rate.")),
        (408, b""),
        (429, b""),
        (400, _xml("RequestTimeout", "Your socket connection was not read from in time.")),
        (400, _xml("IncompleteBody", "The body ended before its Content-Length.")),
    ],
)
def test_a_server_error_a_timeout_or_a_cut_off_body_is_tried_again(code: int, body: bytes) -> None:
    assert _retryable(_http_error(code, body), body)


@pytest.mark.parametrize(
    ("code", "body"),
    [
        (400, _xml("InvalidArgument", "Invalid argument.")),
        (400, _xml("ExpiredRequest", "Presigned URL has expired.")),
        (400, b"RequestTimeout"),  # only a storage's own code, never the word anywhere
        (401, b""),
        (403, _xml("AccessDenied", "Request has expired")),
        (403, _xml("SignatureDoesNotMatch", "The signature does not match.")),
        (404, _xml("NoSuchBucket", "The bucket does not exist.")),
        (409, b""),
        (413, b""),
    ],
)
def test_a_refusal_is_not_tried_again(code: int, body: bytes) -> None:
    assert not _retryable(_http_error(code, body), body)


@pytest.mark.parametrize(
    "error",
    [
        urllib.error.URLError(ConnectionRefusedError(111, "Connection refused")),
        ConnectionResetError(104, "Connection reset by peer"),
        TimeoutError("timed out"),
        http.client.RemoteDisconnected("Remote end closed connection without response"),
        http.client.IncompleteRead(b"ab", 10),
        OSError("The file to send ended 4 bytes before its length."),
    ],
)
def test_no_answer_at_all_is_tried_again(error: Exception) -> None:
    assert _retryable(error)


def test_the_pauses_cover_more_than_a_minute_in_five_tries() -> None:
    assert len(TRANSFER_RETRY_PAUSES) == 4
    assert sum(TRANSFER_RETRY_PAUSES) >= 60
    assert list(TRANSFER_RETRY_PAUSES) == sorted(TRANSFER_RETRY_PAUSES)


# Through a storage that fails as told ---------------------------------------------------------


class Storage:
    """A storage that answers each PUT with the next of ``script``, then 200; it keeps a file
    only when its body reached its Content-Length. ``drop`` reads part of the body and closes the
    connection without an answer."""

    def __init__(self, script: list[Any]) -> None:
        self.script = list(script)
        self.stored: list[bytes] = []
        self.requests = 0
        self.short: list[int] = []
        #: Bytes that came on a connection after a body had reached its Content-Length.
        self.beyond: list[bytes] = []
        storage = self

        class Handler(BaseHTTPRequestHandler):
            def do_PUT(self) -> None:  # noqa: N802 (name fixed by BaseHTTPRequestHandler)
                storage.requests += 1
                step = storage.script.pop(0) if storage.script else (200, b"", {})
                length = int(self.headers.get("Content-Length", 0))
                if step == "drop":
                    self.rfile.read(min(length, 3))
                    self.close_connection = True
                    self.connection.shutdown(2)
                    return
                body = self.rfile.read(length)
                if len(body) < length:
                    storage.short.append(len(body))
                    return
                # Anything the client sent past the length it named.
                self.connection.settimeout(0.3)
                try:
                    beyond = self.rfile.read1(64)
                except TimeoutError:
                    beyond = b""
                if beyond:
                    storage.beyond.append(beyond)
                status, answer, headers = step
                if status == 200:
                    storage.stored.append(body)
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(answer)))
                self.end_headers()
                self.wfile.write(answer)

            def log_message(self, *args: object) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}/bucket/runs/r1/mesh.bin"

    def __enter__(self) -> "Storage":
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_: object) -> None:
        self._server.shutdown()
        self._server.server_close()


def client() -> ApiClient:
    return ApiClient("http://127.0.0.1:1", "t", "w1", timeout=5.0)


def from_bytes(*versions: bytes, size: int | None = None) -> Any:
    """A source whose try n reads ``versions[n]`` (the last for any later try), named as
    ``size`` bytes long (each version's own length by default)."""
    opened: list[int] = []

    @contextmanager
    def source(attempt: int) -> Iterator[tuple[BinaryIO, int]]:
        opened.append(attempt)
        data = versions[min(attempt, len(versions) - 1)]
        yield io.BytesIO(data), len(data) if size is None else size

    source.opened = opened  # type: ignore[attr-defined]
    return source


def test_a_brief_storage_failure_ends_in_one_whole_upload() -> None:
    body = b"m" * 5000
    pauses: list[float] = []
    script = [
        (408, b"", {}),
        (400, _xml("RequestTimeout", "Too slow."), {"Content-Type": "application/xml"}),
        (503, _xml("SlowDown", "Slow down."), {"Retry-After": "30"}),
        (429, b"", {"Retry-After": "86400"}),
    ]
    with Storage(script) as storage:
        source = from_bytes(body)
        client().send(storage.url, source, pauses.append)
    assert storage.stored == [body]
    assert storage.requests == 5
    # Each try opened the file again from its start.
    assert source.opened == [0, 1, 2, 3, 4]
    # A Retry-After lengthens its pause, never past RETRY_AFTER_MAX.
    assert pauses == [1.0, 4.0, 30.0, RETRY_AFTER_MAX]


def test_a_connection_dropped_half_way_is_sent_again_from_the_start() -> None:
    body = bytes(range(256)) * 40
    with Storage(["drop"]) as storage:
        source = from_bytes(body)
        client().send(storage.url, source, lambda _: None)
    assert storage.stored == [body]
    assert source.opened == [0, 1]


def test_a_stream_that_ends_early_is_never_stored_short() -> None:
    # The first try's stream holds 4 bytes fewer than its length: the try fails at once, before
    # the request reaches its end, rather than waiting the client's timeout for an answer to a
    # body storage is still waiting for, and the next, read again whole, is the one file stored.
    whole = b"r" * 4096
    with Storage([]) as storage:
        source = from_bytes(whole[:-4], whole, size=len(whole))
        began = time.monotonic()
        ApiClient("http://127.0.0.1:1", "t", "w1", timeout=20.0).send(
            storage.url, source, lambda _: None
        )
        took = time.monotonic() - began
    assert storage.stored == [whole]
    assert source.opened == [0, 1]
    assert took < 5.0, f"the short try waited {took:.1f} s for an answer"


def test_a_stream_longer_than_its_length_is_sent_at_its_length() -> None:
    with Storage([]) as storage:
        client().send(storage.url, from_bytes(b"abcdefgh", size=5), lambda _: None)
    assert storage.stored == [b"abcde"]
    assert storage.requests == 1
    # Nothing past the length went on the connection.
    assert storage.beyond == []


def test_a_refusal_fails_at_once_with_its_words() -> None:
    answer = _xml("AccessDenied", "Request has expired")
    pauses: list[float] = []
    with Storage([(403, answer, {"Content-Type": "application/xml"})]) as storage:
        with pytest.raises(ApiError) as raised:
            client().send(storage.url, from_bytes(b"x" * 10), pauses.append)
    assert storage.requests == 1 and storage.stored == [] and pauses == []
    words = str(raised.value)
    assert "answered 403" in words and "AccessDenied" in words and "Request has expired" in words


def test_a_failure_that_lasts_fails_after_five_tries() -> None:
    pauses: list[float] = []
    failing = [(500, json.dumps({"error": "Network connection lost."}).encode(), {})] * 5
    with Storage(failing) as storage:
        with pytest.raises(ApiError) as raised:
            client().send(storage.url, from_bytes(b"x"), pauses.append)
    assert storage.requests == 5 and storage.stored == []
    assert pauses == list(TRANSFER_RETRY_PAUSES)
    assert "answered 500: Network connection lost." in str(raised.value)


def test_a_pause_that_ends_the_transfer_ends_it_there() -> None:
    class Ended(Exception):
        pass

    def pause(_: float) -> None:
        raise Ended

    with Storage([(500, b"", {})] * 5) as storage:
        with pytest.raises(Ended):
            client().send(storage.url, from_bytes(b"x"), pause)
    assert storage.requests == 1


# Through the compute manager ------------------------------------------------------------------


def test_a_storage_timeout_on_an_output_is_sent_again_read_from_docker_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("clearfea_worker.api.TRANSFER_RETRY_PAUSES", (0.0, 0.0, 0.0, 0.0))
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.transfer_answer = (400, _xml("RequestTimeout", "Too slow."), "application/xml")
        api.transfer_failures["mesh.bin"] = 2
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m" * 9}
        )
        manager.tick()
    assert api.uploads == {("m1", "mesh.bin"): b"m" * 9}
    assert api.transfer_tries["mesh.bin"] == 3
    assert docker.archive_reads == [
        ("/scratch/outputs", "exited"),
        ("/scratch/outputs/mesh.bin", "exited"),
        ("/scratch/outputs/mesh.bin", "exited"),
    ]
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded"


def test_a_refused_output_link_fails_the_try_at_once_with_the_storages_words() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.transfer_answer = (403, _xml("AccessDenied", "Request has expired"), "application/xml")
        api.transfer_failures["mesh.bin"] = 1
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        manager.tick()
    assert api.transfer_tries["mesh.bin"] == 1
    assert docker.archive_reads == [("/scratch/outputs", "exited")]
    [(_, body)] = outcomes(api)
    assert (body["failureCategory"], body["failureCause"]) == ("platform_fault", "transfer_failed")
    assert (
        "mesh.bin: Transfer its link answered 403: AccessDenied, Request has expired"
        in (body["failureMessage"])
    )


def test_a_retrys_pause_ends_at_the_managers_ceiling() -> None:
    # The pauses between tries hold the slot no longer than a read of the output would: the
    # manager's ceiling, passed during a pause, ends the uploads there, not at the pause's end.
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.transfer_failures["mesh.bin"] = 5
        manager, clock = started(api, docker, job_max_seconds=600.0)
        slept: list[float] = []

        def sleep(seconds: float) -> None:
            slept.append(seconds)
            clock.now += seconds

        manager.clocks.sleep = sleep
        container = running(manager, docker, "m1")
        # The job ends 590 s into the ceiling's 600: the first pauses (1 s and 4 s) fit, the
        # third (15 s) is cut at the ceiling.
        clock.now += 590
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        manager.tick()
    assert api.transfer_tries["mesh.bin"] == 3
    assert sum(slept) < 1 + 4 + 15
    assert all(s <= 1.0 for s in slept)
    [(_, body)] = outcomes(api)
    assert (body["status"], body["failureCause"]) == ("failed", "transfer_failed")
    assert "600 s a job may take" in body["failureMessage"]


def test_a_download_cut_off_half_way_is_fetched_again_whole(tmp_path: Any) -> None:
    # The plain worker's download: a body that ends before its Content-Length is tried again,
    # never kept short.
    whole = b"s" * 1000
    gets: list[int] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (name fixed by BaseHTTPRequestHandler)
            gets.append(1)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(whole)))
            self.end_headers()
            self.wfile.write(whole if len(gets) > 1 else whole[:400])
            self.wfile.flush()
            self.close_connection = True
            if len(gets) == 1:
                self.connection.shutdown(2)

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        into = tmp_path / "model.step"
        client().download(f"http://127.0.0.1:{server.server_address[1]}/b/model.step", into)
    finally:
        server.shutdown()
        server.server_close()
    assert into.read_bytes() == whole
    assert len(gets) == 2
