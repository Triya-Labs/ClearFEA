# SPDX-License-Identifier: AGPL-3.0-or-later
"""The report sections of SPEC 12.2 that M21.12 adds (ADR-305): the revision table and sign-off,
scope, assumptions, codes, connections, analysis settings, conclusion and appendix; the sections
in the author's order; the solver input's units beside the report's; the run's files, their
SHA-256 and the content hash in every page's footer."""

import copy
import hashlib
import re
from pathlib import Path
from typing import Any

import pytest
from docx import Document

from clearfea_worker.api import AccessBlocked, ApiError
from clearfea_worker.jobs import UNREADABLE_RUN_FILE, report_run_files
from clearfea_worker.report.content import Table, build_report
from clearfea_worker.report.docx import printable, write_docx
from clearfea_worker.report.labels import SECTION_TITLES
from clearfea_worker.report.sections import (
    DATA_KEPT,
    FOOTER_HASH_CHARACTERS,
    HASHED_FILES,
    LISTED_ROWS,
    RUN_FILES,
    STRETCH_LISTED_AS_ONE,
    RunFiles,
    StoredFile,
    footer_line,
    hash_file,
    keyword_listing,
    model_assumptions,
    read_deck,
    read_deck_file,
)
from clearfea_worker.spec.report_schema import ReportJobParams
from clearfea_worker.spec.simulation_schema import SimulationSpec
from tests.test_report import png, static_params, texts, topology

SNAPSHOTS = Path(__file__).resolve().parent / "snapshots" / "deck"

#: Every section a report could print before M25.9, in SPEC 12.2's order: what options saved
#: before that task hold at most. Such a report prints as it did, cover page and all.
ALL = [s for s in SECTION_TITLES if s not in ("keyResults", "model")]

AUTHOR = {
    "revisions": [
        {
            "revision": "A",
            "date": "2026-12-01",
            "description": "First issue",
            "preparedBy": "A. Engineer",
            "checkedBy": "B. Checker",
            "approvedBy": "C. Lead",
        },
        {
            "revision": "B",
            "date": "2026-12-17",
            "description": "Pressure raised to 10 MPa",
            "preparedBy": "A. Engineer",
            "checkedBy": "",
            "approvedBy": "",
        },
    ],
    "scope": "The block under the pump's pressure.\n\nNot covered: fatigue.",
    "assumptions": "The pressure is uniform over the face.",
    "codes": ["ASME BPVC Section VIII Division 2", "EN 13445-3"],
    "conclusion": "The largest stress is in table 12.",
}


def deck_text() -> str:
    return (SNAPSHOTS / "elastic-c3d10.inp").read_text(encoding="utf-8")


def stored_files(deck: str | None = None) -> RunFiles:
    """The run's files as a report job hashes them, the deck being the snapshot's."""
    deck = deck if deck is not None else deck_text()
    contents = {
        "deck.inp": deck.encode(),
        "mesh.bin": b"CFVM mesh",
        "results.dat": b" displacements\n",
        "results.frd": b"    1C\n",
        "solver.log": b"CalculiX\n",
    }
    return RunFiles(
        [
            StoredFile(name, len(data), hashlib.sha256(data).hexdigest())
            for name, data in contents.items()
        ]
    )


def full(**changes: Any) -> dict[str, Any]:
    return static_params(**{"sections": ALL, "authorText": copy.deepcopy(AUTHOR), **changes})


def build(params: dict[str, Any], deck: str | None = None, files: RunFiles | None = None) -> Any:
    text = deck if deck is not None else deck_text()
    return build_report(
        ReportJobParams.model_validate(params),
        topology(),
        "",
        read_deck(text.splitlines()),
        files if files is not None else stored_files(text),
    )


def section(document: Any, title: str) -> str:
    """The text of one section, as `texts` prints the whole report."""
    for s in document.sections:
        if s.title == title:
            return texts(type(document)(**{**document.__dict__, "sections": [s]}))
    raise AssertionError(f"no section {title!r} in {[s.title for s in document.sections]}")


def tables(document: Any, title: str) -> dict[str, Table]:
    for s in document.sections:
        if s.title == title:
            return {b.caption: b for b in s.blocks if isinstance(b, Table)}
    raise AssertionError(title)


# Order --------------------------------------------------------------------------------------


def test_every_section_prints_in_spec_order_between_the_statements() -> None:
    document = build(full())
    titles = [s.title for s in document.sections]
    # The linearisation tables are left out of a simulation without classification lines.
    assert titles == [
        "About this report",
        *[SECTION_TITLES[s] for s in ALL if s != "linearisation"],
        "Software and verification",
    ]


def test_sections_print_in_the_order_the_author_put_them() -> None:
    order = ["conclusion", "appendix", "project", "scope", "materials"]
    document = build(full(sections=order))
    assert [s.title for s in document.sections][1:6] == [SECTION_TITLES[s] for s in order]


def test_sections_of_the_author_s_text_are_left_out_when_nothing_is_written() -> None:
    document = build(static_params(sections=ALL))
    titles = [s.title for s in document.sections]
    for name in ("scope", "codes", "conclusion"):
        assert SECTION_TITLES[name] not in titles
    # These print what the model and the title block give them.
    for name in ("revisions", "assumptions", "connections", "analysisSettings", "appendix"):
        assert SECTION_TITLES[name] in titles


# The author's text --------------------------------------------------------------------------


def test_the_revision_table_and_sign_off_lines() -> None:
    document = build(full())
    found = tables(document, "Revisions and sign-off")
    revisions = found["Revisions"]
    assert revisions.columns == [
        "Revision",
        "Date",
        "Description",
        "Prepared by",
        "Checked by",
        "Approved by",
    ]
    assert revisions.rows[1][:3] == ["B", "2026-12-17", "Pressure raised to 10 MPa"]
    sign_off = found["Sign-off"]
    assert [row[0] for row in sign_off.rows] == ["Prepared by", "Checked by", "Approved by"]
    # The title block names who signs; the signature and its date are left for ink.
    assert sign_off.rows[0] == ["Prepared by", "A. Engineer", "", ""]


def test_without_revisions_the_title_block_s_revision_is_the_one_row() -> None:
    document = build(static_params(sections=["revisions"]))
    revisions = tables(document, "Revisions and sign-off")["Revisions"]
    assert revisions.rows == [["A", "2026-10-17", "(not entered)", "A. Engineer", "", ""]]
    assert "No revisions were entered" in section(document, "Revisions and sign-off")


def test_scope_conclusion_and_codes_print_as_typed() -> None:
    document = build(full())
    scope = section(document, "Scope and objective")
    assert "The block under the pump's pressure." in scope
    assert "Not covered: fatigue." in scope
    codes = tables(document, "Codes and standards referenced")["Codes and standards referenced"]
    assert codes.rows == [["ASME BPVC Section VIII Division 2"], ["EN 13445-3"]]
    assert "for reference" in section(document, "Codes and standards referenced")
    conclusion = section(document, "Conclusion")
    assert "The largest stress is in table 12." in conclusion
    assert "the report's author's own text" in conclusion


def test_assumptions_list_the_model_s_then_the_author_s() -> None:
    text = section(build(full()), "Assumptions")
    assert "1. The materials are linear elastic and isotropic" in text
    assert "large deflection is off" in text
    assert "Self-weight is not included" in text
    assert "nodal-averaged" in text
    assert "Supports are rigid" in text
    assert text.index("Assumptions stated by the author") < text.index(
        "The pressure is uniform over the face."
    )


def spec_of(params: dict[str, Any], **changes: Any) -> SimulationSpec:
    spec = copy.deepcopy(params["run"]["spec"])
    spec.update(changes)
    return SimulationSpec.model_validate(spec)


def test_assumptions_follow_the_analysis_and_its_loads() -> None:
    params = static_params()
    gravity = {
        "id": "g",
        "type": "gravity",
        "name": "Gravity",
        "x": None,
        "y": None,
        "z": {"value": -9.81, "unit": "m/s²"},
    }
    with_gravity = model_assumptions(spec_of(params, loads=[gravity]), bonded=False)
    assert not any("Self-weight" in a for a in with_gravity)
    modal = model_assumptions(spec_of(params, analysis="modal", loads=[], modes=4), bonded=True)
    assert any("no damping" in a for a in modal)
    assert any("no size of their own" in a for a in modal)
    assert any("joined at their bonded faces" in a for a in modal)
    assert not any("static" in a for a in modal)
    thermal = model_assumptions(spec_of(params, analysis="steady_thermal", loads=[]), False)
    assert any("every other face is insulated" in a for a in thermal)
    assert not any("elastic" in a for a in thermal)


# Connections and analysis settings ----------------------------------------------------------


def bonded() -> dict[str, Any]:
    params = full()
    spec = params["run"]["spec"]
    spec["bodies"] = [{"tag": 1, "material": "m1"}, {"tag": 2, "material": "m1"}]
    spec["bonds"] = [
        {"faces": [2, 5], "status": "accepted"},
        {"faces": [3, 6], "status": "removed"},
    ]
    spec["bondDetection"] = {
        "tolerance": {"value": 0.1, "unit": "mm"},
        "preparationId": "prep-1",
        "redetected": False,
    }
    params["run"]["result"]["bonds"] = [
        {
            "faces": [2, 5],
            "slave": 5,
            "nodes": 40,
            "tied": 36,
            "held": 0,
            "shared": 0,
            "unmatched": 4,
        }
    ]
    return params


def test_connections_list_each_bonded_pair_and_the_removed_ones() -> None:
    model = topology().model_dump(by_alias=True)
    for face in model["faces"]:
        face["bodies"] = [1] if face["tag"] <= 3 else [2]
    model["bodies"] = [
        {"tag": 1, "name": "Block", "volume": 4e-6, "faces": [1, 2, 3]},
        {"tag": 2, "name": "Lid", "volume": 4e-6, "faces": [4, 5, 6]},
    ]
    model["bonds"] = [
        {"faces": [2, 5], "bodies": [1, 2], "area": 2e-4, "gap": 0.0},
        {"faces": [3, 6], "bodies": [1, 2], "area": 1e-4, "gap": 0.0},
    ]
    from clearfea_worker.spec.geometry_schema import Topology

    document = build_report(
        ReportJobParams.model_validate(bonded()),
        Topology.model_validate(model),
        "",
        read_deck(deck_text().splitlines()),
        stored_files(),
    )
    pairs = tables(document, "Connections")["Bonded face pairs"]
    assert pairs.rows == [["2 and 5", "Block and Lid", "5", "200 mm²", "0 mm", "36 of 40", "4"]]
    text = section(document, "Connections")
    assert "within the detection tolerance of 0.1 mm" in text
    assert "removed 1 candidate bond, whose faces are not joined: faces 3 and 6." in text


def test_a_run_from_before_the_tie_record_says_so_in_each_cell() -> None:
    model = topology().model_dump(by_alias=True)
    for face in model["faces"]:
        face["bodies"] = [1] if face["tag"] <= 3 else [2]
    model["bodies"] = [
        {"tag": 1, "name": "Block", "volume": 4e-6, "faces": [1, 2, 3]},
        {"tag": 2, "name": "Lid", "volume": 4e-6, "faces": [4, 5, 6]},
    ]
    model["bonds"] = [{"faces": [2, 5], "bodies": [1, 2], "area": 2e-4, "gap": 0.0}]
    params = bonded()
    del params["run"]["result"]["bonds"]
    from clearfea_worker.spec.geometry_schema import Topology

    document = build_report(
        ReportJobParams.model_validate(params),
        Topology.model_validate(model),
        "",
        read_deck(deck_text().splitlines()),
        stored_files(),
    )
    row = tables(document, "Connections")["Bonded face pairs"].rows[0]
    assert row[:2] == ["2 and 5", "Block and Lid"]
    assert row[2] == "(not recorded)"
    assert row[5:] == ["(not recorded)", "(not recorded)"]


def test_one_body_has_no_connections() -> None:
    text = section(build(full()), "Connections")
    assert "The model has one body, so it has no connections." in text


def test_analysis_settings_are_read_from_the_solver_input() -> None:
    document = build(full())
    found = tables(document, "Analysis settings")
    settings = dict(found["Analysis settings"].rows)
    assert settings["Analysis type"] == "Linear static"
    assert settings["Step"] == "Static (*STATIC, SOLVER=PASTIX)"
    assert settings["Step: increments"] == "1 increment of 1 over a step time of 1"
    assert settings["Large deflection (NLGEOM)"].startswith("Off")
    assert settings["Units of the solver input"] == "SI (m, kg, s, N, Pa)"
    requests = found["Output requests"].rows
    assert ["*NODE FILE", "", "U"] in requests
    assert ["*NODE PRINT", "NSET=RALL, GLOBAL=YES", "RF"] in requests
    keywords = {row[0]: row[1:] for row in found["Keywords of the solver input"].rows}
    assert keywords["*NODE"] == ["1", "14"]
    assert keywords["*ELEMENT"][0] == "6"


def test_a_thermal_stress_deck_has_two_steps_and_a_modal_deck_its_modes() -> None:
    thermal = read_deck_file(SNAPSHOTS / "thermal-stress-c3d10.inp")
    assert [s.procedure.name for s in thermal.steps if s.procedure] == [
        "*HEAT TRANSFER",
        "*STATIC",
    ]
    modal = read_deck_file(SNAPSHOTS / "modal-c3d10.inp")
    assert modal.steps[0].procedure is not None
    assert modal.steps[0].procedure.data == ["4"]
    assert not modal.nlgeom
    # Only the first data lines of a keyword are kept; every one is counted.
    nodes = next(k for k in thermal.keywords if k.name == "*NODE")
    assert len(nodes.data) <= DATA_KEPT
    assert nodes.count >= len(nodes.data)


def test_nlgeom_on_a_step_is_said() -> None:
    deck = deck_text().replace("*STEP\n", "*STEP, NLGEOM\n")
    assert read_deck(deck.splitlines()).nlgeom
    settings = dict(tables(build(full(), deck), "Analysis settings")["Analysis settings"].rows)
    assert settings["Large deflection (NLGEOM)"] == "On"


def test_without_the_solver_input_the_settings_say_so() -> None:
    document = build_report(
        ReportJobParams.model_validate(full()), topology(), "", None, RunFiles()
    )
    assert "solver input is not available" in section(document, "Analysis settings")
    assert "solver input is not available" in section(document, "Appendix")


# Units --------------------------------------------------------------------------------------


def test_the_solver_input_s_units_print_beside_the_report_s() -> None:
    document = build(full())
    units = tables(document, "Geometry and units")[
        "Units used in this report and in the solver input"
    ]
    assert units.columns == ["Quantity", "In this report", "In the solver input"]
    rows = {row[0]: row[1:] for row in units.rows}
    assert rows["Length"] == ["mm", "m"]
    assert rows["Pressure and stress"] == ["MPa", "Pa"]
    # The table says it (M25.9): no paragraph says the two systems again.
    assert "written in SI base units" not in section(document, "Geometry and units")


# Files, manifest and content hash -----------------------------------------------------------


def test_the_appendix_lists_the_deck_the_files_and_the_manifest() -> None:
    files = stored_files()
    document = build(full(), files=files)
    found = tables(document, "Appendix")
    listing = found["Solver input keywords in order"].rows
    assert listing[0] == ["4", "*HEADING", "1"]
    assert ["7", "*NODE, NSET=NALL", "14"] in listing
    by_name = {row[0]: row for row in found["Run files and their SHA-256"].rows}
    assert set(by_name) == set(RUN_FILES)
    deck = deck_text().encode()
    assert by_name["deck.inp"][2] == hashlib.sha256(deck).hexdigest()
    assert by_name["deck.inp"][1] == f"{len(deck):,} bytes"
    manifest = dict(found["Run manifest"].rows)
    assert manifest["Run"] == "run-1"
    assert manifest["Geometry file"] == "block.step"
    text = section(document, "Appendix")
    content = files.content_hash()
    assert content is not None
    assert f"Content hash: {content}" in text
    assert "/api/runs/run-1/files/<file>" in text


def test_the_content_hash_is_the_sha256_of_the_manifest_lines() -> None:
    files = stored_files()
    lines = files.manifest().splitlines()
    # The files the run keeps as long as it is there; the raw output is listed, not hashed in.
    assert [line.split("  ")[1] for line in lines] == sorted(HASHED_FILES)
    assert all(re.fullmatch(r"[0-9a-f]{64}  \S+", line) for line in lines)
    text = "".join(f"{line}\n" for line in lines)
    assert files.content_hash() == hashlib.sha256(text.encode()).hexdigest()


def test_a_file_not_read_says_why_and_leaves_the_hash() -> None:
    files = RunFiles(
        [
            *stored_files().files[:2],
            StoredFile("results.dat", missing="Removed on 2026-11-01"),
            StoredFile("results.frd", missing="Removed on 2026-11-01"),
            stored_files().files[4],
        ]
    )
    assert len(files.manifest().splitlines()) == 3
    rows = {
        row[0]: row
        for row in tables(build(full(), files=files), "Appendix")[
            "Run files and their SHA-256"
        ].rows
    }
    assert rows["results.frd"] == ["results.frd", "", "Removed on 2026-11-01"]
    assert RunFiles([StoredFile("deck.inp", missing="x")]).content_hash() is None


def test_every_page_s_footer_carries_the_run_and_its_content_hash(tmp_path: Path) -> None:
    for name in ("figure-0.png", "figure-1.png", "figure-2.png", "logo"):
        (tmp_path / name).write_bytes(png())
    files = stored_files()
    document = build(full(), files=files)
    content = files.content_hash()
    assert content is not None
    expected = f"Run run-1  ·  Content hash {content[:FOOTER_HASH_CHARACTERS]}"
    assert document.footer == expected
    out = tmp_path / "report.docx"
    write_docx(document, tmp_path, out, "2026-10-17T04:10:00.000Z")
    footer = Document(str(out)).sections[1].footer.paragraphs
    assert "Page" in footer[0].text
    assert footer[1].text == expected
    assert footer_line("run-1", RunFiles()) == "Run run-1"


def test_the_solver_section_says_what_the_footer_s_hash_is_without_the_appendix() -> None:
    # The appendix lists the hashed files; a report without it still says what the hash is.
    sections = [s for s in ALL if s != "appendix"]
    text = section(build(full(sections=sections)), "Solver settings and versions")
    assert (
        f"the first {FOOTER_HASH_CHARACTERS} characters of its content hash: the SHA-256 of the "
        "lines the sha256sum program writes for the run's deck.inp, mesh.bin and solver.log"
    ) in text
    no_files = build(full(sections=sections), files=RunFiles())
    assert "content hash" not in section(no_files, "Solver settings and versions")
    # A run that stored only some of the three names those it stored.
    some = RunFiles([f for f in stored_files().files if f.name != "deck.inp"])
    text = section(build(full(sections=sections), files=some), "Solver settings and versions")
    assert "writes for the run's mesh.bin and solver.log, in that order" in text


def test_no_verdict_word_in_the_new_sections() -> None:
    text = texts(build(bonded()))
    for word in ("PASS", "FAIL", "WARN", "compliant", "compliance", "acceptable", "OK", "safe"):
        assert re.search(rf"\b{word}\b", text, re.IGNORECASE if word.islower() else 0) is None, word


# The report job ------------------------------------------------------------------------------


class FakeFiles:
    """A report job's transfers: the files the API offers, in a folder."""

    def __init__(self, folder: Path, offered: dict[str, bytes]) -> None:
        self.workdir = folder
        self.offered = offered

    def offers(self, name: str, direction: str = "download") -> bool:
        return direction == "download" and name in self.offered

    def download(self, name: str) -> Path:
        path = self.workdir / name
        path.write_bytes(self.offered[name])
        return path


def test_the_job_hashes_each_file_offered_and_says_why_of_the_others(tmp_path: Path) -> None:
    offered = {
        "deck.inp": deck_text().encode(),
        "mesh.bin": b"mesh",
        "solver.log": b"*WARNING in e_c3d: x\n",
    }
    run = {
        "files": ["deck.inp", "solver.log", "results.frd", "results.dat"],
        "rawOutput": {"removedAt": "2026-11-01T02:00:00.000Z"},
    }
    files, deck, log = report_run_files(FakeFiles(tmp_path, offered), run)  # type: ignore[arg-type]
    by_name = {f.name: f for f in files.files}
    assert [f.name for f in files.files] == RUN_FILES
    assert by_name["mesh.bin"].sha256 == hashlib.sha256(b"mesh").hexdigest()
    assert by_name["deck.inp"].size == len(offered["deck.inp"])
    assert by_name["results.frd"].missing == (
        "Removed on 2026-11-01, after the raw output's keeping time"
    )
    assert deck is not None and deck.steps
    assert log == "*WARNING in e_c3d: x\n"
    # A large file is not kept once hashed.
    assert not (tmp_path / "mesh.bin").exists()
    assert hash_file(tmp_path / "deck.inp") == (
        len(offered["deck.inp"]),
        hashlib.sha256(offered["deck.inp"]).hexdigest(),
    )
    alone, _, _ = report_run_files(FakeFiles(tmp_path, {}), {"files": []})  # type: ignore[arg-type]
    assert {f.missing for f in alone.files} == {
        "Not stored for this run",
        "Not offered to the report job",
    }


class FailingFiles(FakeFiles):
    """Transfers whose store no longer gives some of the files it offers."""

    def __init__(
        self, folder: Path, offered: dict[str, bytes], gone: set[str], error: type
    ) -> None:
        super().__init__(folder, offered)
        self.gone = gone
        self.error = error

    def download(self, name: str) -> Path:
        if name in self.gone:
            (self.workdir / name).write_bytes(b"part")
            raise self.error(
                f"Transfer https://store.example/{name}?X-Amz-Signature=s answered 404"
            )
        return super().download(name)


def test_raw_output_the_store_no_longer_gives_is_listed_without_the_address(tmp_path: Path) -> None:
    offered = {"deck.inp": deck_text().encode(), "mesh.bin": b"mesh", "results.frd": b"frd"}
    run = {"files": ["deck.inp", "results.frd"], "rawOutput": {"removedAt": None}}
    transfers = FailingFiles(tmp_path, offered, {"results.frd"}, ApiError)
    files, deck, _ = report_run_files(transfers, run)  # type: ignore[arg-type]
    by_name = {f.name: f for f in files.files}
    assert by_name["results.frd"].missing == UNREADABLE_RUN_FILE
    assert "X-Amz" not in by_name["results.frd"].missing
    assert not (tmp_path / "results.frd").exists()
    assert deck is not None and by_name["deck.inp"].sha256
    # The solver input and the mesh are kept for good: a failure there fails the job, as the
    # log's download always has, and Access's sign-in page fails it for every file.
    with pytest.raises(ApiError):
        report_run_files(FailingFiles(tmp_path, offered, {"deck.inp"}, ApiError), run)  # type: ignore[arg-type]
    with pytest.raises(AccessBlocked):
        report_run_files(FailingFiles(tmp_path, offered, {"results.frd"}, AccessBlocked), run)  # type: ignore[arg-type]


def test_every_report_of_a_run_carries_the_same_content_hash(tmp_path: Path) -> None:
    """Whether the raw output is kept, removed after its keeping time or not given by the store,
    the content hash is the same: it covers what the run keeps as long as it is there (second
    read of M21.12)."""
    kept = {
        "deck.inp": deck_text().encode(),
        "mesh.bin": b"mesh",
        "solver.log": b"log",
        "results.frd": b"frd",
        "results.dat": b"dat",
    }
    run = {"files": ["deck.inp", "solver.log", "results.frd", "results.dat"], "rawOutput": {}}
    folders = [tmp_path / name for name in ("kept", "removed", "unreadable")]
    for folder in folders:
        folder.mkdir()
    while_kept, _, _ = report_run_files(FakeFiles(folders[0], dict(kept)), run)  # type: ignore[arg-type]
    without_raw = {k: v for k, v in kept.items() if not k.startswith("results")}
    removed = {**run, "rawOutput": {"removedAt": "2026-11-01T02:00:00.000Z"}}
    after, _, _ = report_run_files(FakeFiles(folders[1], without_raw), removed)  # type: ignore[arg-type]
    failing = FailingFiles(folders[2], dict(kept), {"results.frd"}, ApiError)
    unreadable, _, _ = report_run_files(failing, run)  # type: ignore[arg-type]
    content = while_kept.content_hash()
    assert content is not None
    assert after.content_hash() == unreadable.content_hash() == content
    # The raw output's own hashes are still listed while it is kept.
    rows = tables(build(full(), files=while_kept), "Appendix")["Run files and their SHA-256"].rows
    by_name = {row[0]: row for row in rows}
    assert by_name["results.frd"][2] == hashlib.sha256(b"frd").hexdigest()
    # A change to any file the hash covers changes it.
    for name in HASHED_FILES:
        changed = {**kept, name: kept[name] + b" "}
        folder = tmp_path / f"changed-{name}"
        folder.mkdir()
        other, _, _ = report_run_files(FakeFiles(folder, changed), run)  # type: ignore[arg-type]
        assert other.content_hash() != content, name


def _deck_with_a_group_per_node(groups: int) -> str:
    """A deck whose cylindrical support holds every node in directions of its own, as on an
    unstructured mesh: a *NSET and a *TRANSFORM for each node (deck/generator.py)."""
    lines = deck_text().splitlines()
    at = next(i for i, line in enumerate(lines) if line.upper().startswith("*STEP"))
    per_node = []
    for k in range(groups):
        per_node += [f"*NSET, NSET=C{k + 1}", f"{k + 1}", f"*TRANSFORM, NSET=C{k + 1}, TYPE=R"]
        per_node.append("0.6, 0.8, 0., -0.8, 0.6, 0.")
    return "\n".join([*lines[:at], *per_node, *lines[at:]]) + "\n"


def test_a_long_stretch_of_one_or_two_keywords_is_one_row_of_the_listing(tmp_path: Path) -> None:
    """A cylindrical support on a fine mesh writes two keyword lines per node: 23,535 keyword
    lines made a report whose PDF LibreOffice did not print within its 300 s (second read)."""
    text = _deck_with_a_group_per_node(3000)
    summary = read_deck(text.splitlines())
    rows = keyword_listing(summary.keywords)
    assert len(summary.keywords) > 6000
    assert len(rows) < 60
    stretch = next(row for row in rows if "keyword lines:" in row[1])
    assert "*NSET \u00d7 3,000, *TRANSFORM \u00d7 3,000" in stretch[1]
    assert stretch[2] == "6,000"
    # The step's keyword lines after the stretch are each listed.
    assert any(row[1].upper().startswith("*STEP") for row in rows)
    # Every committed snapshot is listed line by line.
    for snapshot in SNAPSHOTS.glob("*.inp"):
        keywords = read_deck(snapshot.read_text(encoding="utf-8").splitlines()).keywords
        assert len(keywords) < STRETCH_LISTED_AS_ONE * 3
        assert len(keyword_listing(keywords)) == len(keywords), snapshot.name
    # A listing still longer than LISTED_ROWS keeps its two ends.
    many = [type(summary.keywords[0])(n, f"*K{n % 3}, X={n}") for n in range(1, 2001)]
    capped = keyword_listing(many)
    assert len(capped) == LISTED_ROWS + 1
    assert capped[0][1] == "*K1, X=1" and capped[-1][1] == "*K2, X=2000"
    assert "more rows of keyword lines" in capped[LISTED_ROWS // 2][1]
    for name in ("figure-0.png", "figure-1.png", "figure-2.png", "logo"):
        (tmp_path / name).write_bytes(png())
    document = build(full(), deck=text, files=stored_files(text))
    write_docx(document, tmp_path, tmp_path / "report.docx", "2026-10-17T04:10:00.000Z")


@pytest.mark.parametrize(
    ("where", "value", "printed"),
    [
        ("scope", "Load case 1\x01 as agreed", "Load case 1 as agreed"),
        ("conclusion", "Fine\x00 as computed", "Fine as computed"),
        ("codes", ["EN 1993-1-1\x0b(2005)"], "EN 1993-1-1\n(2005)"),
        ("revision", "First issue\x0bclient's notes\ufffe", "First issue\nclient's notes"),
    ],
)
def test_a_character_a_word_file_cannot_hold_is_taken_out(
    tmp_path: Path, where: str, value: Any, printed: str
) -> None:
    """A control character in the author's text (a vertical tab pasted from a word processor)
    failed every report of the simulation as ClearFEA's fault (second read)."""
    params = full()
    text = params["authorText"]
    if where == "revision":
        text["revisions"][0]["description"] = value
    else:
        text[where] = value
    params["titleBlock"]["title"] = "Bracket\x07"
    for name in ("figure-0.png", "figure-1.png", "figure-2.png", "logo"):
        (tmp_path / name).write_bytes(png())
    document = build(printable(params))
    out = tmp_path / "report.docx"
    write_docx(document, tmp_path, out, "2026-10-17T04:10:00.000Z")
    written = Document(str(out))
    cells = [c.text for t in written.tables for row in t.rows for c in row.cells]
    paragraphs = [p.text for p in written.paragraphs]
    assert printed in cells + paragraphs + ["\n".join(paragraphs)]
    assert "Bracket" in paragraphs


@pytest.mark.parametrize("name", ["revisions", "scope", "codes", "conclusion", "appendix"])
def test_each_new_section_is_named_in_the_options(name: str) -> None:
    text = (Path(__file__).resolve().parents[2] / "packages/spec/src/reportOptions.ts").read_text()
    assert re.search(rf'\b{name}: "{re.escape(SECTION_TITLES[name])}', text)
