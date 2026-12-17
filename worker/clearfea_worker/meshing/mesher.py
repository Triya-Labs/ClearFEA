# SPDX-License-Identifier: AGPL-3.0-or-later
"""The mesh job's own parts: the checks before meshing and ClearFEA's files of a mesh (ADR-023,
ADR-028; M20.4b, ADR-223).

Since M20.4b the engine meshes, behind the adapter (`prep/meshing.py`): this module keeps what
ClearFEA decides and writes itself. Before anything runs, the sizes are checked against the
preparation's topology (`check_local`, `check_size`); the model read for meshing is compared
with `topology.json` (`topology_mismatch`), so the tags a simulation refers to are the ones that
get meshed. From the engine's mesh, every surface triangle is matched to the tetrahedron face
with the same corner nodes, which gives the face-to-element map in mesh.bin
(packages/spec/volume-mesh.md); since version 3 of that file (M20.4a, ADR-212) each body is a
block of tetrahedra, and the faces where two bodies touch (topology.json's bonds) are listed
with the side whose mesh is finer. The mesh display file uses the display mesh format.
"""

import math
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any

from ..geometry.display import ALL_SIDES, FacePatch
from ..spec.geometry_schema import Topology
from ..spec.jobs_schema import FailureCategory
from ..spec.simulation_schema import MeshQuality, MeshResult
from ..units import from_si
from .volume import (
    C3D20,
    TETRAHEDRON,
    ElementType,
    Interface,
    VolumeMesh,
    finer_face,
)

#: Re-imports of the same file with the same versions agree exactly (ADR-023); this is
#: the M1.1 spike's tolerance, relative to the face area and to the model size.
REIMPORT_TOLERANCE = 1e-9


def no_extent(length: float, size: float) -> bool:
    """Whether an edge of ``length`` is a point at a model of ``size``: a pole edge (a sphere's
    pole, a cone's apex, the tip of a drill's point), whose length on each read is round-off of
    order 1e-13 of the model and differs between reads (M20.16). Gmsh gives it no segments."""
    return length <= REIMPORT_TOLERANCE * size


#: The most tetrahedra the mesher makes. What a run may solve is less, per solver and element
#: order (packages/spec/estimator.json, ADR-063); the 2-million-element design target is dropped.
MAX_ELEMENTS = 2_000_000

#: Gmsh fills a body with about 4.5 tetrahedra per size**3 of volume (measured on the test
#: block); 6 keeps the estimate on the high side, so a refused mesh is truly too large.
ELEMENTS_PER_SIZE_CUBED = 6.0

#: How fast elements grow away from a local size on a face or edge: the size at distance d
#: is the local size plus GROWTH * d, up to the global size, so neighbouring elements differ
#: by about 20 percent (ADR-045).
GROWTH = 0.2

#: Gmsh element types: tetrahedra and the triangles on their faces, by element order.
_TETRAHEDRON = {1: 4, 2: 11}
_TRIANGLE = {1: 2, 2: 9}
_LINE = {1: 1, 2: 8}
#: Gmsh's 20-node hexahedron and the 8-node quadrilateral on its faces, which a swept body holds
#: (M20.8a). Hexahedra are quadratic only at launch (ADR-210 reading 1).
_HEXAHEDRON = {2: 17}
_QUADRANGLE = {2: 16}
#: The sides of a quadrilateral's two display triangles (a, b, c) and (a, c, d) that are its own:
#: a-b and b-c (bits 0 and 1), then c-d and d-a (bits 1 and 2); the diagonal a-c is neither's.
QUAD_HALVES = (0b011, 0b110)
#: Gmsh's hexahedra of either order, for the shape measure of `quality`.
_HEXAHEDRA = frozenset({5, 17})


class MeshFailure(Exception):
    """The mesh cannot be made. ``category`` says who is at fault; ``message`` what to do;
    ``evidence`` (a `prep.evidence.Evidence`) what stopped it, by entity (SPEC 4.5, M20.9d)."""

    def __init__(
        self, category: FailureCategory, cause: str, message: str, evidence: Any = None
    ) -> None:
        super().__init__(message)
        self.category = category
        self.cause = cause
        self.message = message
        self.evidence = evidence


@dataclass(frozen=True)
class LocalSize:
    """A local size in metres on faces, edges or bodies (``scope``), by tag, or on vertices, by
    where they are (``points``, metres; M20.4c)."""

    scope: str
    tags: tuple[int, ...]
    size: float
    #: The size as the user entered it, for messages.
    text: str
    #: For scope vertices: each vertex's x, y, z in metres (M20.4c).
    points: tuple[tuple[float, float, float], ...] = ()
    #: A hard size (SPEC 4.2, M20.4c); soft otherwise.
    hard: bool = False


@dataclass(frozen=True)
class MeshOutput:
    result: MeshResult
    mesh_path: Path
    display_path: Path
    #: Each element's metrics and gate rows (M20.9c); None where no file was written.
    quality_path: Path | None = None


def topology_mismatch(reference: Topology, current: Topology) -> list[int]:
    """Tags of faces whose identity differs between topology.json and this import."""
    ref = {f.tag: f for f in reference.faces}
    cur = {f.tag: f for f in current.faces}
    wrong = set(ref) ^ set(cur)
    for tag in set(ref) & set(cur):
        a, b = ref[tag], cur[tag]
        moved = math.dist(a.centroid, b.centroid) > REIMPORT_TOLERANCE * reference.size
        resized = abs(a.area - b.area) > REIMPORT_TOLERANCE * a.area
        if moved or resized or a.bodies != b.bodies or a.gmsh_type != b.gmsh_type:
            wrong.add(tag)
    if reference.edges is not None:
        ref_edges = {e.tag: e for e in reference.edges}
        cur_edges = {e.tag: e for e in current.edges or []}
        wrong_edges = set(ref_edges) ^ set(cur_edges)
        for tag in set(ref_edges) & set(cur_edges):
            a, b = ref_edges[tag], cur_edges[tag]
            moved = any(
                abs(p - q) > REIMPORT_TOLERANCE * reference.size
                for p, q in zip(a.bbox, b.bbox, strict=True)
            )
            resized = abs(a.length - b.length) > REIMPORT_TOLERANCE * a.length and not (
                no_extent(a.length, reference.size) and no_extent(b.length, reference.size)
            )
            if moved or resized or a.faces != b.faces:
                wrong_edges.add(tag)
        # An edge that differs makes the faces it bounds suspect too.
        for tag in wrong_edges:
            edge = ref_edges.get(tag) or cur_edges[tag]
            wrong.update(edge.faces)
    ref_bodies = {b.tag: b.faces for b in reference.bodies}
    cur_bodies = {b.tag: b.faces for b in current.bodies}
    if ref_bodies != cur_bodies:
        wrong.update(f for faces in (*ref_bodies.values(), *cur_bodies.values()) for f in faces)
    return sorted(wrong)


def _graded(size: float, local: float, spread: Callable[[float], float]) -> float:
    """Elements in the zone where the size grows from ``local`` to ``size``.

    ``spread(d)`` is the area of the zone's surface at distance d from the entity, so the
    zone's volume element is spread(d) dd and it holds ELEMENTS_PER_SIZE_CUBED per size**3.
    Integrated with the midpoint rule over steps that are even in log(size).
    """
    if local >= size:
        return 0.0
    steps = 200
    total = 0.0
    ratio = size / local
    for k in range(steps):
        s0 = local * ratio ** (k / steps)
        s1 = local * ratio ** ((k + 1) / steps)
        s = math.sqrt(s0 * s1)
        d = (s - local) / GROWTH
        total += ELEMENTS_PER_SIZE_CUBED * spread(d) / s**3 * (s1 - s0) / GROWTH
    return total


def estimated_elements(
    reference: Topology, size: float, local: tuple[LocalSize, ...] = ()
) -> float:
    """Elements a mesh will have, on the high side (ADR-028 item 5, ADR-045).

    A local size adds the elements of its zone: a face's zone is the parallel set of the face
    on the body's side (its area, its perimeter rounded off as a half tube, its corners as a
    half sphere), an edge's a tube with round ends, and a body is filled at its local size.
    """
    volume = sum(b.volume for b in reference.bodies)
    total = ELEMENTS_PER_SIZE_CUBED * volume / size**3
    faces = {f.tag: f for f in reference.faces}
    edges = {e.tag: e for e in reference.edges or []}
    bodies = {b.tag: b for b in reference.bodies}
    for item in local:
        for _ in item.points:
            # A vertex's zone is a ball.
            total += _graded(size, item.size, lambda d: 4 * math.pi * d * d)
        for tag in item.tags:
            if item.scope == "bodies":
                total += ELEMENTS_PER_SIZE_CUBED * bodies[tag].volume / item.size**3
            elif item.scope == "faces":
                area = faces[tag].area
                perimeter = sum(e.length for e in edges.values() if tag in e.faces)
                if not edges:  # a geometry imported before M2.8: a square face's perimeter
                    perimeter = 4 * math.sqrt(area)
                sides = max(len(faces[tag].bodies), 1)
                total += sides * _graded(
                    size,
                    item.size,
                    lambda d, a=area, p=perimeter: a + math.pi * p * d / 2 + 2 * math.pi * d * d,
                )
            else:
                length = edges[tag].length
                total += _graded(
                    size,
                    item.size,
                    lambda d, n=length: 2 * math.pi * n * d + 4 * math.pi * d * d,
                )
    return total


def _length(value: float, unit: str) -> str:
    return f"{from_si(value, unit, 'length'):.3g} {unit}"


def _round_up(value: float, digits: int = 3) -> float:
    """``value`` rounded up to ``digits`` significant digits."""
    step = 10 ** (math.floor(math.log10(value)) - digits + 1)
    return math.ceil(value / step) * step


def check_local(reference: Topology, size: float, unit: str, local: tuple[LocalSize, ...]) -> None:
    """Refuses local sizes larger than the global size and tags the geometry does not have."""
    known = {
        "faces": {f.tag for f in reference.faces},
        "edges": {e.tag for e in reference.edges or []},
        "bodies": {b.tag for b in reference.bodies},
    }
    noun = {"faces": "face", "edges": "edge", "bodies": "body", "vertices": "vertex"}
    for item in local:
        unknown = [t for t in item.tags if t not in known.get(item.scope, set())]
        if unknown:
            hint = (
                " Upload the STEP file again to pick its edges."
                if item.scope == "edges" and reference.edges is None
                else ""
            )
            raise MeshFailure(
                "user_fault",
                "unknown_tags",
                f"The local size of {item.text} names {noun[item.scope]} "
                f"{', '.join(map(str, unknown))}, which the geometry does not have.{hint}",
            )
        if item.size > size * (1 + 1e-9):
            raise MeshFailure(
                "user_fault",
                "local_size_too_large",
                f"A local size of {item.text} is larger than the global size of "
                f"{_length(size, unit)}. Local sizes make the mesh finer; enter one no larger "
                "than the global size, or make the global size larger.",
            )


def check_size(
    reference: Topology,
    size: float,
    unit: str,
    local: tuple[LocalSize, ...] = (),
    zones: tuple[tuple[str, float], ...] = (),
) -> None:
    """Refuses sizes that would give more elements than a Phase 0 mesh may have. ``zones`` are
    the elements other items add (the sizing set's regions and gaps, M20.4c), each with the words
    that name it."""
    estimate = estimated_elements(reference, size, local) + sum(n for _, n in zones)
    if estimate <= MAX_ELEMENTS:
        return
    if zones:
        name, most = max(zones, key=lambda zone: zone[1])
        raise MeshFailure(
            "user_fault",
            "mesh_too_large",
            f"These mesh sizes would give about {_round_up(estimate, 2):,.0f} elements, more "
            f"than the {MAX_ELEMENTS:,} ClearFEA can mesh; {name} alone gives about "
            f"{_round_up(most, 2):,.0f}. Make it coarser: a larger element size, a smaller "
            "region, or fewer cells across a gap.",
        )
    if local:
        raise MeshFailure(
            "user_fault",
            "mesh_too_large",
            f"These mesh sizes would give about {_round_up(estimate, 2):,.0f} elements, more "
            f"than the {MAX_ELEMENTS:,} ClearFEA can mesh. Make the local sizes larger, or put "
            "them on fewer faces, edges or bodies.",
        )
    volume = sum(b.volume for b in reference.bodies)
    smallest = (ELEMENTS_PER_SIZE_CUBED * volume / MAX_ELEMENTS) ** (1 / 3)
    # Rounded up, so the size suggested is one that passes this check.
    suggestion = _round_up(from_si(smallest, unit, "length"))
    raise MeshFailure(
        "user_fault",
        "mesh_too_large",
        f"A mesh size of {_length(size, unit)} would give about {_round_up(estimate, 2):,.0f} "
        f"elements, more than the {MAX_ELEMENTS:,} ClearFEA can mesh. Enter a mesh size of "
        f"at least {suggestion:.3g} {unit}.",
    )


def quality(gmsh: ModuleType) -> MeshQuality:
    """The mesh's quality summary: element shape and the smallest scaled Jacobian. Shape is Gmsh's
    gamma for a tetrahedron; Gmsh gives no gamma for a hexahedron (it answers 0), so a swept
    body's elements are measured by Gmsh's SICN, 1 for a cube, the shape measure Gmsh defines for
    both (M20.8a)."""
    shapes: list[float] = []
    jacobian = math.inf
    for _, body in gmsh.model.getEntities(3):
        types, tags, _ = gmsh.model.mesh.getElements(3, body)
        measure = "minSICN" if int(types[0]) in _HEXAHEDRA else "gamma"
        shapes.extend(float(q) for q in gmsh.model.mesh.getElementQualities(tags[0], measure))
        jacobian = min(
            jacobian, *(float(q) for q in gmsh.model.mesh.getElementQualities(tags[0], "minSJ"))
        )
    histogram = [0] * 10
    for q in shapes:
        histogram[min(max(int(q * 10), 0), 9)] += 1
    return MeshQuality(
        shape_min=min(shapes),
        shape_mean=sum(shapes) / len(shapes),
        shape_histogram=histogram,
        jacobian_min=jacobian,
    )


def _volume_mesh(gmsh: ModuleType, order: int) -> tuple[VolumeMesh, list[FacePatch]]:
    """ClearFEA's volume mesh of the Gmsh model: one block per body, tetrahedra of ``order``, or
    for a swept body 20-node hexahedra (M20.8a; quadratic only, ADR-210 reading 1), with each
    surface element of a face matched to the element face with the same corners (a triangle to a
    tetrahedron's face, a quadrilateral to a hexahedron's), the segments along each edge, and the
    display patches (a quadrilateral drawn as two triangles through its corners, whose shared
    diagonal is marked as no element edge, so the viewer draws the quadrilateral's four sides
    alone: M20.56, ADR-314). A face two bodies share (share topology, M20.6b) is matched on both
    sides: its surface elements must each be the face of an element of every body the face
    bounds."""
    model = gmsh.model
    tags, coords, _ = model.mesh.getNodes()
    index = {int(t): i for i, t in enumerate(tags)}
    positions = [float(c) for c in coords]
    allowed = {_TETRAHEDRON[order]: TETRAHEDRON[order]}
    if order in _HEXAHEDRON:
        allowed[_HEXAHEDRON[order]] = C3D20

    elements: list[int] = []
    bodies: dict[int, tuple[int, int]] = {}
    types: dict[int, int] = {}
    # Each element's first node in ``elements`` and its corner faces, for the face map below.
    starts: list[int] = []
    shapes: list[ElementType] = []
    for _, body in sorted(model.getEntities(3)):
        found, _, nodes = model.mesh.getElements(3, body)
        kinds = [int(t) for t in found]
        if len(kinds) != 1 or kinds[0] not in allowed:
            raise MeshFailure(
                "platform_fault", "unexpected_elements", f"Body {body} has element types {found}."
            )
        kind = allowed[kinds[0]]
        if kind.shape != "tetrahedron":
            types[body] = kind.code
        first = len(starts)
        for k in range(len(nodes[0]) // kind.nodes):
            starts.append(len(elements) + k * kind.nodes)
            shapes.append(kind)
        elements.extend(index[int(n)] for n in nodes[0])
        bodies[body] = (first, len(starts) - first)

    # Surface elements by their sorted corner nodes, then each element face looked up.
    surface_of: dict[tuple[int, ...], tuple[int, int]] = {}
    patches = []
    for _, face in sorted(model.getEntities(2)):
        found, _, nodes = model.mesh.getElements(2, face)
        local: dict[int, int] = {}
        patch_positions: list[float] = []
        triangles: list[int] = []
        # Which sides of each triangle are element edges (display.py): all three of a triangle's,
        # two of each half of a quadrilateral's, the diagonal between them in neither.
        sides: list[int] = []
        count = 0
        for kind, flat_tags in zip(found, nodes, strict=True):
            if int(kind) == _TRIANGLE[order]:
                per, corners_of = (3 if order == 1 else 6), 3
            elif int(kind) == _QUADRANGLE.get(order):
                per, corners_of = 8, 4
            else:
                raise MeshFailure(
                    "platform_fault",
                    "unexpected_elements",
                    f"Face {face} has element types {found}.",
                )
            flat = [index[int(n)] for n in flat_tags]
            for k in range(len(flat) // per):
                corners = flat[k * per : k * per + corners_of]
                key = tuple(sorted(corners))
                if key in surface_of:
                    raise MeshFailure(
                        "platform_fault",
                        "face_map",
                        f"A surface element lies on faces {face} and another.",
                    )
                surface_of[key] = (face, count)
                count += 1
                for n in corners:
                    if n not in local:
                        local[n] = len(local)
                        patch_positions.extend(positions[3 * n : 3 * n + 3])
                if corners_of == 3:
                    triangles.extend(local[n] for n in corners)
                    sides.append(ALL_SIDES)
                else:
                    a, b, c, d = (local[n] for n in corners)
                    triangles.extend((a, b, c, a, c, d))
                    sides.extend(QUAD_HALVES)
        quads = any(s != ALL_SIDES for s in sides)
        patches.append(FacePatch(face, patch_positions, triangles, sides if quads else None))

    faces: dict[int, list[tuple[int, int]]] = {face: [] for _, face in model.getEntities(2)}
    # A face lies on the elements of every body it bounds: one body's, or, where bodies share a
    # face (share topology, M20.6b), each surface element is the face of an element on both sides.
    sides = {face: len(model.getAdjacencies(2, face)[0]) for _, face in model.getEntities(2)}
    hits: dict[tuple[int, ...], int] = {}
    for e, (at, kind) in enumerate(zip(starts, shapes, strict=True)):
        corners = elements[at : at + kind.nodes]
        for local_face, face_corners in enumerate(kind.faces):
            key = tuple(sorted(corners[c] for c in face_corners))
            hit = surface_of.get(key)
            if hit is not None:
                faces[hit[0]].append((e, local_face))
                hits[key] = hits.get(key, 0) + 1
    wrong = sum(1 for key, (face, _) in surface_of.items() if hits.get(key, 0) != sides[face])
    if wrong:
        raise MeshFailure(
            "platform_fault",
            "face_map",
            f"{wrong} of {len(surface_of)} surface elements are not the face of an element of "
            "each body their face bounds.",
        )
    # The segments along each edge (ADR-105), for supports on edges: Gmsh's line elements,
    # whose nodes are the two ends and then, for order 2, the middle node.
    edges: dict[int, list[int]] = {}
    for _, curve in sorted(model.getEntities(1)):
        found, _, nodes = model.mesh.getElements(1, curve)
        if len(found) == 0:
            # A pole edge has no segments; mesh_mismatches holds that to the topology's length.
            edges[curve] = []
            continue
        if [int(t) for t in found] != [_LINE[order]]:
            raise MeshFailure(
                "platform_fault", "unexpected_elements", f"Edge {curve} has element types {found}."
            )
        edges[curve] = [index[int(n)] for n in nodes[0]]
    return VolumeMesh(order, positions, elements, bodies, faces, edges, types), patches


def interfaces(mesh: VolumeMesh, reference: Topology) -> tuple[Interface, ...]:
    """The faces where two bodies touch, topology.json's candidate bonds (M4.2), each with the
    face whose mesh is finer (ADR-212). A geometry imported before M4.2 has none listed."""
    pairs = sorted({(min(bond.faces), max(bond.faces)) for bond in reference.bonds or []})
    return tuple(Interface((a, b), finer_face(mesh, a, b)) for a, b in pairs)


def mesh_geometry(
    step: Path,
    reference: Topology,
    out_dir: Path,
    *,
    scaling: float,
    size: float,
    unit: str,
    order: int,
    local: tuple[LocalSize, ...] = (),
    model: Path | None = None,
) -> MeshOutput:
    """Meshes the geometry of ``step`` with a global ``size`` and ``local`` sizes in metres
    through the engine (`prep/meshing.py`); writes mesh.bin and display.bin.

    ``reference`` is the preparation's topology.json; ``model`` a prepare job's model.brep, when
    the preparation is one a recipe made (the STEP file is then not read). ``unit`` is the unit the
    user entered the size in, used only in messages. Raises MeshFailure when the mesh cannot be
    made, and the adapter's own exceptions when ClearFEA is at fault.
    """
    from ..prep.meshing import mesh_preparation

    return mesh_preparation(
        model or step,
        reference,
        out_dir,
        prepared=model is not None,
        scaling=scaling,
        size=size,
        unit=unit,
        order=order,
        local=local,
    )
