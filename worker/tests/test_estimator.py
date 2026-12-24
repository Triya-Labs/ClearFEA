# SPDX-License-Identifier: AGPL-3.0-or-later
"""The run estimator's coefficients (packages/spec/estimator.json, ADR-049) are the fit of the
job-step benchmark, the fit itself recovers a law it is given, and the estimate is within the
cost margin of every benchmark row (M8.9)."""

import importlib.util
import json
import math
import os
from pathlib import Path

import pytest

from clearfea_worker.prep.meshing import ENGINE_TETS_PER_BODY
from clearfea_worker.spec.estimator_schema import EstimatorTable

BENCHMARKS = Path(__file__).resolve().parents[1] / "benchmarks" / "solver"
ESTIMATOR = Path(__file__).resolve().parents[2] / "packages" / "spec" / "estimator.json"


def load_fit(name: str = "fit"):  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location(name, BENCHMARKS / f"{name}.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_estimator_json_matches_its_schema() -> None:
    EstimatorTable.model_validate_json(ESTIMATOR.read_text())


def test_estimator_json_is_the_fit_of_the_benchmark() -> None:
    fit = load_fit()
    steps = json.loads((BENCHMARKS / "steps.json").read_text())
    sizes = json.loads((BENCHMARKS / "sizes.json").read_text())
    hexsteps = json.loads((BENCHMARKS / "hexsteps.json").read_text())
    current = json.loads(ESTIMATOR.read_text())
    assert fit.table(steps, current, sizes, hexsteps) == current, "run benchmarks/solver/fit.py"


def _face(area: float, *bodies: int, **own: float) -> dict:  # type: ignore[type-arg]
    """A face of the size benchmark's: a flat one with no gap beside it unless ``own`` says."""
    side = 4 * math.sqrt(area)
    flat = {"area": area, "perimeter": side, "radius": None, "bend": None, "gap": None}
    return flat | {"bodies": bodies} | own


def _size_row(order: int, h: float, bodies: list[tuple[float, float, str]], law) -> tuple:  # type: ignore[no-untyped-def,type-arg]
    """A part of ``bodies`` (volume, area, element), each with one flat face of all its area, and
    its mesh, whose counts follow ``law``."""
    name = f"{order}-{h}"
    part = {
        "part": name,
        "source": "corpus",
        "bodies": [
            {"tag": i + 1, "volume": v, "sweep": None} for i, (v, _, _) in enumerate(bodies)
        ],
        "faces": [_face(a, i + 1) for i, (_, a, _) in enumerate(bodies)],
    }
    row = {
        "part": name,
        "order": order,
        "fineness": 5,
        "maxSizeMetres": h,
        "minSizeMetres": h / 20,
        "curvatureAngle": 36.0,
        "growth": 1.5,
        "bodies": [
            {"tag": i + 1, "element": e, "elements": 1, "proximity": None}
            for i, (_, _, e) in enumerate(bodies)
        ],
    }
    features = load_fit().size_features(row, part)
    row["elements"] = law["elements"](features)
    row["nodes"] = law["nodes"](features)
    return part, row


def test_the_mesh_size_fit_recovers_a_law_it_is_given() -> None:
    """Meshes whose elements are 5 V/h^3 + 2 A/h^2 for tetrahedra and 1 V/h^3 for hexahedra, and
    whose nodes are 7 V/h^3 + 3 A/h^2 and 4 V/h^3 + 1 A/h^2, give those coefficients back, a
    range of exactly 1, and the first order no hexahedra (M20.11, ADR-242)."""
    fit = load_fit()
    law = {
        "elements": lambda f: 5 * f[0] + 2 * f[1] + 1 * f[2],
        "nodes": lambda f: 7 * f[0] + 3 * f[1] + 4 * f[2] + 1 * f[3],
    }
    made = []
    for order in (1, 2):
        for k, h in enumerate((0.01, 0.005, 0.02, 0.004, 0.008, 0.012, 0.003, 0.015, 0.006)):
            tet = (1e-3 * (1 + k), 0.06 * (1 + k % 3), "C3D10")
            hexa = (2e-3 * (1 + k % 4), 0.1 / (1 + k), "C3D20")
            bodies = [tet] if order == 1 else [[tet], [hexa], [tet, hexa]][k % 3]
            made.append(_size_row(order, h, bodies, law))
    sizes = {"parts": [part for part, _ in made], "runs": [row for _, row in made]}
    model = fit.fit_mesh_size(sizes)
    for term, value in zip(fit.SIZE_TERMS, (5, 2, 1, 0), strict=True):
        assert model["order2"]["elements"][term] == pytest.approx(value, rel=1e-4)
    for term, value in zip(fit.SIZE_TERMS, (7, 3, 4, 1), strict=True):
        assert model["order2"]["nodes"][term] == pytest.approx(value, rel=1e-4)
    assert model["order1"]["elements"]["hexahedraVolume"] == 0
    for order in ("order1", "order2"):
        for quantity in ("elements", "nodes"):
            for ends in ("range", "hexahedraRange"):
                assert model[order][quantity][ends] == pytest.approx([1, 1], abs=1e-3)


def test_the_size_range_counts_each_source_of_parts_the_same() -> None:
    """Ninety-nine meshes of one source and one of another: the one holds half the weight, so the
    range reaches it, where by meshes alone it would lie past the end (M24.39, ADR-412)."""
    fit = load_fit()
    values = [1.0] * 99 + [3.0]
    weights = fit.source_weights(["corpus"] * 99 + ["nist"])
    assert sum(weights[:99]) == pytest.approx(weights[99]) == pytest.approx(1)
    assert fit.weighted_quantile(values, weights, 0.975) == 3
    assert fit.weighted_quantile(values, [1.0] * 100, 0.975) == 1
    # By equal weights, half way between the middles of two neighbours; the ends past them.
    assert fit.weighted_quantile([4.0, 2.0], [1.0, 1.0], 0.5) == 3
    assert fit.weighted_quantile([4.0, 2.0], [1.0, 1.0], 0.1) == 2


def test_a_bodys_cells_grow_from_a_narrow_gap() -> None:
    """Two faces of 0.01 m^2 beside a 1 mm gap in a body of 1e-3 m^3 whose elements are 10 mm:
    one gap deep at 1 mm, then the size grows by 0.5 per unit of depth. With no rim the volume at
    a size of at most s is 0.02 (0.001 + 2 (s - 0.001)): 20,000 cells beside the gap, 19,800 while
    the size grows (the integral of 0.04 / s^3 from 1 to 10 mm) and 620 at 10 mm."""
    fit = load_fit()
    zones = {"nearGap": 1.0, "rim": 0.0, "curveSlope": 0.25}
    faces = [(0.01, 0.4, 0.001, 0.001)] * 2
    cells = fit.graded_cells(1e-3, faces, 0.01, 1.5, zones)
    assert cells == pytest.approx(20_000 + 19_800 + 620, rel=0.01)
    # A rim adds a zone past the faces' edges, a slower growth a deeper one, and no body holds
    # more than its own volume at the gap's size.
    assert fit.graded_cells(1e-3, faces, 0.01, 1.5, {**zones, "rim": 4.0}) > cells
    assert fit.graded_cells(1e-3, faces, 0.01, 1.2, zones) > cells
    assert fit.graded_cells(1e-5, faces, 0.01, 1.5, zones) == pytest.approx(10_000, rel=1e-6)
    # Nothing smaller than the largest element: the volume over its cube.
    assert fit.graded_cells(1e-3, [(0.01, 0.4, 0.01, None)], 0.01, 1.5, zones) == pytest.approx(
        1000
    )


#: Bodies, faces and settings whose terms packages/spec/src/estimator.ts works out too, from
#: packages/spec/fixtures/mesh-size-terms.json (CLEARFEA_WRITE_FIXTURES=1 writes it again).
SIZE_CASES = [
    {
        "name": "a slotted plate with a hole",
        "bodies": [{"tag": 1, "volume": 6e-5, "area": 0.0156, "swept": False}],
        "faces": [
            _face(4e-4, 1, gap=0.001),
            _face(4e-4, 1, gap=0.001),
            _face(6e-3, 1, gap=0.004),
            _face(6e-3, 1, gap=0.004),
            _face(1.9e-4, 1, radius=0.003),
            _face(2.6e-3, 1),
        ],
        "settings": {"maxSize": 0.0036, "minSize": 0.00018, "curvatureAngle": 36.0},
        "gaps": True,
    },
    {
        "name": "a gap under the minimum size, a fillet finer than its gap, slow growth",
        "bodies": [{"tag": 1, "volume": 1e-3, "area": 0.06, "swept": False}],
        "faces": [
            _face(1e-3, 1, gap=0.0001),
            _face(2e-3, 1, gap=0.002, radius=0.001),
            _face(0.057, 1),
        ],
        "settings": {
            "maxSize": 0.01,
            "minSize": 0.0004,
            "curvatureAngle": 18.0,
            "growthSlope": 0.2,
        },
        "gaps": True,
    },
    {
        "name": "a swept body and a tetrahedral one that share a face",
        "bodies": [
            {"tag": 1, "volume": 1e-3, "area": 0.06, "swept": True},
            {"tag": 2, "volume": 2e-5, "area": 0.022, "swept": False},
        ],
        "faces": [
            _face(0.05, 1),
            _face(0.01, 1, 2, gap=0.002),
            _face(0.01, 2, gap=0.002),
            _face(0.002, 2, radius=0.004),
        ],
        "settings": {"maxSize": 0.006, "minSize": 0.0003, "curvatureAngle": 36.0},
        "gaps": True,
    },
    {
        "name": "a thin tube whose import recorded no gaps",
        "bodies": [{"tag": 1, "volume": 1.6e-5, "area": 0.0161, "swept": False}],
        "faces": [
            _face(7.5e-3, 1, radius=0.02),
            _face(8.3e-3, 1, radius=0.022),
            _face(1.5e-4, 1),
            _face(1.5e-4, 1),
        ],
        "settings": {"maxSize": 0.005, "minSize": 0.00025, "curvatureAngle": 36.0},
        "gaps": False,
    },
]


def test_the_terms_the_browser_works_out_are_the_ones_fitted() -> None:
    fit = load_fit()
    cases = []
    for case in SIZE_CASES:
        settings = {"cellsAcross": 1, "growthSlope": 0.5, **case["settings"]}
        row = {
            "maxSizeMetres": settings["maxSize"],
            "minSizeMetres": settings["minSize"],
            "curvatureAngle": settings["curvatureAngle"],
            "growth": 1 + settings["growthSlope"],
            "bodies": [
                {"tag": b["tag"], "element": "C3D20" if b["swept"] else "C3D10", "proximity": None}
                for b in case["bodies"]
            ],
        }
        features = fit.size_features(row, case, gaps=case["gaps"])
        terms = dict(zip(fit.SIZE_TERMS, features, strict=True))
        cases.append({**case, "settings": settings, "terms": terms})
    fixture = ESTIMATOR.parent / "fixtures" / "mesh-size-terms.json"
    if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
        lines = ",\n  ".join(json.dumps(case) for case in cases)
        fixture.write_text(f'{{\n "cases": [\n  {lines}\n ]\n}}\n')
    written = json.loads(fixture.read_text())["cases"]
    assert [c["name"] for c in written] == [c["name"] for c in cases]
    for was, now in zip(written, cases, strict=True):
        assert was["terms"] == pytest.approx(now["terms"], rel=1e-9), now["name"]


def test_the_mesh_size_terms_leave_out_the_gaps_the_mesh_job_left_out() -> None:
    """A body the mesh job made without its narrow gaps, to stay under the engine's limit of
    elements for one, is fitted without them: all of them, or those under the minimum size."""
    fit = load_fit()
    part = {
        "bodies": [{"tag": 1, "volume": 1e-3, "sweep": None}],
        "faces": [_face(0.01, 1, gap=0.0002), _face(0.01, 1, gap=0.002), _face(0.04, 1)],
    }

    def area(proximity: str | None) -> float:
        body = {"tag": 1, "element": "C3D10", "elements": 1, "proximity": proximity}
        sizes = {"maxSizeMetres": 0.01, "minSizeMetres": 0.0005, "curvatureAngle": 36.0}
        return fit.size_features({**sizes, "growth": 1.5, "bodies": [body]}, part)[1]

    assert area(None) == pytest.approx(0.01 / 0.0005**2 + 0.01 / 0.002**2 + 0.04 / 0.01**2)
    assert area("narrow_gaps_left_out") == pytest.approx(0.01 / 0.002**2 + 0.05 / 0.01**2)
    assert area("proximity_off") == pytest.approx(0.06 / 0.01**2)


def test_the_mesh_size_range_holds_the_share_of_the_measured_meshes() -> None:
    """Of the meshes of tetrahedra, each source of parts counting the same as the fit counts them
    (``source_weights``) but for the weight of one mesh at each end, and 80 in 100 of each source's
    alone. Of the machined parts' 22 meshes at order 2, 18 are inside: NIST's ftc_06 comes out 2.2
    times larger than the middle and its ftc_08 at 0.6 of it, for reasons not known (ADR-412)."""
    fit = load_fit()
    estimator = json.loads(ESTIMATOR.read_text())
    sizes = json.loads((BENCHMARKS / "sizes.json").read_text())
    parts = {part["part"]: part for part in sizes["parts"]}
    model = estimator["meshSize"]
    assert model["bodyElementLimit"] == ENGINE_TETS_PER_BODY
    assert {part["source"] for part in parts.values()} == {"corpus", "nist", "mfcad"}
    for order in (1, 2):
        rows = [row for row in sizes["runs"] if row["order"] == order]
        law = model[f"order{order}"]
        for quantity in ("elements", "nodes"):
            for ends, gaps in (("range", True), ("rangeWithoutGaps", False)):
                low, high = law[quantity][ends]
                inside: dict[str, list[bool]] = {}
                for row in rows:
                    part = parts[row["part"]]
                    terms = fit.size_features(row, part, gaps)
                    if terms[2] > 0:
                        continue
                    fitted = sum(
                        law[quantity][term] * x
                        for term, x in zip(fit.SIZE_TERMS, terms, strict=True)
                    )
                    holds = low * fitted * 0.999 <= row[quantity] <= high * fitted * 1.001
                    inside.setdefault(part["source"], []).append(holds)
                of_source = {source: sum(held) / len(held) for source, held in inside.items()}
                one_mesh = max(1 / len(held) for held in inside.values()) / len(inside)
                held_share = sum(of_source.values()) / len(of_source)
                assert held_share >= model["share"] - 2 * one_mesh, (order, quantity, ends)
                for source, held in inside.items():
                    assert sum(held) >= 0.8 * len(held), (order, quantity, ends, source)


def test_fit_recovers_a_power_law_with_a_constant() -> None:
    fit = load_fit()
    points = [(n, 2.0 + 3e-6 * n**1.5) for n in (1_000, 5_000, 20_000, 80_000, 300_000)]
    law = fit.fit_power_law(points)
    assert law["exponent"] == pytest.approx(1.5, rel=1e-3)
    # The constant is searched on a grid, so the other two land close to, not on, the law.
    assert law["coefficient"] == pytest.approx(3e-6, rel=2e-2)
    assert law["constant"] == pytest.approx(2.0, rel=1e-2)
    assert law["largestRatio"] == pytest.approx(1.0, abs=2e-3)


@pytest.mark.parametrize("solver", ["pastix", "spooles", "iterative_cholesky", "iterative_scaling"])
def test_every_measured_mesh_under_a_limit_fits_the_lane_with_the_margin(solver: str) -> None:
    """The element limits keep every benchmarked mesh within the rule they are made from: its
    measured peak memory, times the margin, fits in the usable share of the limit memory, the
    17 GiB solve lane (ADR-063, ADR-132). This replaces M2.11's cross-check against the
    packaged ccx, which no longer solves runs."""
    table = EstimatorTable.model_validate_json(ESTIMATOR.read_text())
    model = getattr(table.analyses.linear_static, solver)
    usable = table.limit_memory_bytes * table.usable_memory_fraction
    rows = json.loads((BENCHMARKS / "steps.json").read_text())["runs"]
    checked = 0
    for row in rows:
        # Modal rows have limits of their own (the next test).
        if row["solver"] != solver or row.get("analysis", "linear_static") != "linear_static":
            continue
        limit = model.max_elements.order1 if row["order"] == 1 else model.max_elements.order2
        if row["elements"] <= limit:
            assert row["peakMemoryBytes"] * table.memory_margin <= usable, row["elements"]
            checked += 1
    assert checked >= 5


def test_every_measured_modal_mesh_under_a_limit_fits_16_gib_with_the_margin() -> None:
    """The same rule for the modal limits (M6.3), which are for the most modes: every modal
    mesh measured under a limit, with any number of modes, fits."""
    table = EstimatorTable.model_validate_json(ESTIMATOR.read_text())
    usable = table.limit_memory_bytes * table.usable_memory_fraction
    rows = json.loads((BENCHMARKS / "steps.json").read_text())["runs"]
    checked = 0
    for solver in ("pastix", "spooles"):
        model = getattr(table.analyses.modal, solver)
        if model is None:
            continue
        for row in rows:
            if row.get("analysis") != "modal" or row["solver"] != solver:
                continue
            limit = model.max_elements.order1 if row["order"] == 1 else model.max_elements.order2
            if row["elements"] <= limit:
                assert row["peakMemoryBytes"] * table.memory_margin <= usable, row["elements"]
                checked += 1
    assert checked >= 5


def test_the_modal_fit_splits_a_part_per_mode() -> None:
    """Given rows that follow memory = 1e8 + 1e3 n and 1e2 n per mode, at 1 and 100 modes,
    the modal fit recovers both parts."""
    fit = load_fit()
    rows = []
    for order, target, nodes in (
        (2, 3000, 5_000),
        (2, 25000, 40_000),
        (1, 100000, 20_000),
        (1, 400000, 70_000),
    ):
        for modes in (1, 100):
            rows.append(
                {
                    "analysis": "modal",
                    "solver": "spooles",
                    "order": order,
                    "targetElements": target,
                    "elements": target,
                    "nodes": nodes,
                    "modes": modes,
                    "peakMemoryBytes": 1e8 + 1e3 * nodes + modes * 1e2 * nodes,
                    "jobSeconds": 1.0 + 1e-3 * nodes + modes * 1e-4 * nodes,
                    "ccxVersion": "2.21",
                }
            )
    model = fit.fit_modal({"runs": rows}, _hexsteps("spooles", "modal", 1.5, 1.25))["spooles"]
    for nodes in (5_000, 70_000):
        assert fit.law(model["peakMemoryBytesPerMode"], nodes) == pytest.approx(
            1e2 * nodes, rel=1e-2
        )
        assert fit.law(model["peakMemoryBytes"], nodes) == pytest.approx(
            1e8 + 1e3 * nodes, rel=1e-2
        )
        assert fit.law(model["jobSecondsPerMode"], nodes) == pytest.approx(1e-4 * nodes, rel=1e-2)
    assert model["fittedModes"] == [1, 100]


def _hexsteps(solver: str, analysis: str, memory: float, time: float) -> dict:
    """Rows of hexsteps.json whose solves follow memory = 1e8 + 1e3 n and time 1 + 1e-3 n (plus
    1e2 n and 1e-4 n per mode for a modal one), n being the tetrahedral nodes plus the hexahedral
    ones times ``memory`` or ``time`` (M20.50)."""
    runs = []
    modes = 1 if analysis == "modal" else 0

    def row(case: str, model: str, method: str, tetrahedral: int, hexahedral: int) -> dict:
        def at(weight: float, constant: float, per_node: float, per_mode: float) -> float:
            n = tetrahedral + weight * hexahedral
            return constant + per_node * n + modes * per_mode * n

        return {
            "case": case,
            "model": model,
            "method": method,
            "solver": solver,
            "status": "ok",
            "nodes": tetrahedral + hexahedral,
            "tetrahedralNodes": tetrahedral,
            "hexahedralNodes": hexahedral,
            "peakMemoryBytes": at(memory, 1e8, 1e3, 1e2),
            "jobSeconds": at(time, 1.0, 1e-3, 1e-4),
            **({"analysis": "modal", "modes": modes} if modes else {}),
        }

    for nodes in (20_000, 60_000, 150_000, 400_000, 900_000, 3_000_000):
        runs.append(row(f"block-tet:{nodes}", "block", "tet", nodes, 0))
        runs.append(row(f"block-hex:{nodes}", "block", "hex", 0, nodes))
        runs.append(row(f"split:{nodes}", "split", "mixed", nodes // 2, nodes // 2))
    return {"runs": runs}


def test_the_hexahedral_weights_are_found_from_rows_that_follow_them() -> None:
    """Hexahedral and mixed rows whose memory and time follow the tetrahedral laws at their
    tetrahedral nodes plus 1.5 and 1.25 times their hexahedral nodes give 1.5 and 1.25 back; a
    row too small to weigh is left out, and memory is read on each family's largest mesh, time on
    every row (M20.50, ADR-292)."""
    fit = load_fit()
    hexsteps = _hexsteps("pastix", "linear_static", 1.5, 1.25)
    hexahedral, tetrahedra = fit.hexsteps_rows(hexsteps, "pastix", "linear_static")
    assert len(tetrahedra) == 6 and len(hexahedral) == 12

    def memory(n: float, _modes: int) -> float:
        return 1e8 + 1e3 * n

    assert fit.node_weights(hexahedral, tetrahedra, memory, 0.0) == {
        "memory": pytest.approx(1.5, abs=0.011),
        "time": pytest.approx(1.25, abs=0.011),
    }
    # A small mesh that weighs a node far more is below the floor, and changes nothing.
    small = {**hexahedral[0], "nodes": 1000, "hexahedralNodes": 1000, "peakMemoryBytes": 1e8 + 9e6}
    weights = fit.node_weights([*hexahedral, small], tetrahedra, memory, 1e8 + 1e7)
    assert weights["memory"] == pytest.approx(1.5, abs=0.011)
    with pytest.raises(SystemExit, match="needs a hexahedral or mixed mesh"):
        fit.node_weights([small], tetrahedra, memory, 1e8 + 1e7)
    # A mid-sized mesh of a family that weighs a node more in memory than the family's largest
    # does not set the memory weight, which the limits are decided by; its time still counts.
    heavy = {**hexahedral[2], "peakMemoryBytes": memory(1.8 * hexahedral[2]["hexahedralNodes"], 0)}
    heavy["jobSeconds"] = 1.0 + 1e-3 * 2.0 * heavy["hexahedralNodes"]
    rows = [heavy if row is hexahedral[2] else row for row in hexahedral]
    weights = fit.node_weights(rows, tetrahedra, memory, 0.0)
    assert weights["memory"] == pytest.approx(1.5, abs=0.011)
    assert weights["time"] == pytest.approx(2.0, abs=0.02)


def test_each_element_limit_stands_for_the_nodes_of_the_mesh_it_was_worked_out_from() -> None:
    fit = load_fit()
    rows = [{"elements": 100_000, "nodes": 140_000}, {"elements": 200_000, "nodes": 290_000}]
    assert fit.element_limit(150_000, rows) == (107_000, 149_800)


@pytest.mark.parametrize("solver", ["pastix", "spooles", "iterative_cholesky", "iterative_scaling"])
def test_every_hexahedral_mesh_measured_is_held_by_what_it_counts_as(solver: str) -> None:
    """Every hexahedral and mixed mesh of hexsteps.json is judged as a run is (`solverLimitProblem`
    in packages/spec/src/estimator.ts): by the memory of its other nodes plus its hexahedral nodes
    times their weight, within the lane with the margin and never past the largest model the
    solver's estimate was measured on (M20.50, ADR-292; M24.34, ADR-398). One within both solved
    and fits the lane with the margin; one that ran out of the session's memory or crashed the
    solver is over them."""
    table = EstimatorTable.model_validate_json(ESTIMATOR.read_text())
    model = getattr(table.analyses.linear_static, solver)
    usable = table.limit_memory_bytes * table.usable_memory_fraction
    law = model.peak_memory_bytes
    rows = json.loads((BENCHMARKS / "hexsteps.json").read_text())["runs"]
    checked = 0
    for row in rows:
        if row["solver"] != solver or row.get("analysis", "linear_static") != "linear_static":
            continue
        if row["hexahedra"] == 0:
            continue
        counted = (
            row["nodes"]
            - row["hexahedralNodes"]
            + model.hexahedral_nodes.memory * row["hexahedralNodes"]
        )
        memory = law.constant + law.coefficient * counted**law.exponent
        within = counted <= model.fitted_nodes[1] and memory * table.memory_margin <= usable
        if row["status"] == "ok":
            if within:
                assert row["peakMemoryBytes"] * table.memory_margin <= usable, row["case"]
        else:
            assert row["status"] in ("out_of_memory", "crashed"), row["case"]
            # By the solver's own largest too, on a machine of any memory.
            assert counted > model.fitted_nodes[1], row["case"]
        checked += 1
    assert checked >= 3


def test_the_mesher_limit_in_the_fit_is_the_mesher_s() -> None:
    from clearfea_worker.meshing.mesher import MAX_ELEMENTS

    assert load_fit().MESHER_LIMIT == MAX_ELEMENTS


def test_every_benchmark_row_is_estimated_within_the_cost_margin() -> None:
    """Gate condition 3 (docs/DECISIONS.md): the cost the estimate predicts is within 30 percent
    of the measured cost, or one billed second, on the benchmark set (benchmarks/solver/check.py,
    ADR-081): since M23.3a (ADR-379) the host benchmark's rows the laws are fitted on, one thread
    and a Standard slot's threads."""
    check = load_fit("check")
    estimator = json.loads(ESTIMATOR.read_text())
    threads = json.loads((check.HOST / "threads.json").read_text())
    rows = check.rows(json.loads((BENCHMARKS / "steps.json").read_text()), estimator, threads)
    assert len(rows) >= 11
    assert {row.threads for row in rows} == {1, 2}
    outside = [row for row in rows if not row.within]
    assert not outside, check.report(outside, estimator["version"])


def test_the_check_bills_and_estimates_whole_seconds() -> None:
    check = load_fit("check")
    row = check.Row("linear_static", "pastix", 2, 1, 1, None, 9.001, 6.2)
    assert (row.billed, row.estimated) == (10, 7)
    assert row.error == pytest.approx(-0.3)
    assert row.within
    assert not check.Row("linear_static", "pastix", 2, 1, 1, None, 9.0, 5.9).within
    # One second off is within the margin, however short the job (ADR-081).
    assert check.Row("modal", "spooles", 2, 1, 1, 1, 2.0, 2.1).within


def test_every_mesh_job_row_is_estimated_within_the_margin() -> None:
    """M23.3b (ADR-381): the mesh job's laws hold every block mesh the host timed in its Light
    slot, and every mesh job measured in a container by its peak memory, within check.py's margin
    (30 percent, or one second of time)."""
    check = load_fit("check")
    estimator = json.loads(ESTIMATOR.read_text())
    rows = check.mesh_rows(json.loads((BENCHMARKS / "mesh.json").read_text()), estimator)
    held = [row for row in rows if row.held]
    assert {(row.quantity, row.order) for row in held} == {
        ("seconds", 1),
        ("seconds", 2),
        ("memory", 1),
        ("memory", 2),
    }
    assert any(row.method == "hexahedra" for row in held)
    outside = [row for row in held if not row.within]
    assert not outside, check.mesh_report(outside, estimator["version"])


def test_the_mesh_job_fit_weighs_a_hexahedron_by_its_largest_ratio() -> None:
    """A swept block's hexahedra count as the tetrahedra the order-2 laws give at their measure,
    the largest ratio among memory and time, and never less than one (M23.3b)."""
    fit = load_fit()

    def row(elements: int, memory: float, seconds: float, method: str = "tetrahedra") -> list[dict]:
        common = {
            "model": "block",
            "method": method,
            "order": 2,
            "elements": elements,
            "status": "ok",
        }
        return [
            {**common, "key": "engine", "peakMemoryBytes": memory},
            {**common, "key": "x", "benchmark": fit.TIME_BENCHMARK, "meshSeconds": seconds},
        ]

    runs: list[dict] = []
    for order in (1, 2):
        for n in (10_000, 100_000, 1_000_000):
            for r in row(n, 4e8 + 2000 * n, 8 + 4e-5 * n):
                runs.append({**r, "order": order})
    # A hexahedral block of 50,000 elements that needs the memory of 150,000 tetrahedra.
    runs += row(50_000, 4e8 + 2000 * 150_000, 8 + 4e-5 * 50_000, "hexahedra")
    found = fit.fit_mesh_job({"runs": runs})
    assert found["hexahedralElements"] == pytest.approx(3.0, rel=0.02)
    assert found["fittedElements"] == {"order1": [10_000, 1_000_000], "order2": [10_000, 1_000_000]}
