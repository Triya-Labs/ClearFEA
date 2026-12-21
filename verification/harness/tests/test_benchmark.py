# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the host benchmark (M23.4a, ADR-321 readings 1, 2 and 8, ADR-324): the short
set is reading 2's and fits in about an hour by the committed laws, its rows are in the forms
fit.py reads, they name no server or host, and the pipeline keeps the Light slot busy while a
model solves. No API, worker or solver: a stand-in server answers."""

import importlib.util
import json
import math
import threading
import time
import urllib.error
from pathlib import Path
from typing import Any

import pytest

from harness import benchmark
from harness.benchmark import (
    BLOCK_ELEMENTS_AT_ONE_MM,
    FILLERS,
    GIB,
    LIGHT_MEMORY_OF_TABLE_1,
    SHORT,
    Item,
    NoStandardSlot,
    Owner,
    TooSmall,
    collect,
    guarded_pipeline,
    main,
    run_pipeline,
    sized,
    slot_memory,
    stop_for,
    without_ids,
    write,
)
from harness.client import ApiError
from harness.examples import read_manifest

ROOT = Path(__file__).resolve().parents[3]
BENCHMARKS = ROOT / "worker" / "benchmarks" / "solver"
ESTIMATOR = json.loads((ROOT / "packages" / "spec" / "estimator.json").read_text())
#: Nodes per ten-node tetrahedron of the block (M20.50's engine meshes).
TETRAHEDRAL_NODES_PER_ELEMENT = 1.42
#: What the budget allows an example's finer run and each job's start and end: no law covers
#: them, so these are allowances, as large as the stored examples' runs suggest and then some.
EXAMPLE_SECONDS = 60.0
JOB_OVERHEAD_SECONDS = 10.0


def load_fit():  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location("fit", BENCHMARKS / "fit.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def law(term: dict[str, float], nodes: float) -> float:
    return term["constant"] + term["coefficient"] * nodes ** term["exponent"]


def hexahedra(size: float) -> tuple[int, int]:
    """The block swept at ``size`` mm: its 20-node hexahedra and their nodes."""
    nx, ny, nz = math.ceil(100 / size), math.ceil(100 / size), math.ceil(50 / size)
    corners = (nx + 1) * (ny + 1) * (nz + 1)
    edges = nx * (ny + 1) * (nz + 1) + (nx + 1) * ny * (nz + 1) + (nx + 1) * (ny + 1) * nz
    return nx * ny * nz, corners + edges


def expected(item: Item) -> tuple[float, float, float]:
    """An item's elements, the element count its solver's limit holds it to, and its seconds by
    the committed laws."""
    assert item.size_mm is not None and item.solver is not None
    if item.analysis == "modal":
        model = ESTIMATOR["analyses"]["modal"][item.solver]
    else:
        model = ESTIMATOR["analyses"]["linear_static"][item.solver]
    if item.method == "hexahedra":
        elements, nodes = hexahedra(item.size_mm)
        per_element = model["maxNodes"]["order2"] / model["maxElements"]["order2"]
        counted = math.ceil(model["hexahedralNodes"]["memory"] * nodes / per_element)
        timed = model["hexahedralNodes"]["time"] * nodes
    else:
        elements = BLOCK_ELEMENTS_AT_ONE_MM / item.size_mm**3
        counted, timed = elements, elements * TETRAHEDRAL_NODES_PER_ELEMENT
    if item.analysis == "modal":
        seconds = law(model["jobSeconds"], timed) + (item.modes or 0) * law(
            model["jobSecondsPerMode"], timed
        )
    else:
        seconds = law(model["jobSecondsByOrder"]["order2"], timed)
    return elements, counted, seconds


def test_the_short_set_is_reading_2s() -> None:
    keys = [item.key for item in SHORT]
    assert len(keys) == len(set(keys))
    block = [item for item in SHORT if item.model == "block"]
    pastix = [i for i in block if i.solver == "pastix" and i.method == "tetrahedra"]
    one = sorted(i.size_mm for i in pastix if i.threads == 1)
    two = sorted(i.size_mm for i in pastix if i.threads == 2)
    assert len(one) == 4 and len(two) == 2 and set(two) <= set(one)

    # Reading 2's sizes: about 15,000, 50,000, 90,000 and 130,000 elements on one thread, and
    # the 50,000 and 130,000 meshes on two (reading 8's "both sizes").
    def near(sizes: list[float | None], counts: list[int]) -> bool:
        targets = sorted(BLOCK_ELEMENTS_AT_ONE_MM / size**3 for size in sizes if size)
        return len(targets) == len(counts) and all(
            abs(t / c - 1) < 0.05 for t, c in zip(targets, counts, strict=True)
        )

    assert near(one, [15_000, 50_000, 90_000, 130_000])
    assert near(two, [50_000, 130_000])
    assert len({i.size_mm for i in block if i.method == "hexahedra"}) == 3
    assert len({i.size_mm for i in block if i.analysis == "modal"}) == 2
    for solver in ("spooles", "iterative_cholesky", "iterative_scaling"):
        static = [i for i in block if i.solver == solver and i.analysis == "linear_static"]
        assert len(static) == 1
    examples = [item for item in SHORT if item.model != "block"]
    assert sorted(i.model for i in examples) == sorted(d.id for d in read_manifest())
    assert all(i.solver is None and i.size_mm is None for i in examples)


def test_only_the_verification_account_names_threads() -> None:
    # The system account may not ask for threads (the API refuses it, ADR-324), so every item
    # that names them is the verification account's, and only PaStiX's are more than one.
    assert all(item.owner == 0 for item in SHORT if item.threads is not None)
    assert all(item.solver == "pastix" for item in SHORT if (item.threads or 1) > 1)
    assert {item.owner for item in SHORT} == {0, 1}


def test_every_block_item_is_under_its_solvers_limit() -> None:
    for item in SHORT:
        if item.model != "block":
            continue
        tables = ESTIMATOR["analyses"]["modal" if item.analysis == "modal" else "linear_static"]
        limit = tables[item.solver]["maxElements"]["order2"]
        _, counted, _ = expected(item)
        assert counted < 0.97 * limit, item.key


def test_the_short_set_takes_about_an_hour() -> None:
    """Reading 2: about an hour of the host at most. On a host of table 1 the two owners share
    the one Standard slot, so the sum of every solve is the run's length; the Light slot's meshes
    run beside them. By the laws fitted on the host (M23.3a, ADR-379) the set takes about 25
    minutes; the run they were fitted on took 22 (M23.4b, ADR-377)."""
    seconds = 0.0
    for item in SHORT:
        if item.model == "block":
            seconds += expected(item)[2]
        else:
            seconds += EXAMPLE_SECONDS
        seconds += JOB_OVERHEAD_SECONDS
    assert 15 * 60 < seconds < 60 * 60, seconds / 60


def test_the_fillers_are_meshes_no_item_makes() -> None:
    sizes = {(item.size_mm, item.order) for item in SHORT}
    assert not sizes & set(FILLERS)
    assert len(set(FILLERS)) == len(FILLERS)


# The sizes for the host (M23.4c, ADR-352) --------------------------------------------------------

#: The memory of table 1's Standard slot (SPEC 10.4, infra/vps/manager.env.example).
STANDARD_OF_TABLE_1 = 17 * GIB


def law_of(item: Item) -> tuple[Any, ...]:
    return (item.solver, item.analysis, item.method)


def peak_by_the_table(item: Item) -> float:
    """An item's peak memory by the committed laws, worked out here apart from the module."""
    assert item.size_mm is not None and item.solver is not None
    kind = "modal" if item.analysis == "modal" else "linear_static"
    model = ESTIMATOR["analyses"][kind][item.solver]
    if item.method == "hexahedra":
        nodes = model["hexahedralNodes"]["memory"] * hexahedra(item.size_mm)[1]
    else:
        nodes = BLOCK_ELEMENTS_AT_ONE_MM / item.size_mm**3 * TETRAHEDRAL_NODES_PER_ELEMENT
    peak = law(model["peakMemoryBytes"], nodes)
    if kind == "modal":
        peak += (item.modes or 0) * law(model["peakMemoryBytesPerMode"], nodes)
    return peak


def holds(item: Item, memory: float) -> bool:
    return (
        peak_by_the_table(item) * ESTIMATOR["memoryMargin"]
        <= memory * ESTIMATOR["usableMemoryFraction"]
    )


@pytest.mark.parametrize(
    ("standard", "light"),
    [
        (STANDARD_OF_TABLE_1, LIGHT_MEMORY_OF_TABLE_1),
        (18 * GIB, 8 * GIB),
        (64 * GIB, 4 * GIB),
        (None, None),
        (STANDARD_OF_TABLE_1, None),
    ],
)
def test_a_slot_as_large_as_table_1s_is_given_the_full_set_exactly(
    standard: int | None, light: int | None
) -> None:
    sizing = sized(SHORT, FILLERS, standard, light, ESTIMATOR)
    assert sizing.items == SHORT
    assert sizing.fillers == FILLERS
    assert all(row["why"] == benchmark.AS_FULL for row in sizing.chosen)
    assert len(sizing.chosen) == sum(item.model == "block" for item in SHORT)


@pytest.mark.parametrize("standard", [14 * GIB, 10 * GIB, 6 * GIB, 4 * GIB, 2 * GIB])
def test_a_smaller_standard_slot_is_given_sizes_that_fit_it(standard: int) -> None:
    sizing = sized(SHORT, FILLERS, standard, LIGHT_MEMORY_OF_TABLE_1, ESTIMATOR)
    assert [i.key for i in sizing.items] == [i.key for i in SHORT]
    laws: dict[tuple[Any, ...], list[tuple[Item, Item]]] = {}
    for old, new in zip(SHORT, sizing.items, strict=True):
        if old.model != "block":
            assert new == old  # the examples are the examples
            continue
        # Nothing but the size changes, and no mesh is made finer.
        assert new.size_mm is not None and old.size_mm is not None
        assert new.size_mm >= old.size_mm
        assert new == Item(**{**old.__dict__, "size_mm": new.size_mm})
        assert holds(new, standard), new.key
        laws.setdefault(law_of(old), []).append((old, new))
    for members in laws.values():
        # A law keeps as many sizes as the full set gives it, in the same order.
        before = sorted({old.size_mm for old, _ in members if old.size_mm})
        after = sorted({new.size_mm for _, new in members if new.size_mm})
        assert len(after) == len(before)
        mapping = {old.size_mm: new.size_mm for old, new in members}
        assert [mapping[size] for size in before] == after
        finest_old, finest_new = before[0], after[0]
        largest = next(new for old, new in members if old.size_mm == finest_old)
        if finest_new == finest_old:
            assert after == before  # the law fits as it is: the full set's sizes
            continue
        # The largest is as large as fits: one step of 0.1 mm finer does not.
        finer = Item(**{**largest.__dict__, "size_mm": round(finest_new - 0.1, 1)})
        assert not holds(finer, standard), largest.key
        # The law's sizes keep their ratios, to the 0.1 mm they are rounded to.
        for size in before:
            assert abs(mapping[size] - size * finest_new / finest_old) <= 0.05 + 1e-9
    pastix = [i for i in sizing.items if law_of(i) == ("pastix", "linear_static", "tetrahedra")]
    one = sorted({i.size_mm for i in pastix if i.threads == 1 and i.size_mm})
    two = sorted({i.size_mm for i in pastix if i.threads == 2 and i.size_mm})
    assert len(one) == 4 and len(two) == 2 and set(two) <= set(one)
    assert any(i.size_mm != o.size_mm for i, o in zip(sizing.items, SHORT, strict=True))
    # No filler is a mesh an item makes, or the server would reuse it and run no job.
    assert not {(i.size_mm, i.order) for i in sizing.items} & set(sizing.fillers)
    assert len(set(sizing.fillers)) == len(FILLERS)
    # What results.md is told: each block item, its size in the full set and here, and why.
    rows = {row["key"]: row for row in sizing.chosen}
    for old, new in zip(SHORT, sizing.items, strict=True):
        if old.model == "block":
            row = rows[old.key]
            assert row["fullSizeMillimetres"] == old.size_mm
            assert row["sizeMillimetres"] == new.size_mm
            assert (row["why"] == benchmark.AS_FULL) == (new.size_mm == old.size_mm)
            assert abs(row["estimatedPeakBytes"] / peak_by_the_table(new) - 1) < 1e-6


def test_the_full_sets_largest_solves_do_not_fit_a_slot_of_10_gib() -> None:
    # Why the rule is needed: PaStiX's largest block is estimated at about 14 GB with the margin.
    largest = next(item for item in SHORT if item.key == "pastix-130k")
    assert holds(largest, STANDARD_OF_TABLE_1)
    assert not holds(largest, 10 * GIB)
    sizing = sized(SHORT, FILLERS, 10 * GIB, LIGHT_MEMORY_OF_TABLE_1, ESTIMATOR)
    chosen = next(item for item in sizing.items if item.key == "pastix-130k")
    assert chosen.size_mm is not None and 2.6 < chosen.size_mm <= 3.2
    # The other solvers' one row each and the modal rows fit 10 GiB as they are.
    for key in ("spooles-25k", "modal-15k", "modal-25k", "cholesky-50k", "scaling-50k"):
        old = next(item for item in SHORT if item.key == key)
        assert next(item for item in sizing.items if item.key == key) == old


def test_a_smaller_light_slot_is_given_coarser_fillers_and_meshes() -> None:
    light = 1 * GIB
    sizing = sized(SHORT, FILLERS, STANDARD_OF_TABLE_1, light, ESTIMATOR)
    assert len(sizing.fillers) == len(FILLERS) == len(set(sizing.fillers))
    share = light / LIGHT_MEMORY_OF_TABLE_1
    for order in (1, 2):
        full = max(BLOCK_ELEMENTS_AT_ONE_MM / s**3 for s, o in FILLERS if o == order)
        for size, o in sizing.fillers:
            if o == order:
                assert BLOCK_ELEMENTS_AT_ONE_MM / size**3 <= full * share * 1.0001
        for item in sizing.items:
            if item.model == "block" and item.order == order and item.method == "tetrahedra":
                assert item.size_mm is not None
                assert BLOCK_ELEMENTS_AT_ONE_MM / item.size_mm**3 <= full * share * 1.0001
    assert [f[1] for f in sizing.fillers] == [f[1] for f in FILLERS]
    assert all(new[0] > old[0] for new, old in zip(sizing.fillers, FILLERS, strict=True))
    assert not {(i.size_mm, i.order) for i in sizing.items} & set(sizing.fillers)
    # The largest tetrahedral meshes are over a quarter of the largest filler's elements.
    changed = [i.key for i, o in zip(sizing.items, SHORT, strict=True) if i.size_mm != o.size_mm]
    assert "pastix-130k" in changed
    why = {row["key"]: row["why"] for row in sizing.chosen}
    assert "Light slot" in why["pastix-130k"]


def test_slots_that_hold_no_set_worth_measuring_stop_the_benchmark() -> None:
    with pytest.raises(TooSmall, match="too small"):
        sized(SHORT, FILLERS, 256 * 2**20, LIGHT_MEMORY_OF_TABLE_1, ESTIMATOR)


class Tables:
    """A server that answers the slot tables alone."""

    def __init__(self, answer: Any) -> None:
        self.answer = answer

    def json(self, method: str, path: str, body: Any = None) -> Any:
        assert (method, path) == ("GET", "/api/jobs/slots")
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def slots(standard: int, light: int, quick: int | None = None) -> list[dict[str, Any]]:
    entries = [("standard", standard), ("light", light)]
    if quick is not None:
        entries.append(("quick", quick))
    return [
        {"slotClass": name, "count": 1, "cpus": 2, "memoryBytes": memory, "threads": 1}
        for name, memory in entries
    ]


def test_the_sizes_are_for_the_smallest_slot_of_each_class_checked_in() -> None:
    one = {"hosts": [{"slots": slots(10 * GIB, 4 * GIB, quick=3 * GIB)}]}
    standard, light, words = slot_memory(Tables(one))  # type: ignore[arg-type]
    assert (standard, light) == (10 * GIB, 4 * GIB)
    assert "10.00 GiB" in words and "4.00 GiB" in words and "1 host " in words
    # Two hosts and one whose manager sends no table: a solve may go to either slot.
    three = {
        "hosts": [
            {"slots": slots(24 * GIB, 2 * GIB)},
            {"slots": None},
            {"slots": slots(12 * GIB, 8 * GIB)},
        ]
    }
    standard, light, words = slot_memory(Tables(three))  # type: ignore[arg-type]
    assert (standard, light) == (12 * GIB, 2 * GIB)
    assert "2 hosts" in words


def light_and_quick(light: int, quick: int) -> list[dict[str, Any]]:
    return [
        {"slotClass": "quick", "count": 2, "cpus": 1, "memoryBytes": quick, "threads": 1},
        {"slotClass": "light", "count": 2, "cpus": 1, "memoryBytes": light, "threads": 1},
    ]


def test_hosts_with_no_standard_slot_stop_the_benchmark_before_it_solves() -> None:
    """M23.1c: a host of Quick and Light slots alone is no host without a table."""
    alone = {"hosts": [{"slots": light_and_quick(4 * GIB, 8 * GIB)}]}
    with pytest.raises(NoStandardSlot) as stopped:
        slot_memory(Tables(alone))  # type: ignore[arg-type]
    assert str(stopped.value) == (
        "No host checking in to the server has a Standard slot (1 host checked in a slot table), "
        "and the benchmark measures solves, which run in Standard slots. Run it while a host with "
        "a Standard slot checks in to the server."
    )
    # Light slots alone, beside a host that sends no table: the same.
    light_only = {"hosts": [{"slots": light_and_quick(4 * GIB, 8 * GIB)[1:]}, {"slots": None}]}
    with pytest.raises(NoStandardSlot):
        slot_memory(Tables(light_only))  # type: ignore[arg-type]


def test_a_host_with_no_standard_slot_beside_one_with_a_standard_slot_is_counted() -> None:
    both = {
        "hosts": [
            {"slots": slots(12 * GIB, 6 * GIB)},
            {"slots": light_and_quick(3 * GIB, 8 * GIB)},
        ]
    }
    standard, light, words = slot_memory(Tables(both))  # type: ignore[arg-type]
    # The solves go to the Standard slot; a light job may go to either host's Light slots.
    assert (standard, light) == (12 * GIB, 3 * GIB)
    assert "2 hosts (1 of them with no Standard slot) checked in" in words


def test_the_benchmark_stops_with_its_words_when_no_host_has_a_standard_slot(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    class Site:
        def __init__(self, api: str) -> None:
            self.api = api

        def sign_in_system(self) -> None:
            pass

        def json(self, method: str, path: str, body: Any = None) -> Any:
            assert (method, path) == ("GET", "/api/jobs/slots")
            return {"hosts": [{"slots": light_and_quick(4 * GIB, 8 * GIB)}]}

    monkeypatch.setenv("CLEARFEA_VERIFY_TOKEN", "a-token-for-the-test")
    monkeypatch.setattr(benchmark, "Client", Site)
    assert main(["--api", "http://127.0.0.1:1", "--out", str(tmp_path)]) == 2
    assert (
        "has a Standard slot (1 host checked in a slot table), and the benchmark"
        in capsys.readouterr().err
    )


@pytest.mark.parametrize(
    "answer",
    [
        {"hosts": []},
        {"hosts": [{"slots": None}]},
        ApiError("There is no job with that id in your account.", 404),
        ApiError("The server is busy.", 503),
        urllib.error.URLError("reset"),
    ],
)
def test_a_server_that_names_no_table_is_given_the_full_set(answer: Any) -> None:
    standard, light, words = slot_memory(Tables(answer))  # type: ignore[arg-type]
    assert standard is None and light is None
    assert "the full set is run" in words
    assert sized(SHORT, FILLERS, standard, light, ESTIMATOR, words).items == SHORT


def sizing_record(sizing: benchmark.Sizing) -> dict[str, Any]:
    return {
        "standardMemoryBytes": sizing.standard,
        "lightMemoryBytes": sizing.light,
        "words": sizing.words,
        "chosen": list(sizing.chosen),
        "fillers": [list(f) for f in sizing.fillers],
        "fillersChanged": sizing.fillers != FILLERS,
    }


def test_the_table_says_which_sizes_were_chosen_and_why() -> None:
    words = "The sizes are chosen for a Standard slot of 10.00 GiB and a Light slot of 4.00 GiB."
    small = sized(SHORT, FILLERS, 10 * GIB, 4 * GIB, ESTIMATOR, words)
    text = "\n".join(benchmark.sizing_lines(sizing_record(small)))
    assert words in text
    row = next(r for r in small.chosen if r["key"] == "pastix-130k")
    assert f"| pastix-130k | 2.6 | {row['sizeMillimetres']:g} |" in text
    assert "the Standard slot's memory" in text and "as in the full set" in text
    assert "Filler meshes:" in text
    for word in ("pass", "fail", "compliant", "http"):
        assert word not in text.lower()
    full = sized(SHORT, FILLERS, STANDARD_OF_TABLE_1, 4 * GIB, ESTIMATOR, "Table 1.")
    text = "\n".join(benchmark.sizing_lines(sizing_record(full)))
    assert "Every block size and filler is the full set's." in text and "| Row |" not in text
    # A report from before the record has no such lines.
    assert benchmark.sizing_lines(None) == []


def test_the_thread_rows_follow_the_sizes_chosen(tmp_path: Path) -> None:
    sizing = sized(SHORT, FILLERS, 10 * GIB, 4 * GIB, ESTIMATOR)
    rows = collect(measured_owners(sizing.items), "bench-x", "2026-12-18", sizing.items)
    assert {row["key"] for row in rows["threads"]} == {
        "pastix-50k",
        "pastix-50k-t2",
        "pastix-130k",
        "pastix-130k-t2",
    }
    sizes = {row["sizeMillimetres"] for row in rows["threads"]}
    assert len(sizes) == 2 and not sizes & {3.6, 2.6}
    assert not rows["problems"]


# The rows ----------------------------------------------------------------------------------------


def mesh_view(item: Item, mesh_id: str) -> dict[str, Any]:
    elements, _, _ = expected(item) if item.solver else (5000, 0, 0)
    elements = int(elements)
    swept = item.method == "hexahedra"
    nodes = hexahedra(item.size_mm or 4)[1] if swept else int(elements * 1.42)
    return {
        "id": mesh_id,
        "status": "ready",
        "order": item.order,
        "elementCount": elements,
        "nodeCount": nodes,
        "quality": {
            "gate": {"verdict": "ok"},
            "bodies": [
                {
                    "tag": 1,
                    "element": "C3D20" if swept else "C3D10",
                    "elements": elements,
                    "nodes": nodes,
                }
            ],
        },
    }


def run_view(item: Item, mesh: dict[str, Any], run_id: str) -> dict[str, Any]:
    nodes = mesh["nodeCount"]
    seconds = max(3, round(expected(item)[2])) if item.solver else 20
    threads = item.threads or 1
    return {
        "id": run_id,
        "status": "succeeded",
        "spec": {"analysis": item.analysis, "solver": item.solver or "pastix"},
        "mesh": {"elementCount": mesh["elementCount"], "nodeCount": nodes, "order": 2},
        "estimate": {
            "estimator": 8,
            "seconds": seconds,
            "memoryBytes": 500 * nodes * 100,
            "nodes": nodes,
            "modes": item.modes,
        },
        "usage": {
            "seconds": round(seconds * (0.85 if threads == 2 else 1.0)),
            "counted": True,
            "peakMemoryBytes": 120_000_000 + 9000 * nodes,
        },
        "slot": {"slotClass": "standard", "host": "solver-host-7"},
        "software": {"calculix": "2.21", "clearfea": "0.0.0"},
        "result": {
            "displacement": {"max": {"value": 1.25e-5}},
            "vonMises": {"max": {"value": 2.0e7 * (1 + 1e-9 * threads)}},
        },
        "finishedAt": "2026-12-18T12:00:00.000Z",
    }


def measured_owners(items: tuple[Item, ...] = SHORT) -> list[Owner]:
    owners = []
    for index, name in enumerate(benchmark.OWNERS):
        owner = Owner(name, None, "bench-x", "2026-12-18")  # type: ignore[arg-type]
        for n, item in enumerate(i for i in items if i.owner == index):
            mesh = mesh_view(item, f"m{index}-{n}")
            owner.made.append((item.key, item, mesh))
            owner.solves.append((item, mesh, run_view(item, mesh, f"r{index}-{n}")))
        owner.api = UsageOnly(owner.made)  # type: ignore[assignment]
        owners.append(owner)
    return owners


class UsageOnly:
    """A server that answers the Usage page alone."""

    def __init__(self, made: list[tuple[str, Item, dict[str, Any]]]) -> None:
        self.made = made

    def json(self, method: str, path: str, body: Any = None) -> Any:
        assert (method, path) == ("GET", "/api/usage/jobs")
        jobs = [
            {"type": "mesh", "mesh": {"id": mesh["id"]}, "measuredSeconds": 7}
            for _, _, mesh in self.made
        ]
        return {"usage": {"jobs": jobs}}


def report_of(tmp_path: Path) -> dict[str, Any]:
    rows = collect(measured_owners(), "bench-x", "2026-12-18")
    stored = [
        benchmark.part_row(
            "bench-x",
            "2026-12-18",
            "stored",
            "bracket",
            run_view(SHORT[-1], mesh_view(SHORT[-1], "m"), "r"),
            "example",
        )
    ]
    report = {
        "benchmark": "bench-x",
        "date": "2026-12-18",
        "minutes": 50,
        "items": [i.key for i in SHORT],
        "parts": {"stored": stored, "finer": rows.pop("finer")},
        **rows,
    }
    write(tmp_path, report)
    return report


def test_fit_reads_the_rows_form(tmp_path: Path) -> None:
    """The exit test's third point: the rows join the committed files and fit.py fits them.
    Since M23.4b (ADR-377) the fit leaves a row that names its benchmark out until M23.3a
    refits on the host's rows, so the rows are fitted here as M23.3a will take them in: in
    their form, without that key."""
    report_of(tmp_path)
    fit = load_fit()
    steps = json.loads((BENCHMARKS / "steps.json").read_text())
    hexsteps = json.loads((BENCHMARKS / "hexsteps.json").read_text())
    ours = json.loads((tmp_path / "steps.json").read_text())["runs"]
    our_hex = json.loads((tmp_path / "hexsteps.json").read_text())["runs"]
    assert ours and our_hex
    assert fit.static_rows({"runs": ours}) == []
    assert fit.hexsteps_rows({"runs": our_hex}, "pastix", "linear_static") == ([], [])
    ours = [{k: v for k, v in row.items() if k != fit.HOST_BENCHMARK} for row in ours]
    our_hex = [{k: v for k, v in row.items() if k != fit.HOST_BENCHMARK} for row in our_hex]
    steps = {**steps, "runs": fit.container_rows(steps)}
    hexsteps = {**hexsteps, "runs": fit.container_rows(hexsteps)}
    merged = {**steps, "runs": steps["runs"] + ours}
    merged_hex = {**hexsteps, "runs": hexsteps["runs"] + our_hex}
    table = fit.fit(merged, merged_hex)
    assert table["analyses"]["linear_static"]["pastix"]["maxElements"]["order2"] > 0
    assert len(fit.static_rows(merged)) == len(fit.static_rows(steps)) + sum(
        row.get("analysis", "linear_static") == "linear_static" for row in ours
    )
    hexahedral, tetrahedral = fit.hexsteps_rows(merged_hex, "pastix", "linear_static")
    assert {r.get("key") for r in hexahedral} >= {"hex-4", "hex-3", "hex-2.6"}
    assert {r.get("key") for r in tetrahedral} >= {"pastix-15k", "pastix-90k", "pastix-130k"}


def test_the_files_hold_each_row_where_it_belongs(tmp_path: Path) -> None:
    report = report_of(tmp_path)
    steps = {row["key"] for row in report["solves"]}
    # Two threads stay out of the one-thread fit; the examples are real parts, not the block.
    assert not any(key.endswith("-t2") for key in steps)
    assert not steps & {d.id for d in read_manifest()}
    assert all(row["threads"] == 1 for row in report["solves"] + report["hexsteps"])
    assert {row["key"] for row in report["threads"]} == {
        "pastix-50k",
        "pastix-50k-t2",
        "pastix-130k",
        "pastix-130k-t2",
    }
    assert len(report["parts"]["finer"]) == len(read_manifest())
    for name in ("steps", "threads", "hexsteps", "mesh", "parts", "benchmark"):
        assert (tmp_path / f"{name}.json").exists()
    table = (tmp_path / "results.md").read_text()
    assert "| 3.6 mm |" in table and "| 2.6 mm |" in table


def test_no_row_names_the_server_or_the_host(tmp_path: Path) -> None:
    report_of(tmp_path)
    for path in tmp_path.iterdir():
        text = path.read_text()
        assert "solver-host-7" not in text, path.name
        assert "https://" not in text and "http://" not in text, path.name
        assert '"r0-' not in text and '"m0-' not in text, path.name


def test_no_table_prints_a_verdict(tmp_path: Path) -> None:
    report_of(tmp_path)
    text = (tmp_path / "results.md").read_text().lower()
    for word in ("pass", "fail", "compliant"):
        assert word not in text


# The pipeline ------------------------------------------------------------------------------------


class Server:
    """A stand-in for the API: a job is busy for a few polls, and every request is logged in
    order, with whether a run was solving at the time."""

    MESH_POLLS = 2
    RUN_POLLS = 6

    def __init__(self) -> None:
        self.log: list[tuple[str, str, Any, bool]] = []
        self.simulations: dict[str, dict[str, Any]] = {}
        self.current: dict[str, str] = {}
        self.meshes: dict[str, dict[str, Any]] = {}
        self.by_settings: dict[str, str] = {}
        self.runs: dict[str, dict[str, Any]] = {}
        self.polls: dict[str, int] = {}

    def solving(self) -> bool:
        return any(r["status"] == "solving" for r in self.runs.values())

    def upload(self, path: str, content: bytes) -> Any:
        self.log.append(("POST", path, None, self.solving()))
        return {"geometry": {"id": "g1", "status": "importing"}}

    def json(self, method: str, path: str, body: Any = None) -> Any:
        self.log.append((method, path, body, self.solving()))
        parts = path.split("/")
        if path == "/api/geometries/g1":
            return {"geometry": {"id": "g1", "status": "ready"}}
        if path.endswith("/topology"):
            return {
                "faces": [
                    {"tag": 1, "centroid": [0.0, 0.05, 0.025]},
                    {"tag": 2, "centroid": [0.1, 0.05, 0.025]},
                ]
            }
        if (method, path) == ("POST", "/api/simulations"):
            sid = f"s{len(self.simulations) + 1}"
            self.simulations[sid] = body["spec"]
            return {"simulation": {"id": sid}}
        if method == "PUT" and path.endswith("/spec"):
            self.simulations[parts[3]] = body
            return {"simulation": {"id": parts[3]}}
        if path.endswith("/mesh") and method == "POST":
            settings = json.dumps(self.simulations[parts[3]]["mesh"], sort_keys=True)
            if settings in self.by_settings:
                self.current[parts[3]] = self.by_settings[settings]
                return {"mesh": self.meshes[self.by_settings[settings]], "reused": True}
            mid = f"m{len(self.meshes) + 1}"
            self.meshes[mid] = {"id": mid, "status": "meshing", "order": 2}
            self.by_settings[settings] = self.current[parts[3]] = mid
            self.polls[mid] = self.MESH_POLLS
            return {"mesh": self.meshes[mid], "reused": False}
        if path.endswith("/mesh") and method == "GET":
            mid = self.current[parts[3]]
            self.polls[mid] -= 1
            if self.polls[mid] <= 0:
                self.meshes[mid].update(status="ready", elementCount=5000, nodeCount=7100)
            return {"mesh": dict(self.meshes[mid])}
        if path.endswith("/runs") and method == "POST":
            rid = f"r{len(self.runs) + 1}"
            self.runs[rid] = {"id": rid, "status": "solving", "estimate": {"seconds": 5}}
            self.polls[rid] = self.RUN_POLLS
            return {"run": dict(self.runs[rid])}
        if parts[2] == "runs" and method == "GET":
            self.polls[parts[3]] -= 1
            if self.polls[parts[3]] <= 0:
                self.runs[parts[3]].update(status="succeeded", usage={"seconds": 5})
            return {"run": dict(self.runs[parts[3]])}
        raise AssertionError(f"unexpected {method} {path}")


@pytest.fixture
def no_block_file(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(benchmark, "write_block", lambda path: path.write_bytes(b"ISO-10303-21;"))


def pipeline(tmp_path: Path, items: list[Item]) -> tuple[Server, Owner]:
    server = Server()
    owner = Owner("verification", server, "bench-x", "2026-12-18", "p1", work=tmp_path)  # type: ignore[arg-type]
    run_pipeline(owner, items, timeout=600, stopped=threading.Event(), sleep=lambda _: None)
    return server, owner


def test_the_next_item_meshes_while_one_solves(tmp_path: Path, no_block_file: None) -> None:
    items = [i for i in SHORT if i.key in ("pastix-15k", "pastix-50k", "pastix-50k-t2", "hex-4")]
    server, owner = pipeline(tmp_path, items)
    assert [item.key for item, _, _ in owner.solves] == [i.key for i in items]
    assert not owner.problems
    mesh_posts = [
        (path, solving)
        for method, path, _, solving in server.log
        if method == "POST" and path.endswith("/mesh")
    ]
    # The first item's mesh has nothing to overlap; every later one is made while a run solves.
    assert not mesh_posts[0][1]
    assert all(solving for _, solving in mesh_posts[1:])
    # The two-thread item reuses the one-thread item's mesh: one mesh, two runs on it.
    meshes = {item.key: mesh["id"] for item, mesh, _ in owner.solves}
    assert meshes["pastix-50k"] == meshes["pastix-50k-t2"]


def test_the_light_slot_takes_a_filler_while_a_solve_runs(
    tmp_path: Path, no_block_file: None
) -> None:
    items = [i for i in SHORT if i.key == "pastix-130k"]
    server, owner = pipeline(tmp_path, items)
    fillers = [key for key, _, _ in owner.made if key == "filler"]
    assert fillers, "no filler mesh was made while the run solved"
    assert any(
        method == "PUT" and solving
        for method, path, _, solving in server.log
        if path.endswith("/spec")
    )
    assert len(owner.fillers_used) == len(fillers)


def test_each_run_asks_for_its_items_threads(tmp_path: Path, no_block_file: None) -> None:
    items = [i for i in SHORT if i.key in ("pastix-50k", "pastix-50k-t2")]
    server, _ = pipeline(tmp_path, items)
    bodies = [
        body for method, path, body, _ in server.log if method == "POST" and path.endswith("/runs")
    ]
    assert [b.get("threads") for b in bodies] == [1, 2]


def test_the_system_accounts_runs_name_no_threads(tmp_path: Path, no_block_file: None) -> None:
    items = [i for i in SHORT if i.key in ("spooles-25k", "cholesky-50k")]
    server, _ = pipeline(tmp_path, items)
    bodies = [
        body for method, path, body, _ in server.log if method == "POST" and path.endswith("/runs")
    ]
    assert len(bodies) == 2 and all("threads" not in b for b in bodies)


# Stopping ----------------------------------------------------------------------------------------


def test_an_api_without_threads_ends_the_benchmark() -> None:
    item = next(i for i in SHORT if i.threads == 2)
    old = ApiError("POST ... answered 400: /threads is not an allowed field.", 400)
    assert "older than this benchmark" in (stop_for(item, old) or "")
    refused = ApiError("POST ... answered 403: A run's solver threads are set by the server", 403)
    assert stop_for(item, refused) is not None
    busy = ApiError("POST ... answered 503: no solver host has checked in", 503)
    assert stop_for(item, busy) is not None
    assert stop_for(item, ApiError("POST ... answered 409: warnings", 409)) is None


def test_a_worker_without_threads_ends_the_benchmark() -> None:
    item = next(i for i in SHORT if i.threads == 1)
    failed = {
        "status": "failed",
        "problem": "The run stopped because of a fault in ClearFEA, "
        "not in your setup (bad_params). The solver log shows what happened.",
    }
    assert "image is older" in (stop_for(item, failed) or "")
    other = {"status": "failed", "problem": "The solver did not converge."}
    assert stop_for(item, other) is None
    unthreaded = next(i for i in SHORT if i.threads is None)
    assert stop_for(unthreaded, failed) is None
    assert stop_for(item, {"status": "succeeded"}) is None


def test_an_error_in_a_pipeline_ends_the_run_red(tmp_path: Path) -> None:
    class Broken(Server):
        def upload(self, path: str, content: bytes) -> Any:
            raise ValueError("the upload broke")

    owner = Owner("system", Broken(), "bench-x", "2026-12-18", "p1", work=tmp_path)  # type: ignore[arg-type]
    owner.block_file = tmp_path / "block.step"
    owner.block_file.write_bytes(b"ISO-10303-21;")
    stopped = threading.Event()
    items = [i for i in SHORT if i.key == "spooles-25k"]
    guarded_pipeline(owner, items, 600, stopped, sleep=lambda _: None)
    assert stopped.is_set()
    assert owner.problems and "the upload broke" in owner.problems[0]


def test_an_item_never_run_is_named(tmp_path: Path) -> None:
    owners = measured_owners()
    owners[0].items = [i.key for i in SHORT if i.owner == 0]
    dropped = owners[0].solves.pop()
    rows = collect(owners, "bench-x", "2026-12-18")
    assert f"{dropped[0].key}: not run" in rows["problems"]


def test_the_block_file_written_once_is_uploaded(tmp_path: Path) -> None:
    def no_gmsh(path: Path) -> None:
        raise AssertionError("Gmsh was called from a pipeline")

    block = tmp_path / "block.step"
    block.write_bytes(b"ISO-10303-21; the block")
    server = Server()
    uploads: list[bytes] = []
    upload = server.upload
    server.upload = lambda path, content: uploads.append(content) or upload(path, content)  # type: ignore[method-assign]
    owner = Owner("verification", server, "bench-x", "2026-12-18", "p1", work=tmp_path)  # type: ignore[arg-type]
    owner.block_file = block
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(benchmark, "write_block", no_gmsh)
        items = [i for i in SHORT if i.key == "pastix-15k"]
        run_pipeline(owner, items, timeout=600, stopped=threading.Event(), sleep=lambda _: None)
    assert uploads == [b"ISO-10303-21; the block"]


# A live site's blips and what a stop leaves (the second read of M23.4a) ---------------------------

TWO = [i for i in SHORT if i.key in ("pastix-15k", "pastix-50k")]


class Flaky(Server):
    """Fails the second GET of a run once, with the given error."""

    def __init__(self, error: Exception) -> None:
        super().__init__()
        self.error: Exception | None = error
        self.run_gets = 0

    def json(self, method: str, path: str, body: Any = None) -> Any:
        if method == "GET" and path.startswith("/api/runs/"):
            self.run_gets += 1
            if self.run_gets == 2 and self.error is not None:
                error, self.error = self.error, None
                raise error
        return super().json(method, path, body)


class Endless(Server):
    """A run that is solving whenever it is asked, until it is cancelled."""

    RUN_POLLS = 10**9

    def json(self, method: str, path: str, body: Any = None) -> Any:
        if method == "POST" and path.endswith("/cancel"):
            self.log.append((method, path, body, self.solving()))
            run = self.runs[path.split("/")[3]]
            run["status"] = "cancelled"
            return {"run": dict(run)}
        return super().json(method, path, body)


def cancels(server: Server) -> list[str]:
    return [path for method, path, _, _ in server.log if method == "POST" and "cancel" in path]


@pytest.mark.parametrize(
    "error",
    [
        urllib.error.URLError(ConnectionResetError(104, "Connection reset by peer")),
        ApiError("GET /api/runs/r1 answered 503: upstream", 503, "upstream"),
    ],
    ids=["dropped connection", "passing 503"],
)
def test_one_blip_on_a_poll_does_not_end_the_benchmark(
    tmp_path: Path, no_block_file: None, error: Exception
) -> None:
    server = Flaky(error)
    owner = Owner("verification", server, "b", "d", "p1", work=tmp_path)  # type: ignore[arg-type]
    stopped = threading.Event()
    guarded_pipeline(owner, TWO, 600, stopped, lambda _: None)
    assert not stopped.is_set(), owner.problems
    assert [i.key for i, _, _ in owner.solves] == ["pastix-15k", "pastix-50k"], owner.problems


def test_a_run_that_outlives_its_timeout_is_cancelled(tmp_path: Path, no_block_file: None) -> None:
    server = Endless()
    owner = Owner("verification", server, "b", "d", "p1", work=tmp_path)  # type: ignore[arg-type]
    run_pipeline(owner, TWO[:1], 0.05, threading.Event(), lambda _: time.sleep(0.01))
    assert owner.problems
    assert cancels(server) == ["/api/runs/r1/cancel"]


def test_a_stop_cancels_the_run_in_flight(tmp_path: Path, no_block_file: None) -> None:
    server = Endless()
    owner = Owner("verification", server, "b", "d", "p1", work=tmp_path)  # type: ignore[arg-type]
    stopped = threading.Event()
    turns = 0

    def sleep(_: float) -> None:
        nonlocal turns
        turns += 1
        if turns == 20:  # the other owner's pipeline stops the benchmark meanwhile
            stopped.set()

    run_pipeline(owner, TWO[:1], 600, stopped, sleep)
    assert cancels(server) == ["/api/runs/r1/cancel"]


def test_an_error_in_a_pipeline_cancels_its_run(tmp_path: Path, no_block_file: None) -> None:
    class Breaks(Endless):
        def json(self, method: str, path: str, body: Any = None) -> Any:
            if method == "GET" and path == "/api/runs/r1" and self.polls["r1"] < 10**9 - 3:
                raise KeyError("an answer the harness did not expect")
            return super().json(method, path, body)

    server = Breaks()
    owner = Owner("verification", server, "b", "d", "p1", work=tmp_path)  # type: ignore[arg-type]
    stopped = threading.Event()
    guarded_pipeline(owner, TWO[:1], 600, stopped, lambda _: None)
    assert stopped.is_set()
    assert cancels(server) == ["/api/runs/r1/cancel"]


def test_a_benchmark_stopped_by_hand_puts_its_projects_in_the_trash(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A cancelled workflow run interrupts the harness: what it made goes to the trash."""
    requests: list[tuple[str, str]] = []

    class Site:
        def __init__(self, api: str) -> None:
            self.api = api

        def sign_in_system(self) -> None:
            pass

        def json(self, method: str, path: str, body: Any = None) -> Any:
            requests.append((method, path))
            return {"project": {"id": f"p{len(requests)}"}}

    signed_in: list[str] = []

    def sign_in(api: Any, name: str) -> None:
        signed_in.append(name)
        if name == "system":
            raise KeyboardInterrupt

    monkeypatch.setenv("CLEARFEA_VERIFY_TOKEN", "a-token-for-the-test")
    monkeypatch.setattr(benchmark, "Client", Site)
    monkeypatch.setattr(benchmark, "sign_in", sign_in)
    monkeypatch.setattr(benchmark, "stored_rows", lambda *_: [])
    monkeypatch.setattr(benchmark, "slot_memory", lambda _: (None, None, "No table."))
    monkeypatch.setattr(benchmark, "write_block", lambda path: path.write_bytes(b"ISO-10303-21;"))
    with pytest.raises(KeyboardInterrupt):
        main(["--api", "http://127.0.0.1:1", "--out", str(tmp_path)])
    assert signed_in == ["verification", "system"]
    assert requests == [("POST", "/api/projects"), ("POST", "/api/projects/p1/trash")]


def test_the_artefact_names_no_record() -> None:
    record = "0b9c1a52-6f3e-4d0a-9a51-2f0c7e1d8b43"
    text = f"/api/runs/{record} is still solving after 1800 s; POST /api/simulations/{record}/runs"
    assert without_ids(text) == (
        "/api/runs/<id> is still solving after 1800 s; POST /api/simulations/<id>/runs"
    )
    assert without_ids("pastix-50k: not run") == "pastix-50k: not run"
