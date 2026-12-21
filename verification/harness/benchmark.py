# SPDX-License-Identifier: AGPL-3.0-or-later
"""A benchmark of a server's solver host through the server itself (M23.4a; ADR-321 readings 1,
2 and 8; ADR-324).

    cd verification && CLEARFEA_VERIFY_TOKEN=... uv run --project ../worker --locked \\
        python -m harness.benchmark --api https://fea.example.com [--out DIR] [KEY ...]

The operator starts it from the Actions tab (the Live checks workflow, suite ``benchmark``,
docs/DEPLOYMENT.md 4.3); nothing is run at the host. It needs the server's verification token:
the benchmark runs as the verification account, which alone may name a run's solver threads, and
as the system account, a second owner (SPEC 17.5: an owner has one running job per lane).

The set is sized to the host (M23.4c, ADR-352): the server is asked for the slot tables its
hosts checked in, and where the Standard slot's memory would not hold the full set's largest
solves by the estimate's own margin, each law's sizes are scaled down together (``sized``), the
fillers with the Light slot's memory. A host of table 1, or a server that names no table, is
given the full set exactly. ``results.md`` says which sizes were chosen and why.

What it does, in order:

1. Reads the estimate against actual of every run the system space holds (the examples and the
   verification cases the loader stored), which takes no solver time: the real parts of ADR-321
   reading 6's set.
2. Runs the short set of reading 2 (``SHORT``), each model the way a user's run goes: upload,
   import, mesh and solve, in the server's own jobs. Every slot is kept busy: while one model
   solves in the Standard slot, the next one is meshed in the Light slot, and whenever the Light
   slot would be free a filler mesh of the block runs there (``FILLERS``), itself a mesh row. Each
   owner runs its own pipeline at once, so on a host with more slots of a class the second owner
   fills them; on a host of table 1 the two take turns in the same two slots.
3. Writes, into ``--out``: ``steps.json`` (the block's solves on one thread, in the form of
   worker/benchmarks/solver/steps.json), ``threads.json`` (PaStiX on one and two threads on the
   same meshes, with the results to compare, reading 8), ``hexsteps.json`` (the hexahedral block
   and PaStiX's tetrahedral block rows beside it, in the form of hexsteps.json), ``mesh.json``
   (every mesh job, in the form of mesh.json), ``parts.json`` (the stored runs and the examples
   solved again on a finer mesh, estimate against actual), ``benchmark.json`` (all of it) and the
   table, ``results.md``. Every row names the benchmark's own id and its date. No server address,
   host name or record id is written.

A row is what the server returns about the job: the estimate with its estimator version
(``RunEstimate``), the time the job held its slot and the solver's peak memory (``RunUsage``), the
counts, the solver, the analysis, the slot class and the thread count; a mesh row is the mesh
job's seconds from the Usage page's list and the mesh's counts. Keys narrow the set (``pastix-50k
hex-4 plate-with-hole``); the stored runs are always read. At the end both owners' benchmark
projects go to the trash. Exit status 1 if a row could not be measured.
"""

import argparse
import json
import math
import os
import re
import secrets
import sys
import tempfile
import threading
import time
import urllib.error
from collections.abc import Callable, Generator
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .__main__ import start_run
from .cases import CaseError, build_spec, name_edges, name_faces
from .client import ApiError, Client
from .examples import read_manifest
from .limits import ESTIMATOR, LimitCase, end_faces, spec_for, write_block

GIB = 2**30
#: The block's elements per cubic millimetre of mesh size, from M20.50's engine meshes of the
#: 100 x 100 x 50 mm block (36,976 ten-node tetrahedra at 4 mm): a size's nominal count, for the
#: steps.json form's targetElements and for choosing a filler.
BLOCK_ELEMENTS_AT_ONE_MM = 36_976 * 4.0**3
#: The examples are solved once more with every mesh size of their setup times this (reading 2):
#: about twice the elements of their stored coarse runs.
FINER = 0.8
#: Modes of the modal rows (SPOOLES): enough that the part per mode shows, few enough that both
#: sizes take about three minutes together.
MODES = 10
#: Seconds between polls of the jobs in flight.
POLL = 2.0
#: A mesh job's seconds per element until the benchmark has timed one of its own.
FIRST_MESH_RATE = 1 / 4000
#: The owners, in the order of their pipelines: the verification account (index 0), the only one
#: that may name threads, and the system account (index 1).
OWNERS = ("verification", "system")
#: What a dropped connection to the live site raises (Client.wait): on a poll it is not the job's
#: answer, so the poll is made again until the job's timeout.
NETWORK = (urllib.error.URLError, ConnectionError, TimeoutError)
#: A record's id in an API path or an answer: the log and the artefact say "<id>" in its place, so
#: that they name no record of the site (ADR-324 item 5).
RECORD_ID = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE
)


def without_ids(text: str) -> str:
    """The text with every record id replaced by "<id>"."""
    return RECORD_ID.sub("<id>", text)


@dataclass(frozen=True)
class Item:
    """One row of the short set: a model meshed one way and solved one way, by one owner."""

    key: str
    owner: int  # index into OWNERS
    model: str  # "block", or an example's id
    solver: str | None = "pastix"  # None: an example's own solver
    analysis: str = "linear_static"
    size_mm: float | None = None  # the block's mesh size; None for an example (FINER)
    method: str = "tetrahedra"  # or "hexahedra": the block swept (Automatic)
    order: int = 2
    modes: int | None = None
    threads: int | None = None  # asked of the server (the verification account only)

    @property
    def mesh_key(self) -> tuple[Any, ...]:
        """Items with the same key share one mesh (the server reuses it by its settings)."""
        return (self.owner, self.model, self.method, self.size_mm, self.order)

    @property
    def target(self) -> int | None:
        """The nominal element count of a block mesh."""
        if self.size_mm is None:
            return None
        return int(round(BLOCK_ELEMENTS_AT_ONE_MM / self.size_mm**3, -3))


def _block(key: str, owner: int, size: float, **kw: Any) -> Item:
    return Item(key, owner, "block", size_mm=size, **kw)


#: ADR-321 reading 2's short set, about an hour of a host of table 1 (the test holds it there by
#: the committed laws). PaStiX on ten-node tetrahedra at four sizes on one thread and at two of
#: them on two (reading 8), three sizes of hexahedra, two modal sizes, one size of each other
#: solver, the twelve examples once more on a finer mesh. Sizes in mm of the 100 x 100 x 50 mm
#: block; about 15,000, 25,000, 50,000, 90,000 and 130,000 elements, all under PaStiX's limit.
SHORT: tuple[Item, ...] = (
    _block("pastix-15k", 0, 5.4, threads=1),
    _block("pastix-50k", 0, 3.6, threads=1),
    _block("pastix-50k-t2", 0, 3.6, threads=2),
    _block("hex-4", 0, 4.0, method="hexahedra", threads=1),
    _block("pastix-90k", 0, 3.0, threads=1),
    _block("hex-3", 0, 3.0, method="hexahedra", threads=1),
    _block("pastix-130k", 0, 2.6, threads=1),
    _block("pastix-130k-t2", 0, 2.6, threads=2),
    _block("hex-2.6", 0, 2.6, method="hexahedra", threads=1),
    _block("modal-15k", 1, 5.4, solver="spooles", analysis="modal", modes=MODES),
    _block("spooles-25k", 1, 4.6, solver="spooles"),
    _block("modal-25k", 1, 4.6, solver="spooles", analysis="modal", modes=MODES),
    _block("cholesky-50k", 1, 3.6, solver="iterative_cholesky"),
    _block("scaling-50k", 1, 3.6, solver="iterative_scaling"),
    *(Item(d.id, 1, d.id, solver=None) for d in read_manifest()),
)

#: Filler meshes of the block for a Light slot the pipeline would leave free (reading 1): sizes
#: in mm that no item meshes, each made once per owner, the largest that is expected to end before
#: the owner's running solve does. Second order, then first.
FILLERS: tuple[tuple[float, int], ...] = (
    *((size, 2) for size in (6.2, 5.0, 4.2, 3.3, 2.8, 2.4, 2.2, 2.0)),
    *((size, 1) for size in (3.2, 2.5, 2.0, 1.7, 1.5, 1.3)),
)


# The sizes for the host ---------------------------------------------------------------------------

#: Nodes per ten-node tetrahedron of the block (M20.50's engine meshes).
BLOCK_NODES_PER_TETRAHEDRON = 1.42
#: The memory of table 1's Light slot (SPEC 10.4), in which the fillers and the full set's meshes
#: were chosen and have run.
LIGHT_MEMORY_OF_TABLE_1 = 4 * GIB
#: A block mesh is never chosen coarser than this, in mm: four elements through the block's 50 mm.
#: A Standard slot that would need a coarser one is too small to measure.
COARSEST_MM = 12.5

Fillers = tuple[tuple[float, int], ...]


class TooSmall(RuntimeError):
    """The host's slots hold no set of sizes worth measuring."""


class NoStandardSlot(TooSmall):
    """Hosts checked in slot tables and none of them has a Standard slot (M23.1c): the benchmark
    measures solves, which only a Standard slot takes outside the quick lane."""


def swept(size_mm: float) -> tuple[int, int]:
    """The block swept at ``size_mm``: its 20-node hexahedra and their nodes."""
    nx, ny, nz = (math.ceil(side / size_mm) for side in (100, 100, 50))
    corners = (nx + 1) * (ny + 1) * (nz + 1)
    edges = nx * (ny + 1) * (nz + 1) + (nx + 1) * ny * (nz + 1) + (nx + 1) * (ny + 1) * nz
    return nx * ny * nz, corners + edges


def nominal_elements(method: str, size_mm: float) -> float:
    """The elements a block mesh of this size is expected to have."""
    if method == "hexahedra":
        return float(swept(size_mm)[0])
    return BLOCK_ELEMENTS_AT_ONE_MM / size_mm**3


def _law(term: dict[str, float], nodes: float) -> float:
    return term["constant"] + term["coefficient"] * nodes ** term["exponent"]


def peak_memory(item: Item, size_mm: float, table: dict[str, Any]) -> float:
    """The solver's peak memory, in bytes, that the estimator's laws give a block item meshed at
    ``size_mm``: the estimate the server itself makes (packages/spec/src/estimator.ts), on the
    block's nominal counts."""
    kind = "modal" if item.analysis == "modal" else "linear_static"
    model = table["analyses"][kind][item.solver or "pastix"]
    if item.method == "hexahedra":
        nodes = model["hexahedralNodes"]["memory"] * swept(size_mm)[1]
    else:
        nodes = BLOCK_NODES_PER_TETRAHEDRON * nominal_elements(item.method, size_mm)
    peak = _law(model["peakMemoryBytes"], nodes)
    if kind == "modal":
        peak += (item.modes or 0) * _law(model["peakMemoryBytesPerMode"], nodes)
    return peak


def memory_fits(peak: float, memory: float, table: dict[str, Any]) -> bool:
    """The estimator's own rule (memoryFits of estimator.ts): the peak times the margin within
    the share of the memory the solver may use."""
    return peak * table["memoryMargin"] <= memory * table["usableMemoryFraction"]


def light_holds(elements: float, order: int, light: float | None, fillers: Fillers) -> bool:
    """Whether a mesh job of this many elements is taken to fit a Light slot of ``light`` bytes.
    No law of a mesh job's memory is fitted yet (M23.3b), so a smaller Light slot than table 1's
    is taken to hold the full set's largest mesh of the order (its finest filler) in proportion
    to its memory; one as large holds every mesh of the full set, as it has."""
    if light is None or light >= LIGHT_MEMORY_OF_TABLE_1:
        return True
    largest = max(BLOCK_ELEMENTS_AT_ONE_MM / size**3 for size, o in fillers if o == order)
    return elements <= largest * light / LIGHT_MEMORY_OF_TABLE_1


@dataclass(frozen=True)
class Sizing:
    """The set as it is run on this host, and why each block size is what it is."""

    items: tuple[Item, ...]
    fillers: Fillers
    standard: int | None  # bytes of the Standard slot the sizes are chosen for; None: not known
    light: int | None
    words: str  # where the two figures come from, for results.md
    chosen: tuple[dict[str, Any], ...] = ()  # one row per block item


AS_FULL = "as in the full set"


def sized(
    items: tuple[Item, ...],
    fillers: Fillers,
    standard: int | None,
    light: int | None,
    table: dict[str, Any],
    words: str = "",
) -> Sizing:
    """The set for a host whose Standard slots have ``standard`` bytes and Light slots ``light``.

    A law is the block items of one solver, analysis and method (PaStiX on tetrahedra with its
    two-thread pairs, the hexahedra, the modal rows, each other solver's one row). Where the
    law's finest mesh fits the Standard slot by the estimator's margin (and the Light slot that
    makes it), the law keeps the full set's sizes exactly. Where it does not, the finest size is
    made coarser in steps of 0.1 mm until it fits, and every size of the law is made coarser by
    the same ratio, so the law keeps as many sizes as in the full set, spread over the same
    ratio of element counts, and a two-thread pair stays on its one-thread mesh. The fillers are
    made coarser by the Light slot's memory, and moved off any size an item now meshes. With
    ``standard`` None (no table known) nothing is changed."""
    blocks = [i for i in items if i.model == "block" and i.size_mm is not None]
    laws: dict[tuple[Any, ...], list[Item]] = {}
    for item in blocks:
        laws.setdefault((item.solver, item.analysis, item.method), []).append(item)
    sizes: dict[str, float] = {}
    why: dict[str, str] = {}
    for members in laws.values():
        finest = min(m.size_mm for m in members if m.size_mm is not None)
        at_finest = [m for m in members if m.size_mm == finest]

        def in_standard(size: float, held: list[Item] = at_finest) -> bool:
            return standard is None or all(
                memory_fits(peak_memory(m, size, table), standard, table) for m in held
            )

        def in_light(size: float, held: list[Item] = at_finest) -> bool:
            return all(
                light_holds(nominal_elements(m.method, size), m.order, light, fillers) for m in held
            )

        size = finest
        reason = (
            "the largest its law's solve may be in the Standard slot's memory, by the "
            "estimate's margin"
            if not in_standard(size)
            else "the largest mesh the Light slot is taken to hold"
        )
        while not (in_standard(size) and in_light(size)):
            size = round(size + 0.1, 1)
            if size * max(m.size_mm or 0 for m in members) / finest > COARSEST_MM:
                raise TooSmall(
                    "The host's slots are too small for the benchmark: a Standard slot of "
                    f"{_gib(standard) or 'unknown'} GiB and a Light slot of "
                    f"{_gib(light) or 'unknown'} GiB would hold only block meshes coarser than "
                    f"{COARSEST_MM:g} mm, which measure nothing. Give the slots more memory "
                    "in the host's slot table and run the benchmark again."
                )
        ratio = size / finest
        for m in members:
            assert m.size_mm is not None
            if size == finest:
                sizes[m.key], why[m.key] = m.size_mm, AS_FULL
            elif m.size_mm == finest:
                sizes[m.key], why[m.key] = size, reason
            else:
                sizes[m.key] = round(m.size_mm * ratio, 1)
                why[m.key] = f"coarser by the ratio of its law's largest, {ratio:.2f}"
    changed = any(sizes[i.key] != i.size_mm for i in blocks)
    new_items = tuple(
        replace(i, size_mm=sizes[i.key]) if i.key in sizes and sizes[i.key] != i.size_mm else i
        for i in items
    )
    new_fillers = fillers
    if changed or (light is not None and light < LIGHT_MEMORY_OF_TABLE_1):
        scale = 1.0
        if light is not None and light < LIGHT_MEMORY_OF_TABLE_1:
            scale = (LIGHT_MEMORY_OF_TABLE_1 / light) ** (1 / 3)
        taken = {(i.size_mm, i.order) for i in new_items if i.size_mm is not None}
        moved: list[tuple[float, int]] = []
        for size, order in fillers:
            # Rounded up: never finer than the Light slot is taken to hold.
            size = math.ceil(round(size * scale * 10, 6)) / 10
            while (size, order) in taken:
                size = round(size + 0.1, 1)
            taken.add((size, order))
            moved.append((size, order))
        new_fillers = tuple(moved)
    chosen = tuple(
        {
            "key": i.key,
            "fullSizeMillimetres": old.size_mm,
            "sizeMillimetres": i.size_mm,
            "elements": int(round(nominal_elements(i.method, i.size_mm or 0.0), -2)),
            "estimatedPeakBytes": int(peak_memory(i, i.size_mm or 0.0, table)),
            "why": why[i.key],
        }
        for old, i in zip(items, new_items, strict=True)
        if i.key in sizes
    )
    return Sizing(new_items, new_fillers, standard, light, words, chosen)


def slot_memory(api: Client) -> tuple[int | None, int | None, str]:
    """The memory of the smallest Standard slot and of the smallest Light slot among the hosts
    that are checking in to the server with a slot table, and words on where they come from. A
    solve may go to any host, so the smallest slot of a class is the one a size must fit. (None,
    None, why) when the server names no table: an API from before M23.4c, or no host with one."""
    try:
        hosts = api.json("GET", "/api/jobs/slots")["hosts"]
    except (ApiError, KeyError, TypeError, *NETWORK) as error:
        status = getattr(error, "status", None)
        cause = "an API from before M23.4c" if status == 404 else f"it answered: {error}"
        return (
            None,
            None,
            f"The server did not say its hosts' slot tables ({cause}), so the full set is run.",
        )
    tables = [host["slots"] for host in hosts if host.get("slots")]

    def smallest(slot_class: str) -> int | None:
        found = [
            entry["memoryBytes"]
            for table in tables
            for entry in table
            if entry.get("slotClass") == slot_class
        ]
        return min(found) if found else None

    standard, light = smallest("standard"), smallest("light")
    if not tables:
        return None, None, "No host has checked in a slot table, so the full set is run."
    count = "1 host" if len(tables) == 1 else f"{len(tables)} hosts"
    if standard is None:
        # A host need not have every class (M23.1c); one of Quick and Light slots alone takes
        # none of the solves this benchmark measures.
        raise NoStandardSlot(
            f"No host checking in to the server has a Standard slot ({count} checked in a slot "
            "table), and the benchmark measures solves, which run in Standard slots. Run it "
            "while a host with a Standard slot checks in to the server."
        )
    without = sum(1 for table in tables if not any(e.get("slotClass") == "standard" for e in table))
    if without:
        count += f" ({without} of them with no Standard slot)"
    return (
        standard,
        light,
        f"The sizes are chosen for a Standard slot of {_gib(standard)} GiB and a Light slot of "
        f"{_gib(light) or 'unknown'} GiB: the smallest of each class in the slot tables that "
        f"{count} checked in.",
    )


def benchmark_id(now: datetime | None = None) -> str:
    """The benchmark's own id, which every row names: its start in UTC and four random hex
    digits, such as bench-20261218T1230Z-3f9a."""
    now = now or datetime.now(UTC)
    return f"bench-{now:%Y%m%dT%H%MZ}-{secrets.token_hex(2)}"


# The rows -----------------------------------------------------------------------------------------


def _software(run: dict[str, Any]) -> str:
    return str((run.get("software") or {}).get("calculix") or "not reported")


def _results(run: dict[str, Any]) -> dict[str, float | None]:
    """The run's largest displacement and von Mises stress, to compare thread counts."""
    result = run.get("result") or {}
    displacement = ((result.get("displacement") or {}).get("max") or {}).get("value")
    stress = ((result.get("vonMises") or {}).get("max") or {}).get("value")
    return {"largestDisplacementMetres": displacement, "largestVonMisesPascals": stress}


def mesh_counts(mesh: dict[str, Any]) -> dict[str, int]:
    """The hexahedra, and the nodes of the hexahedral and tetrahedral bodies (M20.50), from the
    mesh's record of its bodies; a mesh without the record counts every node with its elements'
    kind as the first body says."""
    bodies = ((mesh.get("quality") or {}).get("bodies")) or []
    hexahedra = sum(b.get("elements") or 0 for b in bodies if b.get("element") == "C3D20")
    hexahedral = sum(b.get("nodes") or 0 for b in bodies if b.get("element") == "C3D20")
    tetrahedral = sum(b.get("nodes") or 0 for b in bodies if b.get("element") != "C3D20")
    if hexahedral + tetrahedral == 0:
        swept = bool(bodies) and bodies[0].get("element") == "C3D20"
        hexahedral = mesh["nodeCount"] if swept else 0
        tetrahedral = 0 if swept else mesh["nodeCount"]
        hexahedra = mesh["elementCount"] if swept else 0
    return {
        "hexahedra": hexahedra,
        "hexahedralNodes": hexahedral,
        "tetrahedralNodes": tetrahedral,
    }


def solve_row(
    bench: str, date: str, item: Item, mesh: dict[str, Any], run: dict[str, Any]
) -> dict[str, Any]:
    """A solve's row in the form of steps.json (and of hexsteps.json for the block, threads.json
    for the thread rows): what the server returned about the run."""
    usage = run.get("usage") or {}
    estimate = run.get("estimate") or {}
    row: dict[str, Any] = {
        "benchmark": bench,
        "key": item.key,
        "model": item.model,
        "method": "hex" if item.method == "hexahedra" else "tet",
        "sizeMillimetres": item.size_mm,
        "targetElements": item.target,
        "order": mesh.get("order", item.order),
        "solver": (run.get("spec") or {}).get("solver") or estimate.get("solver") or item.solver,
        "analysis": item.analysis if item.model == "block" else run["spec"]["analysis"],
        "elements": mesh["elementCount"],
        "nodes": mesh["nodeCount"],
        # The count the run asked for; one where it asked none (the server's default, ADR-048).
        "threads": usage.get("threads") or item.threads or 1,
        "slotClass": (run.get("slot") or {}).get("slotClass"),
        "status": "ok" if run["status"] == "succeeded" else run["status"],
        "jobSeconds": usage.get("seconds"),
        "peakMemoryBytes": usage.get("peakMemoryBytes"),
        "estimate": {
            "estimator": estimate.get("estimator"),
            "seconds": estimate.get("seconds"),
            "memoryBytes": estimate.get("memoryBytes"),
            "nodes": estimate.get("nodes"),
        },
        "ccxVersion": _software(run),
        "date": date,
    }
    if item.modes is not None or estimate.get("modes") is not None:
        row["modes"] = estimate.get("modes") or item.modes
    if item.method == "hexahedra" or item.model == "block":
        row.update(mesh_counts(mesh))
        row["bonds"] = 0
        row["case"] = f"block-{row['method']}:{item.size_mm:g}"
    row.update(_results(run))
    if row["status"] != "ok":
        row["problem"] = run.get("problem")
    return row


def mesh_row(
    bench: str, date: str, key: str, item: Item, mesh: dict[str, Any], seconds: int | None
) -> dict[str, Any]:
    """A mesh job's row in the form of mesh.json: its counts and the seconds it held its slot.
    Its method is what the mesh holds: an example's setup may sweep some bodies."""
    size = item.size_mm
    kinds = {b.get("element") for b in ((mesh.get("quality") or {}).get("bodies") or [])}
    method = item.method
    if "C3D20" in kinds:
        method = "mixed" if kinds & {"C3D4", "C3D10"} else "hexahedra"
    elif kinds:
        method = "tetrahedra"
    return {
        "benchmark": bench,
        "key": key,
        "model": item.model,
        "method": method,
        "sizeMillimetres": size,
        "meshSizeMetres": None if size is None else size / 1000,
        "targetElements": item.target,
        "order": mesh.get("order", item.order),
        "elements": mesh.get("elementCount"),
        "nodes": mesh.get("nodeCount"),
        "status": "ok" if mesh["status"] == "ready" else mesh["status"],
        "meshSeconds": seconds,
        "slotClass": "light",
        "date": date,
    }


def part_row(
    bench: str,
    date: str,
    source: str,
    name: str,
    run: dict[str, Any],
    kind: str | None = None,
) -> dict[str, Any]:
    """A real part's estimate against actual (reading 6): a stored run or an example solved
    again on a finer mesh."""
    usage = run.get("usage") or {}
    estimate = run.get("estimate") or {}
    mesh = run.get("mesh") or {}
    return {
        "benchmark": bench,
        "source": source,  # "stored" or "finer"
        "part": name,
        "kind": kind,
        "analysis": (run.get("spec") or {}).get("analysis"),
        "solver": (run.get("spec") or {}).get("solver") or estimate.get("solver"),
        "order": mesh.get("order"),
        "elements": mesh.get("elementCount"),
        "nodes": mesh.get("nodeCount"),
        "modes": estimate.get("modes"),
        "loadCases": estimate.get("loadCases"),
        "status": "ok" if run.get("status") == "succeeded" else run.get("status"),
        "jobSeconds": usage.get("seconds"),
        "peakMemoryBytes": usage.get("peakMemoryBytes"),
        "estimate": {
            "estimator": estimate.get("estimator"),
            "seconds": estimate.get("seconds"),
            "memoryBytes": estimate.get("memoryBytes"),
            "nodes": estimate.get("nodes"),
        },
        "slotClass": (run.get("slot") or {}).get("slotClass"),
        "solvedOn": (run.get("finishedAt") or "")[:10] or None,
        "ccxVersion": _software(run),
        "date": date,
    }


# The pipeline -------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Poll:
    """What a task waits for: GET ``path`` until ``body[key].status`` leaves ``busy``."""

    path: str
    key: str
    busy: frozenset[str]


#: A task: a generator that yields what it waits for, is sent the item when it is no longer busy,
#: and returns its outcome.
Task = Generator[Poll, dict[str, Any], Any]

MESHING = frozenset({"meshing"})
IMPORTING = frozenset({"importing"})
SOLVING = frozenset({"solving"})


class Stop(RuntimeError):
    """A problem that ends the whole benchmark: no further row can be measured."""


@dataclass
class Owner:
    """One owner's pipeline: its client, project, block geometry and the rows it measured."""

    name: str
    api: Client
    bench: str
    date: str
    project_id: str = ""
    block: dict[str, Any] | None = None  # the block's geometry and end faces, once imported
    simulations: dict[str, str] = field(default_factory=dict)  # item key -> simulation id
    made: list[tuple[str, Item, dict[str, Any]]] = field(default_factory=list)  # meshes made
    solves: list[tuple[Item, dict[str, Any], dict[str, Any]]] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    fillers_used: set[tuple[float, int]] = field(default_factory=set)
    #: The filler meshes this host's Light slot is given (``sized``).
    fillers: Fillers = FILLERS
    rate: float = FIRST_MESH_RATE  # mesh seconds per element, as measured so far
    work: Path = Path(".")
    #: The block's STEP file, written once before the pipelines start: Gmsh is not to be called
    #: from two threads at once.
    block_file: Path | None = None
    items: list[str] = field(default_factory=list)  # the keys of the items it was given

    def log(self, text: str) -> None:
        print(f"[benchmark {self.name}] {without_ids(text)}", flush=True)


def block_task(owner: Owner, timeout: float) -> Task:
    """Uploads the block and waits for its import: once per owner. A block that does not import
    ends the benchmark (Stop): every row is measured on it."""
    step = owner.block_file
    if step is None:
        step = owner.work / "block.step"
        write_block(step)
    api = owner.api
    path = f"/api/geometries?name=block.step&projectId={owner.project_id}"
    geometry = api.upload(path, step.read_bytes())["geometry"]
    geometry = yield Poll(f"/api/geometries/{geometry['id']}", "geometry", IMPORTING)
    if geometry["status"] not in ("ready", "failed"):
        unit = {"unit": "mm"}
        geometry = api.json("POST", f"/api/geometries/{geometry['id']}/unit", unit)["geometry"]
        geometry = yield Poll(f"/api/geometries/{geometry['id']}", "geometry", IMPORTING)
    if geometry["status"] != "ready":
        raise Stop(f"The block did not import: {geometry.get('problem') or geometry['status']}")
    topology = api.json("GET", f"/api/geometries/{geometry['id']}/topology")
    fixed, loaded = end_faces(topology)
    owner.block = {"id": geometry["id"], "fixed": fixed, "loaded": loaded}
    return owner.block


def block_spec(owner: Owner, item: Item, size_mm: float | None = None) -> dict[str, Any]:
    """The block's setup for an item: the M2.11 block of harness.limits at the item's size, its
    solver and analysis, the hexahedral items swept by the Automatic method."""
    assert owner.block is not None
    size = item.size_mm if size_mm is None else size_mm
    assert size is not None
    case = LimitCase(item.solver or "pastix", item.order, item.analysis, size)
    spec = spec_for(case, owner.block["id"], owner.block["fixed"], owner.block["loaded"])
    if item.analysis == "modal":
        spec["modes"] = item.modes or MODES
    if item.method == "hexahedra":
        spec["mesh"]["method"] = "automatic"
    return spec


def example_task(owner: Owner, item: Item, timeout: float) -> Task:
    """Uploads an example, sets it up as the loader does, and returns its setup with every mesh
    size times FINER."""
    [definition] = [d for d in read_manifest() if d.id == item.model]
    case = definition.case
    assert case.step is not None
    api = owner.api
    path = f"/api/geometries?name={case.step.name}&projectId={owner.project_id}"
    geometry = api.upload(path, case.step.read_bytes())["geometry"]
    geometry = yield Poll(f"/api/geometries/{geometry['id']}", "geometry", IMPORTING)
    if geometry["status"] not in ("ready", "failed"):
        unit = {"unit": case.unit}
        geometry = api.json("POST", f"/api/geometries/{geometry['id']}/unit", unit)["geometry"]
        geometry = yield Poll(f"/api/geometries/{geometry['id']}", "geometry", IMPORTING)
    if geometry["status"] != "ready":
        raise CaseError(f"The import failed: {geometry.get('problem') or geometry['status']}")
    topology = api.json("GET", f"/api/geometries/{geometry['id']}/topology")
    tags = name_faces(case, topology)
    spec = build_spec(case, tags, geometry["id"], "coarse", name_edges(case, topology))
    return finer(spec)


def finer(spec: dict[str, Any]) -> dict[str, Any]:
    """The setup with its global and local mesh sizes and its regions' sizes times FINER."""
    mesh = spec["mesh"]
    for item in (mesh, *(mesh.get("local") or []), *(mesh.get("regions") or [])):
        size = item.get("size")
        if size is not None:
            item["size"] = {**size, "value": round(size["value"] * FINER, 6)}
    return spec


def mesh_task(owner: Owner, key: str, item: Item, spec: dict[str, Any], name: str) -> Task:
    """Makes (or reuses) the simulation of ``key`` with ``spec`` and its mesh; returns the mesh,
    and records it as made when a job made it."""
    api = owner.api
    sid = owner.simulations.get(key)
    if sid is None:
        body = {"geometryId": spec["geometryId"], "name": name, "spec": spec}
        sid = api.json("POST", "/api/simulations", body)["simulation"]["id"]
        owner.simulations[key] = sid
    else:
        api.json("PUT", f"/api/simulations/{sid}/spec", spec)
    answer = api.json("POST", f"/api/simulations/{sid}/mesh")
    mesh = answer["mesh"]
    if mesh["status"] in MESHING:
        mesh = yield Poll(f"/api/simulations/{sid}/mesh", "mesh", MESHING)
    if not answer.get("reused"):
        owner.made.append((key, item, mesh))
        if mesh["status"] == "ready" and mesh.get("elementCount"):
            owner.log(f"mesh {key}: {mesh['elementCount']} elements")
    return mesh


def prepare_task(owner: Owner, item: Item, timeout: float) -> Task:
    """Everything an item needs before it solves, in the Light slot: the block's import (once),
    or the example's, then its simulation and its mesh."""
    if item.model == "block":
        if owner.block is None:
            yield from block_task(owner, timeout)
        spec = block_spec(owner, item)
    else:
        spec = yield from example_task(owner, item, timeout)
    # Items of the same mesh settings follow one another in the Light slot, so the server
    # reuses the first one's mesh for the next with no job (ADR-047).
    mesh = yield from mesh_task(owner, item.key, item, spec, item.key)
    if mesh["status"] != "ready":
        raise CaseError(f"Meshing failed: {mesh.get('problem') or mesh['status']}")
    return mesh


def filler_task(owner: Owner, size: float, order: int) -> Task:
    """A mesh of the block that no item needs, for a Light slot that would be free."""
    item = Item(f"filler-{size:g}-o{order}", owner=0, model="block", size_mm=size, order=order)
    spec = block_spec(owner, item)
    return (yield from mesh_task(owner, "filler", item, spec, "Filler mesh"))


def run_task(run: dict[str, Any]) -> Task:
    """Waits for a run the pipeline started."""
    return (yield Poll(f"/api/runs/{run['id']}", "run", SOLVING))


def pick_filler(owner: Owner, remaining: float) -> tuple[float, int] | None:
    """The largest filler not made yet whose mesh is expected to end within ``remaining``
    seconds (at least 20), else the smallest one left; None when every one is made."""
    left = [f for f in owner.fillers if f not in owner.fillers_used]
    if not left:
        return None

    def expected(filler: tuple[float, int]) -> float:
        return owner.rate * BLOCK_ELEMENTS_AT_ONE_MM / filler[0] ** 3

    fitting = [f for f in left if expected(f) <= max(remaining, 20.0)]
    return max(fitting, key=expected) if fitting else min(left, key=expected)


@dataclass
class Slot:
    """A task in flight in one lane, with what it is for."""

    task: Task
    kind: str  # "prepare", "filler" or "solve"
    item: Item | None = None
    mesh: dict[str, Any] | None = None
    estimate: float = 0.0  # a run's estimated seconds
    poll: Poll | None = None
    started: float = field(default_factory=time.monotonic)
    run_id: str | None = None  # a solve's run, to cancel it


def cancel(api: Client, slot: Slot | None) -> None:
    """Cancels the slot's run if it is a solve still on the server (a timeout, a stop), so that the
    benchmark leaves nothing solving or queued behind it; a run already ended answers 409."""
    if slot is None or slot.run_id is None:
        return
    try:
        api.json("POST", f"/api/runs/{slot.run_id}/cancel")
    except (ApiError, *NETWORK):
        pass


def advance(api: Client, slot: Slot, timeout: float) -> tuple[bool, Any]:
    """Takes the slot's task one step: (True, its outcome, or the error that ended it) once it
    has ended, else (False, None) while what it waits for is still busy."""
    try:
        if slot.poll is None:
            slot.poll = next(slot.task)
            return False, None
        passing: Exception | None = None
        try:
            answer = api.json("GET", slot.poll.path)[slot.poll.key]
        except NETWORK as error:
            answer, passing = None, error
        except ApiError as error:
            # A 5xx on a poll (the site's edge between it and the API) is not the job's answer.
            if error.status is None or error.status < 500:
                raise
            answer, passing = None, error
        if passing is not None or (answer is not None and answer["status"] in slot.poll.busy):
            if time.monotonic() - slot.started > timeout:
                cancel(api, slot)
                state = answer["status"] if answer is not None else f"unanswered ({passing})"
                raise ApiError(f"{slot.poll.path} is still {state} after {timeout:.0f} s.")
            return False, None
        slot.poll = slot.task.send(answer)
        return False, None
    except StopIteration as done:
        return True, done.value
    except NETWORK as error:
        return True, ApiError(f"The server did not answer: {error}")
    except (ApiError, CaseError, Stop) as error:
        return True, error


def run_pipeline(
    owner: Owner,
    items: list[Item],
    timeout: float,
    stopped: threading.Event,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    """Runs the owner's items: one solve at a time in the Standard slot, the next item's import
    and mesh in the Light slot meanwhile, and a filler mesh whenever the Light slot would be free
    while a solve runs or waits. A row that fails is recorded with its problem and the rest go
    on; a problem of stop_for's ends every owner's pipeline."""
    todo = list(items)
    ready: list[tuple[Item, dict[str, Any]]] = []
    light: Slot | None = None
    solve: Slot | None = None

    def stop(problem: str) -> None:
        owner.problems.append(problem)
        owner.log(problem)
        stopped.set()

    try:
        while not stopped.is_set():
            if light is not None:
                done, outcome = advance(owner.api, light, timeout)
                if done:
                    if isinstance(outcome, Stop):
                        stop(str(outcome))
                        break
                    if isinstance(outcome, ApiError) and outcome.status == 503:
                        stop(f"Nothing more was run: {outcome}")
                        break
                    if light.kind == "prepare" and light.item is not None:
                        if isinstance(outcome, Exception):
                            owner.problems.append(f"{light.item.key}: {outcome}")
                            owner.log(f"{light.item.key} not measured: {outcome}")
                        else:
                            ready.append((light.item, outcome))
                    elif light.kind == "filler" and isinstance(outcome, dict):
                        elements, seconds = (
                            outcome.get("elementCount") or 0,
                            time.monotonic() - light.started,
                        )
                        if elements and seconds > 1:
                            owner.rate = seconds / elements
                    light = None
            if solve is not None:
                done, outcome = advance(owner.api, solve, timeout)
                if done:
                    assert solve.item is not None and solve.mesh is not None
                    problem = stop_for(solve.item, outcome)
                    if problem is not None:
                        stop(problem)
                        break
                    if isinstance(outcome, Exception):
                        owner.problems.append(f"{solve.item.key}: {outcome}")
                        owner.log(f"{solve.item.key} not measured: {outcome}")
                    else:
                        owner.solves.append((solve.item, solve.mesh, outcome))
                        used = (outcome.get("usage") or {}).get("seconds")
                        owner.log(f"run {solve.item.key}: {outcome['status']}, {used} s")
                    solve = None
            if solve is None and ready:
                item, mesh = ready.pop(0)
                try:
                    run = start_run(
                        owner.api, owner.simulations[item.key], mesh, threads=item.threads
                    )
                except NETWORK as error:
                    owner.problems.append(f"{item.key}: the server did not answer: {error}")
                    owner.log(owner.problems[-1])
                except ApiError as error:
                    problem = stop_for(item, error)
                    if problem is not None:
                        stop(problem)
                        break
                    owner.problems.append(f"{item.key}: {error}")
                    owner.log(f"{item.key} not started: {error}")
                else:
                    seconds = float((run.get("estimate") or {}).get("seconds") or 0)
                    solve = Slot(run_task(run), "solve", item, mesh, seconds, run_id=run["id"])
            if light is None:
                if todo and not ready:
                    item = todo.pop(0)
                    light = Slot(prepare_task(owner, item, timeout), "prepare", item)
                elif solve is not None and owner.block is not None:
                    remaining = solve.estimate - (time.monotonic() - solve.started)
                    filler = pick_filler(owner, remaining)
                    if filler is not None:
                        owner.fillers_used.add(filler)
                        light = Slot(filler_task(owner, *filler), "filler")
            if light is None and solve is None and not ready and not todo:
                return
            sleep(POLL)
    finally:
        # Stopped (here or by the other owner), or an error that guarded_pipeline records: the
        # run in flight is cancelled, not left to solve. At a normal end none is in flight.
        cancel(owner.api, solve)


def guarded_pipeline(
    owner: Owner,
    items: list[Item],
    timeout: float,
    stopped: threading.Event,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    """run_pipeline in its own thread: an error nothing expected is recorded as a problem and
    ends every owner's pipeline, so the run ends red instead of measuring nothing in silence."""
    try:
        run_pipeline(owner, items, timeout, stopped, sleep)
    except Exception as error:  # noqa: BLE001 - any error of the thread is reported, not lost
        owner.problems.append(f"The {owner.name} account's pipeline stopped: {error!r}")
        owner.log(owner.problems[-1])
        stopped.set()


def stop_for(item: Item, outcome: Any) -> str | None:
    """Words that end the benchmark when a run shows the server or its host is older than this
    suite, so that no hour is spent on rows that cannot be measured; None otherwise."""
    if isinstance(outcome, ApiError):
        text = str(outcome)
        if item.threads is not None and outcome.status in (400, 403) and "threads" in text:
            return (
                "Nothing more was run: the server does not take a run's thread count, so its API "
                "is older than this benchmark (M23.4a). Deploy the release that has it, then run "
                f"the benchmark again. The server answered: {text}"
            )
        if outcome.status == 503:
            return f"Nothing more was run: {text}"
        return None
    if isinstance(outcome, dict) and outcome.get("status") == "failed" and item.threads is not None:
        # A worker older than SolveParams.threads refuses the job's parameters, a fault the API
        # words as ClearFEA's with the cause bad_params (jobs/outcome.ts).
        if "(bad_params)" in str(outcome.get("problem") or ""):
            return (
                "Nothing more was run: the host's worker does not take a run's thread count, so "
                "its image is older than the server. The host's updater loads the new image by "
                "itself between jobs (every 5 minutes); wait for it, then run the benchmark again."
            )
    return None


# The stored runs ----------------------------------------------------------------------------------


def stored_rows(api: Client, bench: str, date: str) -> list[dict[str, Any]]:
    """The estimate against actual of every run the system space holds, read as the system
    account: no job, no solver time."""
    rows = []
    for example in api.json("GET", "/api/examples")["examples"]:
        try:
            run = api.json("GET", f"/api/runs/{example['runId']}")["run"]
        except ApiError as error:
            print(f"[benchmark] stored run of {example['id']} not read: {error}", flush=True)
            continue
        rows.append(part_row(bench, date, "stored", example["id"], run, example.get("kind")))
    return rows


# The table ----------------------------------------------------------------------------------------


def _ratio(measured: float | None, estimated: float | None) -> str:
    if not measured or not estimated:
        return ""
    return f"{estimated / measured:.2f}"


def _gib(value: float | None) -> str:
    return "" if value is None else f"{value / GIB:.2f}"


def _part_lines(rows: list[dict[str, Any]]) -> list[str]:
    lines = [
        "| Part | Analysis | Solver | Elements | Nodes | Estimate s | Measured s"
        " | Estimate / measured | Estimate GiB | Peak GiB | Estimate / peak |",
        "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in rows:
        e = r["estimate"]
        lines.append(
            f"| {r.get('part') or r.get('key')} | {r.get('analysis') or ''}"
            f" | {r.get('solver') or ''} | {r.get('elements') or ''} | {r.get('nodes') or ''}"
            f" | {e.get('seconds') or ''}"
            f" | {r.get('jobSeconds') or ''} | {_ratio(r.get('jobSeconds'), e.get('seconds'))}"
            f" | {_gib(e.get('memoryBytes'))} | {_gib(r.get('peakMemoryBytes'))}"
            f" | {_ratio(r.get('peakMemoryBytes'), e.get('memoryBytes'))} |"
        )
    return lines


def thread_lines(rows: list[dict[str, Any]]) -> list[str]:
    """PaStiX on one and two threads on the same mesh (reading 8): the time saved, and how far
    the results are apart."""
    lines = [
        "| Mesh | Elements | 1 thread s | 2 threads s | Saved | Displacement apart"
        " | Von Mises apart |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    by_mesh: dict[tuple[Any, ...], dict[int, dict[str, Any]]] = {}
    for r in rows:
        by_mesh.setdefault((r["sizeMillimetres"], r["order"]), {})[r["threads"]] = r
    for (size, _order), counts in sorted(by_mesh.items(), key=lambda kv: -kv[0][0]):
        one, two = counts.get(1), counts.get(2)
        if one is None or two is None:
            continue

        def apart(name: str, one: dict[str, Any] = one, two: dict[str, Any] = two) -> str:
            a, b = one.get(name), two.get(name)
            return "" if not a or b is None else f"{abs(b / a - 1):.1e}"

        t1, t2 = one.get("jobSeconds"), two.get("jobSeconds")
        saved = "" if not t1 or t2 is None else f"{100 * (1 - t2 / t1):.0f} %"
        lines.append(
            f"| {size:g} mm | {one.get('elements')} | {t1} | {t2} | {saved}"
            f" | {apart('largestDisplacementMetres')} | {apart('largestVonMisesPascals')} |"
        )
    return lines


def sizing_lines(sizing: dict[str, Any] | None) -> list[str]:
    """Which block sizes were run on this host and why (M23.4c): nothing for a report without
    the record."""
    if not sizing:
        return []
    lines = [sizing["words"], ""]
    chosen = sizing["chosen"]
    if not chosen:
        return lines
    if all(row["why"] == AS_FULL for row in chosen) and not sizing["fillersChanged"]:
        return [*lines, "Every block size and filler is the full set's.", ""]
    lines += [
        "A row keeps its key from the full set; its size and elements here are what was run.",
        "",
        "| Row | Full set mm | Run at mm | Elements, about | Estimated peak GiB | Why |",
        "| --- | ---: | ---: | ---: | ---: | --- |",
    ]
    for row in chosen:
        lines.append(
            f"| {row['key']} | {row['fullSizeMillimetres']:g} | {row['sizeMillimetres']:g}"
            f" | {row['elements']} | {_gib(row['estimatedPeakBytes'])} | {row['why']} |"
        )
    fillers = ", ".join(f"{size:g} mm (order {order})" for size, order in sizing["fillers"])
    return [*lines, "", f"Filler meshes: {fillers}.", ""]


def table(report: dict[str, Any]) -> str:
    """The benchmark's tables in Markdown: no verdict, numbers only."""
    lines = [
        f"Benchmark {report['benchmark']}, {report['date']}: {report['minutes']} minutes.",
        "",
        *sizing_lines(report.get("sizing")),
        "Stored runs of the system space, estimate against actual (no solver time):",
        "",
        *_part_lines(report["parts"]["stored"]),
        "",
        "The block's solves on one thread (tetrahedra, then hexahedra):",
        "",
        *_part_lines(report["solves"] + [r for r in report["hexsteps"] if r["method"] == "hex"]),
        "",
        "PaStiX on one and two threads, with every slot busy (ADR-321 reading 8):",
        "",
        *thread_lines(report["threads"]),
        "",
        "The examples once more on a finer mesh:",
        "",
        *_part_lines(report["parts"]["finer"]),
        "",
        "Mesh jobs in the Light slot:",
        "",
        "| Mesh | Method | Order | Elements | Nodes | Mesh s |",
        "| --- | --- | ---: | ---: | ---: | ---: |",
    ]
    for r in report["meshes"]:
        lines.append(
            f"| {r['key']} | {r['method']} | {r['order']} | {r.get('elements') or ''}"
            f" | {r.get('nodes') or ''} | {r.get('meshSeconds') or ''} |"
        )
    if report["problems"]:
        lines += ["", "Not measured:", ""] + [f"- {p}" for p in report["problems"]]
    return "\n".join(lines)


# The whole run ------------------------------------------------------------------------------------


def collect(
    owners: list[Owner], bench: str, date: str, items: tuple[Item, ...] = SHORT
) -> dict[str, Any]:
    """The rows of every owner's pipeline, with each mesh job's seconds from its Usage page.
    ``items`` is the set as it was sized for the host: a thread row is one whose mesh a
    two-thread item of it shares."""
    solves: list[dict[str, Any]] = []
    threads: list[dict[str, Any]] = []
    hexsteps: list[dict[str, Any]] = []
    finer_rows: list[dict[str, Any]] = []
    meshes: list[dict[str, Any]] = []
    problems: list[str] = []
    measured: dict[str, int] = {}
    for owner in owners:
        problems += owner.problems
        # An item that was neither measured nor named under a problem (its pipeline stopped
        # first) is named here, so a run that measured less than it was given ends red.
        measured_keys = {item.key for item, _, _ in owner.solves}
        for key in owner.items:
            if key not in measured_keys and not any(p.startswith(f"{key}:") for p in problems):
                problems.append(f"{key}: not run")
        try:
            for job in owner.api.json("GET", "/api/usage/jobs")["usage"]["jobs"]:
                if job["type"] == "mesh" and job.get("mesh") and job["measuredSeconds"] is not None:
                    measured[job["mesh"]["id"]] = job["measuredSeconds"]
        except ApiError as error:
            problems.append(f"The Usage page of the {owner.name} account was not read: {error}")
        for key, item, mesh in owner.made:
            meshes.append(mesh_row(bench, date, key, item, mesh, measured.get(mesh.get("id", ""))))
        for item, mesh, run in owner.solves:
            if item.model != "block":
                finer_rows.append(part_row(bench, date, "finer", item.key, run, "example"))
                if run.get("status") != "succeeded":
                    problems.append(f"{item.key}: {run.get('status')}: {run.get('problem')}")
                continue
            row = solve_row(bench, date, item, mesh, run)
            if row["status"] != "ok" or not row["jobSeconds"] or not row["peakMemoryBytes"]:
                # fit.py fits every row it is given: a row without both numbers stays out of the
                # files and is named under Not measured.
                problems.append(
                    f"{item.key}: {row['status']}, {row['jobSeconds']} s, peak memory "
                    f"{row['peakMemoryBytes']}: {row.get('problem') or 'not measured'}"
                )
                continue
            paired = any(
                o.size_mm == item.size_mm and o.method == item.method and o.threads == 2
                for o in items
            )
            if item.solver == "pastix" and paired:
                threads.append(row)
            if row["threads"] == 1:
                if item.method == "hexahedra":
                    hexsteps.append(row)
                else:
                    solves.append(row)
                    if item.solver == "pastix":
                        hexsteps.append(row)
    return {
        "solves": solves,
        "threads": threads,
        "hexsteps": hexsteps,
        "finer": finer_rows,
        "meshes": meshes,
        "problems": problems,
    }


def write(out: Path, report: dict[str, Any]) -> None:
    """The rows in the forms of the committed files, the whole report, and the table."""
    bench = report["benchmark"]
    files = {
        "steps.json": ("Job-step benchmark through the server, one thread", report["solves"]),
        "threads.json": ("PaStiX on one and two threads, every slot busy", report["threads"]),
        "hexsteps.json": ("Hexahedral block and PaStiX's tetrahedral block", report["hexsteps"]),
        "mesh.json": ("Mesh jobs in the Light slot", report["meshes"]),
    }
    for name, (words, rows) in files.items():
        body = {"description": f"{words}: harness.benchmark, {bench}.", "runs": rows}
        (out / name).write_text(json.dumps(body, indent=2) + "\n")
    parts = report["parts"]["stored"] + report["parts"]["finer"]
    body = {"description": f"Real parts, estimate against actual: {bench}.", "runs": parts}
    (out / "parts.json").write_text(json.dumps(body, indent=2) + "\n")
    (out / "benchmark.json").write_text(json.dumps(report, indent=2) + "\n")
    (out / "results.md").write_text(table(report) + "\n")


def sign_in(api: Client, owner: str) -> None:
    if owner == "system":
        api.sign_in_system()
    else:
        api.sign_in("verification", "")  # the token's account (client.sign_in)


def trash(owners: list[Owner], problems: list[str]) -> None:
    """Puts each owner's benchmark project in its trash; one that stays is a problem."""
    for owner in owners:
        try:
            owner.api.json("POST", f"/api/projects/{owner.project_id}/trash")
        except (ApiError, *NETWORK) as error:
            problems.append(f"The {owner.name} account's project stays: {error}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("keys", nargs="*", help="item keys, for example pastix-50k; default all")
    parser.add_argument("--api", required=True, help="the server's address")
    parser.add_argument("--timeout", type=float, default=1800.0, help="seconds per job")
    parser.add_argument("--out", type=Path, default=None, help="folder for the rows and table")
    args = parser.parse_args(argv)
    if args.keys and not any(i.key in args.keys for i in SHORT):
        keys = ", ".join(i.key for i in SHORT)
        print(f"No item matches {args.keys}. Items: {keys}.", file=sys.stderr)
        return 2
    if not os.environ.get("CLEARFEA_VERIFY_TOKEN", "").strip():
        print(
            "Set CLEARFEA_VERIFY_TOKEN to the server's VERIFY_TOKEN: the benchmark runs as the "
            "verification and system accounts.",
            file=sys.stderr,
        )
        return 2
    out = args.out or Path(tempfile.mkdtemp(prefix="benchmark-"))
    out.mkdir(parents=True, exist_ok=True)
    now = datetime.now(UTC)
    bench, date = benchmark_id(now), f"{now:%Y-%m-%d}"
    started = time.monotonic()

    reader = Client(args.api)
    reader.sign_in_system()
    try:
        standard, light, words = slot_memory(reader)
        sizing = sized(SHORT, FILLERS, standard, light, json.loads(ESTIMATOR.read_text()), words)
    except TooSmall as error:
        print(str(error), file=sys.stderr)
        return 2
    print(f"[benchmark] {words}", flush=True)
    for row in sizing.chosen:
        if row["why"] != AS_FULL:
            print(
                f"[benchmark] {row['key']}: {row['sizeMillimetres']:g} mm in place of "
                f"{row['fullSizeMillimetres']:g} mm ({row['why']})",
                flush=True,
            )
    # The keys narrow the set after it is sized, so a row measured again alone is the same row.
    items = [i for i in sizing.items if not args.keys or i.key in args.keys]
    print(f"[benchmark] {bench}: reading the stored runs", flush=True)
    stored = stored_rows(reader, bench, date)

    block_file = out / "block.step"
    write_block(block_file)
    owners: list[Owner] = []
    stopped = threading.Event()
    threads: list[threading.Thread] = []
    try:
        for name in OWNERS:
            api = Client(args.api)
            sign_in(api, name)
            project = api.json("POST", "/api/projects", {"name": f"Host benchmark {bench}"})
            work = out / name
            work.mkdir(exist_ok=True)
            owners.append(
                Owner(
                    name,
                    api,
                    bench,
                    date,
                    project["project"]["id"],
                    work=work,
                    block_file=block_file,
                    fillers=sizing.fillers,
                )
            )
        for index, owner in enumerate(owners):
            mine = [i for i in items if i.owner == index]
            owner.items = [i.key for i in mine]
            thread = threading.Thread(
                target=guarded_pipeline, args=(owner, mine, args.timeout, stopped), daemon=True
            )
            thread.start()
            threads.append(thread)
        for thread in threads:
            thread.join()
    except BaseException:
        # Stopped by hand (Ctrl-C, or an interrupt that reaches it) or an error before the
        # pipelines ran: each pipeline cancels its run in flight at its next turn, and the
        # projects go to the trash, so nothing is left solving or in the accounts' projects.
        print("[benchmark] stopped before its end: cancelling its runs", flush=True)
        stopped.set()
        deadline = time.monotonic() + POLL + 3  # an interrupted runner waits only seconds
        for thread in threads:
            thread.join(timeout=max(0.0, deadline - time.monotonic()))
        trash(owners, [])
        raise

    rows = collect(owners, bench, date, sizing.items)
    trash(owners, rows["problems"])
    rows["problems"] = [without_ids(p) for p in rows["problems"]]
    report = {
        "benchmark": bench,
        "date": date,
        "minutes": round((time.monotonic() - started) / 60),
        "items": [i.key for i in items],
        "sizing": {
            "standardMemoryBytes": sizing.standard,
            "lightMemoryBytes": sizing.light,
            "words": sizing.words,
            "chosen": list(sizing.chosen),
            "fillers": [list(f) for f in sizing.fillers],
            "fillersChanged": sizing.fillers != FILLERS,
        },
        "parts": {"stored": stored, "finer": rows.pop("finer")},
        **rows,
    }
    write(out, report)
    print("\n" + table(report))
    print(f"\nRows in {out}")
    return 1 if report["problems"] else 0


if __name__ == "__main__":
    sys.exit(main())
