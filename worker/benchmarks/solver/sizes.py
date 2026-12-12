# SPDX-License-Identifier: AGPL-3.0-or-later
"""M20.11 mesh-size benchmark (ADR-210 reading 11, ADR-242): how many elements and nodes the mesh
job makes of each body of the committed part corpus (verification/corpus), against the body's
volume and surface area and the largest element the sizing set gives, so that the estimate card
can give an element and node range before Generate.

Script only, not part of the worker package or its tests. Every STEP file of the corpus that
imports is meshed through the mesh job's own path (``prep.meshing.mesh_preparation``) with the
sizing set's defaults at several finenesses, for both element orders, once with tetrahedra only
and, where a body is one-to-one sweepable, once with the Automatic method (hexahedra are
second-order only, so the Automatic rows are order 2). A mesh that fails, or does not finish
within ``--limit`` seconds, is left out with its reason. ``fit.py`` fits the rows into
packages/spec/estimator.json's ``meshSize`` model.

    cd worker && uv run python benchmarks/solver/sizes.py [--out benchmarks/solver/sizes.json]
        [--fineness 1 3 5 7 9] [--only A01 H03 ...] [--limit 300]

The whole corpus takes about two hours on four cores; the committed file was measured in shards
(``--only``) whose files were joined. A file is written one row per line.

Rows are in SI units: ``maxSizeMetres`` is the largest element the fineness gives (its share of
the model's diagonal), ``bodies`` one entry per body with its ``volume`` (m^3), ``area`` (the
summed area of its faces, m^2), ``sweep`` (its sweep class), ``element`` and ``elements`` (as the
mesh job recorded them), ``faces`` each face's area, radius (cylinders, spheres and tori) and
bodies, ``curvatureAngle`` the curvature capture's angle in degrees, and ``elements`` and
``nodes`` the mesh's totals.
"""

import argparse
import json
import sys
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from clearfea_worker.meshing.mesher import MeshFailure
from clearfea_worker.prep import importing
from clearfea_worker.prep.meshing import mesh_preparation
from clearfea_worker.prep.sizing import Sizing, global_sizes
from clearfea_worker.prep.sweeping import Methods
from clearfea_worker.spec.geometry_schema import Topology

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CORPUS = ROOT / "verification" / "corpus"
SIZES = HERE / "sizes.json"

#: Corpus tiers left out: D, F and I are files made to fail or to need repair (dirty formats,
#: self-intersections, corrupt files, strip faces), and E's second versions repeat the first.
LEFT_OUT_TIERS = {"D", "F", "I"}


def corpus_files(only: list[str] | None) -> list[Path]:
    files = []
    for path in sorted(CORPUS.glob("*/*.step")):
        if path.parent.name in LEFT_OUT_TIERS or ".v2." in path.name:
            continue
        if only and not any(path.name.startswith(prefix) for prefix in only):
            continue
        files.append(path)
    return files


def body_areas(topology: Topology) -> dict[int, float]:
    areas = {b.tag: 0.0 for b in topology.bodies}
    for face in topology.faces:
        for tag in face.bodies:
            if tag in areas:
                areas[tag] += face.area
    return areas


def mesh_rows(path: Path, work: Path, finenesses: list[int], limit: float) -> list[dict[str, Any]]:
    out = work / path.stem
    try:
        importing.import_geometry(path, out / "import", "mm")
    except Exception as error:  # a part that does not import is left out
        print(f"{path.name}: not imported ({error})", flush=True)
        return []
    topology = Topology.model_validate_json((out / "import" / "topology.json").read_bytes())
    areas = body_areas(topology)
    sweeps = {
        b.tag: (str(b.sweep.class_) if b.sweep is not None else None) for b in topology.bodies
    }
    sweepable = any(value == "one_to_one" for value in sweeps.values())
    cases = [(order, f, "tetrahedra") for order in (1, 2) for f in finenesses]
    if sweepable:
        cases += [(2, f, "automatic") for f in finenesses]
    rows = []
    for order, fineness, method in cases:
        sizing = Sizing(fineness=fineness)
        sizes = global_sizes(sizing, None, order, topology.size)
        folder = out / f"o{order}-f{fineness}-{method}"
        deadline = time.monotonic() + limit
        start = time.monotonic()
        try:
            result = mesh_preparation(
                path,
                topology,
                folder,
                scaling=topology.scaling,
                size=None,
                unit="mm",
                order=order,
                sizing=sizing,
                methods=Methods(automatic=method == "automatic"),
                stopped=lambda d=deadline: time.monotonic() > d,
            ).result
        except MeshFailure as error:
            print(f"{path.name} {order} {fineness} {method}: {error.cause}", flush=True)
            continue
        except Exception as error:  # a stop at the limit or a platform fault
            print(f"{path.name} {order} {fineness} {method}: {type(error).__name__}", flush=True)
            continue
        seconds = time.monotonic() - start
        recorded = {b.tag: b for b in result.quality.bodies or []}
        bodies = []
        for body in topology.bodies:
            got = recorded.get(body.tag)
            bodies.append(
                {
                    "tag": body.tag,
                    "volume": body.volume,
                    "area": areas[body.tag],
                    "sweep": sweeps[body.tag],
                    "element": str(got.element) if got is not None else None,
                    "elements": got.elements if got is not None else None,
                }
            )
        row = {
            "part": f"{path.parent.name}/{path.name}",
            "order": order,
            "fineness": fineness,
            "method": method,
            "diagonalMetres": topology.size,
            "maxSizeMetres": sizes.max_size,
            "curvatureAngle": sizes.curvature_angle,
            "elements": result.elements,
            "nodes": result.nodes,
            "meshSeconds": round(seconds, 1),
            "bodies": bodies,
            "faces": [
                {"area": f.area, "radius": f.radius, "bodies": list(f.bodies)}
                for f in topology.faces
            ],
        }
        print(
            f"{path.name} order {order} fineness {fineness} {method}: "
            f"{result.elements:,} elements, {result.nodes:,} nodes, {seconds:.1f} s",
            flush=True,
        )
        rows.append(row)
    return rows


def rows_text(rows: list[dict[str, Any]]) -> str:
    """The file: its description and date, then one row per line, so a change shows by part."""
    lines = ",\n  ".join(json.dumps(row, separators=(",", ":")) for row in rows)
    description = json.dumps(
        "Mesh-size benchmark of the committed part corpus (M20.11). How it is measured: sizes.py."
    )
    date = datetime.now(UTC).date().isoformat()
    head = f'{{\n "description": {description},\n "date": "{date}",\n "runs": [\n  '
    return f"{head}{lines}\n ]\n}}\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=SIZES)
    parser.add_argument("--fineness", type=int, nargs="*", default=[1, 3, 5, 7, 9])
    parser.add_argument("--only", nargs="*")
    parser.add_argument("--limit", type=float, default=300.0)
    args = parser.parse_args()
    work = Path(tempfile.mkdtemp(prefix="mesh-sizes-"))
    rows: list[dict[str, Any]] = []
    for path in corpus_files(args.only):
        rows.extend(mesh_rows(path, work, args.fineness, args.limit))
        # Written after every part, so a long run stopped part way keeps what it measured.
        args.out.write_text(rows_text(rows))
    print(f"wrote {len(rows)} rows to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
