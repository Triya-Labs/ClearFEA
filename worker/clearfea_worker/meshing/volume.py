# SPDX-License-Identifier: AGPL-3.0-or-later
"""The volume mesh file (mesh.bin): nodes, elements in one block per body, element faces by face
tag, the mesh segments along each edge (since version 2, ADR-105) and, since version 3, the type
of each block's elements and the faces where two bodies meet (SPEC 4.9, ADR-212).

Format version 3, little-endian, described for readers in packages/spec/volume-mesh.md:

    header     b"CFVM", then uint32 version, order, nodeCount, elementCount, nodeIndexCount,
               blockCount, faceCount, entryCount, edgeCount, segmentCount, interfaceCount
    positions  float64 x, y, z per node, in metres
    elements   uint32 node indices, block by block, in Gmsh's node order of each element type
    blocks     per body: int32 bodyTag, uint32 typeCode, nodesPerElement, firstElement,
               elementCount (ELEMENT_TYPES)
    faces      per face: int32 faceTag, uint32 firstEntry, entryCount
    entries    per element face: uint32 element, uint32 localFace (ElementType.faces)
    edges      per edge: int32 edgeTag, uint32 firstSegment, segmentCount
    segments   uint32 node indices, 2 or 3 per segment: its two ends, then its middle node
    interfaces per pair of touching faces of two bodies: int32 faceTag, int32 faceTag (smaller
               first), uint32 finer (0: the first face has the finer mesh, 1: the second)

Version 1 (meshes made before M9's edge supports) and version 2 (tetrahedra only, a body table
instead of blocks, no interfaces) are still read: a stored run must always open.

Physics-critical (CLAUDE.md): the deck generator and the result reader read the mesh through
this module only.
"""

import math
import struct
import sys
from array import array
from bisect import bisect_right
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

MAGIC = b"CFVM"
VERSION = 3
_HEADER_V1 = struct.Struct("<4sIIIIIII")
_HEADER_V2 = struct.Struct("<4sIIIIIIIII")
_HEADER = struct.Struct("<4sIIIIIIIIIII")
_RANGE = struct.Struct("<iII")
_BLOCK = struct.Struct("<iIIII")
_INTERFACE = struct.Struct("<iiI")

#: Corner nodes of each local face of a tetrahedron, in Gmsh's corner numbering.
TET_FACES = ((0, 1, 2), (0, 1, 3), (0, 2, 3), (1, 2, 3))

#: Corner nodes of each local face of a hexahedron, in Gmsh's corner numbering, going round the
#: face (Gmsh's own face order). Corner k sits at x = -1 for k in 0, 3, 4, 7 and +1 otherwise,
#: y = -1 for k in 0, 1, 4, 5 and +1 otherwise, z = -1 for k < 4 and +1 otherwise.
HEX_FACES = ((0, 3, 2, 1), (0, 1, 5, 4), (0, 4, 7, 3), (1, 2, 6, 5), (2, 3, 7, 6), (4, 5, 6, 7))


@dataclass(frozen=True)
class ElementType:
    """An element type a block of a version 3 file may hold, by its type code."""

    code: int
    #: The CalculiX family the type is written as; the deck generator picks the exact element
    #: (C3D20R or C3D20 for a 20-node hexahedron, for example).
    name: str
    shape: str
    order: int
    nodes: int
    #: Corner nodes of each local face; empty for a reserved type.
    faces: tuple[tuple[int, ...], ...]
    #: Reserved types (wedges) are named so their codes are never given to anything else, but no
    #: mesh holds them at launch (SPEC 4.10, 5) and readers refuse them.
    reserved: bool = False


C3D4 = ElementType(1, "C3D4", "tetrahedron", 1, 4, TET_FACES)
C3D10 = ElementType(2, "C3D10", "tetrahedron", 2, 10, TET_FACES)
C3D8 = ElementType(3, "C3D8", "hexahedron", 1, 8, HEX_FACES)
C3D20 = ElementType(4, "C3D20", "hexahedron", 2, 20, HEX_FACES)
C3D6 = ElementType(5, "C3D6", "wedge", 1, 6, (), reserved=True)
C3D15 = ElementType(6, "C3D15", "wedge", 2, 15, (), reserved=True)

#: Every type code of a version 3 block.
ELEMENT_TYPES = {t.code: t for t in (C3D4, C3D10, C3D8, C3D20, C3D6, C3D15)}

#: The tetrahedron of each element order: what every block of a version 1 or 2 file holds.
TETRAHEDRON = {1: C3D4, 2: C3D10}

#: Nodes per tetrahedron for each element order.
NODES_PER_ELEMENT = {order: t.nodes for order, t in TETRAHEDRON.items()}

#: Nodes per edge segment for each element order: two ends, and for order 2 the middle node.
NODES_PER_SEGMENT = {1: 2, 2: 3}


@dataclass(frozen=True)
class Interface:
    """Two faces of different bodies that touch, and which of them has the finer mesh."""

    #: The two face tags, smaller first.
    faces: tuple[int, int]
    #: The tag of the face with the finer mesh, one of ``faces``.
    finer: int


_PLURAL = {"tetrahedron": "tetrahedra", "hexahedron": "hexahedra", "wedge": "wedges"}


class UnsupportedElements(ValueError):
    """The mesh holds elements that the reader asking cannot take yet (hexahedra until M20.5a
    and M20.7a)."""


@dataclass(frozen=True)
class VolumeMesh:
    """A volume mesh with 0-based node and element indices.

    ``elements`` is flat, body by body. While every body holds the tetrahedra of ``order``,
    element ``e`` uses ``elements[e * n : (e + 1) * n]`` with ``n = NODES_PER_ELEMENT[order]``;
    ``types`` names each body that holds another element type, by its type code, and is empty
    for a tetrahedral mesh. ``bodies`` maps a body tag to its run of elements as
    ``(first, count)``; ``faces`` maps a face tag to its ``(element, localFace)`` pairs;
    ``edges`` maps an edge tag to its segments, flat, ``NODES_PER_SEGMENT[order]`` node indices
    each (empty for a version 1 file); ``interfaces`` lists the faces where two bodies touch
    (empty before version 3).
    """

    order: int
    positions: list[float]
    elements: list[int]
    bodies: dict[int, tuple[int, int]]
    faces: dict[int, list[tuple[int, int]]]
    edges: dict[int, list[int]] = field(default_factory=dict)
    types: dict[int, int] = field(default_factory=dict)
    interfaces: tuple[Interface, ...] = ()

    @property
    def node_count(self) -> int:
        return len(self.positions) // 3

    @property
    def element_count(self) -> int:
        if not self.types:
            return len(self.elements) // NODES_PER_ELEMENT[self.order]
        return sum(count for _, count in self.bodies.values())

    def element_type(self, body: int) -> ElementType:
        """The element type of a body's elements."""
        code = self.types.get(body)
        return TETRAHEDRON[self.order] if code is None else ELEMENT_TYPES[code]


def require_tetrahedra(mesh: VolumeMesh, purpose: str) -> None:
    """Raises UnsupportedElements, with a message for the user, when a body of ``mesh`` holds
    anything but tetrahedra. ``purpose`` completes "ClearFEA cannot yet ..."."""
    others = sorted(b for b in mesh.types if mesh.element_type(b).shape != "tetrahedron")
    if not others:
        return
    kinds = " and ".join(
        sorted(
            {
                f"{mesh.element_type(b).nodes}-node {_PLURAL[mesh.element_type(b).shape]}"
                for b in others
            }
        )
    )
    if len(others) == 1:
        raise UnsupportedElements(
            f"Body {others[0]} of this mesh is meshed with {kinds}, which ClearFEA cannot yet "
            f"{purpose}. Mesh it with tetrahedra and try again."
        )
    names = ", ".join(str(b) for b in others[:-1]) + f" and {others[-1]}"
    raise UnsupportedElements(
        f"Bodies {names} of this mesh are meshed with {kinds}, which ClearFEA cannot yet "
        f"{purpose}. Mesh them with tetrahedra and try again."
    )


def _element_start(mesh: VolumeMesh) -> Callable[[int], tuple[int, ElementType]]:
    """Where an element's nodes start in ``mesh.elements``, and its type. Each body's run of
    elements starts after the nodes of the runs before it (deck.elements.Cells reads the same
    layout for the deck)."""
    if not mesh.types:
        kind = TETRAHEDRON[mesh.order]
        return lambda element: (element * kind.nodes, kind)
    firsts: list[int] = []
    runs: list[tuple[int, int, ElementType]] = []
    offset = 0
    for body, (first, count) in sorted(mesh.bodies.items(), key=lambda b: b[1][0]):
        kind = mesh.element_type(body)
        firsts.append(first)
        runs.append((first, offset, kind))
        offset += count * kind.nodes

    def start(element: int) -> tuple[int, ElementType]:
        k = bisect_right(firsts, element) - 1
        if k < 0:
            raise IndexError(f"Element {element} is in no body of the mesh.")
        first, at, kind = runs[k]
        return at + (element - first) * kind.nodes, kind

    return start


def corner_area(mesh: VolumeMesh, element: int, local: int) -> float:
    """Area of the element face through its corners: a triangle for a tetrahedron's local face,
    for a hexahedron's the quadrilateral's (half the cross product of its diagonals, exact for a
    flat one)."""
    return _corner_area(mesh, _element_start(mesh), element, local)


def _corner_area(
    mesh: VolumeMesh,
    start: Callable[[int], tuple[int, ElementType]],
    element: int,
    local: int,
) -> float:
    at, kind = start(element)
    p = mesh.positions
    corners = [
        (p[3 * n], p[3 * n + 1], p[3 * n + 2])
        for n in (mesh.elements[at + k] for k in kind.faces[local])
    ]
    if len(corners) == 3:
        a, b, c = corners
        u = [b[i] - a[i] for i in range(3)]
        v = [c[i] - a[i] for i in range(3)]
    else:
        a, b, c, d = corners
        u = [c[i] - a[i] for i in range(3)]
        v = [d[i] - b[i] for i in range(3)]
    n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    return 0.5 * math.sqrt(sum(x * x for x in n))


def finer_face(mesh: VolumeMesh, a: int, b: int) -> int:
    """Which of two touching faces has the finer mesh: the one with the smaller mean element
    face; when the two means are within a quarter of each other, the face with the smaller area,
    then the larger tag. The rule by which a bond's slave face is chosen (M4.3). An element face
    is a triangle of a tetrahedron or a quadrilateral of a hexahedron (M20.6a), measured through
    its corners. A face with no element faces on it is never the finer one (the other face is
    named, or the larger tag when neither has any)."""
    start = _element_start(mesh)
    areas_a = [_corner_area(mesh, start, e, local) for e, local in mesh.faces.get(a, [])]
    areas_b = [_corner_area(mesh, start, e, local) for e, local in mesh.faces.get(b, [])]
    if not areas_a or not areas_b:
        return b if areas_b else a if areas_a else max(a, b)
    area_a, area_b = sum(areas_a), sum(areas_b)
    mean_a, mean_b = area_a / len(areas_a), area_b / len(areas_b)
    if mean_a < 0.75 * mean_b:
        return a
    if mean_b < 0.75 * mean_a:
        return b
    if area_a != area_b:
        return a if area_a < area_b else b
    return max(a, b)


def finer_mesh(mesh: VolumeMesh, a: int, b: int) -> int | None:
    """The one of two touching faces whose mesh is finer by ``finer_face``'s own margin: its
    mean element face is under three quarters of the other's. None when the two means are within
    a quarter of each other, where ``finer_face`` names a face by its area or its tag and not by
    its mesh, and when either face has no element faces. What a run says of a bond whose side the
    setup chose (M20.27): the coarser face followed only where this names the other one."""
    start = _element_start(mesh)
    areas_a = [_corner_area(mesh, start, e, local) for e, local in mesh.faces.get(a, [])]
    areas_b = [_corner_area(mesh, start, e, local) for e, local in mesh.faces.get(b, [])]
    if not areas_a or not areas_b:
        return None
    mean_a, mean_b = sum(areas_a) / len(areas_a), sum(areas_b) / len(areas_b)
    if mean_a < 0.75 * mean_b:
        return a
    if mean_b < 0.75 * mean_a:
        return b
    return None


def _little(values: array) -> bytes:
    if sys.byteorder == "big":
        values = array(values.typecode, values)
        values.byteswap()
    return values.tobytes()


def _blocks(mesh: VolumeMesh) -> list[tuple[int, ElementType, int, int]]:
    """The mesh's blocks, (body, type, first, count) in ascending body tag order, checked to
    cover every element in turn."""
    if mesh.order not in TETRAHEDRON:
        raise ValueError(f"Element order {mesh.order} is not 1 or 2.")
    blocks = []
    element = node = 0
    for body in sorted(mesh.bodies):
        first, count = mesh.bodies[body]
        kind = mesh.element_type(body)
        if kind.reserved:
            raise ValueError(f"Body {body}: {kind.name} elements are reserved, not written yet.")
        if kind.order != mesh.order:
            raise ValueError(f"Body {body}: {kind.name} elements are not of order {mesh.order}.")
        if first != element:
            raise ValueError(f"Body {body}'s elements do not follow the previous body's.")
        blocks.append((body, kind, first, count))
        element += count
        node += count * kind.nodes
    if node != len(mesh.elements):
        raise ValueError("The bodies' elements do not use the whole element list.")
    if set(mesh.types) - set(mesh.bodies):
        raise ValueError("An element type is given for a body the mesh does not have.")
    return blocks


def write_volume_mesh(path: Path, mesh: VolumeMesh, *, version: int = VERSION) -> None:
    """Writes ``mesh`` as a version 3 file, or as a version 2 file for a tetrahedral mesh with no
    interfaces (for the tests that compare the two)."""
    if version not in (2, VERSION):
        raise ValueError(f"Volume mesh version {version} is not written.")
    if version == 2:
        if mesh.order not in NODES_PER_ELEMENT:
            raise ValueError(f"Element order {mesh.order} is not 1 or 2.")
        if mesh.types or mesh.interfaces:
            raise ValueError("A version 2 file holds tetrahedra only and no interfaces.")
        if len(mesh.elements) % NODES_PER_ELEMENT[mesh.order] != 0:
            raise ValueError("The element list does not divide into whole elements.")
        blocks = []
    else:
        blocks = _blocks(mesh)
    entries = array("I")
    face_rows = []
    for tag in sorted(mesh.faces):
        pairs = mesh.faces[tag]
        face_rows.append((tag, len(entries) // 2, len(pairs)))
        for element, local in pairs:
            entries.extend((element, local))
    nps = NODES_PER_SEGMENT[mesh.order]
    segments = array("I")
    edge_rows = []
    for tag in sorted(mesh.edges):
        flat = mesh.edges[tag]
        if len(flat) % nps != 0:
            raise ValueError(f"Edge {tag}'s node list does not divide into whole segments.")
        edge_rows.append((tag, len(segments) // nps, len(flat) // nps))
        segments.extend(flat)
    interface_rows = []
    for interface in sorted(mesh.interfaces, key=lambda i: i.faces):
        a, b = interface.faces
        if not a < b or interface.finer not in (a, b):
            raise ValueError(
                f"Interface {interface} is not two faces, smaller first, and one of them."
            )
        interface_rows.append((a, b, 0 if interface.finer == a else 1))
    with path.open("wb") as f:
        if version == 2:
            f.write(
                _HEADER_V2.pack(
                    MAGIC,
                    2,
                    mesh.order,
                    mesh.node_count,
                    mesh.element_count,
                    len(mesh.bodies),
                    len(face_rows),
                    len(entries) // 2,
                    len(edge_rows),
                    len(segments) // nps,
                )
            )
        else:
            f.write(
                _HEADER.pack(
                    MAGIC,
                    VERSION,
                    mesh.order,
                    mesh.node_count,
                    mesh.element_count,
                    len(mesh.elements),
                    len(blocks),
                    len(face_rows),
                    len(entries) // 2,
                    len(edge_rows),
                    len(segments) // nps,
                    len(interface_rows),
                )
            )
        f.write(_little(array("d", mesh.positions)))
        f.write(_little(array("I", mesh.elements)))
        if version == 2:
            for tag in sorted(mesh.bodies):
                f.write(_RANGE.pack(tag, *mesh.bodies[tag]))
        for body, kind, first, count in blocks:
            f.write(_BLOCK.pack(body, kind.code, kind.nodes, first, count))
        for row in face_rows:
            f.write(_RANGE.pack(*row))
        f.write(_little(entries))
        for row in edge_rows:
            f.write(_RANGE.pack(*row))
        f.write(_little(segments))
        for row in interface_rows:
            f.write(_INTERFACE.pack(*row))


def read_volume_mesh(path: Path) -> VolumeMesh:
    """Reads and checks a mesh file of version 1, 2 or 3. Raises ValueError when it is not a
    valid one. A hexahedral block is read; the readers that cannot take one yet refuse it with
    ``require_tetrahedra``."""
    data = path.read_bytes()
    if len(data) < _HEADER_V1.size:
        raise ValueError(f"{path} is shorter than a volume mesh header.")
    magic, version, order = struct.unpack_from("<4sII", data, 0)
    if magic != MAGIC or version not in (1, 2, VERSION) or order not in TETRAHEDRON:
        raise ValueError(f"{path} is not a version 1, 2 or {VERSION} volume mesh file.")
    header = {1: _HEADER_V1, 2: _HEADER_V2, 3: _HEADER}[version]
    if len(data) < header.size:
        raise ValueError(f"{path} is shorter than a volume mesh header.")
    counts = header.unpack_from(data, 0)[3:]
    ned = nsegments = ninterfaces = 0
    if version == VERSION:
        nn, ne, nindices, nb, nf, nentries, ned, nsegments, ninterfaces = counts
        block_size = _BLOCK.size
    else:
        nn, ne, nb, nf, nentries = counts[:5]
        if version == 2:
            ned, nsegments = counts[5:]
        nindices = ne * NODES_PER_ELEMENT[order]
        block_size = _RANGE.size
    nps = NODES_PER_SEGMENT[order]
    expected = (
        header.size
        + nn * 24
        + nindices * 4
        + nb * block_size
        + (nf + ned) * _RANGE.size
        + nentries * 8
        + nsegments * nps * 4
        + ninterfaces * _INTERFACE.size
    )
    if len(data) != expected:
        raise ValueError(f"{path} has {len(data)} bytes, which does not match its header.")
    offset = header.size
    positions = list(struct.unpack_from(f"<{nn * 3}d", data, offset))
    offset += nn * 24
    elements = list(struct.unpack_from(f"<{nindices}I", data, offset))
    offset += nindices * 4
    if any(n >= nn for n in elements):
        raise ValueError(f"{path}: an element uses a node that does not exist.")
    bodies: dict[int, tuple[int, int]] = {}
    types: dict[int, int] = {}
    #: The number of local faces of each element, by runs: (first, end, faces).
    face_counts: list[tuple[int, int, int]] = []
    if version == VERSION:
        element = node = 0
        last: int | None = None
        for _ in range(nb):
            tag, code, npe, first, count = _BLOCK.unpack_from(data, offset)
            offset += _BLOCK.size
            kind = ELEMENT_TYPES.get(code)
            if kind is None or kind.reserved:
                what = "an unknown element type" if kind is None else f"{kind.name} elements"
                raise ValueError(f"{path}: body {tag} holds {what}, which no mesh holds yet.")
            if kind.nodes != npe or kind.order != order:
                raise ValueError(f"{path}: body {tag}'s block does not match its element type.")
            if first != element or (last is not None and tag <= last):
                raise ValueError(f"{path}: body {tag}'s block is out of order.")
            last = tag
            bodies[tag] = (first, count)
            if kind is not TETRAHEDRON[order]:
                types[tag] = code
            face_counts.append((first, first + count, len(kind.faces)))
            element += count
            node += count * npe
        if element != ne or node != nindices:
            raise ValueError(f"{path}: the blocks do not cover the elements.")
    else:
        for _ in range(nb):
            tag, first, count = _RANGE.unpack_from(data, offset)
            offset += _RANGE.size
            if first + count > ne:
                raise ValueError(f"{path}: body {tag} runs past the last element.")
            bodies[tag] = (first, count)
        face_counts.append((0, ne, len(TET_FACES)))

    def local_faces(element: int) -> int:
        if not types:
            return len(TET_FACES)
        for first, end, count in face_counts:
            if first <= element < end:
                return count
        return 0

    face_rows = []
    for _ in range(nf):
        face_rows.append(_RANGE.unpack_from(data, offset))
        offset += _RANGE.size
    flat = struct.unpack_from(f"<{nentries * 2}I", data, offset)
    faces: dict[int, list[tuple[int, int]]] = {}
    for tag, first, count in face_rows:
        if first + count > nentries:
            raise ValueError(f"{path}: face {tag} runs past the last entry.")
        pairs = [(flat[2 * k], flat[2 * k + 1]) for k in range(first, first + count)]
        if any(e >= ne or local >= local_faces(e) for e, local in pairs):
            raise ValueError(f"{path}: face {tag} names an element face that does not exist.")
        faces[tag] = pairs
    offset += nentries * 8
    edge_rows = []
    for _ in range(ned):
        edge_rows.append(_RANGE.unpack_from(data, offset))
        offset += _RANGE.size
    nodes = struct.unpack_from(f"<{nsegments * nps}I", data, offset)
    offset += nsegments * nps * 4
    edges: dict[int, list[int]] = {}
    for tag, first, count in edge_rows:
        if first + count > nsegments:
            raise ValueError(f"{path}: edge {tag} runs past the last segment.")
        run = list(nodes[first * nps : (first + count) * nps])
        if any(n >= nn for n in run):
            raise ValueError(f"{path}: edge {tag} uses a node that does not exist.")
        edges[tag] = run
    interfaces = []
    for _ in range(ninterfaces):
        a, b, finer = _INTERFACE.unpack_from(data, offset)
        offset += _INTERFACE.size
        if not a < b or finer > 1 or a not in faces or b not in faces:
            raise ValueError(f"{path}: the interface of faces {a} and {b} is not valid.")
        interfaces.append(Interface((a, b), (a, b)[finer]))
    return VolumeMesh(order, positions, elements, bodies, faces, edges, types, tuple(interfaces))
