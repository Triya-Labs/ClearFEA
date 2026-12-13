# SPDX-License-Identifier: AGPL-3.0-or-later
"""Bond detection between touching bodies (M4.2, ADR-059)."""

import json
import math
from pathlib import Path

import pytest

from clearfea_worker.geometry.bonds import (
    DEFAULT_TOLERANCE,
    bond_tolerance,
    boxes_meet,
    candidate_pairs,
    clipped_area,
    triangle_areas,
    triangle_centroids,
)
from clearfea_worker.geometry.display import FacePatch
from clearfea_worker.geometry.importer import import_geometry
from clearfea_worker.spec.geometry_schema import Topology, TopologyFace

from .step_models import block_with_hole, bond_model, two_blocks

MM = 1e-3


def detect(tmp_path: Path, step: Path) -> Topology:
    import_geometry(step, tmp_path / "out", None)
    return Topology.model_validate(json.loads((tmp_path / "out" / "topology.json").read_text()))


def face(topo: Topology, tag: int) -> TopologyFace:
    return next(f for f in topo.faces if f.tag == tag)


def test_two_blocks_touching_face_to_face_are_one_bond(tmp_path: Path) -> None:
    topo = detect(tmp_path, two_blocks(tmp_path / "pair.step"))
    # SPEC 7.1's default detection tolerance, 0.1 mm (M20.13a).
    assert topo.bond_tolerance == pytest.approx(0.1 * MM)
    assert topo.bonds is not None and len(topo.bonds) == 1
    bond = topo.bonds[0]
    assert bond.bodies == [1, 2]
    a, b = (face(topo, t) for t in bond.faces)
    assert a.bodies == [1] and b.bodies == [2]
    # Both are the 20 x 20 mm faces at x = 50 mm.
    assert a.centroid[0] == pytest.approx(50 * MM) and b.centroid[0] == pytest.approx(50 * MM)
    assert bond.area == pytest.approx(400 * MM**2, rel=1e-6)
    assert bond.gap <= 1e-9
    assert bond.overlap == 0


def test_a_block_overhanging_a_plate_bonds_over_the_overlap_only(tmp_path: Path) -> None:
    topo = detect(tmp_path, bond_model(tmp_path / "plate.step", "block_on_plate"))
    assert topo.bonds is not None
    # The overhanging block touches the plate's top over 40 x 40 mm; the third block, touching
    # the plate only along an edge, and the side faces the overhang passes are not bonds.
    assert len(topo.bonds) == 1
    bond = topo.bonds[0]
    assert bond.bodies == [1, 2]
    # Measured on the tessellation: triangles crossing the overlap's edges count in part.
    assert 0.8 * 1600 * MM**2 <= bond.area <= 1.001 * 1600 * MM**2


@pytest.mark.parametrize("overlap", [5, 10])
def test_a_lap_joint_narrower_than_a_triangle_bonds_over_the_overlap(
    tmp_path: Path, overlap: int
) -> None:
    """Two 200 x 100 mm plates overlapping by 5 or 10 mm: far narrower than the plates' display
    triangles, so a triangle counted whole or not at all found no bond (M20.2a, ADR-215)."""
    topo = detect(tmp_path, bond_model(tmp_path / "lap.step", f"lap_joint_{overlap}"))
    assert topo.bonds is not None and len(topo.bonds) == 1
    assert topo.bonds[0].bodies == [1, 2]
    assert topo.bonds[0].area == pytest.approx(overlap * 100 * MM**2, rel=1e-6)


def _lens(r1: float, r2: float, d: float) -> float:
    """Area common to two discs of radii ``r1`` and ``r2`` whose centres are ``d`` apart."""
    if d >= r1 + r2:
        return 0.0
    if d <= abs(r1 - r2):
        return math.pi * min(r1, r2) ** 2
    a = r1**2 * math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1))
    b = r2**2 * math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2))
    c = 0.5 * math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2))
    return a + b - c


def test_two_partly_overlapping_rings_bond_over_their_common_area(tmp_path: Path) -> None:
    topo = detect(tmp_path, bond_model(tmp_path / "rings.step", "rings"))
    # Rings of radii 50 and 30 mm, centres 40 mm apart: outer with outer, less each outer with
    # the other's hole, plus the holes' common part. That is two patches, one on each side of
    # the line of centres, and since the import imprints touching bodies (M20.26, ADR-253) each
    # patch is a face of its own on both rings: two bonds, where the rings' two whole faces were
    # one. Their areas are the faces' own, no longer sampled on the display tessellation.
    assert topo.bonds is not None and len(topo.bonds) == 2
    common = _lens(50, 50, 40) - 2 * _lens(50, 30, 40) + _lens(30, 30, 40)
    assert sum(b.area for b in topo.bonds) == pytest.approx(common * MM**2, rel=1e-6)
    for bond in topo.bonds:
        assert bond.area == pytest.approx(common / 2 * MM**2, rel=1e-6)
        for tag in bond.faces:
            assert face(topo, tag).area == pytest.approx(bond.area, rel=1e-6)


def test_a_pad_over_a_discs_edge_bonds_over_the_disc_only(tmp_path: Path) -> None:
    topo = detect(tmp_path, bond_model(tmp_path / "pad.step", "pad_over_disc"))
    assert topo.bonds is not None and len(topo.bonds) == 1
    # A 40 x 40 mm pad centred on the edge of a 100 mm radius disc: the full width up to
    # x = sqrt(100^2 - 20^2), then the disc's chord up to x = 100.
    start = math.sqrt(100**2 - 20**2)
    steps = 10000
    width = (100 - start) / steps
    cap = sum(
        2 * math.sqrt(100**2 - (start + (i + 0.5) * width) ** 2) * width for i in range(steps)
    )
    inside = 40 * (start - 80) + cap
    assert topo.bonds[0].area == pytest.approx(inside * MM**2, rel=0.01)


def test_a_modelled_clearance_is_not_a_bond(tmp_path: Path) -> None:
    topo = detect(tmp_path, bond_model(tmp_path / "gap.step", "blocks_with_gap"))
    assert topo.bonds == []
    assert topo.bond_tolerance is not None and topo.bond_tolerance < 0.5 * MM


def test_a_line_contact_is_not_a_bond(tmp_path: Path) -> None:
    topo = detect(tmp_path, bond_model(tmp_path / "rod.step", "cylinder_on_plate"))
    assert topo.bonds == []


def test_a_pin_in_a_hole_bonds_over_the_hole(tmp_path: Path) -> None:
    topo = detect(tmp_path, bond_model(tmp_path / "pin.step", "pin_in_hole"))
    assert topo.bonds is not None and len(topo.bonds) == 1
    bond = topo.bonds[0]
    assert {face(topo, t).type for t in bond.faces} == {"cylinder"}
    # The hole's whole face: 2 pi r h with r = 10 mm, h = 20 mm.
    assert bond.area == pytest.approx(2 * math.pi * 10 * 20 * MM**2, rel=0.01)


def test_a_pad_on_a_curved_shell_bonds_on_both_sides_of_the_seam(tmp_path: Path) -> None:
    topo = detect(tmp_path, bond_model(tmp_path / "pad.step", "pad_on_shell"))
    assert topo.bonds is not None and len(topo.bonds) == 2
    # The pad's inner face, radius 200 mm, 100 mm tall, spanning 2 asin(60/200).
    whole = 200 * 2 * math.asin(60 / 200) * 100 * MM**2
    assert sum(b.area for b in topo.bonds) == pytest.approx(whole, rel=0.01)
    # Since the import imprints touching bodies (M20.26, ADR-253) the shell's part under each
    # half of the pad is a face of its own (before, both bonds named the shell's one face): each
    # bond joins two faces of its own area.
    shell = {b.faces[0] for b in topo.bonds}
    assert len(shell) == 2 and all(face(topo, tag).type == "cylinder" for tag in shell)
    for bond in topo.bonds:
        for tag in bond.faces:
            assert face(topo, tag).area == pytest.approx(bond.area, rel=1e-6)


def test_a_single_body_has_no_bonds(tmp_path: Path) -> None:
    topo = detect(tmp_path, block_with_hole(tmp_path / "block.step"))
    assert topo.bonds == []


def test_boxes_meet_within_the_tolerance() -> None:
    a = [0, 0, 0, 1, 1, 1]
    assert boxes_meet(a, [1, 0, 0, 2, 1, 1], 0)
    assert not boxes_meet(a, [1.1, 0, 0, 2, 1, 1], 0.05)
    assert boxes_meet(a, [1.1, 0, 0, 2, 1, 1], 0.1)
    assert not boxes_meet(a, [0, 0, 1.5, 1, 1, 2], 0.1)


def _face(tag: int, bodies: list[int], bbox: list[float]) -> TopologyFace:
    return TopologyFace(
        tag=tag,
        type="plane",
        gmshType="Plane",
        area=1,
        centroid=[0, 0, 0],
        bbox=bbox,
        bodies=bodies,
    )


def test_candidate_pairs_join_faces_of_different_bodies_only() -> None:
    box = [0.0, 0, 0, 1, 1, 0]
    far = [5.0, 5, 5, 6, 6, 5]
    faces = [
        _face(3, [2], box),
        _face(1, [1], box),
        _face(2, [1], box),  # same body as face 1
        _face(4, [1, 2], box),  # shared by both bodies: already joined
        _face(5, [3], far),
    ]
    assert candidate_pairs(faces, 1e-6) == [(1, 3), (2, 3)]


def test_triangle_areas_and_centroids() -> None:
    patch = FacePatch(1, [0, 0, 0, 2, 0, 0, 0, 3, 0, 2, 3, 0], [0, 1, 2, 1, 3, 2])
    assert triangle_areas(patch) == pytest.approx([3, 3])
    assert triangle_centroids(patch) == pytest.approx([2 / 3, 1, 0, 4 / 3, 2, 0])


def test_clipped_area_is_the_exact_common_part_of_two_triangles() -> None:
    right = [(0.0, 0.0), (2.0, 0.0), (0.0, 2.0)]
    # The same triangle, either way round: all of it.
    assert clipped_area(right, list(reversed(right))) == pytest.approx(2.0)
    # A triangle reaching x = 1 only: the part of the big one left of x = 1 is 2 - 0.5.
    left = [(-5.0, -5.0), (1.0, -5.0), (1.0, 10.0)]
    assert clipped_area(right, left) == pytest.approx(0.5 * 1 * 1 + 1 * 1, rel=1e-12)
    # Apart: nothing.
    assert clipped_area(right, [(3.0, 3.0), (4.0, 3.0), (3.0, 4.0)]) == 0.0


def test_the_default_tolerance_is_a_tenth_of_a_millimetre_less_on_small_models() -> None:
    assert DEFAULT_TOLERANCE == pytest.approx(0.1 * MM)
    assert bond_tolerance(300 * MM) == pytest.approx(0.1 * MM)
    assert bond_tolerance(3.0) == pytest.approx(0.1 * MM)
    # Under 20 mm across, half a percent of the diagonal: 0.05 mm on a 10 mm part.
    assert bond_tolerance(10 * MM) == pytest.approx(0.05 * MM)


@pytest.mark.parametrize(
    ("tolerance", "size", "refused"),
    [
        (0.1 * MM, 85 * MM, False),
        (0.8 * MM, 85 * MM, False),
        (0.86 * MM, 85 * MM, True),
        (0.0, 85 * MM, True),
        (-1e-5, 85 * MM, True),
        (math.inf, 85 * MM, True),
    ],
)
def test_a_detection_tolerance_is_refused_at_a_percent_of_the_model(
    tolerance: float, size: float, refused: bool
) -> None:
    from clearfea_worker.geometry.bonds import tolerance_problem

    assert (tolerance_problem(tolerance, size) is not None) is refused


def test_a_penetration_is_an_overlap_not_a_gap(tmp_path: Path) -> None:
    """The lug reaches 0.05 mm into the base: one bond over the 20 x 20 mm faces, whose points lie
    inside the other body (M20.13a, SPEC 7.1's gap or penetration per pair)."""
    topo = detect(tmp_path, bond_model(tmp_path / "over.step", "blocks_overlapping"))
    assert topo.bonds is not None and len(topo.bonds) == 1
    bond = topo.bonds[0]
    assert bond.overlap == pytest.approx(0.05 * MM, rel=1e-3)
    assert bond.gap == 0


@pytest.mark.parametrize("build", ["block_into_plate_edge", "pin_pressed_in"])
def test_a_penetration_past_the_other_face_s_edge_is_no_gap(tmp_path: Path, build: str) -> None:
    """Second read of M20.13a: a face's points past the edge of the other face are measured to
    the surface that face lies on and stand outside the other body, so a pure penetration read
    as a gap as large as itself. Only points over the other face are classified."""
    topo = detect(tmp_path, bond_model(tmp_path / f"{build}.step", build))
    assert topo.bonds is not None and len(topo.bonds) == 1
    bond = topo.bonds[0]
    assert bond.overlap == pytest.approx(0.05 * MM, rel=1e-2)
    assert bond.gap == 0
