# SPDX-License-Identifier: AGPL-3.0-or-later
"""A job's scratch as a file system of its slot's cap (M24.16, ADR-347).

A job's scratch volume was a folder on the host's disk, which the job could fill: in bytes, in
files, in a folder it made unreadable, in a file it deleted and kept open. Nothing that counts
from outside sees all of that. So the file system counts it itself: for each job the manager has
a file of the cap's length made in a volume of its own (holes, so it takes no space until
written), an ext4 file system with the cap's number of files written into it, and the file
attached to a loop device, which Docker mounts as the job's scratch volume. The kernel refuses
the write that would pass the cap, however it is made, and removing the file gives back all of
it.

Attaching a loop device needs a right no job container and not the manager's own container has
(CAP_SYS_ADMIN). The manager, which holds the Docker socket and so is root on the host already
(docs/SECURITY.md finding 8), runs a short helper container of the worker image for it: root with
that one capability, the host's /dev, the volume of the files, no network, a read-only root. The
helper runs ``python -m clearfea_worker scratch ...``, the second half of this file, and reads
nothing a job wrote but the file system's own counts. A job never runs in it.

A host where that cannot be done (no loop devices, a Docker that refuses the helper) keeps plain
scratch volumes, as before M24.16: the manager says so at its start, and holds such a host by the
free space of its disk alone (`Manager._hold_disk`).
"""

import json
import logging
import os
import re
import struct
import subprocess
import uuid
from dataclasses import dataclass
from typing import Any

from .docker import DockerClient, DockerError

log = logging.getLogger(__name__)

#: Where the helper sees the volume of the jobs' file-system files, and the host's folder of
#: links to their loop devices: /dev is the host's own in the helper, and is made anew at every
#: start of the host, so no link outlives the loop device it names.
IMAGES = "/images"
DEVICES = "/dev/clearfea"
#: The label of the helper's containers and of the volume of the files: not the label of a job's
#: container or volume, which a starting manager takes over or clears.
SCRATCH_LABEL = "clearfea.scratch.host"
#: The job's user, who owns the root of a new scratch file system (worker/Dockerfile).
JOB_UID = JOB_GID = 10001
#: Inodes beyond the cap's files: the file system's own (its root, lost+found and the reserved
#: ones) and the two folders the manager makes.
SPARE_FILES = 16
BLOCK = 4096
#: A scratch file system is full when no more is free than ext4 keeps back from every writer
#: for its own bookkeeping (2 % of the file system, 16 MiB at most: measured, 16.5 MiB left of
#: 1 GiB after the write that was refused) and a little more, less than a program writes at a
#: time.
KEPT_BACK_BYTES = 16 * 1024**2
FULL_SLACK_BYTES = 4 * 1024**2
#: Longest wait for the helper, which takes a fraction of a second.
HELPER_SECONDS = 120.0
_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,200}$")
_EXT4_MAGIC = 0xEF53
_INCOMPAT_64BIT = 0x80


class ScratchError(Exception):
    """A scratch file system could not be made, read or removed."""


@dataclass(frozen=True)
class Usage:
    """What a scratch file system holds, by its own counts."""

    #: The file system's size and what is free of it, in bytes and in files.
    bytes: int
    free_bytes: int
    files: int
    free_files: int
    #: What its file takes of the host's disk: about the most the job ever held at once, since
    #: the file system gives nothing back to the disk while the job runs.
    held_bytes: int = 0

    @property
    def full(self) -> str | None:
        """Why the job met its cap, or None: no room left for a write, or no file left."""
        if self.free_files <= 0:
            return "files"
        if self.free_bytes < min(self.bytes // 50, KEPT_BACK_BYTES) + FULL_SLACK_BYTES:
            return "bytes"
        return None

    def as_json(self) -> dict[str, int]:
        return {
            "bytes": self.bytes,
            "freeBytes": self.free_bytes,
            "files": self.files,
            "freeFiles": self.free_files,
            "heldBytes": self.held_bytes,
        }

    @staticmethod
    def from_json(found: dict[str, Any]) -> "Usage":
        return Usage(
            bytes=int(found["bytes"]),
            free_bytes=int(found["freeBytes"]),
            files=int(found["files"]),
            free_files=int(found["freeFiles"]),
            held_bytes=int(found.get("heldBytes", 0)),
        )


def superblock(raw: bytes) -> Usage:
    """The counts of an ext4 file system from its superblock, the 1024 bytes at offset 1024 of
    its device: written by the kernel alone, at every unmount. A job reaches its file system
    through the kernel's calls, never the device, so these are the kernel's own numbers."""
    if len(raw) < 0x15C:
        raise ScratchError("The scratch file system's superblock is short.")
    inodes, blocks_lo, _, free_lo, free_inodes, _, log_block = struct.unpack_from("<7I", raw, 0)
    (magic,) = struct.unpack_from("<H", raw, 0x38)
    if magic != _EXT4_MAGIC or log_block > 6:
        raise ScratchError("The scratch file is not an ext4 file system.")
    (incompat,) = struct.unpack_from("<I", raw, 0x60)
    blocks_hi = free_hi = 0
    if incompat & _INCOMPAT_64BIT:
        (blocks_hi,) = struct.unpack_from("<I", raw, 0x150)
        (free_hi,) = struct.unpack_from("<I", raw, 0x158)
    size = 1024 << log_block
    return Usage(
        bytes=((blocks_hi << 32) | blocks_lo) * size,
        free_bytes=((free_hi << 32) | free_lo) * size,
        files=inodes,
        free_files=free_inodes,
    )


def images_volume(host: str) -> str:
    """The volume that holds the files of a host's scratch file systems, on the disk of Docker's
    other volumes."""
    return f"clearfea-scratch-{host}"


def device_link(host: str, name: str) -> str:
    """The path Docker mounts a job's scratch from: a link, in the host's /dev, to the loop
    device its file is attached to."""
    return f"{DEVICES}/{host}/{name}"


def volume_options(host: str, name: str) -> dict[str, str]:
    """The options of a job's scratch volume (Docker's local driver): the file system on the
    job's loop device, with no devices and no set-user-id programs."""
    return {"type": "ext4", "device": device_link(host, name), "o": "nosuid,nodev"}


def helper_spec(host: str, image_id: str, args: list[str]) -> dict[str, Any]:
    """The Engine API body of the helper's container: root with the one capability attaching a
    loop device needs and nothing else, the loop devices and their control device alone of the
    host's devices, no network, a read-only root, and no way to gain a privilege."""
    return {
        "Image": image_id,
        "Cmd": ["scratch", host, *args],
        "User": "0:0",
        "Labels": {SCRATCH_LABEL: host},
        "HostConfig": {
            "NetworkMode": "none",
            "ReadonlyRootfs": True,
            "CapDrop": ["ALL"],
            "CapAdd": ["SYS_ADMIN"],
            # Docker's AppArmor profile, where a host has one, refuses what the capability
            # allows; the helper runs the manager's own code and no job's.
            "SecurityOpt": ["no-new-privileges:true", "apparmor=unconfined"],
            # Block devices of major 7 are the loop devices; 10:237 is /dev/loop-control.
            "DeviceCgroupRules": ["b 7:* rwm", "c 10:237 rwm"],
            "Binds": ["/dev:/dev"],
            "Mounts": [{"Type": "volume", "Source": images_volume(host), "Target": IMAGES}],
            "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=16m"},
            "Memory": 256 * 1024**2,
            "MemorySwap": 256 * 1024**2,
            "PidsLimit": 64,
            "RestartPolicy": {"Name": "no"},
            "LogConfig": {"Type": "json-file", "Config": {"max-size": "1m", "max-file": "1"}},
        },
    }


@dataclass
class ScratchFs:
    """The manager's side: each call runs the helper once and reads its one line of answer."""

    docker: DockerClient
    host: str
    image_id: str

    def _run(self, *args: str) -> dict[str, Any]:
        name = f"clearfea-scratch-{self.host}-{uuid.uuid4().hex[:12]}"
        try:
            self.docker.create_volume(images_volume(self.host), {SCRATCH_LABEL: self.host})
            container = self.docker.create_container(
                name, helper_spec(self.host, self.image_id, list(args))
            )
            try:
                self.docker.start(container)
                code = self.docker.wait(container, HELPER_SECONDS)
                output = self.docker.logs(container, tail=20)
            finally:
                self.docker.remove(container)
        except DockerError as error:
            raise ScratchError(f"The scratch helper could not run: {error}") from None
        lines = [line for line in output.splitlines() if line.startswith("{")]
        try:
            answer = json.loads(lines[-1])
        except (IndexError, ValueError):
            answer = None
        if code != 0 or not isinstance(answer, dict) or "error" in answer:
            said = answer.get("error") if isinstance(answer, dict) else output.strip()[-500:]
            raise ScratchError(f"The scratch helper failed (exit code {code}): {said}")
        return answer

    def open(self, keep: list[str]) -> list[str]:
        """Proves that a scratch file system can be made on this host, attaches again the files
        of the jobs in ``keep`` (their loop devices are gone after the host's restart) and removes
        every other file, loop device and link of this host's, after any helper container a
        manager that was stopped in the middle of a run left. Returns the names removed."""
        try:
            for left in self.docker.containers(f"{SCRATCH_LABEL}={self.host}"):
                self.docker.remove(left["Id"])
        except DockerError as error:
            raise ScratchError(
                f"The scratch helper's containers could not be listed: {error}"
            ) from None
        return [str(n) for n in self._run("open", *keep).get("removed") or []]

    def make(self, name: str, size: int, files: int) -> dict[str, str]:
        """A new file system of ``size`` bytes and ``files`` files for the job's volume ``name``;
        returns the volume's options."""
        self._run("make", name, str(size), str(files))
        return volume_options(self.host, name)

    def usage(self, name: str) -> Usage | None:
        """What the job's file system holds, read while it is not mounted; None for a job whose
        scratch is a plain volume."""
        answer = self._run("usage", name)
        return Usage.from_json(answer) if answer.get("exists") else None

    def drop(self, name: str) -> None:
        """Detaches and removes the job's file system, once its volume is removed."""
        self._run("drop", name)

    def clear(self) -> None:
        """Removes everything of this host's: for a stack that is taken down."""
        self._run("open")
        try:
            self.docker.remove_volume(images_volume(self.host))
        except DockerError as error:
            log.warning("The volume of the scratch files was not removed: %s", error)


# The helper's side: `python -m clearfea_worker scratch HOST COMMAND ...`, as root in the helper's
# container. Standard library and the image's own mke2fs and losetup.


def _tool(*command: str) -> str:
    done = subprocess.run(command, capture_output=True, text=True, timeout=60, check=False)
    if done.returncode != 0:
        raise ScratchError(f"{command[0]} failed: {(done.stderr or done.stdout).strip()[:300]}")
    return done.stdout


def _checked(name: str) -> str:
    if not _NAME.match(name):
        raise ScratchError(f"{name!r} is not a name of a host or of a job's volume.")
    return name


def _image(name: str) -> str:
    return f"{IMAGES}/{_checked(name)}.img"


def _devices(image: str) -> list[str]:
    """The loop devices the file is attached to: the kernel matches it by its file, not its
    name."""
    return _tool("losetup", "--noheadings", "--output", "NAME", "--associated", image).split()


def _attach(host: str, name: str) -> None:
    """Attaches the job's file to a free loop device, unless it is, and names the device by the
    job's link."""
    image = _image(name)
    found = _devices(image)
    if found:
        device = found[0]
    else:
        try:
            # Past the host's page cache, so a job's file data is held in memory once.
            device = _tool("losetup", "--find", "--show", "--direct-io=on", image).strip()
        except ScratchError:
            device = _tool("losetup", "--find", "--show", image).strip()
    folder = f"{DEVICES}/{_checked(host)}"
    os.makedirs(folder, mode=0o755, exist_ok=True)
    link = f"{folder}/{name}"
    if os.path.lexists(link):
        os.remove(link)
    os.symlink(device, link)


def _drop(host: str, name: str) -> bool:
    """Removes the job's link first, then detaches its file, then removes it: a loop device is
    free for another job only once no link names it."""
    image = _image(name)
    link = f"{DEVICES}/{_checked(host)}/{name}"
    had = False
    if os.path.lexists(link):
        os.remove(link)
        had = True
    if os.path.exists(image):
        for device in _devices(image):
            _tool("losetup", "--detach", device)
        os.remove(image)
        had = True
    return had


def _make(host: str, name: str, size: int, files: int) -> None:
    _drop(host, name)
    image = _image(name)
    descriptor = os.open(image, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        os.ftruncate(descriptor, size - size % BLOCK)
    finally:
        os.close(descriptor)
    try:
        _tool(
            "mke2fs",
            "-q",
            "-F",
            "-t",
            "ext4",
            "-b",
            str(BLOCK),
            "-N",
            str(files + SPARE_FILES),
            # Nothing kept back for root, and no journal: a scratch is never recovered.
            "-m",
            "0",
            "-O",
            "^has_journal",
            "-E",
            f"lazy_itable_init=1,nodiscard,root_owner={JOB_UID}:{JOB_GID}",
            image,
        )
        _attach(host, name)
    except BaseException:
        _drop(host, name)
        raise


def _usage(name: str) -> dict[str, Any]:
    image = _image(name)
    if not os.path.exists(image):
        return {"exists": False}
    with open(image, "rb") as stream:
        stream.seek(1024)
        counts = superblock(stream.read(1024))
    held = os.stat(image).st_blocks * 512
    return {"exists": True, **Usage(**{**counts.__dict__, "held_bytes": held}).as_json()}


def _open(host: str, keep: list[str]) -> list[str]:
    removed: list[str] = []
    kept = {_checked(name) for name in keep}
    for entry in sorted(os.listdir(IMAGES)):
        name = entry.removesuffix(".img")
        if not entry.endswith(".img") or not _NAME.match(name):
            continue
        if name in kept:
            _attach(host, name)
        else:
            _drop(host, name)
            removed.append(name)
    folder = f"{DEVICES}/{_checked(host)}"
    if os.path.isdir(folder):
        for name in sorted(os.listdir(folder)):
            if name not in kept or not os.path.exists(f"{IMAGES}/{name}.img"):
                os.remove(f"{folder}/{name}")
        if not os.listdir(folder):
            os.rmdir(folder)
    # The proof: a small file system made, attached and removed again.
    probe = f"probe-{uuid.uuid4().hex[:12]}"
    _make(host, probe, 64 * 1024**2, 1000)
    _drop(host, probe)
    if os.path.isdir(folder) and not os.listdir(folder):
        os.rmdir(folder)
    return removed


def helper(argv: list[str]) -> int:
    """The helper's command line; one JSON object on its last line of output, with ``error``
    when it failed."""
    try:
        host, command, *rest = argv
        _checked(host)
        if command == "open":
            answer: dict[str, Any] = {"removed": _open(host, rest)}
        elif command == "make":
            name, size, files = rest
            _make(host, name, int(size), int(files))
            answer = {}
        elif command == "usage":
            (name,) = rest
            answer = _usage(name)
        elif command == "drop":
            (name,) = rest
            answer = {"removed": _drop(host, name)}
        else:
            raise ScratchError(f"No scratch command {command!r}.")
    except (ScratchError, OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(json.dumps({"error": str(error)[:500]}))
        return 1
    print(json.dumps(answer))
    return 0
