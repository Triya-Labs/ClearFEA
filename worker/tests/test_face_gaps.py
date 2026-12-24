# SPDX-License-Identifier: AGPL-3.0-or-later
"""The narrowest gap beside each face (M24.39, ADR-412; prep/face_gaps.py), which the estimate of a
mesh reads before the mesh is made: held to the engine's own search, face by face, on models drawn
here, written into the topology of an import, and ended in time with the reach said.
"""

import json
import math
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import importing
from clearfea_worker.prep.face_gaps import WIDEST, FaceGaps, _candidates, face_gaps
from clearfea_worker.spec.geometry_schema import Topology


def slotted_plate(o: Any) -> None:
    # A 100 x 60 x 10 mm plate with a blind slot 1 mm wide and 40 mm long, 6 mm deep: a gap of
    # 1 mm across the slot and a floor of 4 mm under it.
    plate = o.addBox(0, 0, 0, 100, 60, 10)
    slot = o.addBox(30, 30, 4, 40, 1, 10)
    o.cut([(3, plate)], [(3, slot)])


def tube_with_pocket(o: Any) -> None:
    # A tube of 20 and 22 mm radius, 60 mm long: a wall of 2 mm between two cylinders; and a
    # block beside it, a body of its own, 0.5 mm away: a gap between bodies is not one.
    outer = o.addCylinder(0, 0, 0, 0, 0, 60, 22)
    inner = o.addCylinder(0, 0, -1, 0, 0, 62, 20)
    o.cut([(3, outer)], [(3, inner)])
    o.addBox(22.5, -10, 0, 20, 20, 60)


def ribbed_block(o: Any) -> None:
    # Three ribs 1.5 mm thick and 3 mm apart on a block with a rounded edge and a cross hole:
    # planes, cylinders and pairs of each, many of them no gap at all.
    import gmsh

    block = o.addBox(0, 0, 0, 80, 40, 12)
    ribs = [(3, o.addBox(20 + 4.5 * k, 0, 12, 1.5, 40, 10)) for k in range(3)]
    parts, _ = o.fuse([(3, block)], ribs)
    hole = o.addCylinder(65, -1, 6, 0, 42, 0, 4)
    (parts, _) = o.cut(parts, [(3, hole)])
    o.synchronize()
    edge = min(
        (tag for _, tag in gmsh.model.getEntities(1)),
        key=lambda t: math.dist(gmsh.model.occ.getCenterOfMass(1, t), (0, 20, 0)),
    )
    o.fillet([parts[0][1]], [edge], [3.0])


def wedge(o: Any) -> None:
    # A wedge whose sloping face is 5 degrees off its base (within the engine's angle) and a
    # cylinder standing on its end near a wall.
    points = [(0, 0), (60, 0), (60, 3 + 60 * math.tan(math.radians(5))), (0, 3)]
    corners = [o.addPoint(x, y, 0) for x, y in points]
    lines = [o.addLine(corners[k], corners[(k + 1) % 4]) for k in range(4)]
    face = o.addPlaneSurface([o.addCurveLoop(lines)])
    o.extrude([(2, face)], 0, 0, 30)


MODELS: dict[str, Callable[[Any], None]] = {
    "slotted_plate": slotted_plate,
    "tube_with_pocket": tube_with_pocket,
    "ribbed_block": ribbed_block,
    "wedge": wedge,
}


@contextmanager
def drawn(draw: Callable[[Any], None]) -> Iterator[tuple[Any, float]]:
    """The model drawn by ``draw`` in Gmsh and its diagonal."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add("gaps")
        draw(gmsh.model.occ)
        gmsh.model.occ.synchronize()
        box = gmsh.model.getBoundingBox(-1, -1)
        yield gmsh, math.dist(box[:3], box[3:])
    finally:
        gmsh.finalize()


def engines_own(limit: float, size: float) -> dict[int, float]:
    """The narrowest gap the engine finds beside each face."""
    from mesh0_mesher.worker import sizing

    least: dict[int, float] = {}
    for a, b, gap in sizing.find_proximity(limit, size):
        for face in (a, b):
            least[face] = min(gap, least.get(face, math.inf))
    return least


@pytest.mark.parametrize("name", MODELS)
def test_each_faces_narrowest_gap_is_the_engines(name: str) -> None:
    with drawn(MODELS[name]) as (gmsh, size):
        found = face_gaps(gmsh, size, seconds=60.0)
        engine = engines_own(WIDEST * size, size)
        assert found.reach == WIDEST * size
        assert found.gaps == pytest.approx(engine, rel=1e-9)
        assert engine, "the model has gaps to find"


def pin_fins(o: Any) -> None:
    # Eight by eight square pins 4 mm apart on a base, 326 faces: more pairs within reach of each
    # other than the engine asks about, most of them at the same distance.
    pins = [(3, o.addBox(2 + 10 * i, 2 + 10 * j, 5, 6, 6, 15)) for i in range(8) for j in range(8)]
    o.fuse([(3, o.addBox(0, 0, 0, 80, 80, 5))], pins)


@pytest.mark.parametrize("most", [2000, 50])
@pytest.mark.parametrize("draw", [pin_fins, tube_with_pocket, ribbed_block])
def test_the_pairs_are_the_engines_in_its_order(draw: Callable[[Any], None], most: int) -> None:
    """The faces are paired a row at a time in arrays, since the pairs of a heat sink of some
    thousands of faces took the whole search's time one by one: the same pairs, ties and all."""
    from mesh0_mesher.worker import sizing

    with drawn(draw) as (gmsh, size):
        faces = sorted(int(tag) for _, tag in gmsh.model.getEntities(2))
        bodies: dict[int, set[int]] = {}
        edges: dict[int, set[int]] = {}
        boxes: dict[int, list[float]] = {}
        for face in faces:
            up, down = gmsh.model.getAdjacencies(2, face)
            bodies[face], edges[face] = {int(v) for v in up}, {abs(int(c)) for c in down}
            boxes[face] = [float(v) for v in gmsh.model.getBoundingBox(2, face)]
    limit = WIDEST * size
    engine = sorted(
        (apart, a, b)
        for i, a in enumerate(faces)
        for b in faces[i + 1 :]
        if bodies[a] & bodies[b]
        and not edges[a] & edges[b]
        and (apart := sizing._bbox_gap(boxes[a], boxes[b])) < limit
    )[:most]
    assert engine
    assert _candidates(faces, bodies, edges, boxes, limit, most) == engine


def test_a_slot_a_wall_and_a_floor_are_the_sizes_they_were_drawn() -> None:
    with drawn(slotted_plate) as (gmsh, size):
        gaps = sorted(face_gaps(gmsh, size).gaps.values())
    # The slot's two long sides at 1 mm; its floor and the plate's base at 4 mm; the plate's top,
    # nearest to the floor beside it, at 6 mm.
    assert gaps == pytest.approx([1.0, 1.0, 4.0, 4.0, 6.0], abs=1e-6)
    with drawn(tube_with_pocket) as (gmsh, size):
        gaps = sorted(face_gaps(gmsh, size, widest=5.0).gaps.values())
    assert gaps == pytest.approx([2.0, 2.0], abs=1e-6)


def test_a_search_out_of_time_says_how_far_it_reached() -> None:
    """Every gap narrower than the reach was found; one at it or wider may be missing."""
    with drawn(slotted_plate) as (gmsh, size):
        whole = face_gaps(gmsh, size, seconds=60.0)
        none = face_gaps(gmsh, size, seconds=-1.0)
    assert none.gaps == {}
    assert 0 < none.reach <= 1.0
    assert min(whole.gaps.values()) >= none.reach * (1 - 1e-6)


def test_an_import_writes_the_gaps_in_metres(tmp_path: Path) -> None:
    path = tmp_path / "plate.step"
    with drawn(slotted_plate) as (gmsh, _):
        gmsh.write(str(path))
    importing.import_geometry(path, tmp_path / "out", "mm")
    written = json.loads((tmp_path / "out" / "topology.json").read_text())
    topology = Topology.model_validate(written)
    assert topology.gap_reach == pytest.approx(WIDEST * topology.size, rel=1e-6)
    gaps = sorted(f.gap for f in topology.faces if f.gap is not None)
    assert gaps == pytest.approx([1e-3, 1e-3, 4e-3, 4e-3, 6e-3], abs=1e-9)
    # A face with none says nothing, as a radius does.
    assert any("gap" not in face for face in written["faces"])


@pytest.mark.parametrize(
    ("found", "reach", "kept"),
    [({}, 0.5, False), ({}, 1.0, True), ({1: 0.02}, 0.0, True)],
    ids=["cut short with none", "finished with none", "cut short with one"],
)
def test_a_search_cut_short_before_it_found_a_gap_says_nothing(
    found: dict[int, float],
    reach: float,
    kept: bool,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """A reach with no gap reads as a part that has none, which put a heat sink of 900 pins at a
    thirtieth of its mesh. Without it the estimate takes the range of gaps not known."""
    from clearfea_worker.prep import finish

    said = []
    monkeypatch.setattr(finish, "emit", lambda kind, **row: said.append(kind))
    monkeypatch.setattr(finish, "face_gaps", lambda _, size: FaceGaps(found, reach * WIDEST * size))
    gaps = finish.gaps_of(object(), 2.0)  # type: ignore[arg-type]
    assert (gaps is not None) == kept
    assert said == ["log"]


def test_a_search_that_fails_leaves_the_import_as_it_was(monkeypatch: pytest.MonkeyPatch) -> None:
    from clearfea_worker.prep import finish

    def broken(*_: Any, **__: Any) -> FaceGaps:
        raise RuntimeError("the kernel would not measure")

    said: list[dict[str, Any]] = []
    monkeypatch.setattr(finish, "face_gaps", broken)
    monkeypatch.setattr(finish, "emit", lambda kind, **row: said.append({"kind": kind, **row}))
    assert finish.gaps_of(object(), 1.0) is None  # type: ignore[arg-type]
    assert said[0]["level"] == "warning" and "would not measure" in said[0]["text"]
