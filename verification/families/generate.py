# SPDX-License-Identifier: AGPL-3.0-or-later
"""The generator: writes each part's STEP file and its truth (M20.18a, ADR-239 item 1).

    cd verification && uv run --project ../worker --locked python -m families \
        [--set quick|standard|full] [--out DIR] [--check] [wall small-pin-10mm ...]

Every part is built with Gmsh's OpenCASCADE kernel on one thread and written with a header that
does not depend on the clock, so the same recipes write the same files, byte for byte; --check
writes the set twice and compares. Nothing written is committed: the recipes are.

Each part's truth is held to OpenCASCADE's own measure of the part as built, and again of the
written file read back: the counts of bodies, faces and edges exactly, the volume within 1e-7
and the centre within 1e-7 of the part's size. A difference stops the generator; it is never
taken into the truth.
Where a recipe has no closed form, OpenCASCADE's volume and centre are the truth, marked so.
The truth is in metres, as the import must report the part: at the unit the file declares, or
the unit confirmed at import where the part has one.
"""

import argparse
import hashlib
import json
import math
import os
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Any

from .parts import SETS, Built, Part, Truth
from .recipes import all_parts
from .stepfile import UNIT_LINES, factor, normalise

#: The truth against OpenCASCADE's measure of the part as built.
VOLUME_TOLERANCE = 1e-7
CENTRE_TOLERANCE = 1e-7
MANIFEST = "truth.json"
CLOSED_FORM = "closed form"
OPENCASCADE = "OpenCASCADE at generation"


class TruthError(AssertionError):
    """A recipe's truth is not what OpenCASCADE measures on the part it built."""


@contextmanager
def _quiet() -> Iterator[None]:
    """OpenCASCADE's STEP writer prints to file descriptor 1 whatever Gmsh is told."""
    sys.stdout.flush()
    saved, null = os.dup(1), os.open(os.devnull, os.O_WRONLY)
    os.dup2(null, 1)
    try:
        yield
    finally:
        os.dup2(saved, 1)
        os.close(null)
        os.close(saved)


@contextmanager
def session() -> Iterator[Any]:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setNumber("General.Verbosity", 1)
        gmsh.option.setNumber("General.NumThreads", 1)
        gmsh.option.setNumber("Geometry.OCCParallel", 0)
        yield gmsh
    finally:
        gmsh.finalize()


def _solids_only(gmsh: Any) -> None:
    """Removes what a recipe left beside its solid (a profile's wire, a tool's point), so the
    file holds the part and nothing else."""
    solids = gmsh.model.getEntities(3)
    kept = set(solids) | set(
        gmsh.model.getBoundary(solids, combined=False, oriented=False, recursive=False)
    )
    for dim in (2, 1):
        below = gmsh.model.getBoundary(
            [e for e in kept if e[0] == dim], combined=False, oriented=False, recursive=False
        )
        kept |= set(below)
    stray = [e for dim in (2, 1, 0) for e in gmsh.model.getEntities(dim) if e not in kept]
    if stray:
        gmsh.model.occ.remove(stray)
        gmsh.model.occ.synchronize()


def measured(gmsh: Any) -> tuple[Built, float]:
    """OpenCASCADE's measure of the open model, in the file's unit, and the model's size."""
    occ = gmsh.model.occ
    solids = [tag for _, tag in gmsh.model.getEntities(3)]
    box = gmsh.model.getBoundingBox(-1, -1)
    size = math.dist(box[:3], box[3:])
    volume = sum(occ.getMass(3, tag) for tag in solids)
    if not volume > 0:
        raise TruthError(f"{gmsh.model.getCurrent()}: no solid with a volume")
    centre = [0.0, 0.0, 0.0]
    for tag in solids:
        mass = occ.getMass(3, tag)
        for axis, value in enumerate(occ.getCenterOfMass(3, tag)):
            centre[axis] += mass * value / volume
    built = Built(
        volume,
        (centre[0], centre[1], centre[2]),
        len(solids),
        len(gmsh.model.getEntities(2)),
        len(gmsh.model.getEntities(1)),
    )
    return built, size


def check(part: Part, said: Built, found: Built, size: float) -> list[str]:
    """Where the recipe's truth and OpenCASCADE's measure differ."""
    problems = []
    for name in ("bodies", "faces", "edges"):
        if getattr(said, name) != getattr(found, name):
            problems.append(f"{name}: the recipe says {getattr(said, name)}, the part has ")
            problems[-1] += str(getattr(found, name))
    if said.volume is not None and found.volume is not None:
        if abs(said.volume - found.volume) > VOLUME_TOLERANCE * abs(said.volume):
            problems.append(f"volume: the recipe says {said.volume!r}, the part has ")
            problems[-1] += repr(found.volume)
    if said.centre is not None and found.centre is not None:
        if math.dist(said.centre, found.centre) > CENTRE_TOLERANCE * size:
            problems.append(f"centre: the recipe says {said.centre}, the part has {found.centre}")
    return [f"{part.id}: {p}" for p in problems]


def read_back(gmsh: Any, part: Part, path: Path, said: Built, size: float) -> list[str]:
    """Where the written file, read again by OpenCASCADE in its own unit of millimetres, is
    not the part: a writer that cannot hold a shape must not pass as a part with a truth."""
    unit = UNIT_LINES[part.unit_line].unit
    gmsh.model.add(f"{part.id} read back")
    try:
        gmsh.model.occ.importShapes(str(path))
        gmsh.model.occ.synchronize()
        found, _ = measured(gmsh)
    finally:
        gmsh.model.remove()
    if unit is None:
        # The table has no factor for this unit: the counts only.
        said = Built(None, None, said.bodies, said.faces, said.edges)
    else:
        scale = factor(unit) / factor("mm")
        assert said.volume is not None and said.centre is not None
        centre = (said.centre[0] * scale, said.centre[1] * scale, said.centre[2] * scale)
        said = Built(said.volume * scale**3, centre, said.bodies, said.faces, said.edges)
        size *= scale
    return [f"{p} (the file read back)" for p in check(part, said, found, size)]


def truth_of(part: Part, said: Built, found: Built) -> Truth | None:
    """The truth in metres, or None for a file whose unit the import must refuse to read."""
    unit = part.confirmed or UNIT_LINES[part.unit_line].unit
    if unit is None:
        return None
    scale = factor(unit)
    closed = said.volume is not None and said.centre is not None
    volume = said.volume if closed else found.volume
    centre = said.centre if closed else found.centre
    assert volume is not None and centre is not None
    return Truth(
        bodies=said.bodies,
        faces=said.faces,
        edges=said.edges,
        volume=volume * scale**3,
        centre=(centre[0] * scale, centre[1] * scale, centre[2] * scale),
        source=CLOSED_FORM if closed else OPENCASCADE,
    )


def _round(value: Any) -> Any:
    """Stable JSON numbers: twelve figures, inside every tolerance and past the last bit."""
    if isinstance(value, float):
        return float(f"{value:.12g}")
    if isinstance(value, dict):
        return {k: _round(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_round(v) for v in value]
    return value


def write_part(gmsh: Any, part: Part, out: Path) -> dict[str, Any]:
    """Builds ``part``, holds its truth to OpenCASCADE's measure, writes its file under
    ``out`` and returns its record of the manifest."""
    gmsh.model.add(part.id)
    try:
        said = part.build(gmsh.model.occ)
        gmsh.model.occ.synchronize()
        _solids_only(gmsh)
        found, size = measured(gmsh)
        problems = check(part, said, found, size)
        if problems:
            raise TruthError("\n".join(problems))
        relative = Path(part.family) / f"{part.id}.step"
        path = out / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        with _quiet():
            gmsh.write(str(path))
    finally:
        gmsh.model.remove()
    text = normalise(path.read_text(encoding="latin-1"), part.id, part.unit_line)
    data = text.encode("latin-1")
    path.write_bytes(data)
    problems = read_back(gmsh, part, path, said if said.volume is not None else found, size)
    if problems:
        raise TruthError("\n".join(problems))
    truth = truth_of(part, said, found)
    return _round(
        {
            "id": part.id,
            "family": part.family,
            "sweep": part.sweep,
            "step": part.step,
            "index": part.index,
            "steps": part.steps,
            "sets": list(part.sets),
            "file": relative.as_posix(),
            "sha256": hashlib.sha256(data).hexdigest(),
            "bytes": len(data),
            "unit_line": part.unit_line,
            "confirmed": part.confirmed,
            "tolerance": part.tolerance,
            "expect": asdict(part.expect),
            "truth": asdict(truth) if truth else None,
        }
    )


def generate(parts: list[Part], out: Path) -> dict[str, Any]:
    """Writes ``parts`` and their manifest (``truth.json``) under ``out``; the manifest."""
    out.mkdir(parents=True, exist_ok=True)
    with session() as gmsh:
        records = [write_part(gmsh, part, out) for part in parts]
        version = gmsh.option.getString("General.Version")
    manifest = {"version": 1, "gmsh": version, "unit": "m", "parts": records}
    (out / MANIFEST).write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    return manifest


def select(name: str, only: list[str]) -> list[Part]:
    """The parts of the set ``name``, narrowed to those whose id starts with a word of
    ``only`` (a family, a sweep or one part)."""
    if name not in SETS:
        raise ValueError(f"No set is called {name}: choose {', '.join(SETS)}.")
    parts = [p for p in all_parts() if name in p.sets]
    if only:
        parts = [p for p in parts if any(p.id == o or p.id.startswith(f"{o}-") for o in only)]
    return parts


def files(out: Path) -> dict[str, str]:
    """SHA-256 of every file under ``out``, by its path from there."""
    return {
        p.relative_to(out).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(out.rglob("*"))
        if p.is_file()
    }


def differences(parts: list[Part]) -> list[str]:
    """Writes ``parts`` twice, each time in a process state of its own, and names every file
    that is not the same both times."""
    with tempfile.TemporaryDirectory(prefix="clearfea-families-") as tmp:
        first, second = Path(tmp) / "first", Path(tmp) / "second"
        generate(parts, first)
        generate(list(reversed(parts)), second)
        a, b = files(first), files(second)
        a.pop(MANIFEST), b.pop(MANIFEST)
    return sorted(name for name in a.keys() | b.keys() if a.get(name) != b.get(name))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="families", description=(__doc__ or "").splitlines()[0])
    parser.add_argument("only", nargs="*", help="families, sweeps or parts, by the id's start")
    parser.add_argument("--set", default="quick", choices=SETS, dest="name")
    parser.add_argument("--out", type=Path, help="folder for the files and truth.json")
    parser.add_argument("--check", action="store_true", help="write twice and compare")
    args = parser.parse_args(argv)
    parts = select(args.name, args.only)
    if not parts:
        print("No part matches.", file=sys.stderr)
        return 2
    if args.check:
        changed = differences(parts)
        if changed:
            print("Not the same files both times:\n  " + "\n  ".join(changed))
            return 1
        print(f"{len(parts)} parts of the {args.name} set are the same files, byte for byte.")
        return 0
    out = args.out or Path(tempfile.mkdtemp(prefix="clearfea-families-"))
    manifest = generate(parts, out)
    size = sum(r["bytes"] for r in manifest["parts"])
    print(f"Wrote {len(parts)} parts of the {args.name} set, {size / 1e6:.2f} MB, into {out}")
    return 0
