# SPDX-License-Identifier: AGPL-3.0-or-later
"""The engine's mesh worker, with ClearFEA's checks of the model before it meshes (M20.4b, ADR-223).

Usage: ``python -m clearfea_worker.prep.mesh_engine <job_dir>``, once the adapter (`meshing.py`)
has written the engine's ``input.json`` and ClearFEA's ``clearfea-mesh.json`` into the job folder.

SPEC 3.8 rule 5: the mesh job loads the preparation's model and verifies it against the stored
topology before meshing. Two reads are checked against the preparation's ``topology.json``:

1. *An independent read* by Gmsh's own OpenCASCADE import, not the engine's kernel, as the mesh
   job read the file before the engine: the prepared model's BREP file, compared as the mesh job
   has always compared (`meshing.mesher.topology_mismatch`: the same tags, and every face, edge
   and body where it was, within 1e-9), or the STEP file at the import's scale, compared on each
   body's solid (`solid_mismatch`, ADR-244): Gmsh's OpenCASCADE and the engine's translate a STEP
   file each with its own reader, and on real files place its edges differently. A first
   preparation that the import healed is skipped here (Gmsh alone cannot heal as the engine
   healed), and the log says so; the second check still holds it.
2. *The engine's own read*, the model the engine then meshes: the engine's ``load_geometry`` is
   called as the engine calls it, and ClearFEA's topology of the model it loaded is compared
   with ``topology.json`` by `topology_mismatch`, within 1e-9, before the engine goes on to mesh
   it. This is the check that the model meshed is the one prepared, tag by tag. A geometry
   imported before the engine whose model the engine reads otherwise fails here, as ADR-210
   reading 7 says.

A local size on bodies keeps the meaning it has always had in ClearFEA (ADR-045): that size
inside the bodies and on their own faces, and nothing outside them. The engine's body control
also grades the size out into whatever touches the body, so body sizes are not given to the
engine as controls: each is added here as a Constant field beside the engine's own fields
(`inside_bodies`), as the mesher before the engine set it. And no size is taken from the
model's points (`no_point_sizes`): the global size means what it says, as it always has, where
the engine's own setting lets the points' sizes cut a 40 mm wall meshed at 10 mm into five
segments instead of four. A local size on faces or edges is measured from as many points of
the entity as it has always been (`sampled_as_before`): the engine samples every entity at a
fixed 100 points per direction, too few on a long edge or a large face, whose mesh then comes
out coarser than the size asked for (1 mm on a 400 mm edge gave segments of up to 1.64 mm).

The sizing set (M20.4c, ADR-226) adds three more fields of ClearFEA's own beside the engine's, in
the same Min: a local size on vertices, each vertex found by where it is (`vertex_points`), since
ClearFEA's topology names no vertices; gap refinement between two faces, which the engine has only
for every narrow gap at once (`gap_field`); and hard sizes (`hard_sizes`), which hold on their
entities against curvature, proximity and the grading of sizes around them, through a size
callback, since Gmsh applies curvature to every face alike. Each of these lowers the minimum size
Gmsh meshes with to its own size, so no local size is held up by the global minimum.

Proximity capture leaves out, on a body the engine refused over the per-body limit, the gaps
narrower than the minimum size (`narrow_gaps_left_out`, M20.25, ADR-248): the engine sizes the
whole of both faces of a narrow pair, so a gap the minimum cannot put an element across (a sliver,
a knife edge, a step of a few micrometres) set the minimum size on two large faces. Every gap found
is written to ``proximity.json``, for the mesh job's next try and the refusal's words.

Quadratic tetrahedra are curved onto the model by the engine and then held to SPEC 4.11's
curving rule (`curving.py`, M20.9a) in the place of the engine's own straightening.

With automatic repair (M20.9b) the engine's repair stage is held to SPEC 4.11 by
`repairing.install`, and what it did is written to ``repair.json``.

A body may be swept with hexahedra (M20.8a): the engine's sweep is held to SPEC 4.10's rules by
`sweeping.install`, and what each body got is written to ``sweep.json`` (`sweeping.record`).

Once the engine has loaded the model, the edges at which two faces of a body leave in the same
direction are read (`edges_read`, `sharp_edges.py`, M20.51, ADR-295): a body two of whose faces lie
on each other (a fold) is refused before anything is meshed, which the mesher would fail on at any
size after minutes. Where the engine then reports a failure at a place, the place is read while it
still holds the model, before it lets it go (`place_told`): where the surface meshes of two faces
overlap, the angle at which those faces meet along their edges, written to ``sharp_edges.json``
for the refusal's words; where elements came out flat, the faces nearest them, added to the report.
A mesh that is made pays only the reading of folds.

Then the engine meshes the model as its own worker does (``mesh_worker.main``), writing its
files into the job's ``out`` folder. ClearFEA reads only its ``mesh.msh`` (`mesh_finish.py`).
Events go to stdout as JSON lines (`child.py`). A failed check is an ``error`` event whose text
starts with ``PreparationMismatch`` (the engine's read) or that carries ``category`` and
``cause`` (the independent read).
"""

import hashlib
import json
import math
import re
import sys
import time
import traceback
from pathlib import Path
from typing import Any

from ..geometry.importer import gmsh_session, import_options, topology
from ..meshing.mesher import MAX_ELEMENTS, topology_mismatch
from ..spec.geometry_schema import Topology
from ..units import from_si
from . import child, counting, curving, repairing, sharp_edges, sweeping
from .child import emit

#: ClearFEA's part of the mesh job folder, written by the adapter (`meshing.py`).
MESH_INPUT = "clearfea-mesh.json"
#: Every narrow gap proximity capture found, kept or not (`narrow_gaps_left_out`, M20.25).
PROXIMITY = "proximity.json"
#: The pairs of faces whose surface meshes crossed when the volume mesh failed (`crossings_kept`,
#: M20.47), for the mesh job's next try and the refusal's words.
CROSSINGS = "crossings.json"
#: The sizes a thin curved wall's faces were given (`wall_fields`, M20.47).
THIN_WALLS = "thin_walls.json"
#: The edges at which two faces whose surface meshes overlap meet at a sharp angle (`place_told`,
#: M20.51), for the refusal's words.
SHARP_EDGES = "sharp_edges.json"
#: How much finer than the size at which a curved face's chords reach across its thin wall that
#: wall's faces are meshed (`wall_size`, M20.47, ADR-284): a chord of length h on a face of
#: curvature k sinks h^2 k / 8 below it, so at this factor it sinks under half the wall (0.44 of
#: it); a 100 mm tube with a 0.0316 mm wall, which the mesher could not fill at 5.37 mm, meshed at
#: 2.4 mm (0.46).
WALL_CHORD = 1.5
#: The points of a face's parameter range, per direction, at which its curvature is read.
CURVATURE_SAMPLES = 12
#: The start of the engine's error text when its read of the model differs from topology.json.
MISMATCH = "PreparationMismatch"
#: The start of the engine's error text when a control of the sizing set cannot be set on the
#: model: the user's to change (M20.4c).
REFUSED = "SizingRefused"
#: The start of the error text when a body folds back on itself (M20.51): the user's to repair.
FOLDED = "FoldedFaces"
#: How near a vertex must be to the point a local size gives, against the model's diagonal.
VERTEX_TOLERANCE = 1e-6


class PreparationMismatch(Exception):
    """The model the engine loaded is not the preparation that topology.json describes."""


class SizingRefused(Exception):
    """A control of the sizing set does not fit the model; the message says what to change."""


class FoldedFaces(Exception):
    """Two faces of a body lie on each other: no mesh can fill it (M20.51, ADR-295)."""


#: The independent read of a STEP file is compared on each body's solid, within these fractions
#: (ADR-244). Gmsh's OpenCASCADE (7.8.1) and the engine's kernel (8.0.1) each translate the file
#: with their own STEP reader and shape processing, so a real file comes out of the two as the same
#: solid with the same faces per body but not the same edges: edges split or merged, a shared edge
#: whose 3D curve disagrees with its curves on the faces placed differently, tolerances (and so
#: boxes) widened differently. On the 25 pilot models where they disagreed, each body's volume
#: agreed within 1.3e-4, its surface area within 2.1e-5 and its surface's centroid within 3.6e-6
#: of the model's size. Another file, another scale, a body or a feature lost changes the count of
#: faces or moves these by far more; a small feature the engine reads otherwise may not (ADR-244).
SOLID_VOLUME_TOLERANCE = 1e-3
#: Of the body's surface area (ADR-244).
SOLID_AREA_TOLERANCE = 1e-3
#: Of the model's size: the area-weighted centroid of the body's faces (ADR-244).
SOLID_CENTROID_TOLERANCE = 1e-4


def _solids(topology: Topology) -> dict[int, tuple[float, float, tuple[float, ...]]]:
    """Each body's volume, surface area and the area-weighted centroid of its faces. A face split
    in two, or two faces merged into one, leaves all three as they were."""
    faces = {f.tag: f for f in topology.faces}
    solids = {}
    for body in topology.bodies:
        own = [faces[t] for t in body.faces if t in faces]
        area = sum(f.area for f in own)
        centroid = tuple(
            sum(f.area * f.centroid[k] for f in own) / area if area > 0 else 0.0 for k in range(3)
        )
        solids[body.tag] = (body.volume, area, centroid)
    return solids


def solid_mismatch(reference: Topology, current: Topology) -> list[int]:
    """Tags of bodies whose solid differs between topology.json and another reader's read of the
    same STEP file: another number of faces, or a volume, area or centroid outside what
    ``SOLID_*_TOLERANCE`` say, which is what two STEP translators of one file must agree on
    (ADR-244). Which faces and edges the model has, and their tags, are held by the
    engine's own read (`checked`), at 1e-9, against the same topology.json."""
    ref, cur = _solids(reference), _solids(current)
    # How many faces each body has: on all 25 pilot models the two translators gave every body
    # the same faces in number and tag (only edges were cut otherwise), while a feature one reader
    # loses or adds (a small boss, a hole) changes the count and may stay inside the fractions.
    ref_faces = {b.tag: len(b.faces) for b in reference.bodies}
    cur_faces = {b.tag: len(b.faces) for b in current.bodies}
    wrong = set(ref) ^ set(cur)
    for tag in set(ref) & set(cur):
        (v0, a0, c0), (v1, a1, c1) = ref[tag], cur[tag]
        if (
            ref_faces[tag] != cur_faces[tag]
            or abs(v0 - v1) > SOLID_VOLUME_TOLERANCE * abs(v0)
            or abs(a0 - a1) > SOLID_AREA_TOLERANCE * a0
            or math.dist(c0, c1) > SOLID_CENTROID_TOLERANCE * reference.size
        ):
            wrong.add(tag)
    return sorted(wrong)


def shells_measured(gmsh: Any, bodies: int) -> int:
    """Where Gmsh's read of a STEP file holds fewer solids than ``bodies``, the faces it left in
    no solid, each set of them joined by their edges made a solid of those very faces, numbered
    after the solids it read, so that each can be measured as a solid is (M20.57). Returns how
    many were made.

    Gmsh's OpenCASCADE (7.8.1) ends its reading of a solid with shape processing that turns the
    solid into its shell where it finds the shell open: on a NIST test part (ctc-02, AP203) one
    edge of 87 nm bounds one face in its read, where it bounds two in the kernel's, and the part
    came back as 487 faces and no solid. A solid made of those faces, without sewing, holds the
    volume the kernel's does to 1e-8 of it. The comparison is the same as for a solid read as one:
    the number of faces, the volume, the area and the centroid. Nothing is made where the read
    has a solid for every body, so a read that passes is the read it was. Gmsh's reader keeps the
    highest dimension it read, so faces in no solid are in the read only where it holds no solid
    at all: a read that holds a solid and lost another is a body short, and refused, as before."""
    model = gmsh.model
    solids = model.getEntities(3)
    if len(solids) >= bodies:
        return 0
    held = {int(f) for _, v in solids for f in model.getAdjacencies(3, v)[1]}
    loose = sorted(int(t) for _, t in model.getEntities(2) if int(t) not in held)
    group = {t: t for t in loose}

    def root(t: int) -> int:
        while group[t] != t:
            group[t] = group[group[t]]
            t = group[t]
        return t

    for face in loose:
        for edge in model.getAdjacencies(2, face)[1]:
            for other in model.getAdjacencies(1, int(edge))[0]:
                if int(other) in group:
                    a, b = root(face), root(int(other))
                    if a != b:
                        group[max(a, b)] = min(a, b)
    sets: dict[int, list[int]] = {}
    for face in loose:
        sets.setdefault(root(face), []).append(face)
    # The faces as read: Gmsh's own fixes of a new shell and solid (orientation, a finite volume)
    # are left off, so that what is measured is what the reader made.
    # A set Gmsh cannot make a solid of stays as it was read, and the read stays a body short.
    fixing = gmsh.option.getNumber("Geometry.OCCAutoFix")
    gmsh.option.setNumber("Geometry.OCCAutoFix", 0)
    made = 0
    try:
        for first in sorted(sets):
            try:
                loop = model.occ.addSurfaceLoop(sets[first], sewing=False)
                model.occ.addVolume([loop])
            except Exception:  # noqa: BLE001 - Gmsh raises a bare Exception with its message
                continue
            made += 1
    finally:
        gmsh.option.setNumber("Geometry.OCCAutoFix", fixing)
    model.occ.synchronize()
    return made


def independent_read(model: Path, scaling: float, reference: Topology) -> tuple[str, list[int]]:
    """What differs between topology.json and Gmsh's own read of ``model``: ("faces", tags) for a
    prepared model's BREP file, which both readers take as it is written, compared face by face
    and edge by edge within 1e-9 as before; ("bodies", tags) for a STEP file, which each reader
    translates with its own OpenCASCADE, compared on the solids (`solid_mismatch`, ADR-244), a
    body that Gmsh's reader left as its shell measured as the solid of those faces
    (`shells_measured`, M20.57)."""
    step = model.suffix.lower() in (".step", ".stp")
    with gmsh_session() as gmsh:
        import_options(gmsh, scaling)
        gmsh.model.occ.importShapes(str(model))
        gmsh.model.occ.synchronize()
        if step:
            shells_measured(gmsh, len(reference.bodies))
        current = topology(gmsh, reference.unit, scaling)
    if step:
        return "bodies", solid_mismatch(reference, current)
    return "faces", topology_mismatch(reference, current)


def checked(load: Any, reference: Topology, scaling: float) -> Any:
    """``load`` (the engine's load_geometry), followed by ClearFEA's check of what it loaded."""

    def load_and_check(*args: Any, **kwargs: Any) -> Any:
        import gmsh

        notes = load(*args, **kwargs)
        wrong = topology_mismatch(reference, topology(gmsh, reference.unit, scaling))
        if wrong:
            raise PreparationMismatch(
                f"faces {wrong} of the model the engine read differ from topology.json"
            )
        emit(
            "log",
            level="info",
            text=f"Model verified against the preparation before meshing: {len(reference.bodies)} "
            f"bodies, {len(reference.faces)} faces, {len(reference.edges or [])} edges",
        )
        return notes

    return load_and_check


def edges_read(load: Any, edges: set[int]) -> Any:
    """``load`` (the engine's load_geometry, checked), followed, at its first call, by the reading
    of the folds of the model it loaded (`sharp_edges.py`, M20.51, ADR-295): a body with two faces
    that lie on each other is refused before anything is meshed, in seconds, where the mesher
    would fail on it at any size after minutes. Only the edges whose faces leave them in nearly the
    same direction are read (`sharp_edges.FOLDS_ONLY`), a second or less on all but the largest
    assemblies. ``edges``: the edges of the topology, which the refusal may name. A reading that
    cannot be made refuses nothing."""
    read = False

    def load_and_read(*args: Any, **kwargs: Any) -> Any:
        import gmsh

        nonlocal read
        notes = load(*args, **kwargs)
        if read:
            return notes
        read = True
        try:
            started = time.monotonic()
            reading = sharp_edges.sharp_edges(
                gmsh,
                sharp_edges.model_size(gmsh),
                limit=sharp_edges.FOLDS_ONLY,
                seconds=sharp_edges.SECONDS,
            )
        except Exception as error:  # noqa: BLE001 - see above
            emit("log", level="warning", text=f"The folds could not be read ({error!r})")
            return notes
        seconds = time.monotonic() - started
        whole = "" if reading.complete else ", not every body (its time budget)"
        emit("log", level="info", text=f"Folds read in {seconds:.1f} s{whole}")
        if folded := sharp_edges.folds(reading.edges, edges):
            raise FoldedFaces(sharp_edges.refusal(folded, len(gmsh.model.getEntities(3))))
        return notes

    return load_and_read


#: How far from where elements came out flat, against the model's size, a face is named beside
#: it (M20.51): at most `NEAR_FACES`, nearest first.
NEAR_REACH = 1e-2
NEAR_FACES = 3


def faces_near(gmsh: Any, body: int, point: list[float], size: float) -> list[int]:
    """The faces of ``body`` nearest ``point``, nearest first: at most `NEAR_FACES`, within
    `NEAR_REACH` of ``size``. A face's distance is to the point of its surface nearest
    ``point`` where that point is inside the face, else to its nearest edge."""
    model = gmsh.model
    found = []
    for face in model.getAdjacencies(3, body)[1]:
        face = int(face)
        try:
            closest, uv = model.getClosestPoint(2, face, point)
            inside = bool(model.isInside(2, face, list(uv), parametric=True))
        except Exception:  # noqa: BLE001 - a face Gmsh cannot project on: its edges
            inside = False
        if inside:
            distance = math.dist([float(c) for c in closest], point)
        else:
            reach = []
            for edge in model.getAdjacencies(2, face)[1]:
                try:
                    on = model.getClosestPoint(1, int(edge), point)[0]
                except Exception:  # noqa: BLE001 - a degenerated edge has no curve
                    continue
                reach.append(math.dist([float(c) for c in on], point))
            if not reach:
                continue
            distance = min(reach)
        if distance <= NEAR_REACH * size:
            found.append((distance, face))
    return [face for _, face in sorted(found)[:NEAR_FACES]]


def meeting_edges(gmsh: Any, faces: list[int]) -> list[dict[str, Any]]:
    """How the two ``faces`` meet along the edges they share, inside each body that holds both:
    every edge read sharper than `sharp_edges.NAMED`, as rows of `SHARP_EDGES`, its point in
    Gmsh's unit (M20.51, ADR-295)."""
    model = gmsh.model
    bodies = set.intersection(*({int(b) for b in model.getAdjacencies(2, f)[0]} for f in faces))
    reading = sharp_edges.sharp_edges(
        gmsh,
        sharp_edges.model_size(gmsh),
        bodies=sorted(bodies),
        limit=sharp_edges.NAMED,
        seconds=sharp_edges.SECONDS,
    )
    return [
        {
            "edge": e.edge,
            "body": e.body,
            "faces": list(e.faces),
            "angle": e.angle,
            "folded": e.folded,
            "at": list(e.at),
        }
        for e in reading.edges
        if sorted(e.faces) == sorted(faces)
    ]


def place_told(error: Any, job_dir: Path) -> Any:
    """``error`` (the engine's way to report a failure), with what is at the place its text names,
    read while the engine still holds the model, which it lets go only after reporting (M20.51,
    ADR-295): where the surface meshes of two faces overlap, how those faces meet along their
    edges (`meeting_edges`, into `SHARP_EDGES`); where elements came out flat, the faces nearest
    them, as ``nearFaces``. What cannot be read leaves the report as the engine wrote it."""

    def told(message: str, **payload: Any) -> Any:
        import gmsh

        from .meshing import BOUNDARY_FACES, FLAT_ELEMENTS

        try:
            if found := BOUNDARY_FACES.search(message):
                faces = sorted({int(n) for n in re.findall(r"\d+", found.group(1))})
                if len(faces) == 2:
                    rows = meeting_edges(gmsh, faces)
                    (job_dir / SHARP_EDGES).write_text(json.dumps(rows), encoding="utf-8")
            elif found := FLAT_ELEMENTS.search(message):
                point = [float(v) for v in found.group(3).split(",")]
                payload["nearFaces"] = faces_near(
                    gmsh, int(found.group(2)), point, sharp_edges.model_size(gmsh)
                )
        except Exception as reason:  # noqa: BLE001 - the report goes on without them
            emit("log", level="warning", text=f"The place of the failure: {reason!r}")
        return error(message, **payload)

    return told


def no_point_sizes(apply: Any) -> Any:
    """``apply`` (the engine's apply_global), then no mesh size from the model's points, as the
    mesher before the engine set it (ClearFEA has no local size on points)."""

    def apply_global(*args: Any, **kwargs: Any) -> Any:
        import gmsh

        sizes = apply(*args, **kwargs)
        gmsh.option.setNumber("Mesh.MeshSizeFromPoints", 0)
        return sizes

    return apply_global


def narrow_gaps_left_out(
    find: Any,
    floor: float,
    faces_of: dict[int, set[int]],
    job_dir: Path,
    off_faces: dict[int, set[int]] | None = None,
) -> Any:
    """``find`` (the engine's find_proximity), without the gaps narrower than ``floor`` (the
    minimum size, in metres) on the faces of the bodies the job names, and every gap it found
    written to ``proximity.json`` with whether it was kept (M20.25, ADR-248).

    The engine sizes both whole faces of a pair at the gap over the cells across, held at the
    minimum. A gap narrower than the minimum cannot get one element across it; on a body whose
    narrow spot is small against its faces (a sliver, a knife edge, a step of a few micrometres)
    the minimum spread over two large faces passed the per-body limit. ``faces_of`` holds the
    faces of the bodies whose such gaps are left out: the mesh job names them only after the
    engine refused them over the limit (`meshing._mesh`), so a body whose faces are narrow
    throughout (a needle) keeps proximity's sizes as before. ``off_faces`` holds the faces of the
    bodies on which proximity capture is off altogether: the bodies still over the limit with
    those gaps left out, whose thin walls the minimum spread over whole faces fills."""
    off_faces = off_faces or {}

    def find_proximity(*args: Any, **kwargs: Any) -> list[tuple[int, int, float]]:
        pairs = find(*args, **kwargs)
        off = {
            i for i, (a, b, _) in enumerate(pairs) if off_faces.get(int(a)) or off_faces.get(int(b))
        }
        left = {
            i
            for i, (a, b, gap) in enumerate(pairs)
            if i not in off
            and gap < floor * (1 - 1e-9)
            and (faces_of.get(int(a)) or faces_of.get(int(b)))
        }
        if left:
            narrowest = min(pairs[i][2] for i in left)
            emit(
                "log",
                level="info",
                text=f"Proximity: {len(left)} gap(s) narrower than the minimum size of "
                f"{floor:.4g} left out on the bodies over the limit (the narrowest "
                f"{narrowest:.4g}); {len(pairs) - len(left) - len(off)} kept",
            )
        if off:
            emit(
                "log",
                level="info",
                text=f"Proximity: off on the bodies still over the limit, {len(off)} gap(s) "
                "left out",
            )
        record = [
            {
                "faces": [int(a), int(b)],
                "gap": float(gap),
                "kept": i not in left and i not in off,
                **({"off": True} if i in off else {}),
            }
            for i, (a, b, gap) in enumerate(pairs)
        ]
        (job_dir / PROXIMITY).write_text(json.dumps(record), encoding="utf-8")
        return [pair for i, pair in enumerate(pairs) if i not in left and i not in off]

    return find_proximity


#: The gaps the engine's proximity search found in an earlier try of the same job, with what they
#: were found on (`found_once`).
FOUND = "proximity-found.json"


def found_once(find: Any, job_dir: Path, model: Path) -> Any:
    """``find`` (the engine's find_proximity), its pairs kept in ``FOUND`` and read back by a later
    try of the same job that asks the same of the same model (M20.58, ADR-318). Each try of a mesh
    job (M20.25's tries without narrow gaps or with proximity off, M20.47's thin walls, a mesh
    again without repair) is a new child that loads the same model and searched it again: a pair
    of faces is measured with the kernel's distance between whole faces, which took 7 to 11 s a
    try on NIST's CTC 02 and CTC 04. The search reads nothing but the model in Gmsh and its
    arguments, so the key is those arguments, the model file's SHA-256 and every face's tag,
    bodies, edges and box as Gmsh holds them; any other key searches again."""

    def find_proximity(*args: Any, **kwargs: Any) -> list[tuple[int, int, float]]:
        import gmsh

        faces = []
        for _, tag in gmsh.model.getEntities(2):
            up, down = gmsh.model.getAdjacencies(2, tag)
            faces.append(
                [
                    int(tag),
                    sorted(int(v) for v in up),
                    sorted(abs(int(c)) for c in down),
                    list(gmsh.model.getBoundingBox(2, tag)),
                ]
            )
        named = {k: sorted(v) if isinstance(v, set) else v for k, v in kwargs.items()}
        key = {
            "args": [float(a) for a in args],
            "kwargs": json.loads(json.dumps(named, sort_keys=True)),
            "model": hashlib.sha256(model.read_bytes()).hexdigest(),
            "faces": faces,
        }
        try:
            kept = json.loads((job_dir / FOUND).read_text())
        except (OSError, ValueError):
            kept = None
        if isinstance(kept, dict) and kept.get("key") == key:
            emit("log", level="info", text="Proximity: the gaps found in the last try, read again")
            return [(int(a), int(b), float(gap)) for a, b, gap in kept["pairs"]]
        pairs = find(*args, **kwargs)
        record = {"key": key, "pairs": [[int(a), int(b), float(gap)] for a, b, gap in pairs]}
        (job_dir / FOUND).write_text(json.dumps(record), encoding="utf-8")
        return pairs

    return find_proximity


#: Points a local size's Distance field samples per direction of a face or edge: about two per
#: local element over the entity's extent, within these bounds, as the mesher before the engine
#: had it (ADR-223 item 6).
SAMPLING_MIN, SAMPLING_MAX = 20, 400


def sampling(extent: float, size: float) -> int:
    """Points per direction for an entity of ``extent`` (its box's diagonal) meshed at ``size``."""
    return min(max(math.ceil(2 * extent / size) + 1, SAMPLING_MIN), SAMPLING_MAX)


def sampled_as_before(build: Any) -> Any:
    """``build`` (the engine's build_fields), then every Distance field under one of its Threshold
    fields sampled by `sampling` over the largest of its faces or edges, not the engine's 100."""

    def build_fields(*args: Any, **kwargs: Any) -> Any:
        import gmsh

        field = gmsh.model.mesh.field
        before = set(field.list())
        notes = build(*args, **kwargs)
        for threshold in sorted(set(field.list()) - before):
            if field.getType(threshold) != "Threshold":
                continue
            distance = int(field.getNumber(threshold, "InField"))
            size = field.getNumber(threshold, "SizeMin")
            if field.getType(distance) != "Distance" or size <= 0:
                continue
            extent = 0.0
            for option, dim in (("SurfacesList", 2), ("CurvesList", 1)):
                for tag in field.getNumbers(distance, option):
                    box = gmsh.model.getBoundingBox(dim, int(tag))
                    extent = max(extent, math.dist(box[:3], box[3:]))
            if extent > 0:
                field.setNumber(distance, "Sampling", sampling(extent, size))
        return notes

    return build_fields


#: How much farther than its reach a curve's or face's box may lie from the boxes a Threshold
#: field measures from and still be listed for it (`near_only`), as a share of the model's
#: diagonal: the kernel's boxes already hold their entities with the kernel's tolerance, so this
#: only keeps an entity whose box lies at the reach itself.
NEAR_PAD = 1e-6


def box_gap(a: Any, b: Any) -> float:
    """The shortest distance between two boxes (xmin, ymin, zmin, xmax, ymax, zmax): no point of
    the one is nearer any point of the other."""
    return math.sqrt(sum(max(0.0, a[i] - b[i + 3], b[i] - a[i + 3]) ** 2 for i in range(3)))


def near_only(build: Any) -> Any:
    """``build`` (the build_fields of the engine and ClearFEA), then each Threshold field of a Min
    that stops at its reach (``StopAtDistMax``) over a Distance field evaluated only on the curves
    and faces whose boxes come within that reach of the boxes of the Distance field's entities, by
    a Restrict field around it (M20.58, ADR-318). Every size Gmsh asks for is the size it was:
    such a Threshold gives the largest size Gmsh knows (``MAX_LC``) wherever its Distance is its
    reach or more, the Distance is measured to points of its entities, all inside their boxes, so
    every point of a curve or face whose box lies farther got ``MAX_LC`` before, which is what
    the Restrict gives there without measuring. Points, every volume and the listed curves and
    faces are measured as before (``IncludeBoundary`` off: a volume's faces are not listed by
    it). Gmsh measured every proximity gap's Distance field at every point of every curve and
    face it meshed; on NIST's CTC 02, with eleven such fields over 3.4 million sample points,
    that was most of a 32 s curve mesh."""

    def build_fields(*args: Any, **kwargs: Any) -> Any:
        import gmsh

        notes = build(*args, **kwargs)
        field = gmsh.model.mesh.field
        boxes = {
            dim: {t: gmsh.model.getBoundingBox(dim, t) for _, t in gmsh.model.getEntities(dim)}
            for dim in (0, 1, 2, 3)
        }
        whole = gmsh.model.getBoundingBox(-1, -1)
        pad = NEAR_PAD * math.dist(whole[:3], whole[3:])
        wrapped: dict[int, int] = {}
        for container in field.list():
            if field.getType(container) != "Min":
                continue
            children = [int(i) for i in field.getNumbers(container, "FieldsList")]
            for i, child_field in enumerate(children):
                if child_field not in wrapped:
                    restricted = _restricted(field, child_field, boxes, pad)
                    if restricted is None:
                        continue
                    wrapped[child_field] = restricted
                children[i] = wrapped[child_field]
            field.setNumbers(container, "FieldsList", children)
        return notes

    return build_fields


def _restricted(
    field: Any, threshold: int, boxes: dict[int, dict[int, Any]], pad: float
) -> int | None:
    """A Restrict field around ``threshold`` listing the curves and faces within its reach and
    every point and volume (`near_only`); None for a field that is not a Threshold stopping at its
    reach over a Distance field."""
    if field.getType(threshold) != "Threshold" or not field.getNumber(threshold, "StopAtDistMax"):
        return None
    distance = int(field.getNumber(threshold, "InField"))
    if field.getType(distance) != "Distance":
        return None
    sources = [
        boxes[dim][int(tag)]
        for option, dim in (("PointsList", 0), ("CurvesList", 1), ("SurfacesList", 2))
        for tag in field.getNumbers(distance, option)
        if int(tag) in boxes[dim]
    ]
    if not sources:
        return None
    reach = float(field.getNumber(threshold, "DistMax")) + pad
    restrict = field.add("Restrict")
    field.setNumber(restrict, "InField", threshold)
    field.setNumbers(restrict, "PointsList", sorted(boxes[0]))
    for option, dim in (("CurvesList", 1), ("SurfacesList", 2)):
        near = [
            tag
            for tag, box in sorted(boxes[dim].items())
            if any(box_gap(box, source) <= reach for source in sources)
        ]
        field.setNumbers(restrict, option, near)
    field.setNumbers(restrict, "VolumesList", sorted(boxes[3]))
    field.setNumber(restrict, "IncludeBoundary", 0)
    return restrict


def inside_bodies(build: Any, sizes: list[tuple[list[int], float]], ours: Any = None) -> Any:
    """``build`` (the engine's build_fields), with each of ``sizes`` (body tags, size in metres)
    added as a Constant field on those bodies, their boundary included, and nowhere else; and
    ``ours`` (a function that adds ClearFEA's other fields and returns their ids and sizes)."""

    def build_fields(*args: Any, **kwargs: Any) -> Any:
        import gmsh

        field = gmsh.model.mesh.field
        before = set(field.list())
        notes = build(*args, **kwargs)
        # The engine's own fields end in the Min it makes the background, when it made any.
        made = sorted(set(field.list()) - before)
        added: list[tuple[int, float]] = []
        for tags, size in sizes:
            constant = field.add("Constant")
            field.setNumbers(constant, "VolumesList", tags)
            field.setNumber(constant, "VIn", size)
            field.setNumber(constant, "VOut", 1e22)
            field.setNumber(constant, "IncludeBoundary", 1)
            added.append((constant, size))
        if ours is not None:
            added += ours()
        if not added:
            return notes
        smallest = field.add("Min")
        field.setNumbers(
            smallest, "FieldsList", ([made[-1]] if made else []) + [i for i, _ in added]
        )
        field.setAsBackgroundMesh(smallest)
        # No size of ClearFEA's own is held up by the global minimum (SPEC 4.2).
        least = min(size for _, size in added)
        if least < gmsh.option.getNumber("Mesh.MeshSizeMin"):
            gmsh.option.setNumber("Mesh.MeshSizeMin", least)
        return notes

    return build_fields


def vertex_points(points: list[list[float]], diagonal: float, unit: str = "m") -> list[int]:
    """The model's vertex at each of ``points`` (metres); SizingRefused for a point with none,
    named in ``unit``, the unit the user entered the mesh size in."""
    import gmsh

    tolerance = VERTEX_TOLERANCE * diagonal
    vertices = [(tag, gmsh.model.getValue(0, tag, [])) for _, tag in gmsh.model.getEntities(0)]
    found: list[int] = []
    for point in points:
        near = [(math.dist(xyz, point), tag) for tag, xyz in vertices]
        distance, tag = min(near, default=(math.inf, -1))
        if distance > tolerance:
            where = ", ".join(f"{from_si(c, unit, 'length'):.6g}" for c in point)
            raise SizingRefused(
                f"A local size is on a vertex at ({where}) {unit}, where the model has none. Pick "
                "the vertex again."
            )
        found.append(int(tag))
    return found


def threshold(distance: int, size: float, max_size: float, near: float, far: float) -> int:
    """A Threshold field: ``size`` within ``near`` of ``distance``'s entities, ``max_size`` from
    ``far`` on, and beyond."""
    import gmsh

    field = gmsh.model.mesh.field
    t = field.add("Threshold")
    field.setNumber(t, "InField", distance)
    field.setNumber(t, "SizeMin", size)
    field.setNumber(t, "SizeMax", max_size)
    field.setNumber(t, "DistMin", near)
    field.setNumber(t, "DistMax", far)
    field.setNumber(t, "StopAtDistMax", 1)
    return t


def vertex_field(tags: list[int], size: float, max_size: float, growth: float) -> int:
    """A local size on vertices: ``size`` at them, growing to ``max_size`` as the engine grows a
    local size."""
    import gmsh

    from .sizing import blend_distance

    field = gmsh.model.mesh.field
    distance = field.add("Distance")
    field.setNumbers(distance, "PointsList", tags)
    return threshold(distance, size, max_size, 0.0, blend_distance(size, max_size, growth))


def gap_field(faces: list[int], cells: int, max_size: float, growth: float) -> tuple[int, float]:
    """``cells`` elements across the gap between two faces: the gap's width over ``cells`` within
    the gap, growing to ``max_size`` beyond it. Returns the field and its size."""
    import gmsh

    from .sizing import blend_distance

    a, b = faces
    width = gmsh.model.occ.getDistance(2, a, 2, b)[0]
    if width <= VERTEX_TOLERANCE * max_size:
        raise SizingRefused(
            f"Faces {a} and {b} of a gap refinement touch, so there is no gap between them. "
            "Pick two faces with a gap between them."
        )
    size = min(width / cells, max_size)
    field = gmsh.model.mesh.field
    distance = field.add("Distance")
    field.setNumbers(distance, "SurfacesList", [a, b])
    extent = 0.0
    for tag in (a, b):
        box = gmsh.model.getBoundingBox(2, tag)
        extent = max(extent, math.dist(box[:3], box[3:]))
    field.setNumber(distance, "Sampling", sampling(extent, size))
    far = width + blend_distance(size, max_size, growth)
    return threshold(distance, size, max_size, width, far), size


def curvature(face: int, samples: int = CURVATURE_SAMPLES) -> float:
    """The largest principal curvature of ``face``'s surface (one over its smallest radius), read on
    a grid of its parameter range; zero for a flat face."""
    import gmsh

    low, high = gmsh.model.getParametrizationBounds(2, face)
    uv: list[float] = []
    for i in range(samples):
        for j in range(samples):
            uv += [
                low[0] + (high[0] - low[0]) * (i + 0.5) / samples,
                low[1] + (high[1] - low[1]) * (j + 0.5) / samples,
            ]
    most, least, _, _ = gmsh.model.getPrincipalCurvatures(face, uv)
    values = [abs(float(k)) for k in [*most, *least] if math.isfinite(float(k))]
    return max(values, default=0.0)


def wall_size(gap: float, bend: float) -> float | None:
    """The size at which a face of curvature ``bend`` is meshed when it is one side of a wall
    ``gap`` thick (M20.47, ADR-284): its chords then sink under half the wall (`WALL_CHORD`), so the
    triangles of its two sides do not cross. None for a flat face. Pure."""
    if bend <= 0 or gap <= 0:
        return None
    return math.sqrt(8.0 * gap / bend) / WALL_CHORD


def wall_fields(walls: list[dict[str, Any]], max_size: float, job_dir: Path | None) -> Any:
    """A Constant field on each curved face of each thin wall of ``walls`` (its two faces and its
    gap, in metres) at `wall_size`, where that is under ``max_size``; each wall's sizes written to
    `THIN_WALLS` in ``job_dir`` and logged. Returns the fields and their sizes."""
    import gmsh

    field = gmsh.model.mesh.field
    added: list[tuple[int, float]] = []
    record: list[dict[str, Any]] = []
    for wall in walls:
        gap = float(wall["gap"])
        sizes: dict[str, float] = {}
        for face in wall["faces"]:
            size = wall_size(gap, curvature(int(face)))
            if size is None or size >= max_size:
                continue
            constant = field.add("Constant")
            field.setNumbers(constant, "SurfacesList", [int(face)])
            field.setNumber(constant, "VIn", size)
            field.setNumber(constant, "VOut", 1e22)
            field.setNumber(constant, "IncludeBoundary", 1)
            added.append((constant, size))
            sizes[str(int(face))] = size
        if sizes:
            emit(
                "log",
                level="info",
                text=f"Thin wall: faces {' and '.join(str(int(f)) for f in wall['faces'])}, "
                f"{gap:.4g} thick, meshed at "
                + ", ".join(f"{s:.4g} (face {f})" for f, s in sizes.items())
                + " so that their triangles stay inside the wall",
            )
        record.append({"faces": [int(f) for f in wall["faces"]], "gap": gap, "sizes": sizes})
    if job_dir is not None:
        (job_dir / THIN_WALLS).write_text(json.dumps(record), encoding="utf-8")
    return added


def own_fields(ours: dict[str, Any], diagonal: float, job_dir: Path | None = None) -> Any:
    """The fields of the sizing set that ClearFEA sets itself (M20.4c): vertices and gaps; and the
    sizes of the thin curved walls whose faces crossed in an earlier try (M20.47)."""

    def add() -> list[tuple[int, float]]:
        config = ours.get("field") or {}
        max_size, growth = float(config.get("maxSize", 0)), float(config.get("growth", 1.2))
        added: list[tuple[int, float]] = []
        for item in ours.get("vertexSizes", []):
            tags = vertex_points(item["points"], diagonal, str(config.get("unit", "m")))
            size = float(item["size"])
            added.append((vertex_field(tags, size, max_size, growth), size))
        for item in ours.get("gaps", []):
            added.append(gap_field(list(item["faces"]), int(item["cellsAcross"]), max_size, growth))
        if ours.get("thinWalls"):
            import gmsh

            largest = float(gmsh.option.getNumber("Mesh.MeshSizeMax")) or math.inf
            added += wall_fields(ours["thinWalls"], largest, job_dir)
        return added

    return add


def crossings_kept(report: Any, job_dir: Path) -> Any:
    """``report`` (the engine's self-intersection report after a failed volume mesh), with the
    pairs of faces it found written to `CROSSINGS` (M20.47)."""

    def kept(log: Any) -> list[dict[str, Any]]:
        groups = report(log)
        rows = [{"faces": [int(f) for f in g["faces"]], "pairs": int(g["pairs"])} for g in groups]
        (job_dir / CROSSINGS).write_text(json.dumps(rows), encoding="utf-8")
        return groups

    return kept


def hard_sizes(items: list[dict[str, Any]]) -> dict[tuple[int, int], float]:
    """The size each entity of a hard local size holds (SPEC 4.2): its faces and edges, and the
    edges bounding its faces, each at the smallest local size on it, hard or soft, so that a finer
    size on the same entity still wins."""
    import gmsh

    def entities(scope: str, tags: list[int]) -> set[tuple[int, int]]:
        if scope == "edges":
            return {(1, t) for t in tags}
        faces = set(tags)
        if scope == "bodies":
            faces = {
                abs(f)
                for _, f in gmsh.model.getBoundary(
                    [(3, t) for t in tags], combined=False, oriented=False
                )
            }
        edges = {
            abs(c)
            for _, c in gmsh.model.getBoundary(
                [(2, f) for f in faces], combined=False, oriented=False
            )
        }
        return {(2, f) for f in faces} | {(1, c) for c in edges}

    covered = [
        (entities(item["scope"], list(item["tags"])), float(item["size"]), bool(item["hard"]))
        for item in items
    ]
    held: dict[tuple[int, int], float] = {}
    for found, size, hard in covered:
        if hard:
            for entity in found:
                held[entity] = min(held.get(entity, size), size)
    for found, size, _ in covered:
        for entity in found & held.keys():
            held[entity] = min(held[entity], size)
    return held


def hold_hard_sizes(held: dict[tuple[int, int], float], regions: list[dict[str, Any]]) -> None:
    """Gmsh's size callback: on an entity of a hard size, that size, or a region's finer size where
    the point is inside the region; everywhere else the size Gmsh worked out."""
    import gmsh

    from .sizing import Region

    zones = [
        Region(
            shape=r["shape"],
            centre=tuple(r["centre"]),
            size=float(r["size"]),
            radius=r.get("radius"),
            extents=None if r.get("extents") is None else tuple(r["extents"]),
        )
        for r in regions
    ]

    def size_at(dim: int, tag: int, x: float, y: float, z: float, lc: float) -> float:
        hard = held.get((dim, tag))
        if hard is None:
            return lc
        return min([hard] + [zone.size for zone in zones if zone.holds(x, y, z)])

    gmsh.model.mesh.setSizeCallback(size_at)


def hold_hard_edges(
    held: dict[tuple[int, int], float], regions: list[dict[str, Any]], divided: set[int]
) -> int:
    """Each edge of a hard size cut into as many equal segments as its size gives (a transfinite
    curve), since Gmsh's curvature sizing of an edge (the engine's Mesh.MeshSizeFromCurvature)
    is applied after the size callback. An edge with divisions of its own, or that reaches into a
    region, is left to them and to the callback. Returns the number of edges held."""
    import gmsh

    boxes = [_region_box(r) for r in regions]
    count = 0
    for (dim, tag), size in sorted(held.items()):
        if dim != 1 or tag in divided:
            continue
        box = gmsh.model.getBoundingBox(1, tag)
        if any(_overlap(box, other) for other in boxes):
            continue
        length = gmsh.model.occ.getMass(1, tag)
        ends = gmsh.model.getBoundary([(1, tag)], combined=False, oriented=False)
        closed = len({abs(t) for _, t in ends}) < 2
        segments = max(3 if closed else 1, math.ceil(length / size - 1e-9))
        gmsh.model.mesh.setTransfiniteCurve(tag, segments + 1)
        count += 1
    return count


def _region_box(region: dict[str, Any]) -> tuple[float, ...]:
    centre = region["centre"]
    if region["shape"] == "sphere":
        half = [float(region["radius"])] * 3
    else:
        half = [float(e) / 2 for e in region["extents"]]
    return tuple([c - h for c, h in zip(centre, half, strict=True)]) + tuple(
        [c + h for c, h in zip(centre, half, strict=True)]
    )


def _overlap(a: tuple[float, ...], b: tuple[float, ...]) -> bool:
    return all(a[k] <= b[k + 3] and b[k] <= a[k + 3] for k in range(3))


def held_hard(
    build: Any,
    items: list[dict[str, Any]],
    regions: list[dict[str, Any]],
    divided: list[int] | None = None,
) -> Any:
    """``build`` (the engine's build_fields), then the hard sizes held: on faces by Gmsh's size
    callback, on edges by a count of segments as well."""

    def build_fields(*args: Any, **kwargs: Any) -> Any:
        notes = build(*args, **kwargs)
        held = hard_sizes(items)
        if held:
            hold_hard_sizes(held, regions)
            edges = hold_hard_edges(held, regions, set(divided or []))
            emit(
                "log",
                level="info",
                text=f"Hard sizes held on {len(held)} faces and edges ({edges} edges by count)",
            )
        return notes

    return build_fields


#: What a try of the engine's child counted, for the next try of the same job (`Tried`).
TRIED = "tried.json"


class Tried:
    """What this try counts of each body, kept in ``TRIED`` for the next try of the job, and what
    the try before it counted (M20.58, ADR-318): the triangles foretold before the surface mesh
    (`counting.before_surface`) and the real count of a body the engine refused after its volume
    mesh, with the bodies whose narrow gaps or proximity the try left out."""

    def __init__(self, job_dir: Path, ours: dict[str, Any]) -> None:
        self.path = job_dir / TRIED
        try:
            before = json.loads(self.path.read_text())
        except (OSError, ValueError):
            before = {}
        self.path.unlink(missing_ok=True)
        self.before = before if isinstance(before, dict) else {}
        self.now: dict[str, Any] = {
            "narrowGapsLeftOut": sorted(int(b) for b in ours.get("narrowGapsLeftOut", [])),
            "proximityOff": sorted(int(b) for b in ours.get("proximityOff", [])),
            "proximityOffBeside": ours.get("proximityOffBeside", {}),
            "foretold": {},
            "real": {},
        }

    def _write(self) -> None:
        self.path.write_text(json.dumps(self.now), encoding="utf-8")

    def foretold(self, counts: dict[int, int], growth: float, cap: int) -> dict[int, int]:
        """This try's triangles foretold kept; the bodies it would mesh over ``cap`` again
        (`counting.again`): those whose narrow gaps this try leaves out and the try before did
        not, where nothing else changed and the engine refused them after their volume mesh."""
        self.now["foretold"] = {str(b): int(n) for b, n in counts.items()}
        self._write()
        before = self.before
        if not before.get("real") or any(
            before.get(key) != self.now[key] for key in ("proximityOff", "proximityOffBeside")
        ):
            return {}
        left_out = set(self.now["narrowGapsLeftOut"]) - {
            int(b) for b in before.get("narrowGapsLeftOut", [])
        }
        return counting.again(
            {int(b): int(n) for b, n in before["real"].items()},
            {int(b): int(n) for b, n in before.get("foretold", {}).items()},
            counts,
            left_out,
            growth,
            cap,
        )

    def refused(self, check: Any) -> Any:
        """The engine's ``check_linear``, each body it refuses after its volume mesh kept with its
        real count."""

        def check_linear(*args: Any, **kwargs: Any) -> Any:
            try:
                return check(*args, **kwargs)
            except Exception as error:
                rows = getattr(error, "rows", None) or []
                self.now["real"] = {
                    str(int(r["body"])): int(r["elements"])
                    for r in rows
                    if isinstance(r.get("body"), int | float) and not r.get("hex")
                }
                self._write()
                raise

        return check_linear


def before_the_surface(build: Any, engine_input: dict[str, Any], tried: Tried | None = None) -> Any:
    """``build`` (the engine's build_fields) held to `counting.before_surface` with the engine's
    own sizes of proximity's faces, its per-body limit and its rows, and a body a try would mesh
    over the limit again refused with them (``tried``, M20.58)."""
    from mesh0_mesher.worker import part_cap
    from mesh0_mesher.worker.sizing import proximity_sizes

    cap_tets = part_cap.tet_cap(engine_input.get("max_tets_per_part"))
    names = {int(k): str(v) for k, v in (engine_input.get("body_names") or {}).items()}

    def rows(over: dict[int, int], hmax: float, hmin: float, order: int) -> list[dict[str, Any]]:
        return part_cap.over_cap(over, cap_tets, order, "tetrahedral", hmax, hmin, names)

    def log(text: str) -> None:
        emit("log", level="info", text=text)

    return counting.before_surface(
        build,
        proximity_sizes,
        counting.faces_and_bodies,
        cap_tets,
        part_cap.PartCapError,
        rows,
        lambda r: part_cap.message(r, "estimate"),
        log,
        (lambda counts, growth: tried.foretold(counts, growth, cap_tets)) if tried else None,
    )


def main(argv: list[str]) -> int:
    job_dir = Path(argv[1])
    ours = json.loads((job_dir / MESH_INPUT).read_text())
    engine_input = json.loads((job_dir / "input.json").read_text())
    reference = Topology.model_validate_json(Path(ours["topology"]).read_bytes())
    scaling = float(ours["scaling"])
    try:
        if ours["independent"]:
            emit("progress", progress=0, phase="check", message="Reading the model for its check")
            kind, wrong = independent_read(
                Path(engine_input["source_path"]), float(ours["independentScaling"]), reference
            )
            if wrong:
                what = "Faces" if kind == "faces" else "The solids of bodies"
                emit(
                    "error",
                    error=f"{what} {wrong} differ from topology.json when Gmsh reads the model.",
                    category="platform_fault",
                    cause="topology_mismatch",
                )
                return 3
        else:
            emit(
                "log",
                level="info",
                text="The import healed this model: only the engine's read of it is checked",
            )
    except Exception as error:  # reported to the parent, which fails the job as a platform fault
        emit("error", error=f"{type(error).__name__}: {error}", traceback=traceback.format_exc())
        return 2

    from mesh0_mesher.worker import mesh_worker

    # The engine's _run calls its module's load_geometry; ClearFEA's check follows each call.
    mesh_worker.load_geometry = checked(mesh_worker.load_geometry, reference, scaling)
    # A body that folds back on itself refused (M20.51), and how the faces meet where the
    # mesher stops, or which are beside elements that came out flat, read for the refusal.
    (job_dir / SHARP_EDGES).unlink(missing_ok=True)
    mesh_worker.load_geometry = edges_read(
        mesh_worker.load_geometry, {e.tag for e in reference.edges or []}
    )
    mesh_worker.ipc.error = place_told(mesh_worker.ipc.error, job_dir)
    # ClearFEA's local sizes on bodies, inside the bodies only, and its other fields (M20.4c).
    sizes = [(list(item["bodies"]), float(item["size"])) for item in ours.get("bodySizes", [])]
    others = (
        own_fields(ours, reference.size, job_dir)
        if ours.get("vertexSizes") or ours.get("gaps") or ours.get("thinWalls")
        else None
    )
    engine_build = mesh_worker.build_fields
    # What this try counts, for the next, and what the try before counted (M20.58).
    tried = Tried(job_dir, ours)
    if (
        ours.get("surfaceCount")
        and ours.get("proximityFloor") is not None
        and engine_input.get("mode", "mesh") == "mesh"
    ):
        # A body whose faces proximity capture sizes into far more triangles than its limit is
        # refused before its surface mesh is made (M20.47, ADR-284).
        engine_build = before_the_surface(engine_build, engine_input, tried)
    build = inside_bodies(sampled_as_before(engine_build), sizes, others)
    if ours.get("hard"):
        build = held_hard(build, ours["hard"], ours.get("regions", []), ours.get("divided"))
    # Each size field measured only where it can reach (M20.58).
    mesh_worker.build_fields = near_only(build)
    # The gaps found once per job, whatever try asks again (M20.58).
    mesh_worker.find_proximity = found_once(
        mesh_worker.find_proximity, job_dir, Path(engine_input["source_path"])
    )
    if ours.get("proximityFloor") is not None:
        left_out = set(ours.get("narrowGapsLeftOut", []))
        off = set(ours.get("proximityOff", []))
        faces_of = {f.tag: set(f.bodies) & left_out for f in reference.faces}
        off_faces = {f.tag: set(f.bodies) & off for f in reference.faces}
        mesh_worker.find_proximity = narrow_gaps_left_out(
            mesh_worker.find_proximity,
            float(ours["proximityFloor"]),
            faces_of,
            job_dir,
            off_faces,
        )
    mesh_worker.apply_global = no_point_sizes(mesh_worker.apply_global)
    # The faces whose surface meshes cross when the volume mesh fails, for the next try (M20.47).
    from mesh0_mesher.worker import intersect

    (job_dir / CROSSINGS).unlink(missing_ok=True)
    intersect.report = crossings_kept(intersect.report, job_dir)
    # ClearFEA's own count of each body from its surface mesh in the engine's per-body check, and
    # the bodies' counts added up against the whole mesh's limit, before the volume mesh (M20.40).
    from mesh0_mesher.worker import part_cap

    from . import meshing

    def again(rows: list[dict[str, Any]]) -> bool:
        refused = child.Outcome(returncode=1, error={"error": "", "part_cap": rows})
        return meshing.meshes_again(refused, job_dir, reference)

    counting.install(
        part_cap,
        int(ours.get("elementLimit", MAX_ELEMENTS)),
        again,
        count=bool(ours.get("surfaceCount")),
    )
    part_cap.check_linear = tried.refused(part_cap.check_linear)
    # SPEC 4.11's curving rule in place of the engine's straightening (M20.9a).
    from mesh0_mesher.worker import high_order

    high_order.straighten_invalid = curving.in_place_of(high_order.straighten_invalid, job_dir)
    # Automatic repair held to SPEC 4.11 (M20.9b): no face leaves the mesh, faces between bodies
    # stay, and the curving is ClearFEA's own.
    if ours.get("repair") is not None:
        repairing.install(job_dir, ours["repair"])
    # One-to-one sweeps held to SPEC 4.10's rules (M20.8a), and every body's method recorded.
    kept = None
    if ours.get("sweep") is not None:
        from mesh0_mesher.worker import hex_sweep

        kept = sweeping.install(hex_sweep, ours["sweep"], job_dir)
    elif ours.get("kept"):
        kept = sweeping.Kept(extra=list(ours["kept"]))
    mesh_worker.main(str(job_dir))
    if kept is not None:
        sweeping.record(kept, job_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
