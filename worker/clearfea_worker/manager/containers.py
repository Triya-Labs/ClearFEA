# SPDX-License-Identifier: AGPL-3.0-or-later
"""What a job container is: its hardened configuration, its labels and how the claimed job
reaches it (M12.1, ADR-107 item 3; M24.15, ADR-337: no network, no credential). Pure functions, so
the hardening is tested without Docker."""

import base64
import gzip
import re
from datetime import datetime
from typing import Any

from ..api import ClaimedJob
from ..solver import SLOT_THREADS
from .config import GVISOR, ManagerSettings, Slot
from .messages import INPUTS, JOB_IO, OUTPUTS, RELAYED

#: The variable that carries the claimed job into its container, as gzip-compressed JSON in
#: base64. One environment string may be up to 128 KiB on Linux; a job is a few kilobytes.
JOB_VARIABLE = "CLEARFEA_JOB"
MAX_JOB_VARIABLE_CHARS = 128 * 1024 - len(JOB_VARIABLE) - 2

#: Labels on every job container and scratch volume. A manager finds its own containers by
#: its host label after a restart, and each container's slot by its slot label (M23.1b). A
#: manager from before M23.1b labelled the lane instead ("solve" or "light"), which a later one
#: reads as its first Standard or Light slot.
HOST_LABEL = "clearfea.manager.host"
SLOT_LABEL = "clearfea.slot"
LANE_LABEL = "clearfea.lane"
JOB_LABEL = "clearfea.job"
JOB_TYPE_LABEL = "clearfea.job.type"
#: On a container whose files and messages the manager relays (M24.15): what it is, the worker id
#: that holds its job, and the claim as the API gave it, with its links, so that a restarted
#: manager can finish the job. A container reads none of its labels: it has no Docker socket.
IO_LABEL = "clearfea.job.io"
WORKER_LABEL = "clearfea.worker"
CLAIM_LABEL = "clearfea.claim"
#: The job's time limit in seconds, counted from its claim, where the claim gave one (M24.17,
#: ADR-345): a label of its own, so that the claim's label reads as before to a manager from
#: before M24.17, which follows the container without it.
LIMIT_LABEL = "clearfea.stop.after"

#: The worker image's own user (worker/Dockerfile), and where each job container's scratch
#: volume is mounted; the image creates /scratch owned by that user, which Docker copies to a
#: new volume.
JOB_USER = "10001:10001"
SCRATCH = "/scratch"


class JobTooLarge(Exception):
    """The claimed job does not fit in its container's environment."""


def encode_job(job: ClaimedJob) -> str:
    raw = job.model_dump_json(by_alias=True, exclude_unset=True).encode()
    encoded = base64.b64encode(gzip.compress(raw, mtime=0)).decode()
    if len(encoded) > MAX_JOB_VARIABLE_CHARS:
        raise JobTooLarge(
            f"Job {job.id} is {len(encoded)} characters encoded, more than one environment "
            f"variable holds ({MAX_JOB_VARIABLE_CHARS})."
        )
    return encoded


def decode_job(encoded: str) -> ClaimedJob:
    return ClaimedJob.model_validate_json(gzip.decompress(base64.b64decode(encoded)))


def without_limit(job: ClaimedJob) -> ClaimedJob:
    """The claim without its time limit (M24.17), which is the manager's to hold: as a job reads
    it, and as a manager from before M24.17 reads it from the container's label."""
    if job.stop_after_seconds is None:
        return job
    kept = job.model_dump(by_alias=True, exclude_unset=True, exclude={"stop_after_seconds"})
    return ClaimedJob.model_validate(kept)


def limit_of(labels_found: dict[str, str]) -> float | None:
    """The time limit a container's job was claimed with, from its label; None for a job without
    one, or a label that is not a number of seconds above zero."""
    try:
        seconds = float(labels_found[LIMIT_LABEL])
    except (KeyError, ValueError):
        return None
    return seconds if 0 < seconds < float("inf") else None


def without_links(job: ClaimedJob) -> ClaimedJob:
    """The claim as its container sees it: every file by its name and direction, and in place of
    its link where the manager puts it (downloads) or where the job leaves it (uploads)."""
    folder = {"download": INPUTS, "upload": OUTPUTS}
    transfers = [
        t.model_copy(update={"url": f"file://{SCRATCH}/{folder[t.direction]}/{t.name}"})
        for t in job.transfers
    ]
    return job.model_copy(update={"transfers": transfers})


def resource_name(job_id: str) -> str:
    """The container's and its scratch volume's name: Docker allows [a-zA-Z0-9_.-] after the
    first character."""
    return "clearfea-job-" + re.sub(r"[^a-zA-Z0-9_.-]", "-", job_id)


def worker_id(settings: ManagerSettings, slot: Slot) -> str:
    """The id a slot claims with, and its containers report as: ``<host>-<class>-<n>``, such as
    solver-1-standard-1 (M23.1b), from which the API reads the host. One per slot, since a claim
    fails the jobs the claiming worker id still holds (M8.4)."""
    return f"{settings.host}-{slot.name}"


#: The lane a manager from before M23.1b reads a slot's container as: the first Standard and Light
#: slots are its solve and light lanes, so on a rollback that restarts the manager while a job
#: runs, the older manager follows that container instead of stopping it (ADR-328).
OLDER_LANES = {"standard-1": "solve", "light-1": "light"}


def labels(settings: ManagerSettings, slot: Slot, job: ClaimedJob) -> dict[str, str]:
    """The labels of a job's scratch volume, and with relayed_labels its container's."""
    found = {
        HOST_LABEL: settings.host,
        SLOT_LABEL: slot.name,
        JOB_LABEL: job.id,
        JOB_TYPE_LABEL: job.type,
    }
    if slot.name in OLDER_LANES:
        found[LANE_LABEL] = OLDER_LANES[slot.name]
    return found


def relayed_labels(settings: ManagerSettings, slot: Slot, job: ClaimedJob) -> dict[str, str]:
    limit = {} if job.stop_after_seconds is None else {LIMIT_LABEL: str(job.stop_after_seconds)}
    return {
        **labels(settings, slot, job),
        IO_LABEL: RELAYED,
        WORKER_LABEL: worker_id(settings, slot),
        CLAIM_LABEL: encode_job(without_limit(job)),
        **limit,
    }


def container_worker_id(info: dict[str, Any] | None) -> str | None:
    """The worker id a job container's job was claimed under: its label, or the
    ``CLEARFEA_WORKER_ID`` a manager from before M24.15 gave it; None when it cannot be read."""
    config = (info or {}).get("Config") or {}
    held = (config.get("Labels") or {}).get(WORKER_LABEL)
    if held:
        return str(held)
    for item in config.get("Env") or []:
        name, _, value = str(item).partition("=")
        if name == "CLEARFEA_WORKER_ID" and value:
            return value
    return None


def relayed(labels_found: dict[str, str]) -> bool:
    """Whether a container's files and messages are this manager's to relay: one made since
    M24.15. One a manager from before made does its own transfers and heartbeats."""
    return labels_found.get(IO_LABEL) == RELAYED


def claim_of(labels_found: dict[str, str]) -> ClaimedJob | None:
    """The claim a relayed container's job was given, with its links; None when unreadable."""
    try:
        return decode_job(labels_found[CLAIM_LABEL])
    except (KeyError, ValueError):
        return None


def container_spec(
    settings: ManagerSettings,
    slot: Slot,
    job: ClaimedJob,
    image_id: str,
    host_cpus: int,
    runtime: str = "runc",
) -> dict[str, Any]:
    """The Engine API body that creates the job's container: the worker image running
    `python -m clearfea_worker job` for this one job, as a non-root user with no capabilities, a
    read-only root file system, its own scratch volume, hard memory and process limits, no swap
    and its slot's CPUs (ADR-107 item 3); and since M24.15 with no network and no credential:
    nothing of the API's address, no worker token, no Access token and no transfer link. The
    manager moves the job's files through Docker's archive calls and relays its messages, which
    the job writes to its standard output, held by the container's log options (ADR-337).
    ``runtime`` is the one the manager chose for the slot at its start (M24.18, ADR-367):
    ``runsc`` runs the container under gVisor, with gVisor's process limit; anything else under
    Docker's default."""
    env = {
        JOB_VARIABLE: encode_job(without_links(without_limit(job))),
        JOB_IO: RELAYED,
        # Job files, raw output among them, go to the scratch volume, not to memory.
        "TMPDIR": SCRATCH,
        "HOME": SCRATCH,
        # The slot's solver threads, which the job gives PaStiX alone (M23.5b, ADR-378).
        SLOT_THREADS: str(slot.threads),
    }
    host_config: dict[str, Any] = {
        "Memory": slot.memory_bytes,
        # Equal to Memory: no swap, so a job over its slot's memory is stopped, not slowed.
        "MemorySwap": slot.memory_bytes,
        "PidsLimit": settings.gvisor_pids_limit if runtime == GVISOR else settings.pids_limit,
        "ReadonlyRootfs": True,
        "CapDrop": ["ALL"],
        "SecurityOpt": ["no-new-privileges:true"],
        "Tmpfs": {"/tmp": f"rw,nosuid,nodev,size={settings.tmp_size}"},
        "Mounts": [
            {"Type": "volume", "Source": resource_name(job.id), "Target": SCRATCH},
        ],
        # No network at all, the loopback interface aside (SPEC 17.9 item 1, ADR-334 item 2).
        "NetworkMode": "none",
        # Reaps the solver's and LibreOffice's child processes, and passes signals on: a stop or
        # a cancel reaches the job as SIGTERM.
        "Init": True,
        "RestartPolicy": {"Name": "no"},
        # The log store the manager reads the job's messages from; Docker's own default driver
        # may be one it cannot read back.
        "LogConfig": {"Type": "json-file", "Config": {"max-size": "10m", "max-file": "2"}},
    }
    if runtime == GVISOR:
        host_config["Runtime"] = GVISOR
    if slot.cpuset is not None:
        host_config["CpusetCpus"] = slot.cpuset
    else:
        # Docker refuses more CPUs than the host has, which a small development machine may.
        host_config["NanoCpus"] = int(min(slot.cpus, host_cpus) * 1e9)
    return {
        "Image": image_id,
        "Cmd": ["job"],
        "User": JOB_USER,
        "WorkingDir": SCRATCH,
        "Env": [f"{name}={value}" for name, value in env.items()],
        "Labels": relayed_labels(settings, slot, job),
        "HostConfig": host_config,
    }


def docker_time(text: str | None) -> float | None:
    """Seconds since the epoch from a Docker timestamp such as 2026-10-22T16:04:05.123456789Z;
    None for Docker's zero time (never started or never finished) or nothing."""
    if not text or text.startswith("0001-"):
        return None
    match = re.match(r"^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d:\d\d)$", text)
    if match is None:
        return None
    fraction = (match.group(2) or ".0")[:7]
    zone = "+00:00" if match.group(3) == "Z" else match.group(3)
    return datetime.fromisoformat(f"{match.group(1)}{fraction}{zone}").timestamp()
