# SPDX-License-Identifier: AGPL-3.0-or-later
"""A job's files in and out of its container through Docker's archive calls (M24.15, ADR-337).

In: each download goes into the created container's scratch volume as a tar of one file, owned by
the job's user, built around the download as it comes, so nothing is held whole or written to
the host's disk. Out: once the container has ended, its outputs folder comes back as a tar
stream, and only regular files at the names the claim lists to upload are taken: Docker hands
back a link the job made as a link, and a link, a device, a folder or any other name is refused
by name. The job never chooses what the manager reads or where it sends it.
"""

import io
import tarfile
import time
from collections.abc import Iterator
from dataclasses import dataclass
from typing import BinaryIO

from .messages import INPUTS, OUTPUTS

#: The job's user, who owns everything the manager writes into the scratch volume.
JOB_UID = JOB_GID = 10001
_BLOCK = 512


class BodyFailed(Exception):
    """Reading a download failed while its tar was being written into the container: ``cause``
    is why, which the transfer tries again on as on any failed download. Not an OSError, so the
    Docker client does not take it for its own socket's."""

    def __init__(self, cause: BaseException) -> None:
        super().__init__(str(cause))
        self.cause = cause


class OutputRefused(Exception):
    """An entry of the job's outputs that the manager does not upload; the try fails as a
    platform fault that names it."""


def plain_name(name: str) -> bool:
    """Whether a transfer's name is one file's name, which a folder can hold as it is."""
    return (
        bool(name)
        and name not in (".", "..")
        and "/" not in name
        and "\\" not in name
        and "\0" not in name
        and len(name.encode()) <= 255
    )


def _header(name: str, kind: bytes, size: int = 0, mode: int = 0o644) -> bytes:
    info = tarfile.TarInfo(name)
    info.type = kind
    info.size = size
    info.mode = mode
    info.uid, info.gid = JOB_UID, JOB_GID
    info.uname = info.gname = ""
    info.mtime = int(time.time())
    return info.tobuf(format=tarfile.PAX_FORMAT)


def folders_tar() -> bytes:
    """The scratch volume's two folders, inputs and outputs, owned by the job's user."""
    return (
        _header(INPUTS, tarfile.DIRTYPE, mode=0o755)
        + _header(OUTPUTS, tarfile.DIRTYPE, mode=0o755)
        + b"\0" * (2 * _BLOCK)
    )


class FileTar(io.RawIOBase):
    """A tar of one file, inputs/``name``, read from ``body``, which must hold exactly ``size``
    bytes: the stream Docker's archive call writes into the scratch volume."""

    def __init__(self, name: str, body: BinaryIO, size: int) -> None:
        super().__init__()
        header = _header(f"{INPUTS}/{name}", tarfile.REGTYPE, size)
        padding = (-size) % _BLOCK
        self._head = header
        self._body = body
        self._left = size
        self._tail = b"\0" * (padding + 2 * _BLOCK)
        self.length = len(header) + size + len(self._tail)

    def readable(self) -> bool:
        return True

    def read(self, size: int = -1) -> bytes:  # type: ignore[override]
        size = 65536 if size is None or size < 0 else size
        if self._head:
            out, self._head = self._head[:size], self._head[size:]
            return out
        if self._left > 0:
            try:
                chunk = self._body.read(min(size, self._left))
            except Exception as error:
                raise BodyFailed(error) from error
            if not chunk:
                # A short download: the request to Docker fails instead of waiting for the rest.
                raise BodyFailed(OSError(f"The download ended {self._left} bytes early."))
            self._left -= len(chunk)
            return chunk
        out, self._tail = self._tail[:size], self._tail[size:]
        return out


@dataclass
class Output:
    """One file the job left to upload, read from the archive as it comes."""

    name: str
    size: int
    stream: BinaryIO


def _kind(member: tarfile.TarInfo) -> str:
    if member.issym():
        return "a link"
    if member.islnk():
        return "a second name of another file (a hard link)"
    if member.isdir():
        return "a folder"
    if member.isfifo():
        return "a named pipe"
    if member.ischr() or member.isblk():
        return "a device"
    return "not a regular file"


def outputs(archive: BinaryIO, uploads: frozenset[str]) -> Iterator[Output]:
    """The regular files of the outputs folder's archive, each at a name in ``uploads``. Raises
    OutputRefused, naming the entry, for anything else in it."""
    with tarfile.open(fileobj=archive, mode="r|") as tar:
        first = True
        for member in tar:
            name = member.name.rstrip("/")
            if first:
                first = False
                if name != OUTPUTS or not member.isdir():
                    raise OutputRefused(f"The job's {OUTPUTS} folder is {_kind(member)}.")
                continue
            prefix, _, file = name.partition("/")
            if prefix != OUTPUTS or not plain_name(file):
                raise OutputRefused(f"The job left {name!r}, below a folder in {OUTPUTS}.")
            if not (member.isreg()):
                raise OutputRefused(f"The job's output {file!r} is {_kind(member)}.")
            if file not in uploads:
                raise OutputRefused(
                    f"The job left {file!r} in {OUTPUTS}, which is not a file it uploads."
                )
            stream = tar.extractfile(member)
            assert stream is not None
            yield Output(file, member.size, stream)  # type: ignore[arg-type]


def one_output(archive: BinaryIO, name: str) -> tuple[BinaryIO, int]:
    """The archive of a single output file, as Docker gives it for its own path: the file, which
    must still be a regular file. The caller reads it before the archive is closed."""
    tar = tarfile.open(fileobj=archive, mode="r|")
    member = tar.next()
    if member is None or member.name.rstrip("/") != name or not member.isreg():
        raise OutputRefused(f"The job's output {name!r} is not a regular file.")
    stream = tar.extractfile(member)
    assert stream is not None
    return stream, member.size  # type: ignore[return-value]
