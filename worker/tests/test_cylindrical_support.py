# SPDX-License-Identifier: AGPL-3.0-or-later
"""The cylindrical support (M21.2, ADR-291): each face's cylinder found from the mesh, the
directions it holds at every node, its refusals, and how it meets the other supports. The deck
snapshots are in test_deck.py's SNAPSHOT_CASES; the solve is checked by V-48 and by
spikes/support_check."""

import math

import pytest

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.constraints import (
    cylinders,
    free_motions,
    holds,
    node_constraints,
    support_node_reactions,
)
from clearfea_worker.deck.linalg import cross, dot, norm
from clearfea_worker.deck.loads import fixed_support_nodes
from clearfea_worker.deck.loads.cylindrical import (
    ROUNDNESS,
    face_cylinder,
    fit_cylinder,
    fit_cylinders,
    held_directions,
    places_round,
)
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.spec.simulation_schema import CylindricalSupport, SimulationSpec

from .deck_meshes import hex_block, ring_place, tet_cube, tet_ring
from .test_deck import cylindrical_spec, fixture_spec

#: The turn of turned_ring: about (1, 0.2, -0.4) by 0.7 rad, then moved off the origin.
TURN_AXIS = (1.0, 0.2, -0.4)
TURN_ANGLE = 0.7
MOVE = (0.1, 0.05, 0.02)


def _turn(v: tuple[float, float, float]) -> tuple[float, float, float]:
    """Rodrigues' turn of ``v`` about TURN_AXIS by TURN_ANGLE."""
    k = [x / norm(TURN_AXIS) for x in TURN_AXIS]
    c, s = math.cos(TURN_ANGLE), math.sin(TURN_ANGLE)
    d = dot(v, k)
    kv = cross(k, v)
    return (
        v[0] * c + kv[0] * s + k[0] * d * (1 - c),
        v[1] * c + kv[1] * s + k[1] * d * (1 - c),
        v[2] * c + kv[2] * s + k[2] * d * (1 - c),
    )


def _turned_and_moved(p: tuple[float, float, float]) -> tuple[float, float, float]:
    q = _turn(p)
    return (q[0] + MOVE[0], q[1] + MOVE[1], q[2] + MOVE[2])


#: The ring's own axis in global components once turned.
AXIS = _turn((0.0, 0.0, 1.0))


def turned_ring(divisions: tuple[int, int, int] = (1, 4, 2), arc: float = math.pi) -> VolumeMesh:
    """tet_ring's half ring (radii 40 and 60 mm, 20 mm long) turned off every axis and moved."""
    return tet_ring(divisions, ring_place(arc=arc, turn=_turned_and_moved))


def spec_with(supports: list[dict]) -> SimulationSpec:
    spec = fixture_spec()
    spec["supports"] = supports
    spec["loads"] = [spec["loads"][0] | {"faces": [1]}]
    return SimulationSpec.model_validate(spec)


def cylindrical(faces: list[int], **held: str) -> dict:
    return {
        "id": "cyl",
        "type": "cylindrical",
        "name": "Outside",
        "faces": faces,
        "radial": "fixed",
        "tangential": "free",
        "axial": "free",
    } | held


def frictionless(faces: list[int], name: str) -> dict:
    return {"id": name.lower(), "type": "frictionless", "name": name, "faces": faces}


def position(mesh: VolumeMesh, node: int) -> tuple[float, float, float]:
    p = mesh.positions
    return (p[3 * node], p[3 * node + 1], p[3 * node + 2])


def radial_at(p: tuple[float, float, float]) -> tuple[float, float, float]:
    """The unit direction from the turned ring's axis through ``p``."""
    d = [p[i] - MOVE[i] for i in range(3)]
    h = dot(d, AXIS)
    q = [d[i] - h * AXIS[i] for i in range(3)]
    n = norm(q)
    return (q[0] / n, q[1] / n, q[2] / n)


# --- The cylinder of a face ---


@pytest.mark.parametrize(("face", "radius"), [(1, 0.04), (2, 0.06)], ids=["bore", "outside"])
def test_a_face_on_a_turned_ring_gives_its_axis_and_radius(face: int, radius: float) -> None:
    c = face_cylinder(turned_ring(), face, "Support")
    assert c.radius == pytest.approx(radius, rel=1e-12)
    assert c.axis == pytest.approx(AXIS, abs=1e-12)
    # The point is on the axis: from the axis through the base's centre, MOVE.
    d = [c.point[i] - MOVE[i] for i in range(3)]
    assert norm(cross(d, AXIS)) == pytest.approx(0.0, abs=1e-12)
    assert c.off < 1e-15


def test_the_axis_is_given_with_its_largest_component_positive() -> None:
    """The same cylinder gives the same deck: the fit's sign is put in one form."""
    upside_down = tet_ring((1, 4, 1), ring_place(turn=lambda p: (p[0], -p[1], -p[2])))
    assert face_cylinder(upside_down, 2, "Support").axis == (0.0, 0.0, 1.0)


@pytest.mark.parametrize(
    ("arc", "divisions"),
    [(2 * math.pi - 0.2, (1, 12, 1)), (math.pi / 2, (1, 3, 2)), (math.radians(20), (1, 2, 2))],
    ids=["nearly whole", "quarter", "twenty degrees"],
)
def test_arcs_from_nearly_whole_to_narrow_give_the_axis(
    arc: float, divisions: tuple[int, int, int]
) -> None:
    c = face_cylinder(turned_ring(divisions, arc), 2, "Support")
    assert c.radius == pytest.approx(0.06, rel=1e-9)
    assert c.axis == pytest.approx(AXIS, abs=1e-9)


def test_a_short_ring_meshed_with_one_element_along_it_gives_its_axis() -> None:
    """The corners lie on the face's two end circles only, which fix one cylinder."""
    mesh = tet_ring((1, 8, 1), ring_place(arc=1.9 * math.pi, length=0.002))
    c = face_cylinder(mesh, 1, "Support")
    assert c.axis == pytest.approx((0.0, 0.0, 1.0), abs=1e-12)
    assert c.radius == pytest.approx(0.04, rel=1e-12)


def test_a_curved_hexahedral_face_gives_its_axis() -> None:
    """A 20-node hexahedron's face: its four corners are the points fitted (M20.5a)."""
    mesh = hex_block((1, 4, 2), (1.0, 1.0, 1.0), ring_place(turn=_turned_and_moved))
    c = face_cylinder(mesh, 2, "Support")
    assert c.radius == pytest.approx(0.06, rel=1e-12)
    assert c.axis == pytest.approx(AXIS, abs=1e-12)


def test_a_flat_face_is_refused() -> None:
    with pytest.raises(DeckError, match="face 5 is flat in the mesh"):
        face_cylinder(turned_ring(), 5, "Cylindrical support")


def test_a_cylindrical_sliver_whose_curve_does_not_show_is_refused_as_flat() -> None:
    """A strip of a cylinder 0.6 µm wide (as G03 of the corpus has, 4 µm wide) sags by far less
    than ROUNDNESS of its size: in the mesh it is flat, and has no axis to find."""
    mesh = tet_ring((1, 2, 2), ring_place(arc=1e-5, length=0.02, turn=_turned_and_moved))
    with pytest.raises(DeckError, match="face 2 is flat in the mesh"):
        face_cylinder(mesh, 2, "Cylindrical support")


def test_a_face_off_its_cylinder_by_more_than_the_roundness_is_refused() -> None:
    """A cone is no cylinder: its corners miss the best cylinder by far more than ROUNDNESS."""

    def cone(p: tuple[float, float, float]) -> tuple[float, float, float]:
        r = (0.04 + 0.02 * p[0]) * (1 + 0.1 * p[2])
        t = math.pi * p[1]
        return (r * math.cos(t), r * math.sin(t), 0.02 * p[2])

    with pytest.raises(DeckError, match="face 2 is not cylindrical"):
        face_cylinder(tet_ring((1, 4, 2), cone), 2, "Cylindrical support")


def test_a_face_one_element_across_is_refused_and_asks_for_a_finer_mesh() -> None:
    """A narrow strip with its corners in two straight rows lies on many cylinders, and on a
    plane."""
    mesh = tet_ring((1, 1, 3), ring_place(arc=math.pi / 3, length=0.03))
    with pytest.raises(DeckError, match="face 2 is flat in the mesh") as refused:
        face_cylinder(mesh, 2, "Cylindrical support")
    assert "so that at least two elements span it" in str(refused.value)


def test_corners_in_two_rows_stand_at_two_places_round_the_axis() -> None:
    """places_round, the guard behind the fit: rows along the axis count once each."""
    rows = [
        (0.06 * math.cos(t), 0.06 * math.sin(t), z) for t in (0.0, 1.0) for z in (0, 0.01, 0.02)
    ]
    cylinder = fit_cylinder(rows + [(0.06 * math.cos(0.5), 0.06 * math.sin(0.5), 0.01)])
    assert cylinder is not None
    assert places_round(rows, cylinder, 1e-6) == 2
    assert (
        places_round(rows + [(0.06 * math.cos(0.5), 0.06 * math.sin(0.5), 0.0)], cylinder, 1e-6)
        == 3
    )


def test_a_face_with_too_few_nodes_is_refused() -> None:
    with pytest.raises(DeckError, match="face 2 has only 4 corner nodes"):
        face_cylinder(tet_cube(), 2, "Cylindrical support")


def test_fit_needs_six_points() -> None:
    assert fit_cylinder([(0.0, 0.0, float(k)) for k in range(5)]) is None


def half_bore(rows: int) -> list[tuple[float, float, float]]:
    """Corners of half a bore of 5 mm through a plate 3 mm thick, one element along the axis
    and ``rows`` evenly round it, off the origin."""
    return [
        (0.1 + 0.005 * math.cos(t), 0.2 + 0.005 * math.sin(t), 0.05 + z)
        for t in (math.pi * i / (rows - 1) for i in range(rows))
        for z in (0.0, 0.003)
    ]


@pytest.mark.parametrize("rows", [3, 4])
def test_two_levels_and_few_rows_lie_on_more_than_one_cylinder(rows: int) -> None:
    """Points at two levels and four places round or fewer, as evenly as a mesher puts them, are
    equally far from a line across the axis at mid-height: they lie exactly on a cylinder about
    it too, at right angles to the bore's, and the fit may end on either."""
    exact = [c for c in fit_cylinders(half_bore(rows)) if c.off < 1e-15]
    assert len(exact) >= 2
    assert any(c.axis == (0.0, 0.0, 1.0) for c in exact)
    assert any(abs(c.axis[2]) < 1e-9 for c in exact)


def test_a_face_one_element_along_and_three_round_is_refused() -> None:
    """tet_ring's half ring one element along and three round: its outside's corners stand at
    two levels and four places round, so a cylinder across its axis holds them as well."""
    mesh = tet_ring((1, 3, 1), ring_place())
    with pytest.raises(DeckError, match="face 2 has too few elements along or round it") as no:
        face_cylinder(mesh, 2, "Cylindrical support")
    assert "lie on more than one cylinder" in str(no.value)


def test_five_rows_at_two_levels_fix_one_cylinder() -> None:
    """Five points of one circle fix the conic every cylinder through them cuts its plane in:
    the circle, so the axis is the bore's."""
    fits = fit_cylinders(half_bore(5))
    assert [c.off < 1e-9 for c in fits] == [True] + [False] * (len(fits) - 1)
    assert fits[0].axis == (0.0, 0.0, 1.0)
    assert fits[0].radius == pytest.approx(0.005, rel=1e-12)
    c = face_cylinder(tet_ring((1, 4, 1), ring_place()), 2, "Support")
    assert c.axis == (0.0, 0.0, 1.0)
    assert c.radius == pytest.approx(0.06, rel=1e-12)


def test_the_roundness_is_a_millionth_of_the_radius() -> None:
    assert ROUNDNESS == 1e-6


def test_a_nearly_flat_cylinder_is_judged_against_the_face_not_its_radius() -> None:
    """A face 20 mm across on a cylinder of 10 m sags by 5 µm: still a cylinder, which a
    flat face 20 mm across, off it by 5 µm too, is not; ROUNDNESS of the radius would pass a
    flat face, so the smaller of radius and size is the measure."""
    big = tet_ring((1, 4, 1), ring_place(inner=9.99, outer=10.0, arc=0.002, length=0.02))
    assert face_cylinder(big, 2, "Support").radius == pytest.approx(10.0, rel=1e-6)


# --- The directions held at each node ---


@pytest.mark.parametrize(
    ("held", "names"),
    [
        ({}, ["radial"]),
        ({"radial": "free", "tangential": "fixed"}, ["tangential"]),
        ({"axial": "fixed"}, ["radial", "axial"]),
        ({"tangential": "fixed", "axial": "fixed"}, ["radial", "tangential", "axial"]),
    ],
)
def test_the_directions_held_are_those_fixed(held: dict, names: list[str]) -> None:
    support = CylindricalSupport.model_validate(cylindrical([2], **held))
    order = ("radial", "tangential", "axial")
    assert [order[k] for k in held_directions(support)] == names


def test_every_node_of_the_face_is_held_along_its_own_radial_direction() -> None:
    """Corners and mid-edge nodes alike, each along the line from the axis through it."""
    mesh = turned_ring()
    spec = spec_with([cylindrical([2])])
    constraints = node_constraints(spec, mesh)
    face_nodes = fixed_support_nodes(mesh, [2])
    assert sorted(constraints) == face_nodes
    for node in face_nodes:
        (c,) = constraints[node]
        assert c.value == 0.0
        assert c.direction == pytest.approx(radial_at(position(mesh, node)), abs=1e-12)


def test_tangential_and_axial_are_round_and_along_the_axis() -> None:
    mesh = turned_ring()
    spec = spec_with([cylindrical([2], radial="free", tangential="fixed", axial="fixed")])
    for node, (tangential, axial) in node_constraints(spec, mesh).items():
        r = radial_at(position(mesh, node))
        assert tangential.direction == pytest.approx(cross(AXIS, r), abs=1e-12)
        assert axial.direction == pytest.approx(AXIS, abs=1e-12)


def test_a_support_that_fixes_nothing_is_refused() -> None:
    spec = spec_with([cylindrical([2], radial="free")])
    with pytest.raises(DeckError, match='"Outside" leaves the radial, tangential and axial'):
        node_constraints(spec, turned_ring())


# --- With the other supports ---


def test_radial_alone_on_a_half_ring_leaves_its_turn_and_slide_along_the_axis_free() -> None:
    """Held radially only, a ring can still turn about its axis and slide along it. The turn
    is about the ring's axis, not the half ring's middle, so it is named "another way"."""
    mesh = tet_ring((1, 4, 2))
    spec = spec_with([cylindrical([2])])
    assert free_motions(mesh, holds(spec, mesh)) == ["slide along z", "move in 1 other way"]
    spec = spec_with([cylindrical([2], axial="fixed")])
    assert free_motions(mesh, holds(spec, mesh)) == ["move in 1 other way"]
    spec = spec_with([cylindrical([2], tangential="fixed")])
    assert free_motions(mesh, holds(spec, mesh)) == ["slide along z"]


def test_the_free_motions_about_a_turned_axis_are_named_by_its_face() -> None:
    """Given the fitted cylinders, the check names a slide along and a turn about a face's axis
    that are no basic motion, as the deck's refusal does; a slide along z is still named so."""
    mesh = turned_ring()
    spec = spec_with([cylindrical([2])])
    fitted = cylinders(spec, mesh)
    assert free_motions(mesh, holds(spec, mesh)) == ["move in 2 other ways"]
    assert free_motions(mesh, holds(spec, mesh), axes=fitted) == [
        "slide along the axis of face 2",
        "turn about the axis of face 2",
    ]
    spec = spec_with([cylindrical([2], tangential="fixed")])
    assert free_motions(mesh, holds(spec, mesh), axes=cylinders(spec, mesh)) == [
        "slide along the axis of face 2"
    ]
    straight = tet_ring((1, 4, 2))
    spec = spec_with([cylindrical([2])])
    assert free_motions(straight, holds(spec, straight), axes=cylinders(spec, straight)) == [
        "slide along z",
        "turn about the axis of face 2",
    ]
    words = "it can still slide along the axis of face 2 and turn about the axis of face 2"
    with pytest.raises(DeckError, match=words) as refused:
        generate_deck(spec_with([cylindrical([2])]), mesh)
    assert "Tangential stops a turn about its axis, Axial a slide along it" in str(refused.value)


def test_symmetry_and_base_planes_hold_what_the_radial_support_leaves_free() -> None:
    for mesh in (tet_ring((1, 4, 2)), turned_ring()):
        spec = spec_with(
            [cylindrical([2]), frictionless([3, 4], "Symmetry"), frictionless([5], "Base")]
        )
        assert free_motions(mesh, holds(spec, mesh)) == []


def test_a_node_where_the_support_meets_a_symmetry_plane_is_held_in_both_directions() -> None:
    """One hold, one *TRANSFORM, for the node on the outside's edge on the cut face (ADR-039
    item 3): no node gets two transforms (SPEC 8.3's conflict does not arise)."""
    mesh = turned_ring()
    spec = spec_with([cylindrical([2]), frictionless([3, 4], "Symmetry")])
    edge = set(fixed_support_nodes(mesh, [2])) & set(fixed_support_nodes(mesh, [3]))
    assert edge
    held = holds(spec, mesh)
    for node in edge:
        assert len(held[node].basis) == 2


def test_a_prescribed_radial_move_that_disagrees_is_refused() -> None:
    """A displacement that moves the outside's nodes off their cylinder disagrees with it."""
    mesh = tet_ring((1, 4, 1))
    moved = {
        "id": "move",
        "type": "displacement",
        "name": "Moved",
        "faces": [2],
        "x": {"value": 0.1, "unit": "mm"},
        "y": "free",
        "z": "free",
    }
    spec = spec_with([cylindrical([2]), moved])
    with pytest.raises(DeckError, match='cylindrical support "Outside" and the prescribed'):
        holds(spec, mesh)


def test_each_support_takes_its_own_part_of_a_shared_nodes_reaction() -> None:
    """The radial part goes to the cylindrical support, the axial part to the base under it
    (ADR-039 item 5); along the free tangential direction the force is no reaction."""
    mesh = turned_ring((1, 4, 1))
    spec = spec_with([cylindrical([2]), frictionless([5], "Base")])
    force = (3.0, -2.0, 5.0)
    forces = {n: force for n in holds(spec, mesh)}
    cylinder, base = support_node_reactions(spec, mesh, forces)
    assert sorted(cylinder) == fixed_support_nodes(mesh, [2])
    for node, share in cylinder.items():
        r = radial_at(position(mesh, node))
        assert share == pytest.approx(tuple(dot(force, r) * x for x in r), abs=1e-12)
        if node in base:
            assert base[node] == pytest.approx(tuple(dot(force, AXIS) * x for x in AXIS))


def test_the_deck_names_each_faces_axis_and_what_is_held() -> None:
    text = generate_deck(SimulationSpec.model_validate(cylindrical_spec()), tet_ring((1, 2, 2)))
    said = " ".join(line[3:] for line in text.splitlines() if line.startswith("** "))
    assert (
        'Cylindrical support outside "Outside", faces 2: radial fixed, tangential free, '
        "axial free; axes 2: point (" in said
    )
    assert "direction (0.0, 0.0, 1.0), radius 0.0" in said
    assert "frictionless and cylindrical" in text


def test_a_modal_analysis_holds_the_ring_the_same_way() -> None:
    """A modal setup (M6.1) writes the cylindrical support's groups as a static one does: the
    support holds the same directions whatever the analysis."""
    static = cylindrical_spec()
    modal = cylindrical_spec() | {"analysis": "modal", "loads": [], "solver": "spooles", "modes": 6}
    modal["materials"] = [
        m | {"density": {"value": 7850, "unit": "kg/m³"}} for m in modal["materials"]
    ]
    mesh = tet_ring((1, 2, 2))

    def held(text: str) -> tuple[list[str], list[str]]:
        """The groups and their transforms, then the step's *BOUNDARY lines on them."""
        lines = text.splitlines()
        start = lines.index(
            "** Nodes held by prescribed displacements, frictionless and cylindrical"
        )
        groups = []
        for line in lines[start:]:
            if line.startswith("** Material") or line.startswith("*NSET, NSET=RALL"):
                break
            groups.append(line)
        holds = [line for line in lines if line.startswith("C") and line[1].isdigit()]
        return groups, holds

    static_text = generate_deck(SimulationSpec.model_validate(static), mesh)
    modal_text = generate_deck(SimulationSpec.model_validate(modal), mesh)
    assert "*FREQUENCY" in modal_text
    assert "*TRANSFORM, NSET=C4, TYPE=R" in modal_text
    assert held(modal_text) == held(static_text)
