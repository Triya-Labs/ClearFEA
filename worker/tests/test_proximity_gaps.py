# SPDX-License-Identifier: AGPL-3.0-or-later
"""Proximity capture and gaps narrower than the minimum size (M20.25, ADR-248).

The engine sizes the whole of both faces of a narrow gap at the gap over the cells across, held at
the minimum size. A gap narrower than the minimum (a sliver, a knife edge, a step of micrometres)
cannot get one element across it, and the minimum spread over two large faces made parts of the
corpus too large to mesh at fineness 5. When the engine refuses a body over the per-body limit,
the mesh job meshes again without that body's gaps narrower than the minimum
(`meshing.over_limit_by_narrow_gaps`, `mesh_engine.narrow_gaps_left_out`); a body narrow
throughout (a needle) is never over the limit and keeps them. A part still over the limit is
refused with words that name proximity capture (`meshing.gap_words`).
"""

import json
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.prep import child, importing, mesh_engine, meshing
from clearfea_worker.prep.sizing import Sizing
from clearfea_worker.spec.geometry_schema import Topology

from .step_models import block_with_hole

MM = 1e-3
CORPUS = Path(__file__).resolve().parents[2] / "verification" / "corpus"
#: A 2 m block whose two flank faces meet in a knife edge 0.02 mm thick: one narrow gap, three
#: orders of magnitude below the minimum size fineness 5 gives it (3.1 mm).
KNIFE_EDGE = CORPUS / "I" / "I01_block_knife_edge.step"
#: A bar 1 m long and 1 mm square: its gaps (1 mm) are narrower than the minimum (1.5 mm) over the
#: whole of its faces.
NEEDLE = CORPUS / "F" / "F04_needle_1000_to_1.step"


# ---- the filter (pure, with the engine's function stood in) -------------------------------------


def test_narrow_gaps_are_left_out_on_the_bodies_named_and_every_gap_recorded(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    pairs = [(1, 2, 0.5 * MM), (3, 4, 1.0 * MM), (5, 6, 0.2 * MM), (7, 8, 2e-6)]
    calls: list[tuple[Any, ...]] = []

    def find(*args: Any, **kwargs: Any) -> list[tuple[int, int, float]]:
        calls.append(args)
        return pairs

    # Faces 1 to 4, 7 and 8 are on body 1, which the job names; 5 and 6 are on another body.
    faces_of = {1: {1}, 2: {1}, 3: {1}, 4: {1}, 5: set(), 6: set(), 7: {1}, 8: {1}}
    wrapped = mesh_engine.narrow_gaps_left_out(find, 1.0 * MM, faces_of, tmp_path)
    assert wrapped(2.0 * MM, 0.1) == [(3, 4, 1.0 * MM), (5, 6, 0.2 * MM)]
    assert calls == [(2.0 * MM, 0.1)]
    written = json.loads((tmp_path / mesh_engine.PROXIMITY).read_text())
    assert [(p["faces"], p["kept"]) for p in written] == [
        ([1, 2], False),
        ([3, 4], True),
        ([5, 6], True),
        ([7, 8], False),
    ]
    assert "2 gap(s) narrower than the minimum size" in capsys.readouterr().out


def test_with_no_body_named_every_gap_is_kept_and_recorded(tmp_path: Path) -> None:
    pairs = [(1, 2, 1e-6), (3, 4, 1.0 * MM)]
    wrapped = mesh_engine.narrow_gaps_left_out(lambda *a, **k: pairs, 1.0 * MM, {}, tmp_path)
    assert wrapped() == pairs
    written = json.loads((tmp_path / mesh_engine.PROXIMITY).read_text())
    assert all(p["kept"] for p in written)


def test_a_gap_of_exactly_the_minimum_is_kept(tmp_path: Path) -> None:
    wrapped = mesh_engine.narrow_gaps_left_out(
        lambda *a, **k: [(1, 2, 1.0 * MM)], 1.0 * MM, {1: {1}, 2: {1}}, tmp_path
    )
    assert wrapped() == [(1, 2, 1.0 * MM)]


# ---- what the job hands its child ---------------------------------------------------------------


@pytest.fixture(scope="module")
def block(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    root = tmp_path_factory.mktemp("gaps")
    step = block_with_hole(root / "block.step")
    importing.import_geometry(step, root / "import", None)
    return step, Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def ours_for(block: tuple[Path, Topology], job: Path, **kwargs: Any) -> dict[str, Any]:
    step, topology = block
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
        **kwargs,
    )
    return json.loads((job / mesh_engine.MESH_INPUT).read_text())


def test_the_minimum_size_is_the_floor_when_proximity_is_on(block: Any, tmp_path: Path) -> None:
    sizes = meshing.global_sizes(Sizing(), None, 2, block[1].size)
    ours = ours_for(block, tmp_path / "on", size=sizes)
    assert ours["proximityFloor"] == sizes.min_size
    assert (ours["unit"], ours["cellsAcross"]) == ("mm", 1)


def test_no_floor_without_proximity_or_without_the_sizing_set(block: Any, tmp_path: Path) -> None:
    off = meshing.global_sizes(Sizing(proximity=False), None, 2, block[1].size)
    assert "proximityFloor" not in ours_for(block, tmp_path / "off", size=off)
    assert "proximityFloor" not in ours_for(block, tmp_path / "legacy", size=10 * MM)


# ---- the refusal's words ------------------------------------------------------------------------


def test_the_words_name_proximity_the_narrowest_gap_and_the_faces(block: Any) -> None:
    _, topology = block
    faces = sorted(f.tag for f in topology.faces)
    pairs = [
        {"faces": [faces[0], faces[1]], "gap": 2.0 * MM},
        {"faces": [faces[0], faces[2]], "gap": 0.5 * MM},
    ]
    words = meshing.gap_words(pairs, topology, topology.bodies[0].tag, "mm", 1)
    assert words is not None
    assert "Proximity capture is the likely cause" in words
    assert "one element across each of its 2 narrow gaps (the narrowest 0.5 mm)" in words
    assert "the whole of the 3 faces" in words
    assert "Turn Proximity capture off" in words
    three = meshing.gap_words(pairs[:1], topology, topology.bodies[0].tag, "in", 3)
    assert three is not None
    assert "3 elements across its narrow gap (the narrowest 0.0787 in)" in three


def test_no_words_for_a_body_without_narrow_gaps(block: Any) -> None:
    _, topology = block
    face = topology.faces[0].tag
    assert meshing.gap_words([], topology, topology.bodies[0].tag, "mm", 1) is None
    pairs = [{"faces": [face, face + 1], "gap": 1.0 * MM}]
    assert meshing.gap_words(pairs, topology, 99, "mm", 1) is None
    assert meshing.gap_words(pairs, topology, None, "mm", 1) is None


def test_a_refusal_over_the_limit_names_proximity_when_it_sized_the_body(
    block: Any, tmp_path: Path
) -> None:
    _, topology = block
    body = topology.bodies[0]
    faces = sorted(f.tag for f in topology.faces)
    rows = [{"name": "Block", "body": body.tag}]
    outcome = child.Outcome(
        returncode=2, error={"event": "error", "error": "over", "part_cap": rows}
    )
    job = tmp_path / "job"
    job.mkdir()
    (job / mesh_engine.MESH_INPUT).write_text(json.dumps({"unit": "mm", "cellsAcross": 1}))
    plain = meshing._engine_failure(outcome, topology, "fineness 5", job)
    assert plain.cause == "mesh_too_large" and "Make the mesh sizes larger." in str(plain)
    (job / mesh_engine.PROXIMITY).write_text(
        json.dumps([{"faces": [faces[0], faces[1]], "gap": 2.0 * MM}])
    )
    named = meshing._engine_failure(outcome, topology, "fineness 5", job)
    assert named.cause == "mesh_too_large"
    assert "Block would get more than the 1,000,000 elements" in str(named)
    assert "(the narrowest 2 mm)" in str(named) and "larger." not in str(named)


def test_the_bodies_meshed_again_are_those_over_the_limit_with_a_narrow_gap(
    block: Any, tmp_path: Path
) -> None:
    _, topology = block
    body = topology.bodies[0].tag
    faces = sorted(f.tag for f in topology.faces)
    job = tmp_path / "job"
    job.mkdir()

    def outcome(*rows: dict[str, Any]) -> child.Outcome:
        error = {"event": "error", "error": "over", "part_cap": list(rows)}
        return child.Outcome(returncode=2, error=error)

    def write(ours: dict[str, Any], pairs: list[dict[str, Any]]) -> None:
        (job / mesh_engine.MESH_INPUT).write_text(json.dumps(ours))
        (job / mesh_engine.PROXIMITY).write_text(json.dumps(pairs))

    narrow = {"faces": [faces[0], faces[1]], "gap": 0.01 * MM, "kept": True}
    wide = {"faces": [faces[0], faces[1]], "gap": 2.0 * MM, "kept": True}
    floor = {"proximityFloor": 0.1 * MM}
    write(floor, [narrow])
    assert meshing.over_limit_by_narrow_gaps(outcome({"body": body}), job, topology) == [body]
    # Another body over the limit, a gap at least the minimum, one already left out, no floor.
    assert meshing.over_limit_by_narrow_gaps(outcome({"body": 99}), job, topology) == []
    write(floor, [wide])
    assert meshing.over_limit_by_narrow_gaps(outcome({"body": body}), job, topology) == []
    write({**floor, "narrowGapsLeftOut": [body]}, [narrow])
    assert meshing.over_limit_by_narrow_gaps(outcome({"body": body}), job, topology) == []
    write({}, [narrow])
    assert meshing.over_limit_by_narrow_gaps(outcome({"body": body}), job, topology) == []
    # Any other outcome.
    write(floor, [narrow])
    plain = child.Outcome(returncode=2, error={"event": "error", "error": "PLC error"})
    assert meshing.over_limit_by_narrow_gaps(plain, job, topology) == []


# ---- corpus parts -------------------------------------------------------------------------------


def corpus_mesh(path: Path, out: Path, sink: list[dict[str, Any]]) -> Any:
    importing.import_geometry(path, out / "import", None)
    topology = Topology.model_validate_json((out / "import" / "topology.json").read_bytes())
    return meshing.mesh_preparation(
        path,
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


def test_a_knife_edge_meshes_at_fineness_5(tmp_path: Path) -> None:
    """I01 was refused at fineness 5 (the engine's estimate 1,215,411): its 0.02 mm knife edge set
    the 3.1 mm minimum on both 2 m flank faces. Meshed again without that gap, it meshes as with
    proximity capture off."""
    sink: list[dict[str, Any]] = []
    output = corpus_mesh(KNIFE_EDGE, tmp_path, sink)
    assert output.result.elements < 50_000
    lines = logged(sink)
    assert any("meshing again without those gaps" in line for line in lines)
    assert any("1 gap(s) narrower than the minimum size" in line for line in lines)
    written = json.loads((tmp_path / "mesh" / "engine" / mesh_engine.PROXIMITY).read_text())
    assert [p["kept"] for p in written] == [False]


def test_a_needle_keeps_its_gaps_sized(tmp_path: Path) -> None:
    """F04's gaps are narrower than the minimum over the whole of its faces; sizing them costs
    12,096 elements, never near the limit, so nothing is left out and its mesh is the one it had."""
    sink: list[dict[str, Any]] = []
    output = corpus_mesh(NEEDLE, tmp_path, sink)
    assert output.result.elements > 5_000
    assert not any("left out" in line or "meshing again" in line for line in logged(sink))
    written = json.loads((tmp_path / "mesh" / "engine" / mesh_engine.PROXIMITY).read_text())
    assert written and all(p["kept"] for p in written)
