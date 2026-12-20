# SPDX-License-Identifier: AGPL-3.0-or-later
"""A small client for the ClearFEA API, signed in as one of the seeded local users, or on the
live site as the verification account (M10.9, ADR-104)."""

import http.cookiejar
import json
import os
import time
import urllib.error
import urllib.request
from typing import Any


class ApiError(RuntimeError):
    def __init__(self, message: str, status: int | None = None, body: str | None = None) -> None:
        super().__init__(message)
        #: The HTTP status the API answered, when it answered one.
        self.status = status
        #: The text of the API's answer, when it answered one (M21.8: a run's Warnings).
        self.body = body


#: Pauses before each new try of a sign-in the server failed with a 5xx (M20.21, ADR-240): a
#: second line only. A server's database may refuse a write for some seconds after a heavy
#: query; the fault is fixed in the API, and these keep a run from failing on what is left.
SIGN_IN_PAUSES = (5.0, 15.0, 30.0)


#: Cloudflare refuses urllib's default "Python-urllib" agent on the live site (error 1010).
USER_AGENT = "ClearFEA-harness/1.0 (+https://github.com/Triya-Labs/ClearFEA)"


def access_headers(env: dict[str, str] | None = None) -> dict[str, str]:
    """The Cloudflare Access service token in front of the live site (ADR-111), from
    CLEARFEA_ACCESS_CLIENT_ID and CLEARFEA_ACCESS_CLIENT_SECRET; none when they are not set."""
    env = dict(os.environ) if env is None else env
    client_id = env.get("CLEARFEA_ACCESS_CLIENT_ID", "").strip()
    secret = env.get("CLEARFEA_ACCESS_CLIENT_SECRET", "").strip()
    if bool(client_id) != bool(secret):
        raise ApiError(
            "Set both CLEARFEA_ACCESS_CLIENT_ID and CLEARFEA_ACCESS_CLIENT_SECRET, or neither."
        )
    if not client_id:
        return {}
    return {"CF-Access-Client-Id": client_id, "CF-Access-Client-Secret": secret}


class Client:
    def __init__(self, base: str) -> None:
        self.base = base.rstrip("/")
        #: Seconds a job may wait in the queue before `wait`'s timeout starts to count: 0 counts
        #: the queue as before. The examples loader sets it, since the system account's jobs
        #: wait for idle capacity (M24.9, ADR-338).
        self.queue_patience = 0.0
        self.access = access_headers()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
        )

    def _send(
        self,
        method: str,
        path: str,
        body: bytes | None,
        kind: str | None,
        headers: dict[str, str] | None = None,
    ) -> bytes:
        request = urllib.request.Request(self.base + path, data=body, method=method)
        request.add_header("User-Agent", USER_AGENT)
        for name, value in self.access.items():
            request.add_header(name, value)
        if kind is not None:
            request.add_header("Content-Type", kind)
        for name, value in (headers or {}).items():
            request.add_header(name, value)
        try:
            with self.opener.open(request, timeout=120) as response:
                # The API never answers with a web page; Access's sign-in page does.
                if response.headers.get("Content-Type", "").startswith("text/html"):
                    raise ApiError(
                        f"{method} {path} answered with a web page, most likely Cloudflare "
                        "Access's sign-in: set CLEARFEA_ACCESS_CLIENT_ID and "
                        "CLEARFEA_ACCESS_CLIENT_SECRET to the Access service token "
                        "(docs/DEPLOYMENT.md section 1.8)."
                    )
                return response.read()
        except urllib.error.HTTPError as error:
            text = error.read().decode("utf-8", "replace")
            raise ApiError(
                f"{method} {path} answered {error.code}: {text}", error.code, text
            ) from None

    def _sign_in(self, path: str, headers: dict[str, str]) -> None:
        """POSTs a token sign-in, trying again after each of SIGN_IN_PAUSES while the server
        answers a 5xx; any other answer, and the last 5xx, is raised at once."""
        for pause in (*SIGN_IN_PAUSES, None):
            try:
                self._send("POST", path, None, None, headers)
                return
            except ApiError as error:
                if pause is None or error.status is None or error.status < 500:
                    raise
                print(f"[sign-in] {error}; trying again in {pause:.0f} s", flush=True)
                time.sleep(pause)

    def json(self, method: str, path: str, body: Any = None) -> Any:
        data = None if body is None else json.dumps(body).encode()
        return json.loads(
            self._send(method, path, data, None if body is None else "application/json")
        )

    def bytes(self, path: str) -> bytes:
        return self._send("GET", path, None, None)

    def upload(self, path: str, content: bytes) -> Any:
        return json.loads(self._send("POST", path, content, "application/octet-stream"))

    def sign_in(self, login: str, password: str) -> None:
        """Signs in as the verification account when CLEARFEA_VERIFY_TOKEN is set (the live site,
        where password sign-in is off), else with this seeded local login."""
        token = os.environ.get("CLEARFEA_VERIFY_TOKEN", "").strip()
        if token:
            self._sign_in("/api/session/verification", {"Authorization": f"Bearer {token}"})
        else:
            self.json("POST", "/api/session", {"login": login, "password": password})

    def sign_in_system(self) -> None:
        """Signs in as the system account, the one writer of the system space, with the server's
        verification token from CLEARFEA_VERIFY_TOKEN (the examples loader, M19.6a, ADR-174
        item 5)."""
        token = os.environ.get("CLEARFEA_VERIFY_TOKEN", "").strip()
        if not token:
            raise ApiError(
                "Set CLEARFEA_VERIFY_TOKEN to the server's VERIFY_TOKEN: the examples loader signs "
                "in as the system account with it (docs/ADMIN_GUIDE.md, Examples)."
            )
        self._sign_in(
            "/api/session/verification?account=system", {"Authorization": f"Bearer {token}"}
        )

    def wait(self, path: str, key: str, busy: set[str], timeout: float) -> dict[str, Any]:
        """Polls GET path until body[key].status leaves `busy`; returns body[key]. While the
        answer's `wait` says its job is queued, and for at most `queue_patience` seconds, the
        timeout does not count: it is for the job's work, not for its turn."""
        deadline = time.monotonic() + timeout
        patient_until = time.monotonic() + self.queue_patience
        while True:
            try:
                body = self.json("GET", path)
                item = body[key]
            except (urllib.error.URLError, ConnectionError, TimeoutError) as error:
                # A dropped connection to the live site mid-poll is not the job's answer: try again
                # until the deadline (an HTTPError is an answer, raised as ApiError by _send).
                if time.monotonic() > deadline:
                    raise ApiError(f"GET {path} kept failing: {error}") from None
                time.sleep(5.0)
                continue
            if item is not None and item["status"] not in busy:
                return item
            queued = (body.get("wait") or {}).get("status") == "queued"
            if queued and time.monotonic() < patient_until:
                deadline = time.monotonic() + timeout
            if time.monotonic() > deadline:
                raise ApiError(
                    f"{path} is still {item and item['status']} after {timeout:.0f} s. "
                    "Is the worker running? Its log says what it is doing."
                )
            time.sleep(1.0)
