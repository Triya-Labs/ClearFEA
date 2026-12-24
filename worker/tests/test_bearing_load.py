# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bearing load (M21.3, ADR-296): a force on cylindrical faces carried as p0 cos θ on the half
it pushes on, along the faces' own radius, with the axis found from the mesh as a cylindrical
support's (ADR-291); no solver runs. V-50 solves it (a lug pulled through its hole)."""

import math

import pytest

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.applied import applied_nodal_loads, load_resultants
from clearfea_worker.deck.coordinates import GLOBAL
from clearfea_worker.deck.elements import Cells
from clearfea_worker.deck.linalg import dot, norm
from clearfea_worker.deck.loads.bearing import AXIAL, SIDEWAYS, Bearing, bearing_nodal_loads
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.spec.simulation_schema import BearingLoad, SimulationSpec

from .deck_meshes import hex_block, ring_place, tet_ring
from .test_cylindrical_support import AXIS, MOVE, _turn, turned_ring
from .test_deck import cylindrical_spec
from .test_loads import resultant

#: tet_ring's radii and length (m).
INNER, OUTER, LENGTH = 0.04, 0.06, 0.02


def bearing(faces: list[int], f: tuple[float, float, float], unit: str = "N", **extra) -> dict:  # type: ignore[no-untyped-def]
    return {
        "id": "b",
        "type": "bearing",
        "name": "Pin",
        "faces": faces,
        "x": {"value": f[0], "unit": unit},
        "y": {"value": f[1], "unit": unit},
        "z": {"value": f[2], "unit": unit},
    } | extra


def loaded(mesh: VolumeMesh, data: dict) -> Bearing:
    return bearing_nodal_loads(mesh, BearingLoad.model_validate(data), GLOBAL)


def whole_ring(divisions: tuple[int, int, int] = (1, 16, 2)) -> VolumeMesh:
    """A whole ring (tet_ring round 2π): its bore is face 1, its outside face 2; the two cut
    faces 3 and 4 meet at y = 0, x > 0, each with nodes of its own."""
    return tet_ring(divisions, ring_place(arc=2 * math.pi))


def position(mesh: VolumeMesh, node: int) -> tuple[float, float, float]:
    p = mesh.positions
    return (p[3 * node], p[3 * node + 1], p[3 * node + 2])


def split_face(mesh: VolumeMesh, tag: int, new: int, keep) -> VolumeMesh:  # type: ignore[no-untyped-def]
    """``mesh`` with the element faces of face ``tag`` whose element's centre ``keep`` refuses
    moved to a new face ``new``: one face drawn as two, as a CAD file often holds a bore."""
    cells = Cells(mesh)
    stay, move = [], []
    for element, local in mesh.faces[tag]:
        corners = [mesh.elements[cells.start(element) + k] for k in range(4)]
        centre = [sum(position(mesh, n)[i] for n in corners) / 4 for i in range(3)]
        (stay if keep(centre) else move).append((element, local))
    faces = dict(mesh.faces)
    faces[tag], faces[new] = stay, move
    return VolumeMesh(mesh.order, mesh.positions, mesh.elements, mesh.bodies, faces, mesh.edges)


# --- The force, its direction and its size ---


@pytest.mark.parametrize("face", [1, 2], ids=["bore", "shaft"])
@pytest.mark.parametrize("direction", [(1.0, 0.0, 0.0), (0.6, -0.8, 0.0)])
def test_the_nodal_loads_add_up_to_the_force_with_nothing_along_the_axis(
    face: int, direction: tuple[float, float, float]
) -> None:
    """SPEC 19.5: a bearing load whose integral equals the force, with no axial part."""
    mesh = whole_ring()
    f = tuple(1200.0 * c for c in direction)
    result = loaded(mesh, bearing([face], f))  # type: ignore[arg-type]
    force, _ = resultant(mesh, result.loads, (0.0, 0.0, 0.0))
    d = [c / 1200.0 for c in f]
    # Along the force exactly; across it what the faceted bore leaves unbalanced, round-off of
    # the mesh's facets and of the kinks at the loaded half's edges.
    assert dot(force, d) == pytest.approx(1200.0, rel=1e-12)
    assert norm([force[i] - 1200.0 * d[i] for i in range(3)]) <= 1e-6 * 1200
    assert result.sideways <= 1e-6 * 1200
    # Every nodal load lies in the plane at right angles to the axis.
    assert all(abs(load[2]) <= 1e-12 * 1200 for load in result.loads.values())
    assert result.axial == 0.0
    assert result.bore == (face == 1)
    assert result.cylinder.radius == pytest.approx(INNER if face == 1 else OUTER, rel=1e-9)


@pytest.mark.parametrize("face", [1, 2], ids=["bore", "shaft"])
def test_the_pressure_pushes_on_the_loaded_half_only(face: int) -> None:
    # A bore is pushed away from the axis on the side the force points to; a shaft towards the
    # axis on the side the force points away from. The ring's element faces end at y = 0, so the
    # nodes of the other half get nothing.
    mesh = whole_ring()
    result = loaded(mesh, bearing([face], (0.0, 500.0, 0.0)))
    side = 1.0 if face == 1 else -1.0
    for node, load in result.loads.items():
        if side * position(mesh, node)[1] < -1e-9:
            assert load == (0.0, 0.0, 0.0)
    # On the side x > 0 the loads push the faces outward (+x) on a bore, inward on a shaft.
    right = [load for node, load in result.loads.items() if position(mesh, node)[0] > 1e-9]
    assert side * sum(load[0] for load in right) > 0.0


def test_the_peak_pressure_is_the_closed_forms() -> None:
    # p0 cos θ over the half a force F pushes on adds up to F when p0 = 2 F / (π R L); the
    # meshed bore takes it on its facets, so p0 comes closer as the mesh is made finer.
    f = 2000.0
    misses = []
    for round_ in (8, 16, 32):
        result = loaded(whole_ring((1, round_, 2)), bearing([1], (f, 0.0, 0.0)))
        misses.append(abs(result.peak / (2 * f / (math.pi * INNER * LENGTH)) - 1))
    assert misses[2] < misses[1] < misses[0] < 0.01


def test_the_axis_is_found_off_every_global_axis() -> None:
    mesh = turned_ring((1, 4, 2))
    # A force at right angles to the turned axis, from the bore's middle towards its rim.
    across = _turn((0.0, 1.0, 0.0))
    f = tuple(700.0 * c for c in across)
    result = loaded(mesh, bearing([1], f))  # type: ignore[arg-type]
    assert abs(dot(result.cylinder.axis, AXIS)) == pytest.approx(1.0, abs=1e-9)
    force, _ = resultant(mesh, result.loads, MOVE)
    # Four elements round the half ring: what is left across the force is larger than on a
    # finer ring, still far under SIDEWAYS.
    assert force == pytest.approx(f, rel=1e-12, abs=1e-5 * 700)
    assert all(abs(dot(load, AXIS)) <= 1e-9 for load in result.loads.values())


def test_a_half_bore_pushed_across_its_middle_carries_the_force() -> None:
    # tet_ring's half ring runs from 0 to π about z: a force along +y pushes on the whole half,
    # evenly either side of x = 0, so the faces wrap round it and nothing is left across.
    mesh = tet_ring((1, 8, 2))
    result = loaded(mesh, bearing([1], (0.0, 300.0, 0.0)))
    force, _ = resultant(mesh, result.loads, (0.0, 0.0, 0.0))
    assert force == pytest.approx((0.0, 300.0, 0.0), rel=1e-12, abs=1e-6 * 300)
    assert result.sideways <= 1e-6 * 300


def test_a_hexahedral_bore_carries_the_force() -> None:
    # A ring of 20-node hexahedra (hex_block on ring_place): quadrilateral faces round the bore.
    mesh = hex_block((1, 12, 2), (1.0, 1.0, 1.0), ring_place(arc=2 * math.pi))
    result = loaded(mesh, bearing([1], (0.0, -900.0, 0.0)))
    force, _ = resultant(mesh, result.loads, (0.0, 0.0, 0.0))
    assert force == pytest.approx((0.0, -900.0, 0.0), rel=1e-12, abs=1e-6 * 900)
    assert all(abs(load[2]) <= 1e-9 for load in result.loads.values())
    assert result.peak == pytest.approx(2 * 900 / (math.pi * INNER * LENGTH), rel=0.01)


def test_a_bore_drawn_as_two_faces_is_loaded_as_one() -> None:
    mesh = whole_ring()
    halves = split_face(mesh, 1, 7, lambda c: c[1] >= 0.0)
    assert halves.faces[1] and halves.faces[7]
    one = loaded(mesh, bearing([1], (400.0, 250.0, 0.0)))
    two = loaded(halves, bearing([1, 7], (400.0, 250.0, 0.0)))
    assert two.cylinder.radius == pytest.approx(one.cylinder.radius, rel=1e-9)
    assert set(two.loads) == set(one.loads)
    for node, load in one.loads.items():
        assert two.loads[node] == pytest.approx(load, rel=1e-9, abs=1e-9)


def test_a_part_along_the_axis_within_round_off_is_left_out_and_said() -> None:
    mesh = whole_ring()
    small = 0.5 * AXIAL * 1000.0
    result = loaded(mesh, bearing([1], (1000.0, 0.0, small)))
    assert result.axial == pytest.approx(small)
    force, _ = resultant(mesh, result.loads, (0.0, 0.0, 0.0))
    assert force == pytest.approx((1000.0, 0.0, 0.0), rel=1e-12, abs=1e-6 * 1000)
    text = generate_deck(_spec(bearing([1], (1000.0, 0.0, small))), mesh)
    note = " ".join(line[3:] for line in text.splitlines() if line.startswith("** "))
    assert "0.5 N along the axis left out (round-off)" in note


def test_the_force_is_read_in_its_units_and_coordinate_system() -> None:
    mesh = whole_ring()
    zero = {"value": 0, "unit": "mm"}
    spec = cylindrical_spec()
    spec["coordinateSystems"] = [
        {
            "id": "cs-1",
            "type": "cartesian",
            "name": "Turned",
            "origin": {"x": zero, "y": zero, "z": zero},
            "xDirection": {"x": 0, "y": 1, "z": 0},
            "xyDirection": {"x": -1, "y": 0, "z": 0},
        }
    ]
    spec["loads"] = [bearing([1], (2.0, 0.0, 0.0), "kN", coordinateSystem="cs-1")]
    (resultant_,) = load_resultants(SimulationSpec.model_validate(spec), mesh)
    assert resultant_.force == pytest.approx((0.0, 2000.0, 0.0), rel=1e-12, abs=1e-6 * 2000)


# --- In the deck and the reactions ---


def _spec(load: dict) -> SimulationSpec:
    spec = cylindrical_spec()
    spec["loads"] = [load]
    return SimulationSpec.model_validate(spec)


def test_applied_loads_and_totals_include_a_bearing_load() -> None:
    mesh = tet_ring((1, 8, 2))
    spec = _spec(bearing([1], (0.0, 150.0, 0.0)))
    applied = applied_nodal_loads(spec, mesh, range(mesh.node_count))
    total = [sum(f[i] for f in applied.values()) for i in range(3)]
    assert total == pytest.approx([0.0, 150.0, 0.0], rel=1e-12, abs=1e-6 * 150)
    (resultant_,) = load_resultants(spec, mesh)
    assert resultant_.force == pytest.approx(tuple(total), rel=1e-12, abs=1e-9)


def test_the_deck_names_the_bearing_its_axis_and_peak_pressure() -> None:
    text = generate_deck(_spec(bearing([1], (0.0, 150.0, 0.0))), tet_ring((1, 2, 2)))
    note = " ".join(line[3:] for line in text.splitlines() if line.startswith("** "))
    assert 'Bearing load b "Pin", faces 1: (0.0 N, 150.0 N, 0.0 N) = (0.0, 150.0, 0.0) N' in note
    assert "on a bore of radius 0.04 m about the axis through (" in note
    assert "peak pressure " in note
    assert "*CLOAD" in text


@pytest.mark.parametrize(
    ("mesh", "data", "message"),
    [
        (
            whole_ring(),
            bearing([1], (0.0, 0.0, 0.0)),
            'Bearing load "Pin" is zero. Enter the force the bearing carries.',
        ),
        (
            whole_ring(),
            bearing([1], (100.0, 0.0, 1.0)),
            'Bearing load "Pin" has a part of 1 N along the axis of its faces',
        ),
        (
            whole_ring(),
            bearing([1, 2], (100.0, 0.0, 0.0)),
            "faces 1 and 2 do not lie on one cylinder",
        ),
        (
            tet_ring((1, 8, 2)),
            bearing([1], (100.0, 0.0, 0.0)),
            "its faces do not wrap evenly round the half the force pushes on",
        ),
        (
            tet_ring((1, 8, 2)),
            bearing([1], (0.0, -100.0, 0.0)),
            'Bearing load "Pin" pushes on none of its faces',
        ),
        (
            tet_ring((1, 2, 2)),
            bearing([5], (0.0, 100.0, 0.0)),
            "face 5 is flat in the mesh",
        ),
    ],
    ids=["zero", "axial", "two-cylinders", "lopsided", "pushes-on-none", "flat"],
)
def test_refuses_a_bearing_load_it_cannot_write(mesh: VolumeMesh, data: dict, message: str) -> None:
    with pytest.raises(DeckError) as error:
        loaded(mesh, data)
    assert message in str(error.value)
    assert "cylindrical support" not in str(error.value)


def test_a_refusal_says_what_carries_the_force_instead() -> None:
    # In the words of the check before a run (packages/spec/src/bearingCheck.ts; M22.34).
    with pytest.raises(DeckError, match="the axial part as a Force on the same faces or on the"):
        loaded(whole_ring(), bearing([1], (0.0, 0.0, 100.0)))
    with pytest.raises(DeckError, match="use a Force on them instead; .* a smaller Face size"):
        loaded(tet_ring((1, 8, 2)), bearing([1], (100.0, 0.0, 0.0)))


def test_a_flat_face_is_refused_in_a_bearing_loads_words() -> None:
    with pytest.raises(DeckError) as error:
        loaded(tet_ring((1, 2, 2)), bearing([5], (0.0, 100.0, 0.0)))
    assert "A bearing load acts on cylindrical faces only" in str(error.value)


def test_a_bore_and_a_shaft_together_are_refused() -> None:
    # Two faces on one cylinder whose body lies outside it at one and inside it at the other:
    # a ring's bore with a second ring's outside of the same radius, apart along the axis.
    bore = whole_ring()
    shaft = tet_ring((1, 16, 2), ring_place(inner=0.02, outer=INNER, arc=2 * math.pi))
    offset = bore.node_count
    moved = list(shaft.positions)
    for n in range(shaft.node_count):
        moved[3 * n + 2] += 0.05
    faces = dict(bore.faces)
    first = bore.element_count
    faces[12] = [(first + e, local) for e, local in shaft.faces[2]]
    mesh = VolumeMesh(
        2,
        [*bore.positions, *moved],
        [*bore.elements, *(n + offset for n in shaft.elements)],
        {1: (0, first), 2: (first, shaft.element_count)},
        faces,
    )
    with pytest.raises(DeckError, match="a bore in places and a shaft in others"):
        loaded(mesh, bearing([1, 12], (100.0, 0.0, 0.0)))


def test_the_sideways_limit_is_a_hundredth_of_the_force() -> None:
    assert SIDEWAYS == 0.01
    assert AXIAL == 1e-3
