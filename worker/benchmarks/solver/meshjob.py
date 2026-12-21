# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine's mesh job measured for its memory (M23.3b): wall time and peak memory of the mesh
job's own path (``prep.meshing.mesh_preparation``: the engine's mesh worker and ClearFEA's two
children, M20.4b) on the M2.11 block at a size in millimetres and an element order.

Script only, not part of the worker package or its tests. Each case runs in a fresh process; the
job's peak is that process's own peak resident memory added to the largest peak of the children
it started (the children run one after the other, so the two never add up to more), which is
what a Light slot's memory holds the job container to, less the page cache. The host benchmark
(M23.4a) measures a mesh job's time in the Light slot but not its memory (the slot reports no
peak for a mesh job), so the memory law of `fit.py`'s mesh model is fitted on these rows and its
time law on the host's (ADR-381).

    cd worker && uv run python benchmarks/solver/meshjob.py --out DIR 3.0:2 1.5:1 ...
        [--results benchmarks/solver/mesh.json]

Each argument is a size in millimetres and an element order (``-hex`` after the size sweeps the
block into 20-node hexahedra). Rows are added to the results file with ``"key": "engine"``,
replacing a row of the same size, method and order. A case the engine refuses is kept with its
status ``refused`` and the job's words.
"""

import argparse
import json
import resource
import shutil
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bench  # noqa: E402  (the M2.11 script beside this one: the block, the machine)

KEY = "engine"


def parse(case: str) -> tuple[float, int, str]:
    size, order = case.split(":")
    method = "tetrahedra"
    if size.endswith("-hex"):
        size, method = size[: -len("-hex")], "hexahedra"
    return float(size), int(order), method


def mesh_one(root: Path, case: str) -> dict[str, object]:
    from clearfea_worker.prep import importing
    from clearfea_worker.prep.meshing import MeshFailure, mesh_preparation
    from clearfea_worker.prep.sweeping import Methods
    from clearfea_worker.spec.geometry_schema import Topology

    size, order, method = parse(case)
    step = root / "block.step"
    if not step.exists():
        bench.write_block(step)
    folder = root / "block-import"
    if not (folder / "topology.json").exists():
        importing.import_geometry(step, folder, "mm")
    topology = Topology.model_validate_json((folder / "topology.json").read_bytes())
    out = root / f"mesh-{case.replace(':', '-o')}"
    shutil.rmtree(out, ignore_errors=True)
    row: dict[str, object] = {
        "key": KEY,
        "model": "block",
        "method": method,
        "sizeMillimetres": size,
        "meshSizeMetres": size / 1000,
        "order": order,
    }
    start = time.monotonic()
    try:
        made = mesh_preparation(
            step,
            topology,
            out,
            scaling=topology.scaling,
            size=size / 1000,
            unit="mm",
            order=order,
            methods=Methods(automatic=True) if method == "hexahedra" else None,
        )
        row |= {"elements": made.result.elements, "nodes": made.result.nodes, "status": "ok"}
    except MeshFailure as failure:
        row |= {"elements": None, "nodes": None, "status": "refused", "problem": str(failure)[:300]}
    row["meshSeconds"] = round(time.monotonic() - start, 1)
    own = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024
    children = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss * 1024
    row |= {
        "peakMemoryBytes": own + children,
        "processPeakMemoryBytes": own,
        "childPeakMemoryBytes": children,
        "machine": bench.machine(),
        "date": datetime.now(UTC).strftime("%Y-%m-%d"),
    }
    shutil.rmtree(out, ignore_errors=True)
    return row


def same(a: dict[str, object], b: dict[str, object]) -> bool:
    fields = ("key", "sizeMillimetres", "method", "order")
    return all(a.get(f) == b.get(f) for f in fields) and "benchmark" not in a


def save_row(path: Path, row: dict[str, object]) -> None:
    data = json.loads(path.read_text())
    runs = [r for r in data["runs"] if not same(r, row)]
    # A host benchmark's rows stay last, in its run's order (test_host_benchmark_rows.py).
    hosts = [r for r in runs if "benchmark" in r]
    data["runs"] = [r for r in runs if "benchmark" not in r] + [row] + hosts
    path.write_text(json.dumps(data, indent=2) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--results", type=Path, default=HERE / "mesh.json")
    parser.add_argument("--one", help=argparse.SUPPRESS)
    parser.add_argument("cases", nargs="*", help="SIZE_MM:ORDER, for example 3.0:2 or 3.0-hex:2")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.one:
        print(json.dumps(mesh_one(args.out, args.one)), flush=True)
        return 0
    for case in args.cases:
        # A fresh process per mesh, so its peak memory is this mesh's.
        found = subprocess.run(
            [sys.executable, __file__, "--out", str(args.out), "--one", case],
            check=True,
            capture_output=True,
            text=True,
        )
        row = json.loads(found.stdout.strip().splitlines()[-1])
        save_row(args.results, row)
        print(
            f"{case}: {row['status']}, {row['elements']} elements in {row['meshSeconds']} s, "
            f"{int(row['peakMemoryBytes']) / 2**30:.2f} GiB",
            flush=True,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
