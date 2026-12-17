# SPDX-License-Identifier: AGPL-3.0-or-later
"""Line load (M21.3, ADR-296): a force per unit length along edges, as consistent nodal loads
that add up to its force; no solver runs. V-51 solves it (a cantilever loaded along its free
end's top edge)."""

import math

import pytest

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.applied import applied_nodal_loads, load_resultants
from clearfea_worker.deck.coordinates import GLOBAL
from clearfea_worker.deck.elements import hourglass_warnings
from clearfea_worker.deck.loads.line import edge_node_weights, line_nodal_loads
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.spec.simulation_schema import LineLoad, SimulationSpec

from .deck_meshes import hex_block, two_tets
from .test_deck import fixture_spec

#: Edge of the cube two_tets is drawn in, in metres.
A = 0.01


def line(edges: list[int], q: tuple[float, float, float], unit: str = "N/m", **extra) -> dict:  # type: ignore[no-untyped-def]
    return {
        "id": "q",
        "type": "line",
        "name": "Edge load",
        "edges": edges,
        "x": {"value": q[0], "unit": unit},
        "y": {"value": q[1], "unit": unit},
        "z": {"value": q[2], "unit": unit},
    } | extra


def nodal(mesh: VolumeMesh, data: dict) -> dict[int, tuple[float, float, float]]:
    return line_nodal_loads(mesh, LineLoad.model_validate(data), GLOBAL)


def spec_with(loads: list[dict]) -> SimulationSpec:
    spec = fixture_spec()
    spec["loads"] = loads
    return SimulationSpec.model_validate(spec)


def test_a_straight_second_order_segment_gives_a_sixth_to_each_end_and_two_thirds_between() -> None:
    # Edge 1 of two_tets is A B, 10 mm along x: one segment, A, B, then its middle node.
    mesh = two_tets(order=2)
    a, b, m = mesh.edges[1]
    loads = nodal(mesh, line([1], (0.0, 0.0, -600.0)))
    total = -600.0 * A
    assert loads[a] == pytest.approx((0.0, 0.0, total / 6), rel=1e-14)
    assert loads[b] == pytest.approx((0.0, 0.0, total / 6), rel=1e-14)
    assert loads[m] == pytest.approx((0.0, 0.0, 2 * total / 3), rel=1e-14)


def test_a_first_order_segment_gives_half_to_each_end() -> None:
    mesh = two_tets(order=1)
    a, b = mesh.edges[1]
    loads = nodal(mesh, line([1], (300.0, 0.0, 0.0)))
    assert loads == {a: pytest.approx((1.5, 0.0, 0.0)), b: pytest.approx((1.5, 0.0, 0.0))}


def test_segments_that_meet_add_their_shares_at_the_shared_node() -> None:
    # Edge 4 of a two-element hexahedral block runs 20 mm along x in two segments: the node
    # where they meet gets a sixth of each, a third of one segment's force.
    mesh = hex_block((2, 1, 1))
    flat = mesh.edges[4]
    (first_a, first_b, first_m), (second_a, second_b, second_m) = flat[:3], flat[3:]
    assert first_b == second_a
    loads = nodal(mesh, line([4], (0.0, 1000.0, 0.0)))
    segment = 1000.0 * 0.01
    assert loads[first_a][1] == pytest.approx(segment / 6, rel=1e-14)
    assert loads[first_b][1] == pytest.approx(segment / 3, rel=1e-14)
    assert loads[second_b][1] == pytest.approx(segment / 6, rel=1e-14)
    assert loads[first_m][1] == pytest.approx(2 * segment / 3, rel=1e-14)
    assert loads[second_m][1] == pytest.approx(2 * segment / 3, rel=1e-14)


@pytest.mark.parametrize("mesh", [two_tets(order=1), two_tets(order=2), hex_block((3, 2, 2))])
def test_the_nodal_loads_add_up_to_the_force_per_length_times_the_edges_length(
    mesh: VolumeMesh,
) -> None:
    """SPEC 19.5: a line load summing to its force."""
    p = mesh.positions
    length = 0.0
    for tag in mesh.edges:
        flat = mesh.edges[tag]
        step = 3 if mesh.order == 2 else 2
        for k in range(0, len(flat), step):
            a, b = flat[k], flat[k + 1]
            length += math.dist(p[3 * a : 3 * a + 3], p[3 * b : 3 * b + 3])
    q = (120.0, -45.0, 300.0)
    loads = nodal(mesh, line(sorted(mesh.edges), q))
    total = [sum(f[i] for f in loads.values()) for i in range(3)]
    assert total == pytest.approx([c * length for c in q], rel=1e-13)


def test_a_curved_segments_length_is_its_arc() -> None:
    # An eighth of a circle of radius 10 mm drawn as one second-order segment whose middle node
    # lies on the arc: the weights add up to the length of the parabola through the three nodes
    # (to the three-point rule's error, a few millionths on this bend), close to the arc's.
    r = 0.01
    ends = [(r, 0.0), (r * math.cos(math.pi / 4), r * math.sin(math.pi / 4))]
    middle = (r * math.cos(math.pi / 8), r * math.sin(math.pi / 8))
    positions = [*ends[0], 0.0, *ends[1], 0.0, *middle, 0.0]
    mesh = VolumeMesh(2, positions, [], {}, {}, {1: [0, 1, 2]})
    length = sum(edge_node_weights(mesh, [1]).values())

    def at(xi: float) -> tuple[float, float]:
        n = (xi * (xi - 1) / 2, xi * (xi + 1) / 2, 1 - xi * xi)
        pts = (ends[0], ends[1], middle)
        return tuple(sum(n[k] * pts[k][i] for k in range(3)) for i in range(2))  # type: ignore[return-value]

    steps = 20000
    parabola = sum(
        math.dist(at(-1 + 2 * k / steps), at(-1 + 2 * (k + 1) / steps)) for k in range(steps)
    )
    assert length == pytest.approx(parabola, rel=1e-5)
    assert length == pytest.approx(math.pi * r / 4, rel=1e-3)


def test_the_force_per_length_is_read_in_its_units_and_coordinate_system() -> None:
    mesh = two_tets(order=2)
    spec = fixture_spec()
    zero = {"value": 0, "unit": "mm"}
    spec["coordinateSystems"] = [
        {
            "id": "cs-1",
            "type": "cartesian",
            "name": "Turned",
            "origin": {"x": zero, "y": zero, "z": zero},
            "xDirection": {"x": 0, "y": 0, "z": 1},
            "xyDirection": {"x": 1, "y": 0, "z": 0},
        }
    ]
    spec["loads"] = [line([1], (2.0, 0.0, 0.0), "lbf/in", coordinateSystem="cs-1")]
    (resultant,) = load_resultants(SimulationSpec.model_validate(spec), mesh)
    # 2 lbf/in along the system's x, which is the global z, over 10 mm.
    assert resultant.force == pytest.approx((0.0, 0.0, 2 * 175.1268352464764 * A), rel=1e-12)


def test_applied_loads_and_totals_include_a_line_load() -> None:
    mesh = two_tets(order=2)
    spec = spec_with([line([1, 3], (0.0, 0.0, -100.0), "N/mm")])
    applied = applied_nodal_loads(spec, mesh, range(mesh.node_count))
    total = [sum(f[i] for f in applied.values()) for i in range(3)]
    length = A + math.dist((0.0, 0.0, A), (A, A, A))
    assert total == pytest.approx([0.0, 0.0, -1e5 * length], rel=1e-12)
    (resultant,) = load_resultants(spec, mesh)
    assert resultant.force == pytest.approx(tuple(total), rel=1e-12)


def test_the_deck_names_the_line_load_its_length_and_total() -> None:
    text = generate_deck(spec_with([line([1], (0.0, 0.0, -2.0), "N/mm")]), two_tets(order=2))
    assert '** Line load q "Edge load", edges 1: (0.0 N/mm, 0.0 N/mm, -2.0 N/mm) =' in text
    assert "(0.0, 0.0, -2000.0) N/m" in text
    assert "** along 0.01 m of edges, a total of (0.0, 0.0, -20.0) N" in text
    assert "*CLOAD" in text


def test_a_line_load_on_a_reduced_hexahedral_body_warns_of_hourglassing() -> None:
    spec = spec_with([line([4], (0.0, -10.0, 0.0))])
    warnings = hourglass_warnings(spec, hex_block())
    # The words say what can go wrong and what to change (the second reading of M21.3: a body
    # one element across in two directions solved to displacements of no meaning).
    assert warnings == [
        'Line load "Edge load" acts on edges of body 1, which is meshed with 20-node hexahedra '
        "with reduced integration (C3D20R). Loaded on a line, they can deform in hourglass "
        "patterns that carry no stress, and where the body is one element across in two "
        "directions the results can be meaningless. Set Elements through the thickness to 2 or "
        "more, set Integration of hexahedra to Full (C3D20), or mesh that body with tetrahedra."
    ]
    assert hourglass_warnings(spec, hex_block(), {1}) == []
    assert hourglass_warnings(spec, two_tets(order=2)) == []


def test_the_runs_log_carries_the_hourglass_warning() -> None:
    """The deck's comment reaches no one; the run's log does (M21.3's second reading)."""
    from clearfea_worker.jobs import hourglass_notes

    spec = spec_with([line([4], (0.0, -10.0, 0.0))])
    [note] = hourglass_notes(spec, hex_block())
    assert note == f"[ClearFEA] Warning: {hourglass_warnings(spec, hex_block())[0]}\n"
    full = spec.model_copy(update={"mesh": spec.mesh.model_copy(update={"integration": "full"})})
    assert hourglass_notes(full, hex_block()) == []
    assert hourglass_notes(spec, two_tets(order=2)) == []


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"edges": []}, "Edge load has no edges. Select at least one edge for it."),
        ({"edges": [1, 9]}, "uses edges [9], which the mesh does not have"),
        ({"y": None}, 'Line load "Edge load": y component has no value'),
        ({"x": {"value": 1, "unit": "N"}}, "'N' is not a force per length unit"),
    ],
)
def test_refuses_a_line_load_it_cannot_write(change: dict, message: str) -> None:
    spec = spec_with([line([1], (0.0, 0.0, -1.0)) | change])
    with pytest.raises(DeckError) as error:
        generate_deck(spec, two_tets(order=2))
    assert message in str(error.value)


def test_a_mesh_without_edges_is_refused_for_a_line_load() -> None:
    mesh = two_tets(order=2)
    bare = VolumeMesh(mesh.order, mesh.positions, mesh.elements, mesh.bodies, mesh.faces)
    with pytest.raises(DeckError, match="uses edges \\[1\\], which the mesh does not have"):
        generate_deck(spec_with([line([1], (0.0, 0.0, -1.0))]), bare)
