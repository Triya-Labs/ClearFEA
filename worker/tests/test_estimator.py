# SPDX-License-Identifier: AGPL-3.0-or-later
"""The run estimator's coefficients (packages/spec/estimator.json, ADR-049) are the fit of the
job-step benchmark, the fit itself recovers a law it is given, and the estimate is within the
cost margin of every benchmark row (M8.9)."""

import importlib.util
import json
import math
from pathlib import Path

import pytest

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


def _size_row(order: int, h: float, bodies: list[tuple[float, float, str]], law) -> dict:  # type: ignore[no-untyped-def]
    """A mesh of ``bodies`` (volume, area, element), each with one flat face of all its area,
    whose counts follow ``law``."""
    rows = [
        {"volume": v, "area": a, "element": e, "elements": 1, "sweep": None, "tag": i + 1}
        for i, (v, a, e) in enumerate(bodies)
    ]
    faces = [{"area": a, "radius": None, "bodies": [i + 1]} for i, (_, a, _) in enumerate(bodies)]
    row = {
        "order": order,
        "fineness": 5,
        "maxSizeMetres": h,
        "curvatureAngle": 36.0,
        "bodies": rows,
        "faces": faces,
    }
    features = load_fit().size_features(row)
    row["elements"] = law["elements"](features)
    row["nodes"] = law["nodes"](features)
    return row


def test_the_mesh_size_fit_recovers_a_law_it_is_given() -> None:
    """Meshes whose elements are 5 V/h^3 + 2 A/h^2 for tetrahedra and 1 V/h^3 for hexahedra, and
    whose nodes are 7 V/h^3 + 3 A/h^2 and 4 V/h^3 + 1 A/h^2, give those coefficients back, a
    range of exactly 1, and the first order no hexahedra (M20.11, ADR-242)."""
    fit = load_fit()
    law = {
        "elements": lambda f: 5 * f[0] + 2 * f[1] + 1 * f[2],
        "nodes": lambda f: 7 * f[0] + 3 * f[1] + 4 * f[2] + 1 * f[3],
    }
    runs = []
    for order in (1, 2):
        for k, h in enumerate((0.01, 0.005, 0.02, 0.004, 0.008, 0.012, 0.003, 0.015, 0.006)):
            tet = (1e-3 * (1 + k), 0.06 * (1 + k % 3), "C3D10")
            hexa = (2e-3 * (1 + k % 4), 0.1 / (1 + k), "C3D20")
            runs.append(_size_row(order, h, [tet, hexa] if order == 2 and k % 2 else [tet], law))
    model = fit.fit_mesh_size({"runs": runs})
    for term, value in zip(fit.SIZE_TERMS, (5, 2, 1, 0), strict=True):
        assert model["order2"]["elements"][term] == pytest.approx(value, rel=1e-4)
    for term, value in zip(fit.SIZE_TERMS, (7, 3, 4, 1), strict=True):
        assert model["order2"]["nodes"][term] == pytest.approx(value, rel=1e-4)
    assert model["order1"]["elements"]["hexahedraVolume"] == 0
    for order in ("order1", "order2"):
        for quantity in ("elements", "nodes"):
            assert model[order][quantity]["range"] == pytest.approx([1, 1], abs=1e-3)


def test_the_mesh_size_terms_see_a_thin_wall_and_a_curved_face() -> None:
    """A body's size is the largest element, or its thickness 2 V / A where that is smaller and
    the body is not swept; a curved face's is its radius times the curvature angle where that is
    smaller still."""
    fit = load_fit()
    # A 100 x 100 x 1 mm plate (V 1e-5, A 0.0204): thickness 0.98 mm, below the 5 mm element.
    plate = {"tag": 1, "volume": 1e-5, "area": 0.0204, "element": "C3D10"}
    hole = {"area": 0.0004, "radius": 0.002, "bodies": [1]}
    flat = {"area": 0.02, "radius": None, "bodies": [1]}
    row = {
        "maxSizeMetres": 0.005,
        "curvatureAngle": 36.0,
        "bodies": [plate],
        "faces": [flat, hole],
    }
    t = 2 * 1e-5 / 0.0204
    curved = min(t, 0.002 * math.radians(36.0))
    assert fit.size_features(row) == pytest.approx(
        [1e-5 / t**3, 0.02 / t**2 + 0.0004 / curved**2, 0, 0]
    )
    # A thick block keeps the largest element: 100 mm cube, element 5 mm.
    cube = {"tag": 1, "volume": 1e-3, "area": 0.06, "element": "C3D20"}
    row = {
        "maxSizeMetres": 0.005,
        "curvatureAngle": 36.0,
        "bodies": [cube],
        "faces": [{"area": 0.06, "radius": None, "bodies": [1]}],
    }
    assert fit.size_features(row) == pytest.approx([0, 0, 1e-3 / 0.005**3, 0.06 / 0.005**2])
    # A swept plate keeps the largest element: proximity capture does not reach a sweep.
    row = {
        "maxSizeMetres": 0.005,
        "curvatureAngle": 36.0,
        "bodies": [{**plate, "element": "C3D20"}],
        "faces": [flat],
    }
    assert fit.size_features(row) == pytest.approx([0, 0, 1e-5 / 0.005**3, 0.02 / 0.005**2])


def test_the_mesh_size_range_holds_the_share_of_the_measured_meshes() -> None:
    fit = load_fit()
    estimator = json.loads(ESTIMATOR.read_text())
    sizes = json.loads((BENCHMARKS / "sizes.json").read_text())
    model = estimator["meshSize"]
    for order in (1, 2):
        rows = [row for row in sizes["runs"] if row["order"] == order]
        law = model[f"order{order}"]
        for quantity in ("elements", "nodes"):
            low, high = law[quantity]["range"]
            inside = 0
            for row in rows:
                fitted = sum(
                    law[quantity][term] * x
                    for term, x in zip(fit.SIZE_TERMS, fit.size_features(row), strict=True)
                )
                inside += low * fitted * 0.999 <= row[quantity] <= high * fitted * 1.001
            assert inside >= model["share"] * len(rows) - 1, (order, quantity, inside, len(rows))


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
    """Every hexahedral and mixed mesh of hexsteps.json is judged as a run is
    (`solverLimitProblem` in packages/spec/src/estimator.ts): by the memory of its other nodes plus
    its hexahedral nodes times their weight, within the lane with the margin and never past the
    largest model the solver's estimate was measured on (M20.50, ADR-292; M24.34, ADR-398). One within
    both solved and fits the lane with the margin; one that ran out of the session's memory or
    crashed the solver is over them."""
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
