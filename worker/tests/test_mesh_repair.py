# SPDX-License-Identifier: AGPL-3.0-or-later
"""Automatic repair (M20.9b, ADR-236; SPEC 4.2, 4.11): what the engine is asked, the allow-list's
part of it, the faces a repair may not move, the record, the never-worse rule and, through the
engine, the repair cases of SPEC 19.5 on benchmark parts of the corpus: a repaired mesh never
worse than the mesh without repair, and a mesh with repair Off, or one with nothing to repair,
exactly the mesh made before M20.9b. `python -m harness.repair` runs the same cases on every
corpus part.
"""

import inspect
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from clearfea_worker import jobs
from clearfea_worker.jobs import mesh_controls, mesh_result_json
from clearfea_worker.meshing.mesher import LocalSize
from clearfea_worker.prep import allow, child, importing, meshing, repairing
from clearfea_worker.prep.repairing import OFF, Repair
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.spec.simulation_schema import MeshParams, MeshRepairRecord

from .step_models import two_blocks
from .test_mesh_through_the_engine import mesh_job

MM = 1e-3
CORPUS = Path(__file__).resolve().parents[2] / "verification" / "corpus"
G03 = CORPUS / "G" / "G03_block_strip_faces.step"
I01 = CORPUS / "I" / "I01_block_knife_edge.step"
A06 = CORPUS / "A" / "A06_cantilever_200x20x20.step"


# ---- what the engine is asked -------------------------------------------------------------------


def test_repair_off_asks_the_engine_what_it_was_asked_before() -> None:
    settings = meshing.engine_settings(10 * MM, 2, (), importing.healing(1.0))
    assert settings == meshing.engine_settings(10 * MM, 2, (), importing.healing(1.0), repair=OFF)
    assert settings["global_settings"]["repair"] == "off"
    assert "repair_contract" not in settings["global_settings"]


def test_automatic_repair_asks_for_the_contract_s_target() -> None:
    g = meshing.engine_settings(10 * MM, 2, (), importing.healing(1.0), repair=Repair())[
        "global_settings"
    ]
    assert (g["repair"], g["repair_contract"]) == ("auto", {"min_sicn": 0.01})
    stricter = Repair(target_sicn=0.05, target_edge_ratio=20.0)
    g = meshing.engine_settings(10 * MM, 2, (), importing.healing(1.0), repair=stricter)[
        "global_settings"
    ]
    assert g["repair_contract"] == {"min_sicn": 0.05, "max_edge_ratio": 20.0}


def test_the_job_s_repair_comes_from_its_params() -> None:
    base = {
        "geometryId": "g",
        "scaling": 1.0,
        "size": {"value": 10, "unit": "mm"},
        "order": 2,
        "local": [],
    }
    assert mesh_controls(MeshParams.model_validate(base))["repair"] == OFF
    auto = mesh_controls(MeshParams.model_validate({**base, "repair": {"mode": "automatic"}}))
    assert auto["repair"] == Repair()
    stricter = {"mode": "automatic", "targetSicn": 0.02, "targetEdgeRatio": 25}
    made = mesh_controls(MeshParams.model_validate({**base, "repair": stricter}))["repair"]
    assert made == Repair(target_sicn=0.02, target_edge_ratio=25)


def test_repair_off_writes_the_job_it_wrote_before(tmp_path: Path) -> None:
    step = two_blocks(tmp_path / "two.step")
    importing.import_geometry(step, tmp_path / "import", None)
    topology = Topology.model_validate_json((tmp_path / "import" / "topology.json").read_bytes())
    common: dict[str, Any] = dict(
        prepared=False, scaling=1.0, size=10 * MM, unit="mm", order=2, local=()
    )
    before = meshing.write_job(step, topology, tmp_path / "a", tmp_path / "oa", **common)
    off = meshing.write_job(step, topology, tmp_path / "b", tmp_path / "ob", **common, repair=OFF)
    assert {**before, "out_dir": "", "source_path": ""} == {**off, "out_dir": "", "source_path": ""}
    ours = json.loads((tmp_path / "b" / meshing.MESH_INPUT).read_text())
    assert "repair" not in ours
    meshing.write_job(step, topology, tmp_path / "c", tmp_path / "oc", **common, repair=Repair())
    ours = json.loads((tmp_path / "c" / meshing.MESH_INPUT).read_text())
    # The two touching faces of the two blocks are held as they are (SPEC 4.11, Scope).
    assert len(ours["repair"]["lockedFaces"]) == 2


@pytest.mark.parametrize(
    ("changes", "says"),
    [
        ({"repair": "on"}, "repair"),
        ({"repair": "auto", "repair_contract": {"min_sicn": 0.01, "max_volume_change": 5}}, ""),
    ],
)
def test_the_allow_list_takes_only_the_repair_the_adapter_asks(
    changes: dict[str, Any], says: str
) -> None:
    job = mesh_job()
    settings = job["settings"]
    document = mesh_job(
        settings={**settings, "global_settings": {**settings["global_settings"], **changes}}
    )
    with pytest.raises(allow.Refused) as refused:
        allow.check_mesh_job(document)
    assert says in refused.value.message


def test_the_one_relaunch_the_allow_list_takes_is_repair_without_its_re_mesh() -> None:
    fallback = {"stage": "repair_remesh", "fallback": "without_local_remesh", "reason": "x"}
    allow.check_mesh_job({**mesh_job(), "stage_fallbacks": [fallback]})
    for other in (
        {**fallback, "stage": "surface"},
        {**fallback, "fallback": "linear"},
    ):
        with pytest.raises(allow.Refused):
            allow.check_mesh_job({**mesh_job(), "stage_fallbacks": [other]})


# ---- faces a repair may not move ----------------------------------------------------------------


def face(tag: int, bodies: list[int], bbox: list[float]) -> SimpleNamespace:
    return SimpleNamespace(tag=tag, bodies=bodies, bbox=bbox)


def test_faces_between_bodies_and_bonded_faces_are_locked() -> None:
    faces = [
        face(1, [1], [0, 0, 0, 1, 1, 0]),  # body 1's bottom, which meets body 2 along an edge
        face(2, [1], [1, 0, 0, 1, 1, 1]),  # body 1's right side, where body 2 sits
        face(3, [2], [1, 0, 0, 1, 1, 1]),  # body 2's left side
        face(4, [2], [2, 0, 0, 2, 1, 1]),  # body 2's far side
        face(5, [1, 2], [5, 5, 5, 6, 6, 6]),  # a face shared by both
    ]
    assert repairing.touching_faces(faces, 3.0, None) == [2, 3, 5]
    bond = SimpleNamespace(faces=[4, 1])
    assert repairing.touching_faces(faces, 3.0, [bond]) == [1, 2, 3, 4, 5]
    # One body: nothing touches another.
    assert repairing.touching_faces(faces[:2], 3.0, None) == []


# ---- the record and the never-worse rule ------------------------------------------------------


ENGINE_REPORT = {
    "mode": "auto",
    "status": "improved",
    "contract": {"min_sicn": 0.01},
    "before": {"tetrahedra": 1000, "failing": 10},
    "after": {"tetrahedra": 990, "failing": 2},
    "operators": [
        {
            "name": "collapse",
            "elements_touched": 30,
            "failing_before": 10,
            "failing_after": 3,
            "steps": 6,
            "kept": True,
        },
        {
            "name": "mmg",
            "elements_touched": 3,
            "failing_before": 3,
            "failing_after": 3,
            "steps": 0,
            "kept": False,
        },
        {
            "name": "local_size",
            "elements_touched": 3,
            "failing_before": 3,
            "failing_after": 2,
            "steps": 1,
            "kept": True,
        },
    ],
    "largest_node_move": 2e-6,
    "volume_before": 2.0,
    "volume_after": 2.0 * (1 - 1e-6),
}


def test_the_record_says_what_ran_on_how_many_elements_with_what_result() -> None:
    entry = repairing.record(ENGINE_REPORT, 3, ["A note."])
    record = MeshRepairRecord.model_validate(entry)
    assert (value(record.outcome), record.before, record.after, record.tetrahedra) == (
        "improved",
        10,
        2,
        1000,
    )
    assert [(o.name, o.kept) for o in record.operators or []] == [
        ("collapse", True),
        ("patch_remesh", False),
        ("finer_remesh", True),
    ]
    assert record.locked_faces == 3
    assert record.volume_change_percent == pytest.approx(-1e-4)
    assert repairing.changed(entry)
    off = repairing.record(None, 0)
    assert value(MeshRepairRecord.model_validate(off).outcome) == "off"
    assert not repairing.changed(off)
    for status, outcome in (("clean", "nothing_to_repair"), ("measured", "unchanged")):
        entry = repairing.record({**ENGINE_REPORT, "status": status}, 0)
        assert entry["outcome"] == outcome
        assert not repairing.changed(entry)


def value(field: object) -> str:
    """An enumeration's text, whether the model kept it as an Enum or a string."""
    return str(getattr(field, "value", field))


def gate(verdict: str, failed: int, warned: int) -> dict[str, Any]:
    return {"verdict": verdict, "failedElements": failed, "warnedElements": warned}


@pytest.mark.parametrize(
    ("without", "automatic", "remesh", "kept"),
    [
        (gate("warn", 0, 83), gate("warn", 0, 9), False, True),
        (gate("pass", 0, 0), gate("pass", 0, 0), False, True),
        (gate("warn", 0, 5), gate("warn", 0, 6), False, False),
        (gate("warn", 0, 5), gate("fail", 1, 0), False, False),
        (gate("fail", 2, 1), gate("fail", 3, 0), False, False),
        (gate("pass", 0, 0), gate("warn", 0, 1), False, False),
        # The one stated exception: the finer re-mesh takes the mesh from FAIL to not FAIL.
        (gate("fail", 1, 4), gate("warn", 0, 6), True, True),
        (gate("fail", 1, 4), gate("warn", 0, 6), False, False),
        (gate("warn", 0, 4), gate("warn", 0, 6), True, False),
    ],
)
def test_the_never_worse_rule(
    without: dict[str, Any], automatic: dict[str, Any], remesh: bool, kept: bool
) -> None:
    held, why = repairing.never_worse(without, automatic, remesh)
    assert held is kept
    assert (why == "") is kept
    # Said of the mesh, without a verdict word (CLAUDE.md).
    assert not {"pass", "fail", "warn"} & set(why.lower().replace(",", " ").split())


# ---- the repair cases of SPEC 19.5, through the engine ----------------------------------------


def import_of(step: Path, root: Path) -> Topology:
    importing.import_geometry(step, root / "import", None)
    return Topology.model_validate_json((root / "import" / "topology.json").read_bytes())


def mesh(step: Path, topology: Topology, out: Path, repair: Repair, **extra: Any) -> Any:
    return meshing.mesh_preparation(
        step,
        topology,
        out,
        scaling=topology.scaling,
        size=topology.size / 25,
        unit="mm",
        order=2,
        repair=repair,
        **extra,
    )


@pytest.fixture(scope="module")
def g03(tmp_path_factory: pytest.TempPathFactory) -> tuple[Topology, Path]:
    root = tmp_path_factory.mktemp("g03")
    return import_of(G03, root), root


def test_a_benchmark_part_repaired_is_never_worse(g03: tuple[Topology, Path]) -> None:
    topology, root = g03
    events: list[dict[str, Any]] = []
    off = mesh(G03, topology, root / "off", OFF)
    auto = mesh(G03, topology, root / "auto", Repair(), on_event=events.append)
    without, with_repair = off.result.quality, auto.result.quality
    assert without.repair is not None and value(without.repair.outcome) == "off"
    record = with_repair.repair
    assert record is not None
    assert value(record.outcome) in ("repaired", "improved")
    assert record.before is not None and record.after is not None and record.after < record.before
    # The strip faces of G03 all keep their triangles: the mesh still holds the preparation.
    assert record.largest_node_move is not None and record.largest_node_move < 0.005 * topology.size
    assert abs(record.volume_change_percent or 0.0) < 0.5
    # SPEC 4.11's rule on the finished meshes, as the job compared them.
    assert record.without is not None
    assert record.without.warned_elements == without.gate.warned_elements
    assert with_repair.gate.failed_elements <= without.gate.failed_elements
    assert (with_repair.gate.failed_elements + with_repair.gate.warned_elements) < (
        without.gate.failed_elements + without.gate.warned_elements
    )
    text = "\n".join(str(e.get("text", "")) for e in events if e.get("event") == "log")
    assert "Repair kept" in text
    # Each element's quality is the delivered mesh's (M20.9c): its elements, as many.
    for made, folder in ((off, "off"), (auto, "auto")):
        quality = (root / folder / "quality.bin").read_bytes()
        assert int.from_bytes(quality[8:12], "little") == made.result.elements
    # What the job reports has no nulls in the record, which the schema does not take (the API
    # refuses such a result as invalid).
    for made in (off, auto):
        reported = mesh_result_json(made.result)["quality"]["repair"]
        assert "null" not in json.dumps(reported)
    assert mesh_result_json(off.result)["quality"]["repair"] == {
        "mode": "off",
        "outcome": "off",
        "notes": [],
    }
    # The comparison's own mesh is gone; nothing of the engine's deck is left.
    assert not (root / "auto" / "engine-without-repair").exists()
    assert not list((root / "auto").rglob("*.inp"))


def test_the_import_and_mesh_jobs_report_their_results_without_nulls() -> None:
    # make verify caught the mesh job dumping the record itself: every mesh was refused.
    for job in (jobs.run_import, jobs.run_mesh):
        source = inspect.getsource(job)
        assert "return mesh_result_json(output.result)" in source
        assert "model_dump" not in source


def test_a_mesh_with_nothing_to_repair_is_the_mesh_without_repair(tmp_path: Path) -> None:
    topology = import_of(A06, tmp_path)
    off = mesh(A06, topology, tmp_path / "off", OFF)
    auto = mesh(A06, topology, tmp_path / "auto", Repair())
    record = auto.result.quality.repair
    assert record is not None and value(record.outcome) == "nothing_to_repair"
    assert (tmp_path / "off" / "mesh.bin").read_bytes() == (
        tmp_path / "auto" / "mesh.bin"
    ).read_bytes()
    assert (tmp_path / "off" / "display.bin").read_bytes() == (
        tmp_path / "auto" / "display.bin"
    ).read_bytes()
    assert off.result.quality.gate == auto.result.quality.gate


def test_a_repaired_edge_whose_mid_side_node_lands_off_its_curve_is_left_straight(
    tmp_path: Path,
) -> None:
    # I01: gmsh's setOrder(2) puts the mid-side node of one repaired edge two metres off a
    # 0.4 m edge; the engine leaves it for its curve guard, which ClearFEA does not run.
    topology = import_of(I01, tmp_path)
    events: list[dict[str, Any]] = []
    auto = mesh(I01, topology, tmp_path / "auto", Repair(), on_event=events.append)
    text = "\n".join(str(e.get("text", "")) for e in events if e.get("event") == "log")
    assert "mid-side nodes farther than 0.5 x their edge" in text
    assert "Mesh hand-over verified" in text
    record = auto.result.quality.repair
    assert record is not None and value(record.outcome) in ("repaired", "improved")


def test_a_crash_in_the_finer_re_mesh_costs_that_operator_only(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    job = tmp_path / "job"
    job.mkdir()
    (job / "input.json").write_text(json.dumps(mesh_job()))
    (job / repairing.RECORD).write_text(json.dumps(repairing.record(ENGINE_REPORT, 0)))
    calls: list[str] = []

    def run(module: str, job_dir: Path, *, on_event: Any, stopped: Any = None) -> child.Outcome:
        calls.append(module)
        if len(calls) == 1:
            on_event({"event": "stage", "stage": "repair_remesh"})
            return child.Outcome(returncode=-11)
        (job_dir / repairing.RECORD).write_text(json.dumps(repairing.record(ENGINE_REPORT, 0)))
        return child.Outcome(returncode=0, result={})

    monkeypatch.setattr(child, "run", run)
    events: list[dict[str, Any]] = []
    outcome = meshing._engine(job, Repair(), events.append, lambda: False)
    assert outcome.succeeded and len(calls) == 2
    asked = json.loads((job / "input.json").read_text())
    assert asked["stage_fallbacks"][0]["fallback"] == "without_local_remesh"
    notes = repairing.read_record(job)["notes"]  # type: ignore[index]
    assert "given up, since the mesher stopped in it" in notes[-1]
    # With repair off a crash is the engine's failure, as before.
    calls.clear()
    monkeypatch.setattr(
        child, "run", lambda *a, **k: (calls.append("x"), child.Outcome(returncode=-11))[1]
    )
    assert not meshing._engine(job, OFF, events.append, lambda: False).succeeded
    assert calls == ["x"]


def test_local_sizes_and_repair_together_reach_the_engine(tmp_path: Path) -> None:
    settings = meshing.engine_settings(
        10 * MM,
        2,
        (LocalSize("faces", (3,), 2 * MM, "2 mm"),),
        importing.healing(1.0),
        repair=Repair(),
    )
    allow.check_mesh_job(mesh_job(settings=settings))
