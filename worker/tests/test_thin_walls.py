# SPDX-License-Identifier: AGPL-3.0-or-later
"""Thin walls meshed or refused in seconds, not after minutes (M20.47, ADR-284).

A wall thinner than its elements has no node inside it: its elements join the triangles of its
two sides, about one and a half to a triangle, while every count before the volume mesh rested on
its volume or on one element to a triangle. A 0.1 mm plate 100 by 60 mm was counted at 859,332
elements, under the per-body limit, and its volume mesh, about 1.3 million, ran into the mesh
job's time limit. ClearFEA counts such a body at `counting.ELEMENTS_PER_TRIANGLE_THIN` elements to
a triangle (`counting.thin_count`), the fewest measured on the walls of the families, and refuses
it past its limit, so that M20.25's retries follow at once (`counting.whole_model`).

Proximity capture sizes the whole of both faces of a narrow gap, so the triangles of those faces
are known before the surface mesh: a 0.0316 mm tube 100 mm across would get about two million
of them, refused only after a surface mesh of a hundred seconds. A body whose faces would get
more than `counting.BEFORE_SURFACE_MARGIN` times its limit is refused before it
(`counting.before_surface`).

Without its gap, a thin curved wall is meshed at the global size, whose chords sink deeper than
the wall is thick, and the volume mesher finds its two sides crossing. The mesh job then meshes it
again with its curved faces sized so that their chords stay inside the wall
(`mesh_engine.wall_size`, `meshing.thin_walls_crossed`), and names the wall where it still cannot
(`meshing.crossed_wall`).
"""

import json
import math
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from clearfea_worker.meshing.mesher import MeshFailure
from clearfea_worker.prep import child, counting, importing, mesh_engine, meshing
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

MM = 1e-3
PER = counting.ELEMENTS_PER_TRIANGLE_THIN
#: The area a triangle of size h covers.
TRIANGLE = math.sqrt(3.0) / 4.0


def triangles(area: float, size: float) -> int:
    return round(area / (TRIANGLE * size * size))


def _write(path: Path, kind: str, a: float, b: float, t: float) -> Path:
    """A tube of radius ``a`` and length ``b`` with a wall ``t`` thick, or a plate ``a`` by ``b``
    and ``t`` thick, in mm, written with Gmsh's OpenCASCADE kernel (original geometry)."""
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        occ = gmsh.model.occ
        if kind == "tube":
            outer = occ.addCylinder(0, 0, 0, 0, 0, b, a)
            inner = occ.addCylinder(0, 0, 0, 0, 0, b, a - t)
            occ.cut([(3, outer)], [(3, inner)])
        else:
            occ.addBox(0, 0, 0, a, b, t)
        occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def tube(path: Path, radius: float, length: float, wall: float) -> Path:
    return _write(path, "tube", radius, length, wall)


def plate(path: Path, length: float, width: float, thickness: float) -> Path:
    return _write(path, "plate", length, width, thickness)


# ---- the counts (pure) --------------------------------------------------------------------------


def plate_faces(thickness_mm: float, size_mm: float) -> tuple[float, list[tuple[float, int]]]:
    """A plate 100 x 60 mm ``thickness_mm`` thick, its two faces meshed at ``size_mm`` and its
    rim with a triangle to each size along it, both sides."""
    h = size_mm * MM
    face = 100 * 60 * MM**2
    rim = 2 * (100 + 60) * thickness_mm * MM**2
    edge = 2 * round(2 * (100 + 60) / size_mm)
    faces = [(face, triangles(face, h)), (face, triangles(face, h)), (rim, edge)]
    return 100 * 60 * thickness_mm * MM**3, faces


def test_a_wall_thinner_than_its_triangles_is_counted_by_its_triangles() -> None:
    # The fewest elements to a triangle measured was 1.401, on a sharp wedge (1.436 on the walls
    # of the families); a wall sized by proximity capture at its own thickness measured 0.96 to
    # 1.01 times its triangles' size.
    assert counting.ELEMENTS_PER_TRIANGLE_THIN == 1.35
    assert counting.THINNER_THAN == 1.5
    volume, faces = plate_faces(0.1, 0.18)
    ratio = counting.thinness(volume, faces)
    assert ratio is not None and 0.5 < ratio < 0.6
    every = sum(t for _, t in faces)
    assert counting.thin_count(volume, faces) == int(PER * every)
    # At its own thickness, as proximity capture sizes it: still a wall.
    volume, faces = plate_faces(0.3, 0.3)
    assert counting.thin_count(volume, faces) == int(PER * sum(t for _, t in faces))
    # Twice as thick as its triangles: its count rests on its volume.
    volume, faces = plate_faces(0.6, 0.3)
    ratio = counting.thinness(volume, faces)
    assert ratio is not None and ratio > counting.THINNER_THAN
    assert counting.thin_count(volume, faces) == 0
    # Nothing to count from.
    assert counting.thinness(volume, []) is None and counting.thin_count(volume, []) == 0
    assert counting.thin_count(0.0, faces) == 0


def test_the_triangles_of_faces_sized_by_proximity_capture_are_foretold() -> None:
    h = 0.5 * MM
    area = 100 * MM * 50 * MM
    each = int(counting.TRIANGLES_PER_SIZE_SQUARED * area / h**2)
    assert abs(each - triangles(area, h)) <= 1
    # Face 2 bounds two bodies and counts for both; face 3 has no area; face 4 no body meshed by
    # Gmsh (a swept one).
    counts = counting.foretold(
        {1: h, 2: h, 3: h, 4: h},
        {1: area, 2: area, 3: 0.0, 4: area},
        {1: [7], 2: [7, 8], 3: [7], 4: []},
    )
    assert counts == {7: 2 * each, 8: each}


def test_a_thin_wall_s_count_is_kept_beside_the_engine_s(monkeypatch: pytest.MonkeyPatch) -> None:
    volume, faces = plate_faces(0.1, 0.18)
    every = sum(t for _, t in faces)
    facts = {1: (volume, faces), 2: (100 * 60 * 20 * MM**3, faces)}
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {v: facts[v] for v in volumes})
    monkeypatch.setattr(counting, "SUGGESTING", [False])
    monkeypatch.setattr(counting, "THIN", {})
    logged: list[str] = []
    wrapped = counting.counted(
        lambda *a: {1: every, 2: 500},
        lambda instances: [1, 2],
        lambda volume_map: {},
        logged.append,
        integral=lambda volumes, kernel: None,
    )
    # The engine's own check gets its own counts.
    assert wrapped() == {1: every, 2: 500}
    assert counting.THIN == {1: int(PER * every)}
    assert logged[1] == (
        "ClearFEA's count of the walls thinner than their triangles: largest "
        f"{int(PER * every):,} (body 1; the engine's {every:,})"
    )
    # While the engine tries the sizes that would fit, a thin wall is counted by its triangles.
    monkeypatch.setattr(counting, "SUGGESTING", [True])
    assert wrapped() == {1: int(PER * every), 2: 500}


class Over(Exception):
    def __init__(self, message: str, rows: list[dict[str, Any]]) -> None:
        super().__init__(message)
        self.rows = rows


def test_a_wall_whose_triangles_put_it_over_its_limit_is_refused_before_its_volume_mesh(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The engine counts body 1 at 859,332, its triangles, under its limit of 1,000,000; counted
    at 1.35 elements to a triangle it is over it, with no margin: the count is under the fewest
    measured, not the most. The rows are the engine's own, marked, so that M20.25's retries
    follow."""
    monkeypatch.setattr(counting, "OURS", {1: 360_324, 2: 100})
    monkeypatch.setattr(counting, "CUBES", {1: 80_000.0, 2: 20.0})
    monkeypatch.setattr(counting, "VOLUMES", {1: [1], 2: [2]})
    monkeypatch.setattr(counting, "THIN", {1: 1_160_098})

    def engine(cap_tets: int, order: int, element_type: str = "tetrahedral") -> dict[int, int]:
        return {1: 859_332, 2: 50}

    def rows(over: dict[int, int], named: dict[str, Any]) -> list[dict[str, Any]]:
        return [{"body": b, "elements": n, "cap": named["cap_tets"]} for b, n in over.items()]

    def checked(cap: int, element_type: str = "tetrahedral") -> dict[int, int]:
        check = counting.whole_model(
            engine, 2_000_000, Over, rows, str, lambda v, w: None, lambda v: 1.0
        )
        return check(cap, 2, element_type)

    with pytest.raises(Over) as over:
        checked(1_000_000)
    assert over.value.rows == [
        {
            "body": 1,
            "elements": 1_160_098,
            "cap": 1_000_000,
            counting.CLEARFEA_COUNT: True,
            counting.THIN_WALL: True,
        }
    ]
    # Under its limit by that count: meshed, and held to its limit on its real count.
    assert checked(1_300_000) == {1: 859_332, 2: 50}
    # A job of hexahedra is held to the engine's count alone.
    assert checked(1_000_000, "hexahedral") == {1: 859_332, 2: 50}
    # Bodies that each fit add up by it past 1.5 times the whole mesh's limit.
    monkeypatch.setattr(counting, "THIN", {1: 900_000, 2: 900_000})
    many = counting.whole_model(
        lambda cap_tets: {1: 600_000, 2: 600_000}, 1_000_000, Over, rows, str
    )
    with pytest.raises(Over) as whole:
        many(1_000_000)
    assert whole.value.rows[0][counting.WHOLE_MODEL] is True
    assert whole.value.rows[0]["bodies"] == [[1, 900_000], [2, 900_000]]


def settings(capture: bool = True, element_type: str = "tetrahedral") -> Any:
    return SimpleNamespace(
        global_settings=SimpleNamespace(
            capture_proximity=capture,
            element_type=element_type,
            proximity_cells_across=1,
            element_order=2,
        )
    )


def test_a_body_whose_faces_would_get_far_more_triangles_than_its_limit_is_refused_first() -> None:
    """Two faces of 100 mm squared sized at 0.1 mm by proximity capture: 23,094 triangles each,
    46,188 on body 7. With the per-body limit at 30,000 that is past 1.25 times it: refused before
    the surface mesh is made, with the engine's rows marked, after the engine's fields."""
    built: list[Any] = []

    def build(
        settings: Any,
        hmax: float,
        hmin: float,
        face_tags: set[int],
        edge_tags: set[int],
        vol_tags: set[int],
        vertex_tags: set[int],
        log: Any = print,
        volume_map: dict[int, list[int]] | None = None,
        proximity: list[tuple[int, int, float]] | None = None,
        floor: float | None = None,
        hmin_free: float | None = None,
        own_bodies_only: bool = False,
    ) -> list[str]:
        built.append(proximity)
        return ["noted"]

    asked: list[tuple[Any, ...]] = []

    def sizes_of(*args: Any) -> dict[int, tuple[float, float, bool]]:
        asked.append(args)
        return {1: (0.1, 0.05, True), 2: (0.1, 0.05, True)}

    def faces_of(faces: list[int]) -> tuple[dict[int, float], dict[int, list[int]]]:
        return {1: 100.0, 2: 100.0}, {1: [7], 2: [7]}

    def rows(over: dict[int, int], hmax: float, hmin: float, order: int) -> list[dict[str, Any]]:
        return [{"body": b, "elements": n, "hmin": hmin, "order": order} for b, n in over.items()]

    logged: list[str] = []

    def wrapped(cap: int) -> Any:
        return counting.before_surface(
            build,
            sizes_of,
            faces_of,
            cap,
            Over,
            rows,
            lambda r: f"over {r[0]['elements']:,}",
            logged.append,
        )

    pairs = [(1, 2, 0.05)]
    args = (settings(), 1.0, 0.2, {1, 2, 3}, set(), {7}, set())
    with pytest.raises(Over) as over:
        wrapped(30_000)(*args, proximity=pairs, floor=0.2, hmin_free=0.01)
    assert over.value.rows == [
        {
            "body": 7,
            "elements": 46_188,
            "hmin": 0.1,
            "order": 2,
            counting.CLEARFEA_COUNT: True,
            counting.BEFORE_SURFACE: True,
        }
    ]
    assert str(over.value) == "over 46,188" and built == [pairs]
    assert asked == [(pairs, {1, 2, 3}, 1.0, 0.2, 1, 0.2, 0.01)]
    assert logged == [
        "ClearFEA's count before the surface mesh, of the triangles proximity capture's sizes "
        "give the faces: largest 46,188 (body 7)"
    ]
    # Over its limit but not by the margin: the surface mesh is made and counted as before.
    assert wrapped(40_000)(*args, proximity=pairs) == ["noted"]
    # No narrow gap, proximity capture off, hexahedra, or bodies replaced by inflation layers:
    # nothing is foretold.
    asked.clear()
    assert wrapped(30_000)(*args, proximity=[]) == ["noted"]
    assert wrapped(30_000)(settings(capture=False), *args[1:], proximity=pairs) == ["noted"]
    assert wrapped(30_000)(settings(element_type="hexahedral"), *args[1:], proximity=pairs) == [
        "noted"
    ]
    assert wrapped(30_000)(*args, proximity=pairs, volume_map={7: [9, 10]}) == ["noted"]
    assert asked == []


def test_a_curved_face_of_a_thin_wall_is_sized_so_that_its_chords_stay_inside_the_wall() -> None:
    """A chord h long on a face of curvature k sinks h^2 k / 8 below it: at the size given it
    sinks under half the wall."""
    assert mesh_engine.WALL_CHORD == 1.5
    gap, bend = 0.0316 * MM, 1 / (50 * MM)
    size = mesh_engine.wall_size(gap, bend)
    assert size is not None and size == pytest.approx(2.37 * MM, rel=1e-3)
    assert size**2 * bend / 8 < gap / 2
    # The global size of the 100 mm tube, 5.37 mm, sinks through it.
    assert (5.367 * MM) ** 2 * bend / 8 > gap
    assert mesh_engine.wall_size(gap, 0.0) is None and mesh_engine.wall_size(0.0, bend) is None


# ---- the mesh job's next try and its words (pure) -----------------------------------------------


@pytest.fixture(scope="module")
def thin_tube(tmp_path_factory: pytest.TempPathFactory) -> Topology:
    root = tmp_path_factory.mktemp("tube")
    importing.import_geometry(tube(root / "tube.step", 10, 20, 0.005), root / "import", None)
    return Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def faces_of(reference: Topology) -> tuple[int, int, int]:
    """The tube's outer and inner faces (curved, each side of the wall) and one of its ends."""
    curved = sorted(
        (f for f in reference.faces if f.type != "plane"), key=lambda f: -(f.radius or 0.0)
    )
    end = next(f.tag for f in reference.faces if f.type == "plane")
    return curved[0].tag, curved[1].tag, end


def crossed(tmp_path: Path, pairs: list[dict[str, Any]], rows: list[dict[str, Any]]) -> None:
    (tmp_path / mesh_engine.PROXIMITY).write_text(json.dumps(pairs))
    (tmp_path / mesh_engine.CROSSINGS).write_text(json.dumps(rows))


def test_the_job_meshes_a_thin_curved_wall_again_when_its_two_sides_crossed(
    thin_tube: Topology, tmp_path: Path
) -> None:
    outer, inner, end = faces_of(thin_tube)
    failed = child.Outcome(returncode=1, error={"error": "Volume meshing failed: PLC Error"})
    left = [{"faces": [outer, inner], "gap": 0.005 * MM, "kept": False}]
    crossed(tmp_path, left, [{"faces": [inner, outer], "pairs": 50}])
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({"unit": "mm"}))
    wall = [{"faces": sorted([outer, inner]), "gap": 0.005 * MM}]
    assert meshing.thin_walls_crossed(failed, tmp_path, thin_tube) == wall
    # Once: a wall the job already sized is not sized again.
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({"thinWalls": wall}))
    assert meshing.thin_walls_crossed(failed, tmp_path, thin_tube) == []
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({}))
    # A gap proximity capture kept is sized already; two flat faces have no chords to sink; a
    # body over the limit or a mesh that succeeded is not this.
    kept = [{**left[0], "kept": True}]
    crossed(tmp_path, kept, [{"faces": [inner, outer], "pairs": 50}])
    assert meshing.thin_walls_crossed(failed, tmp_path, thin_tube) == []
    flat = [{"faces": [end, end + 100], "gap": 0.005 * MM, "kept": False}]
    crossed(tmp_path, flat, [{"faces": [end, end + 100], "pairs": 3}])
    assert meshing.thin_walls_crossed(failed, tmp_path, thin_tube) == []
    crossed(tmp_path, left, [{"faces": [inner, outer], "pairs": 50}])
    over = child.Outcome(returncode=2, error={"error": "over", "part_cap": [{"body": 1}]})
    assert meshing.thin_walls_crossed(over, tmp_path, thin_tube) == []
    done = child.Outcome(returncode=0, result={"elements": 1})
    assert meshing.thin_walls_crossed(done, tmp_path, thin_tube) == []


def test_the_refusal_names_the_wall_whose_two_sides_crossed(
    thin_tube: Topology, tmp_path: Path
) -> None:
    outer, inner, _ = faces_of(thin_tube)
    a, b = sorted([outer, inner])
    left = [{"faces": [outer, inner], "gap": 0.005 * MM, "kept": False}]
    crossed(tmp_path, left, [{"faces": [inner, outer], "pairs": 50}])
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({"unit": "mm"}))
    failed = child.Outcome(returncode=1, error={"error": "Volume meshing failed: PLC Error"})
    failure = meshing._engine_failure(failed, thin_tube, "fineness 5", tmp_path)
    assert (failure.category, failure.cause) == ("user_fault", "mesher_failed")
    assert str(failure) == (
        "The part could not be meshed with a mesh size of fineness 5: the surface meshes of "
        f"faces {a} and {b}, the two sides of a wall only 0.005 mm thick, cross each other. "
        "Elements larger than the wall is thick cut across it where it curves. Thicken the wall "
        "in your CAD system, or set a smaller local size on those two faces."
    )
    # Sized already and still crossing: said so.
    sized = [{"faces": [a, b], "gap": 0.005 * MM, "sizes": {str(a): 0.42 * MM, str(b): 0.4 * MM}}]
    (tmp_path / mesh_engine.THIN_WALLS).write_text(json.dumps(sized))
    assert ", even with those faces meshed at 0.4 mm. Elements" in str(
        meshing._engine_failure(failed, thin_tube, "fineness 5", tmp_path)
    )
    # Faces that crossed but are no wall proximity capture left out: the words of before.
    crossed(tmp_path, [], [{"faces": [inner, outer], "pairs": 50}])
    assert meshing.crossed_wall(tmp_path, thin_tube) is None
    assert meshing.crossed_wall(None, thin_tube) is None


def test_a_refusal_over_the_limit_names_the_wall_the_job_sized(thin_tube: Topology) -> None:
    outer, inner, _ = faces_of(thin_tube)
    a, b = sorted([outer, inner])
    body = thin_tube.bodies[0].tag
    sized = [{"faces": [a, b], "gap": 0.005 * MM, "sizes": {str(a): 0.42 * MM}}]
    assert meshing.wall_words(sized, thin_tube, body, "mm") == (
        f"Faces {a} and {b} are the two sides of a curved wall only 0.005 mm thick, and the mesh "
        "job meshed them at 0.42 mm so that their elements stay inside it. Thicken the wall in "
        "your CAD system, or, if the analysis does not need it, suppress the body or remove the "
        "wall."
    )
    assert meshing.wall_words(sized, thin_tube, body + 1, "mm") is None
    assert meshing.wall_words([], thin_tube, body, "mm") is None
    assert meshing.wall_words(sized, thin_tube, None, "mm") is None


def test_the_words_of_a_thin_wall_refused_by_its_triangles(thin_tube: Topology) -> None:
    estimated = "Body 1 (volume 1) estimated at 1,160,098 tetrahedra ..."
    row = {"body": 1, "elements": 1_160_098, "cap": 1_000_000, counting.CLEARFEA_COUNT: True}
    thin = meshing.too_large_words([{**row, counting.THIN_WALL: True}], estimated, thin_tube, "f5")
    assert "would get about 1,200,000 elements, 1.2 times the 1,000,000" in thin
    assert "(counted from its surface mesh, before its volume mesh was made)" in thin
    assert (
        " It is a wall thinner than its elements: they join the triangles of its two sides, with "
        "no node inside it, so its count follows the triangles of its faces, not its volume. To "
        "mesh it: thicken the wall in your CAD system; make the mesh coarser"
    ) in thin
    before = meshing.too_large_words(
        [{**row, counting.BEFORE_SURFACE: True}], estimated, thin_tube, "f5"
    )
    assert "(counted from the sizes its faces get, before any mesh was made)" in before
    assert "thicken the wall" not in before


def test_the_mesh_says_when_a_thin_wall_s_faces_were_sized(thin_tube: Topology) -> None:
    outer, inner, _ = faces_of(thin_tube)
    a, b = sorted([outer, inner])
    body = thin_tube.bodies[0].tag
    ours = {"unit": "mm", "proximityFloor": 0.0537 * MM, "narrowGapsLeftOut": [body]}
    pairs = [{"faces": [a, b], "gap": 0.005 * MM, "kept": False}]
    walls = [{"faces": [a, b], "gap": 0.005 * MM, "sizes": {str(b): 0.43 * MM, str(a): 0.42 * MM}}]
    text = meshing.proximity_records(ours, pairs, thin_tube, walls)[body]["text"]
    assert text.endswith(
        f"elements. The faces {a} and {b} of its curved wall 0.005 mm thick were meshed at "
        "0.42 mm so that their elements stay inside the wall."
    )
    assert meshing.proximity_records(ours, pairs, thin_tube)[body]["text"].endswith(
        "would have passed the limit of 1,000,000 elements."
    )


# ---- through the engine ------------------------------------------------------------------------


def mesh(step: Path, out: Path, sink: list[dict[str, Any]]) -> Any:
    importing.import_geometry(step, out / "import", None)
    topology = Topology.model_validate_json((out / "import" / "topology.json").read_bytes())
    return meshing.mesh_preparation(
        step,
        topology,
        out / "mesh",
        scaling=topology.scaling,
        size=None,
        unit="mm",
        order=2,
        sizing=Sizing(),
        on_event=sink.append,
    )


def logged(sink: list[dict[str, Any]]) -> list[str]:
    return [str(e.get("text")) for e in sink if e.get("event") == "log"]


def test_a_thin_tube_is_refused_before_its_surface_mesh_and_meshed_with_its_wall_sized(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A tube 20 mm across and 20 mm long with a 0.005 mm wall. Proximity capture would size both
    of its faces at the minimum size, 0.0537 mm: about two million triangles, past 1.25 times the
    per-body limit, here 100,000, so it is refused before its surface mesh is made, and meshed
    again without its narrow gap (M20.25). At the global size, 1.07 mm, its chords sink 0.014 mm,
    through the wall, and the volume mesher finds its two sides crossing: meshed again with them
    at about 0.42 mm, it meshes with about 50,000 elements, its volume as the geometry's."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 100_000)
    sink: list[dict[str, Any]] = []
    out = mesh(tube(tmp_path / "tube.step", 10, 20, 0.005), tmp_path, sink)
    lines = logged(sink)
    first = next(line for line in lines if "count before the surface mesh" in line)
    foretold = int(first.split("largest ")[1].split(" ")[0].replace(",", ""))
    assert foretold > counting.BEFORE_SURFACE_MARGIN * 100_000
    # Refused before any surface mesh was made.
    again = lines.index(next(line for line in lines if "meshing again without those gaps" in line))
    assert not any("Meshing 2D" in line for line in lines[:again])
    assert any("crossed each other in the volume mesh" in line for line in lines)
    assert out.result.elements is not None and 30_000 < out.result.elements < 100_000
    body = out.result.quality.bodies[0]
    assert body.volume_error is not None and abs(body.volume_error) < 1e-4
    assert body.proximity is not None and body.proximity.code == "narrow_gaps_left_out"
    assert "of its curved wall 0.005 mm thick were meshed at" in body.proximity.text


def test_a_thin_plate_counted_over_its_limit_by_its_triangles_is_meshed_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A plate 10 by 6 mm and 0.1 mm thick: proximity capture sizes its faces at its thickness,
    and it meshes with 45,657 elements from 29,348 triangles. With the per-body limit at 35,000
    the engine counts it under it, by its triangles; ClearFEA counts it at 1.35 to a triangle,
    over it, and refuses it before its volume mesh: meshed again with proximity capture off."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 35_000)
    sink: list[dict[str, Any]] = []
    out = mesh(plate(tmp_path / "plate.step", 10, 6, 0.1), tmp_path, sink)
    lines = logged(sink)
    thin = next(line for line in lines if "walls thinner than their triangles" in line)
    assert int(thin.split("largest ")[1].split(" ")[0].replace(",", "")) > 35_000
    engine = next(line for line in lines if "largest estimate" in line)
    assert int(engine.split("largest estimate ")[1].split(" ")[0].replace(",", "")) < 35_000
    again = lines.index(next(line for line in lines if "with proximity capture off" in line))
    assert not any("Meshing 3D" in line for line in lines[:again])
    assert out.result.elements is not None and out.result.elements < 35_000
    body = out.result.quality.bodies[0]
    assert body.proximity is not None and body.proximity.code == "proximity_off"


def test_a_thin_plate_that_cannot_fit_is_refused_as_a_wall(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The same plate with the per-body limit at 2,800: with proximity capture off its 2,444
    triangles are still counted at about 3,300 elements, and nothing more can be left out."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 2_800)
    sink: list[dict[str, Any]] = []
    with pytest.raises(MeshFailure) as refused:
        mesh(plate(tmp_path / "plate.step", 10, 6, 0.1), tmp_path, sink)
    assert (refused.value.category, refused.value.cause) == ("user_fault", "mesh_too_large")
    words = str(refused.value)
    assert "That is with proximity capture already off on it." in words
    assert "It is a wall thinner than its elements" in words
    assert "thicken the wall in your CAD system" in words
