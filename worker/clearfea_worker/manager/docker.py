# SPDX-License-Identifier: AGPL-3.0-or-later
"""A small client for the Docker Engine API over its Unix socket (M12.1, ADR-107).

Only what the compute manager uses: images, volumes, containers and their statistics, and since
M24.15 a container's log store and its files (Docker's archive calls), streamed. HTTP through the
standard library, so the manager needs no Docker SDK and nothing beyond the worker's locked
dependencies.
"""

import http.client
import json
import re
import socket
import struct
import urllib.parse
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import Any, BinaryIO

#: The Engine API version the manager speaks. 1.44 is Docker Engine 25 and later; Docker 29 no
#: longer accepts anything older.
API_VERSION = "v1.44"
DEFAULT_SOCKET = "/var/run/docker.sock"


class DockerError(Exception):
    """The Docker daemon could not be reached or refused a request."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class _UnixConnection(http.client.HTTPConnection):
    def __init__(self, path: str, timeout: float) -> None:
        super().__init__("localhost", timeout=timeout)
        self._path = path

    def connect(self) -> None:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(self.timeout)
        sock.connect(self._path)
        self.sock = sock


def demux_logs(raw: bytes) -> str:
    """The text of a container's log stream. Without a terminal the daemon frames each chunk
    with an 8-byte header (stream, 3 zero bytes, big-endian length); anything else is taken as
    plain text."""
    out: list[bytes] = []
    at = 0
    while at + 8 <= len(raw) and raw[at] in (0, 1, 2) and raw[at + 1 : at + 4] == b"\0\0\0":
        (length,) = struct.unpack(">I", raw[at + 4 : at + 8])
        out.append(raw[at + 8 : at + 8 + length])
        at += 8 + length
    if at == 0:
        return raw.decode(errors="replace")
    return b"".join(out).decode(errors="replace")


_TIMESTAMP = re.compile(rb"^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z ")


def frame_time(payload: bytes) -> tuple[int, bytes]:
    """A log frame read with Docker's timestamps, as nanoseconds since the epoch and the frame's
    own bytes. Docker writes RFC 3339 with nine digits (2026-12-18T19:28:54.419130490Z)."""
    match = _TIMESTAMP.match(payload)
    if match is None:
        return 0, payload
    seconds = datetime.fromisoformat(match.group(1).decode() + "+00:00").timestamp()
    fraction = (match.group(2) or b"0").decode().ljust(9, "0")
    return int(seconds) * 1_000_000_000 + int(fraction), payload[match.end() :]


def _read_exactly(stream: BinaryIO, size: int) -> bytes:
    data = b""
    while len(data) < size:
        chunk = stream.read(size - len(data))
        if not chunk:
            break
        data += chunk
    return data


class DockerClient:
    def __init__(self, socket_path: str = DEFAULT_SOCKET, timeout: float = 60.0) -> None:
        self._socket = socket_path
        self._timeout = timeout

    @contextmanager
    def _stream(
        self,
        method: str,
        path: str,
        query: dict[str, str] | None = None,
        body: BinaryIO | None = None,
        headers: dict[str, str] | None = None,
        ok: tuple[int, ...] = (200,),
    ) -> Iterator[http.client.HTTPResponse]:
        """A request whose body, or answer, is streamed: never held whole in memory."""
        url = f"/{API_VERSION}{path}"
        if query:
            url += "?" + urllib.parse.urlencode(query)
        connection = _UnixConnection(self._socket, self._timeout)
        try:
            try:
                connection.request(
                    method, url, body=body, headers={"Host": "docker", **(headers or {})}
                )
                response = connection.getresponse()
            except OSError as error:
                raise DockerError(
                    f"Cannot reach the Docker daemon at {self._socket}: {error}. Check that "
                    "Docker is running and that the manager can read its socket."
                ) from None
            if response.status not in ok:
                raw = response.read(65536)
                try:
                    message = json.loads(raw).get("message", "")
                except (ValueError, AttributeError):
                    message = raw.decode(errors="replace")
                raise DockerError(
                    f"Docker answered {response.status} on {method} {path}: {message}",
                    response.status,
                )
            yield response
        finally:
            connection.close()

    def put_archive(self, container: str, path: str, tar: BinaryIO, length: int) -> None:
        """Writes the files of a tar stream of ``length`` bytes into the container at ``path``
        (Docker's archive call), as the tar's headers own them; refused into a read-only root.
        Works on a container that was created and not started, so a job's inputs are in its
        scratch volume before it runs (M24.15)."""
        headers = {"Content-Type": "application/x-tar", "Content-Length": str(length)}
        with self._stream(
            "PUT", f"/containers/{container}/archive", {"path": path}, tar, headers
        ) as response:
            response.read()

    @contextmanager
    def get_archive(self, container: str, path: str) -> Iterator[BinaryIO]:
        """The file or folder at ``path`` in the container as a tar stream, read as it comes
        (Docker's archive call). Docker hands back a link as a link, without following it."""
        with self._stream("GET", f"/containers/{container}/archive", {"path": path}) as response:
            yield response  # type: ignore[misc]  # an HTTPResponse is a binary stream

    def log_frames(self, container: str, since_ns: int = 0) -> Iterator[tuple[int, bytes]]:
        """The container's standard output as its log store holds it, from ``since_ns`` on
        (Docker includes the frames at that very time): each frame with the time Docker gave it,
        a line or, for a line over 16 KiB, a piece of one. Read as it comes."""
        query = {"stdout": "1", "stderr": "0", "timestamps": "1"}
        if since_ns > 0:
            query["since"] = f"{since_ns // 1_000_000_000}.{since_ns % 1_000_000_000:09d}"
        with self._stream("GET", f"/containers/{container}/logs", query) as response:
            while True:
                header = _read_exactly(response, 8)  # type: ignore[arg-type]
                if len(header) < 8:
                    return
                (length,) = struct.unpack(">I", header[4:8])
                yield frame_time(_read_exactly(response, length))  # type: ignore[arg-type]

    def _request(
        self,
        method: str,
        path: str,
        body: Any = None,
        query: dict[str, str] | None = None,
        timeout: float | None = None,
    ) -> tuple[int, bytes]:
        url = f"/{API_VERSION}{path}"
        if query:
            url += "?" + urllib.parse.urlencode(query)
        headers = {"Host": "docker"}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        connection = _UnixConnection(self._socket, self._timeout if timeout is None else timeout)
        try:
            connection.request(method, url, body=data, headers=headers)
            response = connection.getresponse()
            return response.status, response.read()
        except OSError as error:
            raise DockerError(
                f"Cannot reach the Docker daemon at {self._socket}: {error}. Check that Docker "
                "is running and that the manager can read its socket."
            ) from None
        finally:
            connection.close()

    def _call(self, method: str, path: str, ok: tuple[int, ...], **kwargs: Any) -> Any:
        status, raw = self._request(method, path, **kwargs)
        if status not in ok:
            try:
                message = json.loads(raw).get("message", "")
            except (ValueError, AttributeError):
                message = raw.decode(errors="replace")
            raise DockerError(f"Docker answered {status} on {method} {path}: {message}", status)
        if not raw:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            return raw

    def info(self) -> dict[str, Any]:
        return self._call("GET", "/info", (200,))

    def image_id(self, name: str) -> str | None:
        """The image's id (sha256:...), or None when no image of that name is loaded."""
        try:
            return self._call("GET", f"/images/{urllib.parse.quote(name, safe='')}/json", (200,))[
                "Id"
            ]
        except DockerError as error:
            if error.status == 404:
                return None
            raise

    def image_tags(self, name: str) -> list[str]:
        """Every name of the image (``RepoTags``, such as clearfea-worker:current and
        clearfea-worker:src-...), or none when no image of that name is loaded."""
        try:
            answer = self._call("GET", f"/images/{urllib.parse.quote(name, safe='')}/json", (200,))
        except DockerError as error:
            if error.status == 404:
                return []
            raise
        return [str(tag) for tag in answer.get("RepoTags") or []]

    def create_volume(
        self, name: str, labels: dict[str, str], options: dict[str, str] | None = None
    ) -> None:
        """A volume of Docker's local driver: a folder on its disk, or with ``options`` what the
        driver mounts for it (a job's scratch file system, M24.16)."""
        body: dict[str, Any] = {"Name": name, "Labels": labels}
        if options:
            body["Driver"] = "local"
            body["DriverOpts"] = options
        self._call("POST", "/volumes/create", (201,), body=body)

    def volume_names(self, label: str) -> list[str]:
        """The names of the volumes that carry the label (name=value)."""
        filters = json.dumps({"label": [label]})
        answer = self._call("GET", "/volumes", (200,), query={"filters": filters})
        return [str(volume["Name"]) for volume in (answer or {}).get("Volumes") or []]

    def remove_volume(self, name: str) -> None:
        self._call("DELETE", f"/volumes/{name}", (204, 404), query={"force": "true"})

    def create_container(self, name: str, spec: dict[str, Any]) -> str:
        return self._call("POST", "/containers/create", (201,), body=spec, query={"name": name})[
            "Id"
        ]

    def start(self, container: str) -> None:
        self._call("POST", f"/containers/{container}/start", (204, 304))

    def inspect(self, container: str) -> dict[str, Any] | None:
        try:
            return self._call("GET", f"/containers/{container}/json", (200,))
        except DockerError as error:
            if error.status == 404:
                return None
            raise

    def wait(self, container: str, timeout: float) -> int:
        """Waits for the container to stop and returns its exit code."""
        answer = self._call("POST", f"/containers/{container}/wait", (200,), timeout=timeout)
        return int(answer["StatusCode"])

    def stats(self, container: str) -> dict[str, Any] | None:
        """One sample of the container's resource use (M12.3), without waiting for a second
        one; None once the container is gone."""
        try:
            return self._call(
                "GET",
                f"/containers/{container}/stats",
                (200,),
                query={"stream": "false", "one-shot": "true"},
            )
        except DockerError as error:
            if error.status == 404:
                return None
            raise

    def kill(self, container: str, signal: str = "SIGKILL") -> None:
        # 409: the container is not running any more, which is what was asked for.
        self._call("POST", f"/containers/{container}/kill", (204, 409), query={"signal": signal})

    def remove(self, container: str) -> None:
        self._call("DELETE", f"/containers/{container}", (204, 404), query={"force": "true"})

    def logs(self, container: str, tail: int = 50) -> str:
        status, raw = self._request(
            "GET",
            f"/containers/{container}/logs",
            query={"stdout": "1", "stderr": "1", "tail": str(tail)},
        )
        if status != 200:
            return ""
        return demux_logs(raw)

    def containers(self, label: str) -> list[dict[str, Any]]:
        """Every container, running or not, that carries the label (name=value)."""
        filters = json.dumps({"label": [label]})
        return self._call(
            "GET", "/containers/json", (200,), query={"all": "true", "filters": filters}
        )
