# SPDX-License-Identifier: AGPL-3.0-or-later
"""M20.4a check: volume mesh version 3 gives the same deck as version 2 for every verification
case (ADR-212).

Script only, not part of the worker package or its tests (it meshes thirty models). Each case of
verification/cases is imported and meshed on its coarse tier as the mesh job does, with its spec
built as the harness builds it and the geometry's candidate bonds kept, as the API keeps them.
The mesher writes version 3; the same mesh is also written as version 2, both files are read back,
and the deck generated from each must be the same, byte for byte. The table goes to stdout.

    cd worker && uv run python spikes/volume_v3_check/check.py [--out DIR] [V-01 V-11 ...]

Needs Gmsh's system libraries; no solver. Exit status is non-zero if a deck differs.
"""

import argparse
import json
import subprocess
import sys
import tempfile
import time
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "verification"))

from harness.cases import build_spec, load_case, name_edges, name_faces  # noqa: E402

from clearfea_worker.deck import generate_deck  # noqa: E402
from clearfea_worker.geometry.importer import import_geometry  # noqa: E402
from clearfea_worker.meshing.mesher import LocalSize, mesh_geometry  # noqa: E402
from clearfea_worker.meshing.volume import read_volume_mesh, write_volume_mesh  # noqa: E402
from clearfea_worker.spec.geometry_schema import Topology  # noqa: E402
from clearfea_worker.spec.simulation_schema import SimulationSpec  # noqa: E402
from clearfea_worker.units import to_si  # noqa: E402


def check(folder: Path, work: Path) -> tuple[str, bool]:
    case = load_case(folder)
    work.mkdir(parents=True, exist_ok=True)
    step = work / "model.step"
    subprocess.run(
        [sys.executable, str(folder / "geometry.py"), str(step)], check=True, capture_output=True
    )
    import_geometry(step, work / "import", case.unit)
    raw = json.loads((work / "import" / "topology.json").read_text())
    topology = Topology.model_validate(raw)
    spec = build_spec(case, name_faces(case, raw), "check", "coarse", name_edges(case, raw))
    spec["bonds"] = [{"faces": b["faces"], "status": "detected"} for b in raw.get("bonds") or []]
    model = SimulationSpec.model_validate(spec)
    settings = model.mesh
    local = tuple(
        LocalSize(
            item.scope, tuple(item.tags), to_si(item.size.value, item.size.unit, "length"), ""
        )
        for item in settings.local or []
    )
    output = mesh_geometry(
        step,
        topology,
        work / "mesh",
        scaling=topology.scaling,
        size=to_si(settings.size.value, settings.size.unit, "length"),
        unit=settings.size.unit,
        order=settings.order or 2,
        local=local,
    )
    v3 = read_volume_mesh(output.mesh_path)
    if output.mesh_path.read_bytes()[4:8] != (3).to_bytes(4, "little"):
        raise SystemExit(f"{folder.name}: the mesher did not write version 3.")
    old = work / "mesh-v2.bin"
    write_volume_mesh(old, replace(v3, interfaces=()), version=2)
    deck_v2 = generate_deck(model, read_volume_mesh(old))
    deck_v3 = generate_deck(model, v3)
    interfaces = ", ".join(f"{i.faces[0]}-{i.faces[1]} ({i.finer})" for i in v3.interfaces)
    same = deck_v2 == deck_v3
    row = (
        f"| {case.id} | {v3.node_count:,} | {v3.element_count:,} | {interfaces or 'none'} "
        f"| {len(deck_v3):,} | {'yes' if same else 'NO'} |"
    )
    return row, same


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, help="keep the models, meshes and decks here")
    parser.add_argument("cases", nargs="*", help="case ids such as V-01 (default: every case)")
    args = parser.parse_args()
    out = args.out or Path(tempfile.mkdtemp(prefix="volume-v3-"))
    folders = [
        f
        for f in sorted((ROOT / "verification" / "cases").iterdir())
        if f.is_dir()
        and (not args.cases or f.name.split("-")[0] + "-" + f.name.split("-")[1] in args.cases)
    ]
    print("| Case | Nodes | Elements | Interfaces (finer face) | Deck characters | Same deck |")
    print("| --- | --- | --- | --- | --- | --- |")
    started, same = time.monotonic(), 0
    for folder in folders:
        row, ok = check(folder, out / folder.name)
        same += ok
        print(row, flush=True)
    print(
        f"\n{same} of {len(folders)} decks the same "
        f"({time.monotonic() - started:.0f} s); files in {out}"
    )
    return 0 if same == len(folders) else 1


if __name__ == "__main__":
    sys.exit(main())
