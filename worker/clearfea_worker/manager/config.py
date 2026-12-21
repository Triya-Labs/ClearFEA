# SPDX-License-Identifier: AGPL-3.0-or-later
"""Compute manager settings, read from environment variables (M12.1, ADR-107), and the host's slot
table (SPEC 10.4; M23.1b, ADR-328).

A host runs its jobs in slots, one job container at a time in each. A slot belongs to a class
(standard, quick or light) whose slots are alike but for the CPUs each is pinned to. Without
``CLEARFEA_SLOT_TABLE`` the table is SPEC 10.4's table 1, read from the two lanes' settings a host
already has (``CLEARFEA_SOLVE_*`` as its one Standard slot, ``CLEARFEA_LIGHT_*`` as its one Light
slot), so a host whose settings file names nothing new runs as it did (ADR-321 reading 4).
"""

import logging
import os
import re
import socket
from collections.abc import Mapping
from dataclasses import dataclass, replace

from ..config import ConfigError, Settings, load_settings
from ..spec.jobs_schema import JobType, SlotClass

#: The classes of SPEC 10.4, in the order a table lists them and the manager claims for them.
SLOT_CLASSES: tuple[SlotClass, ...] = ("standard", "quick", "light")

#: Starting values from ADR-107 for a host of 8 vCPU and 24 GB; M12.6 measures them.
#: A prepare job (M20.3c, SPEC 3.8 rule 4, 17.4) runs in the light lane, as the import does.
LIGHT_TYPES: tuple[JobType, ...] = ("noop", "import", "prepare", "mesh", "report")
SOLVE_TYPES: tuple[JobType, ...] = ("solve",)

#: The job types each class asks for (SPEC 10.4): solves in Standard and Quick slots (the API
#: offers a Quick slot nothing until the lanes of M23.2a give it the quick lane's solves), the rest
#: in Light slots. The API gives a claim only what its class takes (M23.1a, ADR-325).
CLASS_JOB_TYPES: dict[SlotClass, tuple[JobType, ...]] = {
    "standard": SOLVE_TYPES,
    "quick": SOLVE_TYPES,
    "light": LIGHT_TYPES,
}

#: The bounds the API's check-in takes (jobs.schema.json, HostSlots).
MAX_SLOTS_PER_CLASS = 64
MAX_CPUS = 1024.0
MIN_CPUS = 0.01
MAX_THREADS = 256
#: The solver threads of a Standard slot (SPEC 10.2, 10.4; ADR-321 reading 8, M23.5b, ADR-378):
#: with every slot busy, PaStiX on two threads saved 23 and 37 percent on the host benchmark's two
#: sizes with the same results (M23.4b, ADR-377), more than reading 8's 15. More were not measured.
#: Quick and Light slots stay on one; the job gives the count to PaStiX alone (``solver.py``).
STANDARD_THREADS = 2


def standard_threads(cpus: float) -> int:
    """A Standard slot's threads when its settings name none: STANDARD_THREADS, or one where the
    slot has fewer CPUs than that, so the solver's threads never wait for each other's CPU."""
    return STANDARD_THREADS if cpus >= STANDARD_THREADS else 1


#: The least memory a slot of CLEARFEA_SLOT_TABLE may have. Docker refuses a container under 6 MiB
#: and reads 0 as no limit at all, so a value typed without its unit (memory=17 for 17g, or
#: memory=0.5) would fail every job of the slot, or run it with no memory limit and no swap limit.
MIN_SLOT_MEMORY = 64 * 1024**2

#: What a job may hold in its scratch volume, in bytes and in files, where a host's settings name
#: no other (M24.16, ADR-347): several times what the largest jobs on record write, and together
#: with the free space the manager keeps (20 GiB) inside the 100 GB disk of the host of
#: docs/DEPLOYMENT.md 4.1. A solve's raw output and result files are the large ones; an import, a
#: preparation or a mesh writes far less, and a report holds its run's files beside its own.
DEFAULT_SCRATCH_BYTES: dict[SlotClass, int] = {
    "standard": 32 * 1024**3,
    "quick": 8 * 1024**3,
    "light": 12 * 1024**3,
}
DEFAULT_SCRATCH_FILES = 100_000
#: The least and the most a slot's scratch may be set to: under the least no file system of the
#: cap's size can be made with room for a job's folders, and the most is what one file of an
#: ext4 file system with 4 KiB blocks holds.
MIN_SCRATCH_BYTES = 64 * 1024**2
MAX_SCRATCH_BYTES = 16 * 1024**4
MIN_SCRATCH_FILES = 1_000
#: The least a slot's default cap is brought down to on a disk that does not hold the defaults.
MIN_FITTED_SCRATCH_BYTES = 1024**3
MAX_SCRATCH_FILES = 100_000_000

#: The runtimes a slot's job containers may run under (M24.18, ADR-367): ``runc``, Docker's
#: default; ``runsc``, gVisor, a kernel of its own between the job and the host's (SPEC 17.9 item
#: 4); ``auto``, gVisor where Docker lists it and Docker's default where it does not.
RUNTIMES = ("auto", "runsc", "runc")
GVISOR = "runsc"
#: The setting that chooses the Light slots' runtime on a host, and its default.
LIGHT_RUNTIME = "CLEARFEA_LIGHT_RUNTIME"
#: The process limit of a job container under gVisor (M24.18, ADR-367). The control group then
#: counts gVisor's own threads (some 25) and about two for each of the job's processes and threads,
#: and Docker ends the container, with no error inside it, when the count reaches the limit. 2,048
#: leaves a job about the thousand processes the limit of 1,024 leaves it under Docker's default,
#: and is over forty times the most any Light job reached under gVisor (47, a report with
#: LibreOffice; docs/SECURITY.md section 4).
GVISOR_PIDS_LIMIT = 2048


@dataclass(frozen=True)
class SlotClassRow:
    """One row of the slot table: ``count`` slots of a class, each a container held to these
    limits. The check-in sends it as it is (``HostSlots``)."""

    slot_class: SlotClass
    count: int
    #: Whole or fractional CPUs of each slot's container: the size of its CPU set when pinned.
    cpus: float
    memory_bytes: int
    #: The CPUs each slot's container is pinned to, in Docker's form ("0-5", "6"), one per slot
    #: in order. None leaves them free to run on any CPU, held to ``cpus`` by the scheduler.
    cpusets: tuple[str, ...] | None = None
    #: The solver threads each slot's job is given (M23.5b): STANDARD_THREADS in a Standard slot of
    #: two CPUs or more unless its settings say 1, one in every other.
    threads: int = 1
    #: What each slot's job may hold in its scratch volume, in bytes and in files (M24.16); None
    #: is the class's default.
    scratch_bytes: int | None = None
    scratch_files: int | None = None
    #: The runtime of each slot's job containers, one of RUNTIMES (M24.18); None is the class's
    #: default: ``auto`` for Light slots (the host's CLEARFEA_LIGHT_RUNTIME when its settings are
    #: read), Docker's default for the rest.
    runtime: str | None = None

    def slots(self) -> tuple["Slot", ...]:
        return tuple(
            Slot(
                slot_class=self.slot_class,
                number=number,
                cpus=self.cpus,
                memory_bytes=self.memory_bytes,
                cpuset=None if self.cpusets is None else self.cpusets[number - 1],
                threads=self.threads,
                scratch_bytes=self.scratch_bytes or DEFAULT_SCRATCH_BYTES[self.slot_class],
                scratch_files=self.scratch_files or DEFAULT_SCRATCH_FILES,
                runtime=self.runtime or ("auto" if self.slot_class == "light" else "runc"),
            )
            for number in range(1, self.count + 1)
        )


@dataclass(frozen=True)
class Slot:
    """One slot: one job at a time of its class's job types, in a container held to these limits."""

    slot_class: SlotClass
    #: Its place among its class's slots, from 1.
    number: int
    cpus: float
    memory_bytes: int
    cpuset: str | None = None
    threads: int = 1
    #: The most the slot's job may hold in its scratch volume, in bytes and in files (M24.16).
    scratch_bytes: int = DEFAULT_SCRATCH_BYTES["light"]
    scratch_files: int = DEFAULT_SCRATCH_FILES
    #: The runtime asked for its job containers, one of RUNTIMES; the manager reads ``auto`` as
    #: runsc or runc at its start, by what Docker lists (M24.18).
    runtime: str = "runc"

    @property
    def name(self) -> str:
        """Such as standard-1: the slot's part of its worker id and its containers' label."""
        return f"{self.slot_class}-{self.number}"

    @property
    def job_types(self) -> tuple[JobType, ...]:
        return CLASS_JOB_TYPES[self.slot_class]


@dataclass(frozen=True)
class ManagerSettings:
    #: The API address, worker token and Access service token, as for a worker.
    worker: Settings
    #: This host's name; each slot claims as ``<host>-<class>-<n>``.
    host: str
    #: The worker image each job container runs.
    image: str
    #: The slot table, one row per class, in the order of SLOT_CLASSES.
    table: tuple[SlotClassRow, ...]
    #: Whether the table is CLEARFEA_SLOT_TABLE's, checked against the machine at start; table 1
    #: read from the lanes' settings is not, as those settings never were.
    table_given: bool = False
    docker_socket: str = "/var/run/docker.sock"
    #: Most processes and threads in one job container under Docker's default runtime, and under
    #: gVisor, whose own threads the control group counts as well (M24.18).
    pids_limit: int = 1024
    gvisor_pids_limit: int = GVISOR_PIDS_LIMIT
    #: Size of the in-memory /tmp of a job container; the job's files go to its scratch volume.
    tmp_size: str = "256m"
    #: First pause between claims of an idle slot; it doubles while nothing is queued, up to
    #: ``idle_poll_max_seconds``.
    poll_seconds: float = 2.0
    idle_poll_max_seconds: float = 15.0
    #: A job container still running after this long is killed: above the 12-hour stop-limit
    #: ceiling, so it only catches a job that stopped answering its heartbeats.
    job_max_seconds: float = 13 * 3600.0
    #: How long a job container may go on after the API asked it to stop or cancel and the
    #: manager passed that on as SIGTERM, before the manager kills it (M24.15, ADR-337).
    stop_grace_seconds: float = 60.0
    #: The file system whose free space the check-ins report (M12.3); None: ``scratch_path``,
    #: else Docker's data directory when the manager can see it, else its own root.
    disk_path: str | None = None
    #: A folder on the disk that holds the job containers' scratch volumes (Docker's data root,
    #: mounted into the manager), and the free space below which no job is claimed (ADR-108).
    #: None leaves the disk unchecked, as on a development machine.
    scratch_path: str | None = None
    scratch_min_free_bytes: int = 20 * 1024**3

    @property
    def slots(self) -> tuple[Slot, ...]:
        """Every slot of the table, class by class."""
        return tuple(slot for row in self.table for slot in row.slots())


#: The two lanes as built (ADR-107, kept by M12.6, ADR-132), read as SPEC 10.4's table 1 when a
#: host's settings name no table: the solve lane is its Standard slot, the light lane its Light
#: slot.
DEFAULT_STANDARD = SlotClassRow(
    "standard", 1, cpus=6.0, memory_bytes=17 * 1024**3, threads=STANDARD_THREADS
)
DEFAULT_LIGHT = SlotClassRow("light", 1, cpus=1.0, memory_bytes=4 * 1024**3)
#: The prefix of each lane's settings (CLEARFEA_SOLVE_CPUS and so on).
LANE_PREFIXES: dict[SlotClass, str] = {"standard": "CLEARFEA_SOLVE", "light": "CLEARFEA_LIGHT"}

#: The setting that describes any other table (M23.1b), one line in the host's settings file.
SLOT_TABLE = "CLEARFEA_SLOT_TABLE"
#: The settings that cap every slot's scratch on a host (M24.16), for a host whose disk is
#: smaller, or larger, than the defaults are for.
SCRATCH_MAX = "CLEARFEA_SCRATCH_MAX"
SCRATCH_FILES_MAX = "CLEARFEA_SCRATCH_FILES_MAX"
#: An example of the line, for the words of a refusal: SPEC 10.4's table 2.
SLOT_TABLE_EXAMPLE = (
    "standard cpus=2 memory=18g; quick count=2 cpus=1 memory=8g; light count=2 cpus=1 memory=4g"
)

_TABLE_WORDS = ("count", "cpus", "cpuset", "memory", "threads", "scratch", "files", "runtime")
_HOST_NAME = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
#: Docker's form of a CPU set, as the API's check-in takes it.
_CPUSET = re.compile(r"^\d{1,4}(-\d{1,4})?(,\d{1,4}(-\d{1,4})?)*$")
_MEMORY = re.compile(r"^(\d+(?:\.\d+)?)\s*([kmg]?)i?b?$", re.IGNORECASE)
_UNITS = {"": 1, "k": 1024, "m": 1024**2, "g": 1024**3}


def parse_memory(name: str, raw: str) -> int:
    """Bytes from "17g", "4096m" or a plain number of bytes."""
    match = _MEMORY.match(raw.strip())
    if match is None or float(match.group(1)) <= 0:
        raise ConfigError(f"{name} must be an amount of memory such as 4g or 4096m, got {raw!r}.")
    return int(float(match.group(1)) * _UNITS[match.group(2).lower()])


def cpu_ids(name: str, cpuset: str) -> frozenset[int]:
    """The CPUs a set in Docker's form names: "0-5,7" is 0 to 5 and 7."""
    if not _CPUSET.match(cpuset):
        raise ConfigError(f"{name} must list CPUs such as 0-5 or 6, got {cpuset!r}.")
    ids: set[int] = set()
    for part in cpuset.split(","):
        first, _, last = part.partition("-")
        start, end = int(first), int(last or first)
        if end < start:
            raise ConfigError(
                f"{name} names the CPUs {part}, which run backwards; write {end}-{start}."
            )
        ids.update(range(start, end + 1))
    return frozenset(ids)


def _positive(env: Mapping[str, str], name: str, default: float) -> float:
    raw = env.get(name, "").strip()
    if raw == "":
        return default
    try:
        value = float(raw)
    except ValueError:
        raise ConfigError(f"{name} must be a number, got {raw!r}.") from None
    if value <= 0:
        raise ConfigError(f"{name} must be greater than zero, got {raw!r}.")
    return value


def fitted_caps(table: "tuple[SlotClassRow, ...]", room: int | None) -> dict[str, int]:
    """Each slot's scratch cap in bytes, by its name, on a disk with ``room`` bytes free beyond
    what a claim needs (None: not known). A cap the host's settings name stands. The classes'
    defaults are for the disk of docs/DEPLOYMENT.md 4.1; where the caps of all slots would be
    more than the room, the default ones are brought down in proportion until they fit, to
    whole MiB and never under 1 GiB, so that a host with a small disk needs no setting."""
    caps: dict[str, int] = {}
    named = 0
    defaults: list[str] = []
    for row in table:
        for slot in row.slots():
            caps[slot.name] = slot.scratch_bytes
            if row.scratch_bytes is None:
                defaults.append(slot.name)
            else:
                named += slot.scratch_bytes
    wanted = sum(caps[name] for name in defaults)
    if room is None or not defaults or named + wanted <= room:
        return caps
    share = max(0, room - named) / wanted
    mib = 1024**2
    for name in defaults:
        caps[name] = max(MIN_FITTED_SCRATCH_BYTES, int(caps[name] * share) // mib * mib)
    return caps


def scratch_bytes(name: str, raw: str) -> int:
    """A scratch cap in bytes from "32g" or "8192m", within what a file system of its size can
    be."""
    value = parse_memory(name, raw)
    if not MIN_SCRATCH_BYTES <= value <= MAX_SCRATCH_BYTES:
        raise ConfigError(
            f"{name} must be from {MIN_SCRATCH_BYTES // 1024**2}m to "
            f"{MAX_SCRATCH_BYTES // 1024**3}g of disk, got {raw!r}. Write the amount with its "
            "unit, such as 32g."
        )
    return value


def scratch_files(name: str, raw: str) -> int:
    """A scratch cap in files, a whole number."""
    raw = raw.strip()
    if (
        not (raw.isascii() and raw.isdigit())
        or not MIN_SCRATCH_FILES <= int(raw) <= MAX_SCRATCH_FILES
    ):
        raise ConfigError(
            f"{name} must be a whole number of files from {MIN_SCRATCH_FILES} to "
            f"{MAX_SCRATCH_FILES}, got {raw!r}."
        )
    return int(raw)


def runtime(name: str, raw: str) -> str:
    """A runtime of RUNTIMES, as a setting or a slot table word names it."""
    value = raw.strip().lower()
    if value not in RUNTIMES:
        raise ConfigError(
            f"{name} must be auto, runsc (gVisor) or runc (Docker's default), got {raw!r}."
        )
    return value


def _host_scratch(env: Mapping[str, str]) -> tuple[int | None, int | None]:
    """CLEARFEA_SCRATCH_MAX and CLEARFEA_SCRATCH_FILES_MAX: the caps of every slot whose entry
    of the slot table names none of its own; None leaves a class its default."""
    most = env.get(SCRATCH_MAX, "").strip()
    files = env.get(SCRATCH_FILES_MAX, "").strip()
    return (
        scratch_bytes(SCRATCH_MAX, most) if most else None,
        scratch_files(SCRATCH_FILES_MAX, files) if files else None,
    )


def _lane_row(env: Mapping[str, str], default: SlotClassRow) -> SlotClassRow:
    """A slot of table 1 from a lane's settings, read as they always were: a pinned lane has the
    CPUs of its set, an unpinned one ``*_CPUS``. Its Standard slot runs PaStiX on
    ``standard_threads`` of its CPUs (M23.5b)."""
    prefix = LANE_PREFIXES[default.slot_class]
    memory = env.get(f"{prefix}_MEMORY", "").strip()
    cpuset = env.get(f"{prefix}_CPUSET", "").strip() or None
    cpus = _positive(env, f"{prefix}_CPUS", default.cpus)
    if cpuset is not None:
        cpus = float(len(cpu_ids(f"{prefix}_CPUSET", cpuset)))
    return SlotClassRow(
        slot_class=default.slot_class,
        count=1,
        cpus=cpus,
        memory_bytes=parse_memory(f"{prefix}_MEMORY", memory) if memory else default.memory_bytes,
        cpusets=None if cpuset is None else (cpuset,),
        threads=standard_threads(cpus) if default.slot_class == "standard" else 1,
    )


def _whole(where: str, key: str, raw: str, top: int) -> int:
    # isdigit() alone takes "²", which int() refuses with a traceback.
    if not (raw.isascii() and raw.isdigit()) or not 1 <= int(raw) <= top:
        raise ConfigError(f"{where}: {key} must be a whole number from 1 to {top}, got {raw!r}.")
    return int(raw)


def _table_row(entry: str) -> SlotClassRow:
    """One entry of CLEARFEA_SLOT_TABLE: a class, then ``name=value`` words."""
    words = entry.split()
    first = words[0].lower()
    if first not in SLOT_CLASSES:
        raise ConfigError(
            f"{SLOT_TABLE}: {words[0]!r} is not a slot class. Begin each entry with standard, "
            f"quick or light, such as: {SLOT_TABLE_EXAMPLE}"
        )
    slot_class = next(c for c in SLOT_CLASSES if c == first)
    where = f"{SLOT_TABLE}, the {slot_class} entry"
    values: dict[str, str] = {}
    cpusets: list[str] = []
    for word in words[1:]:
        key, equals, value = word.partition("=")
        key = key.lower()
        if not equals or key not in _TABLE_WORDS or not value:
            raise ConfigError(
                f"{where}: {word!r} is not one of count=, cpus=, cpuset=, memory=, threads=, "
                "scratch=, files= or runtime= with a value, such as memory=8g."
            )
        if key == "cpuset":
            cpusets.append(value)
        elif key in values:
            raise ConfigError(f"{where}: {key}= is given twice; give it once.")
        else:
            values[key] = value
    count = _whole(where, "count", values["count"], MAX_SLOTS_PER_CLASS) if "count" in values else 1
    asked = (
        _whole(where, "threads", values["threads"], MAX_THREADS) if "threads" in values else None
    )
    if "memory" not in values:
        raise ConfigError(f"{where}: give each slot's memory, such as memory=8g.")
    memory = parse_memory(f"{where}: memory", values["memory"])
    if memory < MIN_SLOT_MEMORY:
        raise ConfigError(
            f"{where}: memory={values['memory']} is {memory} bytes, under the "
            f"{MIN_SLOT_MEMORY // 1024**2} MiB a slot needs. Write the amount with its unit, such "
            "as memory=17g or memory=4096m."
        )
    cpus: float | None = None
    if "cpus" in values:
        try:
            cpus = float(values["cpus"])
        except ValueError:
            raise ConfigError(f"{where}: cpus must be a number, got {values['cpus']!r}.") from None
        if not MIN_CPUS <= cpus <= MAX_CPUS:
            raise ConfigError(
                f"{where}: cpus must be from {MIN_CPUS} to {MAX_CPUS:g}, got {values['cpus']!r}."
            )
    if cpusets:
        if len(cpusets) != count:
            raise ConfigError(
                f"{where}: {len(cpusets)} cpuset= for {count} slots; give one cpuset= per slot, "
                "such as count=2 cpuset=2 cpuset=3, or none."
            )
        sizes = {len(cpu_ids(f"{where}: cpuset", cpuset)) for cpuset in cpusets}
        if len(sizes) > 1:
            raise ConfigError(
                f"{where}: the CPU sets {', '.join(cpusets)} are not all the same size; the "
                "slots of a class are alike, so give each the same number of CPUs."
            )
        size = float(sizes.pop())
        if cpus is not None and cpus != size:
            raise ConfigError(
                f"{where}: cpus={values['cpus']} but each CPU set has {size:g} CPUs; give cpus= or "
                "cpuset=, or make them agree."
            )
        cpus = size
    if cpus is None:
        raise ConfigError(
            f"{where}: give each slot's CPUs, as cpus=2, or the CPUs it is pinned to, as "
            "cpuset=0-1."
        )
    return SlotClassRow(
        slot_class=slot_class,
        count=count,
        cpus=cpus,
        memory_bytes=memory,
        cpusets=tuple(cpusets) or None,
        threads=_slot_threads(where, slot_class, asked, cpus),
        scratch_bytes=scratch_bytes(f"{where}: scratch", values["scratch"])
        if "scratch" in values
        else None,
        scratch_files=scratch_files(f"{where}: files", values["files"])
        if "files" in values
        else None,
        runtime=runtime(f"{where}: runtime", values["runtime"]) if "runtime" in values else None,
    )


def _slot_threads(where: str, slot_class: SlotClass, asked: int | None, cpus: float) -> int:
    """The solver threads of an entry's slots (M23.5b, ADR-321 reading 8): a Standard slot's
    ``standard_threads`` unless threads= gives 1, or STANDARD_THREADS where it has the CPUs; a
    Quick or Light slot's one."""
    if slot_class != "standard":
        if asked not in (None, 1):
            raise ConfigError(
                f"{where}: threads={asked}, but a {slot_class} slot's solver runs on one thread. "
                "Leave threads= out."
            )
        return 1
    if asked is None:
        return standard_threads(cpus)
    if asked > STANDARD_THREADS:
        raise ConfigError(
            f"{where}: threads={asked}, but the solver runs on at most {STANDARD_THREADS} threads "
            f"in a Standard slot, the count the host benchmark measured. Give threads=1 or "
            f"threads={STANDARD_THREADS}, or leave threads= out."
        )
    if asked > cpus:
        raise ConfigError(
            f"{where}: threads={asked}, but each slot has {cpus:g} CPUs. Give the slot at least "
            f"{asked} CPUs, or threads=1."
        )
    return asked


def parse_slot_table(raw: str) -> tuple[SlotClassRow, ...]:
    """CLEARFEA_SLOT_TABLE: entries separated by semicolons, each a class and its slots' limits,
    such as SPEC 10.4's table 2 ``SLOT_TABLE_EXAMPLE``. Every class once at most, and one slot at
    least. A host need not have every class (SPEC 10.4, M23.1c, ADR-372): solves run in Standard
    slots (and in Quick ones the quick lane's), imports, preparations, meshes and reports in Light
    slots only, so a host without a class takes none of its jobs, which `classes_not_taken` says
    at the manager's start, and another host of the server takes them."""
    rows: dict[SlotClass, SlotClassRow] = {}
    for entry in raw.split(";"):
        if not entry.strip():
            continue
        row = _table_row(entry)
        if row.slot_class in rows:
            raise ConfigError(
                f"{SLOT_TABLE} names the class {row.slot_class} twice; give each class once, with "
                "its count."
            )
        rows[row.slot_class] = row
    if not rows:
        raise ConfigError(
            f"{SLOT_TABLE} names no slot, so this host would take no job. Add at least one entry, "
            f"a class and its slots' CPUs and memory, such as light cpus=1 memory=4g, as in: "
            f"{SLOT_TABLE_EXAMPLE}; or leave {SLOT_TABLE} out for table 1."
        )
    return tuple(rows[c] for c in SLOT_CLASSES if c in rows)


def classes_not_taken(table: tuple[SlotClassRow, ...]) -> tuple[str, ...]:
    """What the jobs of a table without a Standard or a Light slot are that this host takes none
    of, one line each, for the manager's log at its start (M23.1c); none for a table with both."""
    classes = {row.slot_class for row in table}
    lines: list[str] = []
    if "standard" not in classes:
        if "quick" in classes:
            lines.append(
                "No Standard slot: this host takes no solve outside the quick lane, and its "
                "Quick slots take a job only from a server that offers them the quick lane's "
                "solves (the lanes of M23.2a); until then they take none. Other solves wait for "
                "a host with a Standard slot."
            )
        else:
            lines.append(
                "No Standard slot: this host takes no solve. Solves wait for a host with a "
                "Standard slot."
            )
    if "light" not in classes:
        lines.append(
            "No Light slot: this host takes no import, preparation, mesh or report. They wait "
            "for a host with a Light slot."
        )
    return tuple(lines)


def _gib(memory_bytes: int) -> str:
    return f"{memory_bytes / 1024**3:.1f} GiB"


def table_problem(table: tuple[SlotClassRow, ...], cpus: int, memory_bytes: int) -> str | None:
    """Why the table does not fit a machine of ``cpus`` CPUs and ``memory_bytes`` of memory, and
    what to change, or None when it fits (`table_misfit`)."""
    misfit = table_misfit(table, cpus, memory_bytes)
    return None if misfit is None else " ".join(misfit)


def table_misfit(
    table: tuple[SlotClassRow, ...], cpus: int, memory_bytes: int
) -> tuple[str, str] | None:
    """Why the table does not fit a machine of ``cpus`` CPUs and ``memory_bytes`` of memory, and
    what to change, or None when it fits: more CPUs or memory in all than the machine has, a CPU
    set that names a CPU it does not have, or a CPU given to two slots."""
    parts = ", ".join(f"{row.slot_class} {row.count} × {row.cpus:g}" for row in table)
    asked = sum(row.count * row.cpus for row in table)
    if asked > cpus:
        return (
            f"The slot table asks for {asked:g} CPUs in all ({parts}), and this machine has "
            f"{cpus}.",
            "Give fewer slots or fewer CPUs to each.",
        )
    memory = sum(row.count * row.memory_bytes for row in table)
    if memory > memory_bytes:
        each = ", ".join(
            f"{row.slot_class} {row.count} × {_gib(row.memory_bytes)}" for row in table
        )
        return (
            f"The slot table asks for {_gib(memory)} of memory in all ({each}), and this machine "
            f"has {_gib(memory_bytes)}.",
            "Give fewer slots or less memory to each.",
        )
    owner: dict[int, str] = {}
    for row in table:
        for slot in row.slots():
            if slot.cpuset is None:
                continue
            for cpu in sorted(cpu_ids(slot.name, slot.cpuset)):
                if cpu >= cpus:
                    return (
                        f"The slot {slot.name} is pinned to CPU {cpu}, and this machine's CPUs "
                        f"are 0 to {cpus - 1}.",
                        "Pin it to CPUs the machine has.",
                    )
                if cpu in owner:
                    return (
                        f"CPU {cpu} is pinned to two slots, {owner[cpu]} and {slot.name}.",
                        "Give each slot CPUs of its own.",
                    )
                owner[cpu] = slot.name
    return None


def load_manager_settings(env: Mapping[str, str] | None = None) -> ManagerSettings:
    env = os.environ if env is None else env
    worker = load_settings(env)
    host = env.get("CLEARFEA_HOST_NAME", "").strip() or socket.gethostname()
    if not _HOST_NAME.match(host):
        raise ConfigError(
            "CLEARFEA_HOST_NAME must be 1 to 64 letters, digits, dots, dashes or underscores, "
            f"got {host!r}."
        )
    pids = _positive(env, "CLEARFEA_JOB_PIDS_LIMIT", 1024)
    gvisor_pids = _positive(env, "CLEARFEA_GVISOR_PIDS_LIMIT", GVISOR_PIDS_LIMIT)
    light = env.get(LIGHT_RUNTIME, "").strip()
    light_runtime = runtime(LIGHT_RUNTIME, light) if light else "auto"
    if env.get("CLEARFEA_JOB_NETWORK", "").strip():
        # A host's settings file from before M24.15 may name it; nothing needs it now.
        logging.getLogger(__name__).info(
            "CLEARFEA_JOB_NETWORK is no longer read: a job container has no network (M24.15). "
            "Its line in the settings file may go."
        )
    raw_table = env.get(SLOT_TABLE, "").strip()
    # A table given replaces the lanes' settings, which are then not read at all.
    table = (
        parse_slot_table(raw_table)
        if raw_table
        else (_lane_row(env, DEFAULT_STANDARD), _lane_row(env, DEFAULT_LIGHT))
    )
    # The host's own caps take the place of the defaults; an entry's scratch= and files= stand.
    # So does its runtime=; a Light slot without one runs as CLEARFEA_LIGHT_RUNTIME says, every
    # other under Docker's default (M24.18).
    most, files = _host_scratch(env)
    table = tuple(
        replace(
            row,
            scratch_bytes=row.scratch_bytes or most,
            scratch_files=row.scratch_files or files,
            runtime=row.runtime or (light_runtime if row.slot_class == "light" else "runc"),
        )
        for row in table
    )
    for row in table:
        for slot in row.slots()[:1]:
            # Each file's place in the file system (an inode) takes 256 bytes of it: a cap in
            # files that leaves under half of the bytes makes no file system a job can use.
            if slot.scratch_files * 256 > slot.scratch_bytes // 2:
                raise ConfigError(
                    f"The {row.slot_class} slots' scratch holds {slot.scratch_files} files in "
                    f"{slot.scratch_bytes // 1024**2} MiB, and the files' own records would take "
                    "more than half of that. Set fewer files or more disk "
                    f"({SCRATCH_MAX}, {SCRATCH_FILES_MAX}, or scratch= and files= in the slot "
                    "table)."
                )
    return ManagerSettings(
        worker=worker,
        host=host,
        image=env.get("CLEARFEA_JOB_IMAGE", "").strip() or "clearfea-worker",
        table=table,
        table_given=bool(raw_table),
        docker_socket=env.get("CLEARFEA_DOCKER_SOCKET", "").strip() or "/var/run/docker.sock",
        pids_limit=int(pids),
        gvisor_pids_limit=int(gvisor_pids),
        poll_seconds=worker.poll_seconds,
        idle_poll_max_seconds=_positive(env, "CLEARFEA_IDLE_POLL_MAX_SECONDS", 15.0),
        job_max_seconds=_positive(env, "CLEARFEA_JOB_MAX_SECONDS", 13 * 3600.0),
        stop_grace_seconds=_positive(env, "CLEARFEA_STOP_GRACE_SECONDS", 60.0),
        disk_path=env.get("CLEARFEA_HOST_DISK_PATH", "").strip() or None,
        scratch_path=env.get("CLEARFEA_SCRATCH_PATH", "").strip() or None,
        scratch_min_free_bytes=parse_memory("CLEARFEA_SCRATCH_MIN_FREE", min_free)
        if (min_free := env.get("CLEARFEA_SCRATCH_MIN_FREE", "").strip())
        else 20 * 1024**3,
    )
