# SPDX-License-Identifier: AGPL-3.0-or-later
"""Mesh-size benchmark (M20.11, ADR-242; M24.39, ADR-412): how many elements and nodes the mesh
job makes of real models, against each body's volume, its faces and the thin gaps beside them and
the sizes the sizing set gives, so that the estimate card can give an element and node range before
Generate.

Script only, not part of the worker package or its tests. Every STEP file of the committed part
corpus (verification/corpus) that imports, and every file given with ``--also``, is meshed through
the mesh job's own path (``prep.meshing.mesh_preparation``) with the sizing set's defaults at
several finenesses, for both element orders, once with tetrahedra only and, where a body is
one-to-one sweepable, once with the Automatic method (hexahedra are second-order only, so the
Automatic rows are order 2). A mesh that fails, or does not finish within ``--limit`` seconds, is
left out with its reason. ``fit.py`` fits the rows into packages/spec/estimator.json's ``meshSize``
model.

    cd worker && uv run python benchmarks/solver/sizes.py [--out benchmarks/solver/sizes.json]
        [--fineness 1 3 5 7 9] [--only A01 H03 ...] [--also FILE ...] [--orders 1 2] [--limit 300]
    uv run python benchmarks/solver/sizes.py --join SHARD ... --out benchmarks/solver/sizes.json

The files given with ``--also`` are the outside files of ``verification/external`` (NIST's test
models and parts of the MFCAD set), fetched by ``python -m external`` and never committed; what is
kept of them here is measurements alone. ``--only`` with no name leaves the corpus out. The
committed file was measured in shards side by side and joined with ``--join``.

The file holds each model once (``parts``) and each mesh as a row (``runs``), one per line, in SI
units. A part has its ``source`` (corpus, nist or mfcad), its ``diagonalMetres``, its
``gapReachMetres`` (Topology.gapReach), its ``bodies`` (``volume`` and ``sweep`` class) and its
``faces``: each one's ``area``, ``perimeter`` (its edges' lengths), ``radius`` (cylinders, spheres
and tori), ``gap`` (TopologyFace.gap: the narrowest thin wall or slot beside it) and ``bodies``. A
run has ``maxSizeMetres`` (the largest element the fineness gives, its share of the diagonal),
``minSizeMetres``, ``curvatureAngle`` (degrees), ``growth``, ``elements``, ``nodes`` and, per body,
the ``element`` and ``elements`` the mesh job recorded and what ``proximity`` capture left out on it
to stay under the limit of elements for one body (null where it left out nothing).
"""

import argparse
import json
import shutil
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


def source_of(path: Path) -> str:
    """Where a file is from: the corpus, or the folder ``python -m external`` keeps it in."""
    if CORPUS in path.resolve().parents:
        return "corpus"
    return "nist" if path.name.startswith("nist") else "mfcad"


def part_row(path: Path, topology: Topology) -> dict[str, Any]:
    """The model as the size model sees it, from the topology its import wrote."""
    source = source_of(path)
    perimeters: dict[int, float] = {}
    for edge in topology.edges or []:
        for tag in set(edge.faces):
            perimeters[tag] = perimeters.get(tag, 0.0) + edge.length
    return {
        "part": f"{path.parent.name}/{path.name}" if source == "corpus" else path.name,
        "source": source,
        "diagonalMetres": topology.size,
        "gapReachMetres": topology.gap_reach,
        "bodies": [
            {
                "tag": b.tag,
                "volume": _short(b.volume),
                "sweep": str(b.sweep.class_) if b.sweep is not None else None,
            }
            for b in topology.bodies
        ],
        "faces": [
            {
                "area": _short(f.area),
                "perimeter": _short(perimeters.get(f.tag, 0.0)),
                "radius": _short(f.radius),
                "bend": _short(f.bend_radius),
                "gap": _short(f.gap),
                "bodies": list(f.bodies),
            }
            for f in topology.faces
        ],
    }


def _short(value: float | None) -> float | None:
    """Six significant digits: far more than the size model is good to."""
    return None if value is None else float(f"{value:.6g}")


def mesh_rows(
    path: Path, work: Path, finenesses: list[int], orders: list[int], limit: float
) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """The part's row and a row for each of its meshes; no part where the file does not import."""
    out = work / path.stem
    try:
        importing.import_geometry(path, out / "import", "mm")
    except Exception as error:  # a part that does not import is left out
        print(f"{path.name}: not imported ({error})", flush=True)
        return None, []
    topology = Topology.model_validate_json((out / "import" / "topology.json").read_bytes())
    part = part_row(path, topology)
    sweepable = any(body["sweep"] == "one_to_one" for body in part["bodies"])
    cases = [(order, f, "tetrahedra") for order in orders for f in finenesses]
    if sweepable and 2 in orders:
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
        finally:
            shutil.rmtree(folder, ignore_errors=True)
        seconds = time.monotonic() - start
        recorded = {b.tag: b for b in result.quality.bodies or []}
        bodies = []
        for body in topology.bodies:
            got = recorded.get(body.tag)
            proximity = got.proximity if got is not None else None
            bodies.append(
                {
                    "tag": body.tag,
                    "element": str(got.element) if got is not None else None,
                    "elements": got.elements if got is not None else None,
                    "proximity": str(proximity.code) if proximity is not None else None,
                }
            )
        print(
            f"{path.name} order {order} fineness {fineness} {method}: "
            f"{result.elements:,} elements, {result.nodes:,} nodes, {seconds:.1f} s",
            flush=True,
        )
        rows.append(
            {
                "part": part["part"],
                "order": order,
                "fineness": fineness,
                "method": method,
                "maxSizeMetres": sizes.max_size,
                "minSizeMetres": sizes.min_size,
                "curvatureAngle": sizes.curvature_angle,
                "growth": sizes.growth,
                "elements": result.elements,
                "nodes": result.nodes,
                "meshSeconds": round(seconds, 1),
                "bodies": bodies,
            }
        )
    return part, rows


def sizes_text(parts: list[dict[str, Any]], runs: list[dict[str, Any]]) -> str:
    """The file: its description and date, a part or a run a line, so a change shows by part."""

    def lines(rows: list[dict[str, Any]]) -> str:
        return ",\n  ".join(json.dumps(row, separators=(",", ":")) for row in rows)

    description = json.dumps(
        "Mesh-size benchmark of the committed part corpus and of outside parts (M20.11, M24.39). "
        "How it is measured: sizes.py."
    )
    date = datetime.now(UTC).date().isoformat()
    head = f'{{\n "description": {description},\n "date": "{date}",\n'
    return f'{head} "parts": [\n  {lines(parts)}\n ],\n "runs": [\n  {lines(runs)}\n ]\n}}\n'


def joined(files: list[Path]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The parts and runs of several files, in the order of their sources and names."""
    parts: dict[str, dict[str, Any]] = {}
    runs: dict[tuple[Any, ...], dict[str, Any]] = {}
    for path in files:
        read = json.loads(path.read_text())
        for part in read["parts"]:
            parts[part["part"]] = part
        for run in read["runs"]:
            runs[(run["part"], run["order"], run["method"], run["fineness"])] = run
    order = {"corpus": 0, "nist": 1, "mfcad": 2}
    kept = [
        part
        for part in sorted(parts.values(), key=lambda p: (order[p["source"]], p["part"]))
        if any(key[0] == part["part"] for key in runs)
    ]
    place = {part["part"]: at for at, part in enumerate(kept)}
    return kept, [
        runs[key]
        for key in sorted(runs, key=lambda k: (place[k[0]], k[1], k[2] != "tetrahedra", k[3]))
    ]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=SIZES)
    parser.add_argument("--fineness", type=int, nargs="*", default=[1, 3, 5, 7, 9])
    parser.add_argument("--orders", type=int, nargs="*", default=[1, 2])
    parser.add_argument("--only", nargs="*")
    parser.add_argument("--also", type=Path, nargs="*", default=[])
    parser.add_argument("--limit", type=float, default=300.0)
    parser.add_argument("--join", type=Path, nargs="*")
    args = parser.parse_args()
    if args.join:
        parts, runs = joined(args.join)
        args.out.write_text(sizes_text(parts, runs))
        print(f"wrote {len(runs)} meshes of {len(parts)} parts to {args.out}")
        return 0
    work = Path(tempfile.mkdtemp(prefix="mesh-sizes-"))
    parts, runs = [], []
    for path in [*([] if args.only == [] else corpus_files(args.only)), *args.also]:
        part, rows = mesh_rows(path, work, args.fineness, args.orders, args.limit)
        if part is None or not rows:
            continue
        parts.append(part)
        runs.extend(rows)
        # Written after every part, so a long run stopped part way keeps what it measured.
        args.out.write_text(sizes_text(parts, runs))
    print(f"wrote {len(runs)} meshes of {len(parts)} parts to {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
