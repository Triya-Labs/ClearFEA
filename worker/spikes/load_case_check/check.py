# SPDX-License-Identifier: AGPL-3.0-or-later
"""M21.4 load case check (ADR-317): solve decks of load cases with CalculiX and hold each load
case to a run of its loads alone, and each combination to a run of its loads together.

Script only, like spikes/load_check (the fast tier runs no solver). It checks what the deck
generator and the result reader alone decide for load cases: one static step per case on the
supports of step 1, each step clearing the loads of the steps before (*DLOAD and *CLOAD with
OP=NEW) and setting the temperature change in its case and back to 0 in the others; each step
split out of the result files and read as a run of its own; and each combination the sum of its
cases times their factors, at the nodes, at the integration points and in the reactions.

A cantilever bar fixed at x = 0 carries a pressure on its top face (A), a force on its end
face with its own weight (B), a temperature change (C) and a remote force on its end face (D),
first order and second order:

- each load case of a deck of five (A; B; C; D; all four) equals a run of its loads alone, every
  field, reaction and load, within what the same deck solved twice differs by (REPEAT; on the
  smaller meshes exactly, summary and all);
- the combination 1 A + 1 B + 1 C + 1 D equals the load case of all four, and the combination
  1.35 A + 1.5 B a run of the pressure, force and weight so scaled, to the result files' five
  significant digits of each term and the solver's repeat (relative to each field's largest
  value), the smallest safety factor and the largest von Mises stress at the points too;
- a load case of no load on a bar whose end a prescribed displacement moves equals a run of the
  displacement alone;
- the time of the deck of five against one run of all four loads, on a finer mesh too.

    cd worker && uv run python spikes/load_case_check/check.py [--out DIR]

Needs Gmsh's system libraries and `ccx` on the PATH (or run it in the worker image with this
folder mounted at /opt/worker). Exit status is non-zero if a check fails. With ``--fixtures DIR``
it writes instead the files of worker/tests/fixtures/load-cases/ (two tetrahedra, the deck
snapshot load-cases-c3d10's setup and each of its load cases alone, solved), which
tests/test_load_case_results.py reads.
"""

import argparse
import json
import math
import sys
import tempfile
import threading
import time
from array import array
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from clearfea_worker.deck import generate_deck  # noqa: E402
from clearfea_worker.geometry.importer import import_geometry  # noqa: E402
from clearfea_worker.meshing.mesher import mesh_geometry  # noqa: E402
from clearfea_worker.meshing.volume import VolumeMesh, read_volume_mesh  # noqa: E402
from clearfea_worker.results import read_results  # noqa: E402
from clearfea_worker.results.cases import read_result_sets  # noqa: E402
from clearfea_worker.solver import run_calculix  # noqa: E402
from clearfea_worker.spec.geometry_schema import Topology  # noqa: E402
from clearfea_worker.spec.simulation_schema import SimulationSpec  # noqa: E402

#: Bar in millimetres: length L along x, square section H.
L, H = 200.0, 20.0
#: How far one deck solved twice may differ, relative to a field's largest value: PaStiX is
#: not repeatable to the last digit at this size (the bar's deck of the temperature change, 73,656
#: nodes, one thread, solved twice: 8.2e-6 in the displacement, 2.2e-7 in the stress).
REPEAT = 1e-5
#: What each value of the result file adds to a sum, relative to the field's largest value: its
#: five significant digits (E12.5), each times the size of its factor.
DIGITS = 1e-5

Row = tuple[str, str, str, bool]


def gmsh_step(path: Path) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.occ.addBox(0, 0, 0, L, H, H)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def prepare(root: Path, order: int, size: float = 0.005) -> tuple[VolumeMesh, Topology]:
    folder = root / f"bar-p{order}"
    folder.parent.mkdir(parents=True, exist_ok=True)
    step = gmsh_step(folder.with_suffix(".step"))
    import_geometry(step, folder / "import", None)
    topology = Topology.model_validate_json((folder / "import" / "topology.json").read_bytes())
    out = mesh_geometry(
        step, topology, folder / "mesh", scaling=1.0, size=size, unit="mm", order=order
    )
    return read_volume_mesh(out.mesh_path), topology


def face(topology: Topology, test) -> int:  # type: ignore[no-untyped-def]
    (tag,) = [f.tag for f in topology.faces if test(*(v * 1000 for v in f.centroid))]
    return tag


def q(value: float, unit: str) -> dict:
    return {"value": value, "unit": unit}


def vec(x: float, y: float, z: float, unit: str) -> dict:
    return {"x": q(x, unit), "y": q(y, unit), "z": q(z, unit)}


def bar_setup(topology: Topology, scale_a: float = 1.0, scale_b: float = 1.0) -> dict:
    start = face(topology, lambda x, y, z: abs(x) < 1e-6)
    end = face(topology, lambda x, y, z: abs(x - L) < 1e-6)
    top = face(topology, lambda x, y, z: abs(z - H) < 1e-6)
    return {
        "version": 1,
        "analysis": "linear_static",
        "geometryId": "load-case-check",
        "bodies": [{"tag": 1, "material": "steel"}],
        "materials": [
            {
                "id": "steel",
                "name": "Steel",
                "model": "isotropic_elastic",
                "youngsModulus": q(210, "GPa"),
                "poissonsRatio": 0.3,
                "density": q(7.85, "g/cm³"),
                "thermalExpansion": q(12, "µm/(m·K)"),
                "yieldStrength": q(250, "MPa"),
            }
        ],
        "supports": [{"id": "fixed", "type": "fixed", "name": "Wall", "faces": [start]}],
        "mesh": {"size": q(5, "mm")},
        "loads": [
            {
                "id": "a-pressure",
                "type": "pressure",
                "name": "Snow",
                "faces": [top],
                "magnitude": q(1.0 * scale_a, "MPa"),
            },
            {
                "id": "b-force",
                "type": "force",
                "name": "End load",
                "faces": [end],
                "x": q(0, "kN"),
                "y": q(0.5 * scale_b, "kN"),
                "z": q(-2.0 * scale_b, "kN"),
            },
            {
                "id": "b-weight",
                "type": "gravity",
                "name": "Weight",
                "x": q(0, "g"),
                "y": q(0, "g"),
                "z": q(-1.0 * scale_b, "g"),
            },
            {
                "id": "c-heat",
                "type": "temperature",
                "name": "Sun",
                "change": q(50, "K"),
            },
            {
                "id": "d-remote",
                "type": "remote",
                "name": "Bracket",
                "faces": [end],
                "point": vec(L + 30, 10, 40, "mm"),
                "force": vec(1.5, -1.0, 0.5, "kN"),
                "moment": vec(20, 0, -10, "N·m"),
            },
        ],
    }


LOAD_CASES = [
    {"id": "lc-a", "name": "Snow", "loads": ["a-pressure"]},
    {"id": "lc-b", "name": "End and weight", "loads": ["b-weight", "b-force"]},
    {"id": "lc-c", "name": "Sun", "loads": ["c-heat"]},
    {"id": "lc-d", "name": "Bracket", "loads": ["d-remote"]},
    {
        "id": "lc-all",
        "name": "All",
        "loads": ["a-pressure", "b-force", "b-weight", "c-heat", "d-remote"],
    },
]
COMBINATIONS = [
    {
        "id": "co-sum",
        "name": "Sum",
        "terms": [{"loadCase": c, "factor": 1} for c in ("lc-a", "lc-b", "lc-c", "lc-d")],
    },
    {
        "id": "co-ult",
        "name": "Ultimate",
        "terms": [{"loadCase": "lc-a", "factor": 1.35}, {"loadCase": "lc-b", "factor": 1.5}],
    },
]


def alone(setup: dict, loads: list[str]) -> dict:
    return {
        **{k: v for k, v in setup.items() if k not in ("loadCases", "combinations")},
        "loads": [load for load in setup["loads"] if load["id"] in loads],
    }


def solve_deck(setup: dict, mesh: VolumeMesh, work: Path) -> tuple[Path, float]:
    work.mkdir(parents=True)
    deck = work / "job.inp"
    deck.write_text(generate_deck(SimulationSpec.model_validate(setup), mesh))
    started = time.monotonic()
    run = run_calculix(deck, lambda line: None, threading.Event())
    took = time.monotonic() - started
    if run.returncode != 0 or run.errors():
        raise RuntimeError(f"CalculiX failed in {work}: {run.errors()}")
    return work, took


def single(setup: dict, mesh: VolumeMesh, work: Path):  # type: ignore[no-untyped-def]
    folder, took = solve_deck(setup, mesh, work)
    spec = SimulationSpec.model_validate(setup)
    fields, result = read_results(spec, mesh, folder / "job.frd", folder / "job.dat", "check")
    return fields, result, took


def difference(a: array | None, b: array | None) -> float:
    """The largest difference of two fields over the largest size of the second."""
    if a is None or b is None:
        return 0.0 if a is None and b is None else math.inf
    scale = max((abs(v) for v in b), default=0.0)
    gap = max((abs(x - y) for x, y in zip(a, b, strict=True)), default=0.0)
    return gap / scale if scale > 0.0 else gap


#: The fields that add up; the von Mises stress and the safety factor are derived from them.
FIELDS = ("displacement", "stress", "strain", "mechanical_strain")


def fields_gap(a, b) -> tuple[str, float]:  # type: ignore[no-untyped-def]
    gaps = {name: difference(getattr(a, name), getattr(b, name)) for name in FIELDS}
    name = max(gaps, key=gaps.__getitem__)
    return name, gaps[name]


def reactions_gap(a, b) -> float:  # type: ignore[no-untyped-def]
    """Reactions and loads of two summaries: the largest difference of a force over the second's
    force scale, and of a moment over its moment scale (its balance check's: the gross size of
    its loads' and reactions' nodal forces and moments), or over the largest force or moment where
    that is larger. A total that statics makes zero (a free temperature change's reaction) is
    round-off, so it is measured against what the nodes carry, not against itself."""
    forces, moments = [], []
    for x, y in zip(a.reactions or [], b.reactions or [], strict=True):
        forces += list(zip(x.force, y.force, strict=True))
        moments += list(zip(x.moment, y.moment, strict=True))
    for x, y in zip(a.loads or [], b.loads or [], strict=True):
        assert x.load_id == y.load_id
        forces += list(zip(x.force, y.force, strict=True))
    check = b.balance
    gaps = []
    for pairs, floor in ((forces, check.force_scale), (moments, check.moment_scale)):
        if pairs:
            scale = max(floor, *(abs(v) for _, v in pairs))
            gaps.append(max(abs(x - y) for x, y in pairs) / scale)
    return max(gaps)


def factor_gap(a, b) -> float:  # type: ignore[no-untyped-def]
    """The smallest safety factors of two summaries, their difference over the second's."""
    x, y = a.safety_factor.min.value, b.safety_factor.min.value
    return abs(x - y) / y


def load_cases(root: Path, order: int, size: float = 0.005) -> list[Row]:
    mesh, topology = prepare(root, order, size)
    base = bar_setup(topology)
    setup = {**base, "loadCases": LOAD_CASES, "combinations": COMBINATIONS}
    folder, took = solve_deck(setup, mesh, root / f"cases-p{order}")
    spec = SimulationSpec.model_validate(setup)
    sets = {
        s.id: s
        for s in read_result_sets(
            spec, mesh, folder / "job.frd", folder / "job.dat", "check", folder / "sets"
        )
    }
    rows: list[Row] = []
    tag = f"C3D{4 if order == 1 else 10}, {mesh.node_count} nodes"
    every = None
    for case in LOAD_CASES:
        fields, result, one = single(
            alone(setup, case["loads"]), mesh, root / f"{case['id']}-p{order}"
        )
        mine = sets[case["id"]]
        name, gap = fields_gap(mine.fields, fields)
        reaction = reactions_gap(mine.result, result)
        same = mine.result.model_dump(exclude_none=True) == result.model_dump(exclude_none=True)
        rows.append(
            (
                f"{tag}: load case {case['name']} = its loads alone",
                f"every field, reaction and load within the solver's repeat, {REPEAT:.0e}",
                f"fields {gap:.1e} ({name}), reactions and loads {reaction:.1e}; summary "
                + ("the same" if same else "not the same to the last digit"),
                gap <= REPEAT and reaction <= REPEAT,
            )
        )
        if case["id"] == "lc-all":
            every = (fields, result, one)
    assert every is not None
    total = sets["co-sum"]
    name, gap = fields_gap(total.fields, every[0])
    reaction = reactions_gap(total.result, every[1])
    factor = factor_gap(total.result, every[1])
    near = 4 * DIGITS + REPEAT
    rows.append(
        (
            f"{tag}: 1 A + 1 B + 1 C + 1 D = load case All",
            f"fields, reactions, loads and the smallest safety factor within {near:.0e}",
            f"fields {gap:.1e} ({name}), reactions and loads {reaction:.1e}, "
            f"safety factor {factor:.1e}",
            gap < near and reaction < near and factor < near,
        )
    )
    scaled, scaled_result, _ = single(
        alone(bar_setup(topology, 1.35, 1.5), ["a-pressure", "b-force", "b-weight"]),
        mesh,
        root / f"scaled-p{order}",
    )
    ultimate = sets["co-ult"]
    name, gap = fields_gap(ultimate.fields, scaled)
    reaction = reactions_gap(ultimate.result, scaled_result)
    points = ultimate.result.integration_points
    direct = scaled_result.integration_points
    assert points is not None and direct is not None
    point_gap = abs(points.von_mises.value - direct.von_mises.value) / direct.von_mises.value
    # The spread round the nodal peak (M21.15, ADR-315), measured round the combination's own
    # peak from its summed points, against the run's: a share, so compared as a difference.
    spread_gap = (
        abs(points.spread - direct.spread)
        if points.spread is not None and direct.spread is not None
        else float("inf")
    )
    factor = factor_gap(ultimate.result, scaled_result)
    near = (1.35 + 1.5) * DIGITS + REPEAT
    rows.append(
        (
            f"{tag}: 1.35 A + 1.5 B = a run of them so scaled",
            "fields, reactions, loads, the smallest safety factor, the largest von Mises at "
            f"the points and the spread round the peak within {near:.0e}, the same warning",
            f"fields {gap:.1e} ({name}), reactions and loads {reaction:.1e}, "
            f"safety factor {factor:.1e}, points {point_gap:.1e}, spread {spread_gap:.1e} "
            f"({points.spread if points.spread is not None else 'none'}), warned "
            f"{points.warned} and {direct.warned}",
            gap < near
            and reaction < near
            and factor < near
            and point_gap < near
            and spread_gap < near
            and points.warned == direct.warned,
        )
    )
    balance = ultimate.result.balance
    assert balance is not None
    rows.append(
        (
            f"{tag}: the combination's reactions balance its loads",
            "force and moment within 1e-4",
            f"{balance.force_ratio:.1e}, {balance.moment_ratio:.1e}",
            balance.force_ratio < 1e-4 and balance.moment_ratio < 1e-4,
        )
    )
    rows.append(
        (
            f"{tag}: time of the deck of five load cases",
            "about five runs or fewer",
            f"{took:.1f} s against {every[2]:.1f} s for one run",
            took < 6 * every[2] + 1.0,
        )
    )
    return rows


def moved(root: Path, order: int) -> list[Row]:
    """A load case of no load where a prescribed displacement moves the bar's end."""
    mesh, topology = prepare(root / "moved", order)
    base = bar_setup(topology)
    end = face(topology, lambda x, y, z: abs(x - L) < 1e-6)
    base["supports"].append(
        {
            "id": "lift",
            "type": "displacement",
            "name": "Lift",
            "faces": [end],
            "x": "free",
            "y": "free",
            "z": q(0.1, "mm"),
        }
    )
    base["loads"] = base["loads"][:1]
    setup = {
        **base,
        "loadCases": [
            {"id": "lc-a", "name": "Snow", "loads": ["a-pressure"]},
            {"id": "lc-0", "name": "Lift only", "loads": []},
        ],
    }
    folder, _ = solve_deck(setup, mesh, root / f"moved-p{order}")
    sets = list(
        read_result_sets(
            SimulationSpec.model_validate(setup),
            mesh,
            folder / "job.frd",
            folder / "job.dat",
            "check",
            folder / "sets",
        )
    )
    fields, result, _ = single(alone(setup, []), mesh, root / f"lift-p{order}")
    name, gap = fields_gap(sets[1].fields, fields)
    tag = f"C3D{4 if order == 1 else 10}"
    return [
        (
            f"{tag}: a load case of no load = the prescribed displacement alone",
            f"every field within the solver's repeat, {REPEAT:.0e}",
            f"largest gap {gap:.1e} ({name})",
            gap <= REPEAT,
        )
    ]


def fixtures(folder: Path) -> None:
    """The solved files of tests/fixtures/load-cases: the deck of ``folder``/setup.json (the deck
    snapshot load-cases-c3d10's setup, which the test holds equal to it) on two tetrahedra, and
    of each of its load cases alone, each solved, as <name>.inp, .frd and .dat."""
    from tests.deck_meshes import two_tets

    mesh = two_tets(order=2)
    setup = json.loads((folder / "setup.json").read_text())
    runs = {"cases": setup}
    for case in setup["loadCases"]:
        runs[case["id"]] = alone(setup, case["loads"])
    for name, one in runs.items():
        with tempfile.TemporaryDirectory() as work:
            solved, _ = solve_deck(one, mesh, Path(work) / "run")
            for suffix in ("inp", "frd", "dat"):
                (folder / f"{name}.{suffix}").write_bytes((solved / f"job.{suffix}").read_bytes())
    print(f"Wrote {len(runs)} runs' files into {folder}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--fixtures", type=Path, default=None)
    args = parser.parse_args()
    if args.fixtures is not None:
        fixtures(args.fixtures)
        return 0
    root = args.out or Path(tempfile.mkdtemp(prefix="load-case-check-"))
    root.mkdir(parents=True, exist_ok=True)
    rows: list[Row] = []
    for order in (1, 2):
        rows += load_cases(root / f"p{order}", order)
        rows += moved(root / f"p{order}", order)
    # A finer mesh, for the time of five steps against one run.
    rows += load_cases(root / "fine", 2, 0.002)
    print("| Check | Expected | Got | OK |\n| --- | --- | --- | --- |")
    for name, expected, got, ok in rows:
        print(f"| {name} | {expected} | {got} | {'yes' if ok else 'NO'} |")
    failed = sum(not ok for *_, ok in rows)
    print(f"\n{len(rows) - failed} of {len(rows)} checks pass. Files in {root}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
