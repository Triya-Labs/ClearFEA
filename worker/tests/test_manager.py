# SPDX-License-Identifier: AGPL-3.0-or-later
"""The compute manager (M12.1, ADR-107) against a stand-in Docker daemon and the fake API."""

import io
import json
import re
import struct
import tarfile
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.__main__ import main
from clearfea_worker.api import ClaimedJob
from clearfea_worker.config import ConfigError, Settings
from clearfea_worker.manager.config import (
    DEFAULT_LIGHT,
    DEFAULT_STANDARD,
    LIGHT_TYPES,
    SLOT_TABLE,
    STANDARD_THREADS,
    ManagerSettings,
    classes_not_taken,
    load_manager_settings,
    parse_memory,
    parse_slot_table,
)
from clearfea_worker.manager.containers import (
    CLAIM_LABEL,
    HOST_LABEL,
    IO_LABEL,
    JOB_LABEL,
    JOB_TYPE_LABEL,
    JOB_VARIABLE,
    LANE_LABEL,
    SCRATCH,
    SLOT_LABEL,
    WORKER_LABEL,
    JobTooLarge,
    container_spec,
    decode_job,
    docker_time,
    encode_job,
)
from clearfea_worker.manager.docker import DockerError, demux_logs
from clearfea_worker.manager.manager import (
    DISK_RETRY_SECONDS,
    IMAGE_RETRY_SECONDS,
    Manager,
    _Clocks,
)
from clearfea_worker.manager.messages import JOB_IO, RELAYED, JobOutcome, outcome_lines
from clearfea_worker.manager.scratch import SCRATCH_LABEL
from clearfea_worker.solver import SLOT_THREADS

from .fake_api import FakeApi

SOFTWARE = {"clearfea": "0.0.0+abc1234", "deckFormat": 5, "calculix": "2.21", "gmsh": "4.15.2"}
STARTED = "2026-10-22T10:00:00.000000000Z"
#: Docker's clock at STARTED, in nanoseconds, as its log store times each frame.
STARTED_NS = 1792663200 * 10**9
#: How Docker's log store cuts a long line.
FRAME = 16384
#: Table 1's two slots, as a host whose settings name no table runs them.
STANDARD_1 = DEFAULT_STANDARD.slots()[0]
LIGHT_1 = DEFAULT_LIGHT.slots()[0]


class FakeDocker:
    """The Engine API calls the manager makes, on containers held in memory."""

    def __init__(self) -> None:
        self.wall: Callable[[], float] | None = None
        self.images = {"clearfea-worker": "sha256:" + "a" * 64}
        #: Each image's names, as Docker lists them (RepoTags).
        self.tags = {"clearfea-worker": ["clearfea-worker:latest"]}
        #: The machine, as Docker's /info gives it.
        self.cpus = 8
        self.memory = 24 * 1024**3
        #: Docker's security options and runtimes, as /info lists them (M24.18).
        self.security_options = ["name=seccomp,profile=builtin"]
        self.runtimes = ["io.containerd.runc.v2", "runc"]
        self.containers_by_id: dict[str, dict[str, Any]] = {}
        self.volumes: set[str] = set()
        #: Each job volume's labels and, for one that is a file system of its own, its options.
        self.volume_labels: dict[str, dict[str, str]] = {}
        self.volume_options: dict[str, dict[str, str]] = {}
        #: Whether this host can make a scratch file system (M24.16): False as a host without
        #: loop devices, whose helper fails. With True, the file systems the helper holds, by
        #: volume name: their counts as its ``usage`` answers them, which a test may change.
        self.scratch = False
        self.file_systems: dict[str, dict[str, int]] = {}
        #: Every run of the helper, as its words after the host's name.
        self.helper_runs: list[list[str]] = []
        self.helper_volumes: set[str] = set()
        #: Each job volume made or removed, in order, as ("create" or "remove", name).
        self.volume_events: list[tuple[str, str]] = []
        self.killed: list[str] = []
        #: Every signal sent, in order, as (container, signal).
        self.signals: list[tuple[str, str]] = []
        #: What a job does on SIGTERM; None: it goes on as if nothing came.
        self.on_sigterm: Callable[[str], None] | None = None
        #: Each read of a container's files, as (path, the container's status then).
        self.archive_reads: list[tuple[str, str]] = []
        self.fail_create = False
        self._ns = STARTED_NS
        self.software_output = json.dumps(SOFTWARE)
        #: False for a worker image from before M24.15, whose software command has no --relayed.
        self.image_relays = True
        self._next = 0

    def info(self) -> dict[str, Any]:
        running = sum(
            1 for r in self.containers_by_id.values() if r["State"]["Status"] == "running"
        )
        return {
            "NCPU": self.cpus,
            "MemTotal": self.memory,
            "ServerVersion": "29.0.0",
            "ContainersRunning": running,
            "DockerRootDir": "/nonexistent/docker",
            "SecurityOptions": self.security_options,
            "Runtimes": {name: {"path": name} for name in self.runtimes},
        }

    def image_id(self, name: str) -> str | None:
        return self.images.get(name)

    def image_tags(self, name: str) -> list[str]:
        return self.tags.get(name, []) if name in self.images else []

    def create_volume(
        self, name: str, labels: dict[str, str], options: dict[str, str] | None = None
    ) -> None:
        if SCRATCH_LABEL in labels:
            self.helper_volumes.add(name)
            return
        if options is not None:
            # Docker's local driver mounts the device the options name, which must be there.
            assert name in self.file_systems, f"no file system was made for {name}"
            self.volume_options[name] = options
        self.volumes.add(name)
        self.volume_labels[name] = labels
        self.volume_events.append(("create", name))

    def remove_volume(self, name: str) -> None:
        if name in self.volumes:
            self.volume_events.append(("remove", name))
        self.volumes.discard(name)
        self.volume_labels.pop(name, None)
        self.volume_options.pop(name, None)

    def volume_names(self, label: str) -> list[str]:
        name, value = label.split("=", 1)
        return sorted(v for v in self.volumes if self.volume_labels[v].get(name) == value)

    def _helper(self, words: list[str]) -> dict[str, Any]:
        """The scratch helper's answer (clearfea_worker.manager.scratch.helper), on file systems
        held in memory."""
        command, *rest = words[1:]
        self.helper_runs.append([command, *rest])
        if command == "open":
            removed = sorted(set(self.file_systems) - set(rest))
            for name in removed:
                del self.file_systems[name]
            return {"removed": removed}
        if command == "make":
            name, size, files = rest
            self.file_systems[name] = {
                "bytes": int(size),
                "freeBytes": int(size) - 64 * 1024**2,
                "files": int(files) + 16,
                "freeFiles": int(files),
                "heldBytes": 64 * 1024**2,
            }
            return {}
        if command == "usage":
            found = self.file_systems.get(rest[0])
            return {"exists": False} if found is None else {"exists": True, **found}
        assert command == "drop"
        # Its volume is removed first: Docker has it mounted while a container holds it.
        assert rest[0] not in self.volumes, f"{rest[0]} was dropped before its volume"
        return {"removed": self.file_systems.pop(rest[0], None) is not None}

    def create_container(self, name: str, spec: dict[str, Any]) -> str:
        if self.fail_create and spec["Cmd"] == ["job"]:
            raise DockerError("Docker answered 500 on POST /containers/create: no space", 500)
        self._next += 1
        cid = f"{self._next:064x}"
        self.containers_by_id[cid] = {
            "Id": cid,
            "Name": name,
            "Spec": spec,
            "Config": {"Env": spec.get("Env", []), "Labels": spec.get("Labels", {})},
            "Labels": spec.get("Labels", {}),
            "HostConfig": spec.get("HostConfig", {}),
            "Created": "2026-10-22T09:59:59.000000000Z",
            "State": {
                "Status": "created",
                "ExitCode": 0,
                "OOMKilled": False,
                "StartedAt": "0001-01-01T00:00:00Z",
                "FinishedAt": "0001-01-01T00:00:00Z",
            },
            # The job's standard output as the log store keeps it: (time in ns, frame).
            "Frames": [],
            # What the manager wrote into the container: by path, (uid, gid, mode, bytes).
            "Files": {},
            # The container's status at each write.
            "Writes": [],
            # What the job left in its outputs folder: by name, its bytes or (kind, link target).
            # None while there is no outputs folder.
            "Outputs": None,
        }
        return cid

    def start(self, container: str) -> None:
        state = self.containers_by_id[container]["State"]
        state.update(Status="running", StartedAt=STARTED)

    def inspect(self, container: str) -> dict[str, Any] | None:
        return self.containers_by_id.get(container)

    def wait(self, container: str, timeout: float) -> int:
        record = self.containers_by_id[container]
        if record["Spec"]["Cmd"][0] == "software":
            self.exit(container, 0 if self.image_relays else 2)
        if record["Spec"]["Cmd"][0] == "scratch":
            record["Answer"] = (
                json.dumps(self._helper(record["Spec"]["Cmd"][1:]))
                if self.scratch
                else "losetup: cannot find an unused loop device"
            )
            self.exit(container, 0 if self.scratch else 1)
        return record["State"]["ExitCode"]

    def stats(self, container: str) -> dict[str, Any] | None:
        record = self.containers_by_id.get(container)
        if record is None or record["State"]["Status"] != "running":
            return None if record is None else {"read": "0001-01-01T00:00:00Z"}
        return record.get("Stats")

    def kill(self, container: str, signal: str = "SIGKILL") -> None:
        self.signals.append((container, signal))
        record = self.containers_by_id[container]
        if signal == "SIGTERM":
            if self.on_sigterm is not None and record["State"]["Status"] == "running":
                self.on_sigterm(container)
            return
        self.killed.append(container)
        if record["State"]["Status"] in ("running", "created"):
            self.exit(container, 137)

    def put_archive(self, container: str, path: str, tar: Any, length: int) -> None:
        record = self.containers_by_id[container]
        data = b""
        while len(data) < length:
            chunk = tar.read(length - len(data))
            if not chunk:
                break
            data += chunk
        assert (len(data), path) == (length, SCRATCH)
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            for member in archive:
                body = archive.extractfile(member)
                content = None if body is None else body.read()
                record["Files"][member.name] = (member.uid, member.gid, member.mode, content)
                if member.name == "outputs" and record["Outputs"] is None:
                    record["Outputs"] = {}
        record["Writes"].append(record["State"]["Status"])

    @contextmanager
    def get_archive(self, container: str, path: str) -> Iterator[io.BytesIO]:
        record = self.containers_by_id[container]
        self.archive_reads.append((path, record["State"]["Status"]))
        found = record["Outputs"]
        folder = f"{SCRATCH}/outputs"
        name = path.rsplit("/", 1)[-1]
        if found is None or (path != folder and name not in found):
            raise DockerError(f"Docker answered 404 on GET /containers/{container}/archive", 404)
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as tar:

            def add(at: str, entry: Any) -> None:
                info = tarfile.TarInfo(at)
                if isinstance(entry, bytes):
                    info.size = len(entry)
                    tar.addfile(info, io.BytesIO(entry))
                    return
                kind, target = entry
                info.type = {
                    "symlink": tarfile.SYMTYPE,
                    "hardlink": tarfile.LNKTYPE,
                    "fifo": tarfile.FIFOTYPE,
                    "folder": tarfile.DIRTYPE,
                }[kind]
                info.linkname = target
                tar.addfile(info)

            if path == folder:
                add("outputs", ("folder", ""))
                for each, entry in found.items():
                    add(f"outputs/{each}", entry)
            else:
                add(name, found[name])
        buffer.seek(0)
        yield buffer

    def log_frames(self, container: str, since_ns: int = 0) -> Iterator[tuple[int, bytes]]:
        # Docker includes the frames at the time asked for.
        for at, payload in list(self.containers_by_id[container]["Frames"]):
            if at >= since_ns:
                yield at, payload

    def remove(self, container: str) -> None:
        self.containers_by_id.pop(container, None)
        for cid, record in list(self.containers_by_id.items()):
            if record["Name"] == container:
                del self.containers_by_id[cid]

    def logs(self, container: str, tail: int = 50) -> str:
        record = self.containers_by_id[container]
        if record["Spec"]["Cmd"][0] == "software":
            if not self.image_relays:
                return "clearfea_worker: error: unrecognized arguments: --relayed\n"
            return self.software_output + "\n"
        if record["Spec"]["Cmd"][0] == "scratch":
            return record["Answer"] + "\n"
        return "Running job\n"

    def containers(self, label: str) -> list[dict[str, Any]]:
        name, value = label.split("=", 1)
        return [
            {"Id": cid, "Labels": r["Labels"], "State": r["State"]["Status"]}
            for cid, r in self.containers_by_id.items()
            if r["Labels"].get(name) == value
        ]

    # For the tests ---------------------------------------------------------------------------

    def say(self, container: str, *lines: bytes) -> None:
        """Lines the job writes to its standard output, each as Docker's log store keeps it: at a
        time of its own, one over 16 KiB cut into frames of that same time."""
        record = self.containers_by_id[container]
        for line in lines:
            self._ns += 1_000_000
            for at in range(0, max(len(line), 1), FRAME):
                record["Frames"].append((self._ns, line[at : at + FRAME]))

    def finish(
        self,
        container: str,
        outcome: JobOutcome | None,
        outputs: dict[str, Any] | None = None,
        code: int = 0,
    ) -> None:
        """The job writes its outcome, leaves its outputs and its container ends."""
        if outcome is not None:
            self.say(container, *outcome_lines(outcome))
        record = self.containers_by_id[container]
        if outputs is not None:
            record["Outputs"] = {**(record["Outputs"] or {}), **outputs}
        self.exit(container, code)

    def exit(self, container: str, code: int, oom: bool = False) -> None:
        self.containers_by_id[container]["State"].update(
            Status="exited",
            ExitCode=code,
            OOMKilled=oom,
            # Docker's clock is the host's, as the manager's is: a test that sets ``wall`` has
            # the container end at the manager's own time.
            FinishedAt="2026-10-22T10:00:02.5Z"
            if self.wall is None
            else datetime.fromtimestamp(self.wall(), UTC).isoformat().replace("+00:00", "Z"),
        )

    def jobs(self) -> dict[str, dict[str, Any]]:
        """Job containers by job id."""
        return {
            r["Labels"][JOB_LABEL]: r
            for r in self.containers_by_id.values()
            if JOB_LABEL in r["Labels"]
        }


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def manager_settings(api: FakeApi, **changes: Any) -> ManagerSettings:
    worker = Settings(api_url=api.url, worker_token="t", worker_id="unused", poll_seconds=2.0)
    settings = ManagerSettings(
        worker=worker, host="vps1", image="clearfea-worker", table=(DEFAULT_STANDARD, DEFAULT_LIGHT)
    )
    return replace(settings, **changes)


def started(api: FakeApi, docker: FakeDocker, **changes: Any) -> tuple[Manager, Clock]:
    clock = Clock()
    # Docker's clock: two seconds after the containers started, and on as the manager's goes.
    manager = Manager(
        manager_settings(api, **changes),
        docker,
        clocks=_Clocks(clock, lambda: 1792663202.0 + clock.now - 1000.0),
        # A try's transfers in place, so each tick does all it starts.
        background=lambda work: work(),
    )
    manager.start()
    return manager, clock


def claims(api: FakeApi) -> list[dict[str, Any]]:
    return [body for path, body in api.calls if path.endswith("/claim")]


def outcomes(api: FakeApi) -> list[tuple[str, dict[str, Any]]]:
    return [(path.split("/")[3], body) for path, body in api.calls if path.endswith("/complete")]


# The job container -----------------------------------------------------------------------------


def a_job(
    job_id: str = "j1",
    job_type: str = "solve",
    params: Any = None,
    transfers: list[dict[str, str]] | None = None,
) -> ClaimedJob:
    return ClaimedJob.model_validate(
        {
            "id": job_id,
            "type": job_type,
            "targetId": None,
            "params": params,
            "transfers": transfers or [],
        }
    )


#: A claim's links, as the API signs them.
LINKS = [
    {"name": "mesh.bin", "direction": "download", "url": "https://files.example/in?sig=abc"},
    {"name": "solver.log", "direction": "upload", "url": "https://files.example/out?sig=def"},
]


def test_a_job_container_is_hardened() -> None:
    with FakeApi() as api:
        settings = manager_settings(api)
    worker = replace(settings.worker, access_client_id="id", access_client_secret="secret")
    settings = replace(settings, worker=worker)
    job = a_job(transfers=LINKS)
    spec = container_spec(settings, STANDARD_1, job, "sha256:abc", host_cpus=8)
    host = spec["HostConfig"]
    assert spec["User"] == "10001:10001"
    assert spec["Cmd"] == ["job"]
    assert host["CapDrop"] == ["ALL"]
    assert host["SecurityOpt"] == ["no-new-privileges:true"]
    assert host["ReadonlyRootfs"] is True
    assert host["Memory"] == host["MemorySwap"] == 17 * 1024**3
    assert host["PidsLimit"] == 1024
    assert host["NanoCpus"] == 6 * 10**9
    # No network but the loopback interface (M24.15, ADR-337), and no name of the host's.
    assert host["NetworkMode"] == "none"
    assert "ExtraHosts" not in host and "Dns" not in host
    assert host["Mounts"] == [{"Type": "volume", "Source": "clearfea-job-j1", "Target": "/scratch"}]
    # Nothing of the host's: no Docker socket, no bind mounts, no published ports, no privileges.
    assert "Binds" not in host and "PortBindings" not in host and not host.get("Privileged")
    # The log store the manager reads the job's messages from.
    assert host["LogConfig"]["Type"] == "json-file"
    env = dict(item.split("=", 1) for item in spec["Env"])
    # The job, the way its files and messages go, where its files go and its slot's solver
    # threads (M23.5b): nothing else.
    assert set(env) == {JOB_VARIABLE, JOB_IO, "TMPDIR", "HOME", SLOT_THREADS}
    assert (env[JOB_IO], env["TMPDIR"], env["HOME"]) == (RELAYED, "/scratch", "/scratch")
    assert env[SLOT_THREADS] == "2"
    # No credential, nothing of the API's address and no link: not the worker token, the Access
    # pair, the API's URL or a transfer's signed link.
    for value in env.values():
        for secret in ("t", "id", "secret"):
            assert value != secret
        assert api.url not in value and "files.example" not in value and "sig=" not in value
    given = decode_job(env[JOB_VARIABLE])
    assert given.id == "j1"
    assert [(t.name, t.direction, t.url) for t in given.transfers] == [
        ("mesh.bin", "download", "file:///scratch/inputs/mesh.bin"),
        ("solver.log", "upload", "file:///scratch/outputs/solver.log"),
    ]
    labels = dict(spec["Labels"])
    # The claim with its links, which only the manager reads: a container has no Docker socket.
    assert decode_job(labels.pop(CLAIM_LABEL)) == job
    assert labels == {
        HOST_LABEL: "vps1",
        SLOT_LABEL: "standard-1",
        # Read by a manager from before M23.1b, which then follows the container on a rollback.
        LANE_LABEL: "solve",
        JOB_LABEL: "j1",
        JOB_TYPE_LABEL: "solve",
        IO_LABEL: RELAYED,
        WORKER_LABEL: "vps1-standard-1",
    }


def test_only_the_first_standard_and_light_slots_carry_the_lane_an_older_manager_follows() -> None:
    table = parse_slot_table("standard cpus=2 memory=8g; light count=2 cpus=1 memory=4g")
    with FakeApi() as api:
        settings = manager_settings(api)
        light_1 = container_spec(settings, table[1].slots()[0], a_job("m", "mesh"), "i", 8)
        light_2 = container_spec(settings, table[1].slots()[1], a_job("n", "mesh"), "i", 8)
    assert (light_1["Labels"][SLOT_LABEL], light_1["Labels"][LANE_LABEL]) == ("light-1", "light")
    assert light_2["Labels"][SLOT_LABEL] == "light-2"
    assert LANE_LABEL not in light_2["Labels"]


def test_each_slot_gives_its_job_its_own_solver_threads() -> None:
    """M23.5b (ADR-378): a Standard slot's two threads, one in a Quick or Light slot, and one in a
    Standard slot whose table says threads=1 or whose CPUs are fewer than two."""
    table = parse_slot_table(
        "standard count=2 cpus=2 memory=8g; quick cpus=1 memory=4g; light cpus=2 memory=4g"
    )
    with FakeApi() as api:
        settings = manager_settings(api)
        given = {
            slot.name: dict(
                item.split("=", 1)
                for item in container_spec(settings, slot, a_job(), "i", 8)["Env"]
            )[SLOT_THREADS]
            for row in table
            for slot in row.slots()
        }
    assert given == {"standard-1": "2", "standard-2": "2", "quick-1": "1", "light-1": "1"}
    [one] = parse_slot_table("standard cpus=4 memory=8g threads=1; light cpus=1 memory=1g")[:1]
    [small] = parse_slot_table("standard cpus=1.5 memory=8g; light cpus=1 memory=1g")[:1]
    assert (one.threads, small.threads) == (1, 1)
    lanes = load_manager_settings(
        {"CLEARFEA_WORKER_TOKEN": "t", "CLEARFEA_HOST_NAME": "h", "CLEARFEA_SOLVE_CPUS": "1"}
    )
    assert [slot.threads for slot in lanes.slots] == [1, 1]
    pinned = load_manager_settings(
        {"CLEARFEA_WORKER_TOKEN": "t", "CLEARFEA_HOST_NAME": "h", "CLEARFEA_SOLVE_CPUSET": "0-3"}
    )
    assert [slot.threads for slot in pinned.slots] == [2, 1]


def test_a_slot_is_pinned_to_its_cpus_or_held_to_what_the_host_has() -> None:
    with FakeApi() as api:
        settings = manager_settings(api)
    pinned = replace(STANDARD_1, cpuset="0-5")
    host = container_spec(settings, pinned, a_job(), "i", host_cpus=8)["HostConfig"]
    assert host["CpusetCpus"] == "0-5" and "NanoCpus" not in host
    small = container_spec(settings, STANDARD_1, a_job(), "i", host_cpus=4)["HostConfig"]
    assert small["NanoCpus"] == 4 * 10**9
    assert "ExtraHosts" not in small


def test_the_worker_id_that_holds_the_job_is_a_label_the_job_cannot_read() -> None:
    with FakeApi() as api:
        settings = manager_settings(api)
    spec = container_spec(settings, LIGHT_1, a_job(), "i", 8)
    assert spec["Labels"][WORKER_LABEL] == "vps1-light-1"
    assert not any(item.startswith("CLEARFEA_WORKER_ID=") for item in spec["Env"])


def test_a_job_too_large_for_the_environment_is_refused() -> None:
    assert decode_job(encode_job(a_job(params={"a": [1, 2, 3]}))).params == {"a": [1, 2, 3]}
    noise = {f"k{i}": f"{i * 7919:x}" * 40 for i in range(20000)}
    with pytest.raises(JobTooLarge):
        encode_job(a_job(params=noise))


def test_docker_times_and_logs_are_read() -> None:
    assert docker_time("0001-01-01T00:00:00Z") is None
    assert docker_time(STARTED) == 1792663200.0
    assert docker_time("2026-10-22T10:00:00.5+00:00") == 1792663200.5
    framed = b"".join(
        struct.pack(">BxxxI", stream, len(text)) + text for stream, text in ((1, b"a\n"), (2, b"b"))
    )
    assert demux_logs(framed) == "a\nb"
    assert demux_logs(b"plain text") == "plain text"


# Settings --------------------------------------------------------------------------------------


def test_todays_settings_are_read_as_table_1_with_adr_107s_values() -> None:
    settings = load_manager_settings({"CLEARFEA_WORKER_TOKEN": "t", "CLEARFEA_HOST_NAME": "vps1"})
    assert not settings.table_given
    standard, light = settings.slots
    assert (standard.name, standard.job_types, standard.cpus, standard.memory_bytes) == (
        "standard-1",
        ("solve",),
        6.0,
        17 * 1024**3,
    )
    assert (light.name, light.cpus, light.memory_bytes) == ("light-1", 1.0, 4 * 1024**3)
    assert set(light.job_types) == {"noop", "import", "prepare", "mesh", "report"}
    # PaStiX's two threads in the Standard slot, one in the Light (M23.5b, ADR-378).
    assert (standard.threads, light.threads) == (2, 1)
    assert standard.cpuset is None and light.cpuset is None
    assert settings.image == "clearfea-worker" and settings.stop_grace_seconds == 60.0
    assert settings.scratch_path is None and settings.scratch_min_free_bytes == 20 * 1024**3

    changed = load_manager_settings(
        {
            "CLEARFEA_WORKER_TOKEN": "t",
            "CLEARFEA_SOLVE_CPUSET": "0-5",
            "CLEARFEA_LIGHT_MEMORY": "2048m",
            "CLEARFEA_LIGHT_CPUS": "0.5",
            # Read before M24.15; a settings file that still names it starts all the same.
            "CLEARFEA_JOB_NETWORK": "host",
            "CLEARFEA_STOP_GRACE_SECONDS": "30",
            "CLEARFEA_SCRATCH_PATH": "/docker",
            "CLEARFEA_SCRATCH_MIN_FREE": "30g",
        }
    )
    assert (changed.scratch_path, changed.scratch_min_free_bytes) == ("/docker", 30 * 1024**3)
    # A pinned lane has the CPUs of its set, as its container always had.
    assert (changed.slots[0].cpuset, changed.slots[0].cpus) == ("0-5", 6.0)
    assert changed.slots[1].memory_bytes == 2 * 1024**3 and changed.slots[1].cpus == 0.5
    assert changed.stop_grace_seconds == 30.0


@pytest.mark.parametrize(
    "env",
    [
        {"CLEARFEA_HOST_NAME": "my host"},
        {"CLEARFEA_SOLVE_CPUSET": "zero"},
        {"CLEARFEA_LIGHT_MEMORY": "lots"},
        {"CLEARFEA_SOLVE_CPUS": "-1"},
        {"CLEARFEA_LIGHT_CPUSET": "7-6"},
        {"CLEARFEA_SCRATCH_MIN_FREE": "plenty"},
        {"CLEARFEA_STOP_GRACE_SECONDS": "0"},
    ],
)
def test_bad_manager_settings_are_refused(env: dict[str, str]) -> None:
    with pytest.raises(ConfigError):
        load_manager_settings({"CLEARFEA_WORKER_TOKEN": "t", **env})


def test_memory_amounts() -> None:
    assert parse_memory("x", "17g") == 17 * 1024**3
    assert parse_memory("x", "4GiB") == 4 * 1024**3
    assert parse_memory("x", "1048576") == 1024**2


# The manager -----------------------------------------------------------------------------------


def test_each_slot_claims_its_class_and_job_types_under_its_own_worker_id() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("m1", "mesh")
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager.tick()
    claims = [body for path, body in api.calls if path.endswith("/claim")]
    assert [(c["workerId"], c["slotClass"], c["jobTypes"]) for c in claims] == [
        ("vps1-standard-1", "standard", ["solve"]),
        ("vps1-light-1", "light", ["noop", "import", "prepare", "mesh", "report"]),
    ]
    # The claim names the software of the image that runs the job, read from the image itself.
    assert all(c["software"] == SOFTWARE for c in claims)
    jobs = docker.jobs()
    assert set(jobs) == {"m1", "s1"}
    assert all(r["State"]["Status"] == "running" for r in jobs.values())
    assert docker.volumes == {"clearfea-job-m1", "clearfea-job-s1"}
    # Only the job containers are left: the software check's container is gone.
    assert len(docker.containers_by_id) == 2


def test_a_busy_slot_claims_nothing_and_a_free_one_claims_again() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager.tick()
        api.enqueue("s2", "solve")
        api.calls.clear()
        manager.tick()
        assert not any(
            body["workerId"] == "vps1-standard-1" for path, body in api.calls if "claim" in path
        )
        docker.finish(docker.jobs()["s1"]["Id"], JobOutcome(status="succeeded", result={}))
        manager.tick()  # reports s1 and clears it up
        manager.tick()  # claims s2
    assert set(docker.jobs()) == {"s2"}
    assert docker.volumes == {"clearfea-job-s2"}
    assert [(job_id, body["status"]) for job_id, body in outcomes(api)] == [("s1", "succeeded")]


@pytest.mark.parametrize(("oom", "cause"), [(False, "container_exited"), (True, "out_of_memory")])
def test_a_container_that_ends_without_reporting_fails_its_job(oom: bool, cause: str) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager.tick()
        docker.exit(docker.jobs()["s1"]["Id"], 137, oom=oom)
        manager.tick()
    [(job_id, body)] = outcomes(api)
    assert job_id == "s1"
    assert body["workerId"] == "vps1-standard-1"
    assert (body["status"], body["failureCategory"], body["failureCause"]) == (
        "failed",
        "platform_fault",
        cause,
    )
    # Killed at its memory limit, which was its peak (M12.2, ADR-108).
    peak = {"peakMemoryBytes": DEFAULT_STANDARD.memory_bytes} if oom else {}
    assert body["metering"] == {"billableMs": 2500, **peak}
    assert docker.jobs() == {} and docker.volumes == set()


def test_a_container_past_its_time_limit_is_killed_and_its_job_failed() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker, job_max_seconds=1.0)
        manager.tick()  # claims; Docker's clock is 2 s after the start
        manager.tick()  # kills
        assert len(docker.killed) == 1
        manager.tick()  # reports
    [(_, body)] = outcomes(api)
    assert body["failureCause"] == "job_timeout"


def test_a_restarted_manager_follows_running_containers_and_clears_up_ended_ones() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        api.enqueue("m1", "mesh")
        first, _ = started(api, docker)
        first.tick()
        docker.exit(docker.jobs()["m1"]["Id"], 137)
        api.enqueue("s2", "solve")
        api.calls.clear()

        second, _ = started(api, docker)
        # Both are followed from their claims; the one that ended is finished at the first tick.
        assert [s.relay.job.id for s in second.slots if s.relay] == ["s1", "m1"]
        second.tick()
        assert [(job_id, b["failureCause"]) for job_id, b in outcomes(api)] == [
            ("m1", "container_exited")
        ]
        second.tick()
        # The Standard slot still runs s1 and claims nothing; the Light slot asks again.
        assert [b["workerId"] for p, b in api.calls if p.endswith("/claim")] == ["vps1-light-1"]
    assert set(docker.jobs()) == {"s1"}


def test_a_missing_image_claims_nothing() -> None:
    docker = FakeDocker()
    docker.images.clear()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker)
        manager.tick()
        assert all(s.next_claim == clock.now + IMAGE_RETRY_SECONDS for s in manager.slots)
    assert claims(api) == []


def test_an_image_that_cannot_report_its_software_claims_nothing() -> None:
    docker = FakeDocker()
    docker.software_output = "Traceback: something broke"
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager.tick()
    assert claims(api) == []
    assert docker.containers_by_id == {}


def test_a_container_that_cannot_be_created_fails_its_job_uncharged() -> None:
    docker = FakeDocker()
    docker.fail_create = True
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker)
        manager.tick()
        assert manager.slots[0].next_claim == clock.now + IMAGE_RETRY_SECONDS
    [(_, body)] = outcomes(api)
    assert body["failureCause"] == "container_start_failed"
    assert body["metering"] == {"billableMs": 0}
    assert docker.volumes == set()


def test_the_host_checks_in_at_start_and_when_the_api_says(  # M12.4, ADR-120
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        manager, clock = started(api, docker)
        manager.tick()
        manager.tick()
        clock.now += 30
        manager.tick()
    check_ins = [body for path, body in api.calls if path.endswith("/hosts/check-in")]
    assert len(check_ins) == 2
    assert check_ins[0]["host"] == "vps1" and check_ins[0]["managerVersion"]
    # The same start time in each, so the API can tell a restart from a check-in (M13.1).
    assert check_ins[0]["startedAt"].endswith("Z")
    assert check_ins[1]["startedAt"] == check_ins[0]["startedAt"]


def test_an_idle_slot_asks_less_often_up_to_its_limit() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        manager, clock = started(api, docker)
        pauses = []
        for _ in range(6):
            clock.now = manager.slots[0].next_claim
            before = clock.now
            manager.tick()
            pauses.append(manager.slots[0].next_claim - before)
    assert pauses == [2.0, 4.0, 8.0, 15.0, 15.0, 15.0]


def test_the_job_command_runs_the_one_job_it_is_given(monkeypatch: pytest.MonkeyPatch) -> None:
    with FakeApi() as api:
        api.enqueue("n1", "noop")
        api.queue.clear()  # claimed by the manager
        api.jobs["n1"]["status"] = "claimed"
        monkeypatch.setenv("CLEARFEA_API_URL", api.url)
        monkeypatch.setenv("CLEARFEA_WORKER_TOKEN", "t")
        monkeypatch.setenv("CLEARFEA_WORKER_ID", "vps1-light-1")
        monkeypatch.setenv("CLEARFEA_HEARTBEAT_SECONDS", "0.05")
        monkeypatch.setenv(JOB_VARIABLE, encode_job(a_job("n1", "noop")))
        assert main(["job"]) == 0
    assert api.jobs["n1"]["status"] == "succeeded"
    assert {body["workerId"] for _, body in api.calls} == {"vps1-light-1"}
    assert not any(path.endswith("/claim") for path, _ in api.calls)


def test_the_job_command_needs_a_job(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CLEARFEA_WORKER_TOKEN", "t")
    monkeypatch.delenv(JOB_VARIABLE, raising=False)
    assert main(["job"]) == 2


@pytest.mark.parametrize("relayed", [[], ["--relayed"]])
def test_the_software_command_prints_what_a_claim_reports(
    capsys: pytest.CaptureFixture[str], relayed: list[str]
) -> None:
    # --relayed: an image whose jobs the manager relays; one from before M24.15 refuses it.
    assert main(["software", *relayed]) == 0
    printed = json.loads(capsys.readouterr().out)
    assert set(printed) >= {"clearfea", "deckFormat", "calculix", "gmsh"}


def test_a_scratch_disk_under_its_free_space_claims_nothing() -> None:  # M12.2, ADR-108
    docker = FakeDocker()
    free = {"bytes": 19 * 1024**3}
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker, scratch_path="/docker")
        manager.free_bytes = lambda path: free["bytes"]
        manager.tick()
        assert claims(api) == []
        assert all(s.next_claim == clock.now + DISK_RETRY_SECONDS for s in manager.slots)
        free["bytes"] = 21 * 1024**3
        clock.now += DISK_RETRY_SECONDS
        manager.tick()
    assert [b["workerId"] for b in claims(api)] == ["vps1-standard-1", "vps1-light-1"]
    assert set(docker.jobs()) == {"s1"}


def test_a_scratch_disk_that_cannot_be_read_claims_nothing() -> None:
    def unreadable(path: str) -> int:
        raise FileNotFoundError(path)

    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker, scratch_path="/missing")
        manager.free_bytes = unreadable
        manager.tick()
    assert claims(api) == []


# The slot table (SPEC 10.4; M23.1b, ADR-328) -----------------------------------------------------

#: SPEC 10.4's table 2 for a host of 6 dedicated cores and 64 GB, pinned, as an operator writes it.
TABLE_2 = (
    "standard cpuset=0-1 memory=18g; quick count=2 cpuset=2 cpuset=3 memory=8g; "
    "light count=2 cpuset=4 cpuset=5 memory=4g"
)


def table_env(table: str, **more: str) -> dict[str, str]:
    return {"CLEARFEA_WORKER_TOKEN": "t", "CLEARFEA_HOST_NAME": "vps1", SLOT_TABLE: table, **more}


def test_table_2_of_spec_10_4_is_read_slot_by_slot() -> None:
    # The lanes' settings are not read while a table is given, even ones that would be refused.
    settings = load_manager_settings(table_env(TABLE_2, CLEARFEA_SOLVE_MEMORY="lots"))
    assert settings.table_given
    assert [(s.name, s.cpuset, s.cpus, s.memory_bytes, s.job_types) for s in settings.slots] == [
        ("standard-1", "0-1", 2.0, 18 * 1024**3, ("solve",)),
        ("quick-1", "2", 1.0, 8 * 1024**3, ("solve",)),
        ("quick-2", "3", 1.0, 8 * 1024**3, ("solve",)),
        ("light-1", "4", 1.0, 4 * 1024**3, LIGHT_TYPES),
        ("light-2", "5", 1.0, 4 * 1024**3, LIGHT_TYPES),
    ]
    # Spaces, case and a trailing semicolon are forgiven; the order of the entries is not kept.
    loose = parse_slot_table(" LIGHT  memory=4G cpus=0.5 ;standard memory=17g cpus=6;")
    assert [(r.slot_class, r.count, r.cpus, r.memory_bytes, r.cpusets) for r in loose] == [
        ("standard", 1, 6.0, 17 * 1024**3, None),
        ("light", 1, 0.5, 4 * 1024**3, None),
    ]
    assert parse_slot_table("standard cpuset=0-3,6 memory=1g; light cpus=1 memory=1g")[0].cpus == 5


# A host without every class (SPEC 10.4; M23.1c, ADR-372) ------------------------------------------

NO_STANDARD = "No Standard slot: this host takes no solve outside the quick lane"
NO_STANDARD_NOR_QUICK = "No Standard slot: this host takes no solve. Solves wait"
NO_LIGHT = "No Light slot: this host takes no import, preparation, mesh or report"
QUICK_UNTIL_LANES = "until then they take none"


@pytest.mark.parametrize(
    ("table", "classes", "lines"),
    [
        (
            "quick count=2 cpus=1 memory=8g; light count=2 cpus=1 memory=4g",
            ["quick", "light"],
            [NO_STANDARD],
        ),
        ("light count=2 cpus=1 memory=4g", ["light"], [NO_STANDARD_NOR_QUICK]),
        ("standard cpus=2 memory=18g; light cpus=1 memory=4g", ["standard", "light"], []),
        ("standard cpus=6 memory=17g", ["standard"], [NO_LIGHT]),
        ("quick count=2 cpus=1 memory=8g", ["quick"], [NO_STANDARD, NO_LIGHT]),
        (TABLE_2, ["standard", "quick", "light"], []),
    ],
)
def test_a_table_without_a_class_is_taken_and_says_what_this_host_takes_none_of(
    table: str, classes: list[str], lines: list[str]
) -> None:
    settings = load_manager_settings(table_env(table))
    assert [row.slot_class for row in settings.table] == classes
    said = classes_not_taken(settings.table)
    assert len(said) == len(lines)
    for line, words in zip(said, lines, strict=True):
        assert line.startswith(words)
    # A table of Quick slots alone takes no job until the server offers them the quick lane.
    quick_alone_for_solves = "quick" in classes and "standard" not in classes
    assert any(QUICK_UNTIL_LANES in line for line in said) == quick_alone_for_solves


def test_a_host_of_quick_and_light_slots_says_so_at_its_start_and_takes_light_jobs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = FakeDocker()
    docker.cpus, docker.memory = 4, 24 * 1024**3
    table = parse_slot_table("quick count=2 cpus=1 memory=8g; light count=2 cpus=1 memory=4g")
    with FakeApi() as api, caplog.at_level("INFO"):
        api.enqueue("i1", "import")
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker, table=table, table_given=True)
        manager.tick()
        asked = [(c["workerId"], c["slotClass"]) for c in claims(api)]
        [check_in] = [body for path, body in api.calls if path.endswith("/hosts/check-in")]
    said = [r.getMessage() for r in caplog.records]
    assert sum(m.startswith(NO_STANDARD) for m in said) == 1
    assert not any(m.startswith(NO_LIGHT) for m in said)
    # The check-in names the table as it is: no Standard entry.
    assert [entry["slotClass"] for entry in check_in["slots"]] == ["quick", "light"]
    assert asked == [
        ("vps1-quick-1", "quick"),
        ("vps1-quick-2", "quick"),
        ("vps1-light-1", "light"),
        ("vps1-light-2", "light"),
    ]
    # The import runs in a Light slot; the solve waits for a host with a Standard slot.
    jobs = docker.jobs()
    assert set(jobs) == {"i1"}
    assert jobs["i1"]["Labels"][SLOT_LABEL] == "light-1"
    assert [j["id"] for j in api.queue] == ["s1"]


def test_a_host_with_both_classes_says_nothing_of_them(caplog: pytest.LogCaptureFixture) -> None:
    with FakeApi() as api, caplog.at_level("INFO"):
        started(api, FakeDocker())
    assert not any(r.getMessage().startswith("No ") for r in caplog.records)


@pytest.mark.parametrize(
    ("table", "words"),
    [
        # A table that names no slot at all (M23.1c): a host of no class takes no job.
        (";", "names no slot"),
        (" ; ; ", "leave CLEARFEA_SLOT_TABLE out for table 1"),
        ("standard cpus=6 memory=17g; light cpus=1 memory=4g; light cpus=1 memory=4g", "twice"),
        ("standrd cpus=6 memory=17g; light cpus=1 memory=4g", "'standrd' is not a slot class"),
        ("standard cores=6 memory=17g; light cpus=1 memory=4g", "'cores=6' is not one of"),
        ("standard cpus=6; light cpus=1 memory=4g", "give each slot's memory"),
        ("standard memory=17g; light cpus=1 memory=4g", "give each slot's CPUs"),
        ("standard cpus=6 cpus=5 memory=17g; light cpus=1 memory=4g", "cpus= is given twice"),
        ("standard count=2 cpuset=0 memory=1g; light cpus=1 memory=1g", "1 cpuset= for 2 slots"),
        ("standard count=2 cpuset=0 cpuset=1-2 memory=1g; light cpus=1 memory=1g", "same size"),
        ("standard cpus=2 cpuset=0-5 memory=1g; light cpus=1 memory=1g", "make them agree"),
        ("standard cpuset=5-0 memory=1g; light cpus=1 memory=1g", "run backwards"),
        ("standard cpuset=all memory=1g; light cpus=1 memory=1g", "must list CPUs"),
        ("standard count=0 cpus=1 memory=1g; light cpus=1 memory=1g", "from 1 to 64"),
        ("standard count=65 cpus=1 memory=1g; light cpus=1 memory=1g", "from 1 to 64"),
        ("standard cpus=0.001 memory=1g; light cpus=1 memory=1g", "cpus must be from 0.01"),
        ("standard cpus=1 memory=lots; light cpus=1 memory=1g", "amount of memory"),
        # Threads (M23.5b, ADR-378): a Standard slot runs on 1 or 2, within its CPUs; a Quick or
        # Light slot on one.
        ("standard cpus=4 memory=18g threads=3; light cpus=1 memory=4g", "at most 2 threads"),
        ("standard cpus=1 memory=18g threads=2; light cpus=1 memory=4g", "each slot has 1 CPUs"),
        ("standard cpus=2 memory=18g; light cpus=2 memory=4g threads=2", "light slot's solver"),
        ("standard cpus=2 memory=18g; quick cpus=2 memory=8g threads=2", "quick slot's solver"),
        # A slot's memory typed without its unit is bytes: 17 would fail every container, and 0.4
        # would be no limit at all.
        ("standard cpus=2 memory=17; light cpus=1 memory=4g", "memory=17 is 17 bytes"),
        ("standard cpus=2 memory=0.4; light cpus=1 memory=4g", "with its unit"),
        ("standard cpus=2 memory=5m; light cpus=1 memory=4g", "under the 64 MiB a slot needs"),
        # A digit to Python's isdigit that int() refuses.
        ("standard count=² cpus=1 memory=1g; light cpus=1 memory=1g", "whole number from 1"),
    ],
)
def test_a_table_that_cannot_be_read_is_refused_in_words_that_say_what_to_fix(
    table: str, words: str
) -> None:
    with pytest.raises(ConfigError, match=re.escape(words)):
        load_manager_settings(table_env(table))


@pytest.mark.parametrize(
    ("table", "cpus", "memory_gib", "words"),
    [
        (TABLE_2, 4, 64, "6 CPUs in all (standard 1 × 2, quick 2 × 1, light 2 × 1), and this"),
        ("standard cpuset=0-5 memory=17g; light cpuset=9 memory=4g", 8, 24, "CPU 9, and this"),
        ("standard cpus=6 memory=17g; light cpus=1 memory=4g", 6, 64, "7 CPUs in all"),
        ("standard cpus=6 memory=17g; light count=2 cpus=1 memory=4g", 8, 24, "25.0 GiB"),
        ("standard cpuset=0-5 memory=17g; light cpuset=5 memory=4g", 8, 24, "CPU 5 is pinned"),
    ],
)
def test_a_table_the_machine_cannot_hold_stops_the_manager_at_start(
    table: str, cpus: int, memory_gib: int, words: str
) -> None:
    docker = FakeDocker()
    docker.cpus, docker.memory = cpus, memory_gib * 1024**3
    settings = load_manager_settings(table_env(table))
    with FakeApi() as api:
        manager = Manager(
            replace(settings, worker=replace(settings.worker, api_url=api.url)), docker
        )
        with pytest.raises(ConfigError, match=re.escape(words)) as refused:
            manager.start()
        manager_tick_calls = list(api.calls)
    assert str(refused.value).startswith(f"{SLOT_TABLE}: ")
    assert str(refused.value).endswith("Then restart the manager.")
    # Nothing was claimed or checked in.
    assert manager_tick_calls == []


def test_table_1_from_todays_settings_is_never_refused_for_the_machine() -> None:
    # A development machine smaller than table 1's 7 CPUs and 21 GiB runs it as before.
    docker = FakeDocker()
    docker.cpus, docker.memory = 4, 15 * 1024**3
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager.tick()
    assert set(docker.jobs()) == {"s1"}
    assert docker.jobs()["s1"]["Spec"]["HostConfig"]["NanoCpus"] == 4 * 10**9


def test_one_claim_per_free_slot_each_naming_its_class() -> None:
    docker = FakeDocker()
    docker.cpus, docker.memory = 6, 64 * 1024**3
    table = parse_slot_table(TABLE_2)
    with FakeApi() as api:
        for job_id, job_type in (("s1", "solve"), ("s2", "solve"), ("m1", "mesh"), ("m2", "mesh")):
            api.enqueue(job_id, job_type)
        manager, _ = started(api, docker, table=table, table_given=True)
        manager.tick()
        first = [(c["workerId"], c["slotClass"]) for c in claims(api)]
        api.calls.clear()
        manager.tick()
        busy = [c["workerId"] for c in claims(api)]
    assert first == [
        ("vps1-standard-1", "standard"),
        ("vps1-quick-1", "quick"),
        ("vps1-quick-2", "quick"),
        ("vps1-light-1", "light"),
        ("vps1-light-2", "light"),
    ]
    # The API gives a Quick slot nothing until the lanes (M23.2a), so s2 waits for standard-1.
    jobs = docker.jobs()
    assert set(jobs) == {"s1", "m1", "m2"}
    held = {j: r["Labels"][WORKER_LABEL] for j, r in jobs.items()}
    assert held["s1"] == "vps1-standard-1"
    assert {held["m1"], held["m2"]} == {
        "vps1-light-1",
        "vps1-light-2",
    }
    assert jobs["s1"]["Spec"]["HostConfig"]["CpusetCpus"] == "0-1"
    assert jobs["s1"]["Spec"]["HostConfig"]["Memory"] == 18 * 1024**3
    assert {jobs["m1"]["Labels"][SLOT_LABEL], jobs["m2"]["Labels"][SLOT_LABEL]} == {
        "light-1",
        "light-2",
    }
    # A busy slot asks nothing: only the two idle Quick slots ask again, at their pace.
    assert set(busy) <= {"vps1-quick-1", "vps1-quick-2"}


def test_the_check_in_sends_the_slot_table_and_the_image_tag() -> None:
    docker = FakeDocker()
    docker.images["clearfea-worker:current"] = "sha256:" + "b" * 64
    docker.tags["clearfea-worker:current"] = [
        "clearfea-worker:current",
        "clearfea-worker:src-0123456789abcdef0123",
    ]
    settings = load_manager_settings(
        table_env(TABLE_2, CLEARFEA_JOB_IMAGE="clearfea-worker:current")
    )
    docker.cpus, docker.memory = 6, 64 * 1024**3
    with FakeApi() as api:
        manager, _ = started(api, docker, table=settings.table, image=settings.image)
        manager.tick()
    [check_in] = [body for path, body in api.calls if path.endswith("/hosts/check-in")]
    assert check_in["imageTag"] == "src-0123456789abcdef0123"
    assert check_in["slots"] == [
        {
            "slotClass": "standard",
            "count": 1,
            "cpus": 2.0,
            "cpuSets": ["0-1"],
            "memoryBytes": 18 * 1024**3,
            "threads": 2,
        },
        {
            "slotClass": "quick",
            "count": 2,
            "cpus": 1.0,
            "cpuSets": ["2", "3"],
            "memoryBytes": 8 * 1024**3,
            "threads": 1,
        },
        {
            "slotClass": "light",
            "count": 2,
            "cpus": 1.0,
            "cpuSets": ["4", "5"],
            "memoryBytes": 4 * 1024**3,
            "threads": 1,
        },
    ]


def test_table_1_checks_in_as_today_s_two_lanes_and_a_local_image_by_its_name() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        manager, _ = started(api, docker)
        manager.tick()
    [check_in] = [body for path, body in api.calls if path.endswith("/hosts/check-in")]
    assert check_in["imageTag"] == "clearfea-worker"
    assert check_in["slots"] == [
        {
            "slotClass": "standard",
            "count": 1,
            "cpus": 6.0,
            "memoryBytes": 17 * 1024**3,
            "threads": 2,
        },
        {"slotClass": "light", "count": 1, "cpus": 1.0, "memoryBytes": 4 * 1024**3, "threads": 1},
    ]


def test_an_older_api_is_checked_in_to_and_claimed_from_without_slots_until_it_takes_them() -> None:
    docker = FakeDocker()
    docker.cpus, docker.memory = 6, 64 * 1024**3
    table = parse_slot_table(TABLE_2)
    with FakeApi() as api:
        api.older = True
        api.enqueue("s1", "solve")
        api.enqueue("m1", "mesh")
        manager, clock = started(api, docker, table=table, table_given=True)
        manager.tick()
        older = list(api.calls)
        # The API is deployed again with the slot classes: the next check-in takes the table.
        api.older = False
        api.enqueue("m2", "mesh")
        api.calls.clear()
        clock.now += 30
        for slot in manager.slots:
            slot.next_claim = clock.now
        manager.tick()
        newer = list(api.calls)
    check_ins = [body for path, body in older if path.endswith("/hosts/check-in")]
    # Refused with its table, then taken without: the site never sees the host silent.
    assert ["slots" in body for body in check_ins] == [True, False]
    assert "imageTag" not in check_ins[1]
    # Claims without a class, as a manager before M23.1b made; the Quick slots ask nothing, since
    # such an API would give them any solve.
    asked = [(b["workerId"], b.get("slotClass")) for p, b in older if p.endswith("/claim")]
    assert asked == [("vps1-standard-1", None), ("vps1-light-1", None), ("vps1-light-2", None)]
    assert set(docker.jobs()) == {"s1", "m1", "m2"}
    [check_in] = [body for path, body in newer if path.endswith("/hosts/check-in")]
    assert len(check_in["slots"]) == 3
    assert [(b["workerId"], b["slotClass"]) for p, b in newer if p.endswith("/claim")] == [
        ("vps1-quick-1", "quick"),
        ("vps1-quick-2", "quick"),
        ("vps1-light-2", "light"),
    ]


def test_a_claim_refused_for_its_class_is_asked_again_without_it() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager._next_check_in = float("inf")  # no check-in has told the manager the API's age
        api.older = True
        manager.tick()
    asked = [(b["workerId"], b.get("slotClass"), b.get("limits")) for b in claims(api)]
    # Each claim asks for its job's time limit first (M24.17), which such an API refuses too.
    assert asked == [
        ("vps1-standard-1", "standard", True),
        ("vps1-standard-1", "standard", None),
        ("vps1-standard-1", None, None),
        ("vps1-light-1", None, True),
        ("vps1-light-1", None, None),
    ]
    assert set(docker.jobs()) == {"s1"}


def test_a_claim_refused_with_and_without_its_class_leaves_the_slots_as_they_were() -> None:
    # A claim refused for another reason (a machine size the API does not know) is not an older
    # API: the manager keeps claiming by class and says nothing of one.
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker)
        manager._next_check_in = float("inf")
        api.claims_refused = True
        manager.tick()
    assert manager._api_takes_slots
    assert manager._api_gives_limits
    asked = [(b["workerId"], b.get("slotClass"), b.get("limits")) for b in claims(api)]
    assert asked == [
        ("vps1-standard-1", "standard", True),
        ("vps1-standard-1", "standard", None),
        ("vps1-standard-1", None, None),
        ("vps1-light-1", "light", True),
        ("vps1-light-1", "light", None),
        ("vps1-light-1", None, None),
    ]
    assert docker.jobs() == {}


def test_a_container_left_by_a_manager_before_slots_is_followed_and_reported_as_its_own() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        api.enqueue("m1", "mesh")
        api.queue.clear()
        # Two containers as a manager before M23.1b labelled them, under its lanes' worker ids.
        for job_id, job_type, lane in (("s1", "solve", "solve"), ("m1", "mesh", "light")):
            spec = container_spec(
                manager_settings(api), STANDARD_1, a_job(job_id, job_type), "i", 8
            )
            spec["Labels"] = {
                HOST_LABEL: "vps1",
                LANE_LABEL: lane,
                JOB_LABEL: job_id,
                JOB_TYPE_LABEL: job_type,
            }
            spec["Env"] = [e for e in spec["Env"] if not e.startswith("CLEARFEA_WORKER_ID=")] + [
                f"CLEARFEA_WORKER_ID=vps1-{lane}"
            ]
            docker.start(docker.create_container(f"clearfea-job-{job_id}", spec))
        docker.exit(docker.jobs()["m1"]["Id"], 137)
        manager, _ = started(api, docker)
        assert [s.job_id for s in manager.slots] == ["s1", None]
        docker.exit(docker.jobs()["s1"]["Id"], 137)
        manager.tick()
    # Each failure and its statistics go under the worker id that holds the job.
    assert [(job_id, body["workerId"]) for job_id, body in outcomes(api)] == [
        ("m1", "vps1-light"),
        ("s1", "vps1-solve"),
    ]
    assert [(j, b["workerId"], b["lane"]) for j, b in api.container_stats] == [
        ("m1", "vps1-light", "light-1"),
        ("s1", "vps1-solve", "standard-1"),
    ]


def test_the_web_apps_thread_count_is_the_standard_slots() -> None:
    """The Solver panel's Threads line (M23.5b, ADR-378) says the count a Standard slot runs
    PaStiX on; the two are written twice, and held equal here."""
    source = (Path(__file__).parents[2] / "apps/web/src/setup/RunPanel.tsx").read_text("utf-8")
    [written] = re.findall(r"export const STANDARD_SLOT_THREADS = (\d+);", source)
    assert int(written) == STANDARD_THREADS == DEFAULT_STANDARD.threads
