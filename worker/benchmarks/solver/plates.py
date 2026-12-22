# SPDX-License-Identifier: AGPL-3.0-or-later
"""M23.3d benchmark of stacked thin plates (ADR-387): the solver's peak memory on stacks of plates
one element thick, and on nested tubes of the same thickness, bonded, sharing their faces or loose,
for a linear static run of one or several load cases, a thermal stress or a steady thermal run, so
that what joined bodies cost a direct solver beside a slender single one is measured.

Script only, not part of the worker package or its tests. Each mesh is made through the mesh job's
own path (``prep.meshing.mesh_preparation``) in a process of its own, and solved in another by
PaStiX on a Standard slot's threads (``run_calculix``), whose own peak is kept
(``peak_memory_bytes``, as a run's usage records it). Memory only: solves may run side by side
(``--jobs``), so no time is kept. The ``ccx`` on PATH must be the worker image's build; run it in
the worker image (from ``worker/``, after ``make worker-image``)::

    docker run --rm --user root --network none -v DIR:/out -v $PWD/benchmarks/solver:/bench \\
        --entrypoint python clearfea-worker /bench/plates.py --out /out --jobs 2 \\
        static:bonded-12x1x60:3.4 thermal_stress:bonded-12x1x60:3.4 static:loose-12x1x60:3.4 ...

A case is ANALYSIS:JOIN-COUNTxTHICKNESSxWIDTH:SIZE, lengths in millimetres: COUNT square plates of
WIDTH and THICKNESS on each other, meshed with 10-node tetrahedra of SIZE, every plate held at
x = 0 and pressed at x = WIDTH. JOIN is ``bonded`` (every pair tied, as the import finds them),
``shared`` (one share-topology group: common nodes and no bond) or ``loose`` (every bond removed,
each plate on its own support). ``tubesCOUNTxTHICKNESSxLENGTH`` in place of the plates is COUNT
tubes about the x axis, each outside the one before from a bore of 20 mm radius, held and pressed at
their ends. A thermal stress run adds a heat flux at x = WIDTH and convection at x = 0, and a steady
thermal run has those two alone. ``staticN`` solves N load cases, 2 to 10: the pressure and two
forces along y and z on the same faces, alone and together.

Rows go to ``plates.json`` (``--results``), one per case, replacing a row of the same; ``fit.py``
holds the memory terms of bonded and slender parts and of several load cases to them.
"""

import argparse
import json
import math
import re
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bench  # noqa: E402  (the M2.11 script beside this one: its spec and the machine)

RESULTS = HERE / "plates.json"
#: PaStiX's threads in a Standard slot (fit.py's STANDARD_THREADS, ADR-378).
THREADS = 2
ANALYSES = {
    "static": "linear_static",
    "thermal_stress": "thermal_stress",
    "steady_thermal": "steady_thermal",
}
JOINS = ("bonded", "shared", "loose")
#: The inside radius of the innermost tube, mm.
BORE = 20.0
#: The loads of each load case of a ``staticN`` run, taken in turn: the pressure and the two forces.
CASE_LOADS = (
    ("pressure-1",),
    ("force-y",),
    ("force-z",),
    ("pressure-1", "force-y"),
    ("pressure-1", "force-z"),
    ("force-y", "force-z"),
    ("pressure-1", "force-y", "force-z"),
)


@dataclass(frozen=True)
class Case:
    """A case's name, read; lengths in millimetres."""

    analysis: str
    load_cases: int
    join: str
    shape: str
    count: int
    thickness: float
    width: float
    size: float

    def solids(self) -> list[tuple[list[float], float]]:
        """Each body's centre and volume, SI, in the order ``write_stack`` draws them."""
        if self.shape == "tubes":
            rings = [BORE + i * self.thickness for i in range(self.count)]
            return [
                (
                    [self.width / 2000, 0.0, 0.0],
                    math.pi * ((r + self.thickness) ** 2 - r**2) * self.width * 1e-9,
                )
                for r in rings
            ]
        return [
            (
                [self.width / 2000, self.width / 2000, (i + 0.5) * self.thickness / 1000],
                self.width * self.width * self.thickness * 1e-9,
            )
            for i in range(self.count)
        ]


def parse(case: str) -> Case:
    found = re.fullmatch(
        r"(static|thermal_stress|steady_thermal)(\d*):(\w+)-(tubes)?(\d+)x([\d.]+)x([\d.]+):([\d.]+)",
        case,
    )
    if found is None:
        raise SystemExit(f"no case called {case}")
    analysis, cases, join, tubes, count, thickness, width, size = found.groups()
    load_cases = int(cases or 1)
    if join not in JOINS or load_cases > 10 or (load_cases > 1 and analysis != "static"):
        raise SystemExit(f"no case called {case}")
    return Case(
        ANALYSES[analysis],
        load_cases,
        join,
        tubes or "plates",
        int(count),
        float(thickness),
        float(width),
        float(size),
    )


def mesh_folder(root: Path, case: str) -> Path:
    """A case's mesh folder: bonded and loose plates are one model and one mesh."""
    _, name, size = case.split(":")
    join, stack = name.split("-")
    return root / f"{'shared' if join == 'shared' else 'apart'}-{stack}-{size}"


def write_stack(path: Path, case: Case) -> None:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ, t, w = gmsh.model.occ, case.thickness, case.width
        for i in range(case.count):
            if case.shape == "tubes":
                inside = BORE + i * t
                outer = occ.addCylinder(0, 0, 0, w, 0, 0, inside + t)
                occ.cut([(3, outer)], [(3, occ.addCylinder(0, 0, 0, w, 0, 0, inside))])
            else:
                occ.addBox(0, 0, i * t, w, w, t)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()


def share_recipe(case: Case) -> dict[str, Any]:
    """One share-topology group of every body."""
    group = [
        {"tag": tag, "fingerprint": {"centre": centre, "size": size, "type": "solid"}}
        for tag, (centre, size) in enumerate(case.solids(), start=1)
    ]
    return {"version": 1, "steps": [{"id": "share-1", "kind": "share_topology", "groups": [group]}]}


def mesh_one(root: Path, case: str) -> None:
    """Imports and meshes a case into its folder (a process of its own)."""
    from clearfea_worker.prep import importing, preparing
    from clearfea_worker.prep.meshing import mesh_preparation
    from clearfea_worker.spec.geometry_schema import Topology

    stack = parse(case)
    folder = mesh_folder(root, case)
    folder.mkdir(parents=True, exist_ok=True)
    model = folder / "stack.step"
    write_stack(model, stack)
    if stack.join == "shared":
        made = preparing.prepare_geometry(model, folder / "model", None, share_recipe(stack))
        assert made.model_path is not None
        model = made.model_path
    else:
        importing.import_geometry(model, folder / "model", "mm")
    topology = Topology.model_validate_json((folder / "model" / "topology.json").read_bytes())
    mesh_preparation(
        model,
        topology,
        folder / "mesh",
        prepared=stack.join == "shared",
        scaling=topology.scaling,
        size=stack.size / 1000,
        unit="mm",
        order=2,
    )


def stack_spec(topology: Any, case: Case) -> Any:
    from clearfea_worker.spec.simulation_schema import SimulationSpec

    def end(x: float) -> list[int]:
        return [f.tag for f in topology.faces if math.isclose(f.centroid[0], x, abs_tol=1e-9)]

    analysis = case.analysis
    held, pressed = end(0.0), end(case.width / 1000)
    spec = bench.spec(held[0], pressed[0], case.size).model_dump(mode="json", by_alias=True)
    spec["supports"][0]["faces"] = held
    spec["loads"][0]["faces"] = pressed
    spec["bodies"] = [{"tag": b.tag, "material": "steel"} for b in topology.bodies]
    status = "removed" if case.join == "loose" else "detected"
    spec["bonds"] = [
        {"faces": [b.faces[0], b.faces[1]], "status": status} for b in topology.bonds or []
    ]
    spec["solver"] = "pastix"
    if case.load_cases > 1:
        newtons = [{"value": value, "unit": "N"} for value in (0, 500)]
        for axis in ("y", "z"):
            parts = {along: newtons[along == axis] for along in ("x", "y", "z")}
            name = f"force-{axis}"
            spec["loads"].append(
                {"id": name, "type": "force", "name": name, "faces": pressed, **parts}
            )
        spec["loadCases"] = [
            {
                "id": f"case-{i + 1}",
                "name": f"Case {i + 1}",
                "loads": list(CASE_LOADS[i % len(CASE_LOADS)]),
            }
            for i in range(case.load_cases)
        ]
        if case.load_cases == 2:  # every load is in some case
            spec["loadCases"][1]["loads"] = ["force-y", "force-z"]
    if analysis != "linear_static":
        spec["analysis"] = analysis
        spec["materials"][0]["thermalConductivity"] = {"value": 50, "unit": "W/(m·K)"}
        heat = [
            {
                "id": "flux-1",
                "type": "heat_flux",
                "name": "Heat flux",
                "faces": pressed,
                "flux": {"value": 2500, "unit": "W/m²"},
            },
            {
                "id": "air-1",
                "type": "convection",
                "name": "Convection",
                "faces": held,
                "coefficient": {"value": 10, "unit": "W/(m²·K)"},
                "ambientTemperature": {"value": 25, "unit": "°C"},
            },
        ]
        if analysis == "thermal_stress":
            spec["stressFreeTemperature"] = {"value": 20, "unit": "°C"}
            spec["materials"][0]["thermalExpansion"] = {"value": 12, "unit": "µm/(m·K)"}
            spec["loads"] += heat
        else:
            spec["supports"] = []
            spec["loads"] = heat
    return SimulationSpec.model_validate(spec)


def solve_one(root: Path, case: str) -> dict[str, object]:
    from clearfea_worker.deck import generate_deck
    from clearfea_worker.deck.constraints import body_nodes
    from clearfea_worker.meshing.volume import read_volume_mesh
    from clearfea_worker.solver import run_calculix
    from clearfea_worker.spec.geometry_schema import Topology
    from clearfea_worker.versions import calculix_version

    stack = parse(case)
    folder = mesh_folder(root, case)
    topology = Topology.model_validate_json((folder / "model" / "topology.json").read_bytes())
    mesh = read_volume_mesh(folder / "mesh" / "mesh.bin")
    spec = stack_spec(topology, stack)
    text = generate_deck(spec, mesh)
    work = root / f"solve-{case.replace(':', '-')}"
    work.mkdir(exist_ok=True)
    deck = work / "job.inp"
    deck.write_text(text, encoding="utf-8")
    run = run_calculix(
        deck, lambda _text: None, threading.Event(), solver="pastix", threads=THREADS
    )
    errors = run.errors()
    for path in work.iterdir():
        path.unlink()
    largest = max(mesh.bodies, key=lambda tag: len(body_nodes(mesh, [tag])))
    bonds = sum(bond.status != "removed" for bond in spec.bonds or [])
    row: dict[str, object] = {
        "case": case,
        "analysis": stack.analysis,
        **({"loadCases": stack.load_cases} if stack.load_cases > 1 else {}),
        "join": stack.join,
        **({"shape": stack.shape} if stack.shape != "plates" else {}),
        "plates": stack.count,
        "thicknessMillimetres": stack.thickness,
        "widthMillimetres": stack.width,
        "sizeMillimetres": stack.size,
        "solver": "pastix",
        "threads": THREADS,
        "order": 2,
        "elements": mesh.element_count,
        "nodes": mesh.node_count,
        "largestBody": {
            "nodes": len(body_nodes(mesh, [largest])),
            "elements": mesh.bodies[largest][1],
        },
        "bonds": bonds,
        "peakMemoryBytes": run.peak_memory_bytes,
        "ccxVersion": calculix_version(),
        "machine": bench.machine(),
        "date": datetime.now(UTC).strftime("%Y-%m-%d"),
    }
    if run.returncode == 0 and not errors:
        return {**row, "status": "ok"}
    status = "out_of_memory" if run.out_of_memory else "crashed" if run.crashed else "failed"
    return {**row, "status": status, "error": "\n".join(errors)[-400:]}


def save_row(path: Path, row: dict[str, object]) -> None:
    data = (
        json.loads(path.read_text())
        if path.exists()
        else {
            "description": (
                "PaStiX's peak memory on stacks of thin plates, bonded, sharing faces or loose "
                "(M23.3d, ADR-387). How it is measured: plates.py."
            ),
            "runs": [],
        }
    )
    data["runs"] = [r for r in data["runs"] if r["case"] != row["case"]] + [row]
    data["runs"].sort(
        key=lambda r: (
            r["analysis"],
            r.get("loadCases", 1),
            r["join"],
            r.get("shape", "plates"),
            r["plates"],
            r["thicknessMillimetres"],
            r["widthMillimetres"],
            r["nodes"],
        )
    )
    path.write_text(json.dumps(data, indent=1) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--results", type=Path, default=RESULTS)
    parser.add_argument("--jobs", type=int, default=1, help="cases side by side")
    parser.add_argument("--mesh", help=argparse.SUPPRESS)
    parser.add_argument("--one", help=argparse.SUPPRESS)
    parser.add_argument("cases", nargs="*", help="for example static:bonded-12x1x60:3.4")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.mesh:
        mesh_one(args.out, args.mesh)
        return 0
    if args.one:
        print(json.dumps(solve_one(args.out, args.one)), flush=True)
        return 0
    for case in args.cases:
        parse(case)

    def child(flag: str, case: str) -> subprocess.CompletedProcess[str]:
        command = [sys.executable, __file__, "--out", str(args.out), flag, case]
        return subprocess.run(command, capture_output=True, text=True)

    failed = 0
    with ThreadPoolExecutor(args.jobs) as pool:
        # One mesh a folder, made once before anything is solved on it.
        wanted = {mesh_folder(args.out, case): case for case in args.cases}
        unmade = [c for folder, c in wanted.items() if not (folder / "mesh" / "mesh.bin").exists()]
        for case, made in zip(unmade, pool.map(lambda c: child("--mesh", c), unmade), strict=True):
            if made.returncode != 0:
                print(f"{case}: the mesh failed\n{made.stderr[-1500:]}", flush=True)
        for case, found in zip(
            args.cases, pool.map(lambda c: child("--one", c), args.cases), strict=True
        ):
            if found.returncode != 0:
                print(f"{case}: the benchmark failed\n{found.stderr[-1500:]}", flush=True)
                failed += 1
                continue
            row = json.loads(found.stdout.strip().splitlines()[-1])
            save_row(args.results, row)
            print(
                f"{case}: {row['status']}, {row['elements']:,} elements, {row['nodes']:,} nodes, "
                f"{row['bonds']} bonds, solver peak "
                f"{(row['peakMemoryBytes'] or 0) / 2**30:.2f} GiB",
                flush=True,
            )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
