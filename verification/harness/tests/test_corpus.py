# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the engine corpus tier (M20.1a, ADR-213; M20.1b, ADR-241): the corpus is whole,
every file the run takes is the one its manifest records, the tables say what each row did, the
pilot's fetch list pins every model, and the baseline holds a row to what its rules say.

No engine job, no download and no CalculiX run here: `make corpus` and `make pilot` run them.
"""

import hashlib
import json
import subprocess
from types import SimpleNamespace

import pytest

from harness import baseline, corpus, pilot


def test_every_cad_file_of_the_manifest_is_taken_and_is_the_recorded_file():
    manifest = json.loads(corpus.MANIFEST.read_text())
    files = corpus.corpus_files()
    keys = {(g["id"], k) for g in manifest["geometries"] for k in g["files"] if k != "settings"}
    assert {(part, key) for part, key, _ in files} == keys
    recorded = {
        (g["id"], k): f["sha256"] for g in manifest["geometries"] for k, f in g["files"].items()
    }
    for part, key, path in files:
        assert hashlib.sha256(path.read_bytes()).hexdigest() == recorded[(part, key)], path


def test_a_part_list_narrows_the_run():
    files = corpus.corpus_files({"A01", "H03"})
    assert {part for part, _, _ in files} == {"A01", "H03"}
    assert [path.suffix for part, _, path in files if part == "A01"] == [".step", ".brep"]


def test_the_engine_alone_table_says_what_each_row_did():
    rows = [
        corpus.EngineRow(
            part="A01",
            file="A/A01_cube_100.step",
            imported=True,
            bodies=1,
            faces=6,
            import_s=1.7,
            meshed=True,
            element_counts={"C3D10": 28448},
            elements=28448,
            nodes=42857,
            verdict="pass",
            mesh_s=3.1,
        ),
        corpus.EngineRow(
            part="F05", file="F/x.step", import_error="Could not read | file", import_s=1.1
        ),
        corpus.EngineRow(
            part="D04", file="D/y.step", imported=True, bodies=1, meshed=False, mesh_error="no"
        ),
    ]
    text = corpus.engine_table(rows)
    assert (
        "| A01 | A/A01_cube_100.step | ok | 1 | ok | C3D10 28448 | 28448 | 42857 | pass |" in text
    )
    assert "refused: Could not read / file" in text
    assert "| D04 | D/y.step | ok | 1 | failed: no |" in text
    totals = corpus.engine_totals(rows)
    assert totals.startswith("3 files: 2 imported, 1 of 2 meshed (verdicts: pass 1)")


def test_an_engine_message_loses_this_checkout_s_folder():
    message = f"Could not read file '{corpus.CORPUS}/F/F05.step'\nmore"
    assert corpus.first_line(message) == "Could not read file 'F/F05.step'"


def test_the_adapter_takes_the_step_files_of_the_corpus_only():
    files = corpus.adapter_files(None, None)
    assert {path.suffix.lower() for _, _, _, path in files} == {".step"}
    assert len(files) == 55
    assert ("corpus", "A01", "A/A01_cube_100.step", corpus.CORPUS / "A/A01_cube_100.step") in files


def adapter_row(**changes):
    row = corpus.Row(
        set="corpus",
        part="A01",
        file="A/A01_cube_100.step",
        imported=corpus.Stage("ok", seconds=1.5),
        bodies=1,
        faces=6,
        edges=12,
        prepared=corpus.Stage("ok", seconds=2.0),
        prepared_counts=[1, 6, 12],
        meshed=corpus.Stage("ok", seconds=3.0),
        elements=31716,
        nodes=45000,
        verdict="pass",
        failed_elements=0,
        warned_elements=0,
    )
    for name, value in changes.items():
        setattr(row, name, value)
    return row


def test_the_adapter_table_has_the_exit_s_columns():
    rows = [
        adapter_row(),
        adapter_row(
            part="D04",
            file="D/D04.step",
            imported=corpus.Stage("refused: open_sheet", seconds=1.2),
            prepared=None,
            meshed=None,
            bodies=None,
            elements=None,
            verdict="",
        ),
    ]
    text = corpus.table(rows, {"A/A01_cube_100.step": "yes, 9 s"})
    assert text.splitlines()[0] == (
        "| Part | File | Import | Bodies / faces | Preparation | Mesh | Elements "
        "| Verdict (failed / warned) | Time s | Light lane |"
    )
    first = "| A01 | A/A01_cube_100.step | ok | 1 / 6 | ok | ok | 31,716 | pass (0 / 0) | 6.5 "
    assert first in text
    assert "| yes, 9 s |" in text
    assert "| D04 | D/D04.step | refused: open_sheet |  |  |  |  |  | 1.2 |  |" in text
    assert corpus.totals(rows).startswith("2 files: 1 imported, 1 prepared, 1 meshed")
    again = corpus.row_from(json.loads(json.dumps(corpus.asdict(rows[0]))))
    assert again == rows[0]


def test_an_exception_becomes_the_stage_its_job_names():
    from clearfea_worker.geometry.importer import ImportFailure
    from clearfea_worker.meshing.mesher import MeshFailure
    from clearfea_worker.prep import allow, child, importing

    assert corpus.outcome_of(ImportFailure("not_step", "No.")).outcome == "refused: not_step"
    assert corpus.outcome_of(importing.PlatformFault("handover_mismatch", "x")).outcome == (
        "fault: handover_mismatch"
    )
    failure = MeshFailure("platform_fault", "engine_crashed", "x")
    assert corpus.outcome_of(failure).outcome == "fault: engine_crashed"
    failure = MeshFailure("user_fault", "mesh_too_large", "Too many.")
    assert corpus.outcome_of(failure).outcome == "refused: mesh_too_large"
    assert corpus.outcome_of(child.Stopped()).outcome == "time limit"
    assert corpus.outcome_of(allow.Refused("held")).outcome == "fault: held_back"
    assert corpus.outcome_of(ValueError("x")).outcome == "error: ValueError"


def test_the_pilot_fetch_list_pins_every_model():
    listed = pilot.fetch_list()
    repos = {r["name"]: r for r in listed["repos"]}
    models = pilot.models()
    assert len(models) == 62
    assert len({m.id for m in models}) == 62
    for model in models:
        assert model.repo in repos, model.id
        assert len(model.sha256) == 64 and int(model.sha256, 16) >= 0, model.id
        assert 0 < model.size <= pilot.MAX_BYTES, model.id
        assert (model.zip_member is None) == (model.zip_sha256 is None), model.id
    for repo in repos.values():
        assert len(repo["sha"]) == 40, repo["name"]
        for _, kind in repo["license_files"]:
            assert kind in ("MIT", "Apache-2.0", "BSD-3-Clause", "CC-BY-3.0")
    # The FreeCAD library is the one source that asks for attribution, and the only one of tier 2.
    assert {r["name"] for r in repos.values() if r["tier"] == 2} == {"FreeCAD/FreeCAD-library"}


def test_a_licence_text_is_read_for_what_it_grants():
    mit = f"Copyright (c) 2024 X\n\n{pilot.MIT_GRANT} of this software\n{pilot.MIT_WARRANTY}"
    assert pilot.licence_problem("LICENSE", mit, "MIT") is None
    assert pilot.licence_problem("LICENSE", "All rights reserved", "MIT") is not None
    cc = (
        "The assets are licensed under the Creative Commons Attribution 3.0 Unported license "
        "(SPDX identifier: CC-BY-3.0)."
    )
    assert pilot.licence_problem("LICENSE-Assets", cc, "CC-BY-3.0") is None
    sa = cc.replace("Attribution 3.0", "Attribution-ShareAlike 3.0")
    assert pilot.licence_problem("LICENSE-Assets", sa, "CC-BY-3.0") is not None


def test_the_quick_check_picks_its_solver_as_the_engine_s_pilot_did():
    assert pilot.solver_plan(50_000, {"C3D10": 30_000}) == [None, "ITERATIVE"]
    # A large solid deck of tetrahedra is over the direct solver's memory estimate.
    assert pilot.solver_plan(390_000, {"C3D10": 270_000}) == ["ITERATIVE", None]
    assert pilot.solver_plan(200_000, {"C3D20R": 40_000}) == ["ITERATIVE", None]
    assert pilot.no_answer({"status": "timeout", "exit": None, "errors": []})
    assert pilot.no_answer({"status": "ran", "exit": -9, "errors": []})
    assert not pilot.no_answer({"status": "ran", "exit": 1, "errors": ["*ERROR x"]})


def test_the_pilot_figure_counts_solvable_models_by_category():
    rows = [
        pilot.EngineModel("a", "bracket", True, True, "warn", 10, 20, True, True, True),
        pilot.EngineModel("b", "bracket", True, False, why="mesh: no"),
        pilot.EngineModel("c", "casting", True, True, "pass", 10, 20, True, True, True),
    ]
    figure = pilot.figure(rows)
    assert figure["solvable"] == 2 and figure["models"] == 3
    assert figure["by_category"] == {"bracket": "1 of 2", "casting": "1 of 1"}
    assert pilot.summary_line(figure).startswith("2 of 3 models solvable (66.7 %)")
    assert "| b | bracket | yes | no |" in pilot.engine_table(rows)


def worse_better(now, was):
    return baseline.compare_row("k", baseline.record(now), baseline.record(was))


def test_a_row_like_its_baseline_holds():
    assert worse_better(adapter_row(), adapter_row()) == ([], [])
    # Element counts move inside the band; time inside the factor and the allowance.
    row = adapter_row(elements=33000, meshed=corpus.Stage("ok", seconds=60.0))
    assert worse_better(row, adapter_row()) == ([], [])


@pytest.mark.parametrize(
    ("changes", "finding"),
    [
        ({"meshed": corpus.Stage("fault: engine_crashed")}, "mesh fault: engine_crashed, was ok"),
        ({"prepared": corpus.Stage("differs from the import")}, "preparation differs"),
        ({"faces": 7}, "at import faces 7 (was 6)"),
        ({"elements": 40000}, "40,000 elements, was 31,716"),
        ({"verdict": "warn"}, "verdict warn, was pass"),
        ({"meshed": corpus.Stage("ok", seconds=200.0)}, "s, was 6 s"),
    ],
)
def test_a_row_worse_than_its_baseline_fails(changes, finding):
    worse, better = worse_better(adapter_row(**changes), adapter_row())
    assert len(worse) == 1 and finding in worse[0], worse
    assert better == []


def test_a_refusal_for_another_cause_fails_and_a_better_row_is_listed():
    refused = adapter_row(imported=corpus.Stage("refused: step_unreadable"), prepared=None)
    other = adapter_row(imported=corpus.Stage("refused: not_step"), prepared=None)
    assert worse_better(other, refused)[0] == [
        "k: import refused: not_step, was refused: step_unreadable"
    ]
    failed = adapter_row(meshed=corpus.Stage("refused: mesh_too_large"), verdict="")
    assert worse_better(adapter_row(), failed) == ([], ["k: mesh ok, was refused: mesh_too_large"])
    assert worse_better(adapter_row(), adapter_row(verdict="warn")) == (
        [],
        ["k: verdict pass, was warn"],
    )


def test_the_light_lane_and_the_rows_of_a_whole_run_are_held():
    now, was = baseline.record(adapter_row()), baseline.record(adapter_row())
    was["light"], now["light"] = "yes, 12 s", "no: mesh fault: engine_crashed"
    assert "in the light lane no: mesh" in baseline.compare_row("k", now, was)[0][0]
    worse, _ = baseline.compare_section({}, {"k": was}, whole=True)
    assert worse == ["k: in the baseline, not in this run"]
    assert baseline.compare_section({}, {"k": was}, whole=False) == ([], [])
    assert baseline.compare_section({"k": now | {"light": None}}, {}, whole=True)[0] == [
        "k: not in the baseline"
    ]


def test_a_light_cell_says_whether_the_part_finishes_there():
    full = adapter_row()
    assert baseline.light_cell(full, adapter_row(meshed=corpus.Stage("ok", seconds=20.0))) == (
        "yes, 24 s"
    )
    stopped = adapter_row(meshed=corpus.Stage("time limit"))
    assert baseline.light_cell(full, stopped) == "no: mesh time limit"
    assert baseline.light_cell(full, None) == "not run"


def test_the_engine_alone_figure_may_move_by_its_allowance():
    def figure(solvable):
        return {"figure": {"solvable": solvable}, "models": {}}

    assert baseline.compare_figure(figure(46), figure(48))[0] == []
    assert baseline.compare_figure(figure(45), figure(48))[0] == [
        "pilot figure (engine alone): 45 solvable, was 48"
    ]
    # A rise is listed beside it, never held: the engine alone is threaded.
    assert baseline.compare_figure(figure(49), figure(48))[1] == []
    assert baseline.compare_figure(figure(49), figure(48))[2] != []


def test_a_pass_stopped_part_way_is_worse_and_never_written(tmp_path):
    row = json.loads(json.dumps(baseline.record(adapter_row())))
    whole = {"kind": "adapter", "set": "corpus", "narrowed": False, "summary": "s"}
    rows = [json.loads(json.dumps(corpus.asdict(adapter_row())))]
    full, light = tmp_path / "full", tmp_path / "light"
    full.mkdir()
    (full / "results.json").write_text(json.dumps(whole | {"finished": True, "rows": rows}))
    file = tmp_path / "baseline.json"
    file.write_text(json.dumps({"corpus": {"A/A01_cube_100.step": row}}))
    assert baseline.main([str(full), "--baseline", str(file)]) == 0
    assert baseline.stopped({"finished": True, "rows": []}, "x") is None
    assert baseline.stopped({"rows": []}, "x") is None
    # The light pass left nothing (killed before its first row was written).
    args = [str(full), "--light", str(light), "--baseline", str(file)]
    assert baseline.main(args) == 1
    assert baseline.main([*args, "--write"]) == 2
    light.mkdir()
    (light / "results.json").write_text(
        json.dumps(whole | {"finished": False, "files": 55, "rows": []})
    )
    assert "stopped after 0 of 55 files" in baseline.stopped(baseline.load(light), "light")
    assert baseline.main(args) == 1
    # The folders may stand on both sides of --light, as the documents write the command.
    assert baseline.main(["--light", str(light), str(full), "--baseline", str(file)]) == 1


def test_a_better_row_fails_until_the_baseline_is_written_again(tmp_path):
    """A part that was fixed and not recorded could fall back to its old failure unseen."""
    refused = adapter_row(meshed=corpus.Stage("refused: mesh_too_large"), elements=None, verdict="")
    was = json.loads(json.dumps(baseline.record(refused)))
    whole = {"kind": "adapter", "set": "corpus", "narrowed": False, "summary": "s"}
    rows = [json.loads(json.dumps(corpus.asdict(adapter_row())))]
    full = tmp_path / "full"
    full.mkdir()
    (full / "results.json").write_text(json.dumps(whole | {"finished": True, "rows": rows}))
    file = tmp_path / "baseline.json"
    file.write_text(json.dumps({"corpus": {"A/A01_cube_100.step": was}}))
    assert baseline.main([str(full), "--baseline", str(file)]) == 1
    assert baseline.main([str(full), "--baseline", str(file), "--write"]) == 0
    assert baseline.main([str(full), "--baseline", str(file)]) == 0


# ---- the pilot share through ClearFEA's deck generator (M20.12) ----------------------------------


def check_topology(**changes):
    topology = {
        "bodies": [{"tag": 1}, {"tag": 2}],
        "faces": [
            {"tag": 1, "bbox": [0, 0, 0.0, 1, 1, 0.0]},  # the floor, wholly in the band
            {"tag": 2, "bbox": [0, 0, 0.0, 1, 0, 1.0]},  # a wall, reaching into it
            {"tag": 3, "bbox": [0, 0, 1.0, 1, 1, 1.0]},
        ],
        "bonds": [{"faces": [5, 3], "bodies": [1, 2]}],
        "bondTolerance": 1e-4,
    }
    return topology | changes


def test_the_check_holds_the_lowest_faces_weighs_the_model_and_ties_its_bonds():
    from clearfea_worker.spec.simulation_schema import SimulationSpec

    spec = corpus.check_setup(check_topology())
    SimulationSpec.model_validate(spec)
    assert spec["supports"][0]["faces"] == [1]
    assert [b["tag"] for b in spec["bodies"]] == [1, 2]
    assert spec["loads"][0]["type"] == "gravity" and spec["loads"][0]["z"]["value"] == -1
    assert spec["bonds"] == [{"faces": [3, 5], "status": "detected"}]
    assert spec["bondDetection"]["tolerance"] == {"value": 1e-4, "unit": "m"}
    assert spec["solver"] == corpus.SOLVER
    # Where no face lies wholly in the lowest 2 %, every face reaching into it is held.
    curved = check_topology(
        faces=[{"tag": 7, "bbox": [0, 0, 0, 1, 1, 0.5]}, {"tag": 8, "bbox": [0, 0, 0.4, 1, 1, 1]}]
    )
    assert corpus.check_setup(curved)["supports"][0]["faces"] == [7]
    single = corpus.check_setup(check_topology(bonds=[]))
    assert "bonds" not in single and "bondDetection" not in single


def test_calculix_s_answer_is_read_for_errors_and_its_displacements(tmp_path):
    assert corpus.ccx_answer(tmp_path, "*ERROR in e_c3d: nonpositive jacobian", 0, 1.0).startswith(
        "*ERROR in e_c3d"
    )
    assert corpus.ccx_answer(tmp_path, "", 0, 1.0) == "no displacements in the results file"
    assert corpus.ccx_answer(tmp_path, "", -9, 1.0).startswith("exit code -9")


def pilot_row(solved, **changes):
    return adapter_row(set="pilot", part="m", file="m.step", solved=solved, **changes)


def test_a_pilot_row_keeps_its_solve_and_the_table_counts_the_share():
    rows = [
        pilot_row(corpus.Stage("ok", "45,000 nodes, SPOOLES", seconds=20.0)),
        pilot_row(corpus.Stage("refused: over the node cap", "500,000 nodes", seconds=1.0)),
    ]
    text = corpus.table(rows)
    assert "| Deck solved | Time s |" in text.splitlines()[0]
    # The row's time is the jobs' (6.5 s), the solve's its own: the baseline's time rule holds the
    # jobs alone, as before the stage.
    assert "| ok, 20 s | 6.5 |" in text
    assert "| refused: over the node cap, 1 s (500,000 nodes) |" in text
    assert rows[0].seconds == adapter_row().seconds == 6.5
    assert baseline.record(rows[0])["seconds"] == 6.5
    assert "1 solved by CalculiX from ClearFEA's deck generator" in corpus.totals(rows)
    assert baseline.record(rows[0])["solve"] == "ok"
    assert "solve" not in baseline.record(adapter_row())
    again = corpus.row_from(json.loads(json.dumps(corpus.asdict(rows[0]))))
    assert again == rows[0]


def test_a_pilot_solve_is_held_and_its_time_limit_only_listed():
    def findings(now, was):
        return worse_better(pilot_row(corpus.Stage(now)), pilot_row(corpus.Stage(was)))

    assert findings("ok", "ok") == ([], [])
    assert findings("fault: calculix", "ok") == (["k: deck fault: calculix, was solved"], [])
    assert findings("ok", "refused: setup_invalid") == (
        [],
        ["k: deck solved, was refused: setup_invalid"],
    )
    assert findings("fault: calculix", "refused: setup_invalid")[0] == [
        "k: deck fault: calculix, was refused: setup_invalid"
    ]
    # At the time limit on one side and near it on the other: listed, not held.
    near = pilot_row(corpus.Stage("ok", seconds=250.0))
    assert worse_better(pilot_row(corpus.Stage("time limit", seconds=601.0)), near) == ([], [])
    records = {"k": baseline.record(pilot_row(corpus.Stage("time limit", seconds=601.0)))}
    section = {"k": baseline.record(near)}
    assert baseline.solve_notes(records, section) == [
        "k: deck time limit this run, ok in the baseline"
    ]
    # A quick solve that now reaches the limit is held (the second read of M20.12).
    assert findings("time limit", "ok") == (["k: deck time limit, was solved"], [])
    # A baseline written before the stage holds nothing of it.
    assert worse_better(pilot_row(corpus.Stage("ok")), adapter_row()) == ([], [])


def test_a_quick_solve_that_now_reaches_the_time_limit_is_held():
    # The baseline solved this deck in 12 s; the run reaches 300 s twice. Nothing near the
    # runner's clock: held, as the families hold such a change unless the other side took two
    # thirds of the limit or more (ADR-263).
    was = pilot_row(corpus.Stage("ok", "40,000 nodes, SPOOLES", seconds=12.0))
    now = pilot_row(corpus.Stage("time limit", "CalculiX did not finish", seconds=601.0))
    assert worse_better(now, was) == (["k: deck time limit, was solved"], [])


def test_a_crash_then_a_time_limit_is_a_fault(tmp_path, monkeypatch):
    # The first solver ends without an answer and without *ERROR (a crash, exit -11); the other
    # reaches the limit. A fault, never a time limit, which the baseline may only list.
    (tmp_path / "check.json").write_text(
        json.dumps(
            {
                "nodes": 40000,
                "diagonal": 1.0,
                "solvers": ["spooles", "iterative_cholesky"],
                "names": ["SPOOLES", "ITERATIVE CHOLESKY"],
                "setup": {},
            }
        )
    )
    (tmp_path / "job.inp").write_text("*HEADING\n")
    import clearfea_worker.deck as deck
    import clearfea_worker.meshing.volume as volume
    import clearfea_worker.spec.simulation_schema as schema

    monkeypatch.setattr(deck, "generate_deck", lambda spec, mesh: "*HEADING\n")
    monkeypatch.setattr(volume, "read_volume_mesh", lambda path: None)
    monkeypatch.setattr(schema.SimulationSpec, "model_validate", classmethod(lambda c, d: d))
    monkeypatch.setattr(corpus, "find_ccx", lambda: "ccx")
    calls = []

    def run(*args, **kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return SimpleNamespace(returncode=-11, stdout="", stderr="Segmentation fault")
        raise subprocess.TimeoutExpired("ccx", kwargs["timeout"])

    monkeypatch.setattr(corpus.subprocess, "run", run)
    stage = corpus.solve_check_deck(tmp_path, 300.0)
    assert stage.outcome == "fault: calculix", stage
    assert "exit code -11" in stage.message and "did not finish" in stage.message


def test_a_pilot_run_without_its_solve_stage_is_worse():
    # --no-solve (or a workflow that drops the stage): every pilot row's solve is None and the
    # whole share would be gone without a finding.
    was = pilot_row(corpus.Stage("ok", "40,000 nodes, SPOOLES", seconds=12.0))
    now = pilot_row(None)
    assert worse_better(now, was) == (["k: deck not solved in this run, was ok"], [])
    # A model whose mesh is not made has no deck: said by the mesh's own finding.
    unmeshed = pilot_row(None, meshed=corpus.Stage("time limit"), elements=None, verdict="")
    assert worse_better(unmeshed, was)[0] == ["k: mesh time limit, was ok"]
