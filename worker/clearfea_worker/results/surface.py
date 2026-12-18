# SPDX-License-Identifier: AGPL-3.0-or-later
"""Viewer result files: the mesh's outer surface and the nodal fields on it (ADR-031).

Physics-critical: these files are what the user sees as the result. ARCHITECTURE.md section 7,
results pipeline step 3. Two files per run for the surface:

- ``surface.bin`` in the display mesh format (packages/spec/display-mesh.md): every element
  face listed under a face tag in mesh.bin, oriented outwards. A 10-node element face is drawn
  as four triangles through its mid-edge nodes, so every surface node of the mesh is a vertex
  and curved faces stay curved. Since M20.7a a 20-node hexahedron's face, an 8-node
  quadrilateral, is drawn as six triangles through the same eight nodes: one at each corner
  and two across the quadrilateral of its mid-edge nodes, split along that quadrilateral's
  shorter diagonal (ADR-216). Meshes that mix 10-node tetrahedra and 20-node hexahedra (volume
  mesh version 3) are drawn face by face, each element by its own type.
- ``fields.bin`` (packages/spec/result-fields.md): the value of each field at each vertex of
  surface.bin, in SI, as float32: displacement (x, y, z), von Mises stress, and since M3.1 the
  stress components, the principal stresses and the total strain components (ADR-050), and
  since M3.5 the safety factor against yield when the setup gives every material a yield
  strength (ADR-054), and since M21.7 the Tresca and maximum shear stresses, the equivalent
  strain, CalculiX's error estimate and, where the static step has temperatures, the
  mechanical and thermal strains (ADR-303). A modal run has its mode shapes instead (M6.2,
  ADR-071).

Since M3.4 a third file, ``nodes.bin``, holds the same fields at every node of the mesh in the
same format (vertex v is mesh node v of mesh.bin), so the viewer can draw them on a cut plane
(ADR-053).

No value is computed here: each vertex takes its node's value from the result reader, so the
viewer shows exactly the nodal values CalculiX wrote (and von Mises, the principal stresses,
Tresca, the maximum shear, the equivalent and thermal strains and the safety factor derived from
them).
"""

import struct
import sys
from array import array
from dataclasses import dataclass
from pathlib import Path

from ..deck.elements import GMSH_EDGES, HEX_FACE_NODES, Cells
from ..geometry.display import FacePatch, write_display
from ..meshing.volume import C3D20, TET_FACES, UnsupportedElements, VolumeMesh
from .fields import (
    NodalFields,
    ThermalFields,
    equivalent_strain_field,
    max_shear_field,
    principal_field,
    thermal_strain_field,
    tresca_field,
    von_mises_field,
)
from .modal import ModalFields

MAGIC = b"CFRF"
VERSION = 1
_HEADER = struct.Struct("<4sIII")
#: Per field: name and units.json quantity kind, both ASCII padded with zero bytes, and the
#: number of components.
_FIELD = struct.Struct("<16s16sI")


@dataclass(frozen=True)
class SurfaceField:
    """``values[v * components + c]`` for vertex ``v`` of the surface, in SI units of ``kind``."""

    name: str
    kind: str
    components: int
    values: array


@dataclass(frozen=True)
class Surface:
    """The surface patches by face tag, and the mesh node behind each patch vertex, in the
    order write_display lays the vertices out (ascending face tag)."""

    patches: list[FacePatch]
    nodes: list[int]


def _sub(p: list[float], a: int, b: int) -> tuple[float, float, float]:
    return (p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2])


def _outward(p: list[float], a: int, b: int, c: int, opposite: int) -> bool:
    """Whether the triangle a, b, c (counter-clockwise seen from its normal's side) faces
    away from the element's fourth corner."""
    u, v, w = _sub(p, b, a), _sub(p, c, a), _sub(p, opposite, a)
    normal = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    return normal[0] * w[0] + normal[1] * w[1] + normal[2] * w[2] < 0


_PLURAL = {"hexahedron": "hexahedra", "wedge": "wedges"}


def require_readable(mesh: VolumeMesh) -> None:
    """UnsupportedElements when a body holds elements the result reader cannot draw: anything
    but tetrahedra and 20-node hexahedra. An 8-node hexahedron is not offered at launch
    (ADR-210 reading 1), and the deck generator refuses it before any solve."""
    for body in sorted(mesh.bodies):
        kind = mesh.element_type(body)
        if kind.shape != "tetrahedron" and kind.code != C3D20.code:
            raise UnsupportedElements(
                f"Body {body} of this mesh is meshed with {kind.nodes}-node "
                f"{_PLURAL[kind.shape]}, whose results ClearFEA cannot read: hexahedra are read "
                "as 20-node (quadratic) elements only. Mesh it with quadratic elements and try "
                "again."
            )


def _tet_triangles(
    p: list[float], nodes: list[int], order: int, face: int
) -> list[tuple[int, int, int]]:
    """A tetrahedron's local face as triangles of local node numbers, facing outwards: one
    for a 4-node element, four through the mid-edge nodes for a 10-node one."""
    a, b, c = TET_FACES[face]
    (d,) = {0, 1, 2, 3} - {a, b, c}
    if not _outward(p, *(nodes[i] for i in (a, b, c, d))):
        b, c = c, b
    if order == 1:
        return [(a, b, c)]
    ab, bc, ca = (_TET_MID[frozenset(edge)] for edge in ((a, b), (b, c), (c, a)))
    # Four triangles with the corner triangle's winding.
    return [(a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca)]


def _dist2(p: list[float], a: int, b: int) -> float:
    return sum(x * x for x in _sub(p, a, b))


def _hex_triangles(p: list[float], nodes: list[int], face: int) -> list[tuple[int, int, int]]:
    """A 20-node hexahedron's local face as six triangles of local node numbers, facing
    outwards (ADR-216): the 8-node quadrilateral's corners a, b, c, d go round the face
    (HEX_FACE_NODES: corners, then the mid-edge nodes ab, bc, cd, da), each corner cut off as
    a triangle with its two mid-edge nodes, and the quadrilateral ab, bc, cd, da left in the
    middle split in two along its shorter diagonal (ab to cd on a tie)."""
    a, b, c, d, ab, bc, cd, da = HEX_FACE_NODES[face]
    # Outward when the face's normal, the cross product of its diagonals, points away from
    # the element's centre (the mean of its eight corners).
    u, v = _sub(p, nodes[c], nodes[a]), _sub(p, nodes[d], nodes[b])
    normal = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    face_centre = [sum(p[3 * nodes[k] + i] for k in (a, b, c, d)) / 4 for i in range(3)]
    centre = [sum(p[3 * nodes[k] + i] for k in range(8)) / 8 for i in range(3)]
    if sum(normal[i] * (face_centre[i] - centre[i]) for i in range(3)) < 0:
        # The other way round: d, c, b, a with mid-edge nodes cd, bc, ab, da between them.
        a, b, c, d, ab, bc, cd, da = a, d, c, b, da, cd, bc, ab
    corners = [(a, ab, da), (ab, b, bc), (bc, c, cd), (cd, d, da)]
    if _dist2(p, nodes[bc], nodes[da]) < _dist2(p, nodes[ab], nodes[cd]):
        return [*corners, (ab, bc, da), (bc, cd, da)]
    return [*corners, (ab, bc, cd), (ab, cd, da)]


#: Gmsh's mid-edge node of each edge of a 10-node tetrahedron, by its corners.
_TET_MID = {frozenset(edge): 4 + k for k, edge in enumerate(GMSH_EDGES)}


def extract_surface(mesh: VolumeMesh) -> Surface:
    """The outer surface of ``mesh`` as display patches, one per face tag. Tetrahedra and, since
    M20.7a, 20-node hexahedra, in meshes that mix them; other elements raise
    UnsupportedElements."""
    require_readable(mesh)
    cells = Cells(mesh)
    p = mesh.positions
    patches: list[FacePatch] = []
    nodes: list[int] = []
    for tag in sorted(mesh.faces):
        local: dict[int, int] = {}
        positions: list[float] = []
        triangles: list[int] = []
        for element, face in mesh.faces[tag]:
            element_nodes = cells.nodes(element)
            kind = cells.kind(element)
            if kind.shape == "hexahedron":
                pieces = _hex_triangles(p, element_nodes, face)
            else:
                pieces = _tet_triangles(p, element_nodes, kind.order, face)
            for triangle in pieces:
                for i in triangle:
                    node = element_nodes[i]
                    if node not in local:
                        local[node] = len(local)
                        positions.extend(p[3 * node : 3 * node + 3])
                        nodes.append(node)
                    triangles.append(local[node])
        patches.append(FacePatch(tag, positions, triangles))
    return Surface(patches, nodes)


def node_fields(fields: NodalFields | ThermalFields | ModalFields) -> list[SurfaceField]:
    """Every result field at every node of the mesh, in the order of result-fields.md: what
    nodes.bin holds for cut planes (M3.4, ADR-053). A thermal run has the temperature only
    (M5.1) and its heat flux (M5.3); a thermal stress run has both the structural fields and
    those two after them (M5.4), or the temperature alone after them where a formula gave the
    temperatures (M21.14). A modal run has one field per mode, ``mode1``, ``mode2`` …,
    its shape scaled to a largest displacement of 1 (M6.2, ADR-071)."""
    if isinstance(fields, ModalFields):
        return [
            SurfaceField(f"mode{k + 1}", "ratio", 3, shape) for k, shape in enumerate(fields.shapes)
        ]
    if isinstance(fields, ThermalFields):
        return _thermal_fields(fields)
    principal = None if fields.stress is None else principal_field(fields)
    stress = fields.stress
    strain = fields.strain
    # Each in its place where the output requests asked for it (M21.9, ADR-312).
    return [
        SurfaceField("displacement", "length", 3, array("f", fields.displacement)),
        *(
            [
                SurfaceField("vonMises", "pressure", 1, array("f", von_mises_field(fields))),
                SurfaceField("stress", "pressure", 6, array("f", stress)),
                SurfaceField("principalStress", "pressure", 3, array("f", principal)),
            ]
            if stress is not None and principal is not None
            else []
        ),
        *([SurfaceField("strain", "strain", 6, array("f", strain))] if strain is not None else []),
        *(
            [SurfaceField("safetyFactor", "ratio", 1, array("f", fields.safety_factor))]
            if fields.safety_factor is not None
            else []
        ),
        *_tresca_strains_and_error(fields, principal),
        *([] if fields.thermal is None else _thermal_fields(fields.thermal)),
    ]


def _tresca_strains_and_error(fields: NodalFields, principal: array | None) -> list[SurfaceField]:
    """The fields M21.7 adds (ADR-303): Tresca, maximum shear, equivalent strain and the error
    estimate, then the mechanical and thermal strains of a step with temperatures; each where
    the output requests asked for it (M21.9)."""
    out = []
    if principal is not None:
        out.append(SurfaceField("tresca", "pressure", 1, array("f", tresca_field(principal))))
        out.append(SurfaceField("maxShear", "pressure", 1, array("f", max_shear_field(principal))))
    if fields.strain is not None:
        out.append(
            SurfaceField(
                "equivalentStrain", "strain", 1, array("f", equivalent_strain_field(fields.strain))
            )
        )
    if fields.stress_error is not None:
        out.append(SurfaceField("stressError", "fraction", 1, array("f", fields.stress_error)))
    if fields.mechanical_strain is not None:
        out.append(
            SurfaceField("mechanicalStrain", "strain", 6, array("f", fields.mechanical_strain))
        )
        out.append(
            SurfaceField("thermalStrain", "strain", 6, array("f", thermal_strain_field(fields)))
        )
    return out


def _thermal_fields(fields: ThermalFields) -> list[SurfaceField]:
    # A thermal stress run whose temperatures a formula gave has no heat flux (M21.14).
    temperature = SurfaceField("temperature", "temperature", 1, array("f", fields.temperature))
    if fields.heat_flux is None:
        return [temperature]
    return [temperature, SurfaceField("heatFlux", "heatFlux", 3, array("f", fields.heat_flux))]


def surface_fields(surface: Surface, fields: list[SurfaceField]) -> list[SurfaceField]:
    """The fields of node_fields at every vertex of ``surface``."""

    def at(f: SurfaceField) -> array:
        width, values = f.components, f.values
        return array("f", (values[width * n + i] for n in surface.nodes for i in range(width)))

    return [SurfaceField(f.name, f.kind, f.components, at(f)) for f in fields]


def _little(values: array) -> bytes:
    if sys.byteorder == "big":
        values = array(values.typecode, values)
        values.byteswap()
    return values.tobytes()


def _name(text: str) -> bytes:
    raw = text.encode("ascii")
    if len(raw) > 16:
        raise ValueError(f"{text!r} is longer than 16 characters.")
    return raw


def write_fields(path: Path, vertex_count: int, fields: list[SurfaceField]) -> None:
    for f in fields:
        if len(f.values) != vertex_count * f.components:
            raise ValueError(f"{f.name} has {len(f.values)} values for {vertex_count} vertices.")
    with path.open("wb") as out:
        out.write(_HEADER.pack(MAGIC, VERSION, vertex_count, len(fields)))
        for f in fields:
            out.write(_FIELD.pack(_name(f.name), _name(f.kind), f.components))
        for f in fields:
            out.write(_little(array("f", f.values)))


def read_fields(path: Path) -> tuple[int, list[SurfaceField]]:
    """Reads a fields file back: the vertex count and the fields, as a viewer would see them."""
    data = path.read_bytes()
    magic, version, vertices, count = _HEADER.unpack_from(data, 0)
    if magic != MAGIC or version != VERSION:
        raise ValueError(f"{path} is not a version {VERSION} result fields file.")
    offset = _HEADER.size
    table = []
    for _ in range(count):
        name, kind, components = _FIELD.unpack_from(data, offset)
        offset += _FIELD.size
        table.append((name.rstrip(b"\0").decode(), kind.rstrip(b"\0").decode(), components))
    fields = []
    for name, kind, components in table:
        n = vertices * components
        values = array("f", struct.unpack_from(f"<{n}f", data, offset))
        offset += 4 * n
        fields.append(SurfaceField(name, kind, components, values))
    if offset != len(data):
        raise ValueError(f"{path} has {len(data)} bytes, which does not match its header.")
    return vertices, fields


@dataclass(frozen=True)
class ViewerFiles:
    surface_path: Path
    fields_path: Path
    nodes_path: Path


def write_viewer_files(
    mesh: VolumeMesh, fields: NodalFields | ThermalFields | ModalFields, out_dir: Path
) -> ViewerFiles:
    """Writes surface.bin, fields.bin and (for cut planes, M3.4) nodes.bin into ``out_dir``."""
    surface = extract_surface(mesh)
    surface_path = out_dir / "surface.bin"
    write_display(surface_path, surface.patches)
    fields_path, nodes_path = write_set_files(surface, fields, out_dir, 1)
    return ViewerFiles(surface_path, fields_path, nodes_path)


def write_set_files(
    surface: Surface, fields: NodalFields | ThermalFields | ModalFields, out_dir: Path, number: int
) -> tuple[Path, Path]:
    """Writes one result set's fields on ``surface`` and at every node into ``out_dir``: set 1
    (every run without load cases) as fields.bin and nodes.bin, each later set of a run of load
    cases (M21.4, ADR-317) as fields-<number>.bin and nodes-<number>.bin, beside the one
    surface.bin they share."""
    suffix = "" if number == 1 else f"-{number}"
    every_node = node_fields(fields)
    fields_path = out_dir / f"fields{suffix}.bin"
    write_fields(fields_path, len(surface.nodes), surface_fields(surface, every_node))
    nodes_path = out_dir / f"nodes{suffix}.bin"
    write_fields(nodes_path, fields.node_count, every_node)
    return fields_path, nodes_path
