# SPDX-License-Identifier: AGPL-3.0-or-later
"""The compute manager (M12.1, ADR-107): claims jobs through the API's claim route and runs each
in a fresh, hardened container of the worker image, one job at a time in each slot of the host's
slot table (SPEC 10.4; M23.1b, ADR-328).

Since M24.15 (ADR-337) a job container has no network and no credential: the manager alone holds
the worker token and talks to the API. For each try it writes the claim's downloads into the
created container's scratch volume through Docker's archive call before it starts it, reads the
job's stage, log text and outcome from the container's output and sends the heartbeats itself on
its own clock, passes a stop or a cancel the API asks for on as SIGTERM and kills the container a
grace period later, kills it at once when the API no longer holds the job, and once the container
has ended uploads the regular files it left at the names the claim lists, then reports the job's
outcome with the time it measured itself. Since M24.16 (ADR-347) a job's scratch volume is a
file system of its slot's cap, in bytes and in files, which the manager has made for the job and
removes after it (`scratch.py`): a job that met the cap and did not succeed fails as its owner's,
and so does one whose outputs are longer than the cap; on a host where no such file system can be
made the volumes are plain, as before. Either way the manager reads the free space and files of
the disk that holds the volumes at every look, and stops the running job containers when either
falls under half of what a claim needs. Since M24.17 (ADR-345) every job but a no-op has a time
limit, which its claim names: the manager holds it from the claim, whether or not the API answers,
and a grace period past it ends the container and, for any job but a solve, its downloads and
uploads, and reports the try as stopped, which the API records as the limit's.

It holds no state of record: after a restart it finds its containers by their labels, which hold
each one's claim, follows the ones still running and finishes the rest. A container a manager
from before M24.15 started does its own transfers and heartbeats, and is watched as it was then.

For support (M12.3, ADR-109) it samples each job container's statistics every 5 s and sends what
the container used once it has ended, and sends the host's load with each check-in, beside its
slot table and the worker image's tag (SPEC 17.5). Each slot claims under a worker id of its own,
naming its class; an API from before M23.1a refuses both the table and the class, and the manager
then checks in and claims without them, as a manager from before M23.1b did.
"""

import io
import json
import logging
import os
import re
import shutil
import tarfile
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from ..api import AccessBlocked, ApiClient, ApiError, ClaimedJob
from ..config import ConfigError
from ..jobs import LOG_CHUNK_CHARS
from ..runner import ACCESS_BACKOFF_MAX_SECONDS, _Heartbeat
from ..spec.jobs_schema import (
    ContainerStats,
    HostLoad,
    HostSlots,
    Metering,
    SlotClass,
    WorkerSoftware,
)
from ..versions import clearfea_version
from .archive import (
    BodyFailed,
    FileTar,
    OutputRefused,
    folders_tar,
    one_output,
    outputs,
    plain_name,
)
from .config import (
    GVISOR,
    LIGHT_RUNTIME,
    SLOT_TABLE,
    ManagerSettings,
    Slot,
    SlotClassRow,
    classes_not_taken,
    fitted_caps,
    table_misfit,
)
from .containers import (
    HOST_LABEL,
    JOB_LABEL,
    JOB_TYPE_LABEL,
    JOB_USER,
    LANE_LABEL,
    SCRATCH,
    SLOT_LABEL,
    JobTooLarge,
    claim_of,
    container_spec,
    container_worker_id,
    docker_time,
    labels,
    limit_of,
    relayed,
    resource_name,
    worker_id,
)
from .docker import DockerClient, DockerError
from .messages import OUTPUTS, JobOutcome, OutputReader
from .relay import Try, refused_words, scratch_words, transfer_words
from .scratch import ScratchError, ScratchFs, Usage
from .stats import SAMPLE_SECONDS, ContainerSampler, CpuTimes, host_load

log = logging.getLogger(__name__)

#: Failure causes the manager reports for a job whose container ended without reporting.
CONTAINER_EXITED = "container_exited"
CONTAINER_START_FAILED = "container_start_failed"
JOB_TIMEOUT = "job_timeout"
OUT_OF_MEMORY = "out_of_memory"
#: ... and for a relayed job whose outputs it could not upload, or would not (M24.15).
TRANSFER_FAILED = "transfer_failed"
OUTPUT_REFUSED = "output_refused"
#: ... and for a try it ended a grace period past its time limit, where the API would not take it
#: as stopped (M24.17, ADR-345): the owner's, as the API records a job at its limit, never a fault
#: of the machine, which would be tried again.
TIME_LIMIT = "time_limit"

#: ... and for a try whose job met its slot's scratch cap without succeeding, or left outputs
#: longer than the cap (M24.16, ADR-347): the owner's, never tried again.
SCRATCH_FULL = "scratch_full"
#: ... and for a try whose container it stopped because the host's disk ran short (M24.16): a
#: fault of the machine that is not tried again at once, since the disk is short.
HOST_DISK_LOW = "host_disk_low"
DISK_LOW_WORDS = (
    "The solver ran short of disk space and stopped the jobs it was running. This is a fault in "
    "ClearFEA, not in your setup, so no solver time is counted; run it again in a few minutes, "
    "and report it if it fails the same way."
)

#: Pause before a host whose scratch helper failed is asked again whether it can hold a job's
#: scratch in a file system of its cap (M24.16): a helper that failed once, for a Docker that
#: was busy or a disk that was full, must not leave the host without the cap until the manager's
#: next start.
SCRATCH_RETRY_SECONDS = 600.0
#: Pause before checking in again after a check-in failed.
CHECK_IN_RETRY_SECONDS = 30.0
#: Pause before looking for a missing worker image again.
IMAGE_RETRY_SECONDS = 60.0
#: Pause before looking at the scratch disk again after it was too full to claim a job.
DISK_RETRY_SECONDS = 60.0
#: Longest wait for the short container that reports an image's software versions.
SOFTWARE_TIMEOUT_SECONDS = 120.0
#: How long a manager that is stopping waits for the tries whose files are moving (M24.15):
#: within the 30 s the host's service gives it (infra/vps/clearfea-manager.service).
DRAIN_SECONDS = 20.0

#: The class whose first slot follows a container a manager from before M23.1b left, by the
#: lane it labelled.
LANE_CLASSES: dict[str, SlotClass] = {"solve": "standard", "light": "light"}
#: What the check-in's image tag may be (jobs.schema.json, HostCheckIn.imageTag).
_IMAGE_TAG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$")


def _utc_now() -> str:
    """Now as ISO 8601 UTC, as the API stores times."""
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@dataclass
class _SlotState:
    slot: Slot
    client: ApiClient
    worker_id: str
    #: The job container the slot is running, with its job and the worker id that holds the job:
    #: the slot's own, or the one a container left by an earlier manager was given.
    container: str | None = None
    job_id: str | None = None
    job_type: str | None = None
    job_worker_id: str | None = None
    #: Set when the manager killed the container for running past job_max_seconds.
    timed_out: bool = False
    #: Set when the manager stopped the container because the host's disk ran short (M24.16).
    disk_low: bool = False
    #: The slot's try of a job whose files and messages the manager relays (M24.15); the fields
    #: above are for a container a manager from before M24.15 started, which relays itself.
    relay: Try | None = None
    #: The running container's statistics so far, and when to sample them next (manager clock).
    sampler: ContainerSampler = field(default_factory=ContainerSampler)
    next_sample: float = 0.0
    #: When the slot next asks for a job (manager clock), and the pause after that while idle.
    next_claim: float = 0.0
    idle_pause: float = 0.0
    blocked: int = 0

    @property
    def busy(self) -> bool:
        return self.relay is not None or self.container is not None


class _UploadEnded(Exception):
    """A try's transfer, an upload or a download, was ended by the manager. Not an OSError, so no
    transfer is tried again."""


class _Held(io.RawIOBase):
    """An output's stream that ends, with _UploadEnded, once ``ended`` gives a reason."""

    def __init__(self, body: Any, ended: Callable[[], str | None]) -> None:
        super().__init__()
        self._body = body
        self._ended = ended

    def readable(self) -> bool:
        return True

    def read(self, size: int = -1) -> bytes:  # type: ignore[override]
        why = self._ended()
        if why is not None:
            raise _UploadEnded(why)
        return self._body.read(size)  # type: ignore[no-any-return]


class _OutputsOver(Exception):
    """A try's outputs are longer in all than its slot's scratch holds."""


@dataclass(frozen=True)
class Disk:
    """A disk's free and whole space, in bytes and in files (inodes)."""

    free_bytes: int
    total_bytes: int
    free_files: int
    total_files: int


def _disk(path: str) -> Disk:
    found = os.statvfs(path)
    return Disk(
        free_bytes=found.f_bavail * found.f_frsize,
        total_bytes=found.f_blocks * found.f_frsize,
        free_files=found.f_favail,
        total_files=found.f_files,
    )


@dataclass
class _Clocks:
    #: For scheduling claims.
    monotonic: Callable[[], float] = time.monotonic
    #: For comparing with Docker's timestamps.
    wall: Callable[[], float] = time.time
    #: For the pauses between a transfer's tries (M24.44).
    sleep: Callable[[float], None] = time.sleep


@dataclass
class Manager:
    settings: ManagerSettings
    docker: DockerClient
    client_factory: Callable[[ManagerSettings, str], ApiClient] | None = None
    clocks: _Clocks = field(default_factory=_Clocks)
    #: Where the host's /proc is read for its load; inside a container it is still the host's.
    proc: Path = Path("/proc")
    #: Free bytes on the disk at a path; replaced in tests.
    free_bytes: Callable[[str], int] = lambda path: shutil.disk_usage(path).free
    #: The free and whole space of the disk at a path, in bytes and in files; replaced in tests.
    disk: Callable[[str], Disk] = _disk
    #: Runs a try's transfers beside the main loop, which goes on sending every slot's heartbeats;
    #: replaced in tests by a call in place.
    background: Callable[[Callable[[], None]], None] = lambda work: threading.Thread(
        target=work, daemon=True
    ).start()
    _slots: list[_SlotState] = field(default_factory=list, init=False)
    _software: dict[str, WorkerSoftware] = field(default_factory=dict, init=False)
    _host_cpus: int = field(default=1, init=False)
    _next_check_in: float = field(default=0.0, init=False)
    #: When this manager started, in every check-in: a new value is a restart (M13.1, ADR-125).
    _started_at: str = field(default_factory=_utc_now, init=False)
    _cpu_times: CpuTimes | None = field(default=None, init=False)
    _disk: str = field(default="/", init=False)
    _load_failed: bool = field(default=False, init=False)
    #: Whether the API takes the slot table and the slot class (M23.1a and later). Set from each
    #: check-in, which tries them first; an API that refuses them is older than this manager.
    _api_takes_slots: bool = field(default=True, init=False)
    #: The table as the check-in sends it; None when the API's schema would not take it.
    _check_in_table: list[HostSlots] | None = field(default=None, init=False)
    _tag_failed: bool = field(default=False, init=False)
    #: Whether the API names a job's time limit in its claim (M24.17 and later). A claim that
    #: asks for it and is refused clears it; every check-in sets it again, so an API that was
    #: taken back and deployed again is asked again within a check-in's interval.
    _api_gives_limits: bool = field(default=True, init=False)
    #: The maker of the jobs' scratch file systems (M24.16), once this host has proved that it
    #: can make one; None before that is known and on a host that cannot, whose scratch volumes
    #: are plain.
    _fs: ScratchFs | None = field(default=None, init=False)
    _fs_asked: bool = field(default=False, init=False)
    #: When a host that could not make one is asked again, and what it said last, so that the
    #: same answer is said in full once.
    _fs_next: float = field(default=0.0, init=False)
    _fs_said: str | None = field(default=None, init=False)
    #: The scratch file systems whose removal failed: no volume names them any more, so the
    #: sweep after each claim asks for them again.
    _undropped: set[str] = field(default_factory=set, init=False)
    #: Whether the disk was short at the last look, so that it is said once.
    _disk_short: bool = field(default=False, init=False)
    #: Each slot's scratch cap as fitted to the disk at the manager's start (`_caps_fit`).
    _caps: dict[str, int] = field(default_factory=dict, init=False)
    #: The runtime each slot's job containers run under, by the slot's name, chosen at the
    #: manager's start from what Docker lists (M24.18, ADR-367; `_choose_runtimes`).
    _runtimes: dict[str, str] = field(default_factory=dict, init=False)
    #: Each worker image that ran a container under gVisor (`_gvisor_runs`); the words Docker
    #: answered when one did not, said once; when gVisor is tried again for a slot that asks
    #: for runsc.
    _gvisor_ran: set[str] = field(default_factory=set, init=False)
    _gvisor_said: str | None = field(default=None, init=False)
    _gvisor_next: float = field(default=0.0, init=False)

    def __post_init__(self) -> None:
        factory = self.client_factory or _default_client
        for slot in self.settings.slots:
            wid = worker_id(self.settings, slot)
            self._slots.append(
                _SlotState(slot, factory(self.settings, wid), wid, idle_pause=self._first_pause)
            )
        try:
            self._check_in_table = [_host_slots(row) for row in self.settings.table]
        except ValidationError as error:
            # Only lane settings outside what the API takes can do this (CPUs under 0.01 or over
            # 1024); the host still runs as they say, and checks in as table 1.
            log.warning("The slot table cannot be sent with the check-ins, so none is: %s", error)

    @property
    def _first_pause(self) -> float:
        return self.settings.poll_seconds

    @property
    def slots(self) -> list[_SlotState]:
        return self._slots

    # Start-up --------------------------------------------------------------------------------

    def start(self) -> None:
        """Reads the host's CPUs and memory, checks the slot table against them, and takes over the
        containers a previous manager on this host left: a running one is followed again (one per
        slot), any other is cleared up. A table of CLEARFEA_SLOT_TABLE that the machine cannot
        hold stops the manager with a ConfigError that says why; table 1 read from the lanes'
        settings is only warned of, as those settings never were checked."""
        info = self.docker.info()
        self._host_cpus = int(info.get("NCPU") or 1)
        self._choose_runtimes(info)
        memory = int(info.get("MemTotal") or 0)
        misfit = table_misfit(self.settings.table, self._host_cpus, memory)
        if misfit is not None and self.settings.table_given:
            raise ConfigError(f"{SLOT_TABLE}: {' '.join(misfit)} Then restart the manager.")
        if misfit is not None:
            log.warning(
                "%s The table is table 1, read from CLEARFEA_SOLVE_* and CLEARFEA_LIGHT_*, and "
                "runs as they say; Docker gives a container no more CPUs than the machine has.",
                misfit[0],
            )
        # The disk whose free space counts: where Docker keeps the jobs' scratch volumes (the
        # scratch path of ADR-108, or Docker's data root when the manager can see it), else its
        # own root.
        root = str(info.get("DockerRootDir") or "")
        self._disk = (
            self.settings.disk_path
            or self.settings.scratch_path
            or (root if root and os.path.isdir(root) else "/")
        )
        log.info(
            "Manager on %s: %d CPUs, %.1f GiB, Docker %s; slot table %s (%s)",
            self.settings.host,
            self._host_cpus,
            memory / 1024**3,
            info.get("ServerVersion", "?"),
            "; ".join(_row_text(row) for row in self.settings.table),
            SLOT_TABLE if self.settings.table_given else "table 1, from the lanes' settings",
        )
        # A host need not have every class (M23.1c): what it takes none of is said once.
        for line in classes_not_taken(self.settings.table):
            log.info("%s", line)
        self._open_scratch()
        by_name = {s.slot.name: s for s in self._slots}
        for summary in self.docker.containers(f"{HOST_LABEL}={self.settings.host}"):
            found = summary.get("Labels") or {}
            state = self._slot_of(by_name, found)
            container = summary["Id"]
            job_id = found.get(JOB_LABEL)
            running = summary.get("State") == "running"
            if relayed(found):
                self._take_over(state, container, found, running)
                continue
            if state is not None and job_id and running and not state.busy:
                state.container, state.job_id = container, job_id
                state.job_type = found.get(JOB_TYPE_LABEL)
                # The job is held by the worker id its container was given, which is the slot's
                # own unless an earlier manager, or another table, started it.
                state.job_worker_id = (
                    container_worker_id(self.docker.inspect(container)) or state.worker_id
                )
                log.info("Following job %s again in the slot %s", job_id, state.slot.name)
                continue
            if running:
                log.warning(
                    "Stopping container %s: its slot already runs a job, or this slot table has "
                    "no slot %s",
                    container[:12],
                    found.get(SLOT_LABEL) or found.get(LANE_LABEL) or "of its name",
                )
                self.docker.kill(container)
                self.docker.wait(container, SOFTWARE_TIMEOUT_SECONDS)
            # Reported through the slot it ran in; one this table has no slot for, through the
            # first slot, under the worker id the container was given.
            reporter = state or self._slots[0]
            self._finish(reporter, container, job_id, found.get(JOB_TYPE_LABEL))
        self._sweep_volumes()
        # Once what earlier jobs left is removed: it is not this manager's jobs' to give way to.
        self._caps_fit()

    def _choose_runtimes(self, info: dict[str, Any]) -> None:
        """Checks Docker's security options and runtimes, and chooses each slot's runtime (M24.18,
        ADR-367): gVisor (``runsc``) for a slot that asks for it, and for one that asks for
        ``auto`` where Docker lists it; Docker's default for the rest. Stops the manager with a
        ConfigError that says what to fix when Docker applies no seccomp filter to containers, or
        a slot asks for ``runsc`` and Docker does not list it; ``auto`` without it is said once."""
        options = [str(option) for option in info.get("SecurityOptions") or []]
        seccomp = next((o for o in options if "name=seccomp" in o.split(",")), None)
        if seccomp is None or "profile=unconfined" in seccomp.split(","):
            raise ConfigError(
                "Docker applies no seccomp filter to containers (its security options are "
                f"{', '.join(options) or 'none'}), so a job would reach every system call of the "
                "host's kernel. Run a Docker built with seccomp, and take any "
                '"seccomp-profile": "unconfined" out of /etc/docker/daemon.json; then restart '
                "Docker and the manager."
            )
        listed = GVISOR in (info.get("Runtimes") or {})
        asked = sorted({slot.slot_class for slot in self.settings.slots if slot.runtime == GVISOR})
        if asked and not listed:
            raise ConfigError(
                f"The {' and '.join(asked)} slots are to run under gVisor (runsc), and Docker "
                "lists no runtime runsc. Install it as infra/vps/bootstrap.sh does and restart "
                f"Docker, or set {LIGHT_RUNTIME}=auto (or runtime=auto in the slot table) to run "
                "those slots under Docker's default where it is not installed; then restart the "
                "manager."
            )
        self._runtimes = {
            slot.name: GVISOR
            if slot.runtime == GVISOR or (slot.runtime == "auto" and listed)
            else "runc"
            for slot in self.settings.slots
        }
        if not listed and any(slot.runtime == "auto" for slot in self.settings.slots):
            log.info(
                "Docker lists no runtime runsc (gVisor), so the Light slots run under Docker's "
                "default; infra/vps/bootstrap.sh installs it (docs/SECURITY.md section 4)."
            )
        gvisor = [name for name, chosen in self._runtimes.items() if chosen == GVISOR]
        if gvisor:
            log.info(
                "The slots %s are to run their jobs under gVisor (runsc); a container of the "
                "worker image is run under it before their first claim",
                ", ".join(gvisor),
            )

    def _gvisor_runs(self, image_id: str) -> bool:
        """Whether gVisor runs a container of the worker image, tried once per image before a
        slot under it claims (M24.18). Docker lists a runtime that daemon.json names whether or
        not it can run anything, and finds out only at a container's start, so without this a
        host whose kernel or virtualisation gVisor cannot use would fail every Light job at its
        start. Where it does not run, the slots set to ``auto`` run under Docker's default until
        the manager restarts, and those set to ``runsc`` claim nothing and try it again every
        IMAGE_RETRY_SECONDS; the log says which and Docker's words, once."""
        if image_id in self._gvisor_ran:
            return True
        now = self.clocks.monotonic()
        if now < self._gvisor_next:
            return False
        name = f"clearfea-gvisor-{self.settings.host}-{image_id.split(':')[-1][:12]}"
        problem: str | None = None
        try:
            self.docker.remove(name)
            container = self.docker.create_container(
                name,
                {
                    "Image": image_id,
                    "Cmd": ["software", "--relayed"],
                    "User": JOB_USER,
                    "Labels": {HOST_LABEL: self.settings.host},
                    "HostConfig": {
                        "Runtime": GVISOR,
                        "NetworkMode": "none",
                        "ReadonlyRootfs": True,
                        "CapDrop": ["ALL"],
                        "SecurityOpt": ["no-new-privileges:true"],
                        "PidsLimit": self.settings.gvisor_pids_limit,
                        "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=64m"},
                    },
                },
            )
            try:
                self.docker.start(container)
                code = self.docker.wait(container, SOFTWARE_TIMEOUT_SECONDS)
                if code != 0:
                    problem = f"exit code {code}: {self.docker.logs(container, tail=5).strip()}"
            finally:
                self.docker.remove(container)
        except DockerError as error:
            problem = str(error)
        if problem is None:
            self._gvisor_ran.add(image_id)
            self._gvisor_said = None
            gvisor = [name for name, chosen in self._runtimes.items() if chosen == GVISOR]
            log.info(
                "The slots %s run their jobs under gVisor (runsc), with a process limit of %d: it "
                "ran a container of the worker image under gVisor",
                ", ".join(gvisor),
                self.settings.gvisor_pids_limit,
            )
            return True
        fallen = [
            s.name
            for s in self.settings.slots
            if s.runtime == "auto" and self._runtimes.get(s.name) == GVISOR
        ]
        held = [s.name for s in self.settings.slots if s.runtime == GVISOR]
        for slot in fallen:
            self._runtimes[slot] = "runc"
        self._gvisor_next = now + IMAGE_RETRY_SECONDS
        if problem != self._gvisor_said or fallen:
            self._gvisor_said = problem
            log.error(
                "Docker lists the runtime runsc (gVisor), but gVisor could not run a container of "
                "the worker image: %s.%s%s Check gVisor on this host with the sandbox check "
                "(docs/SECURITY.md section 6), or set %s=runc.",
                problem,
                f" The slots {', '.join(fallen)} (auto) run their jobs under Docker's default "
                "until the manager is restarted."
                if fallen
                else "",
                f" The slots {', '.join(held)} (runsc) claim no job until it does, and it is "
                f"tried again every {IMAGE_RETRY_SECONDS:.0f} s."
                if held
                else "",
                LIGHT_RUNTIME,
            )
        return False

    def _open_scratch(self) -> None:
        """Finds out, once, whether this host can hold a job's scratch in a file system of its
        cap (M24.16, ADR-347), by making one: the helper attaches again the file systems of the
        job containers an earlier manager left, whose loop devices a restart of the host took,
        and removes every other. Asked again at the first claim when the worker image is not
        loaded yet. A host that cannot keeps plain volumes, and is told so; it is asked again
        before a claim every SCRATCH_RETRY_SECONDS, since the helper may have failed for
        something that passes, and from the first time it can, every new job has its cap."""
        image_id = self.docker.image_id(self.settings.image)
        if image_id is None:
            return
        self._fs_asked = True
        self._fs_next = self.clocks.monotonic() + SCRATCH_RETRY_SECONDS
        fs = ScratchFs(self.docker, self.settings.host, image_id)
        try:
            removed = fs.open(sorted(self._job_volumes()))
        except (ScratchError, DockerError) as error:
            if str(error) == self._fs_said:
                log.info("This host still cannot hold a job's scratch in a file system of its own.")
                return
            self._fs_said = str(error)
            log.warning(
                "This host cannot hold a job's scratch in a file system of its own, so a job's "
                "scratch volume has no cap of its own in bytes or in files: %s The manager "
                "stops the running jobs when the disk at %s has under %.1f GiB free, and a "
                "job's outputs are held to its slot's cap. The host is asked again every %.0f "
                "minutes. docs/SECURITY.md section 6 says what a host needs for the cap.",
                error,
                self.settings.scratch_path or "CLEARFEA_SCRATCH_PATH (not set: nothing is read)",
                self.settings.scratch_min_free_bytes / 2 / 1024**3,
                SCRATCH_RETRY_SECONDS / 60,
            )
            return
        self._fs, self._fs_said = fs, None
        log.info(
            "Each job's scratch is a file system of its slot's cap, in bytes and in files%s",
            f"; removed what earlier jobs left: {', '.join(removed)}" if removed else "",
        )

    def _job_volumes(self) -> set[str]:
        """The names of the scratch volumes of this host's job containers, whatever their
        state."""
        return {
            resource_name(job_id)
            for summary in self.docker.containers(f"{HOST_LABEL}={self.settings.host}")
            if (job_id := (summary.get("Labels") or {}).get(JOB_LABEL))
        }

    def _caps_fit(self) -> None:
        """Sizes the slots' scratch caps to the disk this manager finds (`fitted_caps`): the
        defaults are brought down in proportion where the disk does not have them all free
        beyond what a claim needs, and said. Warns when the caps still do not fit, since the
        settings name them or the disk is very small: every slot may then fill its scratch and
        the disk run short, which `_hold_disk` ends by stopping the jobs. Read once, at the end
        of the manager's start, when what earlier jobs left is removed; what the file systems
        of the jobs it follows hold of the disk counts as free, since each gives it back at its
        job's end, and the caps are for the jobs after them. (A followed job on a plain volume
        counts as used: nothing reads what it holds.)"""
        path = self.settings.scratch_path
        if path is not None:
            # Before the disk is read: a file system removed in between is then counted twice,
            # for this once, not left out for as long as the manager runs.
            held = self._held_by_followed()
            try:
                self._fit(path, self.free_bytes(path) + held)
            except OSError:
                pass
        log.info(
            "A job's scratch holds: %s.",
            "; ".join(
                f"{slot.name} {_gib(self._cap(slot))} and {slot.scratch_files} files"
                for slot in self.settings.slots
            ),
        )

    def _held_by_followed(self) -> int:
        """The bytes of the disk that the scratch file systems of the tries the slots hold take
        now: tries an earlier manager started, followed or being finished by this one."""
        held = 0
        if self._fs is None:
            return held
        for state in self._slots:
            if state.relay is None:
                continue
            try:
                usage = self._fs.usage(resource_name(state.relay.job.id))
            except (ScratchError, DockerError) as error:
                log.warning("Job %s: its scratch could not be read: %s", state.relay.job.id, error)
                continue
            held += 0 if usage is None else usage.held_bytes
        return held

    def _fit(self, path: str, free: int) -> None:
        room = max(0, free - self.settings.scratch_min_free_bytes)
        wanted = sum(slot.scratch_bytes for slot in self.settings.slots)
        self._caps = fitted_caps(self.settings.table, room)
        caps = sum(self._caps.values())
        if caps < wanted:
            log.info(
                "The disk at %s has %s free beyond the %s a claim needs, less than the slots' "
                "default scratch caps (%s in all), so each is held to its share of it: %s.",
                path,
                _gib(room),
                _gib(self.settings.scratch_min_free_bytes),
                _gib(wanted),
                ", ".join(f"{name} {_gib(cap)}" for name, cap in self._caps.items()),
            )
        if caps > room:
            log.warning(
                "The slots' scratch caps are %s in all, and the disk at %s has %s free beyond "
                "the %s a claim needs: jobs that fill their scratch together would run the disk "
                "short, and the manager would stop them. Set CLEARFEA_SCRATCH_MAX in the host's "
                "settings file to what the disk holds for each slot, or give the host a larger "
                "disk.",
                _gib(caps),
                path,
                _gib(room),
                _gib(self.settings.scratch_min_free_bytes),
            )

    def _cap(self, slot: Slot) -> int:
        """The slot's scratch cap in bytes, as fitted to this host's disk."""
        return self._caps.get(slot.name, slot.scratch_bytes)

    def _sweep_volumes(self) -> None:
        """Removes every scratch volume of this host that has no container, with its file
        system: one left when a manager stopped between making the volume and its container
        (docs/SECURITY.md finding 7). The volumes of the tries the slots hold are theirs."""
        mine = {resource_name(s.relay.job.id) for s in self._slots if s.relay is not None}
        try:
            names = set(self.docker.volume_names(f"{HOST_LABEL}={self.settings.host}"))
            left = sorted(names - mine - self._job_volumes()) if names - mine else []
        except DockerError as error:
            log.warning("Cannot list the scratch volumes: %s", error)
            return
        for name in left:
            log.warning("Removing the scratch volume %s, which has no container", name)
            self._remove_scratch(name)
        # A file system whose removal failed holds up to its cap of the disk, with its loop
        # device, and nothing else would remove it before the manager's next start.
        for name in sorted(self._undropped - mine):
            self._remove_scratch(name)

    def _remove_scratch(self, name: str) -> None:
        """Removes a job's scratch volume and, where it is a file system of its own, that."""
        try:
            self.docker.remove_volume(name)
        except DockerError as error:
            log.warning("Removing the scratch volume %s: %s", name, error)
        if self._fs is None:
            return
        try:
            self._fs.drop(name)
            self._undropped.discard(name)
        except (ScratchError, DockerError) as error:
            log.warning("Removing the scratch file system of %s: %s", name, error)
            self._undropped.add(name)

    def _take_over(
        self, state: _SlotState | None, container: str, found: dict[str, str], running: bool
    ) -> None:
        """A relayed container an earlier manager on this host left (M24.15): followed again
        in its slot, from its claim's label, whether it still runs or has ended meanwhile, so
        that its job's outputs are uploaded and its outcome reported. Its log text from before
        this manager started is not sent again. One whose slot is taken or gone, or whose claim
        cannot be read, is stopped and reported as a container that ended without its outcome,
        which the API tries again."""
        info = self.docker.inspect(container)
        job = claim_of(found)
        reporter = state or self._slots[0]
        holder = container_worker_id(info) or reporter.worker_id
        client = reporter.client if holder == reporter.worker_id else self._client(holder)
        if job is not None and state is not None and not state.busy and info is not None:
            created = docker_time(str(info.get("Created") or ""))
            # A container the earlier manager stopped before it was started never ran.
            ran = docker_time((info.get("State") or {}).get("StartedAt")) is not None
            t = Try(job, holder, client, container, phase="running", started=ran)
            t.began = created if created is not None else self.clocks.wall()
            # Its limit runs from its claim, which its container's creation followed at once.
            t.limit, t.claimed = limit_of(found), t.began
            t.scratch_bytes, t.scratch_files = self._cap(state.slot), state.slot.scratch_files
            t.reader = OutputReader(forward_from_ns=int(self.clocks.wall() * 1e9))
            state.relay = t
            log.info("Following job %s again in the slot %s", job.id, state.slot.name)
            return
        job_id = found.get(JOB_LABEL)
        log.warning(
            "Stopping container %s of job %s: its slot already runs a job, this slot table has no "
            "slot %s, or its claim cannot be read",
            container[:12],
            job_id,
            found.get(SLOT_LABEL),
        )
        if running:
            self.docker.kill(container)
            self.docker.wait(container, SOFTWARE_TIMEOUT_SECONDS)
        if job_id is not None:
            try:
                client.fail(job_id, "platform_fault", CONTAINER_EXITED, billable_ms=0)
            except ApiError as error:
                log.info("The API did not take job %s's failure: %s", job_id, error)
        self.docker.remove(container)
        if job_id is not None:
            self._remove_scratch(resource_name(job_id))

    def _slot_of(self, by_name: dict[str, _SlotState], labels: dict[str, str]) -> _SlotState | None:
        """The slot a container left on this host ran in: by its slot label, or, for a container
        a manager from before M23.1b started, the first slot of its lane's class."""
        name = labels.get(SLOT_LABEL)
        if name is not None:
            return by_name.get(name)
        slot_class = LANE_CLASSES.get(labels.get(LANE_LABEL, ""))
        return next((s for s in self._slots if s.slot.slot_class == slot_class), None)

    # The loop --------------------------------------------------------------------------------

    def run(self, stop: threading.Event) -> None:
        """Ticks until ``stop`` is set. Leaves running job containers alone when it stops: a
        restarted manager follows them again. A slot table the machine cannot hold stops it at
        once with a ConfigError."""
        self.start()
        while not stop.is_set():
            try:
                self.tick()
            except DockerError as error:
                log.error("%s", error)
            stop.wait(self.settings.poll_seconds)
        self._drain()
        log.info("Manager stopping; job containers keep running and are followed after a restart")

    def _drain(self, pause: float = 0.5) -> None:
        """On a stop: waits up to DRAIN_SECONDS for the tries whose files are moving, sending
        their heartbeats meanwhile, and claims nothing. A try still moving files after that is
        the next manager's: it follows a started container, uploads an ended one's outputs again,
        and fails one it finds unstarted for the API to try again."""
        deadline = time.monotonic() + DRAIN_SECONDS
        while time.monotonic() < deadline:
            moving = [
                s
                for s in self._slots
                if s.relay is not None and s.relay.phase in ("filling", "finishing")
            ]
            if not moving:
                return
            for state in moving:
                try:
                    self._watch_relayed(state, state.relay)  # type: ignore[arg-type]
                except DockerError as error:
                    log.error("%s", error)
            time.sleep(pause)
        log.warning("Stopping while a job's files are still moving; the next manager finishes it")

    def tick(self) -> None:
        if self.clocks.monotonic() >= self._next_check_in:
            self._check_in()
        self._hold_disk()
        for state in self._slots:
            if state.relay is not None:
                self._watch_relayed(state, state.relay)
            elif state.container is not None:
                self._watch(state)
            elif self.clocks.monotonic() >= state.next_claim:
                self._claim(state)

    def _check_in(self) -> None:
        """Tells the API the host is up, whatever the slots are doing (M12.4, ADR-120), with its
        slot table and image tag (SPEC 17.5): once a host has checked in, the API refuses new jobs
        while none has for `host_silent_seconds` (ADR-321 reading 5). Each check-in tries the
        table first; an API from before M23.1a answers 400 to it, and is then told only what it
        takes, so a manager is never silent to an API that a deploy took back (ADR-328)."""
        now = self.clocks.monotonic()
        load = self._host_load()
        client = self._slots[0].client
        plain = (self.settings.host, clearfea_version(), load, self._started_at)
        tag = self._image_tag()
        try:
            try:
                interval = client.check_in(*plain, slots=self._check_in_table, image_tag=tag)
                self._slots_taken(True)
            except ApiError as error:
                if isinstance(error, AccessBlocked) or error.status != 400:
                    raise
                self._slots_taken(False, error)
                interval = client.check_in(*plain)
        except ApiError as error:
            log.warning("Check-in failed: %s", error)
            self._next_check_in = now + CHECK_IN_RETRY_SECONDS
            return
        self._next_check_in = now + interval
        # The next claims ask for their job's time limit again (M24.17); an API older than the
        # slot table is older than the limits too.
        self._api_gives_limits = self._api_takes_slots

    def _slots_taken(self, taken: bool, error: ApiError | None = None) -> None:
        """Records whether the API takes the slot table and the slot class, saying so when that
        changes."""
        if taken and not self._api_takes_slots:
            log.info("The API takes the slot table again; each slot claims with its class.")
        elif not taken and self._api_takes_slots:
            log.warning(
                "The API refused the slot table or a slot's class (%s): an API from before "
                "M23.1a, or a table or class it does not take. Checking in and claiming without "
                "them, as a manager before M23.1b did; the Quick slots claim nothing meanwhile. "
                "Deploy the API this worker image came with, or let the host go back to the image "
                "the API names (docs/DEPLOYMENT.md 7.2).",
                error,
            )
        self._api_takes_slots = taken

    def _image_tag(self) -> str | None:
        """The worker image the next job runs, as the check-in names it: its src- tag, which the
        host's updater loaded (ADR-131), else the image's name as the settings give it; None when
        it cannot be read."""
        try:
            tags = self.docker.image_tags(self.settings.image)
        except DockerError as error:
            if not self._tag_failed:
                log.warning(
                    "Cannot read the worker image's tags, so check-ins go without: %s", error
                )
            self._tag_failed = True
            return None
        self._tag_failed = False
        if not tags:
            return None
        for tag in tags:
            name = tag.rsplit(":", 1)[-1] if ":" in tag.rsplit("/", 1)[-1] else ""
            if name.startswith("src-") and _IMAGE_TAG.match(name):
                return name
        return self.settings.image if _IMAGE_TAG.match(self.settings.image) else None

    def _host_load(self) -> HostLoad | None:
        """The host's load for the check-in, or None (said once) when it cannot be read."""
        try:
            running = int(self.docker.info().get("ContainersRunning") or 0)
            load, self._cpu_times = host_load(self.proc, Path(self._disk), running, self._cpu_times)
        except (OSError, ValueError, IndexError, DockerError) as error:
            if not self._load_failed:
                log.warning("Cannot read the host's load, so check-ins go without it: %s", error)
            self._load_failed = True
            return None
        self._load_failed = False
        return load

    # A busy slot -----------------------------------------------------------------------------

    def _watch(self, state: _SlotState) -> None:
        assert state.container is not None
        info = self.docker.inspect(state.container)
        status = None if info is None else info["State"].get("Status")
        if status == "running":
            now = self.clocks.monotonic()
            if now >= state.next_sample:
                state.sampler.add(self.docker.stats(state.container))
                state.next_sample = now + SAMPLE_SECONDS
            started = docker_time(info["State"].get("StartedAt")) if info else None
            age = None if started is None else self.clocks.wall() - started
            if age is not None and age > self.settings.job_max_seconds and not state.timed_out:
                log.warning(
                    "Job %s has run %.0f s, past the %.0f s limit; stopping its container",
                    state.job_id,
                    age,
                    self.settings.job_max_seconds,
                )
                state.timed_out = True
                self.docker.kill(state.container)
            return
        self._finish(state, state.container, state.job_id, state.job_type, info)
        state.container = state.job_id = state.job_type = state.job_worker_id = None
        state.timed_out = state.disk_low = False
        state.sampler, state.next_sample = ContainerSampler(), 0.0
        # Look for the next job at once.
        state.next_claim = 0.0
        state.idle_pause = self._first_pause

    def _finish(
        self,
        state: _SlotState,
        container: str,
        job_id: str | None,
        job_type: str | None,
        info: dict[str, Any] | None = None,
    ) -> None:
        """Clears up an ended container. One that exited 0 reported its job; any other way of
        ending is reported here as ClearFEA's fault, with the time it had the machine. The API
        queues the job again when the fault was the machine's (M12.2, ADR-108). Reported under the
        worker id the container was given, which holds its job."""
        info = info if info is not None else self.docker.inspect(container)
        holder = container_worker_id(info) or state.job_worker_id or state.worker_id
        client = state.client if holder == state.worker_id else self._client(holder)
        container_state = (info or {}).get("State") or {}
        code = container_state.get("ExitCode")
        reported = container_state.get("Status") == "exited" and code == 0
        started = docker_time(container_state.get("StartedAt"))
        finished = docker_time(container_state.get("FinishedAt"))
        run_ms = 0
        if started is not None:
            end = finished if finished is not None else self.clocks.wall()
            run_ms = max(0, round((end - started) * 1000))
        if job_id is not None and not reported:
            billable_ms = run_ms
            peak_memory_bytes = None
            if container_state.get("OOMKilled"):
                cause = OUT_OF_MEMORY
                # The kernel stops a container when it reaches its memory limit, so that was its
                # peak (ADR-108); the limit it was created with, else its slot's.
                limit = ((info or {}).get("HostConfig") or {}).get("Memory")
                peak_memory_bytes = int(limit) if limit else state.slot.memory_bytes
            elif state.disk_low:
                cause, billable_ms = HOST_DISK_LOW, 0
            elif state.timed_out:
                cause = JOB_TIMEOUT
            elif started is None:
                cause = CONTAINER_START_FAILED
            else:
                cause = CONTAINER_EXITED
            tail = self.docker.logs(container) if info is not None else ""
            log.warning(
                "Job %s (%s) ended without reporting: container %s, exit code %s, %s. "
                "Its last log lines:\n%s",
                job_id,
                job_type,
                container[:12],
                code,
                cause,
                tail.strip() or "(none)",
            )
            try:
                client.fail(
                    job_id,
                    "platform_fault",
                    cause,
                    DISK_LOW_WORDS if cause == HOST_DISK_LOW else None,
                    billable_ms=billable_ms,
                    peak_memory_bytes=peak_memory_bytes,
                )
            except ApiError as error:
                log.info("The API did not take job %s's failure: %s", job_id, error)
        elif job_id is not None:
            log.info("Job %s (%s) finished in the slot %s", job_id, job_type, state.slot.name)
        if job_id is not None:
            self._send_stats(
                state,
                client,
                holder,
                job_id,
                image=str((info or {}).get("Image") or self.settings.image),
                exit_code=code if started is not None and isinstance(code, int) else None,
                out_of_memory=bool(container_state.get("OOMKilled")),
                run_ms=run_ms,
            )
        self.docker.remove(container)
        if job_id is not None:
            self.docker.remove_volume(resource_name(job_id))

    def _client(self, wid: str) -> ApiClient:
        """A client that speaks as another worker id: a container's that an earlier manager
        started under its lane's id."""
        return (self.client_factory or _default_client)(self.settings, wid)

    # A relayed try (M24.15, ADR-337) -----------------------------------------------------------

    def _watch_relayed(self, state: _SlotState, t: Try) -> None:
        """One look at a slot's relayed try: its heartbeat when due, whatever its phase; while
        its container runs, the job's new output, its statistics, the grace after a stop and the
        ceiling; once the container has ended, the rest of its output, and its outputs and
        outcome to the API in a thread of their own."""
        if t.phase == "done":
            self._release(state)
            return
        now = self.clocks.monotonic()
        if t.phase == "running":
            self._read_output(t)
            info = self.docker.inspect(t.container)
            status = None if info is None else info["State"].get("Status")
            if status == "running":
                if now >= state.next_sample:
                    state.sampler.add(self.docker.stats(t.container))
                    state.next_sample = now + SAMPLE_SECONDS
                self._hold_to_limits(t, info)
            else:
                self._read_output(t)
                t.reader.ended()
                t.phase = "finishing"
                self.background(lambda: self._finish_relayed(state, t))
        if t.phase == "done":
            self._release(state)
        elif now >= t.next_beat:
            t.next_beat = now + self.settings.worker.heartbeat_seconds
            self._beat(t)

    def _hold_disk(self) -> None:
        """The last line (M24.16, ADR-347), at every look: reads the free bytes and files of the
        disk that holds the scratch volumes, which nothing a job does hides, and when either is
        under half of what a claim needs (CLEARFEA_SCRATCH_MIN_FREE, and the same share of the
        disk's files) stops every running job container. Every one, since none can be named:
        with each scratch a file system of its cap every job is inside its cap, and without,
        no count of a volume is one a job cannot hide from. Their tries fail as the machine's,
        not tried again, and no job is claimed until the disk has room. Asked again at every
        look while a container still runs."""
        path = self.settings.scratch_path
        if path is None:
            return
        try:
            disk = self.disk(path)
        except OSError:
            # A claim says so (`_scratch_has_room`).
            return
        least = self.settings.scratch_min_free_bytes / 2
        short = None
        if disk.free_bytes < least:
            short = f"{_gib(disk.free_bytes)} free, under {_gib(least)}"
        elif disk.total_bytes > 0 and disk.free_files < disk.total_files * least / disk.total_bytes:
            short = (
                f"{disk.free_files} files (inodes) free of {disk.total_files}, under the share "
                f"that {_gib(least)} is of the disk"
            )
        if short is None:
            self._disk_short = False
            return
        if not self._disk_short:
            log.error(
                "The scratch disk at %s has %s: stopping the running job containers. Free space "
                "on the solver host; no job is claimed until it has room.",
                path,
                short,
            )
        self._disk_short = True
        for state in self._slots:
            t = state.relay
            try:
                if t is not None and t.phase == "running":
                    t.disk_low = True
                    self.docker.kill(t.container)
                elif t is None and state.container is not None:
                    state.disk_low = True
                    self.docker.kill(state.container)
            except DockerError as error:
                log.error("%s", error)

    def _release(self, state: _SlotState) -> None:
        """Frees a slot whose try is over."""
        state.relay = None
        state.sampler, state.next_sample = ContainerSampler(), 0.0
        # Look for the next job at once.
        state.next_claim = 0.0
        state.idle_pause = self._first_pause

    def _hold_to_limits(self, t: Try, info: dict[str, Any] | None) -> None:
        """Kills a running container the grace after a stop or a cancel was passed on, the grace
        past its job's time limit counted from the claim (M24.17), whether or not the API has
        asked it to stop, or past the manager's ceiling (CLEARFEA_JOB_MAX_SECONDS)."""
        now = self.clocks.monotonic()
        if self._past_limit(t):
            if not t.past_limit:
                log.warning(
                    "Job %s (%s) still runs %.0f s past its time limit of %.0f s; killing its "
                    "container",
                    t.job.id,
                    t.job.type,
                    self.settings.stop_grace_seconds,
                    t.limit,
                )
            # Asked again at every look while the container still runs: a kill that Docker did
            # not take (an error, or no answer from a daemon under load) is not the last one.
            self._ended_at_limit(t)
            self.docker.kill(t.container)
            return
        if (
            t.stop_asked is not None
            and not t.killed_after_grace
            and now - t.stop_asked >= self.settings.stop_grace_seconds
        ):
            log.warning(
                "Job %s still runs %.0f s after it was asked to stop; killing its container",
                t.job.id,
                now - t.stop_asked,
            )
            t.killed_after_grace = True
            self.docker.kill(t.container)
            return
        started = docker_time((info or {}).get("State", {}).get("StartedAt"))
        age = None if started is None else self.clocks.wall() - started
        if age is not None and age > self.settings.job_max_seconds and not t.timed_out:
            log.warning(
                "Job %s has run %.0f s, past the %.0f s limit; stopping its container",
                t.job.id,
                age,
                self.settings.job_max_seconds,
            )
            t.timed_out = True
            self.docker.kill(t.container)

    def _past_limit(self, t: Try) -> bool:
        """Whether a try is the grace period past its job's time limit, counted from its claim on
        the manager's own clock (M24.17, ADR-345): nothing of the job goes on after that, whatever
        runs in its container and whether or not the API answers."""
        if t.limit is None or t.claimed is None:
            return False
        return self.clocks.wall() - t.claimed >= t.limit + self.settings.stop_grace_seconds

    def _ended_at_limit(self, t: Try) -> None:
        """Marks a try the manager ends for its job's time limit, with how long past the limit
        and the grace that came: the manager's own lateness (its poll, or a restart), which is
        not time the job was given and is left out of the time reported."""
        if not t.past_limit and t.limit is not None and t.claimed is not None:
            allowed = t.claimed + t.limit + self.settings.stop_grace_seconds
            t.overrun = max(0.0, self.clocks.wall() - allowed)
        t.past_limit = True

    def _read_output(self, t: Try) -> None:
        """The job's output written since the last look, from the container's log store."""
        try:
            for time_ns, payload in t.cursor.new(
                self.docker.log_frames(t.container, t.cursor.at_ns)
            ):
                t.reader.frame(payload, time_ns)
        except DockerError as error:
            log.warning("Cannot read job %s's output: %s", t.job.id, error)

    def _beat(self, t: Try) -> None:
        """The job's heartbeat, sent by the manager on its own clock with the stage, the progress
        (M23.2c) and log text the job wrote since the last one (today's chunks and cap). The API's
        answer to stop or cancel goes to the container as SIGTERM; an answer that the job is no
        longer held kills it at once."""
        with t.beat_lock:
            if t.gone or t.reporting:
                return
            for _ in range(_Heartbeat.MAX_LOG_POSTS):
                text = t.reader.log.take(LOG_CHUNK_CHARS)
                try:
                    action = t.client.held_heartbeat(t.job.id, t.stage, text, t.reader.progress)
                except ApiError as error:
                    t.reader.log.unread(text)
                    log.warning("Heartbeat for job %s failed: %s", t.job.id, error)
                    return
                if action is None:
                    log.warning(
                        "The API no longer holds job %s for %s; stopping its container",
                        t.job.id,
                        t.holder,
                    )
                    t.gone = True
                    if t.phase == "running":
                        self.docker.kill(t.container)
                    return
                if action != "continue" and t.stop_asked is None:
                    log.info("API asked to %s job %s", action, t.job.id)
                    t.stop_asked = self.clocks.monotonic()
                    if t.phase == "running":
                        self.docker.kill(t.container, "SIGTERM")
                if not t.reader.log.has():
                    return

    def _fill(self, state: _SlotState, t: Try) -> None:
        """In a thread of its own: the claim's downloads into the created container's scratch
        volume, each streamed from its link through Docker's archive call, then the container's
        start. A download that fails is left out, and the job fails on it as on any failed
        download (a report goes on without raw output the sweep took meanwhile). A stop or a
        cancel asked meanwhile, or the job's time limit passed with its grace, ends the try
        before the container starts, a download in the middle."""
        try:
            t.began = self.clocks.wall()
            tar = folders_tar()
            self.docker.put_archive(t.container, SCRATCH, io.BytesIO(tar), len(tar))
            for transfer in t.job.transfers:
                if t.gone or t.stop_asked is not None or self._transfer_ended(t) is not None:
                    break
                if transfer.direction != "download":
                    continue
                if not plain_name(transfer.name):
                    log.warning("Job %s: no download named %r is written", t.job.id, transfer.name)
                    continue
                try:
                    t.client.fetch(
                        transfer.url, self._into(t, transfer.name), self._pause(t, download=True)
                    )
                except ApiError as error:
                    log.warning("Job %s: %s was not downloaded: %s", t.job.id, transfer.name, error)
                except _UploadEnded as ended:
                    log.warning("Job %s: its downloads were ended: %s", t.job.id, ended)
                    break
            if not t.gone and t.stop_asked is None and self._transfer_ended(t) is None:
                self.docker.start(t.container)
                t.started = True
                t.phase = "running"
                # A heartbeat answered while the container was starting passes its answer on.
                if t.gone:
                    self.docker.kill(t.container)
                elif t.stop_asked is not None:
                    self.docker.kill(t.container, "SIGTERM")
                return
        except DockerError as error:
            log.error("Job %s's container could not be filled or started: %s", t.job.id, error)
            t.fill_failed = str(error)
        except Exception:
            log.exception("Job %s's container could not be filled", t.job.id)
            t.fill_failed = "internal error"
        t.phase = "finishing"
        self._finish_relayed(state, t)

    def _into(self, t: Try, name: str) -> Callable[[Any, int], None]:
        def into(body: Any, length: int) -> None:
            tar = FileTar(name, _Held(body, lambda: self._transfer_ended(t)), length)
            try:
                self.docker.put_archive(t.container, SCRATCH, tar, tar.length)
            except BodyFailed as failed:
                cause = failed.cause
                if isinstance(cause, _UploadEnded):
                    raise cause from None
                # Tried again as any failed download is.
                raise (cause if isinstance(cause, OSError) else OSError(str(cause))) from None

        return into

    def _finish_relayed(self, state: _SlotState, t: Try) -> None:
        """In a thread of its own, once the container has ended or never started: the job's
        outputs to the claim's links, its last log text, its outcome with the time the manager
        measured, the container's statistics, and the container and its volume removed."""
        try:
            self._report_relayed(state, t)
        except Exception:
            log.exception("Job %s could not be finished", t.job.id)
        try:
            self.docker.remove(t.container)
        except DockerError as error:
            log.warning("Clearing up job %s's container: %s", t.job.id, error)
        self._remove_scratch(resource_name(t.job.id))
        t.phase = "done"

    def _report_relayed(self, state: _SlotState, t: Try) -> None:
        info = self.docker.inspect(t.container)
        container_state = (info or {}).get("State") or {}
        started = docker_time(container_state.get("StartedAt"))
        finished = docker_time(container_state.get("FinishedAt"))
        run_ms = 0
        if started is not None:
            end = finished if finished is not None else self.clocks.wall()
            run_ms = max(0, round((end - started) * 1000))
        code = container_state.get("ExitCode")
        # The limit the container was created with, else its slot's.
        memory_limit = ((info or {}).get("HostConfig") or {}).get("Memory") or (
            state.slot.memory_bytes
        )
        if not t.gone:
            # Whether the API still holds the job before anything is uploaded for it, with the
            # log text so far.
            self._beat(t)
        if not t.gone:
            outcome = t.reader.outcome
            if t.reader.outcome_problem is not None:
                log.warning("Job %s: %s", t.job.id, t.reader.outcome_problem)
            refused: str | None = None
            transfer: str | None = None
            asked_to_end = (t.stop_asked is not None or t.past_limit) and t.fill_failed is None
            usage = self._scratch_usage(t)
            if usage is not None:
                # The cap this job's file system was made with, which is not this manager's
                # cap for the slot where an earlier manager made it on a disk with other room.
                t.scratch_bytes = usage.bytes
            succeeded = outcome is not None and outcome.status == "succeeded"
            if succeeded and t.disk_low:
                # It had finished, inside its own scratch, before the kill for the host's disk
                # reached it: its results are whole.
                t.disk_low = False
            if usage is not None and not succeeded and not asked_to_end and not t.disk_low:
                # A job that met its slot's cap and did not succeed failed for that, whatever
                # it or its container's end says of it: its owner's, not the machine's.
                t.scratch_over = usage.full
            if t.started and finished is not None and t.began is not None:
                # The time since the container ended is not the job's: a manager's look comes
                # up to a poll later, and a job may end while no manager runs at all.
                t.unwatched = max(0.0, self.clocks.wall() - max(finished, t.began))
            if (outcome is not None or asked_to_end) and t.scratch_over is None and not t.disk_low:
                if t.started and not container_state.get("OOMKilled"):
                    refused, transfer = self._send_outputs(t)
            t.ended = self.clocks.wall()
            # The last log text goes before the outcome, as the job sent it before reporting; no
            # heartbeat follows the outcome.
            self._beat(t)
            with t.beat_lock:
                t.reporting = True
            if not t.gone:
                self._report(t, outcome, refused, transfer, container_state, run_ms, memory_limit)
        self._send_stats(
            state,
            t.client,
            t.holder,
            t.job.id,
            image=str((info or {}).get("Image") or self.settings.image),
            exit_code=code if started is not None and isinstance(code, int) else None,
            out_of_memory=bool(container_state.get("OOMKilled")),
            run_ms=run_ms,
        )

    def _scratch_usage(self, t: Try) -> Usage | None:
        """What the ended job's scratch file system holds, by the file system's own counts,
        whether its container ran or its downloads alone were written into it; None where the
        scratch is a plain volume or the counts cannot be read."""
        if self._fs is None:
            return None
        try:
            usage = self._fs.usage(resource_name(t.job.id))
        except (ScratchError, DockerError) as error:
            log.warning("Job %s: its scratch could not be read: %s", t.job.id, error)
            return None
        if usage is not None:
            log.info(
                "Job %s (%s) held at most %s of its scratch's %s, and %d of its %d files at "
                "its end%s",
                t.job.id,
                t.job.type,
                _gib(usage.held_bytes),
                _gib(usage.bytes),
                usage.files - usage.free_files,
                usage.files,
                f": full ({usage.full})" if usage.full else "",
            )
        return usage

    def _send_outputs(self, t: Try) -> tuple[str | None, str | None]:
        """Uploads the regular files the job left at the names the claim lists, streamed from
        Docker's archive of the ended container to their links. Returns why an output was
        refused, or why an upload failed; neither when all went."""
        uploads = {
            transfer.name: transfer.url
            for transfer in t.job.transfers
            if transfer.direction == "upload" and plain_name(transfer.name)
        }
        folder = f"{SCRATCH}/{OUTPUTS}"
        length = 0
        # The output being sent, which the failure's words name (M24.43).
        sending = "the outputs"
        try:
            with self.docker.get_archive(t.container, folder) as archive:
                for output in outputs(archive, frozenset(uploads)):
                    if t.gone:
                        return None, None
                    sending = output.name
                    # The length the archive names, before anything of the file is read: a
                    # file of holes takes no disk and may be named longer than any disk.
                    length += output.size
                    self._within_cap(t, output.name, length)
                    self._send_one(t, output.name, output.stream, output.size, uploads)
        except _OutputsOver as over:
            log.warning("Job %s: %s", t.job.id, over)
            t.scratch_over = "outputs"
            return None, None
        except _UploadEnded as ended:
            log.warning("Job %s: its uploads were ended: %s", t.job.id, ended)
            return (None, None) if t.gone else (None, str(ended))
        except OutputRefused as refused:
            log.warning("Job %s: %s", t.job.id, refused)
            return str(refused), None
        except ApiError as error:
            log.warning("Job %s: an upload failed: %s", t.job.id, error)
            said = str(error)
            # The claim's own links, whatever way the error quotes them (transfer_words takes
            # out any other).
            for link in uploads.values():
                said = said.replace(link, "its link")
            return None, f"{sending}: {said}"
        except DockerError as error:
            if error.status == 404:
                # The job took its outputs folder away: it left nothing to upload.
                return None, None
            log.warning("Job %s: its outputs could not be read: %s", t.job.id, error)
            return None, str(error)
        except (tarfile.TarError, OSError) as error:
            # Docker's archive of the outputs broke off while it was being read (M24.44): the
            # try fails as a transfer, reported, rather than not at all.
            log.warning("Job %s: its outputs' archive broke off: %s", t.job.id, error)
            return None, f"{sending}: the archive of the outputs broke off: {error}"
        return None, None

    def _within_cap(self, t: Try, name: str, length: int) -> None:
        """Refuses an output with which the job's outputs are longer in all than its slot's
        scratch holds (M24.16): nothing of it is read or uploaded."""
        if t.scratch_bytes is not None and length > t.scratch_bytes:
            raise _OutputsOver(
                f"its outputs up to {name!r} are {length} bytes long, more than the "
                f"{t.scratch_bytes} its slot's scratch holds"
            )

    def _send_one(self, t: Try, name: str, stream: Any, size: int, uploads: dict[str, str]) -> None:
        path = f"{SCRATCH}/{OUTPUTS}/{name}"

        def held(body: Any) -> Any:
            return _Held(body, lambda: self._upload_ended(t))

        @contextmanager
        def source(attempt: int) -> Iterator[tuple[Any, int]]:
            if attempt == 0:
                yield held(stream), size
                return
            # A second try reads the file again from Docker, on its own.
            with self.docker.get_archive(t.container, path) as again:
                body, length = one_output(again, name)
                self._within_cap(t, name, length)
                yield held(body), length

        t.client.send(uploads[name], source, self._pause(t))

    def _pause(self, t: Try, download: bool = False) -> Callable[[float], None]:
        """The wait between a transfer's tries (M24.44): a second at a time, ended with
        _UploadEnded as soon as the try's transfers go no further (the API no longer holds the
        job, a stop is asked of a download, the job's time limit and its grace or the manager's
        ceiling is passed), so a retry's pause holds the slot no longer than a read would."""

        def why() -> str | None:
            if download:
                if t.gone:
                    return "the API no longer holds the job"
                if t.stop_asked is not None:
                    return "a stop was asked"
                return self._transfer_ended(t)
            return self._upload_ended(t)

        def pause(seconds: float) -> None:
            end = self.clocks.wall() + seconds
            while True:
                ended = why()
                if ended is not None:
                    raise _UploadEnded(ended)
                left = end - self.clocks.wall()
                if left <= 0:
                    return
                self.clocks.sleep(min(left, 1.0))

        return pause

    def _upload_ended(self, t: Try) -> str | None:
        """Why a try's uploads go no further, asked at every read of an output: the API no longer
        holds the job, the try is the grace past its job's time limit (M24.17; a solve's uploads
        aside), or it is past the manager's ceiling (CLEARFEA_JOB_MAX_SECONDS), which holds the
        uploads as it holds the container. An output is as long as the job made it, and a file of
        holes costs the job nothing to make."""
        if t.gone:
            return "the API no longer holds the job"
        ended = self._transfer_ended(t)
        if ended is not None:
            return ended
        if t.began is not None and self.clocks.wall() - t.began > self.settings.job_max_seconds:
            t.timed_out = True
            return f"the try is past the {self.settings.job_max_seconds:.0f} s a job may take"
        return None

    def _transfer_ended(self, t: Try) -> str | None:
        """Why a try's downloads and uploads go no further for its job's time limit (M24.17,
        ADR-345): the limit and the grace after it have passed since the claim, so the slot is
        given up, whichever way the files were moving. Not for a solve, whose limit is its run's
        stop limit as before: it may be 30 s, and the results of a solve that ended inside it are
        uploaded as they always were, under the manager's ceiling."""
        if t.job.type == "solve" or not self._past_limit(t):
            return None
        self._ended_at_limit(t)
        return (
            f"the try is {self.settings.stop_grace_seconds:.0f} s past its job's time limit of "
            f"{t.limit:.0f} s"
        )

    def _report(
        self,
        t: Try,
        outcome: JobOutcome | None,
        refused: str | None,
        transfer: str | None,
        container_state: dict[str, Any],
        run_ms: int,
        memory_limit: int | None,
    ) -> None:
        """The try's outcome to the API, under the worker id that holds the job: the job's own
        with the manager's measured time, unless its outputs were refused or could not be
        uploaded; a stop the manager enforced as stopped, and so a try it ended past its job's
        time limit, whatever was going on then (M24.17); a container that ended without its
        outcome as ClearFEA's fault, as before."""
        job_id = t.job.id
        metering = t.metering(outcome, memory_limit)
        try:
            if refused is not None:
                t.client.fail(
                    job_id,
                    "platform_fault",
                    OUTPUT_REFUSED,
                    refused_words(refused),
                    billable_ms=metering.billable_ms,
                )
            elif t.disk_low:
                # The manager stopped it because the host's disk ran short (M24.16): whatever
                # the job wrote of itself before, the try is the machine's, and its time is not
                # counted.
                t.client.fail(
                    job_id, "platform_fault", HOST_DISK_LOW, DISK_LOW_WORDS, billable_ms=0
                )
            elif t.scratch_over is not None:
                t.client.fail(
                    job_id,
                    "user_fault",
                    SCRATCH_FULL,
                    scratch_words(t.scratch_over, t.scratch_bytes, t.scratch_files, t.job.type),
                    billable_ms=metering.billable_ms,
                    peak_memory_bytes=metering.peak_memory_bytes,
                )
            elif t.past_limit and (
                transfer is not None
                or (outcome is not None and outcome.status == "failed" and t.fill_failed is None)
            ):
                # The manager ended its uploads or its container at the limit: the limit's, not
                # a transfer's failure, and not the failure the job wrote of itself before it
                # was ended, which could name a fault of the machine.
                self._report_stopped(t, metering)
            elif transfer is not None:
                t.client.fail(
                    job_id,
                    "platform_fault",
                    TRANSFER_FAILED,
                    transfer_words(transfer),
                    billable_ms=metering.billable_ms,
                )
            elif outcome is not None and outcome.status == "succeeded":
                assert outcome.result is not None
                t.client.succeed(
                    job_id,
                    outcome.result,
                    metering.billable_ms,
                    peak_memory_bytes=metering.peak_memory_bytes,
                )
            elif outcome is not None and outcome.status == "failed":
                assert outcome.category is not None and outcome.cause is not None
                t.client.fail(
                    job_id,
                    outcome.category,
                    outcome.cause,
                    outcome.message,
                    billable_ms=metering.billable_ms,
                    peak_memory_bytes=metering.peak_memory_bytes,
                    evidence=outcome.evidence,
                )
            elif (outcome is not None and outcome.status == "stopped") or (
                (t.stop_asked is not None or t.past_limit) and t.fill_failed is None
            ):
                self._report_stopped(t, metering)
            else:
                self._report_machine_fault(t, container_state, run_ms, memory_limit)
        except ApiError as error:
            log.info("The API did not take job %s's outcome: %s", job_id, error)
            return
        log.info("Job %s (%s) reported from its container", job_id, t.job.type)

    def _report_stopped(self, t: Try, metering: Metering) -> None:
        """A try that ended stopped: by the job, by the manager's kill after the grace, or by
        the manager a grace period past the job's time limit (M24.17). The API records it as
        cancelled or at its limit, as it asked or as its own clock says; one it never asked to
        stop and that is not at its limit refuses that. A try the manager ended past the limit
        is then reported as the limit's all the same, as its owner's, which is not tried again;
        any other is a container that ended without its outcome."""
        try:
            t.client.stopped(
                t.job.id,
                billable_ms=metering.billable_ms,
                peak_memory_bytes=metering.peak_memory_bytes,
            )
        except ApiError as error:
            if error.status != 409:
                raise
            if t.past_limit:
                log.warning("Job %s was ended past its time limit: %s", t.job.id, error)
                t.client.fail(
                    t.job.id,
                    "user_fault",
                    TIME_LIMIT,
                    f"The job reached its time limit of {t.limit:.0f} s and was stopped. Try a "
                    "smaller or simpler model; if it is stopped again, report it.",
                    billable_ms=metering.billable_ms,
                    peak_memory_bytes=metering.peak_memory_bytes,
                )
                return
            log.warning("Job %s said it stopped, which nobody asked: %s", t.job.id, error)
            t.client.fail(t.job.id, "platform_fault", CONTAINER_EXITED, billable_ms=0)

    def _report_machine_fault(
        self, t: Try, container_state: dict[str, Any], run_ms: int, memory_limit: int | None
    ) -> None:
        """A container that ended without its outcome: ClearFEA's fault, with the time it had the
        machine, as before M24.15 (the API queues the job again when the fault was the
        machine's, M12.2, ADR-108)."""
        peak = None
        if t.fill_failed is not None:
            cause = CONTAINER_START_FAILED
            run_ms = 0
        elif container_state.get("OOMKilled"):
            cause = OUT_OF_MEMORY
            peak = int(memory_limit) if memory_limit else None
        elif t.timed_out:
            cause = JOB_TIMEOUT
        elif not t.started:
            cause = CONTAINER_START_FAILED
        else:
            cause = CONTAINER_EXITED
        tail = self.docker.logs(t.container) if t.started else ""
        log.warning(
            "Job %s (%s) ended without its outcome: container %s, exit code %s, %s. Its last log "
            "lines:\n%s",
            t.job.id,
            t.job.type,
            t.container[:12],
            container_state.get("ExitCode"),
            cause,
            tail.strip() or "(none)",
        )
        t.client.fail(t.job.id, "platform_fault", cause, billable_ms=run_ms, peak_memory_bytes=peak)

    # An idle slot ----------------------------------------------------------------------------

    def _claim(self, state: _SlotState) -> None:
        now = self.clocks.monotonic()
        slot_class: SlotClass | None = state.slot.slot_class if self._api_takes_slots else None
        if slot_class is None and state.slot.slot_class == "quick":
            # An API older than the slot classes has no quick jobs, and would give a Quick slot
            # any solve, which may need more memory than the slot has.
            state.next_claim = now + self.settings.idle_poll_max_seconds
            return
        image_id = self.docker.image_id(self.settings.image)
        if image_id is None:
            log.error(
                "The worker image %s is not loaded on this host, so no job is claimed. Build or "
                "load it; trying again in %.0f s.",
                self.settings.image,
                IMAGE_RETRY_SECONDS,
            )
            state.next_claim = now + IMAGE_RETRY_SECONDS
            return
        software = self._image_software(image_id)
        if software is None:
            state.next_claim = now + IMAGE_RETRY_SECONDS
            return
        if self._runtimes.get(state.slot.name) == GVISOR and not self._gvisor_runs(image_id):
            # A slot set to auto has fallen back to Docker's default and claims on; one set to
            # runsc waits for gVisor (M24.18).
            if self._runtimes.get(state.slot.name) == GVISOR:
                state.next_claim = now + IMAGE_RETRY_SECONDS
                return
        if not self._scratch_has_room():
            state.next_claim = now + DISK_RETRY_SECONDS
            return
        if self._fs is None and (not self._fs_asked or now >= self._fs_next):
            # The worker image was not loaded when the manager started, or the helper failed
            # then: a job that runs meanwhile on a plain volume keeps it.
            self._open_scratch()
        try:
            job = self._ask(state, software, slot_class)
            state.blocked = 0
        except AccessBlocked as error:
            state.blocked += 1
            pause = min(self.settings.poll_seconds * 2**state.blocked, ACCESS_BACKOFF_MAX_SECONDS)
            log.error("%s Trying again in %.0f s.", error, pause)
            state.next_claim = now + pause
            return
        except ApiError as error:
            log.warning("%s", error)
            job = None
        if job is None:
            state.next_claim = now + state.idle_pause
            state.idle_pause = min(state.idle_pause * 2, self.settings.idle_poll_max_seconds)
            return
        state.idle_pause = self._first_pause
        log.info("Claimed job %s (%s) in the slot %s", job.id, job.type, state.slot.name)
        self._start_job(state, job, image_id)

    def _ask(
        self, state: _SlotState, software: WorkerSoftware, slot_class: SlotClass | None
    ) -> ClaimedJob | None:
        """One claim for the slot, naming its class and asking for the job's time limit
        (M24.17). An API from before M24.17 refuses the claim that asks for the limit (HTTP 400):
        it is asked again without, and its jobs are held to the manager's ceiling alone, as they
        were, until a check-in has the next claim ask again. Asked again without the class when
        the API is older than the slot classes, except for a Quick slot, which then asks
        nothing."""
        types = list(state.slot.job_types)
        limits = self._api_gives_limits
        try:
            return state.client.claim(
                types, software=software, slot_class=slot_class, limits=limits
            )
        except ApiError as error:
            if isinstance(error, AccessBlocked) or error.status != 400:
                raise
            if slot_class is None and not limits:
                raise
            refused = error
        if limits:
            try:
                job = state.client.claim(types, software=software, slot_class=slot_class)
            except ApiError as error:
                if slot_class is None or isinstance(error, AccessBlocked) or error.status != 400:
                    raise
                refused = error
            else:
                # Only a claim the API takes without the question says the question was what
                # it refused.
                self._limits_given(refused)
                return job
        if slot_class == "quick":
            return None
        # Only a claim the API takes without the class says the class was what it refused; one
        # refused again (an unknown machine size) is refused for another reason, said by the caller.
        job = state.client.claim(types, software=software)
        self._slots_taken(False, refused)
        return job

    def _limits_given(self, error: ApiError) -> None:
        """Records that the API refused a claim that asked for the job's time limit, saying so
        once: its jobs have no limit the manager can hold."""
        if self._api_gives_limits:
            log.warning(
                "The API refused a claim that asked for the job's time limit (%s): an API from "
                "before M24.17. Claiming without it; the jobs it gives are held to "
                "CLEARFEA_JOB_MAX_SECONDS alone, as before M24.17, so an import may hold its "
                "slot that long. Deploy the API this worker image came with "
                "(docs/DEPLOYMENT.md 7.2).",
                error,
            )
        self._api_gives_limits = False

    def _start_job(self, state: _SlotState, job: ClaimedJob, image_id: str) -> None:
        """Creates the job's scratch volume and its container, which has no network and no
        credential, tells the API the job runs, and fills and starts the container in a thread
        of its own while the main loop sends the heartbeats (M24.15, ADR-337)."""
        name = resource_name(job.id)
        container = None
        # The job's time limit runs from here, on the manager's own clock: the claim has just
        # been answered, so the API's count of it began no later.
        claimed = self.clocks.wall()
        try:
            spec = container_spec(
                self.settings,
                state.slot,
                job,
                image_id,
                self._host_cpus,
                self._runtimes.get(state.slot.name, "runc"),
            )
            # A volume without a container, and one an earlier try of this very job left, which
            # Docker would hand to this try as it is.
            self._sweep_volumes()
            self.docker.remove_volume(name)
            found = labels(self.settings, state.slot, job)
            if self._fs is not None:
                self._fs.image_id = image_id
                options = self._fs.make(name, self._cap(state.slot), state.slot.scratch_files)
                self.docker.create_volume(name, found, options)
            else:
                self.docker.create_volume(name, found)
            container = self.docker.create_container(name, spec)
        except (DockerError, JobTooLarge, ScratchError) as error:
            log.error("Job %s's container could not be created: %s", job.id, error)
            try:
                state.client.fail(job.id, "platform_fault", CONTAINER_START_FAILED, billable_ms=0)
            except ApiError as api_error:
                log.warning("%s", api_error)
            self._send_stats(
                state,
                state.client,
                state.worker_id,
                job.id,
                image=image_id,
                exit_code=None,
                out_of_memory=False,
                run_ms=0,
            )
            try:
                if container is not None:
                    self.docker.remove(container)
            except DockerError as cleanup:
                log.warning("Clearing up job %s's container: %s", job.id, cleanup)
            self._remove_scratch(name)
            # Wait before the next claim, so a broken Docker set-up does not fail the queue.
            state.next_claim = self.clocks.monotonic() + IMAGE_RETRY_SECONDS
            return
        t = Try(job, state.worker_id, state.client, container)
        t.limit, t.claimed = job.stop_after_seconds, claimed
        t.scratch_bytes, t.scratch_files = self._cap(state.slot), state.slot.scratch_files
        state.relay = t
        # The first heartbeat moves the job from claimed to running, before any download.
        t.next_beat = self.clocks.monotonic() + self.settings.worker.heartbeat_seconds
        self._beat(t)
        self.background(lambda: self._fill(state, t))

    def _send_stats(
        self,
        state: _SlotState,
        client: ApiClient,
        holder: str,
        job_id: str,
        *,
        image: str,
        exit_code: int | None,
        out_of_memory: bool,
        run_ms: int,
    ) -> None:
        """Sends what the job's container used to its try's statistics (M12.3, ADR-109). Lost
        statistics lose nothing else, so a refusal is only logged."""
        stats = ContainerStats(
            worker_id=holder,
            host=self.settings.host,
            # The slot's name (standard-1); the try records its class from the claim.
            lane=state.slot.name,
            image=image[:100],
            exit_code=exit_code,
            out_of_memory=out_of_memory,
            run_ms=run_ms,
            **state.sampler.figures(),
        )
        try:
            client.container_stats(job_id, stats)
        except ApiError as error:
            log.info("The API did not take job %s's statistics: %s", job_id, error)

    def _scratch_has_room(self) -> bool:
        """Whether the disk of the job containers' scratch volumes has the free space a job may
        need (ADR-108). A full disk would fail every job queued, so none is claimed until the
        sweep or an admin frees space; a job already running goes on."""
        path = self.settings.scratch_path
        if path is None:
            return True
        try:
            free = self.free_bytes(path)
        except OSError as error:
            log.error("Cannot read the free space at %s (%s), so no job is claimed.", path, error)
            return False
        if free >= self.settings.scratch_min_free_bytes:
            return self._files_have_room(path)
        log.error(
            "The scratch disk at %s has %.1f GiB free, under the %.1f GiB a job may need, so no "
            "job is claimed. Free space on the solver host; trying again in %.0f s.",
            path,
            free / 1024**3,
            self.settings.scratch_min_free_bytes / 1024**3,
            DISK_RETRY_SECONDS,
        )
        return False

    def _files_have_room(self, path: str) -> bool:
        """Whether the scratch disk has the free files (inodes) a job may need: the share of
        them that CLEARFEA_SCRATCH_MIN_FREE is of its bytes (M24.16). A disk whose counts cannot
        be read is judged by its free bytes alone."""
        try:
            disk = self.disk(path)
        except OSError:
            return True
        if disk.total_bytes <= 0:
            return True
        least = disk.total_files * self.settings.scratch_min_free_bytes / disk.total_bytes
        if disk.free_files >= least:
            return True
        log.error(
            "The scratch disk at %s has %d files (inodes) free of %d, under the %.0f a job may "
            "need, so no job is claimed. Remove files on the solver host; trying again in "
            "%.0f s.",
            path,
            disk.free_files,
            disk.total_files,
            least,
            DISK_RETRY_SECONDS,
        )
        return False

    def _image_software(self, image_id: str) -> WorkerSoftware | None:
        """The versions inside the image, which the claim records as what ran the job (ADR-032),
        read once per image by `python -m clearfea_worker software` in a short container."""
        if image_id in self._software:
            return self._software[image_id]
        name = f"clearfea-software-{self.settings.host}-{image_id.split(':')[-1][:12]}"
        self.docker.remove(name)
        container = self.docker.create_container(
            name,
            {
                "Image": image_id,
                # An image from before M24.15 refuses --relayed: its jobs need the network and the
                # worker token, which this manager gives no container.
                "Cmd": ["software", "--relayed"],
                "User": JOB_USER,
                "Labels": {HOST_LABEL: self.settings.host},
                "HostConfig": {
                    "NetworkMode": "none",
                    "ReadonlyRootfs": True,
                    "CapDrop": ["ALL"],
                    "SecurityOpt": ["no-new-privileges:true"],
                    "Tmpfs": {"/tmp": "rw,nosuid,nodev,size=64m"},
                },
            },
        )
        try:
            self.docker.start(container)
            code = self.docker.wait(container, SOFTWARE_TIMEOUT_SECONDS)
            output = self.docker.logs(container, tail=20)
        finally:
            self.docker.remove(container)
        try:
            if code != 0:
                raise ValueError(f"exit code {code}")
            line = [line for line in output.splitlines() if line.startswith("{")][-1]
            software = WorkerSoftware.model_validate(json.loads(line))
        except (ValueError, IndexError) as error:
            log.error(
                "The worker image %s did not report its software for jobs whose files and "
                "messages the manager relays (%s), so no job is claimed: an image from before "
                "M24.15 cannot run a job without the network. The image updater moves the "
                "manager onto that image once no job runs (docs/DEPLOYMENT.md 4.3). Its "
                "output:\n%s",
                self.settings.image,
                error,
                output.strip(),
            )
            return None
        log.info("Worker image %s: %s", image_id[:19], software.model_dump_json(by_alias=True))
        self._software[image_id] = software
        return software


def _gib(size: int | float) -> str:
    """A size for the log: in GiB, or in MiB under one."""
    return f"{size / 1024**3:.1f} GiB" if size >= 1024**3 else f"{size / 1024**2:.0f} MiB"


def _host_slots(row: SlotClassRow) -> HostSlots:
    """A row of the table as the check-in sends it (jobs.schema.json, HostSlots)."""
    extra = {} if row.cpusets is None else {"cpu_sets": list(row.cpusets)}
    return HostSlots(
        slot_class=row.slot_class,
        count=row.count,
        cpus=row.cpus,
        memory_bytes=row.memory_bytes,
        threads=row.threads,
        **extra,
    )


def _row_text(row: SlotClassRow) -> str:
    """Such as "standard 1 × (CPUs 0-5, 17.0 GiB, 1 thread)" for the log."""
    cpus = f"CPUs {' / '.join(row.cpusets)}" if row.cpusets else f"{row.cpus:g} CPU"
    return (
        f"{row.slot_class} {row.count} × ({cpus}, {row.memory_bytes / 1024**3:.1f} GiB, "
        f"{row.threads} thread{'s' if row.threads != 1 else ''})"
    )


def _default_client(settings: ManagerSettings, wid: str) -> ApiClient:
    worker = settings.worker
    access = None
    if worker.access_client_id and worker.access_client_secret:
        access = (worker.access_client_id, worker.access_client_secret)
    return ApiClient(worker.api_url, worker.worker_token, wid, access=access)
