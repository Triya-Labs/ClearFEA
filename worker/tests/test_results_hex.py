# SPDX-License-Identifier: AGPL-3.0-or-later
"""The result reader on meshes that mix 10-node tetrahedra and 20-node hexahedra (M20.7a,
ADR-216). Physics-critical; no solver runs here.

tests/fixtures/hex-mixed/ holds what CalculiX 2.21 (the worker image's) wrote for ``job.inp``,
the deck of ``spec.json`` on ``hex_beside_tet_cube()`` (tests/deck_meshes.py): a block of two
C3D20R elements, 20 x 10 x 10 mm, of steel, beside a 10 mm cube of six C3D10 elements of
aluminium, touching nowhere. Each body is held on three planes by frictionless supports (its
x = min side alone, its y = min and z = min sides together with the other body's) and pulled
on its x = max side, the block by 50 MPa and the cube by 20 MPa. Each body is then in uniform
tension, which both element types represent exactly (the patch test), so every value below is
worked by hand from

    σxx = p,  εxx = p / E,  εyy = εzz = -ν p / E,
    u = (εxx (x - x0), εyy y, εzz z),  reaction = -p A on the held end, zero on the planes,

with the block's x0 = 0, p = 50 MPa, E = 200 GPa, ν = 0.3 and the cube's x0 = 30 mm,
p = 20 MPa, E = 70 GPa, ν = 0.33; A = 100 mm² for both. The .frd file prints five significant
digits, and CalculiX's nodal stresses carry about 5e-5 of the stress in noise under a uniform
stress (ADR-214), so stresses are compared to 1e-4 and displacements to 1e-5.
"""

import json
import math
from dataclasses import replace
from pathlib import Path

import pytest

from clearfea_worker.deck import REACTION_SET, generate_deck
from clearfea_worker.deck.elements import Cells
from clearfea_worker.geometry.display import read_display
from clearfea_worker.meshing.volume import C3D8, UnsupportedElements, VolumeMesh
from clearfea_worker.results import (
    extract_surface,
    read_node_forces,
    read_results,
    von_mises,
    write_viewer_files,
)
from clearfea_worker.results.safety import node_yield_strengths, yield_strengths
from clearfea_worker.results.surface import read_fields as read_fields_file
from clearfea_worker.spec.simulation_schema import SimulationSpec

from .deck_meshes import hex_beside_tet_cube, hex_block

HEX = Path(__file__).resolve().parent / "fixtures" / "hex-mixed"

#: Body 1, the block: pull (Pa), E (Pa), ν, start of its length along x (m).
BLOCK = (50e6, 200e9, 0.3, 0.0)
#: Body 2, the cube.
CUBE = (20e6, 70e9, 0.33, 0.03)
AREA = 1e-4


def spec() -> SimulationSpec:
    return SimulationSpec.model_validate(json.loads((HEX / "spec.json").read_text()))


def body_of_nodes(mesh: VolumeMesh) -> list[int]:
    cells = Cells(mesh)
    out = [0] * mesh.node_count
    for body in mesh.bodies:
        for node in cells.body_nodes(body):
            out[node] = body
    return out


def hand(mesh: VolumeMesh, node: int, body: int) -> tuple[list[float], list[float]]:
    """The displacement and the strain (EXX to EZX) of a node, worked by hand."""
    p, e, nu, x0 = BLOCK if body == 1 else CUBE
    x, y, z = mesh.positions[3 * node : 3 * node + 3]
    exx, eyy = p / e, -nu * p / e
    return [exx * (x - x0), eyy * y, eyy * z], [exx, eyy, eyy, 0.0, 0.0, 0.0]


def read() -> tuple[VolumeMesh, object, object]:
    mesh = hex_beside_tet_cube()
    fields, result = read_results(spec(), mesh, HEX / "job.frd", HEX / "job.dat", "2.21")
    return mesh, fields, result


def test_the_fixture_is_the_deck_this_code_writes() -> None:
    """job.frd and job.dat answer the deck that the generator writes today for the fixture's
    setup and mesh: 6 C3D10 and 2 C3D20R elements."""
    deck = generate_deck(spec(), hex_beside_tet_cube())
    assert deck == (HEX / "job.inp").read_text()
    assert "** 59 nodes, 6 C3D10 and 2 C3D20R elements" in deck


def test_every_node_of_both_element_types_has_the_hand_worked_fields() -> None:
    mesh, fields, _ = read()
    owner = body_of_nodes(mesh)
    assert fields.node_count == mesh.node_count == 59
    for n in range(mesh.node_count):
        u, strain = hand(mesh, n, owner[n])
        p = (BLOCK if owner[n] == 1 else CUBE)[0]
        assert list(fields.displacement[3 * n : 3 * n + 3]) == pytest.approx(
            u, rel=1e-5, abs=1e-5 * 5e-6
        ), n
        assert list(fields.stress[6 * n : 6 * n + 6]) == pytest.approx(
            [p, 0, 0, 0, 0, 0], abs=1e-4 * p
        ), n
        assert list(fields.strain[6 * n : 6 * n + 6]) == pytest.approx(
            strain, abs=1e-4 * strain[0]
        ), n


def test_the_summary_finds_the_extremes_in_the_body_they_belong_to() -> None:
    mesh, _, result = read()
    owner = body_of_nodes(mesh)
    # The block's far top corner (20, 10, 10) mm moves most: (5, -0.75, -0.75) µm.
    moved = result.displacement.max
    assert moved.position == [0.02, 0.01, 0.01]
    assert moved.value == pytest.approx(math.sqrt(5e-6**2 + 2 * 0.75e-6**2), rel=1e-5)
    # Von Mises is the pull itself: largest in the block, smallest in the cube.
    assert owner[result.von_mises.max.node] == 1
    assert result.von_mises.max.value == pytest.approx(50e6, rel=1e-4)
    assert owner[result.von_mises.min.node] == 2
    assert result.von_mises.min.value == pytest.approx(20e6, rel=1e-4)
    # Steel's 250 MPa over 50 MPa in the block; aluminium's 160 MPa over 20 MPa is 8.
    assert owner[result.safety_factor.min.node] == 1
    assert result.safety_factor.min.value == pytest.approx(5.0, rel=1e-4)
    assert result.nodes == 59


def test_reactions_on_hexahedral_and_tetrahedral_faces_balance_the_pulls() -> None:
    _, _, result = read()
    reactions = {r.support_id: r for r in result.reactions}
    assert list(reactions) == ["block-end", "cube-end", "planes"]
    # Each end holds its pull back: -p A along x, about the centre of its square end, with no
    # moment, since the pull is uniform.
    for name, (p, *_), x0 in (("block-end", BLOCK, 0.0), ("cube-end", CUBE, 0.03)):
        r = reactions[name]
        assert r.force == pytest.approx([-p * AREA, 0.0, 0.0], abs=1e-4 * p * AREA)
        assert r.point == pytest.approx([x0, 0.005, 0.005], abs=1e-15)
        assert r.moment == pytest.approx([0.0, 0.0, 0.0], abs=1e-4 * p * AREA * 0.01)
    # The planes hold only the contraction across the width, which is free: no force.
    assert reactions["planes"].force == pytest.approx([0.0, 0.0, 0.0], abs=1e-4 * 5000)
    loads = {total.load_id: total for total in result.loads}
    assert loads["pull-block"].force == pytest.approx([5000.0, 0.0, 0.0], rel=1e-12)
    assert loads["pull-cube"].force == pytest.approx([2000.0, 0.0, 0.0], rel=1e-12)
    # The pulls act at the centres of the far ends: moments about the origin r x F.
    assert loads["pull-block"].moment == pytest.approx([0.0, 25.0, -25.0], rel=1e-12)
    assert loads["pull-cube"].moment == pytest.approx([0.0, 10.0, -10.0], rel=1e-12)
    balance = result.balance
    assert balance.force_ratio < 1e-5 and balance.moment_ratio < 1e-5


def test_an_eight_node_face_holds_its_corners_back_with_a_negative_share() -> None:
    """The block's end is one 8-node face under a uniform traction of 5000 N in all: its
    consistent nodal forces are -1/12 of it at each corner and 1/3 at each mid-edge node
    (ADR-214 item 3), so the supports hold the corners with +5000/12 N and the mid-edge nodes
    with -5000/3 N along x, as CalculiX prints them."""
    mesh = hex_beside_tet_cube()
    forces = read_node_forces(HEX / "job.dat", REACTION_SET)
    end = [n for n in range(mesh.node_count) if mesh.positions[3 * n] == 0.0]
    corners = [n for n in end if mesh.positions[3 * n + 1] in (0.0, 0.01)]
    corners = [n for n in corners if mesh.positions[3 * n + 2] in (0.0, 0.01)]
    assert len(end) == 8 and len(corners) == 4
    for n in end:
        want = 5000 / 12 if n in corners else -5000 / 3
        assert forces[n][0] == pytest.approx(want, rel=1e-6), n


def test_each_node_takes_the_yield_strength_of_its_own_bodys_material() -> None:
    mesh = hex_beside_tet_cube()
    owner = body_of_nodes(mesh)
    strengths = node_yield_strengths(mesh, yield_strengths(spec()))
    assert list(strengths) == [250e6 if owner[n] == 1 else 160e6 for n in range(59)]


# --- The surface ---


def _normal(points: list[tuple[float, ...]]) -> tuple[float, float, float]:
    a, b, c = points
    u = [b[i] - a[i] for i in range(3)]
    w = [c[i] - a[i] for i in range(3)]
    return (u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0])


def _triangles(patch) -> list[list[tuple[float, ...]]]:
    p = patch.positions
    return [
        [tuple(p[3 * v : 3 * v + 3]) for v in patch.triangles[3 * k : 3 * k + 3]]
        for k in range(len(patch.triangles) // 3)
    ]


#: Outward normal of each side tag (HEX_SIDES), for the block's 1 to 6 and the cube's 11 to 16.
SIDE_NORMAL = {
    1: (-1, 0, 0),
    2: (1, 0, 0),
    3: (0, -1, 0),
    4: (0, 1, 0),
    5: (0, 0, -1),
    6: (0, 0, 1),
}


def test_hexahedral_faces_are_six_triangles_through_their_eight_nodes() -> None:
    mesh = hex_beside_tet_cube()
    surface = extract_surface(mesh)
    patches = {p.tag: p for p in surface.patches}
    assert sorted(patches) == [1, 2, 3, 4, 5, 6, 11, 12, 13, 14, 15, 16]
    # The block's ends are one element face each (8 nodes, 6 triangles); its four long sides
    # are two, sharing three nodes (13 nodes, 12 triangles). The cube's sides are two 6-node
    # triangles sharing a diagonal (9 nodes, 8 triangles).
    expected = {1: (8, 6), 2: (8, 6)} | {t: (13, 12) for t in (3, 4, 5, 6)}
    expected |= {t: (9, 8) for t in range(11, 17)}
    for tag, (vertices, triangles) in expected.items():
        patch = patches[tag]
        assert (len(patch.positions) // 3, len(patch.triangles) // 3) == (vertices, triangles)
    for tag, patch in patches.items():
        want = SIDE_NORMAL[tag % 10]
        size = 0.02 if tag in (3, 4, 5, 6) else 0.01
        area = 0.0
        for triangle in _triangles(patch):
            n = _normal(triangle)
            length = math.hypot(*n)
            # Every triangle is flat on its side and faces out of the body.
            assert [x / length for x in n] == pytest.approx(want, abs=1e-12), tag
            area += length / 2
        # Together they cover the side exactly once.
        assert area == pytest.approx(size * 0.01, rel=1e-12), tag


def test_every_surface_node_of_both_bodies_is_a_vertex_and_the_middle_is_not() -> None:
    mesh = hex_beside_tet_cube()
    surface = extract_surface(mesh)
    # All 32 nodes of the block lie on its surface; of the cube's 27, only the middle of its
    # diagonal, (35, 5, 5) mm, does not.
    middle = [
        n
        for n in range(mesh.node_count)
        if mesh.positions[3 * n : 3 * n + 3] == pytest.approx([0.035, 0.005, 0.005])
    ]
    assert sorted(set(surface.nodes)) == [n for n in range(mesh.node_count) if n not in middle]
    flat = [x for p in surface.patches for x in p.positions]
    for v, node in enumerate(surface.nodes):
        assert flat[3 * v : 3 * v + 3] == mesh.positions[3 * node : 3 * node + 3]


def test_the_middle_of_a_long_face_is_split_along_its_shorter_diagonal() -> None:
    """A 40 x 10 mm face's mid-edge nodes make a rhombus with diagonals of 40 and 10 mm; the
    two triangles across it share the 10 mm one, so neither is a sliver."""
    mesh = hex_block((1, 1, 1), size=(0.04, 0.01, 0.01))
    (patch,) = [p for p in extract_surface(mesh).patches if p.tag == 3]  # y = 0
    edges = set()
    for triangle in _triangles(patch):
        for k in range(3):
            edges.add(frozenset((triangle[k], triangle[(k + 1) % 3])))
    across = frozenset(((0.02, 0.0, 0.0), (0.02, 0.0, 0.01)))
    along = frozenset(((0.0, 0.0, 0.005), (0.04, 0.0, 0.005)))
    assert across in edges and along not in edges


def _turned(x: tuple[float, float, float]) -> tuple[float, float, float]:
    """A turn of 30 degrees about z, then a bulge of the far end, so faces are curved."""
    c, s = math.cos(math.pi / 6), math.sin(math.pi / 6)
    bulge = 0.002 * (x[0] / 0.02) * (x[1] / 0.01) * (1 - x[1] / 0.01)
    x0 = x[0] + bulge
    return (c * x0 - s * x[1], s * x0 + c * x[1], x[2])


@pytest.mark.parametrize("mirrored", [False, True])
def test_curved_and_mirrored_hexahedra_still_face_outwards(mirrored: bool) -> None:
    """A mirror image turns every element inside out (its corners go round the other way);
    the surface is still drawn facing out of the body, by the element's own centre."""

    def place(x: tuple[float, float, float]) -> tuple[float, float, float]:
        y = _turned(x)
        return (-y[0], y[1], y[2]) if mirrored else y

    mesh = hex_block((2, 2, 1), place=place)
    surface = extract_surface(mesh)
    centre = [sum(mesh.positions[i::3]) / mesh.node_count for i in range(3)]
    for patch in surface.patches:
        for triangle in _triangles(patch):
            n = _normal(triangle)
            out = [sum(t[i] for t in triangle) / 3 - centre[i] for i in range(3)]
            assert sum(n[i] * out[i] for i in range(3)) > 0, patch.tag


def test_the_viewer_files_carry_each_nodes_values(tmp_path: Path) -> None:
    mesh, fields, _ = read()
    write_viewer_files(mesh, fields, tmp_path)
    drawn = read_display(tmp_path / "surface.bin")
    surface = extract_surface(mesh)
    assert [(p.tag, p.triangles) for p in drawn] == [(p.tag, p.triangles) for p in surface.patches]
    assert [x for p in drawn for x in p.positions] == pytest.approx(
        [x for p in surface.patches for x in p.positions], abs=1e-9
    )
    vertices, by_name = read_fields_file(tmp_path / "fields.bin")
    assert vertices == len(surface.nodes)
    named = {f.name: f for f in by_name}
    for v, node in enumerate(surface.nodes):
        stress = fields.stress[6 * node : 6 * node + 6]
        assert named["vonMises"].values[v] == pytest.approx(von_mises(*stress), rel=1e-6)
        assert list(named["displacement"].values[3 * v : 3 * v + 3]) == pytest.approx(
            list(fields.displacement[3 * node : 3 * node + 3]), rel=1e-6
        )
    count, every = read_fields_file(tmp_path / "nodes.bin")
    assert count == mesh.node_count
    assert [f.name for f in every] == [f.name for f in by_name]


# --- What is still refused ---


def test_a_thermal_run_with_hexahedra_is_refused_by_the_reader(tmp_path: Path) -> None:
    """Heat flows on quadrilateral faces come with M20.5b; the deck refuses the run first."""
    thermal = spec().model_copy(update={"analysis": "steady_thermal"})
    with pytest.raises(UnsupportedElements, match="cannot yet read the heat flows of"):
        read_results(thermal, hex_beside_tet_cube(), tmp_path / "a.frd", tmp_path / "a.dat", "")


def test_an_eight_node_hexahedron_is_refused_by_name(tmp_path: Path) -> None:
    mesh = replace(hex_beside_tet_cube(), types={1: C3D8.code})
    message = "^Body 1 of this mesh is meshed with 8-node hexahedra, whose results"
    with pytest.raises(UnsupportedElements, match=message):
        extract_surface(mesh)
    with pytest.raises(UnsupportedElements, match=message):
        read_results(spec(), mesh, tmp_path / "a.frd", tmp_path / "a.dat", "2.21")
