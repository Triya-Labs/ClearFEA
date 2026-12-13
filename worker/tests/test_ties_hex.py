# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bonds where hexahedra are involved (M20.6a, ADR-219; SPEC 4.10 item 3, 7.1): the finer
side's nodes follow the other side's element faces, triangles of 10-node tetrahedra or 8-node
quadrilaterals of 20-node hexahedra, in either direction, wherever each body sits in the flat
element list. Hand-built meshes (no mesher makes hexahedra before M20.8a); no solver runs (the
hex check, worker/spikes/hex_check/bonds.py, solves the cases of SPEC 19.5 with CalculiX)."""

import math
import os
import random
from dataclasses import replace
from pathlib import Path

import pytest

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.constraints import FREE, holds, node_frames
from clearfea_worker.deck.elements import Cells
from clearfea_worker.deck.faces import quad_nodes
from clearfea_worker.deck.loads.tie import (
    TEMPERATURE,
    Tie,
    _patches,
    _slave_and_master,
    body_groups,
    chosen_slave,
    chosen_slaves,
    closest_point,
    finer_side,
    tie_forces,
    tie_heat,
    ties,
)
from clearfea_worker.meshing.volume import (
    C3D20,
    Interface,
    VolumeMesh,
    corner_area,
    finer_face,
    finer_mesh,
)
from clearfea_worker.spec.simulation_schema import Bond, SimulationSpec

from .deck_meshes import bonded_tets, hex_block, hex_bonded_to_tet_cube

SNAPSHOTS = Path(__file__).resolve().parent / "snapshots" / "deck"

STEEL = {
    "id": "steel",
    "name": "Steel",
    "model": "isotropic_elastic",
    "youngsModulus": {"value": 200, "unit": "GPa"},
    "poissonsRatio": 0.3,
    "thermalConductivity": {"value": 50, "unit": "W/(m·K)"},
}
ALUMINIUM = {
    "id": "alu",
    "name": "Aluminium",
    "model": "isotropic_elastic",
    "youngsModulus": {"value": 70, "unit": "GPa"},
    "poissonsRatio": 0.33,
    "thermalConductivity": {"value": 160, "unit": "W/(m·K)"},
}


def spec(**changes: object) -> SimulationSpec:
    """Block (body 1, steel) held at x = 0 (face 1), cube (body 2, aluminium) pulled at its far
    side x = 30 mm (face 12, a negative pressure), the two bonded across x = 20 mm."""
    data: dict[str, object] = {
        "version": 1,
        "analysis": "linear_static",
        "geometryId": "00000000-0000-4000-8000-000000000020",
        "bodies": [{"tag": 1, "material": "steel"}, {"tag": 2, "material": "alu"}],
        "materials": [STEEL, ALUMINIUM],
        "supports": [{"id": "fixed-1", "type": "fixed", "name": "Held end", "faces": [1]}],
        "loads": [
            {
                "id": "pull-1",
                "type": "pressure",
                "name": "Pull",
                "faces": [12],
                "magnitude": {"value": -10, "unit": "MPa"},
            }
        ],
        "mesh": {"size": {"value": 5, "unit": "mm"}},
        "bonds": [{"faces": [2, 11], "status": "detected"}],
    }
    data.update(changes)
    return SimulationSpec.model_validate(data)


def tets_first_spec(**changes: object) -> SimulationSpec:
    """spec() for hex_bonded_to_tet_cube(tets_first=True), where the cube is body 1."""
    return spec(bodies=[{"tag": 1, "material": "alu"}, {"tag": 2, "material": "steel"}], **changes)


def heat_spec(**changes: object) -> SimulationSpec:
    """The block at 400 K on face 1, the cube losing heat to 300 K air on face 12."""
    return spec(
        analysis="steady_thermal",
        supports=[],
        loads=[
            {
                "id": "hot-1",
                "type": "fixed_temperature",
                "name": "Hot end",
                "faces": [1],
                "temperature": {"value": 400, "unit": "K"},
            },
            {
                "id": "film-1",
                "type": "convection",
                "name": "Air",
                "faces": [12],
                "coefficient": {"value": 50, "unit": "W/(m²·K)"},
                "ambientTemperature": {"value": 300, "unit": "K"},
            },
        ],
        **changes,
    )


def _field(seed: int, quadratic: bool):  # type: ignore[no-untyped-def]
    """A displacement field with made-up coefficients: linear, or a full quadratic in
    position (which both a 6-node triangle and an 8-node quadrilateral on a flat
    parallelogram face reproduce exactly)."""
    rng = random.Random(seed)
    a = [rng.uniform(-1, 1) for _ in range(3)]
    b = [[rng.uniform(-100, 100) for _ in range(3)] for _ in range(3)]
    c = [
        [[rng.uniform(-1e4, 1e4) if quadratic else 0.0 for _ in range(3)] for _ in range(3)]
        for _ in range(3)
    ]

    def u(x):  # type: ignore[no-untyped-def]
        return [
            a[i]
            + sum(b[i][j] * x[j] for j in range(3))
            + sum(c[i][j][k] * x[j] * x[k] for j in range(3) for k in range(3))
            for i in range(3)
        ]

    return u


def _residuals(mesh: VolumeMesh, tie_list: list[Tie], seed: int, quadratic: bool) -> list:
    u = _field(seed, quadratic)
    p = mesh.positions
    out = []
    for tie in tie_list:
        for equation in tie.equations:
            total = 0.0
            for term in equation:
                n = term.node
                axis = FREE.axes[term.direction]
                d = u(p[3 * n : 3 * n + 3])
                total += term.coefficient * sum(axis[i] * d[i] for i in range(3))
            out.append(total)
    return out


def _hex_nodes(mesh: VolumeMesh, body: int) -> set[int]:
    return set(Cells(mesh).body_nodes(body))


# --- Which side follows ------------------------------------------------------------------


def test_a_quadrilateral_face_is_measured_through_its_four_corners() -> None:
    mesh = hex_bonded_to_tet_cube()
    block = 0  # the element on the far side x = 20 mm, local face 3 (x = max)
    element, local = mesh.faces[2][0]
    assert math.isclose(corner_area(mesh, element, local), 1e-4, rel_tol=1e-12)
    # A tetrahedron of the cube after the block: its triangle is half the 10 mm square.
    element, local = mesh.faces[11][0]
    assert math.isclose(corner_area(mesh, element, local), 0.5e-4, rel_tol=1e-12)
    # A skewed quadrilateral: half the cross product of its diagonals.
    skewed = hex_block((1, 1, 1), place=lambda x: (x[0] + 0.5 * x[1], x[1], x[2]))
    element, local = skewed.faces[5][block]
    assert math.isclose(corner_area(skewed, element, local), 0.02 * 0.01, rel_tol=1e-12)


@pytest.mark.parametrize("tets_first", [False, True])
def test_the_finer_side_follows_hexahedra_or_tetrahedra(tets_first: bool) -> None:
    # One 10 x 10 mm quadrilateral against two triangles of half its area: the triangles are
    # finer and follow the quadrilateral.
    coarse = hex_bonded_to_tet_cube((2, 1, 1), tets_first=tets_first)
    assert finer_face(coarse, 2, 11) == finer_face(coarse, 11, 2) == 11
    # Four 5 x 5 mm quadrilaterals against the same triangles: the block is finer.
    fine = hex_bonded_to_tet_cube((2, 2, 2), tets_first=tets_first)
    assert finer_face(fine, 2, 11) == 2
    s = spec() if not tets_first else tets_first_spec()
    for mesh, slave in ((coarse, 11), (fine, 2)):
        (tie,) = ties(s, mesh, {})
        assert tie.slave == slave and tie.master == ({2, 11} - {slave}).pop()


def test_the_finer_side_is_read_from_the_table_of_interfaces() -> None:
    """A version 3 file names the finer side of each pair of touching faces; the bond takes it
    from there, even where measuring again would say otherwise."""
    mesh = hex_bonded_to_tet_cube((2, 1, 1))
    assert finer_side(mesh, 2, 11) == finer_face(mesh, 2, 11) == 11
    listed = replace(mesh, interfaces=(Interface((2, 11), 2),))
    assert finer_side(listed, 2, 11) == finer_side(listed, 11, 2) == 2
    slave, master, slave_patches, master_patches = _slave_and_master(
        listed, Bond(faces=[2, 11], status="detected")
    )
    assert (slave, master) == (2, 11)
    assert all(p.quadrilateral for p in slave_patches)
    assert not any(p.quadrilateral for p in master_patches)
    # A pair the table does not list is measured.
    other = replace(mesh, interfaces=(Interface((1, 12), 12),))
    assert finer_side(other, 2, 11) == 11


def test_a_face_with_no_element_faces_is_never_the_finer_one() -> None:
    """The mesher asks for the finer side of every candidate bond; a face with nothing on it
    divided by zero (M20.4a's second reading)."""
    mesh = bonded_tets(2)
    empty = replace(mesh, faces={**mesh.faces, 7: []})
    assert finer_face(empty, 3, 7) == finer_face(empty, 7, 3) == 3
    assert finer_face(empty, 7, 8) == 8


def test_a_bond_on_a_face_with_no_element_faces_asks_for_a_new_mesh() -> None:
    from clearfea_worker.deck import DeckError

    mesh = hex_bonded_to_tet_cube()
    empty = replace(mesh, faces={**mesh.faces, 11: []})
    with pytest.raises(DeckError, match="which the mesh does not have. Mesh the simulation"):
        ties(spec(), empty, {})


# --- The equations -----------------------------------------------------------------------


@pytest.mark.parametrize("divisions", [(2, 1, 1), (2, 2, 2)])
@pytest.mark.parametrize("tets_first", [False, True])
def test_every_free_slave_node_is_tied_by_a_partition_of_unity(
    divisions: tuple[int, int, int], tets_first: bool
) -> None:
    mesh = hex_bonded_to_tet_cube(divisions, tets_first=tets_first)
    (tie,) = ties(spec() if not tets_first else tets_first_spec(), mesh, {})
    hex_body = 2 if tets_first else 1
    block = _hex_nodes(mesh, hex_body)
    cube = set(range(mesh.node_count)) - block
    # Slave side: 9 nodes of the cube's two triangles, or 21 of the block's four quadrilaterals.
    nodes = 9 if tie.slave == 11 else 21
    assert (tie.nodes, tie.tied, tie.held, tie.off, tie.shared) == (nodes, nodes, 0, 0, 0)
    assert len(tie.equations) == 3 * nodes
    slave_nodes, master_nodes = (cube, block) if tie.slave == 11 else (block, cube)
    master_per_face = 8 if tie.slave == 11 else 6
    for equation in tie.equations:
        assert equation[0].coefficient == 1.0 and equation[0].node in slave_nodes
        assert all(t.node in master_nodes for t in equation[1:])
        assert len({t.node for t in equation[1:]}) <= master_per_face
        assert math.isclose(sum(t.coefficient for t in equation[1:]), -1.0, abs_tol=1e-12)
    assert body_groups(mesh, [tie]) == [[1, 2]]


@pytest.mark.parametrize("divisions", [(2, 1, 1), (2, 2, 2)])
@pytest.mark.parametrize("quadratic", [False, True])
def test_tie_equations_hold_for_any_field_both_faces_can_show(
    divisions: tuple[int, int, int], quadratic: bool
) -> None:
    """Where the two faces lie flat on each other, any displacement both element families
    reproduce, up to a full quadratic, satisfies every equation: the weights are the master
    face's shape functions at the slave node's own place on it."""
    mesh = hex_bonded_to_tet_cube(divisions)
    residuals = _residuals(mesh, ties(spec(), mesh, {}), seed=7, quadratic=quadratic)
    assert residuals and max(abs(r) for r in residuals) < 1e-9


def test_a_slave_node_follows_the_quadrilateral_at_its_own_place() -> None:
    """The cube's node at the centre of the block's 10 x 10 mm side (the midpoint of the
    square's diagonal) follows the 8-node quadrilateral at (xi, eta) = (0, 0): the corners
    weigh -1/4 each and the mid-edge nodes 1/2."""
    mesh = hex_bonded_to_tet_cube()
    (tie,) = ties(spec(), mesh, {})
    p = mesh.positions
    centre = [
        e
        for e in tie.equations
        if e[0].direction == 0
        and math.isclose(p[3 * e[0].node + 1], 0.005, abs_tol=1e-12)
        and math.isclose(p[3 * e[0].node + 2], 0.005, abs_tol=1e-12)
    ]
    (equation,) = centre
    element, local = mesh.faces[2][0]
    face = quad_nodes(Cells(mesh), element, local)
    weights = {t.node: -t.coefficient for t in equation[1:]}
    assert set(weights) == set(face)
    for k, node in enumerate(face):
        assert weights[node] == pytest.approx(-0.25 if k < 4 else 0.5, abs=1e-12)


def test_closest_point_on_a_curved_quadrilateral_is_on_its_shape() -> None:
    """A flat 8-node face bulged by 1 mm at its mid-edge nodes: at its centre the surface is
    2 mm up (four mid-edge nodes at 1/2 each), and a point 5 mm above the centre is 3 mm from
    it, at (xi, eta) = (0, 0)."""
    mesh = hex_bonded_to_tet_cube()
    (patch,) = _patches(mesh, 2)
    assert patch.quadrilateral and len(patch.nodes) == 8
    points = list(patch.points)
    for k in (4, 5, 6, 7):
        points[k] = (points[k][0] + 0.001, points[k][1], points[k][2])
    bent = type(patch)(patch.nodes, tuple(points), True)
    xi, eta, distance = closest_point(2, bent, (0.02 + 0.005, 0.005, 0.005))
    assert math.isclose(xi, 0.0, abs_tol=1e-9) and math.isclose(eta, 0.0, abs_tol=1e-9)
    assert math.isclose(distance, 0.003, rel_tol=1e-9)
    # A point off to the side of a corner comes down onto that corner of the square.
    xi, eta, _ = closest_point(2, patch, (0.02, -0.004, 0.013))
    assert (abs(xi), abs(eta)) == (1.0, 1.0)


def test_curved_faces_that_touch_still_tie_every_node() -> None:
    """Both bodies bent alike, so the shared side is a curved surface both sides follow (the
    block's 8-node quadrilaterals and the cube's 6-node triangles agree on it only to the
    order of the shape): every node lies within the tolerance and is tied."""

    def bend(x: tuple[float, float, float]) -> tuple[float, float, float]:
        return (x[0] + 4.0 * (x[1] - 0.005) ** 2, x[1], x[2])

    mesh = hex_bonded_to_tet_cube((2, 2, 2), place=bend)
    (tie,) = ties(spec(), mesh, {})
    assert (tie.slave, tie.tied, tie.off) == (2, 21, 0)


def test_a_bond_beside_a_hexahedral_block_ties_only_its_own_nodes() -> None:
    """A hexahedral block before two bonded tetrahedral bodies: the bond's equations name the
    tetrahedra's nodes alone, and are those of the same bond without the block, each node
    moved on by the block's nodes, the coefficients to rounding (M20.5a's second reading
    found the block's nodes tied)."""
    block = hex_block()
    tets = bonded_tets(2)
    offset = block.node_count
    positions = list(block.positions)
    for n in range(tets.node_count):
        x, y, z = tets.positions[3 * n : 3 * n + 3]
        positions.extend((x + 0.05, y, z))
    first = block.element_count
    faces = dict(block.faces)
    for tag, pairs in tets.faces.items():
        faces[10 + tag] = [(first + e, local) for e, local in pairs]
    bodies = {1: (0, first)}
    for body, (start, count) in tets.bodies.items():
        bodies[body + 1] = (first + start, count)
    mesh = VolumeMesh(
        2,
        positions,
        [*block.elements, *(n + offset for n in tets.elements)],
        bodies,
        faces,
        dict(block.edges),
        types={1: C3D20.code},
    )

    def alone_spec(bond: list[int]) -> SimulationSpec:
        return spec(
            bodies=[{"tag": t, "material": "steel"} for t in (1, 2, 3)],
            supports=[],
            loads=[],
            bonds=[{"faces": bond, "status": "detected"}],
        )

    (beside,) = ties(alone_spec([11, 13]), mesh, {})
    (alone,) = ties(alone_spec([1, 3]), tets, {})
    assert (beside.slave, beside.master) == (alone.slave + 10, alone.master + 10)
    assert all(t.node >= offset for e in beside.equations for t in e)
    # The same terms; the coefficients only to rounding, since the tetrahedra sit 50 mm along.
    assert len(beside.equations) == len(alone.equations)
    for near, far in zip(beside.equations, alone.equations, strict=True):
        assert [(t.node, t.direction) for t in near] == [
            (t.node + offset, t.direction) for t in far
        ]
        assert [t.coefficient for t in near] == pytest.approx(
            [t.coefficient for t in far], abs=1e-12
        )


def test_a_slave_node_on_a_support_is_tied_in_its_free_directions_only() -> None:
    """The block finer, its nodes following the cube; a frictionless support on the block's
    side y = 0 holds the bonded nodes there along y."""
    mesh = hex_bonded_to_tet_cube((2, 2, 2))
    s = spec(
        supports=[
            {"id": "fixed-1", "type": "fixed", "name": "Held end", "faces": [1]},
            {"id": "slide-1", "type": "frictionless", "name": "Floor", "faces": [3]},
        ]
    )
    frames = node_frames(holds(s, mesh))
    (tie,) = ties(s, mesh, frames)
    assert tie.slave == 2
    on_floor = {n for n in frames if math.isclose(mesh.positions[3 * n + 1], 0.0, abs_tol=1e-12)}
    for equation in tie.equations:
        if equation[0].node in on_floor:
            assert equation[0].direction != 1
    # Five of the block's bonded nodes lie on y = 0: two equations each instead of three.
    assert len(tie.equations) == 3 * 21 - 5


# --- What the result reader passes on ------------------------------------------------------


def test_tie_forces_pass_the_slave_force_to_the_quadrilateral() -> None:
    mesh = hex_bonded_to_tet_cube()
    (tie,) = ties(spec(), mesh, {})
    slave = {e[0].node: (1.0, -2.0, 0.5) for e in tie.equations}
    forces = tie_forces([tie], {}, slave)
    element, local = mesh.faces[2][0]
    assert set(forces) == set(quad_nodes(Cells(mesh), element, local))
    total = [sum(f[i] for f in forces.values()) for i in range(3)]
    assert total == pytest.approx([9 * 1.0, 9 * -2.0, 9 * 0.5], abs=1e-12)


@pytest.mark.parametrize("divisions", [(2, 1, 1), (2, 2, 2)])
def test_temperature_ties_follow_the_same_faces(divisions: tuple[int, int, int]) -> None:
    mesh = hex_bonded_to_tet_cube(divisions)
    (tie,) = ties(heat_spec(), mesh, {}, temperature=set())
    (structural,) = ties(spec(), mesh, {})
    assert (tie.slave, tie.tied) == (structural.slave, structural.tied)
    assert all(t.direction == TEMPERATURE for e in tie.equations for t in e)
    assert len(tie.equations) == tie.tied
    for equation in tie.equations:
        assert math.isclose(sum(t.coefficient for t in equation[1:]), -1.0, abs_tol=1e-12)
    heat = tie_heat([tie], {e[0].node: 2.0 for e in tie.equations})
    assert sum(heat.values()) == pytest.approx(2.0 * tie.tied, abs=1e-12)


# --- A chosen side (M20.27) ----------------------------------------------------------------


def swapped(slave: int, **changes: object) -> SimulationSpec:
    """spec() whose bond names ``slave`` as the face that follows (Swap sides, M20.27)."""
    return spec(bonds=[{"faces": [2, 11], "status": "accepted", "slave": slave}], **changes)


@pytest.mark.parametrize(
    ("divisions", "rule", "nodes"),
    # One 10 mm quadrilateral against two triangles: the rule has the cube's face 11 follow, a
    # swap the block's face 2 with its 8 nodes. Four 5 mm quadrilaterals: the rule has the
    # block's face 2 follow, a swap the cube's face 11 with its 9 nodes.
    [((2, 1, 1), 11, 8), ((2, 2, 2), 2, 9)],
)
def test_a_swapped_pair_ties_the_other_face_s_nodes(
    divisions: tuple[int, int, int], rule: int, nodes: int
) -> None:
    """SPEC 7.1 UX items 2 and 3, M20.27: the face the setup names follows, whatever the finer
    side is; every one of its nodes is tied to the other face by a partition of unity, and the
    equations hold any field both faces can show, as the rule's own do."""
    mesh = hex_bonded_to_tet_cube(divisions)
    (auto,) = ties(spec(), mesh, {})
    assert (auto.slave, auto.chosen, auto.finer) == (rule, False, rule)
    other = 2 if rule == 11 else 11
    (tie,) = ties(swapped(other), mesh, {})
    assert (tie.slave, tie.master, tie.chosen, tie.finer) == (other, rule, True, rule)
    assert (tie.slave_body, tie.master_body) == ((1, 2) if other == 2 else (2, 1))
    assert (tie.nodes, tie.tied, tie.held, tie.off, tie.shared) == (nodes, nodes, 0, 0, 0)
    block = _hex_nodes(mesh, 1)
    cube = set(range(mesh.node_count)) - block
    slave_nodes, master_nodes = (block, cube) if other == 2 else (cube, block)
    face_nodes = {n for patch in _patches(mesh, other) for n in patch.nodes}
    assert {equation[0].node for equation in tie.equations} == face_nodes
    for equation in tie.equations:
        assert equation[0].coefficient == 1.0 and equation[0].node in slave_nodes
        assert all(t.node in master_nodes for t in equation[1:])
        assert math.isclose(sum(t.coefficient for t in equation[1:]), -1.0, abs_tol=1e-12)
    # No node of the automatic side's equations is dependent any more.
    assert not {e[0].node for e in tie.equations} & {e[0].node for e in auto.equations}
    for quadratic in (False, True):
        residuals = _residuals(mesh, [tie], seed=11, quadratic=quadratic)
        assert residuals and max(abs(r) for r in residuals) < 1e-9
    assert body_groups(mesh, [tie]) == [[1, 2]]


@pytest.mark.parametrize("divisions", [(2, 1, 1), (2, 2, 2)])
def test_naming_the_face_the_rule_picks_changes_no_equation(
    divisions: tuple[int, int, int],
) -> None:
    mesh = hex_bonded_to_tet_cube(divisions)
    (auto,) = ties(spec(), mesh, {})
    (named,) = ties(swapped(auto.slave), mesh, {})
    # Both meshes are finer on the rule's face by its margin, which a chosen side records.
    assert named == replace(auto, chosen=True, finer_by_mesh=auto.slave)
    assert named.equations == auto.equations


def test_a_setup_that_names_no_side_ties_as_before() -> None:
    """Every setup saved before M20.27 and every pair the user has not swapped: the slave is
    read from the mesh's table of interfaces, or measured, exactly as before."""
    mesh = hex_bonded_to_tet_cube()
    bond = Bond.model_validate({"faces": [2, 11], "status": "detected"})
    assert bond.slave is None and chosen_slave(bond) is None
    assert _slave_and_master(mesh, bond)[:2] == (11, 2)
    listed = replace(mesh, interfaces=(Interface((2, 11), 2),))
    assert _slave_and_master(listed, bond)[:2] == (2, 11)
    # The chosen face wins over the table too.
    named = Bond.model_validate({"faces": [2, 11], "status": "detected", "slave": 11})
    assert _slave_and_master(listed, named)[:2] == (11, 2)


def test_temperature_ties_follow_the_chosen_side() -> None:
    mesh = hex_bonded_to_tet_cube((2, 2, 2))
    bonds = [{"faces": [2, 11], "status": "accepted", "slave": 11}]
    (auto,) = ties(heat_spec(), mesh, {}, temperature=set())
    (tie,) = ties(heat_spec(bonds=bonds), mesh, {}, temperature=set())
    assert (auto.slave, tie.slave, tie.master, tie.chosen) == (2, 11, 2, True)
    assert (tie.nodes, tie.tied) == (9, 9) and len(tie.equations) == 9
    for equation in tie.equations:
        assert equation[0].direction == TEMPERATURE
        assert math.isclose(sum(t.coefficient for t in equation[1:]), -1.0, abs_tol=1e-12)


def test_a_chosen_face_that_is_not_of_the_pair_is_refused() -> None:
    with pytest.raises(DeckError, match="names face 12 as the face that follows"):
        ties(swapped(12), hex_bonded_to_tet_cube(), {})


def test_a_face_named_as_the_slave_of_two_bonds_is_refused() -> None:
    """SPEC 7.1 UX item 3: a face used as slave twice is an error. The API refuses the setup
    before a job (prerun.ts); the deck refuses it too, before it looks at the mesh. A removed
    bond is not tied, so its side does not count, and neither does a pair left to the rule."""

    def bond(faces: list[int], slave: int | None, status: str = "accepted") -> Bond:
        data = {"faces": faces, "status": status, **({} if slave is None else {"slave": slave})}
        return Bond.model_validate(data)

    twice = [bond([2, 11], 2), bond([2, 12], 2)]
    with pytest.raises(DeckError, match="Face 2 is set to follow the other face in two bonds"):
        chosen_slaves(twice)
    assert set(chosen_slaves([bond([2, 11], 2), bond([2, 12], 12)])) == {2, 12}
    assert set(chosen_slaves([bond([2, 11], 2), bond([2, 12], None)])) == {2}
    mesh = hex_bonded_to_tet_cube()
    both = [
        {"faces": [2, 11], "status": "accepted", "slave": 2},
        {"faces": [2, 12], "status": "detected", "slave": 2},
    ]
    with pytest.raises(DeckError, match=r"faces 2 and 11, and faces 2 and 12\)"):
        generate_deck(spec(bonds=both), mesh)
    both[1]["status"] = "removed"
    assert "face 2 (body 1) follows face 11 (body 2)" in generate_deck(spec(bonds=both), mesh)


def test_a_swapped_deck_says_whose_choice_the_side_is() -> None:
    mesh = hex_bonded_to_tet_cube()
    auto = generate_deck(spec(), mesh)
    assert "by the setup's choice" not in auto
    text = generate_deck(swapped(2), mesh)
    assert "face 2 (body 1) follows face 11 (body 2); 8 of 8 nodes tied" in text
    assert "** face 2 follows by the setup's choice; the finer-side rule names face 11" in text
    assert all(len(x) <= 132 for x in text.splitlines())
    # Naming the rule's own face writes the automatic deck, with the one comment more.
    named = generate_deck(swapped(11), mesh)
    comment = "** face 11 follows by the setup's choice; which the finer-side rule names too"
    assert comment in named
    assert [x for x in named.splitlines() if x != comment] == auto.splitlines()
    heat = generate_deck(
        heat_spec(bonds=[{"faces": [2, 11], "status": "accepted", "slave": 2}]), mesh
    )
    assert "** Heat bond of faces 2 and 11: face 2 (body 1) follows face 11 (body 2)" in heat
    assert "** face 2 follows by the setup's choice; the finer-side rule names face 11" in heat


def test_the_run_reports_the_chosen_side() -> None:
    from clearfea_worker.jobs import bond_nodes, chosen_side_notes

    reported: list[Tie] = []
    generate_deck(swapped(2), hex_bonded_to_tet_cube(), ties_out=reported)
    [nodes] = bond_nodes(reported)
    assert (nodes.faces, nodes.slave, nodes.nodes, nodes.tied) == ([2, 11], 2, 8, 8)
    # The result names the face the rule would have made follow, for the panel's Warning; a bond
    # left to the rule records what it did before M20.27, with no such field.
    assert nodes.finer == 11
    # The log names a choice that goes against the finer-side rule, and only that.
    [note] = chosen_side_notes(reported)
    assert "face 2 follows face 11 by the setup's choice. The mesh is finer on face 11" in note
    # It begins as the log's line for unmatched nodes does.
    assert note.startswith("[ClearFEA] Warning: bond of faces 2 and 11: ")
    mesh = hex_bonded_to_tet_cube()
    assert chosen_side_notes(ties(swapped(11), mesh, {})) == []
    assert chosen_side_notes(ties(spec(), mesh, {})) == []
    [with_the_rule] = bond_nodes(ties(swapped(11), mesh, {}))
    assert (with_the_rule.slave, with_the_rule.finer) == (11, 11)
    [automatic] = bond_nodes(ties(spec(), mesh, {}))
    assert automatic.finer is None
    assert "finer" not in automatic.model_dump(mode="json", by_alias=True, exclude_none=True)


def _two_blocks(first: tuple[int, int, int], second: tuple[int, int, int]) -> VolumeMesh:
    """Two blocks of 20-node hexahedra end to end, each with nodes of its own: body 1 from the
    origin with ``first`` divisions, body 2 beyond x = 20 mm with ``second``; face 2 of the first
    touches face 11 of the second (the second's faces are tagged 10 more)."""
    a = hex_block(first)
    b = hex_block(second, place=lambda x: (x[0] + 0.02, x[1], x[2]))
    faces = {tag: list(pairs) for tag, pairs in a.faces.items()}
    for tag, pairs in b.faces.items():
        faces[10 + tag] = [(a.element_count + e, local) for e, local in pairs]
    return VolumeMesh(
        2,
        [*a.positions, *b.positions],
        [*a.elements, *(n + a.node_count for n in b.elements)],
        {1: (0, a.element_count), 2: (a.element_count, b.element_count)},
        faces,
        types={1: C3D20.code, 2: C3D20.code},
    )


@pytest.mark.parametrize("second", [(2, 1, 1), (2, 1, 2), (1, 2, 2)])
def test_the_finer_mesh_is_named_only_where_the_rule_picked_by_the_mesh(
    second: tuple[int, int, int],
) -> None:
    """``finer_mesh`` is ``finer_face`` without its two tie-breaks (second read of M20.27): the
    same face where one mean element face is under three quarters of the other's, and no face
    where the rule falls back on the faces' areas or tags."""
    mesh = _two_blocks((2, 1, 1), second)
    by_mesh = finer_mesh(mesh, 2, 11)
    # One quadrilateral against one (alike), against two (50 mm2 against 100 mm2, under three
    # quarters, so finer) and against four.
    assert by_mesh == {(2, 1, 1): None, (2, 1, 2): 11, (1, 2, 2): 11}[second]
    assert by_mesh in (None, finer_face(mesh, 2, 11))
    assert finer_mesh(mesh, 11, 2) == by_mesh
    assert finer_mesh(mesh, 2, 99) is None


def test_a_side_chosen_between_faces_meshed_alike_is_not_called_the_coarser() -> None:
    """Second read of M20.27. Two bodies meshed with the same element size are the usual
    assembly, and there the finer-side rule names a face by its area or its tag, not by its mesh.
    A side chosen against that pick is no coarser face following: on meshes that match node for
    node both ways give the same answer. So the run's log has no line for it and the result names
    no finer face, which is what the panel's Warning and the report's note are raised by."""
    from clearfea_worker.jobs import bond_nodes, chosen_side_notes

    mesh = _two_blocks((2, 1, 1), (2, 1, 1))
    (auto,) = ties(spec(), mesh, {})
    assert (auto.slave, auto.finer, auto.finer_by_mesh) == (11, 11, None)  # by the larger tag
    (tie,) = ties(swapped(2), mesh, {})
    assert (tie.slave, tie.chosen, tie.finer, tie.finer_by_mesh) == (2, True, 11, None)
    assert (tie.nodes, tie.tied) == (auto.nodes, auto.tied) == (8, 8)
    assert chosen_side_notes([tie]) == []
    [nodes] = bond_nodes([tie])
    assert nodes.finer is None
    assert "finer" not in nodes.model_dump(mode="json", by_alias=True, exclude_none=True)
    # Where the mesh is finer on the other face, both still say so.
    finer = _two_blocks((2, 1, 1), (1, 2, 2))
    (against,) = ties(swapped(2), finer, {})
    assert (against.finer, against.finer_by_mesh) == (11, 11)
    [note] = chosen_side_notes([against])
    assert "The mesh is finer on face 11" in note
    assert "softer than it should be and carries less heat" in note
    assert "displacements beyond the bond" in note
    assert bond_nodes([against])[0].finer == 11
    (with_it,) = ties(swapped(11), finer, {})
    assert chosen_side_notes([with_it]) == [] and bond_nodes([with_it])[0].finer == 11


# --- Decks -------------------------------------------------------------------------------


def test_a_bonded_hexahedral_deck_writes_its_equations() -> None:
    mesh = hex_bonded_to_tet_cube()
    text = generate_deck(spec(), mesh)
    assert "*EQUATION" in text
    assert "18 of 18 nodes tied" not in text  # nine nodes, every one tied
    assert "face 11 (body 2) follows face 2 (body 1); 9 of 9 nodes tied" in text
    assert all(len(x) <= 132 for x in text.splitlines())


BOND_SNAPSHOTS = {
    "hex-bonded-c3d20r-c3d10": (spec, lambda: hex_bonded_to_tet_cube()),
    "hex-bonded-fine-c3d20r-c3d10": (spec, lambda: hex_bonded_to_tet_cube((2, 2, 2))),
    "hex-bonded-tets-first-c3d10-c3d20r": (
        tets_first_spec,
        lambda: hex_bonded_to_tet_cube(tets_first=True),
    ),
    "hex-heat-bonded-c3d20r-c3d10": (heat_spec, lambda: hex_bonded_to_tet_cube((2, 2, 2))),
    # M20.27: the block's face follows by the setup's choice, where the rule has the cube's.
    "hex-bonded-swapped-c3d20r-c3d10": (lambda: swapped(2), lambda: hex_bonded_to_tet_cube()),
}


@pytest.mark.parametrize("name", sorted(BOND_SNAPSHOTS))
def test_bonded_hex_deck_matches_snapshot(name: str) -> None:
    make_spec, make_mesh = BOND_SNAPSHOTS[name]
    text = generate_deck(make_spec(), make_mesh())
    path = SNAPSHOTS / f"{name}.inp"
    if not path.exists():
        if os.environ.get("CLEARFEA_WRITE_SNAPSHOTS") == "1":
            path.write_text(text)
        pytest.fail(f"No snapshot {path.name}. Review the deck, then commit it as the snapshot.")
    assert text == path.read_text()
