# SPDX-License-Identifier: AGPL-3.0-or-later
"""An in-process stand-in for the API's internal job routes, for tests."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from pydantic import TypeAdapter, ValidationError

from clearfea_worker.spec.jobs_schema import (
    ClaimRequest,
    ClaimResponse,
    CompleteRequest,
    CompleteResponse,
    ContainerStats,
    HeartbeatRequest,
    HeartbeatResponse,
    HostCheckIn,
    HostCheckInResponse,
)

# Every request and answer is checked against the shared schemas, so a test that passes
# here also proves the worker speaks the same wire format as the real API.
_complete_request: TypeAdapter[Any] = TypeAdapter(CompleteRequest)

#: Where the Access stand-in sends a request without the service token.
ACCESS_LOGIN = "/cdn-cgi/access/login"

#: What a claim for a slot of each class is given, as the API's `typesForSlot` gives it (M23.1a):
#: a Quick slot nothing until the lanes of M23.2a.
SLOT_TYPES: dict[str, tuple[str, ...]] = {
    "standard": ("solve",),
    "quick": (),
    "light": ("noop", "import", "prepare", "mesh", "report"),
}


class FakeApi:
    def __init__(self, token: str = "t", access: tuple[str, str] | None = None) -> None:
        self.token = token
        #: When set, the (client id, secret) of the Cloudflare Access service token the site is
        #: behind: requests without it are redirected to a sign-in page, as Access does (ADR-111).
        self.access = access
        self.queue: list[dict[str, Any]] = []
        self.jobs: dict[str, dict[str, Any]] = {}
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.heartbeat_action = "continue"
        #: What the compute manager sent of each job's container (M12.3), by job id.
        self.container_stats: list[tuple[str, dict[str, Any]]] = []
        #: When set, heartbeats answer 404: the job was queued again and this worker no longer
        #: holds it (M12.2).
        self.heartbeat_gone = False
        #: Files the API serves to jobs, and files jobs uploaded, keyed by (job id, name).
        self.files: dict[tuple[str, str], bytes] = {}
        self.uploads: dict[tuple[str, str], bytes] = {}
        #: Transfers of a file name to answer with a server error before one succeeds.
        self.transfer_failures: dict[str, int] = {}
        #: The status, body and content type a failure of transfer_failures answers with: a
        #: server error unless a test names another, such as storage's 400 RequestTimeout.
        self.transfer_answer: tuple[int, bytes, str] = (
            500,
            json.dumps({"error": "Network connection lost."}).encode(),
            "application/json",
        )
        #: Every request for a file, answered or failed, by file name.
        self.transfer_tries: dict[str, int] = {}
        #: When set, the API is one from before M23.1a: its closed schemas refuse a check-in's
        #: slot table and image tag and a claim's slot class (HTTP 400).
        self.older = False
        #: When set, every claim is refused (HTTP 400) as one naming a machine size the API does
        #: not know is, with or without a slot class.
        self.claims_refused = False
        #: When set, the API is one from before M24.17: its closed schema refuses a claim that
        #: asks for the job's time limit (HTTP 400), and it names none.
        self.before_limits = False
        #: An API from before M23.2c: a heartbeat with progress is refused, as its schema has none.
        self.before_progress = False
        #: When set, a job reported stopped is refused (HTTP 409) as one nobody asked to stop
        #: and that is not at its limit by the API's clock.
        self.stop_not_asked = False
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler())
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}"

    def enqueue(
        self,
        job_id: str,
        job_type: str = "noop",
        params: dict[str, Any] | None = None,
        downloads: dict[str, bytes] | None = None,
        uploads: tuple[str, ...] = (),
        stop_after_seconds: int | None = None,
    ) -> None:
        transfers = []
        for name, content in (downloads or {}).items():
            self.files[(job_id, name)] = content
            transfers.append(
                {"name": name, "direction": "download", "url": self._file(job_id, name)}
            )
        for name in uploads:
            transfers.append({"name": name, "direction": "upload", "url": self._file(job_id, name)})
        job = {
            "id": job_id,
            "type": job_type,
            "targetId": None,
            "params": params,
            "transfers": transfers,
            "status": "queued",
            # The job's time limit (M24.17): named in the claim's answer when the claim asks.
            "stopAfterSeconds": stop_after_seconds,
        }
        self.queue.append(job)
        self.jobs[job_id] = job

    def _file(self, job_id: str, name: str) -> str:
        return f"{self.url}/internal/jobs/{job_id}/files/{name}"

    def __enter__(self) -> "FakeApi":
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self._server.shutdown()
        self._server.server_close()

    def _handle(self, path: str, body: dict[str, Any]) -> tuple[int, dict[str, Any] | None]:
        self.calls.append((path, body))
        if path == "/internal/jobs/claim":
            ClaimRequest.model_validate(body)
            if self.older and "slotClass" in body:
                return 400, {"error": "Body does not match the schema: slotClass is not allowed"}
            if (self.older or self.before_limits) and "limits" in body:
                return 400, {"error": "Body does not match the schema: limits is not allowed"}
            if self.claims_refused:
                return 400, {"error": "Unknown machine size"}
            # A slot of a class is given only what its class takes (M23.1a, ADR-325).
            slot_class = body.get("slotClass")
            types = [
                t for t in body["jobTypes"] if slot_class is None or t in SLOT_TYPES[slot_class]
            ]
            for job in self.queue:
                if job["type"] in types:
                    self.queue.remove(job)
                    job["status"] = "claimed"
                    keys = ("id", "type", "targetId", "params", "transfers")
                    answer = {"job": {k: job[k] for k in keys}}
                    if body.get("limits") is True and job["stopAfterSeconds"] is not None:
                        answer["job"]["stopAfterSeconds"] = job["stopAfterSeconds"]
                    return 200, _checked(ClaimResponse, answer)
            return 204, None
        if path == "/internal/hosts/check-in":
            HostCheckIn.model_validate(body)
            if self.older and ("slots" in body or "imageTag" in body):
                return 400, {"error": "Body does not match the schema: slots is not allowed"}
            return 200, _checked(HostCheckInResponse, {"intervalSeconds": 30})
        parts = path.split("/")  # ['', 'internal', 'jobs', id, action]
        job = self.jobs[parts[3]]
        if parts[4] == "stats":
            ContainerStats.model_validate(body)
            self.container_stats.append((parts[3], body))
            return 204, None
        if parts[4] == "heartbeat":
            HeartbeatRequest.model_validate(body)
            if self.before_progress and "progress" in body:
                return 400, {"error": "Body does not match the schema: progress is not allowed"}
            if self.heartbeat_gone:
                return 404, {"error": "This worker holds no job with that id."}
            job["status"] = "running"
            job["log"] = job.get("log", "") + body.get("log", "")
            return 200, _checked(HeartbeatResponse, {"action": self.heartbeat_action})
        _complete_request.validate_python(body)
        if body["status"] == "stopped" and self.stop_not_asked:
            return 409, {"error": "Nobody asked this job to stop. Report how it ended instead."}
        # A stopped job ends as the API asked: here always a cancel.
        job["status"] = "cancelled" if body["status"] == "stopped" else body["status"]
        job["outcome"] = body
        answer = {"job": {k: job[k] for k in ("id", "type", "targetId", "status")}}
        return 200, _checked(CompleteResponse, answer)

    def _handler(self) -> type[BaseHTTPRequestHandler]:
        api = self

        class Handler(BaseHTTPRequestHandler):
            def _authorised(self) -> bool:
                # Like Cloudflare in front of the live site, which bans urllib's default agent.
                if self.headers.get("User-Agent", "").startswith("Python-urllib"):
                    self._send(403, {"error": "error code: 1010"})
                    return False
                if (
                    api.access is not None
                    and (
                        self.headers.get("CF-Access-Client-Id"),
                        self.headers.get("CF-Access-Client-Secret"),
                    )
                    != api.access
                ):
                    self.send_response(302)
                    self.send_header("Location", ACCESS_LOGIN)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return False
                if self.headers.get("Authorization") != f"Bearer {api.token}":
                    self._send(401, {"error": "The worker token is missing or wrong."})
                    return False
                return True

            def _file_key(self) -> tuple[str, str]:
                parts = self.path.split("/")  # ['', 'internal', 'jobs', id, 'files', name]
                return parts[3], parts[5]

            def _failed(self) -> bool:
                """Answers transfer_answer (a 500 unless a test names another) while the file still
                has failures to give (transfer_failures)."""
                name = self._file_key()[1]
                api.transfer_tries[name] = api.transfer_tries.get(name, 0) + 1
                if api.transfer_failures.get(name, 0) <= 0:
                    return False
                api.transfer_failures[name] -= 1
                self.rfile.read(int(self.headers.get("Content-Length", 0)))
                status, data, kind = api.transfer_answer
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return True

            def do_GET(self) -> None:  # noqa: N802 (name fixed by BaseHTTPRequestHandler)
                if self.path == ACCESS_LOGIN:
                    page = b"<!doctype html><title>Sign in - Cloudflare Access</title>"
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(page)))
                    self.end_headers()
                    self.wfile.write(page)
                    return
                if not self._authorised() or self._failed():
                    return
                content = api.files.get(self._file_key())
                if content is None:
                    self._send(404, {"error": "No such file."})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

            def do_PUT(self) -> None:  # noqa: N802 (name fixed by BaseHTTPRequestHandler)
                if not self._authorised() or self._failed():
                    return
                length = int(self.headers.get("Content-Length", 0))
                api.uploads[self._file_key()] = self.rfile.read(length)
                self._send(200, {"ok": True})

            def do_POST(self) -> None:  # noqa: N802 (name fixed by BaseHTTPRequestHandler)
                if not self._authorised():
                    return
                length = int(self.headers.get("Content-Length", 0))
                try:
                    status, body = api._handle(self.path, json.loads(self.rfile.read(length)))
                except ValidationError as error:
                    status, body = 400, {"error": f"Body does not match the schema: {error}"}
                self._send(status, body)

            def _send(self, status: int, body: dict[str, Any] | None) -> None:
                data = b"" if body is None else json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args: object) -> None:
                pass

        return Handler


def _checked(model: Any, body: dict[str, Any]) -> dict[str, Any]:
    model.model_validate(body)
    return body
