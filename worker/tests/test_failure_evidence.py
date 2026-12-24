# SPDX-License-Identifier: AGPL-3.0-or-later
"""What stopped a mesh job, by entity (SPEC 4.5; M20.9d, ADR-304).

Each situation of SPEC 4.5's table on a model written here to meet it, through the mesh job's own
`meshing.mesh_preparation` where the job can be made to meet it, and its evidence held to what it
must name: the situation, the bodies, faces and edges in the way and what to try. A body over the
per-body limit is met by lowering the limit, as the thin-wall tests do, so that a model of a few
seconds meets it. A crash is met with a stand-in for the engine's child that announces a step and
dies on a signal, since no model makes the real engine crash on purpose. The fallback of a body
asked for hexahedra and elements that fail the quality gate are the mesh summary's, not a failed
job's: the web app's tests hold them (`apps/web/test/failures.test.tsx`).

The models are written here, for the purpose, with Gmsh's OpenCASCADE kernel.
"""

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.api import ApiClient, ApiError
from clearfea_worker.geometry.importer import gmsh_session
from clearfea_worker.jobs import JobFailure
from clearfea_worker.meshing.mesher import MeshFailure
from clearfea_worker.prep import (
    child,
    evidence,
    importing,
    mesh_engine,
    meshing,
    quality,
    sharp_edges,
)
from clearfea_worker.prep.evidence import Evidence
from clearfea_worker.prep.sizing import Divisions, Sizing
from clearfea_worker.spec.geometry_schema import Topology

ROOT = Path(__file__).resolve().parents[2]


def write(path: Path, build: Callable[[Any], None]) -> Path:
    with gmsh_session() as gmsh:
        build(gmsh.model.occ)
        gmsh.model.occ.synchronize()
        gmsh.write(str(path))
    return path


def imported(folder: Path, build: Callable[[Any], None]) -> tuple[Path, Topology]:
    folder.mkdir(parents=True, exist_ok=True)
    step = write(folder / "model.step", build)
    importing.import_geometry(step, folder / "import", None)
    return step, Topology.model_validate_json((folder / "import" / "topology.json").read_bytes())


def refused(
    model: tuple[Path, Topology], out: Path, *, order: int = 2, **kwargs: Any
) -> MeshFailure:
    step, topology = model
    kwargs.setdefault("sizing", Sizing())
    with pytest.raises(MeshFailure) as failure:
        meshing.mesh_preparation(
            step,
            topology,
            out,
            scaling=topology.scaling,
            size=None,
            unit="mm",
            order=order,
            on_event=lambda event: None,
            **kwargs,
        )
    return failure.value


def plate(o: Any) -> None:
    """A plate 10 by 6 mm and 0.1 mm thick: a wall thinner than its elements."""
    o.addBox(0, 0, 0, 10, 6, 0.1)


def flat(o: Any) -> None:
    """A rod 10 mm across and 20 mm long with a flat 0.002 mm deep along it: a sliver face 0.28
    mm wide, which the geometry check lists, and no narrow gap."""
    rod = o.addCylinder(0, 0, 0, 0, 0, 20, 5)
    cut = o.addBox(4.998, -6, -1, 5, 12, 22)
    o.cut([(3, rod)], [(3, cut)])


def rod(o: Any) -> None:
    """The same rod without its flat."""
    o.addCylinder(0, 0, 0, 0, 0, 20, 5)


def rod_and_block(o: Any) -> None:
    """A rod of 10 mm diameter and 100 mm length, and a block of 20 mm apart from it."""
    o.addCylinder(0, 0, 0, 0, 0, 100, 5)
    o.addBox(30, 0, 0, 20, 20, 20)


@pytest.fixture(scope="module")
def two_bodies(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Topology]:
    return imported(tmp_path_factory.mktemp("two-bodies"), rod_and_block)


# ---- the evidence's own rules -------------------------------------------------------------------


def test_the_file_names_and_the_fail_line_are_the_mesh_job_s() -> None:
    """`evidence` reads the engine child's files by name (its module cannot import the child's),
    and the web app grades a failed element on the gate's own Jacobian fail line."""
    assert evidence.THIN_WALLS == mesh_engine.THIN_WALLS
    assert evidence.PROXIMITY == mesh_engine.PROXIMITY
    assert evidence.CROSSINGS == mesh_engine.CROSSINGS
    assert evidence.FOLDED_CAUSE == meshing.FOLDED_CAUSE
    failures = (ROOT / "apps/web/src/layout/failures.ts").read_text(encoding="utf-8")
    line = re.search(r"export const JACOBIAN_FAIL = ([0-9.e-]+);", failures)
    assert line is not None and float(line.group(1)) == quality.JACOBIAN_FAIL


def test_the_situations_and_actions_are_the_schema_s() -> None:
    schema = json.loads((ROOT / "packages/spec/schemas/jobs.schema.json").read_text())
    situations = set(schema["$defs"]["FailureSituation"]["enum"])
    actions = set(schema["$defs"]["FailureAction"]["enum"])
    named = {k: v for k, v in vars(evidence).items() if k.isupper() and isinstance(v, str)}
    assert {
        evidence.SIZE,
        evidence.SWEEP,
        evidence.SMALL_FEATURES,
        evidence.CROSSING,
        evidence.CRASH,
        evidence.VOLUME,
        evidence.SETTINGS,
        evidence.FOLDED,
    } <= situations
    assert "quality" in situations  # the web app's own, from the mesh's quality
    listed = {v for k, v in named.items() if v in actions}
    assert listed == actions


def test_the_evidence_is_sent_sorted_and_without_what_it_lacks() -> None:
    found = Evidence("size", (3, 1, 3), (9, 2), actions=("mesh_size", "local_size", "mesh_size"))
    assert found.as_json() == {
        "situation": "size",
        "bodies": [1, 3],
        "faces": [2, 9],
        "edges": [],
        "actions": ["mesh_size", "local_size"],
    }
    at = Evidence("crash", point=(1, 2, 3), step="meshing the faces").as_json()
    assert at["point"] == [1.0, 2.0, 3.0] and at["step"] == "meshing the faces"


# ---- SPEC 4.5, row 1: a body that cannot be meshed at the size asked --------------------------


def test_a_wall_thinner_than_its_elements_names_its_body_and_its_two_sides(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The plate over a per-body limit of 2,800 even with proximity capture off: its body and the
    two faces of the gap proximity capture found, the plate's sides."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 2_800)
    model = imported(tmp_path, plate)
    failure = refused(model, tmp_path / "mesh")
    assert failure.cause == "mesh_too_large"
    sides = sorted(f.tag for f in model[1].faces if f.area > 50e-6)
    assert failure.evidence == Evidence(
        "size", (1,), tuple(sides), actions=("local_size", "mesh_size")
    )


def test_faces_whose_surface_meshes_overlap_and_flat_elements_say_where(
    two_bodies: tuple[Path, Topology],
) -> None:
    """The engine's two errors that name a place (`meshing.failed_place`): the faces, with a local
    size first, and the body and the point where elements came out flat, with the faces nearest it
    the engine's child read and a sphere of influence first."""
    _, topology = two_bodies
    body = topology.bodies[0].tag
    faces = sorted(f.tag for f in topology.faces if body in f.bodies)[:2]
    overlap = (
        "Volume meshing failed: Invalid boundary mesh (overlapping facets) on "
        f"surface {faces[1]} surface {faces[0]}"
    )
    error = {"event": "error", "error": overlap}
    failure = meshing._engine_failure(child.Outcome(returncode=2, error=error), topology, "5 mm")
    assert evidence.of_engine(failure, error, topology, None) == Evidence(
        "size", (body,), tuple(faces), actions=("local_size", "mesh_size", "algorithm")
    )
    flat_words = (
        f"2 tetrahedra have zero volume (degenerate flat element 7 in volume {body} at "
        "(0.001, 0.002, 0.05))"
    )
    error = {"event": "error", "error": flat_words, "nearFaces": [faces[0], 99999]}
    failure = meshing._engine_failure(child.Outcome(returncode=2, error=error), topology, "5 mm")
    assert evidence.of_engine(failure, error, topology, None) == Evidence(
        "size",
        (body,),
        (faces[0],),
        actions=("region", "mesh_size", "algorithm"),
        point=(0.001, 0.002, 0.05),
    )
    # Words that name nothing of this model: the situation and what to try, nothing named.
    error = {"event": "error", "error": "Volume meshing failed: PLC Error"}
    failure = meshing._engine_failure(child.Outcome(returncode=2, error=error), topology, "5 mm")
    assert evidence.of_engine(failure, error, topology, None) == Evidence(
        "size", actions=("mesh_size", "algorithm")
    )


def test_faces_that_overlap_at_a_knife_edge_name_the_edge_and_offer_no_size(
    two_bodies: tuple[Path, Topology], tmp_path: Path
) -> None:
    """Where the two faces whose surface meshes overlap meet at a knife edge the engine's child
    read (M20.51), no mesh size or algorithm gets past it (`meshing.place_advice`): the faces and
    the edge are named and shown, and nothing else is offered."""
    _, topology = two_bodies
    body = topology.bodies[0].tag
    faces = sorted(f.tag for f in topology.faces if body in f.bodies)[:2]
    edge = next(e.tag for e in topology.edges or [] if set(faces) <= set(e.faces))
    (tmp_path / mesh_engine.SHARP_EDGES).write_text(
        json.dumps([{"edge": edge, "faces": faces, "angle": 4.0, "body": body, "folded": False}])
    )
    overlap = (
        "Volume meshing failed: Invalid boundary mesh (overlapping facets) on "
        f"surface {faces[0]} surface {faces[1]}"
    )
    error = {"event": "error", "error": overlap}
    failure = meshing._engine_failure(
        child.Outcome(returncode=2, error=error), topology, "5 mm", tmp_path
    )
    assert "round the knife edge" in str(failure)
    assert evidence.of_engine(failure, error, topology, tmp_path) == Evidence(
        "size", (body,), tuple(faces), (edge,)
    )


def test_a_body_whose_faces_lie_on_each_other_names_them(two_bodies: tuple[Path, Topology]) -> None:
    """The fold check's refusal (M20.51, ADR-295) names the body, the faces and the edges, read
    back from its own words (`sharp_edges.refusal`); with another body in the model, Suppress body
    leaves the folded one out, as its words say; with none, nothing is offered."""
    _, topology = two_bodies
    folds = [
        sharp_edges.Fold(body=1, faces=(3, 4), edges=(5, 6)),
        sharp_edges.Fold(body=1, faces=(7, 8), edges=()),
    ]
    text = f"{mesh_engine.FOLDED}: {sharp_edges.refusal(folds, len(topology.bodies))}"
    error = {"event": "error", "error": text}
    failure = meshing._engine_failure(child.Outcome(returncode=2, error=error), topology, "5 mm")
    assert (failure.category, failure.cause) == ("user_fault", "folded_faces")
    assert "Suppress body" in str(failure)
    assert evidence.of_engine(failure, error, topology, None) == Evidence(
        "folded", (1,), (3, 4, 7, 8), (5, 6), actions=("suppress",)
    )
    alone = topology.model_copy(update={"bodies": topology.bodies[:1]})
    one = Evidence("folded", (1,), (3, 4, 7, 8), (5, 6))
    assert evidence.folded(sharp_edges.refusal(folds, 1), alone) == one
    single = sharp_edges.refusal([sharp_edges.Fold(body=1, faces=(3, 4), edges=(9,))], 1)
    assert evidence.folded(single, alone) == Evidence("folded", (1,), (3, 4), (9,))
    # Four folds, the fourth in body 2: the words name three, all in body 1, and since every body
    # folds they offer no Suppress body, so neither does the evidence.
    many = [sharp_edges.Fold(body=1, faces=(n, n + 1), edges=()) for n in (3, 5, 7)]
    many.append(sharp_edges.Fold(body=2, faces=(11, 12), edges=()))
    words = sharp_edges.refusal(many, len(topology.bodies))
    assert "Suppress body" not in words
    assert evidence.folded(words, topology) == Evidence("folded", (1,), (3, 4, 5, 6, 7, 8), ())


def test_a_cone_s_sharp_tip_names_its_face(two_bodies: tuple[Path, Topology]) -> None:
    _, topology = two_bodies
    face = max(f.tag for f in topology.faces)
    (body,) = [b for f in topology.faces if f.tag == face for b in f.bodies]
    failure = MeshFailure("user_fault", "sharp_tip", f"The tip of face {face} cannot be meshed.")
    assert evidence.of_engine(failure, {}, topology, None) == Evidence("size", (body,), (face,))


def test_a_body_over_the_limit_names_the_small_features_on_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The rod with its flat over a per-body limit of 10,000, with no wall or gap to name: its
    body and the sliver face the geometry check lists, with Merge faces and Defeature after a
    coarser size (row 1's "merge the small faces; defeature"); the rod without it, its body."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 10_000)
    model = imported(tmp_path / "flat", flat)
    (sliver,) = [s.tag for s in model[1].small_features or [] if s.kind == "sliver_face"]
    failure = refused(model, tmp_path / "flat" / "mesh")
    assert failure.cause == "mesh_too_large"
    assert failure.evidence == Evidence(
        "size", (1,), (sliver,), actions=("mesh_size", "merge_faces", "defeature")
    )
    failure = refused(imported(tmp_path / "rod", rod), tmp_path / "rod" / "mesh")
    assert failure.evidence == Evidence("size", (1,), actions=("mesh_size",))


# ---- row 3: small features ----------------------------------------------------------------------


def test_a_sliver_whose_surface_mesh_overlaps_is_a_small_feature_in_the_way(
    tmp_path: Path,
) -> None:
    """The engine's words that the surface meshes of the flat's sliver and the rod's round face
    overlap: small features in the way, with Merge faces and Defeature first."""
    _, topology = imported(tmp_path, flat)
    (sliver,) = [s.tag for s in topology.small_features or [] if s.kind == "sliver_face"]
    (round_face,) = [f.tag for f in topology.faces if f.area > 300e-6]
    words = (
        "Volume meshing failed: Invalid boundary mesh (overlapping facets) on "
        f"surface {round_face} surface {sliver}"
    )
    error = {"event": "error", "error": words}
    failure = meshing._engine_failure(child.Outcome(returncode=2, error=error), topology, "1 mm")
    assert evidence.of_engine(failure, error, topology, None) == Evidence(
        "small_features",
        (1,),
        tuple(sorted((sliver, round_face))),
        actions=("merge_faces", "defeature", "local_size", "mesh_size", "algorithm"),
    )


# ---- row 4: bodies that cross each other --------------------------------------------------------


def stacked(depth: float) -> Callable[[Any], None]:
    """A block 40 by 30 by 30 mm sunk ``depth`` mm into a block 100 by 60 by 20 mm."""

    def build(o: Any) -> None:
        o.addBox(0, 0, 0, 100, 60, 20)
        o.addBox(20, 10, 20 - depth, 40, 30, 30)

    return build


def test_bodies_that_cross_are_meshed_as_they_are_and_the_check_names_them(tmp_path: Path) -> None:
    """Sunk 1 mm, past the bond tolerance of 0.1 mm: the geometry check's interferences row names
    the pair, and no candidate bond carries an overlap, which is what the web app reads to warn
    that the two are meshed whole, the space they share counted twice (SPEC 4.5's fourth row, as
    ADR-304 reads it; `crossingBodies` in apps/web/src/layout/failures.ts). Sunk 0.0794 mm, within
    the tolerance, the pair is also a candidate bond with that overlap, an interference fit (SPEC
    7.2), which the web app does not warn about. Both are meshed, each body whole, as before."""
    for name, depth, fit in (("deep", 1.0, None), ("fit", 0.0794, 0.0794e-3)):
        step, reference = imported(tmp_path / name, stacked(depth))
        assert reference.check is not None
        rows = [r for r in reference.check.checks if r.check == "interferences"]
        assert [sorted(i.bodies) for r in rows for i in r.items] == [[1, 2]]
        overlaps = [b.overlap for b in reference.bonds or [] if (b.overlap or 0.0) > 0.0]
        assert overlaps == ([] if fit is None else [pytest.approx(fit)])
        made = meshing.mesh_preparation(
            step,
            reference,
            tmp_path / name / "mesh",
            scaling=reference.scaling,
            size=None,
            unit="mm",
            order=2,
            sizing=Sizing(fineness=1),
        )
        assert made.result.elements is not None and made.result.elements > 0


# ---- row 5: the mesher crashed -------------------------------------------------------------------

CRASHING_ENGINE = """
import json, os, sys
for event in (
    {"event": "progress", "progress": 10, "phase": "meshing", "message": "Meshing"},
    {"event": "stage", "stage": "mesh_2d", "fallback": None, "budget_s": None},
    {"event": "log", "level": "info", "text": "Info    : [ 40%] Meshing surface FACE (Plane)"},
):
    print(json.dumps(event), flush=True)
os.abort()
"""


def test_a_crash_is_reported_in_its_step_on_the_face_and_body_it_was_on(
    two_bodies: tuple[Path, Topology], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A stand-in for the engine's child that starts the surface mesh of a face of the rod and
    block's block and dies on a signal: the job's failure is the engine's crash, reported in that
    step, on that face and its body, with Generate again and a report to copy."""
    _, topology = model = two_bodies
    block = topology.bodies[1].tag
    face = min(f.tag for f in topology.faces if block in f.bodies)
    modules = tmp_path / "modules"
    modules.mkdir()
    (modules / "crashing_engine.py").write_text(CRASHING_ENGINE.replace("FACE", str(face)))
    monkeypatch.setenv("PYTHONPATH", str(modules))
    monkeypatch.setattr(meshing, "ENGINE", "crashing_engine")
    step, _ = model
    with pytest.raises(importing.PlatformFault) as crashed:
        meshing.mesh_preparation(
            step,
            topology,
            tmp_path / "mesh",
            scaling=topology.scaling,
            size=None,
            unit="mm",
            order=2,
            sizing=Sizing(),
        )
    failure = crashed.value
    assert failure.cause == "engine_crashed"
    assert failure.evidence == Evidence(
        "crash",
        (block,),
        (face,),
        actions=("mesh_size", "algorithm", "report"),
        step="meshing the faces",
    )
    assert str(failure).endswith(evidence.ANOTHER_MESH)


def test_a_step_is_named_by_what_the_mesher_said_last(two_bodies: tuple[Path, Topology]) -> None:
    _, topology = two_bodies
    edge = (topology.edges or [])[0]
    on = tuple(sorted({b for f in topology.faces if f.tag in edge.faces for b in f.bodies}))
    seen: list[dict[str, Any]] = []
    steps = evidence.Steps(seen.append)
    steps({"event": "progress", "phase": "meshing", "message": "Meshing"})
    assert steps.words() == "meshing" and steps.where(topology) == ((), (), ())
    steps({"event": "stage", "stage": "mesh_2d"})
    steps({"event": "log", "text": f"Info    : [ 10%] Meshing curve {edge.tag} (Line)"})
    assert steps.words() == "meshing the faces"
    assert steps.where(topology) == (on, (), (edge.tag,))
    steps({"event": "stage", "stage": "mesh_3d"})
    assert steps.where(topology) == ((), (), ())
    # Two bodies meshed at once: no one body is named; the one body of a model would be.
    steps({"event": "log", "text": "Info    : 3D Meshing 2 volumes with 1 connected component"})
    assert steps.words() == "meshing the volume" and steps.where(topology) == ((), (), ())
    steps({"event": "log", "text": "Info    : [100%] Meshing volume 2 order 2"})
    assert steps.where(topology) == ((2,), (), ())
    steps({"event": "stage", "stage": None})
    steps({"event": "progress", "phase": "handover", "message": "Reading the engine's mesh"})
    assert steps.words() == "checking the engine's mesh"
    # Every event still reaches the job's own log.
    assert len(seen) == 8
    # Without a topology, nothing is named; without steps, the step is not said.
    assert steps.where(None) == ((), (), ())
    crash = MeshFailure("platform_fault", "handover_mismatch", "x")
    assert evidence.of_cause(crash) == Evidence(
        "crash", actions=("mesh_size", "algorithm", "report")
    )


def test_no_crash_offers_the_same_mesh_again() -> None:
    """The same settings are likely to stop at the same place again (M24.39, ADR-412), so a crash
    asks for another mesh; a model read otherwise than at its import stops every mesh of it,
    whatever its settings."""
    for cause in sorted(evidence.CRASHES):
        found = evidence.of_cause(MeshFailure("platform_fault", cause, "x"))
        assert found is not None and evidence.RETRY not in found.actions, cause
        assert found.actions[-1] == evidence.REPORT
        assert (evidence.MESH_SIZE in found.actions) == (cause != evidence.WRONG_MODEL), cause


# ---- row 7: a body whose mesh does not hold its volume ------------------------------------------


def test_a_body_whose_mesh_does_not_hold_it_is_named_and_quadratic_is_offered(
    two_bodies: tuple[Path, Topology], tmp_path: Path
) -> None:
    """Linear elements at fineness 1 and an angle of 31 degrees entered: the rod holds about 4
    percent less than its geometry, the block its own volume (`test_mesh_volume`)."""
    coarse = Sizing(preset="custom", fineness=1, curvature_angle=31.0, proximity=False)
    failure = refused(two_bodies, tmp_path / "mesh", order=1, sizing=coarse)
    assert failure.cause == "mesh_volume_off"
    assert failure.evidence == Evidence(
        "volume", (1,), actions=("local_size", "mesh_size", "curvature", "order")
    )
    assert evidence.volume_off([2, 1, 2], 2) == Evidence(
        "volume", (1, 2), actions=("local_size", "mesh_size", "curvature")
    )


# ---- a control of the mesh that does not fit the model ------------------------------------------


def test_a_control_that_names_what_the_model_does_not_have_opens_the_mesh(
    tmp_path: Path,
) -> None:
    failure = refused(
        imported(tmp_path, rod),
        tmp_path / "mesh",
        divisions=(Divisions(tags=(99,), count=4),),
    )
    assert failure.cause == "unknown_tags"
    assert failure.evidence == Evidence("settings", actions=("mesh_size",))


# ---- the job's failure and its completion -------------------------------------------------------


def test_the_job_failure_carries_the_evidence_and_the_client_sends_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The job's failure carries the evidence as the completion sends it; an API from before this
    task answers 400 to a completion with it, and the failure is then reported without it."""
    found = Evidence("size", (1,), (2,), actions=("local_size",))
    failure = JobFailure("user_fault", "mesh_too_large", "too large", found.as_json())
    assert failure.evidence == found.as_json()
    client = ApiClient("http://127.0.0.1:9", "t", "w1")
    sent: list[dict[str, Any]] = []

    def post(path: str, body: Any) -> tuple[int, Any]:
        sent.append(json.loads(body.model_dump_json(by_alias=True, exclude_unset=True)))
        if "failureEvidence" in sent[-1]:
            raise ApiError("refused", status=400)
        return 204, None

    monkeypatch.setattr(client, "_post", post)
    client.fail(
        "j1", "user_fault", "mesh_too_large", "too large", billable_ms=5, evidence=found.as_json()
    )
    assert [("failureEvidence" in body) for body in sent] == [True, False]
    assert sent[0]["failureEvidence"] == found.as_json()
    # Any other refusal, or one without evidence, is not tried again.
    sent.clear()
    monkeypatch.setattr(
        client, "_post", lambda path, body: (_ for _ in ()).throw(ApiError("x", 400))
    )
    with pytest.raises(ApiError):
        client.fail("j1", "user_fault", "mesh_too_large", billable_ms=5)


def test_a_fault_in_reading_the_evidence_never_takes_the_failure_s_place(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The evidence is read after the job has failed, from files and words that may be cut short:
    a fault in reading it costs the evidence only. The plate over its limit is refused with its
    own cause and words, and its evidence is what its cause alone says."""
    monkeypatch.setattr(meshing, "ENGINE_TETS_PER_BODY", 2_800)

    def broken(*args: Any, **kwargs: Any) -> Evidence:
        raise TypeError("a row cut short")

    monkeypatch.setattr(evidence, "of_engine", broken)
    failure = refused(imported(tmp_path, plate), tmp_path / "mesh")
    assert failure.cause == "mesh_too_large"
    assert "elements" in failure.message
    assert failure.evidence == Evidence("size", actions=("mesh_size",))
    monkeypatch.setattr(evidence, "of_cause", broken)
    again = refused(imported(tmp_path / "again", plate), tmp_path / "again-mesh")
    assert again.cause == "mesh_too_large" and again.evidence is None


def test_evidence_the_worker_s_own_schema_refuses_is_left_out_of_the_completion(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A tag the schema refuses (0) costs the evidence, once, never the failure's report."""
    client = ApiClient("http://127.0.0.1:9", "t", "w1")
    sent: list[dict[str, Any]] = []

    def post(path: str, body: Any) -> tuple[int, Any]:
        sent.append(json.loads(body.model_dump_json(by_alias=True, exclude_unset=True)))
        return 204, None

    monkeypatch.setattr(client, "_post", post)
    wrong = {"situation": "size", "bodies": [0], "faces": [], "edges": [], "actions": []}
    client.fail("j1", "user_fault", "mesh_too_large", "too large", billable_ms=5, evidence=wrong)
    assert len(sent) == 1 and "failureEvidence" not in sent[0]
    assert sent[0]["failureCause"] == "mesh_too_large"
