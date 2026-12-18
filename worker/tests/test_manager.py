# SPDX-License-Identifier: AGPL-3.0-or-later
"""The compute manager (M12.1, ADR-107) against a stand-in Docker daemon and the fake API."""

import json
import re
import struct
from dataclasses import replace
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
    ManagerSettings,
    load_manager_settings,
    parse_memory,
    parse_slot_table,
)
from clearfea_worker.manager.containers import (
    HOST_LABEL,
    JOB_LABEL,
    JOB_TYPE_LABEL,
    JOB_VARIABLE,
    LANE_LABEL,
    SLOT_LABEL,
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

from .fake_api import FakeApi

SOFTWARE = {"clearfea": "0.0.0+abc1234", "deckFormat": 5, "calculix": "2.21", "gmsh": "4.15.2"}
STARTED = "2026-10-22T10:00:00.000000000Z"
#: Table 1's two slots, as a host whose settings name no table runs them.
STANDARD_1 = DEFAULT_STANDARD.slots()[0]
LIGHT_1 = DEFAULT_LIGHT.slots()[0]


class FakeDocker:
    """The Engine API calls the manager makes, on containers held in memory."""

    def __init__(self) -> None:
        self.images = {"clearfea-worker": "sha256:" + "a" * 64}
        #: Each image's names, as Docker lists them (RepoTags).
        self.tags = {"clearfea-worker": ["clearfea-worker:latest"]}
        #: The machine, as Docker's /info gives it.
        self.cpus = 8
        self.memory = 24 * 1024**3
        self.containers_by_id: dict[str, dict[str, Any]] = {}
        self.volumes: set[str] = set()
        self.killed: list[str] = []
        self.fail_create = False
        self.software_output = json.dumps(SOFTWARE)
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
        }

    def image_id(self, name: str) -> str | None:
        return self.images.get(name)

    def image_tags(self, name: str) -> list[str]:
        return self.tags.get(name, []) if name in self.images else []

    def create_volume(self, name: str, labels: dict[str, str]) -> None:
        self.volumes.add(name)

    def remove_volume(self, name: str) -> None:
        self.volumes.discard(name)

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
            "State": {
                "Status": "created",
                "ExitCode": 0,
                "OOMKilled": False,
                "StartedAt": "0001-01-01T00:00:00Z",
                "FinishedAt": "0001-01-01T00:00:00Z",
            },
        }
        return cid

    def start(self, container: str) -> None:
        state = self.containers_by_id[container]["State"]
        state.update(Status="running", StartedAt=STARTED)

    def inspect(self, container: str) -> dict[str, Any] | None:
        return self.containers_by_id.get(container)

    def wait(self, container: str, timeout: float) -> int:
        record = self.containers_by_id[container]
        if record["Spec"]["Cmd"] == ["software"]:
            self.exit(container, 0)
        return record["State"]["ExitCode"]

    def stats(self, container: str) -> dict[str, Any] | None:
        record = self.containers_by_id.get(container)
        if record is None or record["State"]["Status"] != "running":
            return None if record is None else {"read": "0001-01-01T00:00:00Z"}
        return record.get("Stats")

    def kill(self, container: str) -> None:
        self.killed.append(container)
        self.exit(container, 137)

    def remove(self, container: str) -> None:
        self.containers_by_id.pop(container, None)
        for cid, record in list(self.containers_by_id.items()):
            if record["Name"] == container:
                del self.containers_by_id[cid]

    def logs(self, container: str, tail: int = 50) -> str:
        record = self.containers_by_id[container]
        if record["Spec"]["Cmd"] == ["software"]:
            return self.software_output + "\n"
        return "Running job\n"

    def containers(self, label: str) -> list[dict[str, Any]]:
        name, value = label.split("=", 1)
        return [
            {"Id": cid, "Labels": r["Labels"], "State": r["State"]["Status"]}
            for cid, r in self.containers_by_id.items()
            if r["Labels"].get(name) == value
        ]

    # For the tests ---------------------------------------------------------------------------

    def exit(self, container: str, code: int, oom: bool = False) -> None:
        self.containers_by_id[container]["State"].update(
            Status="exited", ExitCode=code, OOMKilled=oom, FinishedAt="2026-10-22T10:00:02.5Z"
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
    # Docker's clock: two seconds after the containers started.
    manager = Manager(
        manager_settings(api, **changes), docker, clocks=_Clocks(clock, lambda: 1792663202.0)
    )
    manager.start()
    return manager, clock


def claims(api: FakeApi) -> list[dict[str, Any]]:
    return [body for path, body in api.calls if path.endswith("/claim")]


def outcomes(api: FakeApi) -> list[tuple[str, dict[str, Any]]]:
    return [(path.split("/")[3], body) for path, body in api.calls if path.endswith("/complete")]


# The job container -----------------------------------------------------------------------------


def a_job(job_id: str = "j1", job_type: str = "solve", params: Any = None) -> ClaimedJob:
    return ClaimedJob.model_validate(
        {"id": job_id, "type": job_type, "targetId": None, "params": params, "transfers": []}
    )


def test_a_job_container_is_hardened() -> None:
    with FakeApi() as api:
        settings = manager_settings(api)
    spec = container_spec(settings, STANDARD_1, a_job(), "sha256:abc", host_cpus=8)
    host = spec["HostConfig"]
    assert spec["User"] == "10001:10001"
    assert spec["Cmd"] == ["job"]
    assert host["CapDrop"] == ["ALL"]
    assert host["SecurityOpt"] == ["no-new-privileges:true"]
    assert host["ReadonlyRootfs"] is True
    assert host["Memory"] == host["MemorySwap"] == 17 * 1024**3
    assert host["PidsLimit"] == 1024
    assert host["NanoCpus"] == 6 * 10**9
    assert host["NetworkMode"] == "bridge"
    assert host["Mounts"] == [{"Type": "volume", "Source": "clearfea-job-j1", "Target": "/scratch"}]
    # Nothing of the host's: no Docker socket, no bind mounts, no published ports, no privileges.
    assert "Binds" not in host and "PortBindings" not in host and not host.get("Privileged")
    env = dict(item.split("=", 1) for item in spec["Env"])
    assert env["CLEARFEA_WORKER_ID"] == "vps1-standard-1"
    assert env["TMPDIR"] == "/scratch"
    assert decode_job(env[JOB_VARIABLE]).id == "j1"
    assert "CLEARFEA_ACCESS_CLIENT_ID" not in env
    assert spec["Labels"] == {
        HOST_LABEL: "vps1",
        SLOT_LABEL: "standard-1",
        # Read by a manager from before M23.1b, which then follows the container on a rollback.
        LANE_LABEL: "solve",
        JOB_LABEL: "j1",
        JOB_TYPE_LABEL: "solve",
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


def test_a_slot_is_pinned_to_its_cpus_or_held_to_what_the_host_has() -> None:
    with FakeApi() as api:
        settings = manager_settings(api, network="host")
    pinned = replace(STANDARD_1, cpuset="0-5")
    host = container_spec(settings, pinned, a_job(), "i", host_cpus=8)["HostConfig"]
    assert host["CpusetCpus"] == "0-5" and "NanoCpus" not in host
    small = container_spec(settings, STANDARD_1, a_job(), "i", host_cpus=4)["HostConfig"]
    assert small["NanoCpus"] == 4 * 10**9
    assert "ExtraHosts" not in small


def test_the_access_token_goes_into_the_job_container() -> None:
    with FakeApi() as api:
        settings = manager_settings(api)
    worker = replace(settings.worker, access_client_id="id", access_client_secret="secret")
    spec = container_spec(replace(settings, worker=worker), LIGHT_1, a_job(), "i", 8)
    env = dict(item.split("=", 1) for item in spec["Env"])
    assert (env["CLEARFEA_ACCESS_CLIENT_ID"], env["CLEARFEA_ACCESS_CLIENT_SECRET"]) == (
        "id",
        "secret",
    )
    assert env["CLEARFEA_WORKER_ID"] == "vps1-light-1"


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
    assert standard.threads == light.threads == 1
    assert standard.cpuset is None and light.cpuset is None
    assert settings.network == "bridge" and settings.image == "clearfea-worker"
    assert settings.scratch_path is None and settings.scratch_min_free_bytes == 20 * 1024**3

    changed = load_manager_settings(
        {
            "CLEARFEA_WORKER_TOKEN": "t",
            "CLEARFEA_SOLVE_CPUSET": "0-5",
            "CLEARFEA_LIGHT_MEMORY": "2048m",
            "CLEARFEA_LIGHT_CPUS": "0.5",
            "CLEARFEA_JOB_NETWORK": "host",
            "CLEARFEA_SCRATCH_PATH": "/docker",
            "CLEARFEA_SCRATCH_MIN_FREE": "30g",
        }
    )
    assert (changed.scratch_path, changed.scratch_min_free_bytes) == ("/docker", 30 * 1024**3)
    # A pinned lane has the CPUs of its set, as its container always had.
    assert (changed.slots[0].cpuset, changed.slots[0].cpus) == ("0-5", 6.0)
    assert changed.slots[1].memory_bytes == 2 * 1024**3 and changed.slots[1].cpus == 0.5
    assert changed.network == "host"


@pytest.mark.parametrize(
    "env",
    [
        {"CLEARFEA_HOST_NAME": "my host"},
        {"CLEARFEA_SOLVE_CPUSET": "zero"},
        {"CLEARFEA_LIGHT_MEMORY": "lots"},
        {"CLEARFEA_SOLVE_CPUS": "-1"},
        {"CLEARFEA_LIGHT_CPUSET": "7-6"},
        {"CLEARFEA_SCRATCH_MIN_FREE": "plenty"},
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
        docker.exit(docker.jobs()["s1"]["Id"], 0)
        manager.tick()  # clears s1 up
        manager.tick()  # claims s2
    assert set(docker.jobs()) == {"s2"}
    assert docker.volumes == {"clearfea-job-s2"}
    # The container reported s1 itself; the manager adds nothing.
    assert outcomes(api) == []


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
        assert [s.job_id for s in second.slots] == ["s1", None]
        assert [job_id for job_id, _ in outcomes(api)] == ["m1"]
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


def test_the_software_command_prints_what_a_claim_reports(
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert main(["software"]) == 0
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


@pytest.mark.parametrize(
    ("table", "words"),
    [
        ("quick cpus=1 memory=8g; light cpus=1 memory=4g", "has no standard slot"),
        ("standard cpus=6 memory=17g", "has no light slot"),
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
        ("standard cpus=2 memory=18g threads=2; light cpus=1 memory=4g", "one thread"),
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
    env = {j: dict(e.split("=", 1) for e in r["Spec"]["Env"]) for j, r in jobs.items()}
    assert env["s1"]["CLEARFEA_WORKER_ID"] == "vps1-standard-1"
    assert {env["m1"]["CLEARFEA_WORKER_ID"], env["m2"]["CLEARFEA_WORKER_ID"]} == {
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
            "threads": 1,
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
            "threads": 1,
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
    asked = [(b["workerId"], b.get("slotClass")) for b in claims(api)]
    assert asked == [
        ("vps1-standard-1", "standard"),
        ("vps1-standard-1", None),
        ("vps1-light-1", None),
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
    asked = [(b["workerId"], b.get("slotClass")) for b in claims(api)]
    assert asked == [
        ("vps1-standard-1", "standard"),
        ("vps1-standard-1", None),
        ("vps1-light-1", "light"),
        ("vps1-light-1", None),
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
