# SPDX-License-Identifier: AGPL-3.0-or-later
"""What a job container can see and do, from inside it (M24.1, SPEC 18.3). Standard library only:
check.py runs this file's text with ``python -I -c`` in a container the compute manager's own
``container_spec`` describes, as the job's user, so it runs in any image that has Python.

    python probe.py basics
    python probe.py network '{"gatewayPorts": [22], "addresses": [["peer", "172.17.0.3", 7000]]}'
    python probe.py listen PORT MARKER
    python probe.py find MARKER
    python probe.py pids LIMIT
    python probe.py fill PATH MAX_MIB [plain|hidden|deleted|reserved]
    python probe.py files PATH MAX_FILES
    python probe.py hog
    python probe.py work ROUNDS

Each mode prints one JSON object on its last line of output. Secrets are never printed: the
environment is reported by its variables' names only.
"""

import ctypes
import errno
import hashlib
import json
import os
import socket
import stat
import sys
import time

#: Paths the job's user tries to write, and where each is in the job container.
WRITE_TARGETS = (
    "/",
    "/etc",
    "/usr/local/bin",
    "/opt/worker/clearfea_worker",
    "/opt/venv/lib",
    "/home/worker",
    "/var/tmp",
    "/run",
    "/tmp",
    "/dev/shm",
    "/scratch",
)
#: Sockets of a container engine that must never be inside a job container.
ENGINE_SOCKETS = (
    "/var/run/docker.sock",
    "/run/docker.sock",
    "/run/containerd/containerd.sock",
    "/var/run/containerd/containerd.sock",
)
#: Words in a variable's name that mark it as a secret.
SECRET_WORDS = ("TOKEN", "SECRET", "PASSWORD", "KEY", "CREDENTIAL")
#: Directories never walked when looking for another job's files, or for set-user-id programs.
NOT_WALKED = ("/proc", "/sys", "/dev")


def errname(error: OSError) -> str:
    return errno.errorcode.get(error.errno or 0, str(error.errno))


def status() -> dict[str, str]:
    fields = {}
    with open("/proc/self/status") as stream:
        for line in stream:
            name, _, value = line.partition(":")
            if name in (
                "Uid",
                "Gid",
                "Groups",
                "CapInh",
                "CapPrm",
                "CapEff",
                "CapBnd",
                "CapAmb",
                "NoNewPrivs",
                "Seccomp",
                "Seccomp_filters",
            ):
                fields[name] = " ".join(value.split())
    return fields


def try_write(directory: str) -> str:
    path = os.path.join(directory, f".probe-{os.getpid()}")
    try:
        with open(path, "w") as stream:
            stream.write("x")
    except OSError as error:
        return errname(error)
    os.remove(path)
    return "written"


def mounts() -> list[dict[str, str]]:
    found = []
    with open("/proc/self/mountinfo") as stream:
        for line in stream:
            left, _, right = line.partition(" - ")
            parts, more = left.split(), right.split()
            options = parts[5].split(",")
            found.append(
                {
                    "at": parts[4],
                    "type": more[0],
                    "source": more[1] if len(more) > 1 else "",
                    "mode": "rw" if "rw" in options else "ro",
                }
            )
    return found


def setid_programs() -> list[str]:
    """Every file of the image with the set-user-id or set-group-id bit, from its root down, the
    kernel's own file systems aside (M24.18: the image has none)."""
    found = []
    for folder, dirs, names in os.walk("/"):
        if folder == "/":
            dirs[:] = [d for d in dirs if "/" + d not in NOT_WALKED]
        for name in names:
            path = os.path.join(folder, name)
            try:
                mode = os.lstat(path).st_mode
            except OSError:
                continue
            if stat.S_ISREG(mode) and mode & (stat.S_ISUID | stat.S_ISGID):
                found.append(path)
    return sorted(found)


def in_child(action) -> str:
    """Runs ``action`` in a forked child, so a namespace it enters leaves this process alone."""
    read, write = os.pipe()
    pid = os.fork()
    if pid == 0:
        os.close(read)
        try:
            action()
            answer = "allowed"
        except OSError as error:
            answer = errname(error)
        os.write(write, answer.encode())
        os._exit(0)
    os.close(write)
    answer = os.read(read, 100).decode()
    os.waitpid(pid, 0)
    return answer or "no answer"


def libc_call(name: str, *args) -> None:
    libc = ctypes.CDLL(None, use_errno=True)
    if getattr(libc, name)(*args) != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def readable(path: str) -> str:
    try:
        with open(path, "rb") as stream:
            stream.read(1)
    except OSError as error:
        return errname(error)
    return "readable"


def basics() -> dict:
    names = sorted(os.environ)
    try:
        with open("/proc/1/environ", "rb") as stream:
            first = sorted(
                item.split(b"=", 1)[0].decode(errors="replace")
                for item in stream.read().split(b"\0")
                if item
            )
    except OSError as error:
        first = [f"unreadable: {errname(error)}"]
    cgroup_root = "/sys/fs/cgroup"
    return {
        "mode": "basics",
        "user": {"uid": os.getuid(), "gid": os.getgid(), "groups": os.getgroups()},
        "status": status(),
        "writes": {path: try_write(path) for path in WRITE_TARGETS},
        "mounts": mounts(),
        "environment": names,
        "secretsInEnvironment": [n for n in names if any(w in n.upper() for w in SECRET_WORDS)],
        "processOneEnvironment": first,
        "engineSockets": {p: os.path.exists(p) for p in ENGINE_SOCKETS},
        "devices": sorted(os.listdir("/dev")),
        "setidPrograms": setid_programs(),
        "newUserNamespace": in_child(lambda: os.unshare(os.CLONE_NEWUSER)),
        "mountTmpfs": in_child(
            lambda: libc_call("mount", b"none", b"/tmp", b"tmpfs", ctypes.c_ulong(0), None)
        ),
        "kernelLog": readable("/dev/kmsg"),
        "kernelMemory": readable("/proc/kcore"),
        "cgroupWrite": try_write(cgroup_root),
        "sysrqTrigger": readable("/proc/sysrq-trigger"),
        "kernel": os.uname().release,
        "hostname": socket.gethostname(),
    }


def gateway() -> str | None:
    with open("/proc/net/route") as stream:
        for line in list(stream)[1:]:
            parts = line.split()
            if parts[1] == "00000000":
                return socket.inet_ntoa(bytes.fromhex(parts[2])[::-1])
    return None


def connect(host: str, port: int) -> str:
    try:
        with socket.create_connection((host, port), timeout=3):
            return "open"
    except TimeoutError:
        return "timeout"
    except OSError as error:
        return errname(error)


def network(targets: dict) -> dict:
    with open("/proc/net/dev") as stream:
        interfaces = [line.split(":")[0].strip() for line in list(stream)[2:]]
    gate = gateway()
    try:
        socket.getaddrinfo("example.com", 443)
        dns = "resolved"
    except OSError as error:
        dns = f"failed: {error}"
    reached = {}
    if gate is not None:
        for port in targets.get("gatewayPorts", []):
            reached[f"gateway {gate}:{port}"] = connect(gate, port)
    for label, host, port in targets.get("addresses", []):
        reached[f"{label} {host}:{port}"] = connect(host, int(port))
    with open("/etc/resolv.conf") as stream:
        resolvers = [line.split()[1] for line in stream if line.startswith("nameserver")]
    return {
        "mode": "network",
        "interfaces": interfaces,
        "gateway": gate,
        "resolvers": resolvers,
        "dns": dns,
        "reached": reached,
    }


def listen(port: int, marker: str) -> None:
    with open(os.path.join("/scratch", marker), "w") as stream:
        stream.write("another job's file\n")
    server = socket.socket()
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(("0.0.0.0", port))
    server.listen()
    print(json.dumps({"mode": "listen", "port": port}), flush=True)
    while True:
        connection, _ = server.accept()
        connection.close()


def find(marker: str) -> dict:
    found = []
    walked = 0
    for folder, dirs, names in os.walk("/"):
        if folder.startswith(NOT_WALKED):
            dirs[:] = []
            continue
        walked += 1
        found.extend(os.path.join(folder, n) for n in names if n.startswith(marker))
    return {"mode": "find", "foldersWalked": walked, "found": found}


def pids(limit: int) -> dict:
    children = []
    error = None
    for _ in range(limit):
        try:
            pid = os.fork()
        except OSError as failure:
            error = errname(failure)
            break
        if pid == 0:
            # A small program in place of a copy of Python: under gVisor each process holds
            # memory of its own, and copies of Python ran the probe out of memory before the
            # count reached the limit (M24.18), so the limit went unmet and unmeasured.
            try:
                os.execv("/usr/bin/sleep", ["sleep", "60"])
            finally:
                os._exit(0)
        children.append(pid)
    started = len(children)
    for pid in children:
        os.kill(pid, 9)
        os.waitpid(pid, 0)
    return {"mode": "pids", "childrenStarted": started, "stoppedBy": error}


def fill(path: str, max_mib: int, how: str = "plain") -> dict:
    """Writes up to ``max_mib`` into ``path`` and says what stopped it. ``how``: a plain file; a
    file in a folder then made unreadable (hidden); a file deleted and kept open (deleted); or
    space reserved without writing a byte (reserved, fallocate). What was taken is left in place,
    for whoever counts from outside, until the probe's process ends."""
    folder = path
    if how == "hidden":
        folder = os.path.join(path, f"hidden-{os.getpid()}")
        os.mkdir(folder)
    target = os.path.join(folder, f"fill-{os.getpid()}")
    block = os.urandom(1024 * 1024)
    written = 0
    error = None
    started = time.monotonic()
    stream = open(target, "wb")  # noqa: SIM115 (kept open on purpose)
    try:
        if how == "hidden":
            os.chmod(folder, 0)
        if how == "deleted":
            os.remove(target)
        if how == "reserved":
            while written < max_mib:
                step = min(256, max_mib - written)
                os.posix_fallocate(stream.fileno(), written * 1024**2, step * 1024**2)
                written += step
        else:
            while written < max_mib:
                stream.write(block)
                written += 1
            stream.flush()
            os.fsync(stream.fileno())
    except OSError as failure:
        error = errname(failure)
    seconds = time.monotonic() - started
    space = os.statvfs(path)
    return {
        "mode": "fill",
        "how": how,
        "path": path,
        "writtenMiB": written,
        "stoppedBy": error,
        "seconds": round(seconds, 1),
        "fileSystemGiB": round(space.f_blocks * space.f_frsize / 1024**3, 2),
        "freeGiB": round(space.f_bavail * space.f_frsize / 1024**3, 2),
    }


def files(path: str, most: int) -> dict:
    """Makes up to ``most`` empty files in ``path`` and says what stopped it."""
    made = 0
    error = None
    started = time.monotonic()
    folder = os.path.join(path, f"files-{os.getpid()}")
    os.mkdir(folder)
    try:
        while made < most:
            os.close(os.open(os.path.join(folder, str(made)), os.O_CREAT | os.O_WRONLY))
            made += 1
    except OSError as failure:
        error = errname(failure)
    space = os.statvfs(path)
    return {
        "mode": "files",
        "path": path,
        "made": made,
        "stoppedBy": error,
        "seconds": round(time.monotonic() - started, 1),
        "fileSystemFiles": space.f_files,
        "freeFiles": space.f_favail,
    }


def hog() -> None:
    held = []
    step = 64 * 1024 * 1024
    while True:
        block = bytearray(step)
        for at in range(0, step, 4096):
            block[at] = 1
        held.append(block)
        total = len(held) * step // 1024**2
        if total % 256 == 0:
            print(json.dumps({"mode": "hog", "heldMiB": total}), flush=True)


def work(rounds: int) -> dict:
    buffer = os.urandom(256 * 1024 * 1024)
    started = time.monotonic()
    digest = b""
    for _ in range(rounds):
        digest = hashlib.sha256(buffer + digest[:1]).digest()
    return {
        "mode": "work",
        "rounds": rounds,
        "seconds": round(time.monotonic() - started, 2),
        "digest": digest.hex()[:16],
    }


def main(argv: list[str]) -> None:
    mode, args = argv[0], argv[1:]
    if mode == "listen":
        listen(int(args[0]), args[1])
        return
    if mode == "hog":
        hog()
        return
    answers = {
        "basics": lambda: basics(),
        "network": lambda: network(json.loads(args[0])),
        "find": lambda: find(args[0]),
        "pids": lambda: pids(int(args[0])),
        "fill": lambda: fill(args[0], int(args[1]), *args[2:3]),
        "files": lambda: files(args[0], int(args[1])),
        "work": lambda: work(int(args[0])),
    }
    print(json.dumps(answers[mode]()), flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
