# SPDX-License-Identifier: AGPL-3.0-or-later
"""Elements in Gmsh's numbering (mesh.bin) mapped to CalculiX's: tetrahedra to C3D4 and
C3D10, and 20-node hexahedra to C3D20R or C3D20 (M20.5a, ADR-214).

Physics-critical: a wrong node order inverts or distorts every element, and a wrong face
number puts a pressure on the wrong face. The tetrahedron tables follow the CalculiX 2.21
manual (section 6.2.6/6.2.7 for node numbering, section 7.43 *DLOAD for face numbering) and
are checked by solving with CalculiX (worker/spikes/deck_check, ADR-029). The hexahedron's
follow the same *DLOAD page for its faces and CalculiX's own face table ``ifaceq`` (e_c3d.f),
which names the corners and the mid-edge node of every edge of a 20-node element, and are
checked by solving with CalculiX (worker/spikes/hex_check).

``Cells`` finds an element's nodes in a mesh whose bodies hold elements of different types
(volume mesh version 3), where the flat element list is no longer one length per element.
"""

from bisect import bisect_right
from collections.abc import Collection
from dataclasses import dataclass

from ..meshing.volume import (
    C3D20,
    HEX_FACES,
    NODES_PER_ELEMENT,
    TET_FACES,
    TETRAHEDRON,
    ElementType,
    UnsupportedElements,
    VolumeMesh,
)
from ..spec.simulation_schema import (
    FixedSupport,
    ForceLoad,
    LineLoad,
    PrescribedDisplacement,
    SimulationSpec,
)

#: CalculiX element type for each element order.
ELEMENT_TYPE = {1: "C3D4", 2: "C3D10"}

#: Mid-edge nodes in Gmsh's order (packages/spec/volume-mesh.md): node 4 + k lies on edge k.
GMSH_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))

#: Mid-edge nodes in CalculiX's order: nodes 5 to 10 lie on edges 1-2, 2-3, 3-1, 1-4, 2-4,
#: 3-4 (1-based), written here 0-based.
CCX_EDGES = ((0, 1), (1, 2), (2, 0), (0, 3), (1, 3), (2, 3))

#: Faces of a tetrahedron by corner nodes in CalculiX's numbering, 0-based: face 1 is 1-2-3,
#: face 2 is 1-4-2, face 3 is 2-4-3, face 4 is 3-4-1 (manual, *DLOAD).
CCX_FACES = ((0, 1, 2), (0, 3, 1), (1, 3, 2), (2, 3, 0))


def _ccx_node_order(order: int) -> tuple[int, ...]:
    """Position k of a CalculiX element holds Gmsh local node ``result[k]``."""
    if order == 1:
        return (0, 1, 2, 3)
    gmsh_mid = {frozenset(edge): 4 + k for k, edge in enumerate(GMSH_EDGES)}
    return (0, 1, 2, 3, *(gmsh_mid[frozenset(edge)] for edge in CCX_EDGES))


def _ccx_face_numbers() -> tuple[int, ...]:
    """The CalculiX face number (1 to 4) of each Gmsh local face."""
    ccx = {frozenset(corners): k + 1 for k, corners in enumerate(CCX_FACES)}
    return tuple(ccx[frozenset(corners)] for corners in TET_FACES)


def _face_nodes(order: int) -> tuple[tuple[int, ...], ...]:
    """Gmsh local nodes on each Gmsh local face: the corners, then mid-edge nodes for order 2."""
    rows = []
    for corners in TET_FACES:
        mids = []
        if order == 2:
            mids = [4 + k for k, edge in enumerate(GMSH_EDGES) if set(edge) <= set(corners)]
        rows.append((*corners, *mids))
    return tuple(rows)


#: For each element order, the Gmsh local node at each CalculiX node position.
CCX_NODE_ORDER = {order: _ccx_node_order(order) for order in ELEMENT_TYPE}

#: CalculiX face number of Gmsh local faces 0 to 3: (1, 2, 4, 3).
CCX_FACE_NUMBER = _ccx_face_numbers()

#: Gmsh local nodes lying on each Gmsh local face, by element order.
FACE_NODES = {order: _face_nodes(order) for order in ELEMENT_TYPE}


# --- Hexahedra (M20.5a, ADR-214) ---

#: Mid-edge nodes of a 20-node hexahedron in Gmsh's order (packages/spec/volume-mesh.md): node
#: 8 + k lies on edge k.
HEX_GMSH_EDGES = (
    (0, 1),
    (0, 3),
    (0, 4),
    (1, 2),
    (1, 5),
    (2, 3),
    (2, 6),
    (3, 7),
    (4, 5),
    (4, 7),
    (5, 6),
    (6, 7),
)

#: Mid-edge nodes in CalculiX's order, 0-based: nodes 9 to 20 lie on edges 1-2, 2-3, 3-4, 4-1,
#: 5-6, 6-7, 7-8, 8-5, 1-5, 2-6, 3-7, 4-8 (1-based), as ``ifaceq`` of e_c3d.f places them. The
#: corners are numbered alike in both: 1 to 4 round the bottom, 5 to 8 above them.
HEX_CCX_EDGES = (
    (0, 1),
    (1, 2),
    (2, 3),
    (3, 0),
    (4, 5),
    (5, 6),
    (6, 7),
    (7, 4),
    (0, 4),
    (1, 5),
    (2, 6),
    (3, 7),
)

#: Faces of a hexahedron by corner nodes in CalculiX's numbering, 0-based: face 1 is 1-2-3-4,
#: face 2 is 5-8-7-6, face 3 is 1-5-6-2, face 4 is 2-6-7-3, face 5 is 3-7-8-4, face 6 is
#: 4-8-5-1 (manual, *DLOAD).
HEX_CCX_FACES = (
    (0, 1, 2, 3),
    (4, 7, 6, 5),
    (0, 4, 5, 1),
    (1, 5, 6, 2),
    (2, 6, 7, 3),
    (3, 7, 4, 0),
)

#: The CalculiX elements a 20-node hexahedron is written as: reduced integration, the default
#: (SPEC 5), and full integration, an L3 option (SPEC 4.2).
HEX_REDUCED = "C3D20R"
HEX_FULL = "C3D20"


def _hex_node_order() -> tuple[int, ...]:
    gmsh_mid = {frozenset(edge): 8 + k for k, edge in enumerate(HEX_GMSH_EDGES)}
    return (*range(8), *(gmsh_mid[frozenset(edge)] for edge in HEX_CCX_EDGES))


def _hex_face_numbers() -> tuple[int, ...]:
    ccx = {frozenset(corners): k + 1 for k, corners in enumerate(HEX_CCX_FACES)}
    return tuple(ccx[frozenset(corners)] for corners in HEX_FACES)


def _quad_face_nodes() -> tuple[tuple[int, ...], ...]:
    """Gmsh local nodes on each local face of a 20-node hexahedron: the four corners going
    round the face (HEX_FACES), then the mid-edge nodes of its edges in the same turn: between
    corners 1 and 2, 2 and 3, 3 and 4, 4 and 1 of the face. This is the order of an 8-node
    quadrilateral (shape functions in loads/faces.py)."""
    gmsh_mid = {frozenset(edge): 8 + k for k, edge in enumerate(HEX_GMSH_EDGES)}
    rows = []
    for corners in HEX_FACES:
        turn = zip(corners, (*corners[1:], corners[0]), strict=True)
        rows.append((*corners, *(gmsh_mid[frozenset(edge)] for edge in turn)))
    return tuple(rows)


#: The Gmsh local node at each CalculiX node position of a 20-node hexahedron.
HEX_CCX_NODE_ORDER = _hex_node_order()

#: CalculiX face number of Gmsh local faces 0 to 5 of a hexahedron: (1, 3, 6, 4, 5, 2).
HEX_CCX_FACE_NUMBER = _hex_face_numbers()

#: Gmsh local nodes lying on each local face of a 20-node hexahedron, as an 8-node
#: quadrilateral.
HEX_FACE_NODES = _quad_face_nodes()


@dataclass(frozen=True)
class Mapping:
    """How an element type of the mesh file is written for CalculiX."""

    #: The Gmsh local node at each CalculiX node position.
    node_order: tuple[int, ...]
    #: CalculiX face number (1-based) of each Gmsh local face.
    face_number: tuple[int, ...]
    #: Gmsh local nodes on each Gmsh local face: corners going round it, then for a quadratic
    #: element the mid-edge nodes between corners 1-2, 2-3, ... of that turn.
    face_nodes: tuple[tuple[int, ...], ...]
    #: Whether the faces are quadrilaterals (hexahedra) rather than triangles.
    quadrilateral: bool


def _tet_mapping(order: int) -> Mapping:
    return Mapping(CCX_NODE_ORDER[order], CCX_FACE_NUMBER, FACE_NODES[order], False)


#: The mapping of each element type the deck takes, by the mesh file's type code. A linear
#: hexahedron (C3D8, code 3) is refused: hexahedra are quadratic at launch (ADR-210 reading 1).
MAPPINGS = {
    1: _tet_mapping(1),
    2: _tet_mapping(2),
    C3D20.code: Mapping(HEX_CCX_NODE_ORDER, HEX_CCX_FACE_NUMBER, HEX_FACE_NODES, True),
}

#: Gmsh local face of each CalculiX face number, per element type code.
LOCAL_FACE = {
    code: {number: local for local, number in enumerate(m.face_number)}
    for code, m in MAPPINGS.items()
}


def check_element_types(mesh: VolumeMesh) -> None:
    """UnsupportedElements when a body holds elements the deck cannot write: 8-node hexahedra
    (no linear hexahedron at launch, ADR-210 reading 1)."""
    for body in sorted(mesh.bodies):
        kind = mesh.element_type(body)
        if kind.code not in MAPPINGS:
            raise UnsupportedElements(
                f"Body {body} of this mesh is meshed with {kind.nodes}-node {kind.shape}s, which "
                "ClearFEA does not write into the solver input: hexahedra are written as 20-node "
                "(quadratic) elements only. Mesh it with quadratic elements and try again."
            )


class Cells:
    """Where each element of a mesh starts in its flat node list, and its type.

    In a tetrahedral mesh element ``e`` starts at ``e * n``; once bodies hold elements of other
    types (volume mesh version 3) each body's run starts after the nodes of the runs before it.
    """

    def __init__(self, mesh: VolumeMesh) -> None:
        self.mesh = mesh
        self._npe = NODES_PER_ELEMENT[mesh.order] if not mesh.types else 0
        self._firsts: list[int] = []
        self._runs: list[tuple[int, int, ElementType, int]] = []
        if mesh.types:
            offset = 0
            for body, (first, count) in sorted(mesh.bodies.items(), key=lambda b: b[1][0]):
                kind = mesh.element_type(body)
                self._firsts.append(first)
                self._runs.append((first, offset, kind, body))
                offset += count * kind.nodes

    def _run(self, element: int) -> tuple[int, int, ElementType, int]:
        k = bisect_right(self._firsts, element) - 1
        if k < 0:
            raise IndexError(f"Element {element} is in no body of the mesh.")
        return self._runs[k]

    def start(self, element: int) -> int:
        """Where element ``element``'s nodes start in ``mesh.elements``."""
        if self._npe:
            return element * self._npe
        first, offset, kind, _ = self._run(element)
        return offset + (element - first) * kind.nodes

    def kind(self, element: int) -> ElementType:
        """The element type of element ``element``."""
        if self._npe:
            return TETRAHEDRON[self.mesh.order]
        return self._run(element)[2]

    def body(self, element: int) -> int:
        """The tag of the body element ``element`` belongs to, in a mesh with element types of
        more than one kind (KeyError in a tetrahedral one, where nothing needs it)."""
        if self._npe:
            raise KeyError("A tetrahedral mesh does not look bodies up by element.")
        return self._run(element)[3]

    def mapping(self, element: int) -> Mapping:
        """How element ``element`` is written for CalculiX."""
        return MAPPINGS[self.kind(element).code]

    def nodes(self, element: int) -> list[int]:
        """The element's nodes (0-based) in Gmsh's order."""
        start = self.start(element)
        return self.mesh.elements[start : start + self.kind(element).nodes]

    def body_nodes(self, body: int) -> list[int]:
        """Every node of the body's elements, as they appear in the element list."""
        first, count = self.mesh.bodies[body]
        if not count:
            return []
        start = self.start(first)
        return self.mesh.elements[start : start + count * self.mesh.element_type(body).nodes]


def _value(item: object) -> object:
    """An enum member's value, or the value itself."""
    return getattr(item, "value", item)


def full_integration(spec: SimulationSpec) -> frozenset[int]:
    """The bodies whose hexahedra are written as C3D20 (full integration) rather than C3D20R: every
    body when the setup's integration scheme for hexahedra is full (SPEC 4.2, L3; M20.8a), none
    otherwise, the default (SPEC 5). Only a hexahedral body's element name reads it
    (`element_name`). The deck and the loads the result reader takes out of the reactions both ask
    this function."""
    if spec.mesh.integration is None or _value(spec.mesh.integration) != "full":
        return frozenset()
    return frozenset(body.tag for body in spec.bodies)


def element_name(mesh: VolumeMesh, body: int, full: Collection[int] = frozenset()) -> str:
    """The CalculiX element a body's elements are written as."""
    kind = mesh.element_type(body)
    if kind.shape == "tetrahedron":
        return ELEMENT_TYPE[kind.order]
    return HEX_FULL if body in full else HEX_REDUCED


def line_load_hourglass(load: str, body: str, kind: str = "Line load", where: str = "edges") -> str:
    """The Warning for a line load on edges of a body of C3D20R elements (M21.3, ADR-296), or a
    force on its edges or vertices (``kind`` "Force", ``where`` "edges" or "vertices"; M21.9,
    ADR-312), in the words the web app's Messages pane uses too
    (`apps/web/src/setup/hourglass.ts`): on a body one element across in two directions the
    reduced hexahedra's zero-energy modes are free under it and the solve can give
    displacements of no meaning, which nothing else stops."""
    loaded = "Loaded at a point" if where == "vertices" else "Loaded on a line"
    return (
        f'{kind} "{load}" acts on {where} of {body}, which is meshed with 20-node hexahedra with '
        f"reduced integration (C3D20R). {loaded}, they can deform in hourglass patterns "
        "that carry no stress, and where the body is one element across in two directions the "
        "results can be meaningless. Set Elements through the thickness to 2 or more, set "
        "Integration of hexahedra to Full (C3D20), or mesh that body with tetrahedra."
    )


def hourglass_warnings(
    spec: SimulationSpec, mesh: VolumeMesh, full: Collection[int] = frozenset()
) -> list[str]:
    """A Warning for each support that holds edges, each line load on edges (M21.3, ADR-296),
    and each force on edges or vertices (M21.9, ADR-312), of a body written as C3D20R (SPEC 4.10
    item 5, ADR-214): reduced integration can let such elements deform in hourglass patterns,
    which carry no stress, under a load or a hold concentrated on an edge or a point."""
    cells = Cells(mesh)
    reduced = [
        b
        for b in sorted(mesh.bodies)
        if mesh.element_type(b).shape == "hexahedron" and b not in full
    ]
    if not reduced:
        return []
    nodes = {b: set(cells.body_nodes(b)) for b in reduced}
    out = []
    for support in spec.supports:
        if not isinstance(support, (FixedSupport, PrescribedDisplacement)) or not support.edges:
            continue
        held = {n for tag in support.edges for n in mesh.edges.get(tag, [])}
        for body in reduced:
            if held & nodes[body]:
                out.append(
                    f'Support "{support.name}" holds edges of body {body}, which is meshed with '
                    "C3D20R elements (20-node hexahedra with reduced integration). Held on a "
                    "line, they can deform in hourglass patterns that carry no stress: check the "
                    "deformed shape near the edges, or hold faces instead."
                )
    for load in spec.loads:
        if isinstance(load, LineLoad):
            loaded = {n for tag in load.edges for n in mesh.edges.get(tag, [])}
            for body in reduced:
                if loaded & nodes[body]:
                    out.append(line_load_hourglass(load.name, f"body {body}"))
        elif isinstance(load, ForceLoad) and (load.edges or load.points):
            from .loads.force import vertex_nodes

            where = "vertices" if load.points else "edges"
            loaded = (
                set(vertex_nodes(mesh, load))
                if load.points
                else {n for tag in load.edges or [] for n in mesh.edges.get(tag, [])}
            )
            for body in reduced:
                if loaded & nodes[body]:
                    out.append(line_load_hourglass(load.name, f"body {body}", "Force", where))
    return out
