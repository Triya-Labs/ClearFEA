# SPDX-License-Identifier: AGPL-3.0-or-later
"""OpenCASCADE's own read of a file from outside the project, and the file's record (M20.19).

    cd verification && uv run --project ../worker --locked python -m external.measure FILE

An outside file has no truth in closed form (ADR-239 item 6). What it is held to is
OpenCASCADE's own read of it: the file read by OpenCASCADE's STEP reader with nothing of
ClearFEA's between, which converts the file's own length unit to millimetres itself, and its
solids measured as the generator of the families measures the parts it builds
(`families.generate.measured`). The read does not lean on ClearFEA's reading of the unit line,
so a unit read wrongly by the import shows as a volume that is off.

Each file is read in a process of its own with a time limit, since a reader can stop or never
end on a file it was not written for: `read` says then why there is no read, and the file has
no truth (its import is then held to ending in a refusal that names its cause, or to a mesh).
The reads are kept beside the files (`truth.json`, by SHA-256), so a second run does not make
them again.
"""

import json
import math
import subprocess
import sys
from pathlib import Path
from typing import Any

from . import fetch

#: Seconds OpenCASCADE's read of one file may take.
READ_LIMIT_S = 120
#: OpenCASCADE reads a STEP file into millimetres.
MM = 1e-3
TRUTH = "truth.json"
SOURCE = "OpenCASCADE's own read of the file"
#: The mesh's volume against OpenCASCADE's, as a part with curved faces of the families is held.
TOLERANCE = 5e-3


def measure(path: Path) -> dict[str, Any]:
    """OpenCASCADE's read of the STEP file at ``path``, in metres: the bodies with their own
    faces and edges counted, the volume, the centre, the size and each body."""
    from families.generate import _quiet, measured, session

    with session() as gmsh:
        gmsh.model.add("read")
        with _quiet():
            gmsh.model.occ.importShapes(str(path))
        gmsh.model.occ.synchronize()
        built, size = measured(gmsh)
    assert built.volume is not None and built.centre is not None
    return {
        "bodies": built.bodies,
        "faces": built.faces,
        "edges": built.edges,
        "volume": built.volume * MM**3,
        "centre": [value * MM for value in built.centre],
        "size": size * MM,
        "solids": [
            {"volume": s.volume * MM**3, "centre": [value * MM for value in s.centre]}
            for s in built.solids
        ],
        "source": SOURCE,
    }


def read(path: Path, limit_s: float = READ_LIMIT_S) -> dict[str, Any]:
    """``{"truth": ...}`` from a process of its own, or ``{"truth": None, "why": ...}`` when
    OpenCASCADE finds no solid with a volume in the file, stops on it or passes the limit."""
    command = [sys.executable, "-m", "external.measure", str(path.resolve())]
    try:
        done = subprocess.run(  # noqa: S603 - our own module, on a file whose hash was checked
            command,
            cwd=Path(__file__).resolve().parents[1],
            capture_output=True,
            text=True,
            timeout=limit_s,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {"truth": None, "why": f"OpenCASCADE's read did not end in {limit_s:.0f} s"}
    if done.returncode == 0:
        return {"truth": json.loads(done.stdout.strip().splitlines()[-1])}
    if done.returncode < 0:
        return {
            "truth": None,
            "why": f"OpenCASCADE's reader stopped on the file (signal {-done.returncode})",
        }
    lines = [line for line in done.stderr.strip().splitlines() if line.strip()]
    why = lines[-1].strip() if lines else f"the read ended with status {done.returncode}"
    return {"truth": None, "why": why[:300]}


def records(folder: Path, only: list[str] | None = None) -> list[dict[str, Any]]:
    """The record of every listed file under ``folder``, as the generator of the families
    writes a part's: its place, its SHA-256 (checked here against the list, so that no file
    but the listed one is ever run), OpenCASCADE's read of it as its truth, and what any file
    must do. ``only`` narrows to sources or files by the id's start."""
    try:
        reads = json.loads((folder / TRUTH).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        reads = {}
    out = []
    for listed in fetch.sources()["sources"]:
        for index, entry in enumerate(listed["files"]):
            name = fetch.file_id(listed["id"], entry["path"])
            if only and not any(name == o or name.startswith(f"{o}-") for o in only):
                continue
            relative = Path(listed["id"]) / fetch.local_name(entry["path"])
            path = folder / relative
            if not path.exists():
                raise fetch.CheckFailed(f"{path} is not there: run `python -m external` first.")
            fetch.checked(str(relative), path.read_bytes(), entry)
            if entry["sha256"] not in reads:
                reads[entry["sha256"]] = read(path)
                (folder / TRUTH).write_text(json.dumps(reads, indent=1) + "\n", encoding="utf-8")
            found = reads[entry["sha256"]]
            out.append(
                {
                    "id": name,
                    "family": listed["id"],
                    "sweep": group(listed["id"], entry["path"]),
                    "step": fetch.local_name(entry["path"]),
                    "index": index,
                    "source": listed["name"],
                    "path": entry["path"],
                    "file": relative.as_posix(),
                    "sha256": entry["sha256"],
                    "bytes": entry["bytes"],
                    "confirmed": None,
                    "tolerance": TOLERANCE,
                    "run": {},
                    "expect": {"outcome": "any file", "stage": "", "cause": "", "shows": ""},
                    "truth": found["truth"],
                    "no_truth": found.get("why", ""),
                }
            )
    return out


def group(source_id: str, path: str) -> str:
    """The group a file is shown under: for the NIST archive, what the file holds beside the
    geometry (its folder, or its application protocol)."""
    if source_id != "nist":
        return source_id
    if "geometry only" in path:
        return "nist-ap203-geometry"
    if "AP203 with PMI" in path:
        return "nist-ap203-pmi"
    return "nist-ap242-faceted" if path.endswith("-tg.stp") else "nist-ap242"


def main(argv: list[str] | None = None) -> int:
    (path,) = argv if argv is not None else sys.argv[1:]
    found = measure(Path(path))
    if not all(math.isfinite(v) for v in (found["volume"], found["size"], *found["centre"])):
        raise ValueError("OpenCASCADE's measure of the file is not a number")
    print(json.dumps(found))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
