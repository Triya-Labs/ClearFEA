# SPDX-License-Identifier: AGPL-3.0-or-later
"""M20.50 job-step benchmark of 20-node hexahedra (ADR-292): the solver's peak memory and the
solve job's time on hexahedral and mixed meshes, beside tetrahedral meshes measured the same way
on the same machine, so that what a hexahedral node costs the solver is a measured ratio, not an
assumed one.

Script only, not part of the worker package or its tests. Each mesh is made through the mesh
job's own path (``prep.meshing.mesh_preparation``) at a given element size, in a process of its
own, and solved in another, with the solve job's steps as ``steps.py`` runs them (deck, CalculiX
with the worker's solver environment on one thread, results), so the peak memory of the solve
process's children is CalculiX's alone. The ``ccx`` on PATH must be the worker image's build;
run it in the worker image (``docker run ... clearfea-worker``) with the solve lane's memory.

    cd worker && uv run python benchmarks/solver/hexsteps.py --out DIR --solver pastix \\
        block-hex:3.0 block-tet:4.0 split:3.0 shaft-hex:2.5 ...

One solver per call (``--solver``: pastix, spooles, iterative_cholesky or iterative_scaling);
``--analysis modal --modes N`` solves a modal run instead (SPOOLES only, as the worker does).
Every solver needs tetrahedral block meshes (``block-tet``) beside its hexahedral ones, since
``fit.py`` times each hexahedral row against them.

A case is MODEL-METHOD:SIZE in millimetres. The models:

- ``block``: the M2.11 block of ``steps.py`` (100 x 100 x 50 mm, held at x = 0, 10 MPa on
  x = 100 mm), one body; ``-hex`` meshes it with the Automatic method (a one-to-one sweep into
  20-node hexahedra), ``-tet`` with 10-node tetrahedra.
- ``split``: the same block cut at x = 50 mm into two touching bodies, bonded, the first swept
  into hexahedra and the second meshed with tetrahedra: a mixed mesh with a bond.
- ``shaft``: a round bar, 40 mm across and 200 mm long, held at one end and pressed on the
  other, one body swept along its length (``-hex``) or meshed with tetrahedra (``-tet``): a
  slender part, where a direct solver's factor grows more slowly than in the block.

Rows go to ``hexsteps.json`` (``--results``), one per case, solver, analysis and number of modes,
replacing a row of the same. A solve that runs out of the container's memory or crashes is kept
as a row with its ``status`` (``out_of_memory``, ``crashed``) and its peak, which ``fit.py``
leaves out of the weights and its test holds the limits against. Besides the counts, each row
has the nodes of the hexahedral and tetrahedral bodies and the nonzero 3 x 3 blocks of the
stiffness matrix (each node pair that shares an element, and each node with itself), the
measures ``fit.py`` compares the solver's memory with.
"""

import argparse
import json
import math
import resource
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bench  # noqa: E402  (the M2.11 script beside this one: the block, its spec, the machine)

RESULTS = HERE / "hexsteps.json"
#: Steel's density for the modal runs, kg/m³ (as steps.py).
DENSITY = 7850.0
#: The shaft: diameter and length, millimetres.
SHAFT = (40.0, 200.0)


def write_model(model: str, path: Path) -> None:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        occ = gmsh.model.occ
        if model == "block":
            occ.addBox(0, 0, 0, *bench.BLOCK)
        elif model == "split":
            length, width, height = bench.BLOCK
            occ.addBox(0, 0, 0, length / 2, width, height)
            occ.addBox(length / 2, 0, 0, length / 2, width, height)
        elif model == "shaft":
            diameter, length = SHAFT
            occ.addCylinder(0, 0, 0, length, 0, 0, diameter / 2)
        else:
            raise SystemExit(f"no model called {model}")
        occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()


def end_faces(topology: Any, length_m: float) -> tuple[list[int], list[int]]:
    """The faces at x = 0 (held) and at x = length (pressed), by their centroids."""
    held = [f.tag for f in topology.faces if math.isclose(f.centroid[0], 0.0, abs_tol=1e-9)]
    pressed = [f.tag for f in topology.faces if math.isclose(f.centroid[0], length_m, abs_tol=1e-9)]
    return held, pressed


def parse(case: str) -> tuple[str, str, float]:
    name, size = case.split(":")
    model, method = name.split("-") if "-" in name else (name, "mixed")
    return model, method, float(size)


def prepared(root: Path, model: str) -> tuple[Path, Any]:
    from clearfea_worker.prep import importing
    from clearfea_worker.spec.geometry_schema import Topology

    step = root / f"{model}.step"
    if not step.exists():
        write_model(model, step)
    folder = root / f"{model}-import"
    if not (folder / "topology.json").exists():
        importing.import_geometry(step, folder, "mm")
    return step, Topology.model_validate_json((folder / "topology.json").read_bytes())


def mesh_one(root: Path, case: str) -> None:
    """Meshes a case into its folder (a process of its own, so the mesh job's children do not
    count in the solve's peak memory)."""
    from clearfea_worker.prep.meshing import mesh_preparation
    from clearfea_worker.prep.sweeping import BodyChoice, Methods

    model, method, size = parse(case)
    step, topology = prepared(root, model)
    if method == "hex":
        methods = Methods(automatic=True)
    elif method == "mixed":
        methods = Methods(
            automatic=False,
            bodies=(
                BodyChoice(tags=(1,), method="swept"),
                BodyChoice(tags=(2,), method="tetrahedra"),
            ),
        )
    else:
        methods = None
    folder = root / case.replace(":", "-")
    start = time.monotonic()
    out = mesh_preparation(
        step,
        topology,
        folder,
        scaling=topology.scaling,
        size=size / 1000,
        unit="mm",
        order=2,
        methods=methods,
    )
    (folder / "mesh-result.json").write_text(
        json.dumps(
            {
                "result": out.result.model_dump(mode="json", by_alias=True),
                "meshSeconds": round(time.monotonic() - start, 1),
            }
        )
    )


def matrix_blocks(mesh: Any) -> int:
    """The nonzero 3 x 3 blocks of the stiffness matrix: the node pairs that share an element,
    both ways, and each node with itself."""
    import numpy as np

    from clearfea_worker.deck.elements import Cells

    cells = Cells(mesh)
    pairs = []
    for tag in mesh.bodies:
        nodes = np.asarray(cells.body_nodes(tag), dtype=np.int64)
        per = mesh.element_type(tag).nodes
        if nodes.size == 0:
            continue
        table = nodes.reshape(-1, per)
        i, j = np.triu_indices(per, k=1)
        a, b = table[:, i].ravel(), table[:, j].ravel()
        low, high = np.minimum(a, b), np.maximum(a, b)
        pairs.append(low * mesh.node_count + high)
    unique = np.unique(np.concatenate(pairs)).size if pairs else 0
    return int(2 * unique + mesh.node_count)


def solve_one(
    root: Path, case: str, solver: str, analysis: str = "linear_static", modes: int = 10
) -> dict[str, object]:
    from clearfea_worker.deck import generate_deck
    from clearfea_worker.deck.constraints import body_nodes
    from clearfea_worker.meshing.volume import read_volume_mesh
    from clearfea_worker.results import read_results, write_viewer_files
    from clearfea_worker.solver import run_calculix
    from clearfea_worker.spec.simulation_schema import SimulationSpec
    from clearfea_worker.versions import calculix_version

    model, method, size = parse(case)
    _, topology = prepared(root, model)
    folder = root / case.replace(":", "-")
    meshed = json.loads((folder / "mesh-result.json").read_text())
    length = (SHAFT[1] if model == "shaft" else bench.BLOCK[0]) / 1000
    held, pressed = end_faces(topology, length)
    spec = bench.spec(held[0], pressed[0], size).model_dump(mode="json", by_alias=True)
    spec["supports"][0]["faces"] = held
    spec["loads"][0]["faces"] = pressed
    spec["bodies"] = [{"tag": b.tag, "material": "steel"} for b in topology.bodies]
    spec["bonds"] = [
        {"faces": [b.faces[0], b.faces[1]], "status": "detected"} for b in topology.bonds or []
    ]
    spec["solver"] = solver
    if analysis == "modal":
        spec["analysis"] = "modal"
        spec["modes"] = modes
        spec["loads"] = []
        spec["materials"][0]["density"] = {"value": DENSITY, "unit": "kg/m³"}
    spec = SimulationSpec.model_validate(spec)

    seconds: dict[str, float] = {}

    def timed(name: str, step):  # type: ignore[no-untyped-def]
        start = time.monotonic()
        value = step()
        seconds[name] = round(time.monotonic() - start, 2)
        return value

    mesh = timed("readMesh", lambda: read_volume_mesh(folder / "mesh.bin"))
    deck_text = timed("deck", lambda: generate_deck(spec, mesh))
    work = folder / f"solve-{solver}"
    work.mkdir(exist_ok=True)
    deck = work / "job.inp"
    timed("writeDeck", lambda: deck.write_text(deck_text, encoding="utf-8"))
    run = timed("solver", lambda: run_calculix(deck, lambda _text: None, threading.Event()))
    peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss * 1024
    hexahedral = [t for t in mesh.bodies if mesh.element_type(t).shape == "hexahedron"]
    tetrahedral = [t for t in mesh.bodies if t not in hexahedral]
    row: dict[str, object] = {
        "case": case,
        "model": model,
        "method": method,
        "sizeMillimetres": size,
        "solver": solver,
        **({"analysis": "modal", "modes": modes} if analysis == "modal" else {}),
        "elements": mesh.element_count,
        "nodes": mesh.node_count,
        "hexahedra": sum(mesh.bodies[t][1] for t in hexahedral),
        "hexahedralNodes": len(body_nodes(mesh, hexahedral)),
        "tetrahedralNodes": len(body_nodes(mesh, tetrahedral)),
        "matrixBlocks": matrix_blocks(mesh),
        "bonds": len(spec.bonds or []),
        "meshSeconds": meshed["meshSeconds"],
        "ccxVersion": calculix_version(),
        "machine": bench.machine(),
        "date": datetime.now(UTC).strftime("%Y-%m-%d"),
    }
    if run.returncode != 0 or run.errors():
        row.update(
            {
                "status": "out_of_memory"
                if run.out_of_memory
                else "crashed"
                if run.crashed
                else "failed",
                "returncode": run.returncode,
                "error": "\n".join(run.errors())[-400:],
                "solverSeconds": seconds["solver"],
                "peakMemoryBytes": peak,
            }
        )
        return row
    frd, dat = work / "job.frd", work / "job.dat"
    fields, _ = timed(
        "readResults", lambda: read_results(spec, mesh, frd, dat, calculix_version() or "")
    )
    timed("viewerFiles", lambda: write_viewer_files(mesh, fields, work))
    for path in (frd, dat):
        path.unlink()
    row.update(
        {
            "status": "ok",
            "stepSeconds": seconds,
            "jobSeconds": round(sum(seconds.values()), 2),
            "peakMemoryBytes": peak,
        }
    )
    return row


def save_row(path: Path, row: dict[str, object]) -> None:
    data = (
        json.loads(path.read_text())
        if path.exists()
        else {
            "description": (
                "Job-step benchmark of 20-node hexahedra beside tetrahedra on one machine "
                "(M20.50, ADR-292). How it is measured: hexsteps.py."
            ),
            "runs": [],
        }
    )

    def key(r: dict[str, object]) -> tuple[object, ...]:
        return (r["case"], r["solver"], r.get("analysis", "linear_static"), r.get("modes", 0))

    data["runs"] = [r for r in data["runs"] if key(r) != key(row)]
    data["runs"].append(row)
    data["runs"].sort(
        key=lambda r: (
            r.get("analysis", "linear_static") != "linear_static",
            r["solver"],
            r.get("modes", 0),
            r["model"],
            r["method"],
            r["nodes"],
        )
    )
    path.write_text(json.dumps(data, indent=1) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--results", type=Path, default=RESULTS)
    parser.add_argument(
        "--solver",
        default="pastix",
        choices=("pastix", "spooles", "iterative_cholesky", "iterative_scaling"),
    )
    parser.add_argument("--analysis", default="linear_static", choices=("linear_static", "modal"))
    parser.add_argument("--modes", type=int, default=10, help="modes of a modal run")
    parser.add_argument("--mesh", help=argparse.SUPPRESS)
    parser.add_argument("--one", help=argparse.SUPPRESS)
    parser.add_argument("cases", nargs="*", help="MODEL-METHOD:SIZE, for example block-hex:3")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.mesh:
        mesh_one(args.out, args.mesh)
        return 0
    if args.one:
        row = solve_one(args.out, args.one, args.solver, args.analysis, args.modes)
        print(json.dumps(row), flush=True)
        return 0
    for case in args.cases:
        folder = args.out / case.replace(":", "-")
        if not (folder / "mesh-result.json").exists():
            subprocess.run(
                [sys.executable, __file__, "--out", str(args.out), "--mesh", case], check=True
            )
        found = subprocess.run(
            [
                sys.executable,
                __file__,
                "--out",
                str(args.out),
                "--solver",
                args.solver,
                "--analysis",
                args.analysis,
                "--modes",
                str(args.modes),
                "--one",
                case,
            ],
            capture_output=True,
            text=True,
        )
        if found.returncode != 0:
            print(f"{args.solver} {case}: the benchmark failed\n{found.stderr[-2000:]}", flush=True)
            continue
        row = json.loads(found.stdout.strip().splitlines()[-1])
        save_row(args.results, row)
        what = f"modal ({args.modes} modes) " if args.analysis == "modal" else ""
        print(
            f"{what}{args.solver} {case}: {row['status']}, {row['elements']:,} elements "
            f"({row['hexahedra']:,} hexahedra), {row['nodes']:,} nodes, "
            f"{row['matrixBlocks']:,} blocks, job {row.get('jobSeconds')} s, "
            f"solver peak {row['peakMemoryBytes'] / 2**30:.2f} GiB",
            flush=True,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
