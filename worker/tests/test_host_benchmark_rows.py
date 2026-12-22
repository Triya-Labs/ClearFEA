# SPDX-License-Identifier: AGPL-3.0-or-later
"""The host benchmark's rows (M23.4b, ADR-377): every row of benchmarks/solver's steps.json,
hexsteps.json and mesh.json that a host benchmark measured names that benchmark, is the row the
run wrote, word for word, in the run's own folder beside the host it ran on, and carries its
slot class and date. Since M23.3a (ADR-379) the estimator's time laws are fitted on one of them
(the fit's TIME_BENCHMARK) and its cost check holds them; memory laws and limits stay the
container rows'."""

import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

from clearfea_worker.manager.config import STANDARD_THREADS

BENCHMARKS = Path(__file__).resolve().parents[1] / "benchmarks" / "solver"
HOST = BENCHMARKS / "host"
ESTIMATOR = Path(__file__).resolve().parents[2] / "packages" / "spec" / "estimator.json"

#: Every file a host benchmark writes (M23.4a), kept in its folder as written.
RUN_FILES = (
    "steps.json",
    "hexsteps.json",
    "mesh.json",
    "threads.json",
    "parts.json",
    "benchmark.json",
    "results.md",
)

#: The runs committed, with each file's SHA-256 as the run printed it.
COMMITTED = {
    "bench-20261221T0703Z-4354": {
        "steps.json": "916848c405542a3a84f8dec5e85357e079b669efde0fe7973ea63bfe7c485aae",
        "threads.json": "87b1a977c10b7a87ac8abc7d64885add6883ca8c0e7557bb0529f110e3ccb3b9",
        "hexsteps.json": "73aaef8a959093064b6dce835dc3c2e8057ed5b4b8d5bb974ef2086f26e2320d",
        "mesh.json": "628ded5cf37b75f6f5ee2d0f8313d4794deeee6b2ab115a5b8296db0818840c9",
        "parts.json": "934660bfa5086389260c8e1e169a2afff48cf0edfee9d709db0c652c569a6bc7",
        "benchmark.json": "be3e7e90c91466357de72c8ce41a19a49e933033ab64a97931a9dbddd15e1386",
        "results.md": "70ac6c40a9ea85c9aa8ef589eaa71d8913311cc077b9f56784c0af23ac745c32",
    },
}

#: The files of this folder that hold host rows beside the container's.
JOINED = ("steps.json", "hexsteps.json", "mesh.json")


def load(name: str):  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location(name, BENCHMARKS / f"{name}.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read(path: Path) -> dict:
    return json.loads(path.read_text())


def test_each_run_s_folder_holds_its_files_as_written_and_its_host() -> None:
    folders = sorted(path.name for path in HOST.iterdir() if path.is_dir())
    assert folders == sorted(COMMITTED)
    for benchmark, hashes in COMMITTED.items():
        folder = HOST / benchmark
        for name in RUN_FILES:
            digest = hashlib.sha256((folder / name).read_bytes()).hexdigest()
            assert digest == hashes[name], f"{benchmark}/{name} is not the file the run wrote"
        host = (folder / "host.md").read_text()
        assert benchmark in host and "Slot table" in host


@pytest.mark.parametrize("name", JOINED)
def test_the_host_rows_of_a_file_are_the_run_s_rows_in_its_order(name: str) -> None:
    joined = read(BENCHMARKS / name)
    fit = load("fit")
    host = fit.host_rows(joined)
    assert host, f"{name} holds no host row"
    expected = []
    for benchmark in sorted({row["benchmark"] for row in host}):
        expected += read(HOST / benchmark / name)["runs"]
    assert host == expected
    # The container's rows come first and are untouched by the host's.
    runs = joined["runs"]
    assert runs[: len(runs) - len(host)] == fit.container_rows(joined)


@pytest.mark.parametrize("name", JOINED)
def test_every_host_row_names_its_run_its_slot_class_and_its_date(name: str) -> None:
    for row in load("fit").host_rows(read(BENCHMARKS / name)):
        assert row["benchmark"] in COMMITTED
        assert row["slotClass"] in ("solve", "light", "standard", "quick")
        assert (
            row["date"]
            == row["benchmark"][6:10]
            + "-"
            + row["benchmark"][10:12]
            + "-"
            + (row["benchmark"][12:14])
        )
        if name != "mesh.json":
            # A solve row names the threads it ran on; a mesh job has no thread count.
            assert row["threads"] >= 1


def test_the_time_laws_are_the_host_s_and_memory_and_limits_the_container_s() -> None:
    fit = load("fit")
    check = load("check")
    steps = read(BENCHMARKS / "steps.json")
    hexsteps = read(BENCHMARKS / "hexsteps.json")
    sizes = read(BENCHMARKS / "sizes.json")
    current = read(ESTIMATOR)
    containers = fit.table(
        {"runs": fit.container_rows(steps)},
        current,
        sizes,
        {"runs": fit.container_rows(hexsteps)},
    )
    joined = fit.table(steps, current, sizes, hexsteps)
    for analysis, models in joined["analyses"].items():
        for solver, model in models.items():
            alone = containers["analyses"][analysis][solver]
            for key in ("peakMemoryBytes", "fittedNodes", "maxElements", "maxNodes"):
                assert model[key] == alone[key], (analysis, solver, key)
            seconds = model.get("jobSeconds") or model["jobSecondsByOrder"]["order2"]
            # Every time law starts at the slot's floor: what a job of almost no nodes holds its
            # slot for on the host, which the container rows did not measure.
            assert (
                seconds["constant"]
                == joined["analyses"]["linear_static"]["pastix"]["jobSecondsOneThreadByOrder"][
                    "order2"
                ]["constant"]
            )
            assert seconds["constant"] > 5
    for key in ("memoryMargin", "usableMemoryFraction", "limitMemoryBytes"):
        assert joined[key] == containers[key]
    assert check.HOST_BENCHMARK == fit.HOST_BENCHMARK
    assert check.TIME_BENCHMARK == fit.TIME_BENCHMARK
    assert fit.TIME_BENCHMARK in COMMITTED
    threads = read(HOST / fit.TIME_BENCHMARK / "threads.json")
    pairs = [row for row in threads["runs"] if row["threads"] > 1]
    assert len(check.rows(steps, current, threads)) == len(fit.time_rows(steps)) + len(pairs)


def test_pastix_is_timed_on_a_standard_slot_s_threads_and_the_rest_on_one() -> None:
    """ADR-378: PaStiX runs on the compute manager's STANDARD_THREADS in a Standard slot and every
    other solver on one; the table's laws are for those counts, with PaStiX's one-thread laws
    beside them for a slot of one thread (ADR-379)."""
    fit = load("fit")
    assert fit.STANDARD_THREADS == STANDARD_THREADS
    current = read(ESTIMATOR)
    for solver, model in current["analyses"]["linear_static"].items():
        if solver in fit.THREADED_SOLVERS:
            assert model["threads"] == STANDARD_THREADS
            one = model["jobSecondsOneThreadByOrder"]
            for order in ("order1", "order2"):
                two = model["jobSecondsByOrder"][order]
                assert two["constant"] == one[order]["constant"]
                assert two["exponent"] == one[order]["exponent"]
                assert two["coefficient"] < one[order]["coefficient"]
        else:
            assert model["threads"] == 1
            assert "jobSecondsOneThreadByOrder" not in model


def test_reading_6_holds_on_every_block_solve_of_the_benchmark() -> None:
    """ADR-321 reading 6 on the short benchmark's own models: time within 20 percent (5 s under
    10 s) and memory within 20 percent on every block solve, one thread and two. The real parts
    are set out in docs/VERIFICATION.md with the cause of each row outside its bounds."""
    check = load("check")
    host = HOST / check.TIME_BENCHMARK
    found = check.reading6(
        read(host / "parts.json"),
        read(BENCHMARKS / "steps.json"),
        read(BENCHMARKS / "hexsteps.json"),
        read(host / "threads.json"),
        read(ESTIMATOR),
    )
    block = [row for row in found if row.source == "block"]
    assert len(block) == 14
    outside = [row.part for row in block if not (row.time_within and row.memory_within)]
    assert not outside


def _reading6():  # type: ignore[no-untyped-def]
    check = load("check")
    host = HOST / check.TIME_BENCHMARK
    return check.reading6(
        read(host / "parts.json"),
        read(BENCHMARKS / "steps.json"),
        read(BENCHMARKS / "hexsteps.json"),
        read(host / "threads.json"),
        read(ESTIMATOR),
    )


def test_no_real_part_is_estimated_below_the_block_s_lowest_memory_ratio() -> None:
    """M23.3c (ADR-384): the shape term and the thermal share lower real parts' memory estimates,
    never below the block solve the law already holds lowest against its peak. A slot's memory
    is checked against the estimate times the margin, so a part estimated no lower than the block
    is held by the same margin."""
    found = _reading6()
    floor = min(row.memory_ratio for row in found if row.source == "block")
    low = [(row.source, row.part) for row in found if row.memory_ratio < floor - 1e-9]
    assert not low


def test_no_thermal_solve_of_the_block_is_estimated_below_the_block_s_lowest_ratio() -> None:
    """The host's thermal parts are slender (1.68 nodes an element or more): a solid block needs
    more of the law, so the share is held to the block's own steady thermal solves too."""
    fit, check = load("fit"), load("check")
    estimator = read(ESTIMATOR)
    rows = fit.thermal_block_rows(read(BENCHMARKS / "steps.json"))
    assert {row["order"] for row in rows} == {1, 2}
    assert max(row["nodes"] for row in rows) > 150_000
    floor = min(row.memory_ratio for row in _reading6() if row.source == "block")
    for row in rows:
        estimate = check.estimated_bytes(row, estimator, row["nodes"], 0)
        assert estimate >= (floor - 1e-9) * row["peakMemoryBytes"], row["elements"]


def test_the_shape_term_and_the_thermal_share_are_pastix_s_alone() -> None:
    estimator = read(ESTIMATOR)
    models = estimator["analyses"]["linear_static"]
    pastix = models["pastix"]
    shape = pastix["peakMemoryShape"]
    fit = load("fit")
    assert shape["exponent"] > 0
    assert shape["nodesPerElement"] >= 1.5
    assert pastix["steadyThermalMemoryShare"] >= fit.THERMAL_SHARE_LEAST
    for solver, model in models.items():
        if solver != "pastix":
            assert "peakMemoryShape" not in model
            assert "steadyThermalMemoryShare" not in model
            assert "joinedMemoryShare" not in model
            assert "thermalStressMemoryShare" not in model
            assert "loadCasesMemoryShare" not in model


def test_a_part_is_tetrahedral_only_when_its_setup_asks_no_body_for_hexahedra() -> None:
    fit = load("fit")
    assert fit.tetrahedral_only({"kind": "example", "part": "bracket"})
    assert not fit.tetrahedral_only({"kind": "example", "part": "stepped-shaft"})
    assert fit.tetrahedral_only({"kind": "verification", "part": "V-01"})
    assert not fit.tetrahedral_only({"kind": "verification", "part": "V-31"})
    assert not fit.tetrahedral_only({"kind": "verification", "part": "V-46"})
    assert fit.tetrahedral_only({"kind": "verification", "part": "A"})
    assert not fit.tetrahedral_only({"kind": "example", "part": "no-such-part"})


def test_the_shape_exponent_is_the_envelope_of_the_meshes_of_one_body() -> None:
    """One step more on the exponent would put some mesh of one body, a real part or a plate of
    plates.json, below the block's lowest ratio: the term is the most the rows allow, not a fit
    through them. A thermal stress solve is read after what that analysis adds to a solid block.
    Since M23.3d (ADR-387) the estimate takes the term for a mesh's largest body alone, so what
    several bodies need is ``joinedMemoryShare``'s to hold, not the exponent's."""
    fit = load("fit")
    check = load("check")
    model = read(ESTIMATOR)["analyses"]["linear_static"]["pastix"]
    memory, shape = model["peakMemoryBytes"], model["peakMemoryShape"]
    steeper = {**shape, "exponent": shape["exponent"] + 0.002}
    parts = [
        row
        for row in read(HOST / check.TIME_BENCHMARK / "parts.json")["runs"]
        if row["solver"] == "pastix"
        and row["analysis"] != "steady_thermal"
        and row["order"] == fit.SHAPE_ORDER
        and fit.tetrahedral_only(row)
        and (row.get("loadCases") or 1) == 1
        and fit.part_bodies(row) == 1
    ] + [
        row
        for row in fit.read_plates()
        if row["plates"] == 1
        and row["analysis"] != "steady_thermal"
        and (row.get("loadCases") or 1) == 1
    ]
    assert shape["parts"] == len(parts)
    floor = min(row.memory_ratio for row in _reading6() if row.source == "block")
    stress = model["thermalStressMemoryShare"]

    def lowest(term: dict) -> float:
        return min(
            (memory["constant"] + share * (check.law(memory, row["nodes"]) - memory["constant"]))
            / row["peakMemoryBytes"]
            for row in parts
            for share in [
                fit.shape_share(term, row) * (stress if row["analysis"] == "thermal_stress" else 1)
            ]
        )

    assert lowest(steeper) < floor <= lowest(shape) + 1e-9
    assert fit.SHAPE_ORDER == 2


def test_no_stack_of_plates_is_estimated_below_the_block_s_lowest_memory_ratio() -> None:
    """M23.3d (ADR-387): bonded plates, plates sharing faces, loose plates, nested tubes and one
    body, solved static in one load case and in several, for thermal stress and for a steady
    temperature: none under the floor every other row is held to, and every solve of the set
    finished."""
    check, fit = load("check"), load("fit")
    rows = fit.read_plates()
    assert len(rows) == len(read(BENCHMARKS / "plates.json")["runs"])
    assert {row["join"] for row in rows} >= {"bonded", "shared", "loose"}
    assert any(row.get("shape") == "tubes" for row in rows)
    assert {row.get("loadCases", 1) for row in rows} >= {1, 3, 10}
    assert {row["analysis"] for row in rows} == {
        "linear_static",
        "thermal_stress",
        "steady_thermal",
    }
    floor = min(row.memory_ratio for row in _reading6() if row.source == "block")
    low = [
        (row["case"], ratio)
        for row, ratio in check.plate_rows(rows, read(ESTIMATOR))
        if ratio < floor - 1e-9
    ]
    assert not low


@pytest.mark.parametrize(
    "term", ["joinedMemoryShare", "thermalStressMemoryShare", "loadCasesMemoryShare"]
)
def test_the_three_terms_beside_the_shape_are_the_least_the_stacks_allow(term: str) -> None:
    """A thousandth less on any would put some row of plates.json below the block's lowest ratio:
    each is held by a measured solve, and is no margin of its own."""
    check, fit = load("check"), load("fit")
    lower = read(ESTIMATOR)
    model = lower["analyses"]["linear_static"]["pastix"]
    assert model[term] > 1
    model[term] -= 0.001
    floor = min(row.memory_ratio for row in _reading6() if row.source == "block")
    assert any(ratio < floor for _, ratio in check.plate_rows(fit.read_plates(), lower))


def test_a_mesh_of_one_body_keeps_the_shape_term_alone() -> None:
    """What M23.3c gave a slender part of one body is kept (ADR-387): its largest body is the
    whole mesh, so nothing of it is estimated as a joined body's."""
    fit = load("fit")
    model = read(ESTIMATOR)["analyses"]["linear_static"]["pastix"]
    shape, joined = model["peakMemoryShape"], model["joinedMemoryShare"]
    slender = {"nodes": 40_000, "elements": 20_000}
    one = {**slender, "largestBody": slender}
    share = fit.mesh_share(model["peakMemoryBytes"], shape, joined, one)
    assert share == pytest.approx((2 / shape["nodesPerElement"]) ** -shape["exponent"])
    unknown = {**slender, "largestBody": {"nodes": 0, "elements": 0}}
    assert fit.mesh_share(model["peakMemoryBytes"], shape, joined, unknown) == joined


def test_every_real_part_of_several_bodies_has_its_largest_body_on_record() -> None:
    """bodies.json (bodies.py) holds the largest body of every such mesh the host solved on
    PaStiX with ten-node tetrahedra alone, for the mesh the host's row names."""
    check, fit = load("check"), load("fit")
    parts = read(HOST / check.TIME_BENCHMARK / "parts.json")["runs"]
    made = read(BENCHMARKS / "bodies.json")["runs"]
    several = [
        row
        for row in parts
        if row["solver"] == "pastix"
        and row["order"] == 2
        and fit.tetrahedral_only(row)
        and fit.part_bodies(row) > 1
    ]
    assert len(several) >= len(made) > 0
    for row in several:
        body = fit.largest_body(row)
        assert 0 < body["nodes"] < row["nodes"], row["part"]
        assert 0 < body["elements"] < row["elements"], row["part"]
