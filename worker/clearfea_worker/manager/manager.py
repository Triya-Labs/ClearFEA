# SPDX-License-Identifier: AGPL-3.0-or-later
"""The compute manager (M12.1, ADR-107): claims jobs through the API's claim route and runs each
in a fresh, hardened container of the worker image, one job at a time in each slot of the host's
slot table (SPEC 10.4; M23.1b, ADR-328).

The container does the job's work, transfers and heartbeats as a worker does (`python -m
clearfea_worker job`) and reports its own outcome. The manager watches it, reports a container
that ended without reporting (killed, out of memory, never started) as ClearFEA's fault, and
removes it with its scratch volume. It holds no state of record: after a restart it finds its
containers by their labels, follows the ones still running and clears up the rest.

For support (M12.3, ADR-109) it samples each job container's statistics every 5 s and sends what
the container used once it has ended, and sends the host's load with each check-in, beside its
slot table and the worker image's tag (SPEC 17.5). Each slot claims under a worker id of its own,
naming its class; an API from before M23.1a refuses both the table and the class, and the manager
then checks in and claims without them, as a manager from before M23.1b did.
"""

import json
import logging
import os
import re
import shutil
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from ..api import AccessBlocked, ApiClient, ApiError, ClaimedJob
from ..config import ConfigError
from ..runner import ACCESS_BACKOFF_MAX_SECONDS
from ..spec.jobs_schema import ContainerStats, HostLoad, HostSlots, SlotClass, WorkerSoftware
from ..versions import clearfea_version
from .config import SLOT_TABLE, ManagerSettings, Slot, SlotClassRow, table_misfit
from .containers import (
    HOST_LABEL,
    JOB_LABEL,
    JOB_TYPE_LABEL,
    JOB_USER,
    LANE_LABEL,
    SLOT_LABEL,
    JobTooLarge,
    container_spec,
    container_worker_id,
    docker_time,
    resource_name,
    worker_id,
)
from .docker import DockerClient, DockerError
from .stats import SAMPLE_SECONDS, ContainerSampler, CpuTimes, host_load

log = logging.getLogger(__name__)

#: Failure causes the manager reports for a job whose container ended without reporting.
CONTAINER_EXITED = "container_exited"
CONTAINER_START_FAILED = "container_start_failed"
JOB_TIMEOUT = "job_timeout"
OUT_OF_MEMORY = "out_of_memory"

#: Pause before checking in again after a check-in failed.
CHECK_IN_RETRY_SECONDS = 30.0
#: Pause before looking for a missing worker image again.
IMAGE_RETRY_SECONDS = 60.0
#: Pause before looking at the scratch disk again after it was too full to claim a job.
DISK_RETRY_SECONDS = 60.0
#: Longest wait for the short container that reports an image's software versions.
SOFTWARE_TIMEOUT_SECONDS = 120.0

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
    #: The running container's statistics so far, and when to sample them next (manager clock).
    sampler: ContainerSampler = field(default_factory=ContainerSampler)
    next_sample: float = 0.0
    #: When the slot next asks for a job (manager clock), and the pause after that while idle.
    next_claim: float = 0.0
    idle_pause: float = 0.0
    blocked: int = 0


@dataclass
class _Clocks:
    #: For scheduling claims.
    monotonic: Callable[[], float] = time.monotonic
    #: For comparing with Docker's timestamps.
    wall: Callable[[], float] = time.time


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
        by_name = {s.slot.name: s for s in self._slots}
        for summary in self.docker.containers(f"{HOST_LABEL}={self.settings.host}"):
            labels = summary.get("Labels") or {}
            state = self._slot_of(by_name, labels)
            container = summary["Id"]
            job_id = labels.get(JOB_LABEL)
            running = summary.get("State") == "running"
            if state is not None and job_id and running and state.container is None:
                state.container, state.job_id = container, job_id
                state.job_type = labels.get(JOB_TYPE_LABEL)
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
                    labels.get(SLOT_LABEL) or labels.get(LANE_LABEL) or "of its name",
                )
                self.docker.kill(container)
                self.docker.wait(container, SOFTWARE_TIMEOUT_SECONDS)
            # Reported through the slot it ran in; one this table has no slot for, through the
            # first slot, under the worker id the container was given.
            reporter = state or self._slots[0]
            self._finish(reporter, container, job_id, labels.get(JOB_TYPE_LABEL))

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
        log.info("Manager stopping; job containers keep running and are followed after a restart")

    def tick(self) -> None:
        if self.clocks.monotonic() >= self._next_check_in:
            self._check_in()
        for state in self._slots:
            if state.container is not None:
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
        state.timed_out = False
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
        if not self._scratch_has_room():
            state.next_claim = now + DISK_RETRY_SECONDS
            return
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
        """One claim for the slot, naming its class; asked again without it when the API is older
        than the slot classes (HTTP 400), except for a Quick slot, which then asks nothing."""
        types = list(state.slot.job_types)
        try:
            return state.client.claim(types, software=software, slot_class=slot_class)
        except ApiError as error:
            if slot_class is None or isinstance(error, AccessBlocked) or error.status != 400:
                raise
            refused = error
        if slot_class == "quick":
            return None
        # Only a claim the API takes without the class says the class was what it refused; one
        # refused again (an unknown machine size) is refused for another reason, said by the caller.
        job = state.client.claim(types, software=software)
        self._slots_taken(False, refused)
        return job

    def _start_job(self, state: _SlotState, job: ClaimedJob, image_id: str) -> None:
        name = resource_name(job.id)
        container = None
        try:
            spec = container_spec(self.settings, state.slot, job, image_id, self._host_cpus)
            self.docker.create_volume(name, spec["Labels"])
            container = self.docker.create_container(name, spec)
            self.docker.start(container)
        except (DockerError, JobTooLarge) as error:
            log.error("Job %s's container did not start: %s", job.id, error)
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
                self.docker.remove_volume(name)
            except DockerError as cleanup:
                log.warning("Clearing up job %s's container: %s", job.id, cleanup)
            # Wait before the next claim, so a broken Docker set-up does not fail the queue.
            state.next_claim = self.clocks.monotonic() + IMAGE_RETRY_SECONDS
            return
        state.container, state.job_id, state.job_type = container, job.id, job.type
        state.job_worker_id = state.worker_id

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
            return True
        log.error(
            "The scratch disk at %s has %.1f GiB free, under the %.1f GiB a job may need, so no "
            "job is claimed. Free space on the solver host; trying again in %.0f s.",
            path,
            free / 1024**3,
            self.settings.scratch_min_free_bytes / 1024**3,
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
                "Cmd": ["software"],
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
                "The worker image %s did not report its software (%s); its output:\n%s",
                self.settings.image,
                error,
                output.strip(),
            )
            return None
        log.info("Worker image %s: %s", image_id[:19], software.model_dump_json(by_alias=True))
        self._software[image_id] = software
        return software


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
