# SPDX-License-Identifier: AGPL-3.0-or-later
"""M16.4 spike, report only: does the browser's face numbering match Gmsh's on every test model?

ADR-117 keeps loads and supports on the faces of the server's Gmsh import, because a second
OpenCASCADE build may number faces differently. This spike measures it. For every model the
project's tests build (the verification cases, the acceptance models, the browser tests' models
and the tutorial plate), it writes the STEP file with the model's own
script, imports it with the worker's importer (the faces the setup uses, topology.json) and reads
it with the browser's preview reader (occt-import-js 0.0.23, browser_faces.mjs), then compares:

- the face counts;
- "same number": browser face k is Gmsh face k, matched by centroid within 1 % of the model's
  size and area within 5 % (the browser's tessellation of a curved face is coarse: its chords
  pull the centroid in and make the area smaller);
- "one to one": each browser face matches exactly one Gmsh face by the same test, whatever its
  number, so a table could carry picks from one numbering to the other.

    cd worker && uv run python spikes/face_numbering/spike.py [--out DIR]

Needs Node and `pnpm install` (for occt-import-js in apps/web) and Gmsh's system libraries. The
result table is printed and, with --out, written to DIR/results.md and DIR/results.json.
"""

import argparse
import json
import math
import subprocess
import sys
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path

from clearfea_worker.geometry.importer import import_geometry

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
#: Centroids match within this fraction of the model's size; areas within AREA. Loose enough for
#: the browser's coarse tessellation of a curved face, whose chords pull its centroid and area in.
CENTROID = 1e-2
AREA = 0.05


def models() -> list[tuple[str, list[str]]]:
    """Each test model: its name and the command, run from the repository root with OUT.step
    appended, that writes it."""
    out: list[tuple[str, list[str]]] = []
    for folder in sorted((ROOT / "verification" / "cases").iterdir()):
        if (folder / "geometry.py").exists():
            out.append((folder.name, [str(folder / "geometry.py")]))
    for folder in sorted((ROOT / "verification" / "acceptance").iterdir()):
        if (folder / "geometry.py").exists():
            out.append((folder.name, [str(folder / "geometry.py")]))
    for name in ("block", "assembly"):
        out.append((f"e2e {name}", [str(ROOT / "apps" / "web" / "e2e" / f"{name}.py")]))
    out.append(("tutorial plate", [str(ROOT / "docs" / "tutorial" / "plate_with_hole.py")]))
    return out


@dataclass
class Row:
    model: str
    gmsh_faces: int
    browser_faces: int
    same_number: int  # browser faces k that are Gmsh face k
    one_to_one: bool  # every browser face matches exactly one Gmsh face, none twice
    note: str = ""


def _close(b: dict, g: dict, size: float) -> bool:
    d = math.dist(b["centroid"], g["centroid"])
    return d <= CENTROID * size and abs(b["area"] - g["area"]) <= AREA * g["area"]


def compare(name: str, topology: dict, browser: dict) -> Row:
    gmsh_faces = sorted(topology["faces"], key=lambda f: f["tag"])
    faces = browser["faces"]
    if not browser["success"]:
        return Row(name, len(gmsh_faces), 0, 0, False, "the browser could not read the file")
    lo, hi = topology["bbox"][:3], topology["bbox"][3:]
    size = math.dist(lo, hi)
    # Each browser face's nearest Gmsh face by centroid among those close in centroid and area;
    # ties (coincident faces of two bonded bodies) are listed.
    nearest: list[list[int]] = []
    for b in faces:
        close = [g for g in gmsh_faces if _close(b, g, size)]
        if not close:
            nearest.append([])
            continue
        best = min(math.dist(b["centroid"], g["centroid"]) for g in close)
        nearest.append(
            [
                g["tag"]
                for g in close
                if math.dist(b["centroid"], g["centroid"]) <= best + 1e-9 * size
            ]
        )
    same = sum(
        1
        for k, b in enumerate(faces)
        if k < len(gmsh_faces) and gmsh_faces[k]["tag"] == k + 1 and _close(b, gmsh_faces[k], size)
    )
    single = [tags[0] for tags in nearest if len(tags) == 1]
    one_to_one = (
        len(faces) == len(gmsh_faces)
        and all(len(tags) == 1 for tags in nearest)
        and len(set(single)) == len(single)
    )
    notes = []
    if missing := sum(1 for tags in nearest if not tags):
        notes.append(f"{missing} browser faces match no Gmsh face")
    if tied := sum(1 for tags in nearest if len(tags) > 1):
        notes.append(f"{tied} browser faces lie on two coincident Gmsh faces (a bonded interface)")
    if len(set(single)) < len(single):
        notes.append("two browser faces are nearest to the same Gmsh face")
    return Row(name, len(gmsh_faces), len(faces), same, one_to_one, "; ".join(notes))


def run(out: Path | None) -> list[Row]:
    rows = []
    with tempfile.TemporaryDirectory() as tmp:
        for name, command in models():
            step = Path(tmp) / f"{name.replace(' ', '-')}.step"
            subprocess.run([sys.executable, *command, str(step)], cwd=ROOT, check=True)
            imported = import_geometry(step, Path(tmp) / name.replace(" ", "-"), None)
            topology = json.loads(imported.topology_path.read_text())
            reply = subprocess.run(
                ["node", str(HERE / "browser_faces.mjs"), str(step)],
                check=True,
                capture_output=True,
                text=True,
            )
            browser = json.loads(reply.stdout.strip().splitlines()[-1])
            row = compare(name, topology, browser)
            rows.append(row)
            print(row, flush=True)
    table = [
        "| Model | Gmsh faces | Browser faces | Same number | One to one | Note |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    table += [
        f"| {r.model} | {r.gmsh_faces} | {r.browser_faces} | {r.same_number} | "
        f"{'yes' if r.one_to_one else 'no'} | {r.note} |"
        for r in rows
    ]
    print("\n".join(table))
    if out is not None:
        out.mkdir(parents=True, exist_ok=True)
        (out / "results.md").write_text("\n".join(table) + "\n")
        (out / "results.json").write_text(json.dumps([asdict(r) for r in rows], indent=2) + "\n")
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=None)
    run(parser.parse_args().out)
