# SPDX-License-Identifier: AGPL-3.0-or-later
"""M20.4c check: a mesh made with each control of the sizing set on a project model, and the
element count it changes (ADR-226).

Script only, not part of the worker package or its tests. The bracket example (an angle bracket
with a 6 mm fillet and four 11 mm bolt holes in a 10 mm plate) and the two-body bonded assembly
are imported and meshed through the mesh job's own path (`prep.meshing.mesh_preparation`), once
as the example's setup is today (no sizing set) and once per control, each beside the sizing set's
defaults (fineness 5, Mechanical, quadratic). The table goes to stdout and, as JSON, to --out.

    cd worker && uv run python spikes/sizing_check/check.py [--out DIR] [--only NAME ...]

Needs Gmsh's system libraries; no solver. Exit status is non-zero if a mesh fails.
"""

import argparse
import json
import math
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from clearfea_worker.meshing.mesher import LocalSize
from clearfea_worker.meshing.volume import read_volume_mesh
from clearfea_worker.prep import importing
from clearfea_worker.prep.meshing import mesh_preparation
from clearfea_worker.prep.sizing import Divisions, Gap, Region, Sizing
from clearfea_worker.spec.geometry_schema import Topology

ROOT = Path(__file__).resolve().parents[3]
SAMPLES = ROOT / "packages" / "spec" / "samples"
MM = 1e-3


@dataclass
class Model:
    name: str
    step: Path
    topology: Topology


@dataclass
class Row:
    name: str
    what: str
    kwargs: dict[str, Any] = field(default_factory=dict)
    model: str = "bracket"


def imported(name: str, work: Path) -> Model:
    folder = SAMPLES / name
    step = work / f"{name}.step"
    subprocess.run(
        [sys.executable, str(folder / "geometry.py"), str(step)], check=True, capture_output=True
    )
    importing.import_geometry(step, work / f"{name}-import", "mm")
    topology = Topology.model_validate_json(
        (work / f"{name}-import" / "topology.json").read_bytes()
    )
    return Model(name, step, topology)


def faces_where(topology: Topology, test: Any) -> tuple[int, ...]:
    return tuple(f.tag for f in topology.faces if test(f))


def rows(bracket: Topology, pair: Topology) -> list[Row]:
    holes = faces_where(
        bracket, lambda f: f.type == "cylinder" and abs(f.area - math.pi * 11 * MM * 10 * MM) < 1e-6
    )
    fillet = faces_where(bracket, lambda f: f.type == "cylinder" and f.tag not in holes)
    # The base's top and bottom faces: planes at y = 10 mm and y = 0 under the base.
    top = faces_where(
        bracket,
        lambda f: f.type == "plane"
        and abs(f.bbox[1] - 10 * MM) < 1e-6
        and abs(f.bbox[4] - 10 * MM) < 1e-6,
    )
    bottom = faces_where(
        bracket,
        lambda f: f.type == "plane" and abs(f.bbox[4]) < 1e-6 and f.bbox[3] - f.bbox[0] > 0.1,
    )
    hole_edges = tuple(e.tag for e in bracket.edges or [] if set(e.faces) & set(holes[:1]))
    long_edge = tuple(
        e.tag for e in bracket.edges or [] if abs(e.length - 0.120) < 1e-6 and abs(e.bbox[1]) < 1e-6
    )[:1]
    sizing = Sizing()
    defaults = {"size": None, "sizing": sizing}
    hole = LocalSize("faces", holes, 1 * MM, "1 mm")
    return [
        Row(
            "today",
            "the example's setup: 5 mm, 2 mm on the holes, no sizing set",
            {"size": 5 * MM, "local": (LocalSize("faces", holes, 2 * MM, "2 mm"),)},
        ),
        Row("today 5 mm", "5 mm alone, no sizing set", {"size": 5 * MM}),
        Row(
            "custom 5 mm",
            "5 mm as a custom maximum with the sizing set's defaults",
            {"size": 5 * MM, "sizing": sizing},
        ),
        Row("fineness 1", "fineness 1", {"size": None, "sizing": Sizing(fineness=1)}),
        Row("fineness 5", "fineness 5 (the defaults)", defaults),
        Row("fineness 10", "fineness 10", {"size": None, "sizing": Sizing(fineness=10)}),
        Row(
            "fineness 1 alone",
            "fineness 1, proximity off",
            {"size": None, "sizing": Sizing(fineness=1, proximity=False)},
        ),
        Row(
            "fineness 5 alone",
            "fineness 5, proximity off",
            {"size": None, "sizing": Sizing(proximity=False)},
        ),
        Row(
            "fineness 10 alone",
            "fineness 10, proximity off",
            {"size": None, "sizing": Sizing(fineness=10, proximity=False)},
        ),
        Row(
            "nonlinear",
            "the Nonlinear preset",
            {"size": None, "sizing": Sizing(preset="nonlinear")},
        ),
        Row(
            "custom min",
            "custom: minimum 2 mm",
            {"size": None, "sizing": Sizing(preset="custom", min_size=2 * MM)},
        ),
        Row(
            "custom angle",
            "custom: curvature angle 15 deg",
            {"size": None, "sizing": Sizing(preset="custom", curvature_angle=15.0)},
        ),
        Row(
            "custom growth",
            "custom: growth 1.2",
            {"size": None, "sizing": Sizing(preset="custom", growth=1.2)},
        ),
        Row(
            "no curvature",
            "curvature capture off",
            {"size": None, "sizing": Sizing(curvature=False)},
        ),
        Row(
            "no proximity",
            "proximity capture off",
            {"size": None, "sizing": Sizing(proximity=False)},
        ),
        Row(
            "cells across 5",
            "proximity, 5 across",
            {"size": None, "sizing": Sizing(cells_across=5)},
        ),
        Row(
            "frontal",
            "volume algorithm frontal",
            {"size": None, "sizing": Sizing(algorithm="frontal")},
        ),
        Row("hxt", "volume algorithm HXT", {"size": None, "sizing": Sizing(algorithm="hxt")}),
        Row("local soft", "1 mm soft on the holes", {**defaults, "local": (hole,)}),
        Row(
            "local soft growth",
            "1 mm soft on the holes, custom growth 1.2",
            {"size": None, "sizing": Sizing(preset="custom", growth=1.2), "local": (hole,)},
        ),
        Row(
            "local hard",
            "4 mm hard on the holes (coarser than curvature makes them)",
            {**defaults, "local": (LocalSize("faces", holes, 4 * MM, "4 mm", hard=True),)},
        ),
        Row(
            "local soft 4",
            "4 mm soft on the holes",
            {**defaults, "local": (LocalSize("faces", holes, 4 * MM, "4 mm"),)},
        ),
        Row(
            "edge",
            "0.5 mm on one hole's edges",
            {**defaults, "local": (LocalSize("edges", hole_edges, 0.5 * MM, "0.5 mm"),)},
        ),
        Row(
            "vertex",
            "0.5 mm at the base's far corner",
            {
                **defaults,
                "local": (
                    LocalSize("vertices", (), 0.5 * MM, "0.5 mm", points=((0.120, 0.0, -0.040),)),
                ),
            },
        ),
        Row(
            "fillet",
            "1 mm soft on the fillet",
            {**defaults, "local": (LocalSize("faces", fillet, 1 * MM, "1 mm"),)},
        ),
        Row(
            "divisions",
            "60 divisions on a 120 mm edge",
            {**defaults, "divisions": (Divisions(long_edge, 60),)},
        ),
        Row(
            "sphere",
            "sphere of 15 mm around a hole, 1 mm",
            {
                **defaults,
                "regions": (Region("sphere", (0.050, 0.005, 0.020), 1 * MM, radius=0.015),),
            },
        ),
        Row(
            "box",
            "box 30 x 20 x 80 mm at the fillet, 1.5 mm",
            {
                **defaults,
                "regions": (
                    Region("box", (0.015, 0.015, 0.0), 1.5 * MM, extents=(0.030, 0.030, 0.080)),
                ),
            },
        ),
        Row(
            "gap",
            "gap refinement, base top and bottom, 6 across",
            {**defaults, "gaps": (Gap((min(top[0], bottom[0]), max(top[0], bottom[0])), 6),)},
        ),
        Row(
            "pair today",
            "bonded pair as the example sets it (no sizing set)",
            {"size": 5 * MM},
            "bonded-assembly",
        ),
        Row(
            "pair body",
            "bonded pair, fineness 5, 2 mm on body 1",
            {**defaults, "local": (LocalSize("bodies", (1,), 2 * MM, "2 mm"),)},
            "bonded-assembly",
        ),
        Row("pair fineness", "bonded pair, fineness 5", defaults, "bonded-assembly"),
    ]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path)
    parser.add_argument("--only", nargs="*")
    args = parser.parse_args()
    work = Path(tempfile.mkdtemp(prefix="sizing-check-"))
    models = {name: imported(name, work) for name in ("bracket", "bonded-assembly")}
    table = rows(models["bracket"].topology, models["bonded-assembly"].topology)
    if args.only:
        table = [r for r in table if r.name in args.only]
    results: list[dict[str, Any]] = []
    failed = False
    print("| Mesh | Settings | Elements | Nodes | Seconds | Shape min |")
    print("|---|---|---:|---:|---:|---:|")
    for row in table:
        model = models[row.model]
        kwargs: dict[str, Any] = {"local": (), **row.kwargs}
        out = work / row.name.replace(" ", "-")
        start = time.time()
        try:
            output = mesh_preparation(
                model.step,
                model.topology,
                out,
                scaling=model.topology.scaling,
                unit="mm",
                order=2,
                **kwargs,
            )
        except Exception as error:  # reported in the table
            failed = True
            print(f"| {row.name} | {row.what} | failed: {error} | | | |", flush=True)
            results.append({"name": row.name, "what": row.what, "error": str(error)})
            continue
        seconds = time.time() - start
        mesh = read_volume_mesh(output.mesh_path)
        result = output.result
        print(
            f"| {row.name} | {row.what} | {result.elements:,} | {result.nodes:,} | {seconds:.1f} | "
            f"{result.quality.shape_min:.3f} |",
            flush=True,
        )
        results.append(
            {
                "name": row.name,
                "what": row.what,
                "elements": result.elements,
                "nodes": result.nodes,
                "seconds": round(seconds, 1),
                "shapeMin": result.quality.shape_min,
                "faces": {str(k): len(v) for k, v in mesh.faces.items()},
            }
        )
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
        (args.out / "sizing.json").write_text(json.dumps(results, indent=1))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
