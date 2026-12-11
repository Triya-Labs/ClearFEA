# SPDX-License-Identifier: AGPL-3.0-or-later
"""Hexahedra in the deck generator (M20.5a, ADR-214): the 20-node element's node order and six
faces, every structural load and support on its faces, worked by hand, and the deck snapshots.

The meshes are built by hand (tests/deck_meshes.py), since no mesher makes hexahedra before
M20.8a. worker/spikes/hex_check solves the same decks with CalculiX (the patch test, each face
number, and the loads CalculiX applies against the ones the result reader takes out).
Snapshots live in tests/snapshots/deck/ beside the tetrahedral ones and follow their rule.
"""

import os
from pathlib import Path

import pytest

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.applied import load_resultants
from clearfea_worker.deck.coordinates import GLOBAL
from clearfea_worker.deck.elements import (
    HEX_CCX_EDGES,
    HEX_CCX_FACE_NUMBER,
    HEX_CCX_FACES,
    HEX_CCX_NODE_ORDER,
    HEX_FACE_NODES,
    HEX_GMSH_EDGES,
    Cells,
    hourglass_warnings,
)
from clearfea_worker.deck.loads import (
    BodyLoad,
    body_load_resultant,
    body_nodal_forces,
    elastic_springs,
    element_face_pressures,
    face_normal,
    fixed_support_nodes,
    force_nodal_loads,
    hydrostatic_nodal_loads,
    pressure_nodal_loads,
    remote_nodal_loads,
)
from clearfea_worker.meshing.volume import (
    C3D8,
    C3D20,
    HEX_FACES,
    UnsupportedElements,
    VolumeMesh,
)
from clearfea_worker.spec.simulation_schema import (
    ElasticSupport,
    ForceLoad,
    HydrostaticLoad,
    RemoteLoad,
    SimulationSpec,
)

from .deck_meshes import HEX_SIDES, bonded_tets, hex_and_tets, hex_block
from .test_deck import (
    edge_supports_spec,
    elastic_spec,
    fixture_spec,
    hydrostatic_spec,
    loads_spec,
    modal_spec,
    remote_spec,
)
from .test_ties import bonded_spec

SNAPSHOTS = Path(__file__).resolve().parent / "snapshots" / "deck"

#: The block of most tests: 20 x 10 x 10 mm, two elements along x.
LX, LY, LZ = 0.02, 0.01, 0.01


def spec_of(data: dict) -> SimulationSpec:
    return SimulationSpec.model_validate(data)


def position(mesh: VolumeMesh, node: int) -> tuple[float, float, float]:
    p = mesh.positions
    return (p[3 * node], p[3 * node + 1], p[3 * node + 2])


def bulged(x: tuple[float, float, float]) -> tuple[float, float, float]:
    """The straight block with its x = LX side pushed out into a curved face, by up to 1 mm in
    the middle: a place for hex_block that curves element edges and faces."""
    y, z = x[1] / LY, x[2] / LZ
    return (x[0] + 0.001 * (x[0] / LX) * 4 * y * (1 - y) * 4 * z * (1 - z), x[1], x[2])


# --- The element: node order and faces, against the CalculiX manual and e_c3d.f ---


def test_calculix_corners_are_gmshs_and_mid_edge_nodes_are_reordered() -> None:
    assert HEX_CCX_NODE_ORDER[:8] == tuple(range(8))
    assert HEX_CCX_NODE_ORDER[8:] == (8, 11, 13, 9, 16, 18, 19, 17, 10, 12, 14, 15)
    assert sorted(HEX_CCX_NODE_ORDER) == list(range(20))


def test_each_calculix_mid_edge_node_lies_on_its_calculix_edge() -> None:
    mesh = hex_block((2, 1, 1))
    cells = Cells(mesh)
    for e in range(mesh.element_count):
        gmsh = cells.nodes(e)
        ccx = [gmsh[k] for k in HEX_CCX_NODE_ORDER]
        for k, (a, b) in enumerate(HEX_CCX_EDGES):
            pa, pb = position(mesh, ccx[a]), position(mesh, ccx[b])
            mid = [(pa[i] + pb[i]) / 2 for i in range(3)]
            assert position(mesh, ccx[8 + k]) == pytest.approx(mid, abs=1e-15)


def test_gmsh_faces_map_to_calculix_faces_with_the_same_corners() -> None:
    """Gmsh's faces 0 to 5 are CalculiX's 1, 3, 6, 4, 5 and 2 (manual, *DLOAD: face 1 is
    1-2-3-4, 2 is 5-8-7-6, 3 is 1-5-6-2, 4 is 2-6-7-3, 5 is 3-7-8-4, 6 is 4-8-5-1)."""
    assert HEX_CCX_FACE_NUMBER == (1, 3, 6, 4, 5, 2)
    assert HEX_CCX_FACES == (
        (0, 1, 2, 3),
        (4, 7, 6, 5),
        (0, 4, 5, 1),
        (1, 5, 6, 2),
        (2, 6, 7, 3),
        (3, 7, 4, 0),
    )
    for local, corners in enumerate(HEX_FACES):
        ccx = HEX_CCX_FACES[HEX_CCX_FACE_NUMBER[local] - 1]
        assert {HEX_CCX_NODE_ORDER[k] for k in ccx} == set(corners)


def test_face_nodes_are_the_corners_then_the_mid_edge_nodes_between_them() -> None:
    mid = {frozenset(edge): 8 + k for k, edge in enumerate(HEX_GMSH_EDGES)}
    for corners, nodes in zip(HEX_FACES, HEX_FACE_NODES, strict=True):
        assert nodes[:4] == corners
        turn = zip(corners, (*corners[1:], corners[0]), strict=True)
        assert nodes[4:] == tuple(mid[frozenset(e)] for e in turn)


def test_cells_find_each_elements_nodes_in_a_mesh_of_two_element_types() -> None:
    mesh = hex_and_tets()
    cells = Cells(mesh)
    assert [cells.kind(e).name for e in range(4)] == ["C3D20", "C3D20", "C3D10", "C3D10"]
    assert [cells.start(e) for e in range(4)] == [0, 20, 40, 50]
    assert cells.nodes(3) == mesh.elements[50:60]
    assert [cells.body(e) for e in range(4)] == [1, 1, 2, 2]
    assert sorted(set(cells.body_nodes(1))) == list(range(32))


# --- Loads and supports on hexahedron faces, worked by hand ---


def test_a_uniform_traction_gives_corners_minus_a_twelfth_and_mid_edge_nodes_a_third() -> None:
    """SPEC 4.10 item 2: on a flat 8-node face the corners carry -1/12 of the face's force and
    the mid-edge nodes 1/3 each; the shares add up to the force."""
    mesh = hex_block((2, 1, 1))
    load = ForceLoad.model_validate(
        {
            "id": "f",
            "type": "force",
            "name": "Pull",
            "faces": [2],
            "x": {"value": 12, "unit": "kN"},
            "y": {"value": 0, "unit": "N"},
            "z": {"value": -6, "unit": "kN"},
        }
    )
    nodal = force_nodal_loads(mesh, load, GLOBAL)
    ((e, local),) = mesh.faces[2]
    face = [Cells(mesh).nodes(e)[k] for k in HEX_FACE_NODES[local]]
    assert sorted(nodal) == sorted(face)
    for k, node in enumerate(face):
        share = -1 / 12 if k < 4 else 1 / 3
        assert nodal[node] == pytest.approx((12000 * share, 0.0, -6000 * share), abs=1e-9)


def test_a_traction_on_two_element_faces_adds_up_on_shared_nodes() -> None:
    mesh = hex_block((1, 2, 1))
    load = ForceLoad.model_validate(
        {
            "id": "f",
            "type": "force",
            "name": "Pull",
            "faces": [2],
            "x": {"value": 24, "unit": "N"},
            "y": {"value": 0, "unit": "N"},
            "z": {"value": 0, "unit": "N"},
        }
    )
    nodal = force_nodal_loads(mesh, load, GLOBAL)
    assert len(nodal) == 13
    assert sum(f[0] for f in nodal.values()) == pytest.approx(24.0, abs=1e-12)
    # Each element face carries 12 N, a corner -1 and a mid-edge node 4 of it; the two corners
    # and the mid-edge node on the edge the faces share take both shares.
    by_size = sorted(round(f[0], 9) for f in nodal.values())
    assert by_size == [-2.0, -2.0, -1.0, -1.0, -1.0, -1.0, 4.0, 4.0, 4.0, 4.0, 4.0, 4.0, 8.0]


@pytest.mark.parametrize("full", [frozenset(), frozenset({1})])
def test_a_pressure_pushes_into_the_body_with_the_consistent_shares(full: frozenset) -> None:
    """1 MPa on the x = LX side (one element face, 1 cm²): 100 N into the body, along -x;
    corners -1/12 of it, mid-edge nodes 1/3; the same with C3D20R's 2 x 2 rule and C3D20's
    3 x 3 on a flat face."""
    mesh = hex_block((2, 1, 1))
    spec = fixture_spec()
    spec["loads"][0]["faces"] = [2]
    pressures = element_face_pressures(spec_of(spec), mesh)
    assert pressures == {(1, 4): 1e6}  # element 2, CalculiX face 4 (2-6-7-3, x = max)
    nodal = pressure_nodal_loads(mesh, pressures, full)
    ((e, local),) = mesh.faces[2]
    face = [Cells(mesh).nodes(e)[k] for k in HEX_FACE_NODES[local]]
    for k, node in enumerate(face):
        share = -1 / 12 if k < 4 else 1 / 3
        assert nodal[node] == pytest.approx((-100.0 * share, 0.0, 0.0), abs=1e-9)


def test_each_side_of_a_block_gets_its_calculix_face_number() -> None:
    """The sides by face tag and the face number CalculiX takes for them: the corners of that
    CalculiX face, in the written element, are the element's corners on that side."""
    mesh = hex_block((1, 1, 1), size=(LX, LY, LZ))
    cells = Cells(mesh)
    expected = {1: 6, 2: 4, 3: 3, 4: 5, 5: 1, 6: 2}
    ccx_nodes = [cells.nodes(0)[k] for k in HEX_CCX_NODE_ORDER]
    for tag, (axis, high, _) in HEX_SIDES.items():
        spec = fixture_spec()
        spec["supports"][0]["faces"] = [tag % 6 + 1]
        spec["loads"][0]["faces"] = [tag]
        ((_, number),) = element_face_pressures(spec_of(spec), mesh)
        assert number == expected[tag]
        corners = [ccx_nodes[k] for k in HEX_CCX_FACES[number - 1]]
        side = (LX, LY, LZ)[axis] if high else 0.0
        assert all(position(mesh, n)[axis] == side for n in corners)


def test_hydrostatic_pressure_on_a_wet_side_has_the_force_and_centre_of_a_triangle() -> None:
    """Water to the top of the x = LX side (10 x 10 mm), gravity along -y: the pressure grows
    linearly from 0 at y = LY to rho g LY at y = 0, so the force is rho g LY² LZ / 2 along -x,
    acting a third of the way up. Exact: the 3 x 3 rule integrates it without error."""
    mesh = hex_block((2, 1, 1))
    rho, g = 1000.0, 9.81
    load = HydrostaticLoad.model_validate(
        {
            "id": "h",
            "type": "hydrostatic",
            "name": "Water",
            "faces": [2],
            "fluidDensity": {"value": rho, "unit": "kg/m³"},
            "gravity": {
                "x": {"value": 0, "unit": "m/s²"},
                "y": {"value": -g, "unit": "m/s²"},
                "z": {"value": 0, "unit": "m/s²"},
            },
            "freeSurface": {
                "x": {"value": 0, "unit": "m"},
                "y": {"value": LY, "unit": "m"},
                "z": {"value": 0, "unit": "m"},
            },
        }
    )
    nodal = hydrostatic_nodal_loads(mesh, load)
    total = rho * g * LY**2 * LZ / 2
    assert sum(f[0] for f in nodal.values()) == pytest.approx(-total, rel=1e-13)
    assert sum(abs(f[1]) + abs(f[2]) for f in nodal.values()) < 1e-12 * total
    moment_y = sum(f[0] * position(mesh, n)[1] for n, f in nodal.items())
    assert moment_y / -total == pytest.approx(LY / 3, rel=1e-12)


def test_a_free_surface_on_an_element_edge_wets_the_elements_below_it_only() -> None:
    """Two elements up the side, the surface at their shared edge (y = LY / 2): the upper one
    carries nothing and the force is rho g (LY/2)² LZ / 2."""
    mesh = hex_block((2, 2, 1))
    rho, g = 1000.0, 9.81
    data = hydrostatic_spec()["loads"][1] | {"faces": [2]}
    data["fluidDensity"] = {"value": rho, "unit": "kg/m³"}
    data["gravity"] = {
        "x": {"value": 0, "unit": "m/s²"},
        "y": {"value": -g, "unit": "m/s²"},
        "z": {"value": 0, "unit": "m/s²"},
    }
    data["freeSurface"] = {
        "x": {"value": 0, "unit": "m"},
        "y": {"value": LY / 2, "unit": "m"},
        "z": {"value": 0, "unit": "m"},
    }
    nodal = hydrostatic_nodal_loads(mesh, HydrostaticLoad.model_validate(data))
    assert sum(f[0] for f in nodal.values()) == pytest.approx(
        -rho * g * (LY / 2) ** 2 * LZ / 2, rel=1e-13
    )
    assert all(position(mesh, n)[1] <= LY / 2 + 1e-15 for n, f in nodal.items() if any(f))


def test_a_remote_load_on_hexahedron_faces_has_its_force_and_its_moment_about_the_point() -> None:
    mesh = hex_block((2, 2, 2), place=bulged)
    data = remote_spec()["loads"][1] | {"faces": [2, 4]}
    load = RemoteLoad.model_validate(data)
    nodal = remote_nodal_loads(mesh, load, GLOBAL)
    from clearfea_worker.deck.loads import remote_vectors

    point, force, moment = remote_vectors(load, GLOBAL)
    total = [sum(f[i] for f in nodal.values()) for i in range(3)]
    assert total == pytest.approx(list(force), abs=1e-9 * max(map(abs, force)))
    about = [0.0, 0.0, 0.0]
    for n, f in nodal.items():
        r = [position(mesh, n)[i] - point[i] for i in range(3)]
        about[0] += r[1] * f[2] - r[2] * f[1]
        about[1] += r[2] * f[0] - r[0] * f[2]
        about[2] += r[0] * f[1] - r[1] * f[0]
    assert about == pytest.approx(list(moment), abs=1e-9 * max(map(abs, moment)))


def test_elastic_support_on_a_hexahedron_face_lumps_by_the_diagonal() -> None:
    """k on the x = LX side (one flat element face): a spring at every node along +x, the
    corners 3/76 of k A and the mid-edge nodes 16/76 (Hinton, Rock and Zienkiewicz), adding up
    to k A."""
    mesh = hex_block((2, 1, 1))
    support = ElasticSupport.model_validate(
        {
            "id": "e",
            "type": "elastic",
            "name": "Foundation",
            "faces": [2],
            "stiffness": {"value": 1e9, "unit": "N/m³"},
        }
    )
    springs = elastic_springs(mesh, support)
    ((e, local),) = mesh.faces[2]
    face = [Cells(mesh).nodes(e)[k] for k in HEX_FACE_NODES[local]]
    k_area = 1e9 * LY * LZ
    by_node = {s.node: s for s in springs}
    assert sorted(by_node) == sorted(face)
    for k, node in enumerate(face):
        assert by_node[node].direction == (1.0, 0.0, 0.0)
        assert by_node[node].stiffness == pytest.approx(k_area * (3 if k < 4 else 16) / 76)
    assert sum(s.stiffness for s in springs) == pytest.approx(k_area, rel=1e-14)


def test_elastic_springs_on_a_curved_hexahedron_face_add_up_to_its_area() -> None:
    mesh = hex_block((2, 2, 2), place=bulged)
    support = ElasticSupport.model_validate(
        {
            "id": "e",
            "type": "elastic",
            "name": "Foundation",
            "faces": [2],
            "stiffness": {"value": 1.0, "unit": "N/m³"},
        }
    )
    from clearfea_worker.deck.loads.force import face_node_weights

    area = sum(face_node_weights(mesh, [2]).values())
    springs = elastic_springs(mesh, support)
    assert area > LY * LZ
    assert sum(s.stiffness for s in springs) == pytest.approx(area, rel=1e-13)
    assert all(s.stiffness > 0 and s.direction[0] > 0.9 for s in springs)


def test_a_fixed_support_holds_the_corners_and_mid_edge_nodes_of_its_faces() -> None:
    mesh = hex_block((1, 2, 1))
    nodes = fixed_support_nodes(mesh, [1])
    assert len(nodes) == 13
    assert all(position(mesh, n)[0] == 0.0 for n in nodes)
    assert len([n for n in range(mesh.node_count) if position(mesh, n)[0] == 0.0]) == 13


@pytest.mark.parametrize(
    ("tag", "normal"),
    [
        (1, (-1.0, 0.0, 0.0)),
        (2, (1.0, 0.0, 0.0)),
        (3, (0.0, -1.0, 0.0)),
        (4, (0.0, 1.0, 0.0)),
        (5, (0.0, 0.0, -1.0)),
        (6, (0.0, 0.0, 1.0)),
    ],
)
def test_a_frictionless_support_takes_the_outward_normal_of_a_hexahedron_side(
    tag: int, normal: tuple[float, float, float]
) -> None:
    assert face_normal(hex_block((2, 2, 1)), tag, "Symmetry") == normal


def test_a_frictionless_support_refuses_a_curved_hexahedron_face() -> None:
    with pytest.raises(DeckError, match="face 2 is not flat"):
        face_normal(hex_block((2, 2, 2), place=bulged), 2, "Symmetry")


@pytest.mark.parametrize("full", [False, True])
def test_gravity_on_hexahedra_weighs_the_block(full: bool) -> None:
    """rho V g, with its moment about the origin through the block's centre, by C3D20R's
    2 x 2 x 2 rule and by C3D20's 3 x 3 x 3."""
    mesh = hex_block((2, 1, 2))
    bodies = frozenset({1}) if full else frozenset()
    rho, g = 7850.0, (0.0, 0.0, -9.81)
    weight = rho * LX * LY * LZ * 9.81
    force, moment, _ = body_load_resultant(mesh, {1: rho}, BodyLoad(g), bodies)
    assert force == pytest.approx((0.0, 0.0, -weight), abs=1e-12 * weight)
    assert moment == pytest.approx((-LY / 2 * weight, LX / 2 * weight, 0.0), rel=1e-12)
    nodal = body_nodal_forces(mesh, {1: rho}, BodyLoad(g), full=bodies)
    assert sum(f[2] for f in nodal.values()) == pytest.approx(-weight, rel=1e-12)


def test_the_two_hexahedron_rules_differ_on_a_curved_element_and_agree_on_a_box() -> None:
    load = BodyLoad((0.0, 0.0, 0.0), 1e4, (0.0, 0.0, 0.0), (0.0, 0.0, 1.0))
    box, curved = hex_block((1, 2, 2)), hex_block((1, 2, 2), place=bulged)
    for mesh, same in ((box, True), (curved, False)):
        reduced = body_nodal_forces(mesh, {1: 1000.0}, load)
        full = body_nodal_forces(mesh, {1: 1000.0}, load, full={1})
        gap = max(abs(reduced[n][i] - full[n][i]) for n in reduced for i in range(3))
        size = max(abs(c) for f in full.values() for c in f)
        assert (gap < 1e-12 * size) is same


def test_a_resultant_of_a_pressure_on_hexahedra_is_the_pressure_times_the_area() -> None:
    mesh = hex_block((2, 1, 1))
    spec = spec_of(fixture_spec())
    (resultant,) = load_resultants(spec, mesh)
    # faces 2 (x = LX, 1 cm²) and 3 (y = 0, 2 cm²) at 10 bar: 100 N along -x, 200 N along +y.
    assert resultant.force == pytest.approx((-100.0, 200.0, 0.0), abs=1e-9)


# --- The deck ---


def deck(data: dict, mesh: VolumeMesh, **options: object) -> str:
    return generate_deck(spec_of(data), mesh, **options)  # type: ignore[arg-type]


def test_a_20_node_element_is_written_on_two_lines_in_calculix_order() -> None:
    mesh = hex_block((2, 1, 1))
    text = deck(fixture_spec(), mesh)
    lines = text.splitlines()
    k = lines.index("*ELEMENT, TYPE=C3D20R, ELSET=B1")
    first, second = lines[k + 1].split(", "), lines[k + 2].split(", ")
    assert len(first) == 16 and first[-1].endswith(",")
    assert len(second) == 5
    written = [int(x.rstrip(",")) - 1 for x in first[1:] + second]
    nodes = Cells(mesh).nodes(0)
    assert written == [nodes[k] for k in HEX_CCX_NODE_ORDER]
    assert "** 32 nodes, 2 C3D20R elements" in lines


def test_full_integration_writes_c3d20() -> None:
    text = deck(fixture_spec(), hex_block((2, 1, 1)), full_integration_bodies={1})
    assert "*ELEMENT, TYPE=C3D20, ELSET=B1" in text
    assert "C3D20R" not in text


def test_a_mesh_of_hexahedra_and_tetrahedra_writes_each_body_with_its_element() -> None:
    data = fixture_spec()
    data["bodies"] = [{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}]
    data["supports"][0]["faces"] = [1, 11]
    data["loads"][0]["faces"] = [2, 13]
    lines = deck(data, hex_and_tets()).splitlines()
    assert "** 46 nodes, 2 C3D10 and 2 C3D20R elements" in lines
    assert "*ELEMENT, TYPE=C3D20R, ELSET=B1" in lines
    k = lines.index("*ELEMENT, TYPE=C3D10, ELSET=B2")
    assert lines[k + 1].startswith("3, ") and lines[k + 2].startswith("4, ")


def test_a_support_on_edges_of_a_c3d20r_body_gets_a_warning() -> None:
    """SPEC 4.10 item 5, ADR-214: a hold concentrated on a line of reduced-integration
    hexahedra may let them hourglass; the deck says so, and C3D20 has no such warning."""
    mesh = hex_block((2, 1, 1))
    spec = spec_of(edge_supports_hex())
    warnings = hourglass_warnings(spec, mesh)
    assert [w.split('"')[1] for w in warnings] == ["Pinned edges", "Moved line"]
    assert warnings[0] == (
        'Support "Pinned edges" holds edges of body 1, which is meshed with C3D20R elements '
        "(20-node hexahedra with reduced integration). Held on a line, they can deform in "
        "hourglass patterns that carry no stress: check the deformed shape near the edges, or "
        "hold faces instead."
    )
    text = generate_deck(spec, mesh)
    comments = [x[3:] for x in text.splitlines() if x.startswith("** ")]
    assert f"Warning: {warnings[0]}" in " ".join(comments)
    assert all(len(x) <= 132 for x in text.splitlines())
    assert hourglass_warnings(spec, mesh, {1}) == []
    assert hourglass_warnings(spec_of(fixture_spec()), mesh) == []


def test_a_thermal_analysis_on_hexahedra_waits_for_its_task() -> None:
    data = fixture_spec() | {"analysis": "steady_thermal"}
    with pytest.raises(UnsupportedElements, match="of a thermal analysis"):
        deck(data, hex_block())


def test_a_bond_to_a_hexahedral_body_waits_for_its_task() -> None:
    data = bonded_spec().model_dump(by_alias=True)
    data["bodies"] = [{"tag": t, "material": data["bodies"][0]["material"]} for t in (1, 2)]
    data["supports"] = [{"id": "f", "type": "fixed", "name": "Fixed", "faces": [1]}]
    data["loads"] = []
    data["bonds"] = [{"faces": [2, 11], "status": "detected"}]
    with pytest.raises(UnsupportedElements, match="cannot yet write a bond in a mesh"):
        deck(data, hex_and_tets())


def test_a_bond_between_tetrahedral_bodies_beside_hexahedra_waits_too() -> None:
    """A hexahedral block before two bonded tetrahedral bodies: neither bonded body holds
    hexahedra, but the bond's face nodes are still found as if every element had the same
    number of nodes, which would tie nodes inside the block. Until M20.6a the bond is
    refused (found by M20.5a's second reading)."""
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
    data = bonded_spec().model_dump(by_alias=True)
    material = data["bodies"][0]["material"]
    data["bodies"] = [{"tag": t, "material": material} for t in (1, 2, 3)]
    data["supports"] = [
        {"id": "f", "type": "fixed", "name": "Base", "faces": [12]},
        {"id": "g", "type": "fixed", "name": "Hex", "faces": [1]},
    ]
    data["loads"] = []
    data["bonds"] = [{"faces": [11, 13], "status": "detected"}]
    with pytest.raises(UnsupportedElements, match="body 1 is meshed with 20-node hexahedra"):
        deck(data, mesh)


def test_an_8_node_hexahedron_is_refused() -> None:
    """No linear hexahedron at launch (ADR-210 reading 1)."""
    corners = [
        (0, 0, 0),
        (1, 0, 0),
        (1, 1, 0),
        (0, 1, 0),
        (0, 0, 1),
        (1, 0, 1),
        (1, 1, 1),
        (0, 1, 1),
    ]
    mesh = VolumeMesh(
        1,
        [float(c) for corner in corners for c in corner],
        list(range(8)),
        {1: (0, 1)},
        {1: [(0, 2)], 2: [(0, 3)], 3: [(0, 1)]},
        types={1: C3D8.code},
    )
    with pytest.raises(UnsupportedElements, match="hexahedra are written as 20-node"):
        deck(fixture_spec(), mesh)


def test_a_hexahedral_deck_is_the_same_every_time() -> None:
    assert deck(loads_spec(), hex_block()) == deck(loads_spec(), hex_block())


# --- Snapshots: every face-based load and support on hexahedron faces ---


def supports_spec_hex() -> dict:
    """Symmetry planes on the x = 0 and z = 0 sides, the y = 0 side moved 0.1 mm along y, and
    the fixture's pressure on the x = LX side."""
    spec = fixture_spec()
    spec["supports"] = [
        {"id": "sym", "type": "frictionless", "name": "Symmetry", "faces": [1, 5]},
        {
            "id": "move",
            "type": "displacement",
            "name": "Moved side",
            "faces": [3],
            "x": "free",
            "y": {"value": 0.1, "unit": "mm"},
            "z": "free",
        },
    ]
    spec["loads"] = [spec["loads"][0] | {"faces": [2]}]
    return spec


def edge_supports_hex() -> dict:
    """test_deck's edge supports on the block: pinned along its edges on the x and y axes,
    and its far top edge along x moved 0.1 mm along y."""
    spec = edge_supports_spec()
    spec["supports"][1]["edges"] = [4]
    return spec


def mixed_spec() -> dict:
    spec = fixture_spec()
    spec["bodies"] = [{"tag": 1, "material": "steel"}, {"tag": 2, "material": "steel"}]
    spec["supports"][0]["faces"] = [1, 11]
    spec["loads"][0]["faces"] = [2, 13]
    return spec


HEX_SNAPSHOTS = {
    "hex-fixture-c3d20r": (fixture_spec, lambda: hex_block(), {}),
    "hex-fixture-c3d20": (fixture_spec, lambda: hex_block(), {"full_integration_bodies": {1}}),
    "hex-curved-c3d20r": (fixture_spec, lambda: hex_block((2, 2, 2), place=bulged), {}),
    "hex-supports-c3d20r": (supports_spec_hex, lambda: hex_block(), {}),
    "hex-edge-supports-c3d20r": (edge_supports_hex, lambda: hex_block(), {}),
    "hex-loads-c3d20r": (loads_spec, lambda: hex_block(), {}),
    "hex-remote-c3d20r": (remote_spec, lambda: hex_block(), {}),
    "hex-hydrostatic-c3d20r": (hydrostatic_spec, lambda: hex_block(), {}),
    "hex-elastic-c3d20r": (elastic_spec, lambda: hex_block(), {}),
    "hex-modal-c3d20r": (modal_spec, lambda: hex_block(), {}),
    "hex-and-tet-c3d20r-c3d10": (mixed_spec, hex_and_tets, {}),
}


@pytest.mark.parametrize("name", sorted(HEX_SNAPSHOTS))
def test_hex_deck_matches_snapshot(name: str) -> None:
    make_spec, make_mesh, options = HEX_SNAPSHOTS[name]
    text = deck(make_spec(), make_mesh(), **options)
    path = SNAPSHOTS / f"{name}.inp"
    if not path.exists():
        if os.environ.get("CLEARFEA_WRITE_SNAPSHOTS") == "1":
            path.write_text(text)
        pytest.fail(f"No snapshot {path.name}. Review the deck, then commit it as the snapshot.")
    assert text == path.read_text()


def test_every_number_in_a_hexahedral_deck_fits_calculix_fields() -> None:
    from clearfea_worker.deck.generator import FIELD_WIDTH

    text = deck(remote_spec(), hex_block((2, 2, 2), place=bulged))
    for line in text.splitlines():
        if line.startswith("*") or line.startswith("ClearFEA"):
            continue
        assert all(len(x.strip()) <= FIELD_WIDTH for x in line.split(","))
