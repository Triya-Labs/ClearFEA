# SPDX-License-Identifier: AGPL-3.0-or-later
"""The report's two presets (M25.9, ADR-348 item 7, ADR-356): the Summary, which a new simulation's
report is, and the Full record, which prints every section and every table a report printed
before the presets; options saved before them print as they did."""

import copy
import json
import os
import re
from pathlib import Path
from typing import Any

import pytest
from docx import Document
from docx.shared import Mm

from clearfea_worker.report.content import FigureRow, Table, Tiles, build_report
from clearfea_worker.report.docx import write_docx
from clearfea_worker.report.labels import SECTION_TITLES
from clearfea_worker.report.sections import read_deck
from clearfea_worker.spec.report_schema import ReportJobParams
from tests.test_report import (
    a_line,
    gated,
    load_cases_params,
    png,
    repaired,
    static_params,
    swept,
    texts,
    topology,
)
from tests.test_report_sections import AUTHOR, bonded, deck_text, stored_files

REPO = Path(__file__).resolve().parents[2]
FIXTURE = Path(__file__).resolve().parent / "fixtures" / "report-tables-before-presets.json"

#: The sections of a report before the presets, in SPEC 12.2's order.
BEFORE = [s for s in SECTION_TITLES if s not in ("keyResults", "model")]


def _preset(name: str) -> list[str]:
    """A preset's sections as the options store them, read from the one place that defines them."""
    text = (REPO / "packages/spec/src/reportOptions.ts").read_text(encoding="utf-8")
    if name == "full":
        assert (
            "FULL_RECORD_SECTIONS: readonly ReportSection[] = ReportSectionValues.filter(" in text
        )
        return [s for s in SECTION_TITLES if s != "model"]
    found = re.search(r"SUMMARY_SECTIONS: readonly ReportSection\[\] = (\[[^\]]*\])", text)
    assert found is not None
    return list(json.loads(found.group(1)))


SUMMARY = _preset("summary")
FULL = _preset("full")


def thermal() -> dict[str, Any]:
    params = static_params()
    run = params["run"]
    run["spec"]["analysis"] = "steady_thermal"
    run["spec"]["supports"] = []
    run["spec"]["loads"] = [
        {
            "id": "t1",
            "type": "fixed_temperature",
            "name": "Hot face",
            "faces": [1],
            "temperature": {"value": 100, "unit": "°C"},
        },
        {
            "id": "c1",
            "type": "convection",
            "name": "Air",
            "faces": [2],
            "coefficient": {"value": 10, "unit": "W/(m²·K)"},
            "ambientTemperature": {"value": 20, "unit": "°C"},
        },
    ]
    run["result"] = {
        "nodes": 1234,
        "temperature": {
            "min": {"value": 300.0, "node": 0, "position": [0, 0, 0]},
            "max": {"value": 373.15, "node": 1, "position": [0, 0, 0]},
        },
        "heatFlows": [{"loadId": "t1", "heat": 5.0}, {"loadId": "c1", "heat": -5.0}],
        "heatBalance": {"heatIn": 5.0, "heatOut": 5.0, "scale": 5.0, "ratio": 0.0},
        "software": {"calculix": "2.21"},
    }
    params["figures"] = []
    return params


def modal() -> dict[str, Any]:
    params = static_params()
    params["run"]["spec"]["analysis"] = "modal"
    params["run"]["spec"]["loads"] = []
    params["run"]["spec"]["modes"] = 4
    params["run"]["result"] = {
        "nodes": 1234,
        "frequencies": [64.86, 405.2, 1130.0, 2210.0],
        "software": {"calculix": "2.21"},
    }
    return params


def warned() -> dict[str, Any]:
    """A run on a mesh whose warnings were acknowledged, with a Warning accepted before it."""
    params = gated("warn", acknowledged=True)
    params["run"]["acknowledgedWarnings"] = [
        'Young\'s modulus of material "Steel" is 100 MPa, outside 1,000 to 1,000,000 MPa.'
    ]
    return params


#: The runs the presets are held on: each kind of analysis, and each record a section prints.
CASES: dict[str, Any] = {
    "static": static_params,
    "bonded": bonded,
    "thermal": thermal,
    "modal": modal,
    "warned": warned,
    "swept": swept,
    "repaired": repaired,
    "lines": lambda: static_params(lines=[a_line()]),
    "load cases": load_cases_params,
}


def build(params: dict[str, Any], sections: list[str]) -> Any:
    params = copy.deepcopy(params)
    params["sections"] = sections
    params.setdefault("authorText", copy.deepcopy(AUTHOR))
    text = deck_text()
    return build_report(
        ReportJobParams.model_validate(params),
        topology(),
        "",
        read_deck(text.splitlines()),
        stored_files(text),
    )


def tables(document: Any) -> dict[str, list[dict[str, Any]]]:
    """Every table of a report by its section, with its caption, columns and cells."""
    return {
        section.title: [
            {"caption": b.caption, "columns": b.columns, "rows": b.rows}
            for b in section.blocks
            if isinstance(b, Table)
        ]
        for section in document.sections
    }


def test_the_full_record_prints_every_section_and_table_a_report_printed_before() -> None:
    """The fixture is what the report of every section printed before the presets, written by
    this function from the commit before M25.9 (CLEARFEA_WRITE_FIXTURES=1 there). The Full
    record adds the key results, which hold no table, and changes no cell of any other."""
    now = {name: tables(build(case(), BEFORE)) for name, case in CASES.items()}
    if os.environ.get("CLEARFEA_WRITE_FIXTURES") == "1":
        FIXTURE.write_text(json.dumps(now, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    before = json.loads(FIXTURE.read_text(encoding="utf-8"))
    # Options saved before the presets print the tables they printed.
    assert now == before
    for name, case in CASES.items():
        full = tables(build(case(), FULL))
        assert list(full) == ["Key results", *before[name]], name
        assert {k: v for k, v in full.items() if k != "Key results"} == before[name], name
        assert full.get("Key results", []) == []


def test_options_saved_before_the_presets_print_the_sections_they_printed() -> None:
    document = build(static_params(), BEFORE)
    titles = [s.title for s in document.sections]
    assert titles[0] == "About this report"
    assert "Key results" not in titles and "Model" not in titles
    # With its cover page, as before: only a report that leads with the key results has its
    # title block in line.
    assert document.cover_in_line is False


def test_the_summary_of_a_static_run() -> None:
    document = build(warned(), SUMMARY)
    assert document.cover_in_line is True
    assert [s.title for s in document.sections] == [
        "Key results",
        "About this report",
        "Model",
        "Reaction and balance check",
        "Result plots",
        "Minimum and maximum tables",
        "Run warnings",
        "Software and verification",
    ]
    text = texts(document)
    assert "Von Mises stress, largest | " in text and "nodal average" in text
    assert "Displacement, largest | " in text
    assert "Reaction force, total | " in text
    # ADR-348 item 14: what the mesh's quality limits found, and each Warning accepted.
    assert (
        "Mesh quality limits | 3 elements outside the warning limits, acknowledged when the run "
        "started" in text
    )
    assert (
        'Young\'s modulus of material "Steel" is 100 MPa, outside 1,000 to 1,000,000 MPa.' in text
    )
    # The supports' and loads' pictures stand side by side in the model in brief.
    model = next(s for s in document.sections if s.title == "Model")
    assert [f.caption for b in model.blocks if isinstance(b, FigureRow) for f in b.figures] == [
        "Fixed 1 (fixed support)",
        "Pressure 1",
    ]
    assert "Support | Fixed 1: " in text and "Load | Pressure 1: " in text
    assert "Reactions" in text
    for word in ("PASS", "FAIL", "WARN", "compliant", "acceptable", "OK"):
        assert re.search(rf"\b{word}\b", text) is None, word


def test_every_key_result_is_a_value_of_a_table_of_the_full_record() -> None:
    for name, case in CASES.items():
        full = build(case(), FULL)
        cells = "\n".join(
            cell
            for rows in tables(full).values()
            for table in rows
            for row in table["rows"]
            for cell in row
        )
        tiles = [
            t
            for s in full.sections
            for b in s.blocks
            if isinstance(b, Tiles)
            for t in b.tiles
            if t.label not in ("Reaction force, total", "Modes found")
        ]
        for tile in tiles:
            assert tile.value in cells, (name, tile)


def test_the_summary_of_a_modal_run() -> None:
    document = build(modal(), SUMMARY)
    text = texts(document)
    assert "Mode 1 | 64.86 | Hz | natural frequency" in text
    assert "Mode 3 | 1130 | Hz" in text or "Mode 3 | 1,130 | Hz" in text
    assert "Mode 4 | " not in text.split("About this report")[0]
    assert "Modes found | 4" in text
    assert "Analysis | Modal" in text and "4 modes asked for" in text
    assert "Mode | Frequency (Hz)" in text


def test_the_summary_of_a_thermal_run() -> None:
    document = build(thermal(), SUMMARY)
    text = texts(document)
    assert "Temperature, highest | 100 | °C" in text
    assert "Temperature, lowest | 26.85 | °C" in text
    assert "Heat in | 5 | W" in text
    assert "Load | Hot face: " in text and "Load | Air: " in text
    assert "Heat balance check" in text
    assert "Von Mises" not in text.split("About this report")[0]


def test_the_summary_s_title_block_heads_the_first_page(tmp_path: Path) -> None:
    for name in ("figure-0.png", "figure-1.png", "figure-2.png", "logo"):
        (tmp_path / name).write_bytes(png())
    document = build(static_params(), SUMMARY)
    out = tmp_path / "report.docx"
    write_docx(document, tmp_path, out, "2026-10-17T04:10:00.000Z")
    docx = Document(str(out))
    # One section: no cover page, and the first page carries the header and footer.
    assert len(docx.sections) == 1
    assert docx.sections[0].header.paragraphs[0].text == document.header
    assert docx.sections[0].footer.paragraphs[1].text == document.footer
    body = "\n".join(p.text for p in docx.paragraphs)
    assert body.index("Block under pressure") < body.index("Key results")
    cells = [c.text for t in docx.tables for row in t.rows for c in row.cells]
    assert "CF-001" in "\n".join(cells)
    # The tiles and the two pictures side by side are tables of the file.
    assert any("Von Mises stress, largest" in c for c in cells)
    assert len(docx.inline_shapes) == 4
    # The same report with its cover page, for options that do not lead with the key results.
    old = build(static_params(), BEFORE)
    write_docx(old, tmp_path, out, "2026-10-17T04:10:00.000Z")
    assert len(Document(str(out)).sections) == 2


@pytest.mark.parametrize("name", ["keyResults", "model"])
def test_each_new_section_is_named_in_the_options(name: str) -> None:
    text = (REPO / "packages/spec/src/reportOptions.ts").read_text(encoding="utf-8")
    assert re.search(rf'\b{name}: "{re.escape(SECTION_TITLES[name])}', text)


def test_the_model_in_brief_says_how_many_nodes_the_ties_left_free() -> None:
    """Second read of M25.9: "tied" alone would hide the nodes the connections section counts as
    not tied, and the candidate bonds the author removed."""
    model = next(s for s in build(bonded(), SUMMARY).sections if s.title == "Model")
    rows = dict(r for b in model.blocks if isinstance(b, Table) for r in b.rows)
    assert rows["Connections"] == (
        "1 bonded face pair, tied; 36 of 40 nodes tied, 4 not tied; 1 candidate bond removed"
    )


def test_the_summary_is_laid_out_as_the_approved_drawing(tmp_path: Path) -> None:
    """The look of the approved drawing (M25.9 follow-up, ADR-356), with every word kept: the
    opening statement is one unnumbered line in small type, the sections after it are numbered
    on, the title block always names who prepared the report and its revision, tables have no
    grid, and figures stay small enough for two to a page."""
    for name in ("figure-0.png", "figure-1.png", "figure-2.png", "logo"):
        (tmp_path / name).write_bytes(png())
    params = static_params()
    params["titleBlock"]["preparedBy"] = ""
    document = build(params, SUMMARY)
    out = tmp_path / "report.docx"
    write_docx(document, tmp_path, out, "2026-10-17T04:10:00.000Z")
    docx = Document(str(out))
    paragraphs = [p.text for p in docx.paragraphs]
    headings = [p.text for p in docx.paragraphs if p.style.name == "Heading 1"]
    assert headings[:3] == ["1  Key results", "2  Model", "3  Reaction and balance check"]
    about = next(s for s in document.sections if s.title == "About this report")
    statement = about.blocks[0]
    assert f"About this report. {statement.text}" in paragraphs  # type: ignore[union-attr]
    cells = [c.text for t in docx.tables for row in t.rows for c in row.cells]
    # Each line of the title block is its name over its value; an empty one shows a dash.
    assert "Prepared by\n–" in cells and "Revision\nA" in cells
    assert "Finite element analysis report · Linear static" in paragraphs
    xml = docx.element.xml
    assert "Table Grid" not in "".join(t.style.name for t in docx.tables if t.style is not None)
    assert 'w:insideV w:val="nil"' in xml
    for shape in docx.inline_shapes:
        assert shape.height <= Mm(88) + 1
    # A report with its cover page numbers the statement as before.
    old = build(static_params(), BEFORE)
    write_docx(old, tmp_path, out, "2026-10-17T04:10:00.000Z")
    assert "1  About this report" in [p.text for p in Document(str(out)).paragraphs]
