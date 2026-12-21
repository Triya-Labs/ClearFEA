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
naming the benchmark that measured it (``benchmark``). The fit leaves them out
(``container_rows``) until M23.3a refits the laws on them: they are timed on another machine
than the container rows they sit beside, and M23.3a decides how the two are read together.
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
ESTIMATOR = HERE.parents[2] / "packages" / "spec" / "estimator.json"

#: The key a row of the host benchmark carries (its benchmark's id, M23.4a); rows without it were
#: measured in a container, one job at a time.
HOST_BENCHMARK = "benchmark"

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


def hexsteps_rows(hexsteps: dict, solver: str, analysis: str) -> tuple[list[dict], list[dict]]:
    """A solver's solved rows of hexsteps.json for one analysis: the meshes with hexahedra, and
    the block's tetrahedral meshes timed beside them."""
    rows = [
        row
        for row in container_rows(hexsteps)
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


def fit_modal(steps: dict, hexsteps: dict) -> dict:
    """The modal models, per solver measured: the part per mesh and the part per mode of the
    peak memory and the job time, each a power law in the node count, the element limits
    for MAX_MODES modes, and what a hexahedral node counts as (M20.50)."""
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


def fit(steps: dict, hexsteps: dict) -> dict:
    """The estimator table's per-solver models, element limits and margins from the job-step
    rows. Memory is fitted for both element orders together: per node they need about the same.
    Time is fitted per order: per node a ten-node mesh takes longer, most of all with the
    iterative solvers, and one law for both missed the 30 percent margin (M8.9)."""
    models = {}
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
        hexahedral, tetrahedra = hexsteps_rows(hexsteps, solver, "linear_static")
        models[solver] = {
            "solver": label
            + ", CalculiX "
            + ", ".join(sorted({row["ccxVersion"] for row in rows})),
            "peakMemoryBytes": memory,
            "jobSecondsByOrder": {
                f"order{order}": fit_power_law(
                    [(row["nodes"], row["jobSeconds"]) for row in rows if row["order"] == order]
                )
                for order in (1, 2)
            },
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
    return {
        "analyses": {"linear_static": models, "modal": fit_modal(steps, hexsteps)},
        "memoryMargin": MEMORY_MARGIN,
        "usableMemoryFraction": USABLE_MEMORY_FRACTION,
        "limitMemoryBytes": LIMIT_MEMORY_BYTES,
    }


#: The terms of the mesh-size model (M20.11, ADR-242), in the order the coefficients are fitted:
#: per body, its volume over its element size cubed and its faces' areas over theirs squared, for
#: tetrahedra and, by second-order meshes only, for 20-node hexahedra (``size_features``).
SIZE_TERMS = ("tetrahedraVolume", "tetrahedraArea", "hexahedraVolume", "hexahedraArea")
#: The quantiles of measured over fitted at the two ends of the mesh-size model's range. The low
#: tail is narrow: the terms over-count thin and slender bodies, and a mesh below the range reads as
#: a surprise the card did not warn of; the high tail is wider, since parts with small features the
#: terms do not see mesh much finer. The range holds the share between them.
SIZE_RANGE_TAILS = (0.025, 0.9)
SIZE_RANGE_QUANTILE = SIZE_RANGE_TAILS[1] - SIZE_RANGE_TAILS[0]


def size_features(row: dict) -> list[float]:
    """A mesh's four terms. A body's element size is the largest element, or its thickness (twice
    its volume over its area) where that is smaller, as proximity capture puts one element across
    a thin wall; a curved face's is its radius times the curvature angle where that is smaller
    still, as curvature capture refines it. The terms are each body's volume over its size cubed
    and each of its faces' areas over the face's size squared, summed by the element the body was
    meshed with. packages/spec/src/estimator.ts works out the same terms from the mesh settings."""
    h = row["maxSizeMetres"]
    angle = math.radians(row["curvatureAngle"])
    features = [0.0, 0.0, 0.0, 0.0]
    sizes: dict[int, float] = {}
    hexahedra: dict[int, bool] = {}
    for body in row["bodies"]:
        tag = body["tag"]
        hexahedra[tag] = body["element"] == "C3D20"
        thickness = 2 * body["volume"] / body["area"] if body["area"] > 0 else h
        # A swept body's cross-section is meshed at the largest element and its length divided
        # by it too: proximity capture does not reach it (elements through the thickness do).
        sizes[tag] = h if hexahedra[tag] else min(h, thickness)
        features[2 if hexahedra[tag] else 0] += body["volume"] / sizes[tag] ** 3
    for face in row["faces"]:
        for tag in face["bodies"]:
            if tag not in sizes:
                continue
            size = sizes[tag]
            if face["radius"] is not None:
                size = min(size, face["radius"] * angle)
            features[3 if hexahedra[tag] else 1] += face["area"] / size**2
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


def quantile(values: list[float], share: float) -> float:
    """The value below which ``share`` of ``values`` lie, by linear interpolation."""
    ordered = sorted(values)
    at = share * (len(ordered) - 1)
    low = math.floor(at)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (at - low)


def fit_mesh_size(sizes: dict) -> dict:
    """The mesh-size model (M20.11, ADR-242): per element order, elements and nodes as a sum of
    the four terms of ``size_features`` with fitted coefficients, and the range of measured over
    fitted between the quantiles SIZE_RANGE_TAILS of the corpus's meshes."""
    model: dict[str, dict] = {}
    for order in (1, 2):
        rows = [row for row in sizes["runs"] if row["order"] == order]
        if len(rows) < 8:
            raise SystemExit(f"sizes.json needs at least eight meshes of order {order}.")
        features = [size_features(row) for row in rows]
        fitted: dict[str, dict] = {}
        for quantity in ("elements", "nodes"):
            measured = [float(row[quantity]) for row in rows]
            coefficients = least_squares(features, measured)
            ratios = [
                y / sum(c * x for c, x in zip(coefficients, f, strict=True))
                for f, y in zip(features, measured, strict=True)
            ]
            fitted[quantity] = {
                **{
                    term: float(f"{c:.6g}")
                    for term, c in zip(SIZE_TERMS, coefficients, strict=True)
                },
                "range": [
                    float(f"{quantile(ratios, SIZE_RANGE_TAILS[0]):.3g}"),
                    float(f"{quantile(ratios, SIZE_RANGE_TAILS[1]):.3g}"),
                ],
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
    return {
        "source": "worker/benchmarks/solver/sizes.json, the committed part corpus meshed at "
        + f"finenesses {listed}",
        "share": SIZE_RANGE_QUANTILE,
        **model,
    }


def table(steps: dict, current: dict | None, sizes: dict | None, hexsteps: dict) -> dict:
    """The full estimator.json: the fit, with the version bumped when the fit changed."""
    fitted = fit(steps, hexsteps)
    if sizes is not None:
        fitted["meshSize"] = fit_mesh_size(sizes)
    version = 1
    if current is not None:
        same = all(current.get(key) == value for key, value in fitted.items())
        version = current["version"] if same else current["version"] + 1
    return {
        "version": version,
        "source": "worker/benchmarks/solver/steps.json, hexsteps.json"
        + (" and sizes.json" if sizes is not None else "")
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
            message = f"{ESTIMATOR} is not the fit of {STEPS}, {HEXSTEPS} and {SIZES}; run fit.py."
            print(message, file=sys.stderr)
            return 1
        return 0
    ESTIMATOR.write_text(json.dumps(new, indent=2) + "\n")
    for analysis, models in new["analyses"].items():
        for solver, model in models.items():
            memory = model["peakMemoryBytes"]
            seconds = model.get("jobSeconds") or model["jobSecondsByOrder"]
            print(f"{analysis} {solver}: memory {memory}, time {seconds}")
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
    print(f"wrote {ESTIMATOR} (version {new['version']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
