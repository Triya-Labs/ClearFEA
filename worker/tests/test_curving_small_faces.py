# SPDX-License-Identifier: AGPL-3.0-or-later
"""Quadratic tetrahedra at faces smaller than the mesh, and mid-side nodes Gmsh put on the wrong
part of a face (M20.46, ADR-283).

SPEC 4.11's curving rule gave straight edges to an element that would fail the gate only because
it was curved, but moved no mid-side node of the boundary farther than a fifth of its edge. An
edge across a fillet, a hole or a tip smaller than the elements spans more than 87 degrees of it,
so its mid-side node is farther than that from the edge's midpoint: those elements kept their
curved edges and failed the gate (24 parts of M20.18a and a NIST part of M20.19). The limit is
now 0.5 percent of the body's diagonal alone, and an element the limit stops has its edges made
as straight as the limit allows, which it keeps only if it then passes the fail line.

On faces made from splines (the chess king, the knight and the so101 parts of the pilot set)
Gmsh's search for the closest point of a face fails for a point just off it and answers a corner
of the face's parameters, so raising the order put some mid-side nodes on the far side of the
face. The rule first puts such a
node back halfway between its corners' parameters (`curving.put_back`, `curving.crossing`).

The models are written here, for the purpose: by hand in a Gmsh session, or with Gmsh's
OpenCASCADE kernel and meshed through the mesh job.
"""

import math
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from clearfea_worker.geometry.importer import gmsh_session
from clearfea_worker.prep import curving, importing, meshing
from clearfea_worker.prep.quality import JACOBIAN_FAIL, _jacobian_ratio
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

TET10, TRIANGLE6 = 11, 9


@pytest.fixture
def gmsh() -> Iterator[Any]:
    with gmsh_session() as session:
        session.model.add("small-faces")
        yield session


# ---- the limit ----------------------------------------------------------------------------------


def test_a_boundary_node_moves_at_most_half_a_percent_of_its_body_s_diagonal() -> None:
    """The limit no longer depends on the edge: half a percent of the diagonal, whatever the
    edge (ADR-283; ADR-232's smaller of a fifth of the edge and that)."""
    assert curving.allowed_move(np.array([1000.0, 10.0])) == pytest.approx([5.0, 0.05])


def flat_curved(gmsh: Any, d: float) -> list[int]:
    """A flat quadratic tetrahedron (corners (0,0,0), (1,0,0), (0,1,0), (0.3,0.3,0.1)) whose
    mid-side node between the second and third corners is lifted by ``d``, every face on the
    boundary: its body's diagonal is about 1.418, so a boundary node moves at most 0.00709. It
    fails the gate from d of about 0.081 (a Jacobian ratio of 0.04 at 0.08, -0.02 at 0.085)."""
    corners = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.3, 0.3, 0.1)]
    edges = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))
    points = corners + [tuple((np.add(corners[a], corners[b]) / 2).tolist()) for a, b in edges]
    points[5] = (points[5][0], points[5][1], points[5][2] + d)
    gmsh.model.addDiscreteEntity(3, 1)
    tags = list(range(1, 11))
    gmsh.model.mesh.addNodes(3, 1, tags, [c for p in points for c in p])
    gmsh.model.mesh.addElementsByType(1, TET10, [1], tags)
    gmsh.model.addDiscreteEntity(2, 1)
    faces = ((0, 1, 2, 4, 5, 6), (0, 1, 3, 4, 9, 7), (1, 2, 3, 5, 8, 9), (0, 2, 3, 6, 8, 7))
    gmsh.model.mesh.addElementsByType(
        1, TRIANGLE6, [100, 101, 102, 103], [tags[i] for face in faces for i in face]
    )
    return tags


def test_an_element_the_limit_stops_keeps_edges_as_straight_as_the_limit_allows(
    gmsh: Any,
) -> None:
    """Lifted by 0.085, straight edges would move the node 0.085, past the 0.00709 allowed; moved
    by 0.00709 the element no longer fails (0.0779 is above the fail line's 0.081), so it keeps
    that move, and the node stays curved by the rest."""
    tags = flat_curved(gmsh, 0.085)
    assert _jacobian_ratio(gmsh, np.array([1]))[0] < JACOBIAN_FAIL
    record, total = curving.straighten_failing(gmsh)
    limit = 0.005 * math.sqrt(2.0 + 0.1**2)
    assert total == 1
    assert record == {
        "curved": 1,
        "putBack": 0,
        "bent": 0,
        "straightened": 1,
        "partly": 1,
        "overLimit": 0,
        "largestBoundaryMove": pytest.approx(limit),
    }
    assert list(gmsh.model.mesh.getNode(tags[5])[0]) == pytest.approx([0.5, 0.5, 0.085 - limit])
    assert _jacobian_ratio(gmsh, np.array([1]))[0] >= JACOBIAN_FAIL


def test_an_element_the_limit_cannot_clear_keeps_its_curved_edges(gmsh: Any) -> None:
    """Lifted by 0.09, the move the limit allows leaves it at 0.0829, still failing: the node is
    put back where it was and the gate fails the element, as before."""
    tags = flat_curved(gmsh, 0.09)
    record, _ = curving.straighten_failing(gmsh)
    assert (record["straightened"], record["partly"], record["overLimit"]) == (0, 0, 1)
    assert record["largestBoundaryMove"] == 0.0
    assert list(gmsh.model.mesh.getNode(tags[5])[0]) == pytest.approx([0.5, 0.5, 0.09])


def test_a_node_moved_part_of_the_way_by_one_element_is_held_to_the_limit_by_the_next(
    gmsh: Any,
) -> None:
    """Two flat quadratic tetrahedra share the edge from (1,0,0) to (0,1,0), whose mid-side node
    is lifted by 0.012, past the 0.00707 a boundary node may move (the body's diagonal is about
    1.414). The first, 0.012 high, passes once the node has moved the limit's length; the second,
    0.004 high, still fails there and would pass only with the node all the way down. The limit
    holds for the whole of a node's move: the second keeps its curved edges and fails the gate,
    where moving the node the rest of the way for it would have moved it 0.012 in all."""
    corners = {1: (0, 0, 0), 2: (1, 0, 0), 3: (0, 1, 0), 4: (0.3, 0.3, 0.012)}
    corners |= {5: (1, 1, 0), 6: (0.7, 0.7, 0.004)}
    points = {k: tuple(float(c) for c in v) for k, v in corners.items()}
    mids: dict[tuple[int, int], int] = {}
    edges = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))

    def element(c: list[int]) -> list[int]:
        out = list(c)
        for a, b in edges:
            key = (min(c[a], c[b]), max(c[a], c[b]))
            if key not in mids:
                mids[key] = len(points) + 1
                points[mids[key]] = tuple((np.add(points[c[a]], points[c[b]]) / 2).tolist())
            out.append(mids[key])
        return out

    first, second = element([1, 2, 3, 4]), element([2, 5, 3, 6])
    shared = mids[(2, 3)]
    points[shared] = (0.5, 0.5, 0.012)
    gmsh.model.addDiscreteEntity(3, 1)
    tags = sorted(points)
    gmsh.model.mesh.addNodes(3, 1, tags, [c for t in tags for c in points[t]])
    gmsh.model.mesh.addElementsByType(1, TET10, [1, 2], first + second)
    gmsh.model.addDiscreteEntity(2, 1)
    sides = ((0, 1, 2, 4, 5, 6), (0, 1, 3, 4, 9, 7), (1, 2, 3, 5, 8, 9), (0, 2, 3, 6, 8, 7))
    faces = [[e[i] for i in side] for e in (first, second) for side in sides]
    gmsh.model.mesh.addElementsByType(
        1, TRIANGLE6, list(range(100, 100 + len(faces))), [n for f in faces for n in f]
    )
    assert (_jacobian_ratio(gmsh, np.array([1, 2])) < JACOBIAN_FAIL).all()
    record, _ = curving.straighten_failing(gmsh)
    limit = 0.005 * math.sqrt(2.0 + 0.012**2)
    assert (record["straightened"], record["partly"], record["overLimit"]) == (1, 1, 1)
    assert record["largestBoundaryMove"] == pytest.approx(limit)
    assert list(gmsh.model.mesh.getNode(shared)[0]) == pytest.approx([0.5, 0.5, 0.012 - limit])
    ratio = _jacobian_ratio(gmsh, np.array([1, 2]))
    assert ratio[0] >= JACOBIAN_FAIL > ratio[1]


# ---- mid-side nodes put back on their face ------------------------------------------------------


def cylinder(gmsh: Any, radius: float = 10.0, height: float = 20.0, size: float = 3.0) -> int:
    """A cylinder about z meshed with quadratic tetrahedra; the tag of its round face."""
    gmsh.model.occ.addCylinder(0, 0, 0, 0, 0, height, radius)
    gmsh.model.occ.synchronize()
    gmsh.option.setNumber("Mesh.MeshSizeMax", size)
    gmsh.option.setNumber("Mesh.MeshSizeMin", size)
    gmsh.model.mesh.generate(3)
    gmsh.model.mesh.setOrder(2)
    (face,) = [f for _, f in gmsh.model.getEntities(2) if gmsh.model.getType(2, f) == "Cylinder"]
    return face


def test_an_edge_across_the_seam_of_a_round_face_crosses_it_there(gmsh: Any) -> None:
    """Two points 5 degrees either side of the line where the round face's angle starts again,
    their parameters as the search for the closest point reads them (5 and 355 degrees):
    halfway between them is the far side of the cylinder, 180 degrees round, while the edge
    between them crosses the face at 0 degrees. The face closes on itself across its angle and
    not along its height."""
    face = cylinder(gmsh)
    a = math.radians(5.0)
    ends = np.array(
        [[10 * math.cos(a), -10 * math.sin(a), 5.0], [10 * math.cos(a), 10 * math.sin(a), 5.0]]
    )
    middle, length = ends.mean(axis=0), float(np.linalg.norm(ends[1] - ends[0]))
    assert sorted(curving.periods(gmsh, 2, face, length)) == pytest.approx([0.0, 2 * math.pi])
    par = [np.asarray(gmsh.model.getParametrization(2, face, list(e))) for e in ends]
    plain = gmsh.model.getValue(2, face, list(0.5 * (par[0] + par[1])))
    assert plain == pytest.approx([-10.0, 0.0, 5.0], abs=1e-9)
    found = curving.crossing(gmsh, 2, face, par, middle, length)
    assert found is not None
    point, parameters = found
    assert point == pytest.approx([10.0, 0.0, 5.0], abs=1e-9)
    assert list(gmsh.model.getValue(2, face, parameters)) == pytest.approx(point, abs=1e-9)


def test_a_corner_s_own_parameters_are_read_before_the_search(gmsh: Any) -> None:
    """A node of the round face's mesh: its parameters are the ones the mesh keeps, and a point
    not on the face (the search's answer would not read back to it) has none."""
    face = cylinder(gmsh)
    inside, _, _ = gmsh.model.mesh.getNodes(2, face, includeBoundary=False)
    node = int(inside[0])
    where, own, _, _ = gmsh.model.mesh.getNode(node)
    found = curving.parameters_of(gmsh, 2, face, node, np.asarray(where), 1.0)
    assert found is not None and list(found) == list(own)
    assert curving.parameters_of(gmsh, 2, face, node, np.array([0.0, 0.0, 5.0]), 1.0) is None


def test_a_mid_side_node_on_the_far_side_of_its_face_is_put_back(gmsh: Any) -> None:
    """A mid-side node of the round face moved to the other side of the cylinder, where a failed
    search for the closest point puts it: every element on its edge is inside out. The rule puts
    it back where raising the order put it, moves nothing else, and no element fails."""
    face = cylinder(gmsh)
    _, nodes = gmsh.model.mesh.getElementsByType(TRIANGLE6, face)
    node = int(np.asarray(nodes).reshape(-1, 6)[0, 3])
    where, parameters, _, _ = gmsh.model.mesh.getNode(node)
    tags, coords, _ = gmsh.model.mesh.getNodes()
    before = dict(zip(np.asarray(tags).tolist(), np.asarray(coords).reshape(-1, 3), strict=True))
    gmsh.model.mesh.setNode(node, [-where[0], -where[1], where[2]], [])
    tets, _ = gmsh.model.mesh.getElementsByType(TET10)
    assert (_jacobian_ratio(gmsh, np.asarray(tets)) < JACOBIAN_FAIL).sum() >= 1
    record, _ = curving.straighten_failing(gmsh)
    assert record["putBack"] == 1
    assert (record["straightened"], record["overLimit"]) == (0, 0)
    tags, coords, _ = gmsh.model.mesh.getNodes()
    after = dict(zip(np.asarray(tags).tolist(), np.asarray(coords).reshape(-1, 3), strict=True))
    assert after[node] == pytest.approx(before[node], abs=1e-9)
    assert all((after[t] == before[t]).all() for t in before if t != node)
    assert (_jacobian_ratio(gmsh, np.asarray(tets)) >= JACOBIAN_FAIL).all()


def test_a_node_whose_face_has_no_parameters_is_left_where_it_is(gmsh: Any) -> None:
    """A node of a mesh without a model (a discrete face) moved far off its edge: there are no
    parameters to read, so the node stays, and the element is straightened if the limit lets
    it or left failing (here the body is large, and it gets straight edges)."""
    tags = flat_curved(gmsh, 2.0)
    record, _ = curving.straighten_failing(gmsh)
    assert record["putBack"] == 0
    assert record["straightened"] + record["overLimit"] == 1
    assert list(gmsh.model.mesh.getNode(tags[0])[0]) == [0.0, 0.0, 0.0]


# ---- through the mesh job -----------------------------------------------------------------------


def test_a_block_with_a_fillet_smaller_than_its_elements_meshes_and_passes(
    tmp_path: Path,
) -> None:
    """The fault M20.18a found (small-fillet-10mm-0.000316): a block of 10 x 10 x 5 mm with one
    edge rounded at 0.0474 mm, meshed at the default sizes. Its smallest elements are about 0.17
    mm, so an edge across the fillet spans a quarter of a circle and its mid-side node is 0.21 of
    the edge off its midpoint: on `main` 6 elements kept their curved edges over the limit and
    the mesh failed the gate. Here none fails, no boundary node moved more than half a percent of
    the diagonal, and the mesh holds the block to within a millionth."""
    a, f = 10.0, 0.000316 * 1.5 * 10.0
    step = tmp_path / "model.step"
    with gmsh_session() as session:
        occ = session.model.occ
        box = occ.addBox(0, 0, 0, a, a, a / 2)
        occ.synchronize()
        # The edge along z at x = y = a.
        (edge,) = [
            e
            for _, e in session.model.getEntities(1)
            if np.allclose(np.reshape(session.model.getBoundingBox(1, e), (2, 3))[:, :2], a)
        ]
        occ.fillet([box], [edge], [f])
        occ.synchronize()
        session.write(str(step))
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    made = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "mesh",
        scaling=1.0,
        unit="mm",
        size=None,
        order=2,
        sizing=Sizing(),
        on_event=lambda _: None,
    )
    quality = made.result.quality
    assert quality.gate.failed_elements == 0
    assert quality.curving.over_limit == 0 and quality.curving.straightened > 0
    diagonal = math.sqrt(a * a + a * a + a * a / 4) / 1000.0
    assert quality.curving.largest_boundary_move <= 0.005 * diagonal
    (body,) = quality.bodies
    assert body.volume_error is not None and abs(body.volume_error) < 1e-6


def test_a_node_two_bodies_hold_is_held_to_the_smaller_body_s_limit(gmsh: Any) -> None:
    """The edge from (1,0,0) to (0,1,0) is shared by an element of a large body (a far element
    makes its diagonal about 173, so its nodes may move 0.87) and one of a small body (diagonal
    about 1.45, 0.0072), as on a face the bodies of a group share (M20.6b). Its mid-side node is
    lifted by 0.3 and both elements fail. Straight edges for the large body's element would move
    the node 0.3, forty times the small body's limit: the node is held to the smaller limit,
    whichever element moves it, so both keep their curved edges, as before ADR-283."""
    edges = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))
    points: dict[int, tuple[float, ...]] = {
        1: (0.0, 0.0, 0.0),
        2: (1.0, 0.0, 0.0),
        3: (0.0, 1.0, 0.0),
        4: (0.3, 0.3, 0.012),
        5: (1.0, 1.0, 0.0),
        6: (0.7, 0.7, 0.004),
        7: (99.0, 99.0, 99.0),
        8: (100.0, 99.0, 99.0),
        9: (99.0, 100.0, 99.0),
        10: (99.0, 99.0, 100.0),
    }
    owner = {k: 1 for k in (1, 2, 3, 4, 7, 8, 9, 10)} | {5: 2, 6: 2}
    mids: dict[tuple[int, int], int] = {}

    def element(c: list[int], body: int) -> list[int]:
        out = list(c)
        for a, b in edges:
            key = (min(c[a], c[b]), max(c[a], c[b]))
            if key not in mids:
                mids[key] = max(points) + 1
                points[mids[key]] = tuple((np.add(points[c[a]], points[c[b]]) / 2).tolist())
                owner[mids[key]] = body
            out.append(mids[key])
        return out

    large, far, small = (
        element([1, 2, 3, 4], 1),
        element([7, 8, 9, 10], 1),
        element([2, 5, 3, 6], 2),
    )
    shared = mids[(2, 3)]
    points[shared] = (0.5, 0.5, 0.3)
    for body in (1, 2):
        gmsh.model.addDiscreteEntity(3, body)
        tags = sorted(t for t in points if owner[t] == body)
        gmsh.model.mesh.addNodes(3, body, tags, [c for t in tags for c in points[t]])
    gmsh.model.mesh.addElementsByType(1, TET10, [1, 3], large + far)
    gmsh.model.mesh.addElementsByType(2, TET10, [2], small)
    gmsh.model.addDiscreteEntity(2, 1)
    sides = ((0, 1, 2, 4, 5, 6), (0, 1, 3, 4, 9, 7), (1, 2, 3, 5, 8, 9), (0, 2, 3, 6, 8, 7))
    faces = [[e[i] for i in side] for e in (large, small, far) for side in sides]
    gmsh.model.mesh.addElementsByType(
        1, TRIANGLE6, list(range(100, 100 + len(faces))), [n for f in faces for n in f]
    )
    assert (_jacobian_ratio(gmsh, np.array([1, 2])) < JACOBIAN_FAIL).all()
    record, _ = curving.straighten_failing(gmsh)
    assert (record["straightened"], record["overLimit"]) == (0, 2)
    assert list(gmsh.model.mesh.getNode(shared)[0]) == pytest.approx([0.5, 0.5, 0.3])
