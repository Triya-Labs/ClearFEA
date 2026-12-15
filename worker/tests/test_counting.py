# SPDX-License-Identifier: AGPL-3.0-or-later
"""A model too large to mesh refused before its volume mesh is made (M20.40, ADR-270).

The engine counts each body from its surface mesh before the volume mesh, and refuses one over its
per-body limit; its count is the smaller of two formulas, so on real parts with many small
features it was far below the real count and the refusal came only once the volume mesh was made,
minutes later. ClearFEA counts each body again from the same surface mesh (`counting.at_least`),
held below every real count measured, and the engine's check sees the larger of the two
(`counting.counted`); the bodies' counts added up are held to the limit of a whole mesh there too
(`counting.whole_model`). The refusal says how many elements, how far over which limit, where
the count was made, what makes it and what to simplify (`meshing.too_large_words`). The count
is used only where it was measured to stay under the real count (`counting.applies`): not with a
local size, which brought one body's real count under it (the second reading's cube).
"""

import json
import math
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.meshing.mesher import LocalSize, MeshFailure
from clearfea_worker.prep import child, counting, importing, mesh_engine, meshing
from clearfea_worker.prep.sizing import Sizing, global_sizes, legacy
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import block_with_hole, drilled_block, two_blocks

MM = 1e-3
#: The area a triangle of size h covers.
TRIANGLE = math.sqrt(3.0) / 4.0


def triangles(area: float, size: float) -> int:
    return round(area / (TRIANGLE * size * size))


# ---- the count (pure) ---------------------------------------------------------------------------


def test_the_mean_size_of_one_face_is_the_size_of_its_triangles() -> None:
    size = counting.mean_size([(1.0, triangles(1.0, 0.01))])
    assert size == pytest.approx(0.01, rel=1e-3)


def test_a_small_face_of_fine_triangles_counts_by_its_area() -> None:
    # A face of 1 m2 at 10 mm and a fillet of 2 cm2 at 0.1 mm: the fillet has more triangles than
    # the face, yet the body's mean size stays near the face's.
    faces = [(1.0, triangles(1.0, 0.01)), (2e-4, triangles(2e-4, 1e-4))]
    assert faces[1][1] > faces[0][1]
    size = counting.mean_size(faces)
    assert size is not None and 0.0098 < size < 0.01


def test_no_size_and_no_count_without_a_meshed_face() -> None:
    assert counting.mean_size([]) is None
    assert counting.mean_size([(1.0, 0), (0.0, 12)]) is None
    assert counting.at_least(1.0, []) == 0
    assert counting.at_least(0.0, [(1.0, 100)]) == 0


def test_the_count_is_the_volume_over_the_mean_size_cubed_times_the_constant() -> None:
    faces = [(0.06, triangles(0.06, 0.01))]  # a 100 mm cube's surface at 10 mm
    size = counting.mean_size(faces)
    assert size is not None
    expected = counting.ELEMENTS_PER_MEAN_SIZE_CUBED * 1e-3 / size**3
    assert counting.at_least(1e-3, faces) == int(expected)
    assert 3_000 < counting.at_least(1e-3, faces) < 4_000


# ---- in the engine's check (with the engine's functions stood in) ------------------------------


def test_each_body_gets_the_larger_of_the_two_counts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    facts = {1: (1.0, [(1.0, 100)]), 2: (1.0, [(1.0, 100)]), 3: (1.0, [(1.0, 100)])}
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {v: facts[v] for v in volumes})
    monkeypatch.setattr(counting, "at_least", lambda volume, faces: 500)
    calls: list[tuple[Any, ...]] = []

    def engine(*args: Any) -> dict[int, int]:
        calls.append(args)
        return {1: 900, 2: 100}  # volume 3 is a part of body 2 (its own inflation layer, say)

    logged: list[str] = []
    wrapped = counting.counted(
        engine, lambda instances: [1, 2, 3], lambda volume_map: {3: 2}, logged.append
    )
    assert wrapped(None, 0.01, 1.5, None, None) == {1: 900, 2: 1000}
    assert calls == [(None, 0.01, 1.5, None, None)]
    # ClearFEA's own counts are kept for the whole model and the refusal's rows.
    assert counting.OURS == {1: 500, 2: 1000}
    assert logged == [
        "ClearFEA's count from the surface mesh: largest 1,000 (body 2; the engine's 100)"
    ]
    # Only the volumes asked about are counted (the engine's fail-fast pre-check of an assembly).
    assert counting.counted(lambda *a: {1: 900}, lambda i: [1, 2, 3], lambda m: {})(only=[1]) == {
        1: 900
    }


def test_a_volume_the_kernel_cannot_size_keeps_the_engine_s_count(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {})
    wrapped = counting.counted(lambda *a: {1: 700}, lambda i: [1], lambda m: {})
    assert wrapped() == {1: 700}


def test_without_sizes_carried_in_from_the_faces_the_engine_s_count_is_left_as_it_is(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The engine turns "Extend sizes from boundary" off only to try what would fit: the inside is
    then at the global size, which ClearFEA's rule does not count (second reading, M4)."""
    monkeypatch.setattr(counting, "surface_facts", lambda volumes: {1: (1.0, [(1.0, 100)])})
    monkeypatch.setattr(counting, "at_least", lambda volume, faces: 5_000)
    off = counting.counted(lambda *a: {1: 700}, lambda i: [1], lambda m: {}, extended=lambda: False)
    assert off() == {1: 700}
    on = counting.counted(lambda *a: {1: 700}, lambda i: [1], lambda m: {}, extended=lambda: True)
    assert on() == {1: 5_000}


def test_the_count_is_used_only_where_it_was_measured_to_hold() -> None:
    """ADR-270: the sizing set at a growth of at most the Mechanical preset's, the Delaunay mesher,
    and no local size of any kind."""
    diagonal = 0.17
    assert counting.applies(global_sizes(Sizing(), None, 2, diagonal), False)
    assert counting.applies(global_sizes(Sizing(preset="nonlinear"), None, 2, diagonal), False)
    assert not counting.applies(global_sizes(Sizing(), None, 2, diagonal), True)
    assert not counting.applies(legacy(0.01), False)
    steep = global_sizes(Sizing(preset="custom", growth=1.8), None, 2, diagonal)
    assert steep.growth == 1.8 and not counting.applies(steep, False)
    hxt = global_sizes(Sizing(algorithm="hxt"), None, 2, diagonal)
    assert hxt.algorithm == "hxt" and not counting.applies(hxt, False)


class Over(Exception):
    def __init__(self, message: str, rows: list[dict[str, Any]]) -> None:
        super().__init__(message)
        self.rows = rows


def test_bodies_that_each_fit_but_add_up_past_the_whole_mesh_s_limit_are_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # ClearFEA's own counts are added up, not the engine's larger ones (second reading, R2).
    monkeypatch.setattr(counting, "OURS", {1: 600, 2: 900, 3: 100})
    checked = counting.whole_model(lambda *a, **k: {1: 700, 2: 900, 3: 100}, 1_500, Over)
    with pytest.raises(Over) as over:
        checked(1, 2, only=None)
    assert over.value.rows == [
        {
            "body": 0,
            counting.WHOLE_MODEL: True,
            "elements": 1_600,
            "cap": 1_500,
            "bodies": [[2, 900], [1, 600], [3, 100]],
        }
    ]
    assert "at least 1,600 elements, more than the 1,500 of a whole mesh" in str(over.value)
    fits = counting.whole_model(lambda *a, **k: {1: 600, 2: 900}, 1_500, Over)
    assert fits() == {1: 600, 2: 900}
    # The engine's counts add up past the limit, ClearFEA's do not: the model goes on.
    monkeypatch.setattr(counting, "OURS", {1: 500, 2: 900})
    engine = counting.whole_model(lambda *a, **k: {1: 700, 2: 900}, 1_500, Over)
    assert engine() == {1: 700, 2: 900}


def test_a_body_over_its_own_limit_is_refused_by_the_engine_s_check_first() -> None:
    def engine_check(*args: Any, **kwargs: Any) -> dict[int, int]:
        raise Over("body 1 over", [{"body": 1, "elements": 2_000}])

    counting.OURS.clear()
    counting.OURS.update({1: 1_800})
    with pytest.raises(Over) as over:
        counting.whole_model(engine_check, 1_500, Over)()
    # The row carries ClearFEA's count, so that the words can say "or more" only where it was used.
    assert over.value.rows == [{"body": 1, "elements": 2_000, "ours": 1_800}]


def test_the_sizes_that_would_fit_are_not_tried_where_the_job_meshes_the_body_again() -> None:
    tried: list[Any] = []

    def verify(err: Exception, *args: Any) -> Exception:
        tried.append(args)
        return Over("with the sizes that fit", getattr(err, "rows", []))

    logged: list[str] = []
    refused = Over("over", [{"body": 1, "elements": 2_000}])
    again = counting.unless_meshed_again(verify, lambda rows: rows[0]["body"] == 1, logged.append)
    assert again(refused, 7, 2) is refused
    assert not tried and logged == [
        "The mesh job meshes this body again: the sizes that would fit are not tried"
    ]
    last = Over("over", [{"body": 2, "elements": 2_000}])
    assert str(again(last, 7, 2)) == "with the sizes that fit"
    assert tried == [(7, 2)]
    # No one body's sizes would make the whole model fit: nothing is tried.
    whole = Over("over", [{"body": 0, counting.WHOLE_MODEL: True, "elements": 3_000}])
    assert again(whole, 7, 2) is whole and tried == [(7, 2)]


# ---- the refusal's words (pure) -----------------------------------------------------------------


@pytest.fixture(scope="module")
def block(tmp_path_factory: pytest.TempPathFactory) -> Topology:
    root = tmp_path_factory.mktemp("block")
    importing.import_geometry(block_with_hole(root / "block.step"), root / "import", None)
    return Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


@pytest.fixture(scope="module")
def pair(tmp_path_factory: pytest.TempPathFactory) -> Topology:
    root = tmp_path_factory.mktemp("pair")
    importing.import_geometry(two_blocks(root / "pair.step"), root / "import", None)
    return Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


ESTIMATED = "Body 'Block' (volume 1) estimated at 1,512,000 tetrahedra ..."
MESHED = "Body 'Block' (volume 1) meshed with 1,686,083 tetrahedra ..."
SIZE = "fineness 5 (a largest element of 28.99 mm)"


def row(**extra: Any) -> dict[str, Any]:
    return {
        "body": 1,
        "name": "body 1",
        "elements": 1_512_345,
        "cap": 1_000_000,
        "ours": 1_512_345,
        **extra,
    }


def test_a_count_before_the_volume_mesh_is_given_as_about_with_how_far_over(
    block: Topology,
) -> None:
    words = meshing.too_large_words([row()], ESTIMATED, block, SIZE)
    assert words.startswith(
        f"With a mesh size of {SIZE}, Body 1 would get about 1,500,000 elements or more, 1.5 "
        "times the 1,000,000 ClearFEA meshes in one body (counted from its surface mesh, before "
        "its volume mesh was made)."
    )
    assert (
        "a lower fineness, or a larger Global size under Advanced, in the mesh's Settings" in words
    )
    assert "remove the small features the analysis does not need" in words
    # Nothing says what makes the count: the coarser mesh comes first.
    assert "To mesh it: make the mesh coarser" in words
    # A half model is right only with its cut face held, and only under symmetric loads.
    assert (
        "where the part and its loads are symmetric, cut it on its plane of symmetry (Split by "
        "plane), suppress one half and hold the cut face with a Frictionless support." in words
    )
    # One body: nothing to suppress.
    assert "Suppress body" not in words
    assert "local sizes" not in words


def test_or_more_only_where_the_count_is_clearfea_s(block: Topology) -> None:
    """ClearFEA's count is under the real count where it is used; the engine's can be above it, so
    a refusal by the engine's larger count says "about" alone (second reading, M3)."""
    engine = meshing.too_large_words([row(ours=900_000)], ESTIMATED, block, SIZE)
    assert "would get about 1,500,000 elements, 1.5 times" in engine
    unknown = meshing.too_large_words([row(ours=None)], ESTIMATED, block, SIZE)
    assert "would get about 1,500,000 elements, 1.5 times" in unknown


def test_local_sizes_are_named_first_where_the_mesh_has_any(block: Topology) -> None:
    """A local size grades fine elements into a body; it is the cause a user set, so it is named
    first (second reading, R4)."""
    spread = row(extend_off=True, extend_off_elements=110_835)
    words = meshing.too_large_words([spread], ESTIMATED, block, SIZE, local_sizes=True)
    assert "Its local sizes or its smallest faces and edges set small element sizes" in words
    assert "To mesh it: make the local sizes that reach it larger, or remove them; remove" in words


def test_a_count_on_the_volume_mesh_is_given_exactly(block: Topology) -> None:
    words = meshing.too_large_words([row(elements=1_686_083)], MESHED, block, SIZE)
    assert "would get 1,686,083 elements, 1.7 times the 1,000,000" in words
    assert "(counted on its volume mesh)" in words


def test_just_over_the_limit_says_so(block: Topology) -> None:
    words = meshing.too_large_words([row(elements=1_020_000)], MESHED, block, SIZE)
    assert "1,020,000 elements, just over the 1,000,000 ClearFEA meshes in one body" in words


def test_the_words_say_when_small_features_make_the_count(block: Topology) -> None:
    spread = row(extend_off=True, extend_off_elements=110_835)
    words = meshing.too_large_words([spread], ESTIMATED, block, SIZE)
    assert "Its smallest faces and edges set small element sizes that spread" in words
    assert "without that spread it would get about 110,000" in words
    # The small features make the count: removing them comes first.
    assert "To mesh it: remove the small features the analysis does not need" in words
    assert "local sizes" not in words


def test_the_words_say_when_larger_elements_would_not_do(block: Topology) -> None:
    words = meshing.too_large_words([row(no_fit=True, factor=1.31)], ESTIMATED, block, SIZE)
    assert "Elements 1.3 times larger everywhere would not bring it under the limit" in words
    # A coarser mesh would not do: it is not offered.
    assert "make the mesh coarser" not in words
    assert "To mesh it: remove the small features the analysis does not need" in words
    fits = meshing.too_large_words([row(max_size=0.04, factor=1.24)], ESTIMATED, block, SIZE)
    assert "Elements about 1.2 times larger everywhere should bring it under the limit" in fits
    # The engine's sizes that "would fit" are not tried on a volume mesh: no promise then.
    after = meshing.too_large_words([row(max_size=0.04, factor=1.24)], MESHED, block, SIZE)
    assert "larger everywhere" not in after


def test_proximity_capture_s_words_stand_in_for_the_remedies(block: Topology) -> None:
    words = meshing.too_large_words([row()], ESTIMATED, block, SIZE, "Proximity capture is it.")
    assert words.endswith(
        "in one body (counted from its surface mesh, before its volume mesh "
        "was made). Proximity capture is it."
    )
    off = meshing.too_large_words([row()], ESTIMATED, block, SIZE, None, {1})
    assert "That is with proximity capture already off on it." in off


def test_an_assembly_s_words_name_suppress_body(pair: Topology) -> None:
    words = meshing.too_large_words([row()], ESTIMATED, pair, SIZE)
    assert "Bodies the analysis does not need can be left out with Suppress body." in words


def test_the_whole_model_s_words_name_the_largest_bodies(pair: Topology) -> None:
    whole = {
        "body": 0,
        counting.WHOLE_MODEL: True,
        "elements": 2_412_000,
        "cap": 2_000_000,
        "bodies": [[2, 1_400_000], [1, 1_012_000]],
    }
    words = meshing.too_large_words([whole], "The bodies' counts add up", pair, SIZE)
    names = {b.tag: b.name or f"Body {b.tag}" for b in pair.bodies}
    assert words.startswith(
        f"With a mesh size of {SIZE}, the 2 bodies of this model would get about 2,400,000 "
        "elements or more together, 1.2 times the 2,000,000 ClearFEA meshes in one model"
    )
    assert (
        f"The largest: {names[2]} (about 1,400,000 or more), {names[1]} (about 1,000,000 or more)."
        in words
    )
    assert "Suppress the bodies the analysis does not need (Suppress body)" in words


def test_the_engine_s_rows_become_the_job_s_refusal(block: Topology, tmp_path: Path) -> None:
    outcome = child.Outcome(
        returncode=2, error={"event": "error", "error": ESTIMATED, "part_cap": [row()]}
    )
    failure = meshing._engine_failure(outcome, block, SIZE, tmp_path)
    assert (failure.category, failure.cause) == ("user_fault", "mesh_too_large")
    assert "about 1,500,000 elements" in str(failure)


def test_the_job_meshes_again_where_a_body_over_the_limit_has_a_gap_proximity_sized(
    block: Topology, tmp_path: Path
) -> None:
    body = block.bodies[0].tag
    faces = sorted(f.tag for f in block.faces)
    refused = child.Outcome(returncode=2, error={"error": "over", "part_cap": [{"body": body}]})
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({"proximityFloor": 0.1 * MM}))
    pairs = [{"faces": [faces[0], faces[1]], "gap": 2.0 * MM, "kept": True}]
    (tmp_path / mesh_engine.PROXIMITY).write_text(json.dumps(pairs))
    assert meshing.meshes_again(refused, tmp_path, block)
    # Proximity already off on it, and nothing beside it: refused as it is.
    off = {"proximityFloor": 0.1 * MM, "proximityOff": [body]}
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps(off))
    assert not meshing.meshes_again(refused, tmp_path, block)
    # The whole model's row names no body.
    whole = child.Outcome(
        returncode=2, error={"error": "over", "part_cap": [{"body": 0, counting.WHOLE_MODEL: True}]}
    )
    (tmp_path / mesh_engine.MESH_INPUT).write_text(json.dumps({"proximityFloor": 0.1 * MM}))
    assert not meshing.meshes_again(whole, tmp_path, block)


def test_the_job_hands_its_child_the_whole_mesh_s_limit(tmp_path: Path) -> None:
    root = tmp_path
    step = block_with_hole(root / "block.step")
    importing.import_geometry(step, root / "import", None)
    topology = Topology.model_validate_json((root / "import" / "topology.json").read_bytes())
    job = root / "job"
    meshing.write_job(
        step,
        topology,
        job,
        job / "files",
        prepared=False,
        scaling=1.0,
        unit="mm",
        order=2,
        local=(),
        size=10 * MM,
    )
    ours = json.loads((job / mesh_engine.MESH_INPUT).read_text())
    assert ours["elementLimit"] == meshing.MAX_ELEMENTS == 2_000_000
    # A setup without the sizing set (Gmsh's growth of 1.8): ClearFEA's count is not used.
    assert ours["surfaceCount"] is False and ours["localSizes"] is False
    sized = dict(
        prepared=False,
        scaling=1.0,
        unit="mm",
        order=2,
        size=global_sizes(Sizing(), None, 2, topology.size),
    )
    meshing.write_job(step, topology, root / "sized", root / "s", local=(), **sized)
    ours = json.loads((root / "sized" / mesh_engine.MESH_INPUT).read_text())
    assert ours["surfaceCount"] is True and ours["localSizes"] is False
    face = LocalSize("faces", (1,), 2 * MM, "2 mm")
    meshing.write_job(step, topology, root / "local", root / "l", local=(face,), **sized)
    ours = json.loads((root / "local" / mesh_engine.MESH_INPUT).read_text())
    assert ours["surfaceCount"] is False and ours["localSizes"] is True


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


def volume_meshed(sink: list[dict[str, Any]]) -> bool:
    return any("Meshing 3D" in line for line in logged(sink))


def test_a_body_the_engine_undercounts_is_refused_before_its_volume_mesh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The drilled block meshes with about 310,000 elements at fineness 5; the engine counts about
    103,000 from its surface mesh and ClearFEA about 128,000. With the per-body limit set at
    110,000, between the two counts, the engine's own count passes it and the volume mesh used to
    be made before the refusal; ClearFEA's count refuses it from the surface mesh."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 110_000)
    sink: list[dict[str, Any]] = []
    with pytest.raises(MeshFailure) as refused:
        mesh(drilled_block(tmp_path / "drilled.step"), tmp_path, sink)
    assert (refused.value.category, refused.value.cause) == ("user_fault", "mesh_too_large")
    words = str(refused.value)
    assert "1.2 times the 110,000 ClearFEA meshes in one body" in words
    assert "(counted from its surface mesh, before its volume mesh was made)" in words
    assert not volume_meshed(sink)
    counts = [line for line in logged(sink) if line.startswith("ClearFEA's count")]
    assert counts and "the engine's 10" in counts[0]


def test_the_same_body_under_the_limit_meshes_as_before(tmp_path: Path) -> None:
    sink: list[dict[str, Any]] = []
    output = mesh(drilled_block(tmp_path / "drilled.step"), tmp_path, sink)
    assert 250_000 < output.result.elements < 400_000
    assert volume_meshed(sink)


def test_bodies_that_add_up_past_the_whole_mesh_s_limit_are_refused_before_the_volume_mesh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The two blocks mesh with about 10,000 elements, the base's about 6,000 and the lug's about
    3,500; each fits the per-body limit, and with the whole mesh's limit set at 5,000 their counts
    add up past it before either is meshed."""
    monkeypatch.setattr(meshing, "MAX_ELEMENTS", 5_000)
    sink: list[dict[str, Any]] = []
    with pytest.raises(MeshFailure) as refused:
        mesh(two_blocks(tmp_path / "pair.step"), tmp_path, sink)
    assert (refused.value.category, refused.value.cause) == ("user_fault", "mesh_too_large")
    words = str(refused.value)
    assert "the 2 bodies of this model would get about" in words
    assert "the 5,000 ClearFEA meshes in one model" in words
    assert not volume_meshed(sink)
    # One refusal of the whole model: no body is meshed again without its gaps.
    assert not any("meshing again" in line for line in logged(sink))


def cube(path: Path) -> Path:
    import gmsh

    gmsh.initialize(readConfigFiles=False, interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.option.setString("Geometry.OCCTargetUnit", "MM")
        gmsh.model.add(path.stem)
        gmsh.model.occ.addBox(0, 0, 0, 100, 100, 100)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    finally:
        gmsh.finalize()
    return path


def test_a_body_with_a_local_size_that_fits_is_meshed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The second reading's cube: 100 mm at fineness 5 with a soft size of 2 mm on two opposite
    faces meshes with about 182,000 elements, while ClearFEA's rule counts it at about 188,000
    (the fine faces grade elements into it, and its real count is 3.39 times its volume over its
    mean size cubed). With the per-body limit at 185,000, between the two, the mesh fits; with a
    local size the rule is not used, so it is made."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 185_000)
    step = cube(tmp_path / "cube.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    sink: list[dict[str, Any]] = []
    out = meshing.mesh_preparation(
        step,
        topology,
        tmp_path / "mesh",
        scaling=topology.scaling,
        size=None,
        unit="mm",
        order=2,
        sizing=Sizing(),
        local=(LocalSize("faces", (1, 2), 2 * MM, "2 mm"),),
        on_event=sink.append,
    )
    assert out.result.elements is not None and out.result.elements <= 185_000
    assert not any(line.startswith("ClearFEA's count") for line in logged(sink))
