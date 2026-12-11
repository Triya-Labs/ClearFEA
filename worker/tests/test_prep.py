# SPDX-License-Identifier: AGPL-3.0-or-later
"""The adapter (M20.2a, ADR-215): the allow-list, the hand-over check, fingerprints and names,
units, the child processes, the radius of a face, and a tampered hand-over failing the job.

The import's results on every verification case and example are compared with Gmsh's own import
in test_import_through_the_engine.py.
"""

import json
import textwrap
import threading
from pathlib import Path
from typing import Any

import pytest

from clearfea_worker.geometry.step_units import Detection
from clearfea_worker.jobs import JobContext, JobFailure, engine_events
from clearfea_worker.prep import allow, child, handover, importing
from clearfea_worker.prep.fingerprint import body_names, fingerprints
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.units import to_si

from .step_models import block_with_hole, rounded_post, two_blocks

MM = 1e-3


def geometry_job(**changes: Any) -> dict[str, Any]:
    document: dict[str, Any] = {
        "source_path": "/job/model.step",
        "filename": "model.step",
        "healing": importing.healing(1.0),
        "out_dir": "/job/out",
        "threads": 1,
        "operations": [],
    }
    document.update(changes)
    return document


# ---- the allow-list of SPEC 4.12 ------------------------------------------------------------


def test_the_import_the_adapter_writes_is_allowed() -> None:
    allow.check_geometry_job(geometry_job())


@pytest.mark.parametrize(
    ("filename", "arrives"),
    [
        ("part.stl", "Phase 2"),
        ("part.obj", "Phase 2"),
        ("part.iges", "Phase 1"),
        ("a.brep", "Phase 1"),
    ],
)
def test_held_back_inputs_are_refused_with_the_block_they_arrive_with(
    filename: str, arrives: str
) -> None:
    with pytest.raises(allow.Refused) as refused:
        allow.check_geometry_job(geometry_job(filename=filename))
    assert refused.value.held is not None
    assert arrives in refused.value.message


@pytest.mark.parametrize(
    ("kind", "held"),
    [("wrap", "faceted"), ("midsurface", "shell"), ("connections", "fasteners")],
)
def test_held_back_steps_are_refused(kind: str, held: str) -> None:
    with pytest.raises(allow.Refused) as refused:
        allow.check_geometry_job(geometry_job(operations=[{"kind": kind}]))
    assert refused.value.held == allow.HELD_BACK[held]


def test_large_assembly_instancing_and_other_routes_are_refused() -> None:
    for healing in (
        {**importing.healing(1.0), "large_assembly": "auto"},
        {**importing.healing(1.0), "large_assembly": "on"},
    ):
        with pytest.raises(allow.Refused) as refused:
            allow.check_geometry_job(geometry_job(healing=healing))
        assert refused.value.held == allow.HELD_BACK["instancing"]
    with pytest.raises(allow.Refused):
        allow.check_geometry_job(geometry_job(healing={**importing.healing(1.0), "kernel": "gmsh"}))
    with pytest.raises(allow.Refused):
        allow.check_geometry_job(geometry_job(operations=[{"kind": "defeature"}]))
    with pytest.raises(allow.Refused):
        allow.check_geometry_job(geometry_job(wrap={"on": True}))


def test_every_held_back_row_of_the_specification_is_listed() -> None:
    names = " ".join(h.name for h in allow.HELD_BACK.values())
    for row in ("STL", "Inflation", "Shell", "fastener", "instancing", "IGES"):
        assert row in names


# ---- units -----------------------------------------------------------------------------------


def detection(unit_found: bool, reading_factor: float) -> Detection:
    return Detection(None, (object(),) if unit_found else (), None, reading_factor)  # type: ignore[arg-type]


def test_the_engine_is_asked_for_metres_at_the_confirmed_scaling() -> None:
    # A file that declares a unit: the kernel reads it in that unit, as Gmsh did.
    assert importing.engine_scale(detection(True, 0.001), 1.0) == 1.0
    assert importing.engine_scale(detection(True, 0.0254), 1 / 25.4) == pytest.approx(1 / 25.4)
    # A file that declares none: Gmsh read it in metres, the kernel reads it in millimetres.
    undeclared = importing.engine_scale(detection(False, 1.0), 1.0)
    assert undeclared == pytest.approx(1.0 / to_si(1.0, "mm", "length"))
    assert importing.healing(2.0)["target_unit"] == "m"
    assert importing.healing(2.0)["scale_factor"] == 2.0


def test_nothing_is_healed_merged_or_instanced() -> None:
    settings = importing.healing(1.0)
    for key in (
        "enabled",
        "fix_degenerated",
        "fix_small_edges",
        "fix_small_faces",
        "sew_faces",
        "make_solids",
        "remove_duplicates",
        "conformal_assembly",
    ):
        assert settings[key] is False, key
    assert settings["kernel"] == "ocp" and settings["large_assembly"] == "off"


# ---- the hand-over check -----------------------------------------------------------------------


def rows() -> dict[str, list[dict[str, Any]]]:
    return {
        "bodies": [
            {
                "tag": 1,
                "volume": 2.0,
                "centroid": [0.5, 0, 0],
                "face_tags": [1, 2],
                "edge_tags": [1],
            }
        ],
        "faces": [
            {
                "tag": t,
                "type": "Plane",
                "area": 1.0,
                "centroid": [t, 0, 0],
                "body_tags": [1],
                "edge_tags": [1],
            }
            for t in (1, 2)
        ],
        "edges": [
            {
                "tag": 1,
                "type": "Line",
                "length": 1.0,
                "centroid": [0, 0, 0],
                "face_tags": [1, 2],
                "vertex_tags": [1, 2],
            }
        ],
        "vertices": [
            {"tag": 1, "xyz": [0, 0, 0], "edge_tags": [1]},
            {"tag": 2, "xyz": [1, 0, 0], "edge_tags": [1]},
        ],
    }


def test_a_report_that_describes_the_model_is_verified() -> None:
    assert handover.mismatches(rows(), rows(), 1.0) == []
    near = rows()
    near["faces"][0]["area"] *= 1 + 0.5e-9
    near["edges"][0]["centroid"] = [0.5e-9, 0, 0]
    assert handover.mismatches(rows(), near, 1.0) == []


@pytest.mark.parametrize(
    ("change", "says"),
    [
        (lambda r: r["bodies"][0].update(volume=2.0 * (1 + 2e-9)), "body 1: volume"),
        (lambda r: r["faces"][1].update(centroid=[2, 2e-9, 0]), "face 2: centre"),
        (lambda r: r["edges"][0].update(length=1.1), "edge 1: length"),
        (lambda r: r["edges"][0].update(type="Circle"), "edge 1: type"),
        (lambda r: r["faces"][0].update(body_tags=[2]), "face 1: body_tags"),
        (lambda r: r["vertices"].pop(), "vertices: the report has 2, the model 1"),
        (lambda r: r["vertices"][0].update(xyz=[0, 0, 1e-6]), "vertex 1: centre"),
    ],
)
def test_a_report_that_differs_from_the_model_is_not(change: Any, says: str) -> None:
    model = rows()
    change(model)
    found = handover.mismatches(rows(), model, 1.0)
    assert len(found) == 1 and found[0].startswith(says), found


# ---- fingerprints and names ------------------------------------------------------------------


def test_fingerprints_carry_centre_size_type_and_neighbours() -> None:
    report = rows()
    report["faces"].append(
        {
            "tag": 3,
            "type": "Cylinder",
            "area": 3.0,
            "centroid": [9, 9, 9],
            "body_tags": [1],
            "edge_tags": [7],
        }
    )
    report["bodies"].append(
        {"tag": 2, "volume": 1.0, "centroid": [5, 0, 0], "face_tags": [3], "edge_tags": [7]}
    )
    report["interfaces"] = [{"kind": "contact", "body_a": 1, "body_b": 2}]
    prints = fingerprints(report)
    assert prints["bodies"][1].model_dump() == {
        "centre": [0.5, 0, 0],
        "size": 2.0,
        "type": "solid",
        "neighbours": [2],
    }
    assert prints["faces"][1].neighbours == [2] and prints["faces"][3].neighbours == []
    assert prints["faces"][3].type == "Cylinder" and prints["faces"][3].size == 3.0
    assert prints["edges"][1].neighbours == []


def test_names_from_the_engine_follow_the_workbench_rules() -> None:
    bodies = [
        {"tag": 1, "name": "Body 1"},
        {"tag": 2, "name": "Lug"},
        {"tag": 3, "name": "Lug (2)"},
        {"tag": 4, "name": "Pad " + "x" * 200},
    ]
    assert body_names(bodies) == {1: None, 2: "Lug", 3: "Lug (2)", 4: "Pad " + "x" * 116}


# ---- the child processes ---------------------------------------------------------------------


@pytest.fixture
def code(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A folder apart from the job folder, on the children's module path, for fake workers."""
    folder = tmp_path / "code"
    folder.mkdir()
    monkeypatch.setenv("PYTHONPATH", str(folder))
    return folder


def fake_worker(folder: Path, body: str) -> None:
    (folder / "fake_worker.py").write_text(
        "import json, sys, time\n"
        "def emit(event, **p):\n"
        "    p['event'] = event\n"
        "    print(json.dumps(p), flush=True)\n" + textwrap.dedent(body)
    )


def test_a_child_s_lines_become_events(tmp_path: Path, code: Path) -> None:
    fake_worker(
        code,
        """
        emit("progress", progress=5, phase="import", message="Importing")
        print("a line that is not JSON", flush=True)
        emit("log", level="warning", text="careful")
        emit("result", stats={"bodies": 1})
        """,
    )
    seen: list[dict[str, Any]] = []
    outcome = child.run("fake_worker", tmp_path, on_event=seen.append)
    assert outcome.succeeded and outcome.result is not None
    assert outcome.result["stats"] == {"bodies": 1}
    assert [e["event"] for e in seen] == ["progress", "log", "log", "result"]
    assert seen[1]["text"] == "a line that is not JSON"


def test_a_child_that_fails_or_dies_has_not_succeeded(tmp_path: Path, code: Path) -> None:
    fake_worker(code, 'emit("error", error="KernelError: nothing transferred")\nsys.exit(2)\n')
    outcome = child.run("fake_worker", tmp_path, on_event=lambda e: None)
    assert not outcome.succeeded and outcome.returncode == 2
    assert isinstance(importing._engine_failure(outcome), importing.ImportFailure)
    fake_worker(code, "import os\nos._exit(9)\n")
    outcome = child.run("fake_worker", tmp_path, on_event=lambda e: None)
    failure = importing._engine_failure(outcome)
    assert isinstance(failure, importing.PlatformFault) and failure.cause == "engine_crashed"
    fake_worker(code, 'emit("error", error="HandoffError: face 3")\nsys.exit(2)\n')
    outcome = child.run("fake_worker", tmp_path, on_event=lambda e: None)
    failure = importing._engine_failure(outcome)
    assert isinstance(failure, importing.PlatformFault) and failure.cause == "handover_mismatch"


def test_a_child_is_killed_when_the_job_is_stopped(tmp_path: Path, code: Path) -> None:
    fake_worker(code, 'emit("progress", progress=1, phase="import")\ntime.sleep(60)\n')
    stop = threading.Event()
    with pytest.raises(child.Stopped):
        child.run("fake_worker", tmp_path, on_event=lambda e: stop.set(), stopped=stop.is_set)


def test_a_child_never_takes_code_from_the_job_folder(tmp_path: Path) -> None:
    """The job folder holds what the user sent; the children run with -P, so a module written
    there is never imported, even under the name the child asks for."""
    job = tmp_path / "job"
    job.mkdir()
    fake_worker(job, 'emit("result", stats={"bodies": 1})\n')
    outcome = child.run("fake_worker", job, on_event=lambda e: None)
    assert not outcome.succeeded
    assert "No module named fake_worker" in outcome.stderr


def test_the_engine_s_lines_become_the_job_s_stage_and_log() -> None:
    context = JobContext()
    on_event = engine_events(context)
    on_event({"event": "progress", "progress": 35, "phase": "topology", "message": "Analysing"})
    assert context.stage == "analysing"
    on_event({"event": "log", "level": "warning", "text": "Small features"})
    on_event({"event": "stage", "stage": "display_tessellation"})
    assert context.take_log() == "[ 35.0 %] Analysing\nwarning: Small features\n"


# ---- through the engine ----------------------------------------------------------------------


def test_faces_carry_their_radius(tmp_path: Path) -> None:
    importing.import_geometry(rounded_post(tmp_path / "post.step"), tmp_path / "out", None)
    topo = Topology.model_validate(json.loads((tmp_path / "out" / "topology.json").read_text()))
    radii = sorted((f.gmsh_type, f.radius) for f in topo.faces if f.radius is not None)
    assert [kind for kind, _ in radii] == ["Cylinder", "Sphere", "Torus"]
    assert [r for _, r in radii] == pytest.approx([20 * MM, 5 * MM, 3 * MM], rel=1e-9)
    assert all(f.radius is None for f in topo.faces if f.gmsh_type == "Plane")


def test_the_import_writes_the_kernel_it_read_the_file_with(tmp_path: Path) -> None:
    output = importing.import_geometry(block_with_hole(tmp_path / "b.step"), tmp_path / "out", None)
    document = json.loads(output.topology_path.read_text())
    assert set(document["software"]["kernel"]) == {"ocp", "occt"}
    assert document["software"]["kernel"]["occt"].startswith("8.")
    face = document["faces"][0]
    assert set(face["fingerprint"]) == {"centre", "size", "type", "neighbours"}
    assert "radius" not in next(f for f in document["faces"] if f["gmshType"] == "Plane")


def test_a_tampered_hand_over_fails_the_job_as_a_platform_fault(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The engine's report is changed between the engine and ClearFEA's check: one face's area
    by two parts in a billion, past the 1e-9 of SPEC 3.6."""
    real = importing.run_engine

    def tampered(job_dir: Path, *args: Any, **kwargs: Any) -> dict[str, Any]:
        result = real(job_dir, *args, **kwargs)
        report_path = job_dir / "out" / "topology.json"
        report = json.loads(report_path.read_text())
        report["faces"][2]["area"] *= 1 + 2e-9
        report_path.write_text(json.dumps(report))
        return result

    monkeypatch.setattr(importing, "run_engine", tampered)
    with pytest.raises(importing.PlatformFault) as fault:
        importing.import_geometry(two_blocks(tmp_path / "pair.step"), tmp_path / "out", None)
    assert fault.value.cause == "handover_mismatch"
    assert "face 3: area" in fault.value.message
    assert not (tmp_path / "out" / "topology.json").exists()


def test_a_platform_fault_of_the_adapter_fails_the_import_job_as_one(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from clearfea_worker import jobs

    def fault(*args: Any, **kwargs: Any) -> Any:
        raise importing.PlatformFault("handover_mismatch", "The report does not describe it.")

    class Files:
        workdir = tmp_path

        def download(self, name: str) -> Path:
            return tmp_path / name

    class Job:
        params = {"confirmedUnit": None}

    context = JobContext()
    context.files = Files()  # type: ignore[assignment]
    monkeypatch.setattr(importing, "import_geometry", fault)
    with pytest.raises(JobFailure) as failure:
        jobs.run_import(Job(), context)  # type: ignore[arg-type]
    assert (failure.value.category, failure.value.cause) == ("platform_fault", "handover_mismatch")
