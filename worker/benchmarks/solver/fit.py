# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fits the run estimator (M2.12, ADR-049) to the job-step benchmark, per equation solver, and
works out each solver's element limits in the VPS's 17 GiB solve lane (ADR-063, M12.6), for
linear static runs and for modal runs (M6.3); writes them to packages/spec/estimator.json, the
file the API estimates from and the limits are read from.

    cd worker && uv run python benchmarks/solver/fit.py [--check]

Both fitted quantities take the form ``constant + coefficient * nodes ** exponent``: the peak
memory of the solver process, for both element orders together (per node they need about the
same), and the wall time of the solve job's steps (``steps.py``), per element order (M8.9).
The constant is chosen by a fine search and the other two by least squares on the logarithms,
so every measurement counts by its relative error. The version in the file goes up by one
whenever a coefficient changes. With ``--check`` nothing is written; the script fails if the
file is not what the data gives.

A modal run costs a part for the mesh and a part per mode: each mesh is measured with the fewest
and the most modes (some with more numbers of modes between), a line in the number of modes
gives the mesh's two parts (for memory the line through the fewest and the most, for time the
least-squares line through every row of the mesh, M12.6), and each part is fitted as a power
law over the meshes. Modal element limits are for the most modes a setup may
ask for, so they hold for every modal run.

Since M20.50 (ADR-292) every model also says what one node of a body of 20-node hexahedra counts
as in nodes of tetrahedra, for memory and for time (``hexahedralNodes``), measured on the hexahedral
and mixed meshes of ``hexsteps.py`` (``hexsteps.json``), and the node count each element limit
stands for (``maxNodes``), which a mesh with hexahedra is held to.

Since M20.11 (ADR-242) it also fits the mesh-size model the estimate card gives its element and
node range by before Generate, from the corpus meshes of ``sizes.py`` (``sizes.json``): per
element order, elements and nodes are each a sum of four terms (``size_features``) with
coefficients none of which is negative, fitted by relative least squares, and the range is the
2.5th to the 90th percentile of measured over fitted.

Since M23.4b (ADR-377) ``steps.json`` and ``hexsteps.json`` also hold the host benchmark's rows
(``verification/harness/benchmark.py``), measured through a server with every slot busy, each
naming the benchmark that measured it (``benchmark``).

Since M23.3a (ADR-379) the time laws are the host's: what a user waits for is the whole time a
job holds its slot on the host the lanes are for, which the container rows, timed on the solve
job's steps alone on another machine, do not give. The rows of TIME_BENCHMARK set them
(``time_rows``): PaStiX's second-order law is fitted on its four sizes, and its constant is the
slot's floor, the time a job of almost no nodes still holds its slot; every other law keeps the
exponent of the container rows, takes the floor as its constant and its coefficient from the
host's rows of its solver (``host_time_laws``, ``host_modal_laws``). PaStiX runs on
STANDARD_THREADS threads in a Standard slot (ADR-378): its laws there are the one-thread laws
with the part that grows with the mesh times one factor fitted on the benchmark's thread pairs
(``threads.json``), and the one-thread laws are kept beside them for a slot that runs one
(``jobSecondsOneThreadByOrder``). What a hexahedral node counts as for PaStiX comes from the
host's hexahedral rows. Memory laws, element limits and the margin stay the container rows':
peak memory does not depend on the machine (ADR-132), and the host's rows are within the margin
of them. Without rows of TIME_BENCHMARK (a test's own rows) the time laws are the container
rows' as before.

Since M23.3b (ADR-381) it also fits the engine's mesh job (``meshJob``), by the elements a mesh
has and its order: its peak memory on the block meshed in a container by ``meshjob.py`` (the job's
own process and its largest child; ``mesh.json``'s rows keyed ``engine``), and the time it holds
its Light slot on TIME_BENCHMARK's block meshes of ``mesh.json``, which the host measured without
their memory. What a 20-node hexahedron counts as in second-order tetrahedra is the largest ratio
of a swept block's memory and time to the tetrahedral laws at its element count
(``hexahedralElements``).

Since M23.3d (ADR-387) PaStiX's memory law is also held to stacks of thin plates measured in a
container (``plates.py``, ``plates.json``): the shape term is the mesh's largest body's, what the
bodies joined to it add takes ``joinedMemoryShare`` of the law's growing part, and a thermal stress
run the whole times ``thermalStressMemoryShare`` (``mesh_share``, ``real_part_terms``).
"""

import argparse
import json
import math
import sys
from collections.abc import Callable
from pathlib import Path

HERE = Path(__file__).resolve().parent
STEPS = HERE / "steps.json"
SIZES = HERE / "sizes.json"
HEXSTEPS = HERE / "hexsteps.json"
MESH = HERE / "mesh.json"
PLATES = HERE / "plates.json"
BODIES = HERE / "bodies.json"
ESTIMATOR = HERE.parents[2] / "packages" / "spec" / "estimator.json"

#: The key a row of the host benchmark carries (its benchmark's id, M23.4a); rows without it were
#: measured in a container, one job at a time.
HOST_BENCHMARK = "benchmark"
#: The host benchmark the time laws are fitted on (M23.3a, ADR-379): its rows in steps.json and
#: hexsteps.json, and its thread pairs in host/<it>/threads.json. A run on the host the lanes are
#: for, with every slot busy (M23.4b, ADR-377).
TIME_BENCHMARK = "bench-20261221T0703Z-4354"
HOST = HERE / "host"
#: The threads PaStiX runs on in a Standard slot (the compute manager's STANDARD_THREADS, ADR-378;
#: a test holds the two equal). Every other solver, and PaStiX in any other slot, runs on one.
STANDARD_THREADS = 2
#: The solvers that run on STANDARD_THREADS threads in a Standard slot.
THREADED_SOLVERS = ("pastix",)
#: A factor fitted alone (a machine's or two threads' speed) is searched in steps of this size.
FACTOR_STEP = 1e-4

#: Factor on the fitted peak memory a machine size must hold before it is recommended; covers
#: the scatter of the fit, meshes of other shapes and what the measurements did not see.
MEMORY_MARGIN = 1.25
#: Share of a machine size's memory the solver may use (the M2.11 benchmark stopped ccx at 85
#: percent of the machine's limit; the rest is the system's and the worker's).
USABLE_MEMORY_FRACTION = 0.85
#: Memory the element limits are for: the solver VPS's solve lane, a container held to 17 GiB
#: (ADR-107, M12.6; ADR-063 had 16 GiB, the laptop class). The rows are measured in that lane.
LIMIT_MEMORY_BYTES = 17 * 2**30
#: The most elements the mesher makes (ClearFEA's MAX_ELEMENTS, ADR-045 item 5); no limit is
#: larger.
MESHER_LIMIT = 2_000_000
#: The most modes a modal setup may ask for (simulation.schema.json, ``modes``); modal element
#: limits are worked out for this many.
MAX_MODES = 100
#: Constants tried: this many steps between zero and the smallest measurement.
CONSTANT_STEPS = 400
#: A hexahedral or mixed mesh weighs a hexahedral node (M20.50, ADR-292) when its solve needs at
#: least this share of the memory of a ten-node mesh at the solver's limit: the meshes the limits
#: are decided on. Smaller ones are ruled by the laws' constants and the job's steps around the
#: solver, and weigh a hexahedral node more than the limits need.
WEIGHT_SHARE = 0.25


def fit_power_law(points: list[tuple[int, float]]) -> dict[str, float]:
    """``constant + coefficient * n ** exponent`` through (n, value) points, least squares on
    the logarithms of the values."""
    smallest = min(value for _, value in points)
    best: tuple[float, dict[str, float]] | None = None
    for step in range(CONSTANT_STEPS):
        constant = smallest * step / CONSTANT_STEPS
        xs = [math.log(n) for n, _ in points]
        ys = [math.log(value - constant) for _, value in points]
        mean_x, mean_y = sum(xs) / len(xs), sum(ys) / len(ys)
        exponent = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys, strict=True)) / sum(
            (x - mean_x) ** 2 for x in xs
        )
        coefficient = math.exp(mean_y - exponent * mean_x)
        error = sum(
            (math.log(value) - math.log(constant + coefficient * n**exponent)) ** 2
            for n, value in points
        )
        if best is None or error < best[0]:
            best = (error, {"constant": constant, "coefficient": coefficient, "exponent": exponent})
    assert best is not None
    law = best[1]
    law["largestRatio"] = max(
        value / (law["constant"] + law["coefficient"] * n ** law["exponent"]) for n, value in points
    )
    return {key: float(f"{value:.6g}") for key, value in law.items()}


#: What each solver's rows were measured with, for people reading estimator.json.
SOLVER_LABELS = {
    "pastix": "PaStiX (mixed precision) on one thread",
    "spooles": "SPOOLES on one thread (ADR-048)",
    "iterative_cholesky": "iterative Cholesky (one thread)",
    "iterative_scaling": "iterative scaling (one thread)",
}


def law(term: dict[str, float], nodes: float) -> float:
    return term["constant"] + term["coefficient"] * nodes ** term["exponent"]


def room_bytes(ratio: float) -> float:
    """The fitted peak memory a run may have on a LIMIT_MEMORY_BYTES machine: the usable share,
    over the margin and over the fit's worst shortfall (largestRatio). The shortfall keeps
    every measured mesh under the limit within its own rule."""
    return LIMIT_MEMORY_BYTES * USABLE_MEMORY_FRACTION / MEMORY_MARGIN / ratio


def node_limit(memory: dict[str, float]) -> float:
    """The node count whose fitted peak memory, raised by the fit's worst shortfall
    (largestRatio) and times the margin, fills the usable share of a LIMIT_MEMORY_BYTES
    machine."""
    room = room_bytes(memory["largestRatio"]) - memory["constant"]
    return (room / memory["coefficient"]) ** (1 / memory["exponent"])


def modal_node_limit(memory: dict[str, float], per_mode: dict[str, float]) -> float:
    """As node_limit, for a modal run with MAX_MODES modes: memory + MAX_MODES × per_mode is
    increasing in the node count, so the limit is found by bisection."""
    room = room_bytes(memory["largestRatio"])
    low, high = 1.0, 1e9
    for _ in range(200):
        middle = (low + high) / 2
        if law(memory, middle) + MAX_MODES * law(per_mode, middle) <= room:
            low = middle
        else:
            high = middle
    return low


def element_limit(nodes: float, rows: list[dict]) -> tuple[int, int]:
    """``nodes`` as an element count of one order: divided by the nodes per element of the
    measured mesh nearest that node count, rounded down to a thousand. Never more than the
    largest mesh measured (the maintainer had the benchmark stop at 500,000 elements, ADR-063),
    so a limit is never an extrapolation, nor more than the mesher makes. With it, the node count
    the limit stands for, by the same mesh's nodes per element (M20.50, ``maxNodes``)."""
    nearest = min(rows, key=lambda row: abs(row["nodes"] - nodes))
    largest = max(row["elements"] for row in rows)
    elements = min(nodes * nearest["elements"] / nearest["nodes"], largest, MESHER_LIMIT)
    limit = int(elements // 1000 * 1000)
    return limit, int(limit * nearest["nodes"] / nearest["elements"])


def increasing_inverse(value_at: Callable[[float], float], value: float) -> float:
    """The node count at which an increasing law reaches ``value`` (bisection)."""
    low, high = 0.0, 1e9
    for _ in range(200):
        middle = (low + high) / 2
        if value_at(middle) < value:
            low = middle
        else:
            high = middle
    return (low + high) / 2


def node_weights(
    rows: list[dict], tetrahedra: list[dict], memory_at: Callable[[float, int], float], floor: float
) -> dict[str, float]:
    """What one node of a body of 20-node hexahedra counts as in nodes of tetrahedra (M20.50,
    ADR-292), from ``rows``, the hexahedral and mixed meshes of hexsteps.json for one solver and
    analysis. A row's memory weight: the node count at which the model's memory law (``memory_at``,
    of nodes and modes) reaches the row's measured peak, less the row's tetrahedral nodes, over its
    hexahedral ones. Its time weight: the same against a power law through ``tetrahedra``, the
    block's tetrahedral meshes timed on the same machine with the same number of modes, since job
    times differ between machines and peak memory does not (ADR-132 item 2). Only rows that need
    ``floor`` bytes or more count, where the laws' constants and the steps around the solver no
    longer rule.

    The memory weight decides the limits, so it is read where they are decided: from the largest
    mesh of each family (a model and a method: the swept block, the mixed block, the swept shaft),
    the one nearest the limit, since on every family the weight falls as the mesh grows; the largest
    of those. The time weight sets the run's estimate and its stop limit, where too small a figure
    stops a run early, so it is the largest over every row. Each is rounded up to a thousandth."""
    weights = {"memory": 1.0, "time": 0.0}
    largest: dict[tuple[str, str], dict] = {}
    for row in rows:
        family = (row["model"], row["method"])
        if family not in largest or row["nodes"] > largest[family]["nodes"]:
            largest[family] = row
    used = 0
    for row in rows:
        if row["peakMemoryBytes"] < floor:
            continue
        modes = row.get("modes", 0)
        timed = [(t["nodes"], t["jobSeconds"]) for t in tetrahedra if t.get("modes", 0) == modes]
        if len({n for n, _ in timed}) < 2:
            raise SystemExit(
                f"hexsteps.json needs two tetrahedral block meshes or more of {row['solver']} "
                f"with {modes} modes to time {row['case']} against."
            )
        seconds = fit_power_law(timed)
        tetrahedral, hexahedral = row["tetrahedralNodes"], row["hexahedralNodes"]
        time_nodes = increasing_inverse(
            lambda n, seconds=seconds: law(seconds, n), row["jobSeconds"]
        )
        weights["time"] = max(weights["time"], (time_nodes - tetrahedral) / hexahedral)
        if row is largest[(row["model"], row["method"])]:
            memory_nodes = increasing_inverse(
                lambda n, modes=modes: memory_at(n, modes), row["peakMemoryBytes"]
            )
            weights["memory"] = max(weights["memory"], (memory_nodes - tetrahedral) / hexahedral)
            used += 1
    if used == 0:
        raise SystemExit(
            "hexsteps.json needs a hexahedral or mixed mesh of "
            f"{rows[0]['solver'] if rows else 'each solver'} whose solve needs "
            f"{floor / 2**30:.2f} GiB or more."
        )
    return {key: math.ceil(value * 1000) / 1000 for key, value in weights.items()}


def container_rows(data: dict) -> list[dict]:
    """The rows of a benchmark file measured in a container, one job at a time: every row but
    the host benchmark's (M23.4b), which the fit leaves out until M23.3a refits on them."""
    return [row for row in data["runs"] if HOST_BENCHMARK not in row]


def host_rows(data: dict) -> list[dict]:
    """The rows of a benchmark file that the host benchmark measured (M23.4b)."""
    return [row for row in data["runs"] if HOST_BENCHMARK in row]


def time_rows(data: dict) -> list[dict]:
    """The rows of a benchmark file that TIME_BENCHMARK measured and that ended well: the rows the
    time laws are fitted on (M23.3a)."""
    return [
        row
        for row in host_rows(data)
        if row[HOST_BENCHMARK] == TIME_BENCHMARK and row["status"] == "ok"
    ]


#: The real parts of TIME_BENCHMARK (host/<it>/parts.json): the stored runs of the system space
#: and the examples meshed finer in the same run, each with its peak memory (M23.4a, M23.4b).
PARTS = "parts.json"
#: The examples' bodies and mesh settings as that run had them (M22.24, ADR-405).
SETUPS = "setups.json"
ROOT = HERE.parents[2]
#: A ten-node mesh's nodes over its elements (M23.3c, ADR-384) is its shape's one record: a block
#: has about 1.45, a part whose elements lie near its surface more (2 for a thin wall). The term
#: is held to second-order tetrahedra: a four-node mesh has about a fifth of a node an element.
SHAPE_ORDER = 2
#: The analyses that solve three unknowns a node on PaStiX's static law.
STRUCTURAL = ("linear_static", "thermal_stress")
#: A steady thermal run solves one unknown a node where a structural run solves three, so its
#: matrix and factor have about a ninth of the entries (M23.3c, ADR-384): the share of the static
#: law's growing part a thermal run is estimated at is never less than this, whatever the rows say.
THERMAL_SHARE_LEAST = 1 / 9


def read_threads() -> dict | None:
    """TIME_BENCHMARK's thread pairs (its threads.json), or None when it has none."""
    path = HOST / TIME_BENCHMARK / "threads.json"
    return json.loads(path.read_text()) if path.exists() else None


def read_parts() -> dict | None:
    """TIME_BENCHMARK's real parts (its parts.json), or None when it has none."""
    path = HOST / TIME_BENCHMARK / PARTS
    return json.loads(path.read_text()) if path.exists() else None


def example_setups() -> dict[str, dict]:
    """What TIME_BENCHMARK keeps of the examples' setups as they stood when it ran (its
    setups.json: the bodies and the mesh settings), or nothing when it has none."""
    path = HOST / TIME_BENCHMARK / SETUPS
    return json.loads(path.read_text())["examples"] if path.exists() else {}


def part_spec(row: dict) -> dict | None:
    """The setup a real part's row was run from: an example's as the benchmark kept it, since the
    example may have changed after (M22.24, ADR-405), else its spec.json in packages/spec/samples,
    or a verification or acceptance case's in verification/; None when it is not there."""
    if row.get("kind") == "example":
        kept = example_setups().get(row["part"])
        if kept is not None:
            return kept
        path = ROOT / "packages" / "spec" / "samples" / row["part"] / "spec.json"
        return json.loads(path.read_text()) if path.exists() else None
    for folder in ("cases", "acceptance"):
        for path in sorted((ROOT / "verification" / folder).glob(f"{row['part']}-*/spec.json")):
            return json.loads(path.read_text())
    return None


def read_plates() -> list[dict]:
    """The solved rows of plates.json (plates.py, M23.3d), or none without the file."""
    if not PLATES.exists():
        return []
    return [row for row in json.loads(PLATES.read_text())["runs"] if row["status"] == "ok"]


def part_bodies(row: dict) -> int:
    """How many bodies a row's mesh has: a stack's plates, the bodies of a real part's setup, or
    one, the block's."""
    if "plates" in row:
        return row["plates"]
    spec = part_spec(row) if "part" in row and "kind" in row else None
    return max(1, len((spec or {}).get("bodies") or []))


def largest_body(row: dict) -> dict:
    """The nodes and elements of a row's largest body (M23.3d, ADR-387): the row's own record of
    it, the whole mesh where it has one body, and a real part's of several bodies from bodies.json
    (``bodies.py``), whose mesh must be the row's. One that file does not hold has none: it is then
    estimated as if every body were small, the high side."""
    if "largestBody" in row:
        return row["largestBody"]
    if part_bodies(row) == 1:
        return {"nodes": row["nodes"], "elements": row["elements"]}
    for made in json.loads(BODIES.read_text())["runs"] if BODIES.exists() else []:
        if all(made[key] == row[key] for key in ("part", "nodes", "elements")):
            return made["largestBody"]
    return {"nodes": 0, "elements": 0}


def tetrahedral_only(row: dict) -> bool:
    """Whether a real part's mesh is tetrahedra alone: its setup asks no body for hexahedra (no
    mesh method but tetrahedra, no method per body). Its row records no hexahedral nodes, so a
    mixed mesh would otherwise pass for one of tetrahedra (M23.3c, ADR-384)."""
    spec = part_spec(row)
    if spec is None:
        return False
    mesh = spec.get("mesh") or {}
    return mesh.get("method", "tetrahedra") == "tetrahedra" and not mesh.get("bodyMethods")


def memory_floor(memory: dict[str, float], block: list[dict]) -> float:
    """The lowest estimate over peak among the block's solves the memory law is checked on: what
    the law's margin already covers, which no real part may be estimated below."""
    return min(law(memory, row["nodes"]) / row["peakMemoryBytes"] for row in block)


def share_needed(memory: dict[str, float], nodes: float, peak: float, floor: float) -> float:
    """The least share of the law's growing part that keeps a row's estimate at ``floor`` times
    its peak or more."""
    growing = law(memory, nodes) - memory["constant"]
    return (floor * peak - memory["constant"]) / growing


def solid_thermal_stress(memory: dict[str, float], block: list[dict], parts: list[dict]) -> float:
    """What a thermal stress run needs over a static one on a mesh the shape term leaves alone: the
    most any thermal stress solve of ``parts`` no more slender than the block needs, never less
    than one (M23.3d, ADR-387)."""
    reference, floor = shape_reference(block), memory_floor(memory, block)
    needed = [
        share_needed(memory, row["nodes"], row["peakMemoryBytes"], floor)
        for row in parts
        if row["analysis"] == "thermal_stress" and row["nodes"] / row["elements"] <= reference
    ]
    return max([1.0, *needed])


def shape_reference(block: list[dict]) -> float:
    """The most nodes an element of any block solve, rounded up: the shape term starts above it."""
    return math.ceil(max(row["nodes"] / row["elements"] for row in block) * 1000) / 1000


def memory_shape(memory: dict[str, float], block: list[dict], parts: list[dict]) -> dict | None:
    """The shape term of a static PaStiX run's memory (M23.3c, ADR-384): the law's growing part
    times (nodes per element / nodesPerElement) ** -exponent for a ten-node tetrahedral mesh with
    more nodes an element than any block solve; since M23.3d (ADR-387) the estimate takes it for a
    mesh's largest body alone, so ``parts`` are meshes of one body: what several bodies need
    beside it is ``joined_share``'s. ``nodesPerElement`` is the block's largest, rounded up, so no
    block solve changes. ``exponent`` is the largest, rounded down, that keeps every one of
    ``parts`` (one step, second order, tetrahedra alone) at the block's lowest estimate over peak
    or above it, a thermal stress solve after what that analysis adds to a solid block
    (``solid_thermal_stress``): an envelope over every row, not a fit through them. None when no
    part would change."""
    reference, floor = shape_reference(block), memory_floor(memory, block)
    stress = solid_thermal_stress(memory, block, parts)
    exponent = math.inf
    for row in parts:
        ratio = row["nodes"] / row["elements"]
        if ratio <= reference:
            continue
        needed = share_needed(memory, row["nodes"], row["peakMemoryBytes"], floor)
        if row["analysis"] == "thermal_stress":
            needed /= stress
        if needed > 0:
            exponent = min(exponent, -math.log(needed) / math.log(ratio / reference))
    if exponent == math.inf or exponent <= 0:
        return None
    return {
        "nodesPerElement": reference,
        "exponent": math.floor(exponent * 1000) / 1000,
        "parts": len(parts),
    }


def thermal_block_rows(steps: dict) -> list[dict]:
    """The steady thermal solves of the block on PaStiX, both element orders, measured in a
    container (``steps.py --analysis steady_thermal --threads 2``; M23.3c). The host benchmark's
    thermal parts are slender, and a solid block needs about half as much again of the law."""
    return [
        row
        for row in container_rows(steps)
        if row["solver"] == "pastix" and row.get("analysis") == "steady_thermal"
    ]


def thermal_share(
    memory: dict[str, float], block: list[dict], parts: list[dict], weight: float
) -> float:
    """The share of the static law's growing part a steady thermal run's memory is estimated at
    (M23.3c, ADR-384): the most any thermal solve of ``parts`` (the host's thermal parts and the
    thermal block solves) needs to stay at the block's lowest
    estimate over peak or above it, never less than THERMAL_SHARE_LEAST, rounded up to a
    ten-thousandth. A hexahedral part's nodes count as ``weight`` each, as the estimate counts
    them."""
    floor = memory_floor(memory, block)
    share = THERMAL_SHARE_LEAST
    for row in parts:
        nodes = row["nodes"] * (weight if part_hexahedral(row) else 1)
        share = max(share, share_needed(memory, nodes, row["peakMemoryBytes"], floor))
    return math.ceil(share * 10000) / 10000


def shape_share(shape: dict | None, body: dict) -> float:
    """The shape term's share for one body, by its own nodes and elements."""
    if shape is None or not body["elements"]:
        return 1
    ratio = body["nodes"] / body["elements"] / shape["nodesPerElement"]
    return 1 if ratio <= 1 else ratio ** -shape["exponent"]


def mesh_share(memory: dict, shape: dict | None, joined: float, row: dict) -> float:
    """The share of the static law's growing part a one-step solve on ten-node tetrahedra is
    estimated at (M23.3d, ADR-387): the shape term's on the part of the row's largest body, and
    ``joined`` on what the others add; ``meshShare`` of packages/spec/src/estimator.ts."""
    body = largest_body(row)
    part = (body["nodes"] / row["nodes"]) ** memory["exponent"]
    return joined - (joined - shape_share(shape, body)) * part


def joined_share(
    memory: dict[str, float], shape: dict | None, block: list[dict], rows: list[dict]
) -> float:
    """The share of the static law's growing part the bodies joined to a mesh's largest one are
    estimated at (M23.3d, ADR-387): the most any static solve of ``rows`` (meshes of several
    bodies whose largest is known) needs for ``mesh_share`` to keep it at the block's lowest
    estimate over peak or above it, never less than the whole law, rounded up to a
    ten-thousandth."""
    floor = memory_floor(memory, block)
    share = 1.0
    for row in rows:
        body = largest_body(row)
        part = (body["nodes"] / row["nodes"]) ** memory["exponent"]
        needed = share_needed(memory, row["nodes"], row["peakMemoryBytes"], floor)
        share = max(share, (needed - shape_share(shape, body) * part) / (1 - part))
    return math.ceil(share * 10000) / 10000


def thermal_stress_share(
    memory: dict[str, float],
    shape: dict | None,
    joined: float,
    block: list[dict],
    rows: list[dict],
) -> float:
    """What a thermal stress run's share is multiplied by (M23.3d, ADR-387): CalculiX solves the
    temperatures and then the stresses in one process, whose peak is above the static solve's on
    the same mesh. The most any thermal stress solve of ``rows`` needs over its mesh's share to
    stay at the block's lowest estimate over peak or above it, never less than one, rounded up to
    a ten-thousandth."""
    floor = memory_floor(memory, block)
    factor = 1.0
    for row in rows:
        needed = share_needed(memory, row["nodes"], row["peakMemoryBytes"], floor)
        factor = max(factor, needed / mesh_share(memory, shape, joined, row))
    return math.ceil(factor * 10000) / 10000


def load_cases_share(
    memory: dict[str, float], joined: float, block: list[dict], rows: list[dict]
) -> float:
    """What the share of a static run of several load cases is multiplied by (M23.3d, ADR-387):
    each load case is a step of its own, and CalculiX's peak over several steps is above one step's
    on the same mesh. The most any solve of ``rows`` needs over its mesh's share, the shape term
    left out as the estimate does for such a run, to stay at the block's lowest estimate over peak
    or above it, never less than one, rounded up to a ten-thousandth."""
    floor = memory_floor(memory, block)
    factor = 1.0
    for row in rows:
        needed = share_needed(memory, row["nodes"], row["peakMemoryBytes"], floor)
        factor = max(factor, needed / mesh_share(memory, None, joined, row))
    return math.ceil(factor * 10000) / 10000


#: A mesh of more nodes an element than this has 20-node hexahedra (check.py's
#: HEXAHEDRAL_NODES_PER_ELEMENT): a real part's row records no hexahedral nodes.
HEXAHEDRAL_NODES_PER_ELEMENT = 2.5


def part_hexahedral(row: dict) -> bool:
    return row["nodes"] > HEXAHEDRAL_NODES_PER_ELEMENT * row["elements"]


def real_part_terms(
    model: dict,
    steps: dict,
    threads: dict | None,
    parts: dict | None,
    plates: list[dict] | None = None,
) -> dict[str, object]:
    """PaStiX's memory terms for real parts (M23.3c, ADR-384), from TIME_BENCHMARK's block solves
    on tetrahedra (one thread and the Standard slot's) and its real parts: the shape term of a
    static run and the share of a steady thermal run. Nothing without the host's rows."""
    if parts is None:
        return {}
    block = [
        row
        for row in time_rows(steps)
        if row["solver"] == "pastix" and row.get("analysis", "linear_static") == "linear_static"
    ] + [
        row
        for row in (threads or {"runs": []})["runs"]
        if row["solver"] == "pastix" and row.get("threads", 1) > 1 and row["status"] == "ok"
    ]
    if not block:
        return {}
    solved = [
        row
        for row in parts["runs"]
        if row["status"] == "ok" and row.get("peakMemoryBytes") and row["solver"] == "pastix"
    ]
    static = [
        row
        for row in solved
        if row["analysis"] in STRUCTURAL
        and row["order"] == SHAPE_ORDER
        and (row.get("loadCases") or 1) == 1
        and not part_hexahedral(row)
        and tetrahedral_only(row)
    ]
    thermal = [
        *(row for row in solved if row["analysis"] == "steady_thermal"),
        *thermal_block_rows(steps),
    ]
    memory = model["peakMemoryBytes"]
    terms: dict[str, object] = {}
    stacks = [row for row in plates or [] if row["analysis"] in STRUCTURAL]
    rows = [*static, *(row for row in stacks if (row.get("loadCases") or 1) == 1)]
    # The shape term from meshes of one body, what is joined to the largest body from those of
    # several, each solved in one step.
    alone = [row for row in rows if part_bodies(row) == 1]
    several = [row for row in rows if row["analysis"] == "linear_static" and part_bodies(row) > 1]
    shape = memory_shape(memory, block, alone)
    if shape is not None:
        terms["peakMemoryShape"] = shape
    if thermal:
        terms["steadyThermalMemoryShare"] = thermal_share(
            memory, block, thermal, model["hexahedralNodes"]["memory"]
        )
    # Several bodies, thermal stress and several load cases (M23.3d, ADR-387), from plates.json and
    # the real parts beside it.
    if plates:
        joined = joined_share(memory, shape, block, several)
        terms["joinedMemoryShare"] = joined
        terms["thermalStressMemoryShare"] = thermal_stress_share(
            memory,
            shape,
            joined,
            block,
            [row for row in rows if row["analysis"] == "thermal_stress"],
        )
        terms["loadCasesMemoryShare"] = load_cases_share(
            memory, joined, block, [row for row in stacks if (row.get("loadCases") or 1) > 1]
        )
    return terms


def rounded(law: dict[str, float]) -> dict[str, float]:
    return {key: float(f"{value:.6g}") for key, value in law.items()}


def one_factor(points: list[tuple[float, float]]) -> float:
    """The factor k that brings every ``rest + k * part`` closest to its measured value, least
    squares on the logarithms, over ``points`` of (part, rest, measured); searched in FACTOR_STEP
    steps up to 2."""
    best: tuple[float, float] | None = None
    for step in range(1, int(2 / FACTOR_STEP) + 1):
        k = step * FACTOR_STEP
        error = sum(
            (math.log(measured) - math.log(rest + k * part)) ** 2 for part, rest, measured in points
        )
        if best is None or error < best[0]:
            best = (error, k)
    assert best is not None
    return best[1]


def slot_floor(rows: list[dict]) -> tuple[float, dict[str, float]]:
    """The time a job holds its slot however small its mesh, and the law it is read from: the
    constant of the default solver's second-order law fitted on TIME_BENCHMARK's one-thread rows
    (``rows``), which need three sizes or more."""
    points = [
        (row["nodes"], row["jobSeconds"])
        for row in rows
        if row["solver"] == "pastix"
        and row["order"] == 2
        and row.get("threads", 1) == 1
        and row.get("analysis", "linear_static") == "linear_static"
    ]
    if len({n for n, _ in points}) < 3:
        raise SystemExit(
            "steps.json needs three sizes or more of PaStiX's second-order rows of "
            f"{TIME_BENCHMARK} on one thread to fit the slot's floor."
        )
    law = fit_power_law(points)
    return law["constant"], law


def host_time_laws(
    container: dict[str, dict[str, float]], rows: list[dict], floor: float, fitted: dict | None
) -> dict[str, dict[str, float]]:
    """A solver's one-thread time law per element order on the host, from ``rows``, its linear
    static rows of TIME_BENCHMARK on one thread. An order measured at three sizes or more is fitted
    whole (``fitted``, PaStiX's second order, whose constant is the floor). Any other keeps the
    container's exponent (``container``) and takes the floor as its constant and the container's
    coefficient times the machine's factor: the largest, over the solver's rows of that order (or,
    with none, of the other order against the other order's container law), of the measured time
    less the floor over the container law's part that grows with the mesh. The largest, so the
    law is on the safe side of every row it was read from."""
    laws: dict[str, dict[str, float]] = {}
    for order in (1, 2):
        own = [row for row in rows if row["order"] == order]
        if fitted is not None and order == 2:
            laws["order2"] = fitted
            continue
        measured = own or [row for row in rows if row["order"] != order]
        if not measured:
            raise SystemExit(f"steps.json has no rows of {TIME_BENCHMARK} for a solver it fits.")
        base = container[f"order{order if own else 3 - order}"]
        factors = [
            (row["jobSeconds"] - floor) / (base["coefficient"] * row["nodes"] ** base["exponent"])
            for row in measured
        ]
        if min(factors) <= 0:
            raise SystemExit(f"a row of {TIME_BENCHMARK} took less than the slot's floor.")
        same = container[f"order{order}"]
        law = {
            "constant": floor,
            "coefficient": same["coefficient"] * max(factors),
            "exponent": same["exponent"],
        }
        law["largestRatio"] = (
            max(
                row["jobSeconds"] / (floor + law["coefficient"] * row["nodes"] ** law["exponent"])
                for row in own
            )
            if own
            else same["largestRatio"]
        )
        laws[f"order{order}"] = rounded(law)
    return laws


def threaded_laws(
    one: dict[str, dict[str, float]], pairs: list[dict]
) -> dict[str, dict[str, float]]:
    """PaStiX's time laws on STANDARD_THREADS threads (ADR-378): the one-thread laws with the part
    that grows with the mesh times one factor, fitted on ``pairs``, TIME_BENCHMARK's rows on that
    many threads, against the one-thread second-order law. The floor is the job's own start and end,
    which more threads do not shorten; the benchmark measured the pairs on second-order meshes only,
    so the first order takes the same factor."""
    law2 = one["order2"]
    points = [
        (
            law2["coefficient"] * row["nodes"] ** law2["exponent"],
            law2["constant"],
            row["jobSeconds"],
        )
        for row in pairs
    ]
    if len(points) < 2:
        raise SystemExit(
            f"host/{TIME_BENCHMARK}/threads.json needs two PaStiX rows or more on "
            f"{STANDARD_THREADS} threads to fit their factor."
        )
    factor = one_factor(points)
    laws = {}
    for order in ("order1", "order2"):
        law = {**one[order], "coefficient": one[order]["coefficient"] * factor}
        if order == "order2":
            law["largestRatio"] = max(
                measured / (rest + factor * part) for part, rest, measured in points
            )
        laws[order] = rounded(law)
    return laws


def hexsteps_rows(
    hexsteps: dict, solver: str, analysis: str, host: bool = False
) -> tuple[list[dict], list[dict]]:
    """A solver's solved rows of hexsteps.json for one analysis: the meshes with hexahedra, and
    the block's tetrahedral meshes timed beside them; the container's, or with ``host``
    TIME_BENCHMARK's (M23.3a)."""
    rows = [
        row
        for row in (time_rows(hexsteps) if host else container_rows(hexsteps))
        if row["solver"] == solver
        and row.get("analysis", "linear_static") == analysis
        and row["status"] == "ok"
    ]
    hexahedral = [row for row in rows if row["hexahedralNodes"] > 0]
    tetrahedra = [row for row in rows if row["hexahedralNodes"] == 0 and row["model"] == "block"]
    return hexahedral, tetrahedra


def static_rows(steps: dict) -> list[dict]:
    """The linear static rows measured in a container; rows measured before M6.3 do not name
    their analysis."""
    return [
        row
        for row in container_rows(steps)
        if row.get("analysis", "linear_static") == "linear_static"
    ]


def host_modal_laws(
    seconds: dict[str, float], per_mode: dict[str, float], rows: list[dict], floor: float
) -> tuple[dict[str, float], dict[str, float]]:
    """A modal model's two time laws on the host (M23.3a): the container's exponents, the floor as
    the constant of the part per mesh, and both parts that grow (the part per mesh's and the whole
    part per mode) times one factor fitted on ``rows``, the solver's modal rows of
    TIME_BENCHMARK."""
    points = [
        (
            seconds["coefficient"] * row["nodes"] ** seconds["exponent"]
            + row["modes"] * law(per_mode, row["nodes"]),
            floor,
            row["jobSeconds"],
        )
        for row in rows
    ]
    factor = one_factor(points)
    mesh = {**seconds, "constant": floor, "coefficient": seconds["coefficient"] * factor}
    mesh["largestRatio"] = max(measured / (rest + factor * part) for part, rest, measured in points)
    mode = {
        **per_mode,
        "constant": per_mode["constant"] * factor,
        "coefficient": per_mode["coefficient"] * factor,
    }
    return rounded(mesh), rounded(mode)


def fit_modal(steps: dict, hexsteps: dict) -> dict:
    """The modal models, per solver measured: the part per mesh and the part per mode of the
    peak memory and the job time, each a power law in the node count, the element limits
    for MAX_MODES modes, and what a hexahedral node counts as (M20.50). With TIME_BENCHMARK's
    modal rows of a solver, its time laws are the host's (``host_modal_laws``)."""
    host = [row for row in time_rows(steps) if row.get("analysis") == "modal"]
    floor = slot_floor(time_rows(steps))[0] if host else None
    models = {}
    modal = [row for row in container_rows(steps) if row.get("analysis") == "modal"]
    for solver in sorted({row["solver"] for row in modal}):
        rows = [row for row in modal if row["solver"] == solver]
        meshes: dict[tuple[int, int], list[dict]] = {}
        for row in rows:
            meshes.setdefault((row["order"], row["targetElements"]), []).append(row)
        parts: dict[str, list[tuple[int, float]]] = {
            "memory": [],
            "memoryPerMode": [],
            "seconds": [],
            "secondsPerMode": [],
        }
        for measured in meshes.values():
            fewest = min(measured, key=lambda row: row["modes"])
            most = max(measured, key=lambda row: row["modes"])
            if fewest["modes"] == most["modes"]:
                continue
            span = most["modes"] - fewest["modes"]
            # Memory: the line through the fewest and the most modes. It bends upwards between
            # them, so the line is above the measurements there, which the limits want.
            per_mode = (most["peakMemoryBytes"] - fewest["peakMemoryBytes"]) / span
            parts["memory"].append(
                (fewest["nodes"], fewest["peakMemoryBytes"] - fewest["modes"] * per_mode)
            )
            parts["memoryPerMode"].append((fewest["nodes"], per_mode))
            # Time: the least-squares line through every number of modes measured (M12.6). The
            # line through the two ends was up to 2 s above a 5 s job at 10 modes on the VPS.
            modes = [row["modes"] for row in measured]
            seconds = [row["jobSeconds"] for row in measured]
            mean_modes, mean_seconds = sum(modes) / len(modes), sum(seconds) / len(seconds)
            per_mode = sum(
                (m - mean_modes) * (t - mean_seconds) for m, t in zip(modes, seconds, strict=True)
            ) / sum((m - mean_modes) ** 2 for m in modes)
            parts["seconds"].append((fewest["nodes"], mean_seconds - mean_modes * per_mode))
            parts["secondsPerMode"].append((fewest["nodes"], per_mode))
        if len(parts["memory"]) < 3:
            raise SystemExit(
                f"steps.json needs at least three {solver} modal meshes, each with two numbers "
                "of modes, to fit three coefficients."
            )
        laws = {name: fit_power_law(points) for name, points in parts.items()}
        for name, key in (("memory", "peakMemoryBytes"), ("seconds", "jobSeconds")):
            # How far the whole sum fell short at worst, over every modal row.
            ratio = max(
                row[key]
                / (
                    law(laws[name], row["nodes"])
                    + row["modes"] * law(laws[name + "PerMode"], row["nodes"])
                )
                for row in rows
            )
            laws[name]["largestRatio"] = float(f"{ratio:.6g}")
        limit = modal_node_limit(laws["memory"], laws["memoryPerMode"])
        orders, limit_nodes = {}, {}
        for order in (1, 2):
            measured = [row for row in rows if row["order"] == order]
            if not measured:
                raise SystemExit(f"steps.json has no {solver} modal rows of order {order}.")
            orders[f"order{order}"], limit_nodes[f"order{order}"] = element_limit(limit, measured)

        def modal_memory(n: float, modes: int, laws: dict = laws) -> float:
            return law(laws["memory"], n) + modes * law(laws["memoryPerMode"], n)

        hexahedral, tetrahedra = hexsteps_rows(hexsteps, solver, "modal")
        measured_here = [row for row in host if row["solver"] == solver]
        if floor is not None and measured_here:
            laws["seconds"], laws["secondsPerMode"] = host_modal_laws(
                laws["seconds"], laws["secondsPerMode"], measured_here, floor
            )
        nodes = [row["nodes"] for row in rows]
        modes = [row["modes"] for row in rows]
        models[solver] = {
            "solver": SOLVER_LABELS[solver]
            + ", CalculiX "
            + ", ".join(sorted({row["ccxVersion"] for row in rows})),
            "peakMemoryBytes": laws["memory"],
            "peakMemoryBytesPerMode": laws["memoryPerMode"],
            "jobSeconds": laws["seconds"],
            "jobSecondsPerMode": laws["secondsPerMode"],
            "fittedNodes": [min(nodes), max(nodes)],
            "fittedModes": [min(modes), max(modes)],
            "maxElements": orders,
            "maxNodes": limit_nodes,
            "hexahedralNodes": node_weights(
                hexahedral,
                tetrahedra,
                modal_memory,
                WEIGHT_SHARE * modal_memory(limit_nodes["order2"], MAX_MODES),
            ),
        }
    return models


def fit(steps: dict, hexsteps: dict, threads: dict | None = None) -> dict:
    """The estimator table's per-solver models, element limits and margins from the job-step
    rows. Memory is fitted for both element orders together: per node they need about the same.
    Time is fitted per order: per node a ten-node mesh takes longer, most of all with the
    iterative solvers, and one law for both missed the 30 percent margin (M8.9). With rows of
    TIME_BENCHMARK, the time laws are the host's (M23.3a): ``threads`` is its threads.json (read
    from host/ when not given), whose rows on STANDARD_THREADS threads give PaStiX's laws in a
    Standard slot."""
    models = {}
    host = [
        row for row in time_rows(steps) if row.get("analysis", "linear_static") == "linear_static"
    ]
    floor, fitted = slot_floor(host) if host else (None, None)
    for solver, label in SOLVER_LABELS.items():
        rows = [row for row in static_rows(steps) if row["solver"] == solver]
        for order in (1, 2):
            if sum(row["order"] == order for row in rows) < 3:
                raise SystemExit(
                    f"steps.json needs at least three {solver} rows of order {order} to fit "
                    "three coefficients."
                )
        nodes = [row["nodes"] for row in rows]
        memory = fit_power_law([(row["nodes"], row["peakMemoryBytes"]) for row in rows])
        limit = node_limit(memory)
        orders, limit_nodes = {}, {}
        for order in (1, 2):
            measured = [row for row in rows if row["order"] == order]
            orders[f"order{order}"], limit_nodes[f"order{order}"] = element_limit(limit, measured)
        seconds = {
            f"order{order}": fit_power_law(
                [(row["nodes"], row["jobSeconds"]) for row in rows if row["order"] == order]
            )
            for order in (1, 2)
        }
        hexahedral, tetrahedra = hexsteps_rows(hexsteps, solver, "linear_static")
        timed = [row for row in host if row["solver"] == solver and row.get("threads", 1) == 1]
        one_thread = None
        count = 1
        if floor is not None and timed:
            seconds = host_time_laws(seconds, timed, floor, fitted if solver == "pastix" else None)
            hexahedral_here, tetrahedra_here = hexsteps_rows(
                hexsteps, solver, "linear_static", host=True
            )
            if hexahedral_here:
                hexahedral, tetrahedra = hexahedral_here, tetrahedra_here
            if solver in THREADED_SOLVERS:
                pairs = [
                    row
                    for row in (threads or read_threads() or {"runs": []})["runs"]
                    if row["solver"] == solver
                    and row.get("threads") == STANDARD_THREADS
                    and row["status"] == "ok"
                ]
                one_thread, seconds = seconds, threaded_laws(seconds, pairs)
                count = STANDARD_THREADS
        model = {
            "solver": (
                label.replace("on one thread", f"on {STANDARD_THREADS} threads in a Standard slot")
                if count > 1
                else label
            )
            + ", CalculiX "
            + ", ".join(sorted({row["ccxVersion"] for row in rows})),
            "threads": count,
            "peakMemoryBytes": memory,
            "jobSecondsByOrder": seconds,
        }
        if one_thread is not None:
            model["jobSecondsOneThreadByOrder"] = one_thread
        models[solver] = {
            **model,
            "fittedNodes": [min(nodes), max(nodes)],
            "maxElements": orders,
            "maxNodes": limit_nodes,
            "hexahedralNodes": node_weights(
                hexahedral,
                tetrahedra,
                lambda n, _modes, memory=memory: law(memory, n),
                WEIGHT_SHARE * law(memory, limit_nodes["order2"]),
            ),
        }
    if floor is not None:
        models["pastix"].update(
            real_part_terms(
                models["pastix"], steps, threads or read_threads(), read_parts(), read_plates()
            )
        )
    return {
        "analyses": {"linear_static": models, "modal": fit_modal(steps, hexsteps)},
        "memoryMargin": MEMORY_MARGIN,
        "usableMemoryFraction": USABLE_MEMORY_FRACTION,
        "limitMemoryBytes": LIMIT_MEMORY_BYTES,
    }


#: The key of a mesh row ``meshjob.py`` measured: the engine's mesh job in a container (M23.3b).
ENGINE_MESH = "engine"


def mesh_job_rows(mesh: dict) -> tuple[list[dict], list[dict]]:
    """The block meshes the mesh job's laws are fitted on (M23.3b): ``meshjob.py``'s rows for its
    memory and TIME_BENCHMARK's for its time, each made whole (``status`` ok)."""
    memory = [
        row
        for row in mesh["runs"]
        if row.get("key") == ENGINE_MESH and HOST_BENCHMARK not in row and row["status"] == "ok"
    ]
    timed = [
        row
        for row in host_rows(mesh)
        if row[HOST_BENCHMARK] == TIME_BENCHMARK
        and row["status"] == "ok"
        and row["model"] == "block"
    ]
    return memory, timed


def fit_mesh_job(mesh: dict) -> dict:
    """The engine's mesh job by element order (M23.3b, ADR-381): its peak memory and the seconds
    it holds its Light slot, each a power law in the elements of tetrahedral block meshes, and what
    a 20-node hexahedron counts as in second-order tetrahedra: the largest ratio of a swept
    block's measured memory or time to the laws' at its element count, never less than one."""
    memory_rows, time_rows_ = mesh_job_rows(mesh)
    laws: dict[str, dict] = {"peakMemoryBytes": {}, "jobSeconds": {}}
    fitted: dict[str, list[int]] = {}
    for order in (1, 2):
        key = f"order{order}"
        for name, rows, field in (
            ("peakMemoryBytes", memory_rows, "peakMemoryBytes"),
            ("jobSeconds", time_rows_, "meshSeconds"),
        ):
            points = [
                (row["elements"], float(row[field]))
                for row in rows
                if row["order"] == order and row["method"] == "tetrahedra"
            ]
            if len({n for n, _ in points}) < 3:
                raise SystemExit(
                    f"mesh.json needs three sizes or more of order {order} tetrahedral block "
                    f"meshes to fit the mesh job's {name}."
                )
            laws[name][key] = fit_power_law(points)
        sizes = [
            row["elements"]
            for row in memory_rows
            if row["order"] == order and row["method"] == "tetrahedra"
        ]
        fitted[key] = [min(sizes), max(sizes)]
    ratios = [1.0]
    for name, rows, field in (
        ("peakMemoryBytes", memory_rows, "peakMemoryBytes"),
        ("jobSeconds", time_rows_, "meshSeconds"),
    ):
        tetrahedral = laws[name]["order2"]
        for row in rows:
            if row["method"] != "hexahedra" or row["order"] != 2:
                continue
            # The tetrahedra a hexahedron counts as: the law's inverse at the row's measure.
            value = float(row[field])
            if value <= tetrahedral["constant"]:
                continue
            count = ((value - tetrahedral["constant"]) / tetrahedral["coefficient"]) ** (
                1 / tetrahedral["exponent"]
            )
            ratios.append(count / row["elements"])
    return {
        "peakMemoryBytes": laws["peakMemoryBytes"],
        "jobSeconds": laws["jobSeconds"],
        "fittedElements": fitted,
        "hexahedralElements": float(f"{max(ratios):.3g}"),
    }


#: The terms of the mesh-size model (M20.11, ADR-242; M24.39, ADR-412), in the order the
#: coefficients are fitted: per body, the cells its volume holds and its faces' areas over their
#: element sizes squared, for tetrahedra and, by second-order meshes only, for 20-node hexahedra
#: (``size_features``).
SIZE_TERMS = ("tetrahedraVolume", "tetrahedraArea", "hexahedraVolume", "hexahedraArea")
#: The quantiles of measured over fitted at the two ends of the mesh-size model's ranges, which
#: hold the share between them.
SIZE_RANGE_TAILS = (0.025, 0.975)
SIZE_RANGE_QUANTILE = SIZE_RANGE_TAILS[1] - SIZE_RANGE_TAILS[0]
#: The same for swept bodies. A thin wall or a small feature of the section holds the elements of a
#: coarse sweep down everywhere, which the model does not follow: the eight of the benchmark's 83
#: meshes over this end are 4.7 to 20 times the middle, seven of them at fineness 1 and 3. An end
#: that held them would say of every plain block that it may come out ten times larger.
SWEPT_RANGE_TAILS = (0.025, 0.9)
#: How far small elements reach from a face that is sized below the largest element (M24.39,
#: ADR-412), chosen on the benchmark's meshes: ``nearGap``, the depth beside a narrow gap that is
#: meshed at the gap's own size, in gaps; ``rim``, how much of the zone lies past the face's edges,
#: against a quarter tube along them; ``curveSlope``, the size's growth per unit of distance from a
#: curved face (from a gap it is the sizing set's own growth less one).
SIZE_ZONES = {"nearGap": 1.5, "rim": 4.5, "curveSlope": 0.25}
#: The tetrahedra the engine makes in one body at most (its own ENGINE_TETS_PER_BODY): over it the
#: mesh job leaves the body's narrow gaps out and meshes again.
BODY_ELEMENT_LIMIT = 1_000_000
#: The sizes a body's graded volume is summed over, evenly on a log scale.
SIZE_STEPS = 60


def graded_cells(
    volume: float,
    faces: list[tuple[float, float, float, float | None]],
    h: float,
    growth: float,
    zones: dict[str, float] = SIZE_ZONES,
) -> float:
    """The cells a body of ``volume`` holds where its elements are ``h`` large but near ``faces``
    smaller: each its area, its perimeter, the element size on it and, where that is a narrow
    gap's, the gap. The volume meshed at a size of at most s is the sum over the faces of the
    layer in which the size grows from the face's own to s, no more than the body; each size's
    share of the volume over the size cubed is summed over ``SIZE_STEPS`` sizes.
    packages/spec/src/estimator.ts (``gradedCells``) works out the same sum."""
    lowest = min((size for _, _, size, _ in faces), default=h)
    if lowest >= h:
        return volume / h**3
    ratio = (h / lowest) ** (1 / (SIZE_STEPS - 1))
    cells = held = 0.0
    before = lowest
    for k in range(SIZE_STEPS):
        size = lowest * ratio**k
        within = 0.0
        for area, perimeter, own, gap in faces:
            if size < own * (1 - 1e-9):
                continue
            slope = zones["curveSlope"] if gap is None else growth - 1
            depth = max(size - own, 0.0) / slope
            if gap is not None:
                depth += zones["nearGap"] * gap
            within += depth * (area + zones["rim"] * perimeter * depth / 2)
        within = min(max(within, held), volume)
        cells += (within - held) / (before * size) ** 1.5
        held, before = within, size
    return cells + (volume - held) / h**3


def size_features(row: dict, part: dict, gaps: bool = True) -> list[float]:
    """A mesh's four terms (M24.39, ADR-412). A face of a body of tetrahedra is meshed at the
    largest element, or at its narrow gap (proximity capture, one element across; no smaller than
    the minimum), or at its radius times the curvature angle, whichever is smallest, and the sizes
    grow from there into the body (``graded_cells``); a swept body's volume is at the largest
    element. The terms are each body's cells and each of its faces' areas over the face's size
    squared, summed by the element the body was meshed with. A body whose gaps the mesh job left
    out to stay under the engine's limit is taken without them. ``gaps`` False: as for a geometry
    whose import recorded neither gaps nor bends, every face at the body's thickness, twice its
    volume over its area. packages/spec/src/estimator.ts works out the same terms from the mesh
    settings."""
    h = row["maxSizeMetres"]
    angle = math.radians(row["curvatureAngle"])
    features = [0.0, 0.0, 0.0, 0.0]
    volumes = {body["tag"]: body["volume"] for body in part["bodies"]}
    for body in row["bodies"]:
        tag = body["tag"]
        faces = [face for face in part["faces"] if tag in face["bodies"]]
        curved = [
            min(h, (face["radius"] or (gaps and face["bend"]) or math.inf) * angle)
            for face in faces
        ]
        if body["element"] == "C3D20":
            features[2] += volumes[tag] / h**3
            features[3] += sum(
                face["area"] / size**2 for face, size in zip(faces, curved, strict=True)
            )
            continue
        area = sum(face["area"] for face in faces)
        thickness = 2 * volumes[tag] / area if area > 0 else math.inf
        sized = []
        for face, own in zip(faces, curved, strict=True):
            gap = face["gap"] if gaps else thickness
            if body["proximity"] == "proximity_off" or (
                body["proximity"] is not None and gap is not None and gap < row["minSizeMetres"]
            ):
                gap = None
            size = own if gap is None else max(gap, row["minSizeMetres"])
            if size >= h or size > own:
                size, gap = own, None
            sized.append((face["area"], face["perimeter"], size, gap))
            features[1] += face["area"] / size**2
        features[0] += graded_cells(volumes[tag], sized, h, row["growth"])
    return features


def least_squares(rows: list[list[float]], targets: list[float]) -> list[float]:
    """Coefficients c, none negative, that make every sum(c x) closest to its target relatively:
    least squares on (sum(c x) / y - 1). A coefficient the fit would make negative is left at
    zero and the rest fitted again; a term no row has is zero."""
    free = [k for k in range(len(rows[0])) if any(row[k] > 0 for row in rows)]
    while True:
        scaled = [[row[k] / y for k in free] for row, y in zip(rows, targets, strict=True)]
        n = len(free)
        a = [[sum(r[i] * r[j] for r in scaled) for j in range(n)] for i in range(n)]
        b = [sum(r[i] for r in scaled) for i in range(n)]
        # Gaussian elimination with partial pivoting: at most four unknowns.
        for i in range(n):
            pivot = max(range(i, n), key=lambda k, i=i: abs(a[k][i]))
            a[i], a[pivot] = a[pivot], a[i]
            b[i], b[pivot] = b[pivot], b[i]
            for k in range(i + 1, n):
                factor = a[k][i] / a[i][i]
                a[k] = [x - factor * y for x, y in zip(a[k], a[i], strict=True)]
                b[k] -= factor * b[i]
        solved = [0.0] * n
        for i in reversed(range(n)):
            solved[i] = (b[i] - sum(a[i][j] * solved[j] for j in range(i + 1, n))) / a[i][i]
        negative = [free[i] for i in range(n) if solved[i] < 0]
        if not negative:
            out = [0.0] * len(rows[0])
            for i, k in enumerate(free):
                out[k] = solved[i]
            return out
        free = [k for k in free if k not in negative]


def weighted_quantile(values: list[float], weights: list[float], share: float) -> float:
    """The value below which ``share`` of the weight of ``values`` lies, each value standing at the
    middle of its own weight, by linear interpolation; the first or the last value past the ends."""
    ordered = sorted(zip(values, weights, strict=True))
    whole = sum(weights)
    below = 0.0
    last: tuple[float, float] | None = None
    for value, weight in ordered:
        at = (below + weight / 2) / whole
        if share <= at:
            if last is None:
                return value
            return last[1] + (value - last[1]) * (share - last[0]) / (at - last[0])
        last = (at, value)
        below += weight
    return ordered[-1][0]


def source_weights(sources: list[str]) -> list[float]:
    """A weight for each mesh by where its part is from, so that every source counts as much as
    any other however many meshes it has: the corpus and the generated parts are many and alike,
    real machined parts few and each its own (M24.39, ADR-412)."""
    return [1 / sources.count(source) for source in sources]


def fit_mesh_size(sizes: dict) -> dict:
    """The mesh-size model (M20.11, ADR-242; M24.39, ADR-412): per element order, elements and
    nodes as a sum of the four terms of ``size_features`` with fitted coefficients, scaled so that
    half the meshes come out larger, and the ranges of measured over fitted between the quantiles
    SIZE_RANGE_TAILS: of the meshes of tetrahedra, of the same meshes worked out without their
    gaps and bends, and, between SWEPT_RANGE_TAILS, of the meshes all swept. Of the meshes of
    tetrahedra each source of parts counts the same (``source_weights``); those swept are the
    corpus's but for a few."""
    parts = {part["part"]: part for part in sizes["parts"]}
    model: dict[str, dict] = {}
    for order in (1, 2):
        rows = [row for row in sizes["runs"] if row["order"] == order]
        if len(rows) < 8:
            raise SystemExit(f"sizes.json needs at least eight meshes of order {order}.")
        features = [size_features(row, parts[row["part"]]) for row in rows]
        swept = [f[2] > 0 for f in features]
        whole = [f[0] == 0 for f in features]
        fitted: dict[str, dict] = {}
        for quantity in ("elements", "nodes"):
            measured = [float(row[quantity]) for row in rows]
            coefficients = least_squares(features, measured)

            def ratios(
                chosen: list[bool],
                terms: list[list[float]] = features,
                law: list[float] = coefficients,
                counts: list[float] = measured,
            ) -> list[float]:
                return [
                    y / sum(c * x for c, x in zip(law, f, strict=True))
                    for f, y, keep in zip(terms, counts, chosen, strict=True)
                    if keep
                ]

            tetrahedral = [not s for s in swept]
            weights = {
                "tetrahedra": source_weights(
                    [
                        parts[row["part"]]["source"]
                        for row, keep in zip(rows, tetrahedral, strict=True)
                        if keep
                    ]
                ),
                "hexahedra": [1.0] * sum(whole),
            }
            for kinds, name, terms in (
                (tetrahedral, "tetrahedra", (0, 1)),
                (whole, "hexahedra", (2, 3)),
            ):
                if any(kinds):
                    middle = weighted_quantile(ratios(kinds), weights[name], 0.5)
                    for k in terms:
                        coefficients[k] *= middle
            blind = [size_features(row, parts[row["part"]], gaps=False) for row in rows]
            fitted[quantity] = {
                **{
                    term: float(f"{c:.6g}")
                    for term, c in zip(SIZE_TERMS, coefficients, strict=True)
                },
                "range": _range(ratios(tetrahedral), weights["tetrahedra"]),
                "rangeWithoutGaps": _range(ratios(tetrahedral, blind), weights["tetrahedra"]),
                "hexahedraRange": _range(ratios(whole), weights["hexahedra"], SWEPT_RANGE_TAILS)
                if any(whole)
                else [1.0, 1.0],
            }
        elements = [row["elements"] for row in rows]
        model[f"order{order}"] = {
            **fitted,
            "meshes": len(rows),
            "fittedElements": [min(elements), max(elements)],
        }
    finenesses = [str(f) for f in sorted({row["fineness"] for row in sizes["runs"]})]
    listed = (
        ", ".join(finenesses[:-1]) + " and " + finenesses[-1]
        if len(finenesses) > 1
        else finenesses[0]
    )
    outside = sum(part["source"] != "corpus" for part in parts.values())
    return {
        "source": "worker/benchmarks/solver/sizes.json, the committed part corpus"
        + (f" and {outside} parts from outside the project" if outside else "")
        + f" meshed at finenesses {listed}",
        "share": SIZE_RANGE_QUANTILE,
        "zones": SIZE_ZONES,
        "bodyElementLimit": BODY_ELEMENT_LIMIT,
        **model,
    }


def _range(
    ratios: list[float], weights: list[float], tails: tuple[float, float] = SIZE_RANGE_TAILS
) -> list[float]:
    """The two ends ``tails`` of ``ratios`` by their weights, to three digits."""
    return [float(f"{weighted_quantile(ratios, weights, tail):.3g}") for tail in tails]


def table(
    steps: dict,
    current: dict | None,
    sizes: dict | None,
    hexsteps: dict,
    threads: dict | None = None,
    mesh: dict | None = None,
) -> dict:
    """The full estimator.json: the fit, with the version bumped when the fit changed. ``mesh``
    is mesh.json, read from beside this script when not given."""
    fitted = fit(steps, hexsteps, threads)
    if sizes is not None:
        fitted["meshSize"] = fit_mesh_size(sizes)
    fitted["meshJob"] = fit_mesh_job(mesh if mesh is not None else json.loads(MESH.read_text()))
    version = 1
    if current is not None:
        same = all(current.get(key) == value for key, value in fitted.items())
        version = current["version"] if same else current["version"] + 1
    return {
        "version": version,
        "source": "worker/benchmarks/solver/steps.json, hexsteps.json"
        + (f", host/{TIME_BENCHMARK}/threads.json" if time_rows(steps) else "")
        + (", sizes.json" if sizes is not None else "")
        + " and mesh.json"
        + ", fitted by worker/benchmarks/solver/fit.py",
        **fitted,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    steps = json.loads(STEPS.read_text())
    sizes = json.loads(SIZES.read_text())
    hexsteps = json.loads(HEXSTEPS.read_text())
    current = json.loads(ESTIMATOR.read_text()) if ESTIMATOR.exists() else None
    new = table(steps, current, sizes, hexsteps)
    if args.check:
        if new != current:
            message = (
                f"{ESTIMATOR} is not the fit of {STEPS}, {HEXSTEPS}, {SIZES} and {MESH}; "
                "run fit.py."
            )
            print(message, file=sys.stderr)
            return 1
        return 0
    ESTIMATOR.write_text(json.dumps(new, indent=2) + "\n")
    for analysis, models in new["analyses"].items():
        for solver, model in models.items():
            memory = model["peakMemoryBytes"]
            seconds = model.get("jobSeconds") or model["jobSecondsByOrder"]
            print(f"{analysis} {solver}: memory {memory}, time {seconds}")
            if "jobSecondsOneThreadByOrder" in model:
                print(f"  time on one thread: {model['jobSecondsOneThreadByOrder']}")
            if "peakMemoryBytesPerMode" in model:
                print(
                    f"  per mode: memory {model['peakMemoryBytesPerMode']}, "
                    f"time {model['jobSecondsPerMode']}"
                )
            print(f"  most elements in {LIMIT_MEMORY_BYTES / 2**30:g} GiB: {model['maxElements']}")
            print(f"  nodes they stand for: {model['maxNodes']}")
            print(f"  a hexahedral node counts as: {model['hexahedralNodes']}")
    for order in ("order1", "order2"):
        size = new["meshSize"][order]
        print(f"mesh size {order}: elements {size['elements']}, nodes {size['nodes']}")
    job = new["meshJob"]
    print(f"mesh job: memory {job['peakMemoryBytes']}, time {job['jobSeconds']}")
    print(f"  a hexahedron counts as {job['hexahedralElements']} tetrahedra")
    print(f"wrote {ESTIMATOR} (version {new['version']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
