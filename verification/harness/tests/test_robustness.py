# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the baselines of the generated part families and of the files from outside the
project (M20.20, ADR-263): what a baseline keeps of a row, what fails a row against it, what is
listed and not held, how rows are written again, and the committed files themselves.

No part is put through a job here: `python -m harness.families` runs them, and the phase-end
job holds the run to the baselines with `python -m harness.robustness`.
"""

import json
from dataclasses import asdict
from pathlib import Path

import pytest
import yaml

from external import fetch
from families import generate
from harness import families, robustness
from harness.corpus import Stage

LIMITS = {"import": 120.0, "prepare": 120.0, "mesh": 300.0, "repair": 300.0}
WORKFLOW = Path(__file__).resolve().parents[3] / ".github" / "workflows" / "phase-end.yml"


def row(**changes: object) -> families.Row:
    """A block that imported and meshed as expected."""
    made = families.Row(
        id="wall-plate-0.1",
        family="wall",
        sweep="plate",
        step="0.1",
        expected="meshed",
        sha256="ab" * 32,
        imported=Stage("ok", seconds=4.0),
        bodies=1,
        faces=6,
        edges=12,
        meshed=Stage("ok", seconds=6.0),
        elements=7_000,
        nodes=12_000,
        verdict="pass",
        failed_elements=0,
        warned_elements=0,
        blocked=[],
        did="meshed, pass",
        judged=families.AS_EXPECTED,
    )
    for name, value in changes.items():
        setattr(made, name, value)
    return made


def kept(**changes: object) -> dict:
    return robustness.record(row(**changes))


def refused(cause: str = "sharp_tip", judged: str = families.AS_EXPECTED, **more: object) -> dict:
    """A part the import refuses: nothing after the import ran."""
    return kept(
        imported=Stage(f"refused: {cause}", seconds=2.0),
        meshed=None,
        elements=None,
        verdict="",
        bodies=None,
        faces=None,
        edges=None,
        did=f"import refused: {cause}",
        judged=judged,
        **more,
    )


def stopped(stage: str = "mesh", seconds: float = 300.2) -> dict:
    """A part whose mesh (or import) passed its time limit."""
    if stage == "import":
        return kept(
            imported=Stage("time limit", seconds=seconds),
            meshed=None,
            elements=None,
            verdict="",
            did="import time limit",
            judged=families.NOT,
        )
    return kept(
        meshed=Stage("time limit", seconds=seconds),
        elements=None,
        verdict="",
        did="mesh time limit",
        judged=families.NOT,
    )


def findings(now: dict, was: dict | None) -> tuple[list[str], list[str], list[str]]:
    return robustness.compare_row(now, was, LIMITS)


# ---- the record ----------------------------------------------------------------------------------


def test_a_row_s_record_keeps_how_it_ended_and_leaves_out_what_it_does_not_have():
    assert kept() == {
        "id": "wall-plate-0.1",
        "family": "wall",
        "sweep": "plate",
        "sha256": "ab" * 32,
        "expected": "meshed",
        "outcome": "meshed, pass",
        "judged": "as expected",
        "import": "ok",
        "mesh": "ok",
        "bodies": 1,
        "faces": 6,
        "edges": 12,
        "elements": 7_000,
        "verdict": "pass",
        "failed_elements": 0,
        "warned_elements": 0,
        "import_seconds": 4.0,
        "mesh_seconds": 6.0,
        "seconds": 10.0,
    }
    assert "mesh" not in refused() and "elements" not in refused() and "bodies" not in refused()


def test_a_record_names_the_steps_the_second_mesh_and_what_the_check_blocks_on():
    again = {"holds": True, "why": "", "off": {}, "automatic": {"elements": 1}, "seconds": 9.0}
    made = kept(prepared=Stage("ok", seconds=3.0), repaired=again, blocked=["invalid_shape"])
    assert made["prepare"] == "ok" and made["prepare_seconds"] == 3.0
    assert made["repair"] == "ok" and made["repair_seconds"] == 9.0
    assert made["blocked"] == ["invalid_shape"] and made["seconds"] == 22.0
    failed = again | {"automatic": None, "why": "the mesh with repair Automatic: time limit"}
    assert kept(repaired=failed)["repair"] == "time limit"


def test_an_outside_file_s_record_names_its_source_and_path_in_place_of_a_sweep():
    made = robustness.record(row(id="nist-a"), {"source": "nist", "path": "x/a.stp"})
    assert made["source"] == "nist" and made["path"] == "x/a.stp"
    assert "family" not in made and "expected" not in made


# ---- what fails a row ----------------------------------------------------------------------------


def test_a_row_like_its_baseline_holds():
    assert findings(kept(), kept()) == ([], [], [])
    # Time inside the factor and the allowance: a part of seconds doubles with nothing wrong.
    assert findings(kept(meshed=Stage("ok", seconds=40.0)), kept()) == ([], [], [])


@pytest.mark.parametrize(
    ("now", "finding"),
    [
        # A part that met its expectation and no longer does.
        (
            kept(verdict="fail", did="meshed, fail", judged=families.NOT),
            "meshed, fail (NOT as expected), was meshed, pass (as expected)",
        ),
        (
            kept(meshed=Stage("fault: engine_error", seconds=6.0), did="x", judged=families.NOT),
            "x (NOT as expected), was meshed, pass (as expected)",
        ),
        # An outside file that meshed and now only says why.
        (
            kept(
                meshed=Stage("refused: mesher_failed", seconds=6.0),
                did="mesh refused: mesher_failed",
                judged=families.SAYS_WHY,
            ),
            "mesh refused: mesher_failed (says why), was meshed, pass (as expected)",
        ),
        # What the import reads of the file.
        (kept(faces=7), "at import faces 7 (was 6)"),
        # Over twice its baseline time, past the allowance.
        (kept(meshed=Stage("ok", seconds=47.0)), "51 s, was 10 s"),
        # The import's check blocks a model it let through.
        (kept(blocked=["invalid_shape"]), "blocks the model on invalid_shape, and did not"),
        # The file is another file: nothing of the row can be compared.
        (kept(sha256="cd" * 32), "its file is not the file the baseline ran"),
    ],
)
def test_a_row_worse_than_its_baseline_fails(now, finding):
    worse, better, _ = findings(now, kept())
    assert len(worse) == 1 and finding in worse[0], worse
    assert better == []


def test_a_refusal_whose_cause_changed_fails_whatever_the_row_s_judgement():
    for judged in (families.AS_EXPECTED, families.SAYS_WHY, families.NOT):
        worse, better, _ = findings(refused("step_unreadable", judged), refused("not_step", judged))
        assert better == []
        assert worse == [
            "wall-plate-0.1: ends another way: import refused: step_unreadable, "
            "was import refused: not_step"
        ]
    # A fault that became another fault, both not as expected, is held the same way.
    a = kept(meshed=Stage("fault: handover_mismatch"), did="mesh fault: a", judged=families.NOT)
    b = kept(meshed=Stage("fault: engine_error"), did="mesh fault: b", judged=families.NOT)
    assert findings(b, a)[0] == [
        "wall-plate-0.1: ends another way: mesh fault: b, was mesh fault: a"
    ]


def test_a_part_that_is_new_to_the_baseline_fails():
    assert findings(kept(), None) == (["wall-plate-0.1: not in the baseline"], [], [])


def test_a_better_row_fails_until_it_is_written_again():
    """A part that was fixed and not recorded could fall back to its old failure unseen."""
    was = kept(verdict="fail", did="meshed, fail", judged=families.NOT)
    worse, better, notes = findings(kept(), was)
    assert worse == [] and notes == []
    assert better == [
        "wall-plate-0.1: meshed, pass (as expected), was meshed, fail (NOT as expected)"
    ]
    # An outside file that said why and now meshes; a check that no longer blocks.
    said = kept(blocked=["open_sheet"], did="meshed, warn; blocks", judged=families.SAYS_WHY)
    assert len(findings(kept(), said)[1]) == 1
    worse, better, _ = findings(kept(), kept(blocked=["invalid_shape"]))
    assert worse == [] and "no longer blocks the model on invalid_shape" in better[0]


def test_a_known_limit_fails_only_when_it_gets_worse():
    limit = refused("sharp_tip", families.KNOWN_LIMIT)
    assert findings(limit, limit) == ([], [], [])
    # Better than its limit: listed, never failed (ADR-239 item 4).
    meshes = kept(judged=families.BETTER)
    worse, better, notes = findings(meshes, limit)
    assert worse == [] and better == []
    assert "better than its known limit, not held until written again" in notes[0]
    # Once written as better, falling back to the limit is worse; so is leaving the limit.
    assert len(findings(limit, meshes)[0]) == 1
    gone = refused("engine_error", families.NOT)
    assert (
        "(NOT as expected), was import refused: sharp_tip (known limit)"
        in (findings(gone, limit)[0][0])
    )


def test_a_verdict_between_pass_and_warn_and_an_element_count_are_listed_not_held():
    now = kept(verdict="warn", did="meshed, warn", warned_elements=3, elements=9_000)
    worse, better, notes = findings(now, kept())
    assert worse == [] and better == []
    assert notes == [
        "wall-plate-0.1: verdict warn, was pass",
        "wall-plate-0.1: 9,000 elements, was 7,000",
    ]


# ---- the time limits -----------------------------------------------------------------------------


def test_a_part_at_its_time_limit_and_within_a_third_of_it_ends_either_way():
    """The limits are on the clock: two runs of the same code changed such rows' sides."""
    near = kept(meshed=Stage("ok", seconds=244.0), verdict="warn", did="meshed, warn")
    for now, was in ((stopped(), near), (near, stopped())):
        worse, better, notes = findings(now, was)
        assert worse == [] and better == []
        assert "the mesh is at its time limit on one side and within a third of it" in notes[0]
    # A refusal that comes just before the limit is the same part on a quicker day.
    late = kept(
        meshed=Stage("refused: mesh_too_large", seconds=290.0),
        elements=None,
        verdict="",
        did="mesh refused: mesh_too_large",
    )
    assert findings(stopped(), late)[0] == [] and findings(late, stopped())[1] == []
    # The import's limit is its own.
    slow = kept(imported=Stage("ok", seconds=100.0))
    assert findings(stopped("import", 120.3), slow)[0] == []
    assert robustness.either_side(stopped("import", 120.3), slow, LIMITS) == "import"


def test_a_part_that_was_well_inside_its_limit_and_now_passes_it_fails():
    quick = kept(meshed=Stage("ok", seconds=150.0))
    worse, better, _ = findings(stopped(), quick)
    assert better == []
    assert worse[0] == (
        "wall-plate-0.1: mesh time limit (NOT as expected), was meshed, pass (as expected)"
    )
    # And one that was at its limit and now ends well inside it is better, to be written.
    assert len(findings(quick, stopped())[1]) == 1
    assert robustness.either_side(stopped(), quick, LIMITS) is None
    assert robustness.either_side(stopped(), stopped(), LIMITS) is None


def test_the_second_mesh_of_the_repair_family_has_the_mesh_s_limit():
    again = {"holds": True, "why": "", "off": {}, "automatic": {"elements": 1}, "seconds": 250.0}
    over = again | {"automatic": None, "why": "the mesh with repair Automatic: time limit"}
    was = kept(repaired=again)
    now = kept(repaired=over, did="meshed, pass; repair made the mesh worse", judged=families.NOT)
    assert robustness.either_side(now, was, LIMITS) == "repair"
    assert findings(now, was)[0] == []


# ---- a run against a baseline --------------------------------------------------------------------


def document(rows: list[families.Row], **more: object) -> dict:
    return {
        "kind": "families",
        "set": "standard",
        "narrowed": False,
        "finished": True,
        "parts": len(rows),
        "import_limit_s": 120,
        "mesh_limit_s": 300,
        "jobs": 4,
        "cpus": 4,
        "wall_s": 1.0,
        "rows": [json.loads(json.dumps(asdict(r))) for r in rows],
    } | more


def run(folder: Path, rows: list[families.Row], **more: object) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "results.json").write_text(json.dumps(document(rows, **more)))
    return folder


def test_a_whole_run_is_written_and_then_holds(tmp_path, capsys):
    file = tmp_path / "baseline.json"
    rows = [row(), row(id="wall-plate-0.01", step="0.01", verdict="warn", did="meshed, warn")]
    first = run(tmp_path / "first", rows)
    args = ["--families", str(file)]
    # Nothing is recorded yet: every row is new.
    assert robustness.main([str(first), *args]) == 1
    assert robustness.main([str(first), *args, "--write", "--run", "https://example.test/1"]) == 0
    assert robustness.main([str(first), *args]) == 0
    assert "No row is worse or better than its baseline" in capsys.readouterr().out
    recorded = robustness.load(file)
    assert recorded["run"] == "https://example.test/1" and recorded["set"] == "standard"
    assert recorded["rules"] == robustness.RULES and len(recorded["parts"]) == 2
    # One part to a line, and the table beside it from the same rows.
    text = file.read_text()
    assert text == robustness.dump(recorded)
    assert sum(line.startswith('  {"id": ') for line in text.splitlines()) == 2
    assert (tmp_path / "baseline.md").read_text() == robustness.markdown(recorded)


def test_a_part_gone_from_a_whole_run_and_a_run_stopped_part_way_fail(tmp_path, capsys):
    file = tmp_path / "baseline.json"
    both = [row(), row(id="wall-plate-0.01")]
    args = ["--families", str(file)]
    assert robustness.main([str(run(tmp_path / "a", both)), *args, "--write"]) == 0
    capsys.readouterr()
    assert robustness.main([str(run(tmp_path / "b", both[:1])), *args]) == 1
    assert "wall-plate-0.01: in the baseline, not in this run" in capsys.readouterr().out
    # A narrowed run is held on the rows it ran.
    assert robustness.main([str(run(tmp_path / "c", both[:1], narrowed=True)), *args]) == 0
    # A run that stopped part way fails, and is never written.
    part = run(tmp_path / "d", both[:1], finished=False, parts=2)
    assert robustness.main([str(part), *args]) == 1
    assert "the run stopped after 1 of 2 parts" in capsys.readouterr().out
    assert robustness.main([str(part), *args, "--write"]) == 2
    # Other time limits than the baseline's make every time-limit row another row.
    assert robustness.main([str(run(tmp_path / "e", both, mesh_limit_s=600)), *args]) == 1
    assert "the run's time limits are not the baseline's" in capsys.readouterr().out


def test_a_narrowed_run_writes_only_the_rows_it_ran(tmp_path, capsys):
    """How a change that makes a few parts better records those few."""
    file = tmp_path / "baseline.json"
    fails = row(id="damaged-a", verdict="fail", did="meshed, fail", judged=families.NOT)
    args = ["--families", str(file)]
    whole = run(tmp_path / "whole", [row(), fails, row(id="units-mm")])
    assert robustness.main([str(whole), *args, "--write", "--run", "https://example.test/1"]) == 0
    capsys.readouterr()
    fixed = run(tmp_path / "fixed", [row(id="damaged-a"), row(id="damaged-new")], narrowed=True)
    assert robustness.main([str(fixed), *args]) == 1
    said = capsys.readouterr().out
    assert "1 findings worse than the baseline, and 1 rows better" in said
    assert "damaged-new: not in the baseline" in said
    assert robustness.main([str(fixed), *args, "--write", "--run", "https://example.test/2"]) == 0
    said = capsys.readouterr().out
    assert "Changed against the baseline as it was:" in said
    assert "- damaged-a: meshed, pass (as expected), was meshed, fail (NOT as expected)" in said
    recorded = robustness.load(file)
    # The rows it did not run stand, in their places; the new part comes after; the whole
    # run's address stays the file's.
    assert [r["id"] for r in recorded["parts"]] == [
        "wall-plate-0.1",
        "damaged-a",
        "units-mm",
        "damaged-new",
    ]
    assert recorded["parts"][1]["judged"] == families.AS_EXPECTED
    assert recorded["run"] == "https://example.test/1"
    assert robustness.main([str(whole), *args]) == 1  # the old run is now the worse one
    assert robustness.main([str(fixed), *args]) == 0


def test_a_larger_set_is_held_on_the_baseline_s_parts_and_writes_no_other(tmp_path, capsys):
    file = tmp_path / "baseline.json"
    args = ["--families", str(file)]
    assert robustness.main([str(run(tmp_path / "a", [row()])), *args, "--write"]) == 0
    capsys.readouterr()
    full = run(tmp_path / "b", [row(), row(id="wall-plate-0.05")], set="full")
    assert robustness.main([str(full), *args]) == 0
    assert "1 parts of the full set are not in the baseline" in capsys.readouterr().out


def test_the_outside_files_are_held_to_their_own_record(tmp_path, capsys):
    file = tmp_path / "outcomes.json"
    rows = [row(id="nist-a", family="nist", sweep="nist-ap242", expected="as any file")]
    folder = run(tmp_path / "a", rows, kind="external", set="outside")
    listed = [{"id": "nist-a", "source": "nist", "path": "AP242/a.stp"}]
    (folder / "outcomes.json").write_text(json.dumps({"version": 1, "files": listed}))
    args = ["--outside", str(file), "--families", str(tmp_path / "none.json")]
    # The record of M20.19 named less of a row; a run is still held to it.
    old = {"id": "nist-a", "source": "nist", "path": "AP242/a.stp", "sha256": "ab" * 32}
    old |= {"outcome": "meshed, pass", "judged": "as expected", "import": "ok", "mesh": "ok"}
    old |= {"bodies": 1, "faces": 6, "edges": 12, "seconds": 10.0}
    file.write_text(json.dumps({"version": 1, "files": [old]}))
    assert robustness.main([str(folder), *args]) == 0
    assert robustness.main([str(folder), *args, "--write"]) == 0
    recorded = json.loads(file.read_text())
    assert recorded["kind"] == "external" and recorded["files"][0]["path"] == "AP242/a.stp"
    assert "parts" not in recorded and not (tmp_path / "none.json").exists()
    assert (tmp_path / "outcomes.md").read_text().startswith("# Files from outside the project")
    assert robustness.main([str(folder), *args]) == 0


# ---- the committed baselines ---------------------------------------------------------------------


def test_the_families_baseline_holds_one_row_for_every_part_of_the_standard_set():
    committed = robustness.load(robustness.FAMILIES)
    assert committed["kind"] == "families" and committed["set"] == robustness.SET
    ids = [part.id for part in generate.select(robustness.SET, [])]
    assert [r["id"] for r in committed["parts"]] == ids
    for kept_row in committed["parts"]:
        assert kept_row["judged"] in families.JUDGEMENTS
        assert kept_row["outcome"] and kept_row["expected"] and kept_row["seconds"] >= 0


def test_a_few_parts_of_the_baseline_are_the_files_the_generator_writes(tmp_path):
    committed = {r["id"]: r for r in robustness.load(robustness.FAMILIES)["parts"]}
    few = ["wall-plate-0.1", "units-size-1", "damaged-plate-face-left-out"]
    parts = generate.select(robustness.SET, few)
    assert len(parts) == len(few)
    for made in generate.generate(parts, tmp_path)["parts"]:
        assert made["sha256"] == committed[made["id"]]["sha256"], made["id"]


def test_the_outside_record_still_holds_one_row_for_every_file_listed():
    committed = robustness.load(robustness.OUTSIDE)
    listed = [
        fetch.file_id(s["id"], f["path"]) for s in fetch.sources()["sources"] for f in s["files"]
    ]
    assert committed["kind"] == "external"
    assert [r["id"] for r in committed["parts"]] == listed


@pytest.mark.parametrize("path", [robustness.FAMILIES, robustness.OUTSIDE])
def test_each_committed_baseline_is_as_the_writer_writes_it_with_its_table_and_run(path):
    committed = robustness.load(path)
    assert path.read_text(encoding="utf-8") == robustness.dump(committed)
    assert robustness.table_of(path).read_text(encoding="utf-8") == robustness.markdown(committed)
    assert committed["rules"] == robustness.RULES
    assert committed["summary"] == robustness.counts(committed["parts"])
    assert committed["run"].startswith("https://github.com/"), "recorded from a phase-end run"
    assert committed["import_limit_s"] == families.IMPORT_LIMIT_S
    assert committed["mesh_limit_s"] == families.MESH_LIMIT_S


# ---- the phase-end job ---------------------------------------------------------------------------


def test_the_phase_end_run_holds_the_standard_set_and_both_sources_to_their_baselines():
    workflow = yaml.safe_load(WORKFLOW.read_text())
    job = workflow["jobs"]["robustness"]
    assert "if" not in job, "the families and the outside files run in every phase-end run"
    assert job["timeout-minutes"] <= 60 and job["strategy"]["fail-fast"] is False
    assert {leg["what"] for leg in job["strategy"]["matrix"]["include"]} == {"families", "outside"}
    steps = {step["name"]: step for step in job["steps"] if "name" in step}

    def command(name: str) -> str:
        return " ".join(steps[name]["run"].replace("\\\n", " ").split())

    ran = command("The standard set of the generated families")
    assert f"python -m harness.families --set {robustness.SET} --jobs" in ran
    assert "python -m families --set standard --check" in command(
        "The generator writes the standard set the same twice"
    )
    # Both sources, every file: the fetch and the run are narrowed to nothing.
    fetched = command("Fetch the files from outside the project")
    assert fetched.endswith('python -m external --out "$RUNNER_TEMP/files"')
    outside = command("The files from outside the project")
    assert outside.endswith(
        '--external "$RUNNER_TEMP/files" --jobs "$(nproc)" --out "$RUNNER_TEMP/rows"'
    )
    for name in (
        "The standard set of the generated families",
        "The files from outside the project",
    ):
        # The limits are the baselines': no --import-limit or --mesh-limit of the job's own.
        assert "-limit" not in command(name)
    held = steps["Held to the baseline"]
    assert held["if"] == "${{ !cancelled() }}", "a run that failed part way is still held"
    assert 'python -m harness.robustness "$RUNNER_TEMP/rows" --summary' in " ".join(
        held["run"].replace("\\\n", " ").split()
    )
    # The tables and the attribution leave the runner; no CAD file does.
    (upload,) = [step for step in job["steps"] if "upload-artifact" in step.get("uses", "")]
    kept_files = upload["with"]["path"].splitlines()
    assert [Path(path).name for path in kept_files] == ["results.*", "outcomes.json", "SOURCES.md"]


def test_a_run_of_these_jobs_alone_is_a_choice_made_by_hand_and_never_the_default():
    workflow = yaml.safe_load(WORKFLOW.read_text())
    # PyYAML reads the key `on` as the truth value.
    triggers = workflow.get("on") or workflow[True]
    choice = triggers["workflow_dispatch"]["inputs"]["only"]
    assert choice["default"] == "everything" and choice["options"][0] == "everything"
    (alone,) = choice["options"][1:]
    for name, job in workflow["jobs"].items():
        if name != "robustness":
            assert job["if"] == f"${{{{ inputs.only != '{alone}' }}}}", name
    paths = triggers["pull_request"]["paths"]
    assert "verification/harness/families.py" in paths
    assert "verification/harness/robustness.py" in paths


def test_what_the_import_left_is_held_on_either_side_of_a_later_time_limit():
    """Second read of M20.20: the mesh's clock does not touch the import's counts."""
    near = kept(meshed=Stage("ok", seconds=244.0), verdict="warn", did="meshed, warn")
    other = stopped() | {"faces": 7}
    worse, better, notes = findings(other, near)
    assert worse == ["wall-plate-0.1: at import faces 7 (was 6)"] and better == []
    assert "within a third of it" in notes[0]
    blocked = stopped() | {"blocked": ["invalid_shape"]}
    assert findings(blocked, near)[0] == [
        "wall-plate-0.1: the import's check blocks the model on invalid_shape, and did not"
    ]
    # The import itself at its limit: there is nothing of it to hold.
    slow = kept(imported=Stage("ok", seconds=100.0))
    assert findings(stopped("import", 120.3), slow)[0] == []


def test_a_write_says_the_rows_a_run_would_only_list(tmp_path, capsys):
    file = tmp_path / "baseline.json"
    args = ["--families", str(file)]
    near = row(meshed=Stage("ok", seconds=244.0))
    assert robustness.main([str(run(tmp_path / "a", [near])), *args, "--write"]) == 0
    over = row(
        meshed=Stage("time limit", seconds=300.2),
        elements=None,
        verdict="",
        did="mesh time limit",
        judged=families.NOT,
    )
    capsys.readouterr()
    assert robustness.main([str(run(tmp_path / "b", [over], narrowed=True)), *args, "--write"]) == 0
    assert "wall-plate-0.1: mesh time limit, was meshed, pass" in capsys.readouterr().out


def test_a_run_that_left_no_results_fails_with_a_sentence(tmp_path, capsys):
    """Second read of M20.20: a job that stopped at its setup left an empty folder, and the
    comparison ended on a traceback. It still fails, and says why, on the summary page too."""
    file = tmp_path / "baseline.json"
    assert (
        robustness.main([str(run(tmp_path / "a", [row()])), "--families", str(file), "--write"])
        == 0
    )
    cut = tmp_path / "cut"
    cut.mkdir()
    whole = (tmp_path / "a" / "results.json").read_text()
    (cut / "results.json").write_text(whole[: len(whole) // 2])
    for folder in (tmp_path / "rows", tmp_path / "empty", cut):
        if folder.name == "empty":
            folder.mkdir()
        summary = tmp_path / f"{folder.name}.md"
        capsys.readouterr()
        args = [str(folder), "--families", str(file), "--summary", str(summary)]
        assert robustness.main(args) == 1
        assert "The run left no results" in capsys.readouterr().out
        assert f"## No results in `{folder.name}`" in summary.read_text()
        # Nothing is written from it.
        before = file.read_text()
        assert robustness.main([str(folder), "--families", str(file), "--write"]) == 2
        assert "holds no results" in capsys.readouterr().err
        assert file.read_text() == before


def test_one_job_without_results_does_not_hide_the_other(tmp_path, capsys):
    file = tmp_path / "baseline.json"
    good = run(tmp_path / "a", [row()])
    assert robustness.main([str(good), "--families", str(file), "--write"]) == 0
    capsys.readouterr()
    assert robustness.main([str(tmp_path / "none"), str(good), "--families", str(file)]) == 1
    out = capsys.readouterr().out
    assert "## No results in `none`" in out
    assert "No row is worse or better than its baseline" in out
