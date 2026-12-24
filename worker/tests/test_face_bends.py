# SPDX-License-Identifier: AGPL-3.0-or-later
"""How sharply a face that is no cylinder, sphere or torus bends (M24.39, ADR-412), against closed
forms, on models drawn here."""

import math
from collections.abc import Iterator
from pathlib import Path

import gmsh
import pytest

from clearfea_worker.prep.face_bends import bend_radius
from clearfea_worker.prep.importing import import_geometry
from clearfea_worker.spec.geometry_schema import Topology


@pytest.fixture
def kernel() -> Iterator[None]:
    gmsh.initialize(["-v", "0"], interruptible=False)
    try:
        yield
    finally:
        gmsh.finalize()


def cone_radius(least: float, most: float, height: float) -> float:
    """One over the root mean square, over a frustum's area, of the curvature round its axis,
    cos(a) / r where a is the wall's angle to the axis: the area between two radii goes as r dr,
    so the mean of k^2 is 2 cos(a)^2 ln(most / least) / (most^2 - least^2)."""
    cos = height / math.hypot(height, most - least)
    return math.sqrt((most**2 - least**2) / (2 * cos**2 * math.log(most / least)))


def face_of(kind: str) -> int:
    (tag,) = [t for _, t in gmsh.model.getEntities(2) if gmsh.model.getType(2, t) == kind]
    return int(tag)


def test_a_cone_bends_as_its_closed_form_says(kernel: None) -> None:
    gmsh.model.occ.addCone(0, 0, 0, 0, 0, 0.05, 0.03, 0.01)
    gmsh.model.occ.synchronize()
    found = bend_radius(gmsh, face_of("Cone"), 0.08)
    assert found == pytest.approx(cone_radius(0.01, 0.03, 0.05), rel=0.01)


def test_only_the_part_of_the_surface_the_face_covers_is_read(kernel: None) -> None:
    """The cone cut at half its height, away from its narrow end: the wide half's own bends."""
    cone = gmsh.model.occ.addCone(0, 0, 0, 0, 0, 0.05, 0.03, 0.01)
    box = gmsh.model.occ.addBox(-0.1, -0.1, 0, 0.2, 0.2, 0.025)
    gmsh.model.occ.intersect([(3, cone)], [(3, box)])
    gmsh.model.occ.synchronize()
    found = bend_radius(gmsh, face_of("Cone"), 0.08)
    assert found == pytest.approx(cone_radius(0.02, 0.03, 0.025), rel=0.02)


def test_a_flat_free_form_face_has_no_bend(kernel: None) -> None:
    points = [gmsh.model.occ.addPoint(0.01 * i, 0.01 * j, 0.0) for j in range(4) for i in range(4)]
    face = gmsh.model.occ.addBSplineSurface(points, 4)
    gmsh.model.occ.synchronize()
    assert bend_radius(gmsh, face, 0.05) is None


def test_an_import_records_the_bend_of_the_faces_without_a_radius(
    kernel: None, tmp_path: Path
) -> None:
    """A cylinder under a cone: the cylinder keeps its radius, the cone has its bend, and the flat
    ends have neither."""
    base = gmsh.model.occ.addCylinder(0, 0, 0, 0, 0, 20, 30)
    top = gmsh.model.occ.addCone(0, 0, 20, 0, 0, 50, 30, 10)
    gmsh.model.occ.fuse([(3, base)], [(3, top)])
    gmsh.model.occ.synchronize()
    # The kernel writes in the unit an earlier test of the process left behind, unless it is told.
    gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
    gmsh.write(str(tmp_path / "part.step"))
    import_geometry(tmp_path / "part.step", tmp_path / "out", "mm")
    text = (tmp_path / "out" / "topology.json").read_text()
    faces = Topology.model_validate_json(text).faces
    assert sorted((f.gmsh_type, f.radius is None, f.bend_radius is None) for f in faces) == [
        ("Cone", True, False),
        ("Cylinder", False, True),
        ("Plane", True, True),
        ("Plane", True, True),
    ]
    (cone,) = [f for f in faces if f.gmsh_type == "Cone"]
    assert cone.bend_radius == pytest.approx(cone_radius(0.01, 0.03, 0.05), rel=0.01)
    assert text.count('"bendRadius"') == 1
