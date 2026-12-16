# SPDX-License-Identifier: AGPL-3.0-or-later
"""Quadratic tetrahedra bent with a thin wall before any gets straight edges (M20.41, ADR-271).

SPEC 4.11's curving rule gave straight edges to an element that would fail the gate only because
it was curved. In a wall thinner than the bend of its faces across one element, nearly every
element fails curved, since only its faces on the model are curved and its edges through the wall
stay straight; straightening them pulled the faces off the model by about the wall's thickness,
and ADR-269's check refused the thin tubes of M20.18a and three pilot ducts, the meshes holding
1 to 29 percent more than their bodies. The rule now first puts the mid-side nodes the model does
not hold (inside the body, or inside a flat face of one body) where the faces' bend carries them
(`curving.bend_of`, `curving.follow_the_wall`), and keeps a patch of such moves only if it leaves
fewer elements failing and fewer failing or warned (`curving.kept_patches`).

The models are written here, for the purpose: by hand in a Gmsh session, or with Gmsh's
OpenCASCADE kernel and meshed through the mesh job.
"""

import math
from collections.abc import Callable, Iterator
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
TET10_EDGES = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))


@pytest.fixture
def gmsh() -> Iterator[Any]:
    with gmsh_session() as session:
        session.model.add("hand-built")
        yield session


# ---- the bend of the faces around a node, pure --------------------------------------------------


def on_cylinder(radius: float, a: tuple[float, float], b: tuple[float, float]) -> np.ndarray:
    """Two points of a cylinder about z, each (angle, height): their chord, the point where the
    surface puts the edge's middle (the middle of the two angles and heights) and that point's
    displacement from the chord's midpoint."""
    p = np.array([radius * math.cos(a[0]), radius * math.sin(a[0]), a[1]])
    q = np.array([radius * math.cos(b[0]), radius * math.sin(b[0]), b[1]])
    angle, height = 0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])
    middle = np.array([radius * math.cos(angle), radius * math.sin(angle), height])
    return np.array([q - p, middle - 0.5 * (p + q)])


def test_an_edge_through_a_wall_is_bent_as_the_wall_s_faces_are() -> None:
    """A wall between cylinders of 50 and 50.1 mm, edges 4 mm long on both faces (the coarse
    tube of `test_mesh_volume`): an edge from the inside face to the outside face, 4 mm round
    and 0.1 mm across, is bent by the sagitta of its arc, about 0.04 mm, as the wall's own
    surfaces would carry it: outwards to within a percent, and to within 5 percent in all."""
    step = 4.0 / 50.0
    # Edges on both faces, centred on the edge's own angle, round, along and across the tube.
    held = [
        on_cylinder(r, (centre - 0.5 * dk * step, z), (centre + 0.5 * dk * step, z + dz))
        for r in (50.0, 50.1)
        for z in (0.0, 4.0)
        for centre in (-0.5 * step, 0.5 * step, 1.5 * step)
        for dk, dz in ((1, 0.0), (0, 4.0), (1, 4.0), (1, -4.0))
    ]
    edges, bends = np.array([h[0] for h in held]), np.array([h[1] for h in held])
    p = np.array([50.0, 0.0, 1.0])
    q = np.array([50.1 * math.cos(step), 50.1 * math.sin(step), 3.0])
    moved = curving.bend_of(q - p, bends, edges)
    assert moved is not None
    angle = 0.5 * step
    exact = np.array([50.05 * math.cos(angle), 50.05 * math.sin(angle), 2.0]) - 0.5 * (p + q)
    assert np.linalg.norm(exact) == pytest.approx(0.04, rel=0.01)
    outward = np.array([math.cos(angle), math.sin(angle), 0.0])
    assert moved @ outward == pytest.approx(exact @ outward, rel=0.01)
    assert np.linalg.norm(moved - exact) < 0.05 * np.linalg.norm(exact)


def test_a_saddle_bends_its_edges_both_ways_along_one_normal() -> None:
    """The saddle z = (x^2 - y^2) / 2: an edge d across it bends by (dx^2 - dy^2) / 8 along z,
    up along x and down along y; an edge of a wall under it, along the diagonal, not at all,
    and one along x as those along x do."""
    edges = np.array([[1.0, 0, 0], [0, 1.0, 0], [1.0, 1.0, 0], [1.0, -1.0, 0], [2.0, 0, 0]])
    bends = np.array([[0, 0, (d[0] ** 2 - d[1] ** 2) / 8] for d in edges])
    along_x = curving.bend_of(np.array([0.5, 0.0, 0.1]), bends, edges)
    assert along_x is not None and along_x == pytest.approx([0, 0, 0.25 / 8])
    diagonal = curving.bend_of(np.array([0.5, 0.5, 0.1]), bends, edges)
    assert diagonal is not None and diagonal == pytest.approx([0, 0, 0], abs=1e-12)


def test_faces_that_bend_along_no_one_normal_bend_nothing() -> None:
    edges = np.array([[1.0, 0, 0], [0, 1.0, 0], [1.0, 1.0, 0]])
    crossed = np.array([[0, 0, 0.01], [0.01, 0, 0], [0, 0.01, 0.0]])
    assert curving.bend_of(np.array([0.5, 0.5, 0.1]), crossed, edges) is None
    assert curving.bend_of(np.array([0.5, 0.5, 0.1]), np.zeros((3, 3)), edges) is None


def test_no_node_is_bent_farther_than_half_its_edge() -> None:
    edges = np.array([[1.0, 0, 0], [0, 1.0, 0], [1.0, 1.0, 0]])
    bends = np.array([[0, 0, 0.1], [0, 0, 0.1], [0, 0, 0.2]])
    assert curving.bend_of(np.array([1.0, 1.0, 0.0]), bends, edges) is not None
    assert curving.bend_of(np.array([10.0, 10.0, 0.0]), bends, edges) is None


# ---- which patches are kept, pure ---------------------------------------------------------------


def test_a_patch_is_kept_only_with_fewer_failing_and_fewer_failing_or_warned() -> None:
    nan = float("nan")
    patch = np.array([0, 0, 1, 1, 2, 2, 3, 4])
    before = np.array([-0.3, 0.5, 0.01, 0.5, 0.01, 0.5, 0.01, nan])
    after = np.array([0.5, 0.5, 0.05, 0.5, 0.5, 0.05, 0.01, 0.5])
    # 0: one failing element fixed. 1: one failing now only warned, which straight edges would
    # have cleared (the corpus's torus, A05). 2: one failing fixed, one good now warned (as many
    # below the warn line as before). 3: nothing changed. 4: an element that could not be
    # measured, now good. Only 0 and 4 leave fewer elements below the warn line.
    kept = curving.kept_patches(before, after, patch)
    assert kept.tolist() == [True, False, False, False, True]
    # 1: one failing now warned, one good now warned too (more below the warn line). 2: one
    # failing fixed, one good now failing.
    worse = np.array([0.5, 0.5, 0.05, 0.05, 0.5, 0.01, 0.01, nan])
    assert curving.kept_patches(before, worse, patch).tolist() == [True, False, False, False, False]


# ---- in a Gmsh session, by hand -----------------------------------------------------------------


def lone_curved(gmsh: Any, d: float, faces: tuple[tuple[int, ...], ...]) -> list[int]:
    """The flat quadratic tetrahedron of `test_mesh_quality` (corners (0,0,0), (1,0,0), (0,1,0),
    (0.3,0.3,0.1)), the mid-side node of its edge from (1,0,0) to (0,1,0) moved by ``d`` along z,
    towards the fourth corner, with ``faces`` on the boundary (6-node triangles: corners, then
    the mid-side nodes of their edges); a far element puts the body's diagonal at about 170."""
    corners = np.array([(0, 0, 0), (1, 0, 0), (0, 1, 0), (0.3, 0.3, 0.1)], float)
    nodes = [*corners, *(0.5 * (corners[i] + corners[j]) for i, j in TET10_EDGES)]
    nodes[5] = nodes[5] + (0, 0, d)
    far = [c + 99 for c in np.array([(0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1)], float)]
    far_nodes = [*far, *(0.5 * (far[i] + far[j]) for i, j in TET10_EDGES)]
    gmsh.model.addDiscreteEntity(3, 1)
    tags = list(range(1, 21))
    points = np.array([*nodes, *far_nodes], float).ravel().tolist()
    gmsh.model.mesh.addNodes(3, 1, tags, points)
    gmsh.model.mesh.addElementsByType(1, TET10, [1, 2], tags)
    gmsh.model.addDiscreteEntity(2, 1)
    gmsh.model.mesh.addElementsByType(
        1,
        TRIANGLE6,
        list(range(100, 100 + len(faces))),
        [tags[i] for face in faces for i in face],
    )
    return tags


def position(gmsh: Any, tag: int) -> list[float]:
    return list(gmsh.model.mesh.getNode(tag)[0])


def test_an_element_with_nodes_inside_the_body_is_bent_and_its_face_stays_on_the_model(
    gmsh: Any,
) -> None:
    """The element fails curved (a Jacobian ratio of 1 - 12 d = -0.08). Its curved face is on
    the model and its three edges to the fourth corner are inside the body: they are bent with
    the face, the element no longer fails, and nothing on the model moves."""
    tags = lone_curved(gmsh, 0.09, ((0, 1, 2, 4, 5, 6),))
    corners = [position(gmsh, t) for t in tags[:7]]
    record, total = curving.straighten_failing(gmsh)
    assert total == 2
    assert record == {
        "curved": 1,
        "putBack": 0,
        "bent": 1,
        "straightened": 0,
        "partly": 0,
        "overLimit": 0,
        "largestBoundaryMove": 0.0,
    }
    assert [position(gmsh, t) for t in tags[:7]] == corners
    assert position(gmsh, tags[5]) == pytest.approx([0.5, 0.5, 0.09])
    assert _jacobian_ratio(gmsh, np.array([1]))[0] >= JACOBIAN_FAIL
    # The inside edges are curved now: their mid-side nodes are off their midpoints.
    for k, (i, j) in zip((7, 8, 9), ((3, 0), (3, 2), (3, 1)), strict=True):
        middle = 0.5 * (np.array(corners[i]) + np.array(corners[j]))
        assert np.linalg.norm(np.array(position(gmsh, tags[k])) - middle) > 1e-3


def test_a_bend_the_faces_do_not_agree_on_is_not_made(gmsh: Any) -> None:
    """The same element with the mid-side nodes of its face's other two edges moved within the
    face, each farther than the first is moved out of it: the face's nodes are not displaced
    along one normal, nothing is bent, and the element gets straight edges as before."""
    tags = lone_curved(gmsh, 0.09, ((0, 1, 2, 4, 5, 6),))
    gmsh.model.mesh.setNode(tags[4], [0.5, -0.12, 0.0], [])
    gmsh.model.mesh.setNode(tags[6], [-0.12, 0.5, 0.0], [])
    record, _ = curving.straighten_failing(gmsh)
    assert (record["bent"], record["straightened"]) == (0, 1)
    assert position(gmsh, tags[5]) == pytest.approx([0.5, 0.5, 0.0])


# ---- the flat faces of one body -----------------------------------------------------------------


def test_only_the_nodes_inside_a_flat_face_of_one_body_may_slide_within_it(gmsh: Any) -> None:
    """Two boxes sharing a face, and a cylinder: the boxes' outside faces and the cylinder's
    ends are flat faces of one body; the face the boxes share and the cylinder's round face are
    not."""
    occ = gmsh.model.occ
    occ.addBox(0, 0, 0, 1, 1, 1)
    occ.addBox(1, 0, 0, 1, 1, 1)
    occ.fragment([(3, 1)], [(3, 2)])
    occ.addCylinder(5, 0, 0, 0, 0, 1, 0.5)
    occ.synchronize()
    gmsh.option.setNumber("Mesh.MeshSizeMax", 0.2)
    gmsh.model.mesh.generate(2)
    tags, coords, _ = gmsh.model.mesh.getNodes()
    tags = np.asarray(tags, dtype=np.int64)
    xyz = np.asarray(coords).reshape(-1, 3)
    lookup = np.full(int(tags.max()) + 1, -1, dtype=np.int64)
    lookup[tags] = np.arange(len(tags))
    point, normal = curving.flat_faces(gmsh, lookup, len(tags))
    slides = ~np.isnan(normal[:, 0])

    def inside(face: int) -> np.ndarray:
        nodes, _, _ = gmsh.model.mesh.getNodes(2, face, includeBoundary=False)
        return lookup[np.asarray(nodes, dtype=np.int64)]

    kinds: dict[str, list[int]] = {"shared": [], "flat": [], "round": []}
    for _, face in gmsh.model.getEntities(2):
        up, _ = gmsh.model.getAdjacencies(2, face)
        kind = gmsh.model.getType(2, face)
        kinds["shared" if len(up) == 2 else "flat" if kind == "Plane" else "round"].append(face)
    assert len(kinds["shared"]) == 1 and len(kinds["flat"]) == 12 and len(kinds["round"]) == 1
    for face in kinds["flat"]:
        rows = inside(face)
        assert slides[rows].all()
        # Every node of the face is on its plane.
        assert np.abs(((xyz[rows] - point[rows]) * normal[rows]).sum(axis=1)).max() < 1e-12
    for face in kinds["shared"] + kinds["round"]:
        assert not slides[inside(face)].any()


# ---- through the mesh job -----------------------------------------------------------------------


def tube(wall_mm: float) -> Callable[[Any], None]:
    """A tube of 100 mm diameter and 20 mm length with the wall given."""

    def build(o: Any) -> None:
        outer = o.addCylinder(0, 0, 0, 0, 0, 20, 50)
        inner = o.addCylinder(0, 0, -1, 0, 0, 22, 50 - wall_mm)
        o.cut([(3, outer)], [(3, inner)])

    return build


def meshed(tmp_path: Path, build: Callable[[Any], None], **kwargs: Any) -> tuple[Any, list[str]]:
    step = tmp_path / "model.step"
    with gmsh_session() as session:
        build(session.model.occ)
        session.model.occ.synchronize()
        session.write(str(step))
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    events: list[dict[str, Any]] = []
    made = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "mesh",
        scaling=1.0,
        unit="mm",
        size=None,
        order=2,
        sizing=kwargs.pop("sizing", Sizing(proximity=False)),
        on_event=events.append,
        **kwargs,
    )
    return made, [str(e["text"]) for e in events if e.get("event") == "log"]


def bent_count(lines: list[str]) -> int:
    (line,) = [t for t in lines if t.startswith("Curving (SPEC 4.11):")]
    return int(line.split(" bent with their wall")[0].rsplit(", ", 1)[1].replace(",", ""))


def test_the_thin_tube_meshes_with_its_elements_bent_with_the_wall(tmp_path: Path) -> None:
    """The fault M20.18a found, in seconds: a wall of 0.1 mm meshed with elements of about 4 mm,
    proximity capture off (as a body over the per-body limit gets it, ADR-248). On `main` 770
    elements got straight edges, the mesh held about 18 percent more than the tube and was
    refused (ADR-269). Here every failing element is bent with the wall, none is straightened,
    none fails, and the mesh holds the tube to within a millionth."""
    made, lines = meshed(tmp_path, tube(0.1))
    quality = made.result.quality
    assert quality.curving.straightened == 0 and quality.curving.over_limit == 0
    assert quality.curving.largest_boundary_move == 0.0
    assert quality.gate.failed_elements == 0
    (body,) = quality.bodies
    assert body.volume_error is not None and abs(body.volume_error) < 1e-6
    assert bent_count(lines) > 500


def test_a_tube_whose_wall_holds_its_curved_elements_bends_nothing(tmp_path: Path) -> None:
    """A wall of 10 mm at the same sizes: no element fails curved, so nothing is bent or
    straightened and the mesh is made exactly as before the rule changed."""
    made, lines = meshed(tmp_path, tube(10.0))
    quality = made.result.quality
    assert quality.curving.straightened == 0 and bent_count(lines) == 0
    (body,) = quality.bodies
    assert body.volume_error is not None and abs(body.volume_error) < 1e-4
