# SPDX-License-Identifier: AGPL-3.0-or-later
"""A job's scratch held to its slot's cap (M24.16, ADR-347): the settings and the slot table's
words, the file system's counts, the helper's container, and the compute manager against a
stand-in Docker daemon: the file system made and removed with each job, a try that met its cap,
outputs longer than the cap, a volume left behind, and the last line on the disk's free space."""

import json
import logging
import shutil
import struct
import subprocess
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.config import ConfigError
from clearfea_worker.manager import scratch
from clearfea_worker.manager.config import (
    DEFAULT_LIGHT,
    DEFAULT_SCRATCH_BYTES,
    DEFAULT_SCRATCH_FILES,
    DEFAULT_STANDARD,
    fitted_caps,
    load_manager_settings,
    parse_slot_table,
)
from clearfea_worker.manager.containers import HOST_LABEL, resource_name
from clearfea_worker.manager.manager import Disk, Manager, _Clocks
from clearfea_worker.manager.messages import JobOutcome
from clearfea_worker.manager.relay import scratch_words
from clearfea_worker.manager.scratch import (
    SCRATCH_LABEL,
    ScratchError,
    Usage,
    device_link,
    helper,
    helper_spec,
    superblock,
    volume_options,
)
from clearfea_worker.sandbox.check import rows

from .fake_api import FakeApi
from .test_manager import Clock, FakeDocker, manager_settings, outcomes, started
from .test_manager_relay import MESH_RESULT, a_mesh_job, running

GIB = 1024**3
ENV = {"CLEARFEA_API_URL": "http://api.invalid", "CLEARFEA_WORKER_TOKEN": "t"}
#: A disk with room, and one under half of the 20 GiB a claim needs.
ROOMY = Disk(
    free_bytes=60 * GIB, total_bytes=100 * GIB, free_files=6_000_000, total_files=6_500_000
)
FAILED = JobOutcome(
    status="failed", category="platform_fault", cause="internal_error", message="No space left"
)


def can(docker: FakeDocker) -> FakeDocker:
    """A host that can make a scratch file system."""
    docker.scratch = True
    return docker


def full(docker: FakeDocker, name: str, what: str = "bytes") -> None:
    """The job's file system as a job that met its cap leaves it."""
    found = docker.file_systems[name]
    if what == "bytes":
        found["freeBytes"] = 16 * 1024**2
    else:
        found["freeFiles"] = 0


# The settings --------------------------------------------------------------------------------


def test_each_class_has_its_default_cap_in_bytes_and_in_files() -> None:
    settings = load_manager_settings(ENV)
    caps = {slot.slot_class: (slot.scratch_bytes, slot.scratch_files) for slot in settings.slots}
    assert caps == {
        "standard": (DEFAULT_SCRATCH_BYTES["standard"], DEFAULT_SCRATCH_FILES),
        "light": (DEFAULT_SCRATCH_BYTES["light"], DEFAULT_SCRATCH_FILES),
    }
    # Together with the 20 GiB a claim needs, inside the 100 GB disk of docs/DEPLOYMENT.md 4.1
    # beside the system and the images (table 1: one Standard and one Light slot).
    assert sum(cap for cap, _ in caps.values()) + settings.scratch_min_free_bytes <= 80 * GIB


def test_the_hosts_settings_cap_every_slot_and_an_entrys_words_stand() -> None:
    env = {**ENV, "CLEARFEA_SCRATCH_MAX": "12g", "CLEARFEA_SCRATCH_FILES_MAX": "5000"}
    settings = load_manager_settings(env)
    assert {(s.scratch_bytes, s.scratch_files) for s in settings.slots} == {(12 * GIB, 5000)}
    table = "standard cpus=2 memory=8g scratch=30g; quick cpus=1 memory=4g files=2000; "
    settings = load_manager_settings(
        {**env, "CLEARFEA_SLOT_TABLE": table + "light cpus=1 memory=2g"}
    )
    caps = {slot.slot_class: (slot.scratch_bytes, slot.scratch_files) for slot in settings.slots}
    assert caps == {
        "standard": (30 * GIB, 5000),
        "quick": (12 * GIB, 2000),
        "light": (12 * GIB, 5000),
    }
    [standard, quick, light] = parse_slot_table(table + "light cpus=1 memory=2g")
    assert (standard.scratch_bytes, standard.scratch_files) == (30 * GIB, None)
    assert quick.slots()[0].scratch_bytes == DEFAULT_SCRATCH_BYTES["quick"]
    assert light.slots()[0].scratch_files == DEFAULT_SCRATCH_FILES


@pytest.mark.parametrize(
    ("env", "said"),
    [
        ({"CLEARFEA_SCRATCH_MAX": "40"}, "CLEARFEA_SCRATCH_MAX must be from 64m"),
        ({"CLEARFEA_SCRATCH_MAX": "lots"}, "CLEARFEA_SCRATCH_MAX must be an amount"),
        ({"CLEARFEA_SCRATCH_FILES_MAX": "10"}, "a whole number of files from 1000"),
        ({"CLEARFEA_SCRATCH_FILES_MAX": "1e6"}, "a whole number of files"),
        (
            {"CLEARFEA_SLOT_TABLE": "standard cpus=1 memory=2g scratch=1; light cpus=1 memory=2g"},
            "the standard entry: scratch must be from 64m",
        ),
        (
            {"CLEARFEA_SLOT_TABLE": "standard cpus=1 memory=2g; light cpus=1 memory=2g files=0"},
            "the light entry: files must be a whole number",
        ),
        (
            {"CLEARFEA_SCRATCH_MAX": "64m", "CLEARFEA_SCRATCH_FILES_MAX": "1000000"},
            "holds 1000000 files in 64 MiB",
        ),
    ],
)
def test_a_cap_that_cannot_be_held_is_refused_in_words(env: dict[str, str], said: str) -> None:
    with pytest.raises(ConfigError, match=said):
        load_manager_settings({**ENV, **env})


# The file system's counts --------------------------------------------------------------------


def a_superblock(blocks: int, free: int, inodes: int, free_inodes: int, wide: bool = True) -> bytes:
    raw = bytearray(1024)
    struct.pack_into(
        "<7I", raw, 0, inodes, blocks & 0xFFFFFFFF, 0, free & 0xFFFFFFFF, free_inodes, 0, 2
    )
    struct.pack_into("<H", raw, 0x38, 0xEF53)
    struct.pack_into("<I", raw, 0x60, 0x80 if wide else 0)
    struct.pack_into("<I", raw, 0x150, blocks >> 32)
    struct.pack_into("<I", raw, 0x158, free >> 32)
    return bytes(raw)


def test_the_counts_are_read_from_the_file_systems_own_superblock() -> None:
    # 20 TiB of 4 KiB blocks: more blocks than 32 bits hold.
    blocks = 20 * 1024**4 // 4096
    usage = superblock(a_superblock(blocks, blocks - 1000, 100_352, 100_000))
    assert usage == Usage(
        bytes=20 * 1024**4, free_bytes=(blocks - 1000) * 4096, files=100_352, free_files=100_000
    )
    # Without the 64-bit feature the high halves are not read.
    narrow = superblock(a_superblock((7 << 32) | 1000, (7 << 32) | 10, 16, 5, wide=False))
    assert (narrow.bytes, narrow.free_bytes) == (1000 * 4096, 10 * 4096)
    for raw in (b"", bytes(1024), a_superblock(10, 1, 1, 1)[:0x100]):
        with pytest.raises(ScratchError):
            superblock(raw)


@pytest.mark.skipif(shutil.which("mke2fs") is None, reason="needs mke2fs")
def test_the_counts_of_a_file_system_mke2fs_made_are_its_cap(tmp_path: Path) -> None:
    image = tmp_path / "job.img"
    with image.open("wb") as stream:
        stream.truncate(256 * 1024**2)
    subprocess.run(
        ["mke2fs", "-q", "-F", "-t", "ext4", "-b", "4096", "-N", "5016", "-m", "0"]
        + ["-O", "^has_journal", "-E", "lazy_itable_init=1,nodiscard", str(image)],
        check=True,
    )
    with image.open("rb") as stream:
        stream.seek(1024)
        usage = superblock(stream.read(1024))
    assert usage.bytes == 256 * 1024**2
    assert 5016 <= usage.files <= 5016 * 1.1 and usage.files - usage.free_files < 16
    assert 0.95 * usage.bytes < usage.free_bytes < usage.bytes and usage.full is None


def test_a_file_system_is_full_at_what_ext4_keeps_back_or_with_no_file_left() -> None:
    cap = 40 * GIB
    assert Usage(cap, 30 * 1024**2, 1000, 500).full is None
    # Measured: 16.5 MiB are left of 1 GiB after the write that was refused.
    assert Usage(cap, 17 * 1024**2, 1000, 500).full == "bytes"
    assert Usage(cap, 20 * GIB, 1000, 0).full == "files"
    # A small file system keeps back 2 % of itself.
    small = 64 * 1024**2
    assert Usage(small, 6 * 1024**2, 1000, 500).full is None
    assert Usage(small, 5 * 1024**2, 1000, 500).full == "bytes"
    usage = Usage(cap, 1, 2, 3, held_bytes=4)
    assert Usage.from_json(json.loads(json.dumps(usage.as_json()))) == usage


# The helper ----------------------------------------------------------------------------------


def test_the_helper_has_one_capability_no_network_and_is_no_job_container() -> None:
    spec = helper_spec("vps1", "sha256:abc", ["make", "clearfea-job-j1", "1000", "10"])
    host = spec["HostConfig"]
    assert spec["Cmd"] == ["scratch", "vps1", "make", "clearfea-job-j1", "1000", "10"]
    assert (host["CapDrop"], host["CapAdd"]) == (["ALL"], ["SYS_ADMIN"])
    assert "Privileged" not in host and host["NetworkMode"] == "none" and host["ReadonlyRootfs"]
    assert "no-new-privileges:true" in host["SecurityOpt"]
    # The loop devices and their control device, and no other device of the host.
    assert host["DeviceCgroupRules"] == ["b 7:* rwm", "c 10:237 rwm"]
    assert host["Binds"] == ["/dev:/dev"]
    assert host["Mounts"] == [
        {"Type": "volume", "Source": "clearfea-scratch-vps1", "Target": "/images"}
    ]
    # A starting manager takes over the containers with its host label: never the helper.
    assert spec["Labels"] == {SCRATCH_LABEL: "vps1"} and HOST_LABEL not in spec["Labels"]
    assert "Env" not in spec
    assert volume_options("vps1", "clearfea-job-j1") == {
        "type": "ext4",
        "device": "/dev/clearfea/vps1/clearfea-job-j1",
        "o": "nosuid,nodev",
    }
    assert device_link("vps1", "x") == "/dev/clearfea/vps1/x"


@pytest.mark.parametrize(
    "words",
    [
        ["vps1", "make", "../etc", "1000", "10"],
        ["vps1", "drop", "a/b"],
        ["vps1", "usage", ""],
        ["../x", "open"],
        ["vps1", "open", "keep/../this"],
        ["vps1", "format", "x"],
        ["vps1", "make", "x"],
        ["vps1"],
    ],
)
def test_the_helper_refuses_a_name_that_is_not_one(
    words: list[str], capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    # Nothing is run and no file is touched for a name that could leave the helper's folders.
    monkeypatch.setattr(scratch, "_tool", lambda *command: pytest.fail(f"ran {command}"))
    monkeypatch.setattr(scratch, "IMAGES", "/nonexistent/images")
    monkeypatch.setattr(scratch, "DEVICES", "/nonexistent/devices")
    assert helper(words) == 1
    assert "error" in json.loads(capsys.readouterr().out.splitlines()[-1])


# The manager ---------------------------------------------------------------------------------


def test_a_job_runs_in_a_file_system_of_its_slots_cap_removed_after_it(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = can(FakeDocker())
    caplog.set_level(logging.INFO)
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker)
        assert docker.helper_runs == [["open"]]
        container = running(manager, docker, "m1")
        # Made with the Light slot's caps, before the volume that names its device.
        assert docker.helper_runs[1] == [
            "make",
            "clearfea-job-m1",
            str(DEFAULT_SCRATCH_BYTES["light"]),
            str(DEFAULT_SCRATCH_FILES),
        ]
        assert docker.volume_options["clearfea-job-m1"] == volume_options("vps1", "clearfea-job-m1")
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded" and api.uploads == {("m1", "mesh.bin"): b"m"}
    # Read once the container had ended, and removed after its volume (the stand-in refuses
    # the other order).
    assert docker.helper_runs[2:] == [["usage", "clearfea-job-m1"], ["drop", "clearfea-job-m1"]]
    assert docker.volumes == set() and docker.file_systems == {} and docker.jobs() == {}
    assert "Each job's scratch is a file system of its slot's cap" in caplog.text
    assert "held at most 64 MiB of its scratch's 12.0 GiB" in caplog.text
    # The helper's own containers are removed, each after its one run.
    assert docker.containers_by_id == {}


def test_a_host_that_cannot_make_one_keeps_plain_volumes_and_says_so(
    caplog: pytest.LogCaptureFixture,
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker)
        container = running(manager, docker, "m1")
        assert docker.volumes == {"clearfea-job-m1"} and docker.volume_options == {}
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded" and docker.volumes == set()
    assert "cannot hold a job's scratch in a file system of its own" in caplog.text
    assert "cannot find an unused loop device" in caplog.text
    # Asked once, at the start: no helper runs for a job.
    assert len([r for r in caplog.records if "cannot hold a job's scratch" in r.message]) == 1


@pytest.mark.parametrize(
    ("what", "outcome", "said"),
    [
        ("bytes", FAILED, "needed more disk space than its slot holds (12.0 GiB)"),
        ("bytes", None, "needed more disk space than its slot holds (12.0 GiB)"),
        ("files", FAILED, f"made more files than its slot holds ({DEFAULT_SCRATCH_FILES})"),
    ],
)
def test_a_try_that_met_its_cap_and_did_not_succeed_fails_as_its_owners(
    what: str, outcome: JobOutcome | None, said: str
) -> None:
    docker = can(FakeDocker())
    with FakeApi() as api:
        a_mesh_job(api)
        manager, clock = started(api, docker)
        container = running(manager, docker, "m1")
        clock.now += 30
        full(docker, "clearfea-job-m1", what)
        docker.finish(container, outcome, {"mesh.bin": b"half a mesh"}, code=0 if outcome else 1)
        manager.tick()
    # The owner's, in words that say what to change; not the failure the job wrote of itself,
    # and not a container that ended, which would be tried again.
    [(_, body)] = outcomes(api)
    assert (body["status"], body["failureCategory"], body["failureCause"]) == (
        "failed",
        "user_fault",
        "scratch_full",
    )
    assert said in body["failureMessage"] and "Use a coarser mesh" in body["failureMessage"]
    assert body["metering"]["billableMs"] >= 30_000
    # Nothing it left is read or uploaded, and its file system is removed.
    assert docker.archive_reads == [] and api.uploads == {}
    assert docker.file_systems == {} and docker.volumes == set()


def test_a_try_that_succeeded_on_a_full_scratch_or_was_stopped_is_reported_as_it_was() -> None:
    docker = can(FakeDocker())
    with FakeApi() as api:
        a_mesh_job(api)
        api.enqueue("s1", "solve", uploads=("solver.log",))
        manager, clock = started(api, docker)
        mesh = running(manager, docker, "m1")
        solve = docker.jobs()["s1"]["Id"]
        full(docker, "clearfea-job-m1")
        full(docker, "clearfea-job-s1")
        docker.finish(mesh, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"})
        manager.tick()
        docker.on_sigterm = lambda c: docker.finish(
            c, JobOutcome(status="stopped"), {"solver.log": b"stopped"}
        )
        api.heartbeat_action = "cancel"
        clock.now += 5
        manager.tick()
        assert docker.signals == [(solve, "SIGTERM")]
        manager.tick()
    assert {job: body["status"] for job, body in outcomes(api)} == {
        "m1": "succeeded",
        "s1": "stopped",
    }
    # What each left was uploaded as for any other try.
    assert set(api.uploads) == {("m1", "mesh.bin"), ("s1", "solver.log")}


def test_outputs_longer_than_the_slots_cap_are_not_uploaded() -> None:
    # A file of holes takes no disk and is named as long as the job likes: the length the
    # archive names is held to the cap before a byte of it is read.
    docker = can(FakeDocker())
    table = (DEFAULT_STANDARD, replace(DEFAULT_LIGHT, scratch_bytes=1000))
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker, table=table)
        container = running(manager, docker, "m1")
        docker.finish(
            container,
            JobOutcome(status="succeeded", result=MESH_RESULT),
            {"mesh.bin": b"m" * 600, "display.bin": b"d" * 401},
        )
        manager.tick()
    [(_, body)] = outcomes(api)
    assert (body["failureCategory"], body["failureCause"]) == ("user_fault", "scratch_full")
    assert "left results larger than the disk space its slot holds" in body["failureMessage"]
    # The first fitted and went; the one that passed the cap was never sent.
    assert api.uploads == {("m1", "mesh.bin"): b"m" * 600}


def test_outputs_are_held_to_the_cap_on_a_host_with_plain_volumes_too() -> None:
    docker = FakeDocker()
    table = (DEFAULT_STANDARD, replace(DEFAULT_LIGHT, scratch_bytes=1000))
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker, table=table)
        container = running(manager, docker, "m1")
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m" * 1001}
        )
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["failureCause"] == "scratch_full" and api.uploads == {}


def test_a_volume_without_a_container_is_removed_at_start_and_after_a_claim() -> None:
    docker = can(FakeDocker())
    with FakeApi() as api:
        first, _ = started(api, docker)
        # A manager that stopped between making a job's file system and volume and making its
        # container left both; and one of another host's is not this manager's.
        docker.file_systems["clearfea-job-old"] = {}
        docker.create_volume("clearfea-job-old", {HOST_LABEL: "vps1"}, {"type": "ext4"})
        docker.create_volume("clearfea-job-theirs", {HOST_LABEL: "vps2"})
        second, _ = started(api, docker)
        assert docker.volumes == {"clearfea-job-theirs"} and docker.file_systems == {}
        # ... and the same while it runs: seen after the next claim.
        docker.file_systems["clearfea-job-late"] = {}
        docker.create_volume("clearfea-job-late", {HOST_LABEL: "vps1"}, {"type": "ext4"})
        a_mesh_job(api)
        running(second, docker, "m1")
        assert docker.volumes == {"clearfea-job-theirs", "clearfea-job-m1"}
        assert set(docker.file_systems) == {"clearfea-job-m1"}
    del first


def test_a_file_system_whose_removal_failed_is_removed_after_the_next_claim() -> None:
    # Its volume is gone, so no sweep of the volumes finds it: left, it would hold up to its
    # cap of the disk, and its loop device, until the manager's next start.
    docker = can(FakeDocker())
    with FakeApi() as api:
        a_mesh_job(api)
        manager, clock = started(api, docker)
        container = running(manager, docker, "m1")
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        helper = docker._helper

        def busy(words: list[str]) -> dict[str, Any]:
            if words[1] == "drop":
                docker._helper = helper  # type: ignore[method-assign]
                return {"error": "losetup: device busy"}
            return helper(words)

        docker._helper = busy  # type: ignore[method-assign]
        manager.tick()
        assert set(docker.file_systems) == {"clearfea-job-m1"} and docker.volumes == set()
        a_mesh_job(api, "m2")
        clock.now += 60
        running(manager, docker, "m2")
    assert set(docker.file_systems) == {"clearfea-job-m2"}


def test_a_volume_an_earlier_try_of_the_job_left_is_not_handed_to_the_next() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        manager, _ = started(api, docker)
        # Docker gives a volume of a name that exists as it is, with what is in it.
        docker.create_volume("clearfea-job-m1", {"left": "by another try"})
        docker.volume_events.clear()
        a_mesh_job(api)
        running(manager, docker, "m1")
    assert docker.volume_events == [("remove", "clearfea-job-m1"), ("create", "clearfea-job-m1")]
    assert docker.volume_labels["clearfea-job-m1"][HOST_LABEL] == "vps1"


def test_a_file_system_that_cannot_be_made_fails_the_try_for_the_api_to_try_again() -> None:
    docker = can(FakeDocker())
    with FakeApi() as api:
        manager, _ = started(api, docker)
        docker.scratch = False
        a_mesh_job(api)
        manager.tick()
    [(_, body)] = outcomes(api)
    assert (body["failureCategory"], body["failureCause"]) == (
        "platform_fault",
        "container_start_failed",
    )
    assert docker.jobs() == {} and docker.volumes == set()


def test_a_restarted_manager_keeps_the_file_systems_of_the_jobs_it_follows() -> None:
    docker = can(FakeDocker())
    with FakeApi() as api:
        a_mesh_job(api)
        first, _ = started(api, docker)
        container = running(first, docker, "m1")
        docker.file_systems["clearfea-job-gone"] = {}
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        docker.helper_runs.clear()
        second, _ = started(api, docker)
        # The helper is given the names to keep, attaches them again and removes the rest.
        assert docker.helper_runs[0] == ["open", "clearfea-job-m1"]
        assert set(docker.file_systems) == {"clearfea-job-m1"}
        second.tick()
    assert api.uploads == {("m1", "mesh.bin"): b"m"}
    assert docker.file_systems == {} and docker.volumes == set()


def test_a_host_whose_image_came_late_is_asked_at_its_first_claim() -> None:
    docker = can(FakeDocker())
    image = docker.images.pop("clearfea-worker")
    with FakeApi() as api:
        manager, clock = started(api, docker)
        manager.tick()
        assert docker.helper_runs == []
        docker.images["clearfea-worker"] = image
        a_mesh_job(api)
        clock.now += 60
        running(manager, docker, "m1")
    assert [run[0] for run in docker.helper_runs] == ["open", "make"]


def test_a_host_whose_helper_failed_once_is_asked_again_and_caps_the_next_job(
    caplog: pytest.LogCaptureFixture,
) -> None:
    # A helper that failed at the manager's start, for a Docker that was busy or a disk that
    # was full, must not leave the host without the cap for as long as the manager runs.
    docker = FakeDocker()
    with FakeApi() as api:
        manager, clock = started(api, docker)
        a_mesh_job(api)
        first = running(manager, docker, "m1")
        assert docker.volume_options == {}
        # Asked again ten minutes on, and no sooner; the same answer is not said in full twice.
        clock.now += 599
        manager.tick()
        clock.now += 2
        manager.tick()
        assert len([r for r in caplog.records if "cannot hold a job's scratch" in r.message]) == 1
        docker.scratch = True
        docker.finish(first, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"})
        manager.tick()
        a_mesh_job(api, "m2")
        clock.now += 601
        running(manager, docker, "m2")
        # The job on the plain volume kept it and ended as it was; the next has its cap.
        assert [body["status"] for _, body in outcomes(api)] == ["succeeded"]
        assert docker.volume_options == {
            "clearfea-job-m2": volume_options("vps1", "clearfea-job-m2")
        }
        assert [run[0] for run in docker.helper_runs] == ["open", "make"]


def a_manager(api: FakeApi, docker: FakeDocker, free: int, **changes: Any) -> Manager:
    """A manager that finds ``free`` bytes on its disk at its start."""
    clock = Clock()
    manager = Manager(
        manager_settings(api, scratch_path="/docker", **changes),
        docker,
        clocks=_Clocks(clock, lambda: 1792663202.0 + clock.now - 1000.0),
        background=lambda work: work(),
    )
    manager.free_bytes = lambda path: free
    manager.disk = lambda path: ROOMY
    manager.start()
    return manager


def test_a_restart_beside_a_job_gives_the_next_jobs_the_caps_of_before() -> None:
    # What the followed job's file system holds of the disk is given back at its end: counted
    # as used, it would bring every later job's cap down until the manager's next start.
    docker = can(FakeDocker())
    with FakeApi() as api:
        a_mesh_job(api)
        first = a_manager(api, docker, 35 * GIB)
        running(first, docker, "m1")
        docker.file_systems["clearfea-job-m1"]["heldBytes"] = 3 * GIB
        second = a_manager(api, docker, 32 * GIB)
        assert second._caps == first._caps
        # A file system no job holds any more is removed before the disk is read, and a plain
        # volume's bytes are not known: only what a followed job holds is added.
        assert [run[0] for run in docker.helper_runs[-2:]] == ["open", "usage"]


def test_a_followed_job_is_held_to_the_file_system_it_was_given() -> None:
    # Made by a manager whose slot held 2,000 bytes, followed by one whose slot holds 1,000:
    # outputs that fit the job's own file system are its results, not a cap it met.
    docker = can(FakeDocker())
    with FakeApi() as api:
        a_mesh_job(api)
        table = (DEFAULT_STANDARD, replace(DEFAULT_LIGHT, scratch_bytes=2000))
        first, _ = started(api, docker, table=table)
        container = running(first, docker, "m1")
        table = (DEFAULT_STANDARD, replace(DEFAULT_LIGHT, scratch_bytes=1000))
        second, _ = started(api, docker, table=table)
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m" * 1500}
        )
        second.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded" and api.uploads == {("m1", "mesh.bin"): b"m" * 1500}


# The last line: the disk's own free space ------------------------------------------------------


def short_of(what: str) -> Disk:
    if what == "bytes":
        return replace(ROOMY, free_bytes=10 * GIB - 1)
    # Half of the share that 20 GiB is of the disk's bytes, of its files.
    return replace(ROOMY, free_files=649_999)


@pytest.mark.parametrize("what", ["bytes", "files"])
def test_a_disk_under_half_of_what_a_claim_needs_stops_the_running_jobs(
    what: str, caplog: pytest.LogCaptureFixture
) -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        a_mesh_job(api)
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker, scratch_path="/docker")
        disk = {"now": ROOMY}
        manager.disk = lambda path: disk["now"]
        manager.free_bytes = lambda path: disk["now"].free_bytes
        mesh = running(manager, docker, "m1")
        solve = docker.jobs()["s1"]["Id"]
        clock.now += 10
        manager.tick()
        assert docker.killed == []
        # Just above the line nothing is stopped.
        disk["now"] = replace(ROOMY, free_bytes=10 * GIB, free_files=650_000)
        manager.tick()
        assert docker.killed == []
        disk["now"] = short_of(what)
        docker.containers_by_id[mesh]["Outputs"] = {"mesh.bin": b"half"}
        manager.tick()
        assert sorted(docker.killed) == sorted([mesh, solve])
        manager.tick()
        # Nothing is claimed while the disk is short.
        api.enqueue("s2", "solve")
        clock.now += 120
        manager.tick()
    found = {job_id: body for job_id, body in outcomes(api)}
    assert set(found) == {"m1", "s1"}
    for body in found.values():
        # The machine's, not the owner's: none of them can be named. Not a cause the API tries
        # again, no time counted, nothing uploaded.
        assert (body["failureCategory"], body["failureCause"]) == (
            "platform_fault",
            "host_disk_low",
        )
        assert body["metering"] == {"billableMs": 0}
        assert "ran short of disk space" in body["failureMessage"]
    assert api.uploads == {} and docker.archive_reads == []
    assert api.jobs["s2"]["status"] == "queued" and docker.jobs() == {}
    assert (
        len([r for r in caplog.records if "stopping the running job containers" in r.message]) == 1
    )


def test_a_job_that_had_finished_before_the_kill_for_a_short_disk_keeps_its_results() -> None:
    docker = can(FakeDocker())
    with FakeApi() as api:
        a_mesh_job(api)
        manager, _ = started(api, docker, scratch_path="/docker")
        manager.free_bytes = lambda path: 60 * GIB
        manager.disk = lambda path: ROOMY
        container = running(manager, docker, "m1")
        # It ends between two looks, and the disk is short at the second.
        docker.finish(
            container, JobOutcome(status="succeeded", result=MESH_RESULT), {"mesh.bin": b"m"}
        )
        manager.disk = lambda path: short_of("bytes")
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["status"] == "succeeded" and api.uploads == {("m1", "mesh.bin"): b"m"}


def test_the_kill_for_a_short_disk_is_asked_again_while_the_container_runs() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, _ = started(api, docker, scratch_path="/docker")
        manager.disk = lambda path: ROOMY
        manager.free_bytes = lambda path: ROOMY.free_bytes
        container = running(manager, docker, "s1")
        manager.disk = lambda path: short_of("bytes")
        # A kill Docker did not take: the container runs on.
        taken = docker.kill
        docker.kill = lambda c, signal="SIGKILL": docker.signals.append((c, signal))  # type: ignore[method-assign]
        manager.tick()
        manager.tick()
        assert docker.signals == [(container, "SIGKILL")] * 2
        docker.kill = taken  # type: ignore[method-assign]
        manager.tick()
        manager.tick()
    [(_, body)] = outcomes(api)
    assert body["failureCause"] == "host_disk_low"


def test_no_job_is_claimed_while_the_disks_files_are_under_their_share() -> None:
    docker = FakeDocker()
    with FakeApi() as api:
        api.enqueue("s1", "solve")
        manager, clock = started(api, docker, scratch_path="/docker")
        manager.free_bytes = lambda path: ROOMY.free_bytes
        # 20 GiB of 100 GiB is a fifth: under 1,300,000 of 6,500,000 files nothing is claimed.
        manager.disk = lambda path: replace(ROOMY, free_files=1_299_999)
        manager.tick()
        assert docker.jobs() == {}
        manager.disk = lambda path: replace(ROOMY, free_files=1_300_000)
        clock.now += 60
        manager.tick()
        assert set(docker.jobs()) == {"s1"}


def test_default_caps_are_sized_to_the_disk_the_manager_finds(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def start(free: int, **changes: Any) -> tuple[str, Manager, FakeDocker]:
        caplog.clear()
        caplog.set_level(logging.INFO)
        docker = can(FakeDocker())
        with FakeApi() as api:
            manager, _ = started(api, docker, scratch_path="/docker", **changes)
            manager.free_bytes = lambda path: free
            manager._caps_fit()
            a_mesh_job(api)
            manager.disk = lambda path: ROOMY
            manager.tick()
        return caplog.text, manager, docker

    # Table 1's default caps are 44 GiB; with the 20 GiB a claim needs they fit in 64 GiB free.
    said, _, docker = start(64 * GIB)
    assert "scratch caps" not in said
    assert docker.file_systems[resource_name("m1")]["bytes"] == 12 * GIB
    # A disk of 51 GB with 35 GiB free has 15 GiB beyond the 20: each default has its share of
    # it, 32/44 and 12/44, with no setting changed and no warning.
    said, manager, docker = start(35 * GIB)
    assert "so each is held to its share of it: standard-1 10.9 GiB, light-1 4.1 GiB" in said
    assert "Set CLEARFEA_SCRATCH_MAX" not in said
    made = docker.file_systems[resource_name("m1")]["bytes"]
    assert made == int(12 * GIB * 15 / 44) // 1024**2 * 1024**2
    assert sum(manager._caps.values()) <= 15 * GIB
    # Never under 1 GiB, and then warned of: the disk holds less than the slots may write.
    said, manager, _ = start(20 * GIB + 1)
    assert set(manager._caps.values()) == {GIB}
    assert "The slots' scratch caps are 2.0 GiB in all" in said
    assert "Set CLEARFEA_SCRATCH_MAX" in said


def test_caps_the_settings_name_stand_and_only_the_defaults_are_brought_down() -> None:
    table = parse_slot_table(
        "standard cpus=2 memory=8g scratch=30g; quick count=2 cpus=1 memory=4g; "
        "light cpus=1 memory=2g"
    )
    # 30 GiB named; 8 + 8 + 12 GiB of defaults in the 14 GiB that are left: half of each.
    assert fitted_caps(table, 44 * GIB) == {
        "standard-1": 30 * GIB,
        "quick-1": 4 * GIB,
        "quick-2": 4 * GIB,
        "light-1": 6 * GIB,
    }
    # Room for all, or a disk that is not read: as set.
    whole = {"standard-1": 30 * GIB, "quick-1": 8 * GIB, "quick-2": 8 * GIB, "light-1": 12 * GIB}
    assert fitted_caps(table, 58 * GIB) == whole
    assert fitted_caps(table, None) == whole


# The words and the check's rows ----------------------------------------------------------------


def test_the_failures_words_say_what_was_met_and_what_to_change() -> None:
    solve = scratch_words("bytes", 40 * GIB, 100_000, "solve")
    assert solve == (
        "The job needed more disk space than its slot holds (40.0 GiB), so it could not be "
        "finished. Use a coarser mesh, fewer output requests, or fewer load cases or modes, and "
        "run it again."
    )
    assert "made more files than its slot holds (100000)" in scratch_words(
        "files", 8 * GIB, 100_000, "import"
    )
    assert "Use a smaller or simpler model" in scratch_words("files", 8 * GIB, 100_000, "import")
    assert "than its slot holds (80 MiB)" in scratch_words("bytes", 80 * 1024**2, 2000, "mesh")
    assert "left results larger than the disk space its slot holds" in scratch_words(
        "outputs", None, None, "report"
    )


def a_report() -> dict[str, Any]:
    """A check's report in which every row holds."""

    def filled(written: int, state: str | None) -> dict[str, Any]:
        return {
            "answer": {"writtenMiB": written, "stoppedBy": "ENOSPC"},
            "scratch": {"full": state},
        }

    zero = "0000000000000000"
    return {
        "pidsLimit": 1024,
        "scratchCapMiB": 1024,
        "scratchCapFiles": 20000,
        "scratchLeft": [],
        "basics": {
            "answer": {
                "status": {
                    **dict.fromkeys(("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb"), zero),
                    "NoNewPrivs": "1",
                },
                "writes": {"/": "EROFS", "/tmp": "written", "/scratch": "written"},
                "secretsInEnvironment": [],
                "processOneEnvironment": ["CLEARFEA_JOB", "HOME"],
                "environment": ["CLEARFEA_JOB", "HOME"],
                "engineSockets": {"/var/run/docker.sock": False},
                "setidPrograms": [],
            }
        },
        "network": {
            "answer": {"interfaces": ["lo"], "reached": {"outside 1.1.1.1:443": "ENETUNREACH"}}
        },
        "otherJobsFiles": {"answer": {"found": []}},
        "pids": {"answer": {"childrenStarted": 1022, "stoppedBy": "EAGAIN"}, "exitCode": 0},
        "fillTmp": filled(256, None),
        "fillShm": filled(64, None),
        "fillScratch": filled(1000, "bytes"),
        "fillScratchHidden": filled(1000, "bytes"),
        "fillScratchDeleted": filled(1000, None),
        "fillScratchReserved": filled(768, "bytes"),
        "fillScratchFiles": {
            "answer": {"made": 20084, "stoppedBy": "ENOSPC"},
            "scratch": {"full": "files"},
        },
        "workAlone": {"answer": {"seconds": 17.0}},
        "workBesideHogs": {"answer": {"seconds": 17.5}},
        "hogs": {"count": 5, "outOfMemory": 5},
    }


def failing(report: dict[str, Any]) -> list[str]:
    return [name for name, holds, _ in rows(report) if not holds]


def test_the_checks_rows_hold_for_a_sandbox_that_holds_and_name_what_does_not() -> None:
    assert failing(a_report()) == [] and len(rows(a_report())) == 17
    # A plain volume: nothing stopped the fills, and the manager read nothing.
    plain = a_report()
    for key in ("fillScratch", "fillScratchHidden", "fillScratchDeleted", "fillScratchReserved"):
        plain[key] = {"answer": {"writtenMiB": 2048, "stoppedBy": None}, "scratch": None}
    plain["fillScratchFiles"] = {"answer": {"made": 40000, "stoppedBy": None}, "scratch": None}
    assert len(failing(plain)) == 5 and all("scratch" in name for name in failing(plain))

    def changed(path: list[str], value: Any) -> list[str]:
        report = a_report()
        at = report
        for key in path[:-1]:
            at = at[key]
        at[path[-1]] = value
        return failing(report)

    answer = ["basics", "answer"]
    assert changed([*answer, "status", "CapEff"], "00000000a80425fb") == [
        "No capability, and none to gain"
    ]
    assert changed([*answer, "writes", "/etc"], "written") == [
        "Nothing writable but /tmp, /dev/shm and the scratch"
    ]
    assert changed([*answer, "secretsInEnvironment"], ["CLEARFEA_WORKER_TOKEN"]) == [
        "No credential in the environment"
    ]
    assert changed([*answer, "processOneEnvironment"], ["CLEARFEA_WORKER_TOKEN"]) == [
        "No credential in the environment"
    ]
    # M24.18: the image has no set-user-id or set-group-id program.
    assert changed([*answer, "setidPrograms"], ["/usr/bin/su"]) == [
        "No set-user-id or set-group-id program"
    ]
    assert changed(
        [*answer], {k: v for k, v in a_report()["basics"]["answer"].items() if k != "setidPrograms"}
    ) == ["No set-user-id or set-group-id program"]
    assert changed([*answer, "engineSockets", "/var/run/docker.sock"], True) == [
        "No container engine's socket"
    ]
    assert changed(["network", "answer", "interfaces"], ["lo", "eth0"]) == [
        "No network interface but the loopback"
    ]
    assert changed(["otherJobsFiles", "answer", "found"], ["/scratch/x"]) == [
        "No other job's file found"
    ]
    assert changed(["pids", "answer"], {"childrenStarted": 4000, "stoppedBy": None}) == [
        "The process limit met"
    ]
    # Under gVisor the container ends at the limit, with no answer; ended for memory, or under
    # runc with no answer, it met no process limit.
    assert changed(["pids"], {"answer": {}, "exitCode": 2}) == ["The process limit met"]
    assert changed(["runtime"], "runsc") == []
    gvisor_ended = {"answer": {}, "exitCode": 2, "outOfMemory": False}
    report = a_report()
    report["runtime"] = "runsc"
    report["pids"] = gvisor_ended
    assert [r for r, holds, _ in rows(report) if not holds] == []
    report["pids"] = {**gvisor_ended, "exitCode": 137, "outOfMemory": True}
    assert [r for r, holds, _ in rows(report) if not holds] == ["The process limit met"]
    assert changed(["fillTmp", "answer", "stoppedBy"], None) == [
        "A fill of /tmp stopped at its size"
    ]
    assert changed(["fillScratch", "answer", "writtenMiB"], 1025) == [
        "A fill of the scratch stopped at its cap, in bytes"
    ]
    assert changed(["fillScratchHidden", "scratch", "full"], None) == [
        "A fill of the scratch stopped at its cap, in a folder the job made unreadable"
    ]
    assert changed(["scratchLeft"], ["clearfea-job-x"]) == [
        "Every scratch removed with its container"
    ]
    assert changed(["workBesideHogs", "answer", "seconds"], 20.5) == [
        "A job beside jobs that run out of memory is no more than 20 % slower than alone"
    ]
    assert changed(["hogs", "outOfMemory"], 4) == [
        "A job beside jobs that run out of memory is no more than 20 % slower than alone"
    ]
    # An answer that never came holds nothing.
    assert len(failing({})) == 17
