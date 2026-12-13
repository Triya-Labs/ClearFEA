# SPDX-License-Identifier: AGPL-3.0-or-later
"""The generator: writes each part's STEP file and its truth (M20.18a, ADR-239 item 1).

    cd verification && uv run --project ../worker --locked python -m families \
        [--set quick|standard|full] [--out DIR] [--check] [wall small-pin-10mm ...]

Every part is built with Gmsh's OpenCASCADE kernel on one thread and written with a header that
does not depend on the clock, so the same recipes write the same files, byte for byte; --check
writes the set twice and compares. Nothing written is committed: the recipes are.

Each part's truth is held to OpenCASCADE's own measure of the part as built, and again of the
written file read back: the counts of bodies, faces and edges exactly, the volume within 1e-7
and the centre within 1e-7 of the part's size, for the whole and for each body of a part of
several. A difference stops the generator; it is never taken into the truth. The same holds for
the model a part's preparation steps must make and for the counts the import's imprint must
give: the steps are done here with OpenCASCADE's own cuts and the result measured. A file that
is damaged (the family of damaged files) is damaged after all of that.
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
from dataclasses import asdict, replace
from pathlib import Path
from typing import Any

from .damaged import damage
from .parts import SETS, Built, Part, Solid, Truth, pair_up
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
    """OpenCASCADE's STEP writer and reader print to file descriptor 1 whatever Gmsh is told."""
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


def _own(gmsh: Any, solid: int) -> tuple[int, int]:
    """The faces and edges of one body, each counted once."""
    faces = gmsh.model.getBoundary([(3, solid)], combined=False, oriented=False, recursive=False)
    edges = gmsh.model.getBoundary(faces, combined=False, oriented=False, recursive=False)
    return len(set(faces)), len(set(edges))


def measured(gmsh: Any) -> tuple[Built, float]:
    """OpenCASCADE's measure of the open model, in the file's unit, and the model's size. Each
    body's own faces and edges are counted, as the import counts them: a face two bodies share
    after a cut is a face of both."""
    occ = gmsh.model.occ
    solids = [tag for _, tag in gmsh.model.getEntities(3)]
    box = gmsh.model.getBoundingBox(-1, -1)
    size = math.dist(box[:3], box[3:])
    volume = sum(occ.getMass(3, tag) for tag in solids)
    if not volume > 0:
        raise TruthError(f"{gmsh.model.getCurrent()}: no solid with a volume")
    centre = [0.0, 0.0, 0.0]
    each = []
    for tag in solids:
        mass = occ.getMass(3, tag)
        at = occ.getCenterOfMass(3, tag)
        each.append(Solid(mass, (at[0], at[1], at[2])))
        for axis, value in enumerate(at):
            centre[axis] += mass * value / volume
    counts = [_own(gmsh, tag) for tag in solids]
    built = Built(
        volume,
        (centre[0], centre[1], centre[2]),
        len(solids),
        sum(faces for faces, _ in counts),
        sum(edges for _, edges in counts),
        solids=tuple(each),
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
    if said.solids and len(said.solids) == len(found.solids):
        places = pair_up(
            [(b.volume, b.centre) for b in said.solids],
            [(b.volume, b.centre) for b in found.solids],
            size,
        )
        for n, (body, place) in enumerate(zip(said.solids, places, strict=True), 1):
            assert place is not None
            other = found.solids[place]
            if abs(body.volume - other.volume) > VOLUME_TOLERANCE * abs(body.volume):
                problems.append(f"body {n}: the recipe says a volume of {body.volume!r}, ")
                problems[-1] += f"the part has {other.volume!r}"
            if math.dist(body.centre, other.centre) > CENTRE_TOLERANCE * size:
                problems.append(f"body {n}: the recipe says its centre is {body.centre}, ")
                problems[-1] += f"the part has {other.centre}"
    return [f"{part.id}: {p}" for p in problems]


def _tags(gmsh: Any, said: Built, size: float) -> list[int]:
    """The open model's tag of each body of ``said.solids`` (of its one body when it names
    none)."""
    tags = [tag for _, tag in gmsh.model.getEntities(3)]
    if not said.solids:
        return tags
    occ = gmsh.model.occ
    found = [(occ.getMass(3, t), tuple(occ.getCenterOfMass(3, t))) for t in tags]
    places = pair_up([(b.volume, b.centre) for b in said.solids], found, size)
    return [tags[place] for place in places if place is not None]


def _imprint(gmsh: Any) -> None:
    """Cuts the bodies of the open model by each other where they meet, as an imprint does."""
    solids = gmsh.model.getEntities(3)
    if len(solids) > 1:
        gmsh.model.occ.fragment(solids[:1], solids[1:])
        gmsh.model.occ.synchronize()


def _apply(gmsh: Any, step: dict[str, Any], tags: list[int]) -> None:
    """One preparation step done to the open model with OpenCASCADE's own cuts."""
    occ = gmsh.model.occ
    if step["kind"] == "imprint":
        _imprint(gmsh)
        return
    if step["kind"] == "suppress_body":
        occ.remove([(3, tags[n]) for n in step["bodies"]])
        occ.synchronize()
        return
    assert step["kind"] == "split", step["kind"]
    axes = [k for k in range(3) if abs(step["normal"][k]) == 1.0]
    assert len(axes) == 1, "a split whose result is checked is by a plane across an axis"
    (axis,) = axes
    box = list(gmsh.model.getBoundingBox(-1, -1))
    reach = math.dist(box[:3], box[3:])
    low = [v - reach for v in box[:3]]
    spans = [3 * reach + (box[k + 3] - box[k]) for k in range(3)]
    low[axis] = step["point"][axis]
    if step["normal"][axis] < 0:
        low[axis] -= spans[axis]
    body = (3, tags[step["body"]])
    positive = occ.addBox(*low, *spans)
    if step["keep"] in ("both", "negative"):
        occ.cut([body], [(3, positive)], removeObject=False, removeTool=False)
    if step["keep"] in ("both", "positive"):
        occ.intersect([body], [(3, positive)], removeObject=False, removeTool=False)
    occ.remove([body, (3, positive)], recursive=True)
    occ.synchronize()


def steps_check(gmsh: Any, part: Part, said: Built, size: float) -> list[str]:
    """Where the counts the import's imprint must give, and the model the part's preparation
    steps must make, are not what OpenCASCADE's own cuts make of the open model."""
    problems: list[str] = []
    together = said.together
    if together is not None and together.imprinted is not None:
        _imprint(gmsh)
        found, _ = measured(gmsh)
        if (found.faces, found.edges) != together.imprinted:
            problems.append(
                f"imprinted: the recipe says {together.imprinted} faces and edges, "
                f"the part has {(found.faces, found.edges)}"
            )
    after = said.after
    if after is None:
        return [f"{part.id}: {p}" for p in problems]
    tags = _tags(gmsh, said, size)
    for step in part.prepare:
        _apply(gmsh, step, tags)
    found, _ = measured(gmsh)
    counts = (found.bodies, found.faces, found.edges)
    if counts != (after.bodies, after.faces, after.edges):
        problems.append(
            f"after its steps: the recipe says {(after.bodies, after.faces, after.edges)} "
            f"bodies, faces and edges, the part has {counts}"
        )
    volumes = sorted(b.volume for b in found.solids)
    wanted = sorted(after.volumes)
    if len(volumes) != len(wanted) or any(
        abs(a - b) > VOLUME_TOLERANCE * abs(b) for a, b in zip(volumes, wanted, strict=False)
    ):
        problems.append(f"after its steps: the recipe says volumes of {wanted}, ")
        problems[-1] += f"the part has {volumes}"
    return [f"{part.id}: {p}" for p in problems]


def read_back(gmsh: Any, part: Part, path: Path, said: Built, size: float) -> list[str]:
    """Where the written file, read again by OpenCASCADE in its own unit of millimetres, is
    not the part: a writer that cannot hold a shape must not pass as a part with a truth."""
    unit = UNIT_LINES[part.unit_line].unit
    gmsh.model.add(f"{part.id} read back")
    try:
        with _quiet():  # the reader, too, prints what it finds wrong with a damaged file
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


def _point(point: Any, scale: float) -> tuple[float, float, float]:
    return (point[0] * scale, point[1] * scale, point[2] * scale)


def truth_of(part: Part, said: Built, found: Built) -> Truth | None:
    """The truth in metres, or None for a file the import must refuse to read (a unit it has
    no factor for, a damaged file)."""
    unit = part.confirmed or UNIT_LINES[part.unit_line].unit
    if unit is None or (part.expect.outcome == "refused" and part.expect.stage == "import"):
        return None
    if part.remains is not None:
        said = part.remains
    scale = factor(unit)
    closed = said.volume is not None and said.centre is not None
    volume = said.volume if closed else found.volume
    centre = said.centre if closed else found.centre
    assert volume is not None and centre is not None
    together, faces, edges, file = said.together, said.faces, said.edges, None
    if together is not None:
        bonds = tuple(
            replace(b, area=b.area * scale**2, gap=b.gap * scale, overlap=b.overlap * scale)
            for b in together.bonds
        )
        together = replace(together, bonds=bonds)
        if together.imprinted is not None:
            file, (faces, edges) = (faces, edges), together.imprinted
    after = said.after
    if after is not None:
        after = replace(after, volumes=tuple(v * scale**3 for v in after.volumes))
    return Truth(
        bodies=said.bodies,
        faces=faces,
        edges=edges,
        volume=volume * scale**3,
        centre=_point(centre, scale),
        source=CLOSED_FORM if closed else OPENCASCADE,
        file=file,
        solids=tuple(
            replace(b, volume=b.volume * scale**3, centre=_point(b.centre, scale))
            for b in said.solids
        ),
        together=together,
        after=after,
        blocked=part.blocked,
    )


def run_of(part: Part) -> dict[str, Any]:
    """How the part is run after its import, in metres: the mesh's method, the line across a
    swept body's thinnest wall, the preparation steps, and whether it is meshed with repair
    Off and Automatic."""
    unit = part.confirmed or UNIT_LINES[part.unit_line].unit
    scale = factor(unit) if unit else 1.0
    steps = []
    for step in part.prepare:
        step = dict(step)
        if "point" in step:
            step["point"] = _point(step["point"], scale)
        if "tolerance" in step:
            step["tolerance"] *= scale
        steps.append(step)
    return {
        "automatic": part.automatic,
        "through": part.through,
        "probe": [_point(end, scale) for end in part.probe] if part.probe else None,
        "steps": steps,
        "repair": part.repair,
    }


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
        problems = steps_check(gmsh, part, said, size)
        if problems:
            raise TruthError("\n".join(problems))
    finally:
        gmsh.model.remove()
    text = normalise(path.read_text(encoding="latin-1"), part.id, part.unit_line)
    data = text.encode("latin-1")
    path.write_bytes(data)
    problems = read_back(gmsh, part, path, said if said.volume is not None else found, size)
    if problems:
        raise TruthError("\n".join(problems))
    if part.damage is not None:
        # The file was the part until here; now it is damaged, by rule.
        data = damage(text, part.damage).encode("latin-1")
        path.write_bytes(data)
        if part.remains is not None:
            # What the damaged file still holds, as OpenCASCADE reads it.
            problems = read_back(gmsh, part, path, part.remains, size)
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
            "damage": part.damage,
            "run": run_of(part),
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
