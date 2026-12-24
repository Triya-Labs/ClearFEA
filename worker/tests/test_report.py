# SPDX-License-Identifier: AGPL-3.0-or-later
"""The report's content and its Word layout (M7.3, ADR-077)."""

import copy
import json
import re
import struct
import zlib
from pathlib import Path
from typing import Any

import pytest
from docx import Document

from clearfea_worker.report.content import (
    FREQUENCY_RANGE_NOT_COVERED,
    PREP_STEP_NAMES,
    Figure,
    FigureRow,
    Paragraph,
    Table,
    Tile,
    Tiles,
    build_report,
    report_date,
    rigid_modes_words,
    solver_warnings,
)
from clearfea_worker.report.docx import write_docx
from clearfea_worker.report.labels import (
    ANALYSIS_KINDS,
    LOAD_KINDS,
    SECTION_TITLES,
    SOLVER_LABELS,
    SUPPORT_KINDS,
)
from clearfea_worker.results.safety import CAP
from clearfea_worker.spec.geometry_schema import Topology
from clearfea_worker.spec.report_schema import ReportJobParams

SPEC_SCHEMAS = Path(__file__).resolve().parents[2] / "packages" / "spec" / "schemas"

REPO = Path(__file__).resolve().parents[2]

SECTIONS = [
    "project",
    "geometry",
    "materials",
    "mesh",
    "loadsSupports",
    "solver",
    "results",
    "reactions",
    "extremes",
    "linearisation",
    "warnings",
]


def png(width: int = 16, height: int = 10) -> bytes:
    """A small white PNG."""
    raw = b"".join(b"\x00" + b"\xff\xff\xff" * width for _ in range(height))

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def topology() -> Topology:
    faces = [
        {
            "tag": tag,
            "type": "plane",
            "gmshType": "Plane",
            "area": 2e-4,
            "centroid": [0.0, 0.0, 0.0],
            "bbox": [0, 0, 0, 0.04, 0.02, 0.01],
            "bodies": [1],
        }
        for tag in range(1, 7)
    ]
    return Topology.model_validate(
        {
            "version": 1,
            "size": 0.0458,
            "bbox": [0, 0, 0, 0.04, 0.02, 0.01],
            "unit": {
                "declared": "mm",
                "detectedUnit": "mm",
                "problem": None,
                "readingFactor": 0.001,
            },
            "scaling": 1,
            "software": {"gmsh": "4.15.2", "occt": "7.9.2"},
            "bodies": [{"tag": 1, "name": "Block", "volume": 8e-6, "faces": [1, 2, 3, 4, 5, 6]}],
            "faces": faces,
        }
    )


def static_params(**changes: Any) -> dict[str, Any]:
    params: dict[str, Any] = {
        "runId": "run-1",
        "generatedAt": "2026-10-17T04:10:00.000Z",
        "unitSystem": "metric-mm",
        "sections": SECTIONS,
        "titleBlock": {
            "title": "Block under pressure",
            "documentNumber": "CF-001",
            "revision": "A",
            "preparedBy": "A. Engineer",
            "checkedBy": "",
            "approvedBy": "",
        },
        "companyName": "Example Engineering",
        "logo": {
            "contentType": "image/png",
            "sizeBytes": 100,
            "width": 16,
            "height": 10,
            "updatedAt": "2026-10-17T03:00:00.000Z",
        },
        "projectName": "My project",
        "simulationName": "Block",
        "geometry": {"name": "block.step", "unit": "mm"},
        "run": {
            "id": "run-1",
            "simulationId": "sim-1",
            "meshId": "mesh-1",
            "spec": {
                "version": 1,
                "analysis": "linear_static",
                "geometryId": "geo-1",
                "bodies": [{"tag": 1, "material": "m1"}],
                "materials": [
                    {
                        "id": "m1",
                        "name": "Steel",
                        "model": "isotropic_elastic",
                        "youngsModulus": {"value": 200, "unit": "GPa"},
                        "poissonsRatio": 0.3,
                        "yieldStrength": {"value": 36, "unit": "ksi"},
                        "tensileStrength": {"value": 58, "unit": "ksi"},
                    }
                ],
                "supports": [{"id": "s1", "type": "fixed", "name": "Fixed 1", "faces": [1]}],
                "loads": [
                    {
                        "id": "l1",
                        "type": "pressure",
                        "name": "Pressure 1",
                        "faces": [2],
                        "magnitude": {"value": 10, "unit": "MPa"},
                    }
                ],
                "mesh": {"size": {"value": 5, "unit": "mm"}, "order": 2},
                "solver": "pastix",
            },
            "mesh": {
                "size": {"value": 5, "unit": "mm"},
                "order": 2,
                "nodeCount": 1234,
                "elementCount": 567,
            },
            "software": {
                "clearfea": "0.0.0",
                "deckFormat": 9,
                "calculix": "2.21",
                "gmsh": "4.15.2",
                "occt": "7.9.2",
            },
            "files": ["deck.inp", "solver.log"],
            "slot": {"slotClass": "solve", "host": "host-1"},
            "estimate": None,
            "stopLimit": None,
            "usage": {"seconds": 3, "counted": True},
            "status": "succeeded",
            "stage": None,
            "progress": None,
            "problem": None,
            "result": {
                "nodes": 1234,
                "displacement": {"max": {"value": 1.5e-6, "node": 9, "position": [0.04, 0, 0]}},
                "vonMises": {
                    "min": {"value": 2e6, "node": 1, "position": [0, 0, 0]},
                    "max": {"value": 1.2e7, "node": 2, "position": [0, 0.02, 0]},
                },
                "reactions": [
                    {
                        "supportId": "s1",
                        "force": [-2000.0, 0.0, 0.0],
                        "moment": [0.0, 0.0, 0.0],
                        "point": [0, 0.01, 0.005],
                    }
                ],
                "loads": [{"loadId": "l1", "force": [2000.0, 0, 0], "moment": [0, 0, 0]}],
                "balance": {
                    "appliedForce": [2000.0, 0, 0],
                    "appliedMoment": [0, 0, 0],
                    "reactionForce": [-2000.0, 0, 0],
                    "reactionMoment": [0, 0, 0],
                    "forceScale": 2000,
                    "momentScale": 91.6,
                    "forceRatio": 1.2e-6,
                    "momentRatio": 3e-7,
                },
                "safetyFactor": {"min": {"value": 2.069, "node": 2, "position": [0, 0.02, 0]}},
                "software": {"calculix": "2.21"},
            },
            "createdAt": "2026-10-17T04:00:00.000Z",
            "finishedAt": "2026-10-17T04:00:05.000Z",
            "rawOutput": {"pinned": False, "keptUntil": None, "removedAt": None, "rerunOf": None},
        },
        "meshQuality": {
            "shapeMin": 0.31,
            "shapeMean": 0.82,
            "shapeHistogram": [0, 0, 0, 2, 10, 40, 100, 200, 150, 65],
            "jacobianMin": 0.9,
        },
        "figures": [
            {
                "file": "figure-0.png",
                "kind": "support",
                "item": "s1",
                "caption": "Fixed 1 (fixed support)",
                "width": 16,
                "height": 10,
            },
            {
                "file": "figure-1.png",
                "kind": "load",
                "item": "l1",
                "caption": "Pressure 1",
                "width": 16,
                "height": 10,
            },
            {
                "file": "figure-2.png",
                "kind": "view",
                "item": "v1",
                "caption": 'Von Mises stress, view "Overall"',
                "width": 16,
                "height": 10,
            },
        ],
        "statements": [
            {"id": "toolPositioning", "title": "About this report", "text": "General tool."},
            {"id": "softwareVersions", "title": "Software versions", "text": "Versions."},
        ],
        "notes": [],
    }
    params.update(changes)
    return params


def build(params: dict[str, Any], log: str = "") -> Any:
    return build_report(ReportJobParams.model_validate(params), topology(), log)


def texts(document: Any) -> str:
    out = []
    for section in document.sections:
        out.append(section.title)
        for block in section.blocks:
            if isinstance(block, Table):
                out.append(block.caption)
                out.extend(" | ".join(row) for row in [block.columns, *block.rows])
            elif isinstance(block, Paragraph | Figure):
                out.append(block.caption if isinstance(block, Figure) else block.text)
            elif isinstance(block, Tiles):
                out.extend(
                    " | ".join(part for part in (t.label, t.value, t.unit, t.note) if part)
                    for t in block.tiles
                )
            elif isinstance(block, FigureRow):
                out.extend(figure.caption for figure in block.figures)
            else:
                out.append(block.text)
    return "\n".join(out)


def key_tiles(document: Any) -> list[Tile]:
    blocks = [block for section in document.sections for block in section.blocks]
    return [tile for block in blocks if isinstance(block, Tiles) for tile in block.tiles]


def test_sections_print_in_order_with_statements_around_them() -> None:
    document = build(static_params())
    titles = [s.title for s in document.sections]
    # The linearisation tables are left out of a simulation without classification lines (ADR-286).
    assert titles == [
        "About this report",
        *[SECTION_TITLES[s] for s in SECTIONS if s != "linearisation"],
        "Software and verification",
    ]
    with_lines = build(static_params(lines=[a_line()]))
    assert [s.title for s in with_lines.sections][-3:] == [
        "Linearisation tables",
        "Run warnings",
        "Software and verification",
    ]


def test_only_chosen_sections_print() -> None:
    document = build(static_params(sections=["materials", "extremes"]))
    assert [s.title for s in document.sections][1:3] == ["Materials", "Minimum and maximum tables"]


def test_values_print_in_the_report_unit_system() -> None:
    text = texts(build(static_params()))
    # Setup values: converted, with the value as entered when typed in another unit.
    assert "Young's modulus | 200000 MPa (entered as 200 GPa)" in text
    assert "Yield strength | 248.2 MPa (entered as 36 ksi)" in text
    assert "Tensile strength | 399.9 MPa (entered as 58 ksi)" in text
    assert "Pressure | 10 MPa" in text
    # Results: SI to the system's units.
    assert (
        "Von Mises stress | 2 MPa | node 2 at (0, 0, 0) mm | 12 MPa | node 3 at (0, 20, 0) mm"
        in text
    )
    assert "Fixed 1 | -2000 | 0 | 0 | 0 | 0 | 0" in text
    assert "Fx (N)" in text and "Mx (N·mm)" in text


def test_us_units() -> None:
    text = texts(build(static_params(unitSystem="us-in")))
    assert "Pressure | 1450 psi (entered as 10 MPa)" in text
    assert "Size along x, y, z | (1.575, 0.7874, 0.3937) in" in text
    assert "Fx (lbf)" in text


def test_balance_and_extremes_are_numbers_only() -> None:
    text = texts(build(static_params()))
    assert "Force out of balance, over the loads' size | 0.00012 %" in text
    assert "Safety factor against yield | 2.069 |" in text
    for word in ("PASS", "FAIL", "compliant", "acceptable", "OK"):
        assert re.search(rf"\b{word}\b", text) is None, word


def test_integration_points_and_error_estimate(  # M21.7, ADR-303
) -> None:
    params = static_params()
    result = params["run"]["result"]
    assert "integrationPoints" not in result and "stressError" not in result
    # A run solved before M21.7 has neither section.
    before = texts(build(static_params()))
    assert "Largest stresses at the integration points" not in before
    assert "error estimate" not in before

    def at(value: float) -> dict[str, Any]:
        return {"value": value, "element": 6, "point": 3, "body": 1, "position": [0.001, 0, 0]}

    result["tresca"] = {"max": {"value": 13e6, "node": 2, "position": [0, 0.02, 0]}}
    result["equivalentStrain"] = {"max": {"value": 4e-5, "node": 2, "position": [0, 0.02, 0]}}
    result["stressError"] = {
        "max": {"value": 0.08, "node": 1, "position": [0, 0, 0]},
        "atPeak": 0.05,
    }
    result["integrationPoints"] = {
        "points": 1600,
        "vonMises": at(10e6),
        "tresca": at(11e6),
        "principal1": at(9e6),
        "principal3": at(-1.5e6),
        "difference": 0.2,
        "warned": True,
    }
    text = texts(build(params))
    assert "Tresca stress (stress intensity) |  |  | 13 MPa | node 3 at (0, 20, 0) mm" in text
    assert "Equivalent strain (von Mises, ν′ = 0.5) |  |  | " in text
    # The error estimate's largest is no row of the extremes: it is large wherever the stress is
    # small, whatever the mesh (second reading of M21.7).
    assert "Error estimate |" not in text
    assert "Von Mises stress, largest | 10 MPa | element 7, point 3 | Block | (1, 0, 0) mm" in text
    assert "Minimum principal stress σ3, smallest | -1.5 MPa | element 7, point 3" in text
    assert "CalculiX computes stresses at the 1,600 integration points" in text
    assert "The largest nodal von Mises stress, 12 MPa, is 20 % above the largest" in text
    assert "Warning: the two differ by more than 10 %. The nodal value is extrapolated" in text
    assert "as in bending through a thin wall, where the nodal value is the better one" in text
    assert "It is 5 % at the node of the largest von Mises stress." in text
    assert "(its largest in the model is 8 %)" in text
    assert "by an empirical relationship of each element type" in text
    assert "The equivalent strain is the square root of two thirds of e':e'" in text
    for word in ("PASS", "FAIL", "compliant", "acceptable", "OK"):
        assert re.search(rf"\b{word}\b", text) is None, word
    result["integrationPoints"]["warned"] = False
    assert "Warning: the two differ" not in texts(build(params))


def test_integration_points_with_the_spread_round_the_peak(  # M21.15, ADR-315
) -> None:
    params = static_params()
    result = params["run"]["result"]

    def at(value: float) -> dict[str, Any]:
        return {"value": value, "element": 6, "point": 3, "body": 1, "position": [0.001, 0, 0]}

    result["integrationPoints"] = {
        "points": 1600,
        "vonMises": at(10e6),
        "tresca": at(11e6),
        "principal1": at(9e6),
        "principal3": at(-1.5e6),
        "difference": 0.2,
        "warned": True,
        "spread": 0.126,
    }
    text = texts(build(params))
    assert "is 20 % above the largest at the integration points. Each element's own stress" in text
    assert "is within 12.6 % of the averaged one there." in text
    assert (
        "Warning: the two differ by more than 10 %, and the elements round the peak disagree "
        "there by up to 12.6 %, more than 5 %." in text
    )
    assert "so the mesh is too coarse for the stress where it peaks" in text
    assert "or two materials meet there and the stress jumps between them" in text
    assert "where the nodal value is the better one" not in text
    # Past the line, but the elements agree: no warning, the reason instead.
    result["integrationPoints"].update(warned=False, spread=0.0004)
    text = texts(build(params))
    assert "Warning" not in text
    assert "is within 0.04 % of the averaged one there." in text
    assert "The two differ by more than 10 %, but the elements round the peak agree there" in text
    # Within the line: neither.
    result["integrationPoints"].update(difference=0.04)
    text = texts(build(params))
    assert "but the elements round the peak agree" not in text and "Warning" not in text
    for word in ("PASS", "FAIL", "compliant", "acceptable", "OK"):
        assert re.search(rf"\b{word}\b", text) is None, word


def test_figures_follow_their_items() -> None:
    document = build(static_params())
    figures = document.figures()
    assert [f.caption for f in figures] == [
        "Fixed 1 (fixed support)",
        "Pressure 1",
        'Von Mises stress, view "Overall"',
    ]
    without = build(static_params(figures=[]))
    assert "No figure was drawn for this item." in texts(without)
    assert "No result plots were drawn for this report." in texts(without)


def test_title_block_cover_and_header() -> None:
    document = build(static_params())
    assert document.header == "Block under pressure · CF-001 · Revision A"
    assert [(line.label, line.value) for line in document.cover] == [
        ("Document number", "CF-001"),
        ("Revision", "A"),
        ("Date", "2026-10-17"),
        ("Prepared by", "A. Engineer"),
    ]
    assert report_date("2026-10-17T23:59:59.000Z") == "2026-10-17"


def test_thermal_run_has_a_heat_balance() -> None:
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
    text = texts(build(params))
    assert "Heat balance check" in text
    assert "Hot face | 5" in text and "Air | -5" in text
    assert "Temperature | 26.85 °C" in text
    assert "Reactions" not in text


def test_a_value_given_only_as_a_table_is_not_reported_missing() -> None:
    params = static_params()
    material = params["run"]["spec"]["materials"][0]
    material["youngsModulus"] = None
    material["youngsModulusTable"] = {
        "temperatureUnit": "°C",
        "unit": "GPa",
        "rows": [{"temperature": 20, "value": 200}, {"temperature": 300, "value": 180}],
    }
    text = texts(build(params))
    assert "Young's modulus | Varies with temperature (table below)" in text
    assert "Young's modulus | (not entered)" not in text
    assert "Poisson's ratio | 0.3" in text


def test_modal_run_lists_frequencies() -> None:
    params = static_params()
    params["run"]["spec"]["analysis"] = "modal"
    params["run"]["spec"]["loads"] = []
    params["run"]["spec"]["modes"] = 3
    params["run"]["result"] = {
        "nodes": 1234,
        "frequencies": [64.86, 405.2, 1130.0],
        "software": {"calculix": "2.21"},
    }
    text = texts(build(params))
    assert "Mode | Frequency (Hz)" in text and "2 | 405.2" in text
    assert "A modal analysis applies no loads" in text
    assert "Bodies that no support holds have rigid-body modes" in text


def test_a_modal_run_compares_its_rigid_body_modes() -> None:  # M21.8, ADR-310
    params = static_params()
    params["run"]["spec"]["analysis"] = "modal"
    params["run"]["spec"]["loads"] = []
    params["run"]["spec"]["modes"] = 3
    params["run"]["result"] = {
        "nodes": 1234,
        "frequencies": [2e-4, 405.2, 1130.0],
        "rigidModes": {"expected": 0, "found": 1},
        "software": {"calculix": "2.21"},
    }
    text = texts(build(params))
    assert "Rigid-body modes: 1 mode found at or near zero" in text
    assert "Bodies that no support holds have rigid-body modes" not in text


def test_a_free_body_leads_with_its_first_mode_that_deforms_it() -> None:  # M22.33, ADR-417
    params = static_params(sections=["keyResults", "extremes"])
    params["run"]["spec"] |= {"analysis": "modal", "loads": [], "supports": [], "modes": 10}
    rigid = [-0.009023, -0.004, 0.0011, 0.002, 0.0043, 0.0071]
    params["run"]["result"] = {
        "nodes": 1234,
        "frequencies": [*rigid, 14630.0, 15210.0, 18800.0, 21000.0],
        "rigidModes": {"expected": 6, "found": 6},
        "software": {"calculix": "2.21"},
    }

    def tiles() -> list[tuple[str, str, str]]:
        return [(t.label, t.value, t.note) for t in key_tiles(build(params))]

    assert tiles() == [
        ("Mode 7", "14630", "natural frequency"),
        ("Mode 8", "15210", "natural frequency"),
        ("Mode 9", "18800", "natural frequency"),
        ("Modes found", "10", "6 rigid-body, at or near zero"),
    ]
    # The table keeps every mode as solved, those that only move the body named.
    text = texts(build(params))
    assert "1, rigid body | -0.009023" in text
    assert "6, rigid body | 0.0071" in text
    assert "7 | 14630" in text
    # Without a mode above the rigid-body ones a run cannot count them, and starts at mode 1.
    params["run"]["result"] |= {"frequencies": rigid, "rigidModes": {"expected": 6}}
    assert [t[0] for t in tiles()] == ["Mode 1", "Mode 2", "Mode 3", "Modes found"]
    assert "rigid body |" not in texts(build(params))


def test_a_safety_factor_at_the_cap_prints_as_that_or_more() -> None:  # M22.33, ADR-417
    params = static_params(sections=["keyResults", "extremes"])
    params["run"]["result"]["safetyFactor"]["min"]["value"] = CAP
    document = build(params)
    lowest = [t.value for t in key_tiles(document) if t.label == "Safety factor, lowest"]
    assert lowest == ["15 or more"]
    text = texts(document)
    assert "Safety factor against yield | 15 or more |" in text
    assert "Factors above 15 are not told apart." in text
    below = texts(build(static_params()))
    assert "Safety factor against yield | 2.069 |" in below
    assert "or more" not in below


def test_a_coordinate_that_should_be_zero_prints_as_zero() -> None:  # M22.33, ADR-417
    params = static_params(sections=["extremes"])
    params["run"]["result"]["displacement"]["max"]["position"] = [-4.4e-17, 2e-17, 0.02]
    text = texts(build(params))
    assert "at (0, 0, 20) mm" in text
    assert "e-1" not in text
    # A coordinate a person can place stays, however small beside the others.
    params["run"]["result"]["displacement"]["max"]["position"] = [1e-6, 0, 0.02]
    assert "at (0.001, 0, 20) mm" in texts(build(params))


def test_the_rigid_body_mode_words_are_the_run_panels() -> None:  # M21.8, ADR-310
    fixture = Path(__file__).parents[2] / "packages/spec/fixtures/rigid-modes-words.json"
    for case in json.loads(fixture.read_text(encoding="utf-8")):
        assert rigid_modes_words(case["expected"], case.get("found")) == case["text"]


def test_a_range_that_may_hold_more_modes_says_so() -> None:  # M21.9, ADR-312
    params = static_params()
    params["run"]["spec"] |= {
        "analysis": "modal",
        "loads": [],
        "modes": 3,
        "frequencyRange": {"lower": {"value": 300, "unit": "Hz"}, "upper": None},
    }
    params["run"]["result"] = {
        "nodes": 1234,
        "frequencies": [405.2, 1130.0],
        "frequencyRangeCovered": False,
        "software": {"calculix": "2.21"},
    }
    text = texts(build(params))
    assert "Frequency range | 300 Hz to none" in text
    assert FREQUENCY_RANGE_NOT_COVERED in text
    params["run"]["result"]["frequencyRangeCovered"] = True
    assert FREQUENCY_RANGE_NOT_COVERED not in texts(build(params))


def test_the_range_words_are_the_run_panels() -> None:  # M21.9, ADR-312
    source = Path(__file__).parents[2] / "packages/spec/src/runWarnings.ts"
    found = re.search(
        r'export const FREQUENCY_RANGE_NOT_COVERED =\s*"([^"]*)";',
        source.read_text(encoding="utf-8"),
    )
    assert found is not None and found.group(1) == FREQUENCY_RANGE_NOT_COVERED


def test_the_solver_is_the_one_that_solved_the_run() -> None:  # M12.2, ADR-108
    assert "Equation solver | PaStiX" in texts(build(static_params()))
    params = static_params()
    params["run"]["result"]["solver"] = "spooles"
    assert "Equation solver | SPOOLES (after PaStiX crashed)" in texts(build(params))


def test_notes_print_before_the_closing_statements() -> None:
    note = {"id": "tiedInterfaces", "title": "Stresses near bonded faces", "text": "Ties."}
    document = build(static_params(notes=[note]))
    assert [s.title for s in document.sections][-2:] == [
        "Notes on accuracy",
        "Software and verification",
    ]


def test_solver_warnings_are_listed_once_with_counts() -> None:
    log = " *WARNING in a: one\n x\n *WARNING in a: one\n *WARNING in b: two\n"
    assert solver_warnings(log) == ["*WARNING in a: one (2 times)", "*WARNING in b: two"]
    assert "CalculiX printed no warnings" in texts(build(static_params(), ""))
    assert "*WARNING in b: two" in texts(build(static_params(), log))


def test_the_warnings_acknowledged_before_the_run_are_listed_once() -> None:  # M21.8, ADR-310
    assert "acknowledged these Warnings" not in texts(build(static_params(), ""))
    params = copy.deepcopy(static_params())
    words = 'Young\'s modulus of material "Steel" is 100 MPa, outside 1,000 to 1,000,000 MPa.'
    params["run"]["acknowledgedWarnings"] = [words]
    lines = texts(build(params, "")).splitlines()
    at = lines.index("The run's user acknowledged these Warnings before it started (1):")
    assert lines[at + 1] == words
    assert lines.count(words) == 1
    assert "CalculiX printed no warnings for this run." in lines


def test_the_warning_of_a_body_that_intersects_itself_is_printed(tmp_path: Path) -> None:
    # M22.39, ADR-424: in the words the run recorded, in the Word file too.
    fixture = REPO / "packages" / "spec" / "fixtures" / "self-intersection-words.json"
    for name in ("figure-0.png", "figure-1.png", "figure-2.png", "logo"):
        (tmp_path / name).write_bytes(png())
    for row in json.loads(fixture.read_text(encoding="utf-8")):
        params = copy.deepcopy(static_params())
        params["run"]["acknowledgedWarnings"] = [row["text"]]
        document = build(params)
        warnings = next(s for s in document.sections if s.title == "Run warnings")
        printed = [b.text for b in warnings.blocks if isinstance(b, Paragraph)]
        assert printed[:2] == [
            "The run's user acknowledged these Warnings before it started (1):",
            row["text"],
        ]
        out = tmp_path / "report.docx"
        write_docx(document, tmp_path, out, "2026-10-17T04:10:00.000Z")
        assert row["text"] in [p.text for p in Document(str(out)).paragraphs]


def test_a_failed_run_is_refused() -> None:
    params = copy.deepcopy(static_params())
    params["run"]["status"] = "failed"
    with pytest.raises(ValueError, match="succeeded"):
        build(params)


def test_docx_has_the_cover_sections_tables_and_figures(tmp_path: Path) -> None:
    for name in ("figure-0.png", "figure-1.png", "figure-2.png", "logo"):
        (tmp_path / name).write_bytes(png())
    out = tmp_path / "report.docx"
    document = build(static_params())
    placed = write_docx(document, tmp_path, out, "2026-10-17T04:10:00.000Z")
    assert placed == 3
    docx = Document(str(out))
    paragraphs = [p.text for p in docx.paragraphs]
    assert "Block under pressure" in paragraphs
    assert "Example Engineering" in paragraphs
    assert "1  About this report" in paragraphs
    assert "11  Run warnings" in paragraphs
    assert "Figure 2. Pressure 1" in paragraphs
    assert any(p.startswith("Table 1. Project and revision") for p in paragraphs)
    assert len(docx.inline_shapes) == 4  # the logo and three figures
    assert docx.sections[1].header.paragraphs[0].text == document.header
    assert "Page" in docx.sections[1].footer.paragraphs[0].text
    assert docx.core_properties.title == "Block under pressure"


@pytest.mark.parametrize(
    ("labels", "source"),
    [
        (ANALYSIS_KINDS, "simulation.ts"),
        (SUPPORT_KINDS, "simulation.ts"),
        (LOAD_KINDS, "simulation.ts"),
        (SOLVER_LABELS, "estimator.ts"),
    ],
)
def test_labels_match_the_app(labels: dict[str, str], source: str) -> None:
    text = (REPO / "packages/spec/src" / source).read_text(encoding="utf-8")
    for key, label in labels.items():
        assert re.search(rf'\b{key}: "{re.escape(label)}"', text), f"{key}: {label}"


def test_section_titles_match_the_options() -> None:
    text = (REPO / "packages/spec/src/reportOptions.ts").read_text(encoding="utf-8")
    for key, title in SECTION_TITLES.items():
        assert re.search(rf'\b{key}: "{re.escape(title)}', text), f"{key}: {title}"


def test_rounding_noise_in_the_balance_tables_prints_as_zero() -> None:
    params = static_params()
    result = params["run"]["result"]
    # A sum that is zero, left as rounding noise, beside a small force that is real.
    result["reactions"][0]["force"] = [-2000.0, 3.1e-5, -1.8e-15]
    result["reactions"][0]["moment"] = [1.3e-6, 0.0, 0.5]
    result["loads"][0]["force"] = [2000.0, -1.791e-15, 0.0]
    result["balance"]["reactionForce"] = [-2000.0, 3.1e-5, 0.01]
    text = texts(build(params))
    assert "Fixed 1 | -2000 | 0 | 0 | 0 | 0 | 500" in text
    assert "Pressure 1 | 2000 | 0 | 0 | 0 | 0 | 0" in text
    assert "Reaction force | (-2000, 0, 0.01) N" in text
    assert "smaller than one millionth of these scales print as 0" in text
    assert re.search(r"\de-\d", text.split("Reactions")[1].split("Minimum and maximum")[0]) is None


def test_a_smallest_stress_of_round_off_prints_as_zero_and_says_so() -> None:  # M22.26, ADR-408
    params = static_params()
    said = "A smallest von Mises stress under one millionth of the largest is round-off"
    stress = params["run"]["result"]["vonMises"]
    assert said not in texts(build(params))
    stress["max"]["value"] = 12e6
    stress["min"]["value"] = 11.9  # a hair under a millionth of 12 MPa
    text = texts(build(params))
    assert "Von Mises stress | 0 MPa | node " in text and said in text
    stress["min"]["value"] = 12.1
    text = texts(build(params))
    assert "Von Mises stress | 0.0000121 MPa | node " in text and said not in text
    # A stress that is zero is a zero, and nothing is said of it.
    stress["min"]["value"] = 0.0
    text = texts(build(params))
    assert "Von Mises stress | 0 MPa | node " in text and said not in text


def test_an_element_size_set_by_fineness_is_said_in_words() -> None:  # M22.26, ADR-408
    params = static_params()
    params["run"]["mesh"]["size"] = None
    params["run"]["mesh"]["sizing"] = {
        "preset": "mechanical",
        "fineness": 5,
        "curvature": True,
        "proximity": True,
        "cellsAcross": 3,
        "algorithm": "hxt",
    }
    params["sections"] = ["model", "mesh"]
    text = texts(build(params))
    given = "et by fineness 5 of 10 (at most 3.1 % of the model's diagonal)"
    assert f"global element size s{given}" in text
    assert f"Global element size | S{given}" in text


def test_coordinate_systems_and_the_axes_of_items_given_in_one() -> None:  # M16.1
    params = static_params()
    spec = params["run"]["spec"]
    zero = {"value": 0, "unit": "mm"}
    spec["coordinateSystems"] = [
        {
            "id": "cs-1",
            "type": "cartesian",
            "name": "Tilted",
            "origin": {"x": zero, "y": {"value": 20, "unit": "mm"}, "z": zero},
            "xDirection": {"x": 3, "y": 4, "z": 0},
            "xyDirection": {"x": 0, "y": 0, "z": 1},
        }
    ]
    spec["loads"].append(
        {
            "id": "f1",
            "type": "force",
            "name": "Tilted pull",
            "faces": [2],
            "x": {"value": 5, "unit": "N"},
            "y": {"value": 0, "unit": "N"},
            "z": {"value": 0, "unit": "N"},
            "coordinateSystem": "cs-1",
        }
    )
    text = texts(build(params))
    assert "Coordinate systems\nComponents of the items below" in text
    assert "Tilted | (0, 20, 0) mm | (0.6, 0.8, 0) | (0, 0, 1) | (0.8, -0.6, 0)" in text
    assert 'Axes | Coordinate system "Tilted"\nTotal force | (5, 0, 0) N' in text
    # Items along the global axes say nothing about axes, as before.
    assert "Fixed 1\nItem | Value\nKind | Fixed support\nFaces" in text


def test_a_body_goes_by_the_name_given_in_the_setup() -> None:
    """A body named in the setup (M20.10e, ADR-222) is called so in the report, as in the tree;
    without one it keeps the file's part name."""
    assert "Bodies | Block" in texts(build(static_params())).splitlines()
    params = static_params()
    params["run"]["spec"]["bodies"] = [
        {"tag": 1, "material": "m1", "name": "Base plate", "colour": "#1c7ed6"}
    ]
    lines = texts(build(params)).splitlines()
    assert "Bodies | Base plate" in lines
    assert "Faces | 1 face (tag 1) of Base plate" in lines
    assert "Bodies | Block" not in lines


def test_a_cylindrical_support_prints_each_direction() -> None:  # M21.2, ADR-291
    params = static_params()
    params["run"]["spec"]["supports"].append(
        {
            "id": "s2",
            "type": "cylindrical",
            "name": "Bore",
            "faces": [2],
            "radial": "fixed",
            "tangential": "free",
            "axial": "fixed",
        }
    )
    lines = texts(build(params)).splitlines()
    assert "Bore (cylindrical support)" in lines
    assert "Kind | Cylindrical support" in lines
    assert ["Radial | Fixed", "Tangential | Free", "Axial | Fixed"] == [
        line for line in lines if line.split(" | ")[0] in ("Radial", "Tangential", "Axial")
    ]


def test_the_loads_of_m21_3_print_their_values() -> None:  # M21.3, ADR-296
    params = static_params()
    spec = params["run"]["spec"]
    spec["loads"] += [
        {
            "id": "pf",
            "type": "pressure_formula",
            "name": "Water",
            "faces": [2],
            "formula": {"expression": "max(0,  9.81*(2 - z))", "lengthUnit": "m", "unit": "kPa"},
        },
        {
            "id": "b",
            "type": "bearing",
            "name": "Pin",
            "faces": [2],
            "x": {"value": 0, "unit": "kN"},
            "y": {"value": -2, "unit": "kN"},
            "z": {"value": 0, "unit": "kN"},
        },
        {
            "id": "q",
            "type": "line",
            "name": "Edge",
            "edges": [3, 4],
            "x": {"value": 0, "unit": "N/m"},
            "y": {"value": 0, "unit": "N/m"},
            "z": {"value": -1500, "unit": "N/m"},
        },
    ]
    lines = texts(build(params)).splitlines()
    assert "Water (pressure by formula)" in lines
    assert (
        "Pressure | p(x, y, z) = max(0, 9.81*(2 - z)) (kPa; x, y and z in m, global axes), "
        "positive towards the body"
    ) in lines
    assert "Pin (bearing load)" in lines
    assert "Total force | (0, -2000, 0) N (entered as 0 kN, -2 kN, 0 kN)" in lines
    assert "Edge (line load)" in lines
    assert "Edges | 2 edges (tags 3, 4)" in lines
    assert "Force per length | (0, 0, -1.5) N/mm (entered as 0 N/m, 0 N/m, -1500 N/m)" in lines
    # The units table lists a force per length only where a line load is set up, in the report's
    # units and the solver input's (M21.12, ADR-305).
    assert "Force per length | N/mm | N/m" in lines
    assert "Force per length | N/mm | N/m" not in texts(build(static_params())).splitlines()


def test_a_line_load_on_reduced_hexahedra_is_warned_of_in_the_report() -> None:
    """M21.3's second reading: a line load on a body of C3D20R one element across in two
    directions solves to displacements of no meaning, which the deck's comment alone told no
    one. The report's warnings section says it, in the deck's words, for the run's own setup;
    full integration or tetrahedra take it away."""
    params = static_params()
    spec = params["run"]["spec"]
    spec["loads"] = [
        {
            "id": "q",
            "type": "line",
            "name": "Edge",
            "edges": [3],
            "x": {"value": 0, "unit": "N/m"},
            "y": {"value": 0, "unit": "N/m"},
            "z": {"value": -1500, "unit": "N/m"},
        },
    ]
    params["meshQuality"] = {
        **params["meshQuality"],
        "bodies": [{"tag": 1, "element": "C3D20", "elements": 2}],
    }
    shape = topology().model_dump(by_alias=True, exclude_unset=True)
    shape["edges"] = [
        {
            "tag": 3,
            "length": 0.04,
            "bbox": [0, 0, 0, 0.04, 0, 0],
            "faces": [1, 2],
            "points": [0, 0, 0, 0.04, 0, 0],
        },
    ]
    edged = Topology.model_validate(shape)

    def warned(p: dict[str, Any]) -> list[str]:
        report = build_report(ReportJobParams.model_validate(p), edged, "")
        return [line for line in texts(report).splitlines() if "hourglass" in line]

    assert warned(params) == [
        'Line load "Edge" acts on edges of Block, which is meshed with 20-node hexahedra with '
        "reduced integration (C3D20R). Loaded on a line, they can deform in hourglass patterns "
        "that carry no stress, and where the body is one element across in two directions the "
        "results can be meaningless. Set Elements through the thickness to 2 or more, set "
        "Integration of hexahedra to Full (C3D20), or mesh that body with tetrahedra."
    ]
    lines = texts(build_report(ReportJobParams.model_validate(params), edged, "")).splitlines()
    assert "ClearFEA warns of this run's setup (1):" in lines
    assert "CalculiX printed no warnings for this run." in lines
    spec["mesh"]["integration"] = "full"
    assert warned(params) == []
    del spec["mesh"]["integration"]
    params["meshQuality"]["bodies"] = [{"tag": 1, "element": "C3D10", "elements": 2}]
    assert warned(params) == []


def gated(verdict: str, acknowledged: bool = False) -> dict[str, Any]:  # M20.9a, ADR-232
    params = static_params()
    warned = 3 if verdict == "warn" else 0
    failed = 2 if verdict == "fail" else 0
    params["meshQuality"] = {
        **params["meshQuality"],
        "gate": {
            "verdict": verdict,
            "failedElements": failed,
            "warnedElements": warned,
            "rules": [
                {
                    "id": "jacobian_fail",
                    "level": "fail",
                    "unit": "elements",
                    "label": "Jacobian ratio below 0.025, or not positive",
                    "count": failed,
                },
                {
                    "id": "skewness_warn",
                    "level": "warn",
                    "unit": "elements",
                    "label": "Skewness above 0.9 (tetrahedra)",
                    "count": warned,
                },
            ],
        },
        "metrics": [
            {
                "metric": "jacobian",
                "shape": "tetrahedron",
                "count": 567,
                "min": 0.41,
                "max": 1.0,
                "mean": 0.93,
                "std": 0.05,
                "tail": 0.5,
                "range": [0, 1],
                "histogram": [0, 0, 0, 0, 1, 2, 10, 50, 200, 304],
                "worst": [{"element": 7, "body": 1, "value": 0.41}],
            },
        ],
        "curving": {
            "curved": 120,
            "straightened": 2,
            "overLimit": 0,
            "largestBoundaryMove": 0.0004,
        },
    }
    if acknowledged:
        params["run"]["mesh"]["warningsAcknowledged"] = True
    return params


def test_the_mesh_section_says_what_the_quality_limits_found() -> None:
    text = texts(build(gated("warn", acknowledged=True)))
    assert (
        "Mesh quality limits | 3 elements outside the warning limits, acknowledged when the run "
        "started" in text
    )
    # The limits that counted are the rows of the table (M25.9): no paragraph lists them again.
    assert "Skewness above 0.9 (tetrahedra) (warning only, 3 elements)" not in text
    assert "The limits describe the mesh, not the design." in text
    assert "Limit | Outside it | Count" in text
    assert "Skewness above 0.9 (tetrahedra) | Warning only | 3 elements" in text
    assert "Jacobian ratio below 0.025, or not positive | Blocks a run | 0 elements" in text
    assert "Jacobian ratio (tetrahedron) | 567 | 0.41 | 0.93 | 1" in text
    assert "120 tetrahedra are curved; 2 were given straight edges" in text
    assert "the largest move of a boundary node is 0.4 mm." in text
    passed = texts(build(gated("pass")))
    assert "Mesh quality limits | No element outside the mesh quality limits" in passed
    warned = texts(build(gated("warn")))
    assert "Mesh quality limits | 3 elements outside the warning limits\n" in warned
    failed = texts(build(gated("fail")))
    assert (
        "Mesh quality limits | 2 elements outside the limits that block a run, so the mesh "
        "cannot be solved" in failed
    )


def test_a_mesh_made_before_the_gate_is_not_checked() -> None:
    text = texts(build(static_params()))
    assert (
        "Mesh quality limits | Not checked: the mesh was made before the quality limits were "
        "checked" in text
    )
    assert "Mesh quality metrics" not in text


def test_no_verdict_word_in_the_report_whatever_the_mesh() -> None:
    # CLAUDE.md: no verdict as a result in a report. SPEC 4.11's verdict on the mesh is said in
    # words about the mesh, and no spec section is cited.
    for verdict in ("pass", "warn", "fail"):
        text = texts(build(gated(verdict)))
        for word in ("PASS", "FAIL", "WARN", "compliant", "acceptable", "OK"):
            assert re.search(rf"\b{word}\b", text) is None, (verdict, word)
        assert "SPEC" not in text


def swept(*, fell: bool = False, full: bool = False) -> dict[str, Any]:  # M20.8a, ADR-234
    params = static_params()
    params["run"]["spec"]["bodies"] = [
        {"tag": 1, "material": "m1", "name": "Shaft"},
        {"tag": 2, "material": "m1", "name": "Hub"},
    ]
    params["run"]["spec"]["mesh"]["method"] = "automatic"
    if full:
        params["run"]["spec"]["mesh"]["integration"] = "full"
    hub: dict[str, Any] = {"tag": 2, "element": "C3D10", "elements": 900}
    if fell:
        hub["reason"] = {
            "code": "not_available",
            "text": "Its sweep class is blocks, and that sweep method is not available yet.",
        }
    else:
        hub["chosen"] = True
    params["meshQuality"] = {
        **params["meshQuality"],
        "bodies": [
            {
                "tag": 1,
                "element": "C3D20",
                "elements": 400,
                "sweep": {
                    "sourceFaces": [1],
                    "targetFaces": [2, 3],
                    "layers": 10,
                    "sourceQuads": 40,
                    "sourceMethod": "polar rings",
                    "sourceJacobianMin": 0.99,
                    "sourceJacobianMedian": 0.99,
                    "volumeError": 0.0,
                    "straightened": 0,
                },
            },
            hub,
        ],
    }
    return params


def test_the_mesh_section_names_each_body_s_method_and_why_a_body_has_tetrahedra() -> None:
    text = texts(build(swept(fell=True)))
    assert (
        "Element order | Second order (20-node hexahedra, C3D20R, and 10-node tetrahedra, C3D10)"
        in text
    )
    assert "Hexahedra written as | C3D20R, reduced integration (the default)" in text
    assert "Smallest element shape (gamma; SICN for hexahedra)" in text
    assert "Mesh method by body\nBody | Method | Elements | Why tetrahedra" in text
    assert "Shaft | Swept, 10 layers from face 1 to faces 2, 3 |" in text
    assert "| 400 hexahedra (C3D20R) |" in text
    assert (
        "Body 2 | Tetrahedra | 900 tetrahedra (C3D10) | Its sweep class is blocks, and that sweep "
        "method is not available yet." in text
    )
    chosen = texts(build(swept(full=True)))
    assert "Hexahedra written as | C3D20, full integration" in chosen
    # The test geometry has one body: the second goes by its tag.
    assert (
        "Body 2 | Tetrahedra | 900 tetrahedra (C3D10) | Tetrahedra chosen for this body" in chosen
    )


@pytest.mark.parametrize(
    ("kind", "turn", "ends", "words"),
    [
        ("one_to_one", None, ([1], [2, 3]), "Swept, 10 layers from face 1 to faces 2, 3"),
        ("stacked", None, ([1], [2, 3]), "Stacked sweep, 10 layers from face 1 to faces 2, 3"),
        ("revolve", 360.0, ([], []), "Revolved sweep, a full turn in 10 layers"),
        (
            "revolve",
            90.0,
            ([4], [5]),
            "Revolved sweep, 90 degrees in 10 layers from face 4 to face 5",
        ),
    ],
)
def test_the_mesh_section_names_the_kind_of_each_sweep(
    kind: str, turn: float | None, ends: tuple[list[int], list[int]], words: str
) -> None:
    """M20.8b (ADR-289): a stacked or revolved body says so, and a full turn names no ends."""
    params = swept(fell=False)
    sweep = params["meshQuality"]["bodies"][0]["sweep"]
    sweep["kind"] = kind
    sweep["sourceFaces"], sweep["targetFaces"] = ends
    if turn is not None:
        sweep["turn"] = turn
    assert f"Shaft | {words} | 400 hexahedra (C3D20R) |" in texts(build(params))


def test_a_sweep_with_fewer_elements_across_than_asked_says_so() -> None:
    """M20.8b (ADR-289, second read): a section Gmsh's quad meshers made can have fewer elements
    across its walls than asked; the swept mesh is kept and the report says how many."""
    params = swept(fell=False)
    sweep = params["meshQuality"]["bodies"][0]["sweep"]
    sweep["kind"] = "stacked"
    sweep["sourceFaces"], sweep["targetFaces"] = [1], [2]
    sweep["across"] = {"asked": 3, "got": 2}
    words = "Stacked sweep, 10 layers from face 1 to face 2; about 2 across its narrowest walls"
    assert f"Shaft | {words} where 3 were asked | 400 hexahedra (C3D20R) |" in texts(build(params))


def test_a_mesh_that_asked_for_no_hexahedra_reads_as_before() -> None:
    text = texts(build(static_params()))
    assert "Mesh method by body" not in text
    assert "Hexahedra written as" not in text
    assert "Smallest element shape (gamma)" in text


def repaired(outcome: str = "improved", **changes: Any) -> dict[str, Any]:  # M20.9b, ADR-236
    params = gated("warn")
    record: dict[str, Any] = {
        "mode": "automatic",
        "outcome": outcome,
        "target": {"minSicn": 0.01},
        "tetrahedra": 6204,
        "before": 83,
        "after": 9,
        "operators": [
            {
                "name": "collapse",
                "elements": 241,
                "before": 89,
                "after": 15,
                "steps": 24,
                "kept": True,
            },
            {
                "name": "finer_remesh",
                "elements": 9,
                "before": 9,
                "after": 9,
                "steps": 0,
                "kept": False,
            },
        ],
        "largestNodeMove": 4e-6,
        "volumeChangePercent": 2.3e-6,
        "lockedFaces": 2,
        "without": {"verdict": "warn", "failedElements": 0, "warnedElements": 83},
        "notes": ["74 of 83 element(s) at or below the target were repaired; 9 are left."],
    }
    record.update(changes)
    params["meshQuality"]["repair"] = record
    params["run"]["mesh"]["repair"] = record
    return params


def test_the_mesh_section_says_what_automatic_repair_did() -> None:
    text = texts(build(repaired()))
    assert "Automatic repair | 83 elements at or below the target; 74 repaired, 9 left" in text
    # What was targeted and what was held, with the counts (M25.9): how the repair works is the
    # user guide's to say.
    assert "Automatic repair targets tetrahedra with straight-sided SICN at or below 0.01." in text
    assert "It moved no node of the 2 faces between bodies and bonded faces." in text
    assert "Of 6,204 linear tetrahedra, 83 were targets before the repair and 9 after it." in text
    assert "The largest move of a node is 0.004 mm" in text
    assert (
        "The mesh made without repair has 0 elements outside the limits that block a run and 83"
        in text
    )
    assert "Operator | Elements worked on | Targets before | Targets after | Kept" in text
    assert "Collapse a short boundary edge | 241 | 89 | 15 | Yes" in text
    assert "Re-mesh with a finer local size | 9 | 9 | 9 | No" in text
    assert "Repair notes: 74 of 83 element(s) at or below the target were repaired" in text
    nothing = texts(build(repaired("nothing_to_repair", before=0, after=0, operators=[])))
    assert (
        "Automatic repair | On; no element at or below the target, so the mesh is the one made "
        "without repair" in nothing
    )
    kept = texts(build(repaired("not_kept")))
    assert "the repair was not kept, since the finished mesh would have been worse" in kept
    # The mesh is the one made without repair: nothing said of the repaired mesh reads as this
    # mesh's (second reading of M20.9b).
    assert "83 were targets; the repaired mesh, which had 9 left, was set aside, so no node" in kept
    assert "The largest move of a node" not in kept
    assert "The mesh made without repair has" not in kept
    assert "Kept in the repaired mesh" in kept
    for params in (repaired(), repaired("not_kept"), repaired("unchanged")):
        for word in ("PASS", "FAIL", "WARN"):
            assert re.search(rf"\b{word}\b", texts(build(params))) is None


def test_repair_off_and_a_mesh_from_before_say_so_or_nothing() -> None:
    off = texts(build(repaired("off", mode="off")))
    assert "Automatic repair | Off" in off
    assert "Repair notes" not in off and "Collapse a short boundary edge" not in off
    before = texts(build(gated("warn")))
    assert "Automatic repair" not in before


def test_the_mesh_section_names_the_preparation_the_mesh_was_made_from() -> None:
    first = texts(build(static_params(preparation={"number": 1, "name": None, "steps": []})))
    assert "Preparation | Preparation 1 · As imported" in first
    assert (
        "The mesh is made from Preparation 1 · As imported: the model as the import read it"
        in first
    )
    later = static_params(
        preparation={"number": 3, "name": None, "steps": ["heal", "defeature", "split"]}
    )
    text = texts(build(later))
    assert "Preparation | Preparation 3 · Split by plane" in text
    assert "applied in order: 1. Heal, 2. Defeature, 3. Split by plane." in text
    named = texts(
        build(
            static_params(preparation={"number": 2, "name": "No fillets", "steps": ["defeature"]})
        )
    )
    assert "Preparation | No fillets" in named
    assert "Preparation |" not in texts(build(static_params()))


def test_every_kind_of_prep_step_has_a_name_in_the_report() -> None:
    schema = json.loads((SPEC_SCHEMAS / "prep-recipe.schema.json").read_text())
    assert set(PREP_STEP_NAMES) == set(schema["$defs"]["PrepStepKind"]["enum"])


def test_the_mesh_section_says_what_proximity_capture_left_out_on_a_body() -> None:
    """M20.25 (ADR-248): a body meshed again without proximity's sizes, so as to stay under the
    per-body limit, is named with the words of its mesh summary; nothing falls back silently."""
    params = static_params()
    words = (
        "Proximity capture off: sized across the whole faces around its 3 narrow gaps (the "
        "narrowest 2 mm), this body would have passed the limit of 1,000,000 elements."
    )
    params["meshQuality"] = {
        **params["meshQuality"],
        "bodies": [
            {
                "tag": 1,
                "element": "C3D10",
                "elements": 900,
                "proximity": {"code": "proximity_off", "text": words},
            }
        ],
    }
    text = texts(build(params))
    assert "Proximity capture by body\nBody | What was left out" in text
    assert f"| {words}" in text
    assert "Proximity capture by body" not in texts(build(static_params()))


MPA = 1e6


def a_line(**changes: Any) -> dict[str, Any]:  # M21.1, ADR-286
    """A classification line as the browser sends it: through a Lamé wall, 40 to 60 mm."""
    values = {
        "membrane": [-4, 20, 2, 0, 0, 0, 22.27, 24],
        "bendingStart": [0, 4.839, 0, 0, 0, 0, 4.839, 4.839],
        "bendingEnd": [0, -4.839, 0, 0, 0, 0, 4.839, 4.839],
        "membraneBendingStart": [-4, 24.84, 2, 0, 0, 0, 26.86, 28.84],
        "membraneBendingEnd": [-4, 15.16, 2, 0, 0, 0, 17.92, 19.16],
        "peakStart": [-6, 1.161, 0, 0, 0, 0, 6.633, 7.161],
        "peakEnd": [4, 0.839, 0, 0, 0, 0, 3.647, 4],
        "totalStart": [-10, 26, 2, 0, 0, 0, 32.19, 36],
        "totalMiddle": [-3.6, 19.6, 2, 0, 0, 0, 21.73, 23.2],
        "totalEnd": [0, 16, 2, 0, 0, 0, 15.1, 16],
    }
    line = {
        "id": "line-1",
        "name": "Wall at 15°",
        "method": "asme",
        "samples": 47,
        "start": [0.04, 0, 0.005],
        "end": [0.06, 0, 0.005],
        "system": "Tube axis",
        "membrane": "PL",
        "bending": "Q",
        "peak": None,
        "allowable": 138 * MPA,
        "yieldStrength": 207 * MPA,
        "problem": None,
        "axes": [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
        "thickness": 0.02,
        "rows": [{"row": row, "values": [v * MPA for v in vs]} for row, vs in values.items()],
        "ratios": [
            {
                "category": "PL",
                "limit": "1.5S",
                "value": 22.27 * MPA,
                "limitValue": 207 * MPA,
                "ratio": 0.1076,
            },
            {
                "category": "PL + Pb + Q",
                "limit": "SPS = max(3S, 2Sy)",
                "value": 26.86 * MPA,
                "limitValue": 414 * MPA,
                "ratio": 0.0649,
            },
        ],
        "warnings": [],
    }
    return {**line, **changes}


def test_the_linearisation_section_prints_each_line_s_table_in_the_report_units() -> None:
    params = static_params(lines=[a_line()])
    params["figures"].append(
        {
            "file": "figure-3.png",
            "kind": "line",
            "item": "line-1",
            "caption": "Wall at 15°",
            "width": 800,
            "height": 500,
        }
    )
    document = build(params)
    text = texts(document)
    assert "Table" not in text  # captions are numbered when laid out, not here
    assert "Linearisation tables" in [section.title for section in document.sections]
    assert "Method | ASME VIII-2 Annex 5-A" in text
    assert "Start (x = 0) | (40, 0, 5) mm" in text
    assert "Thickness t | 20 mm" in text
    assert "Frame | hoop round coordinate system “Tube axis”" in text
    assert "Axis y, hoop | (0, 1, 0)" in text
    assert "Categories | PL, Q" in text
    assert "Allowable stress S | 138 MPa" in text and "Yield strength Sy | 207 MPa" in text
    assert (
        " | σx (MPa) | σy (MPa) | σz (MPa) | τxy (MPa) | τyz (MPa) | τzx (MPa)"
        " | von Mises (MPa) | Tresca (MPa)" in text
    )
    assert "Membrane | -4 | 20 | 2 | 0 | 0 | 0 | 22.27 | 24" in text
    assert "Membrane + bending, start | -4 | 24.84 | 2 | 0 | 0 | 0 | 26.86 | 28.84" in text
    assert "PL + Pb + Q | 26.86 | SPS = max(3S, 2Sy) | 414 | 0.06" in text
    assert "Category | Stress, von Mises (MPa) | Limit | Limit (MPa) | Ratio" in text
    footnote = (
        "Reference limits entered by the user; classification is the engineer's responsibility."
    )
    assert footnote in text
    # The footnote stands under each line's ratios, not once at the section's end (SPEC 11.4).
    two = texts(build(static_params(lines=[a_line(), a_line(id="line-2", name="Wall at 30°")])))
    assert two.count(footnote) == 2
    assert two.index(footnote) < two.index("Wall at 30°")
    assert [f.caption for f in document.figures()][-1] == "Wall at 15°"
    for word in ("PASS", "FAIL", "compliant", "acceptable", "OK"):
        assert re.search(rf"\b{word}\b", text) is None, word
    us = texts(build(static_params(unitSystem="us-in", lines=[a_line()])))
    assert "Membrane | -580.2 | 2901 | 290.1 | 0 | 0 | 0 | 3230 | 3481" in us


def test_a_line_not_read_says_why_and_the_section_says_when_there_are_none() -> None:
    problem = "The line leaves the model: 3 of its 47 points lie outside it."
    text = texts(
        build(
            static_params(
                lines=[a_line(problem=problem, rows=None, ratios=None, axes=None, thickness=None)]
            )
        )
    )
    assert problem in text
    assert "Membrane |" not in text
    assert "Linearisation tables" not in texts(build(static_params(lines=[])))
    unsent = texts(build(static_params(unsentLines=["Nozzle, inner", "Shell"])))
    assert (
        "classification lines (“Nozzle, inner”, “Shell”), but this report was asked for "
        "without their tables" in unsent
    )
    # Without lines, sent or unsent, the section is left out even when it is asked for.
    without = texts(build(static_params(sections=["linearisation"])))
    assert "Linearisation tables" not in without


def load_cases_params() -> dict[str, Any]:  # M21.4, ADR-317
    """The static run with a second pressure, two load cases and a combination, each set's
    result its own (the second load case's twice the first's, the combination their sum)."""
    params = static_params()
    run = params["run"]
    spec = run["spec"]
    spec["loads"].append({**spec["loads"][0], "id": "l2", "name": "Pressure 2", "faces": [3]})
    spec["loadCases"] = [
        {"id": "lc-1", "name": "Dead", "loads": ["l1"]},
        {"id": "lc-2", "name": "Live", "loads": ["l2"]},
    ]
    spec["combinations"] = [
        {
            "id": "co-1",
            "name": "Ultimate",
            "terms": [{"loadCase": "lc-1", "factor": 1.35}, {"loadCase": "lc-2", "factor": -1.5}],
        }
    ]
    first = run["result"]

    def scaled(k: float) -> dict[str, Any]:
        result = json.loads(json.dumps(first))
        result["displacement"]["max"]["value"] *= k
        result["vonMises"]["max"]["value"] *= k
        result["loads"][0]["force"] = [2000.0 * k, 0, 0]
        result["balance"]["appliedForce"] = [2000.0 * k, 0, 0]
        result["balance"]["reactionForce"] = [-2000.0 * k, 0, 0]
        return result

    run["result"] = {
        **first,
        "resultSets": [
            {"set": 1, "kind": "loadCase", "id": "lc-1", "name": "Dead", "result": first},
            {"set": 2, "kind": "loadCase", "id": "lc-2", "name": "Live", "result": scaled(2)},
            {
                "set": 3,
                "kind": "combination",
                "id": "co-1",
                "name": "Ultimate",
                "result": scaled(3),
            },
        ],
    }
    return params


def test_a_run_of_load_cases_lists_them_and_prints_each_ones_results() -> None:  # M21.4
    text = texts(build(load_cases_params()))
    assert "Load cases, each solved as a static step of its own" in text
    assert "1 | Dead | Pressure 1" in text
    assert "2 | Live | Pressure 2" in text
    assert "Ultimate | 1.35 × Dead − 1.5 × Live" in text
    for label in ('Load case "Dead"', 'Load case "Live"', 'Combination "Ultimate"'):
        assert f"Reactions: {label}" in text
        assert f"Balance check: {label}" in text
        assert f"Smallest and largest values at the nodes, {label}" in text
    # Each set's own numbers: the combination's applied force is three times the first's.
    forces = [line for line in text.split("\n") if line.startswith("Applied force |")]
    assert forces == [f"Applied force | ({f}, 0, 0) N" for f in (2000, 4000, 6000)]
    assert text.count("Nodes are numbered from 1 in the run's mesh") == 1
    assumed = texts(build({**load_cases_params(), "sections": ["assumptions"]}))
    assert "Each load case is solved as a static step of its own" in assumed
    # A run without load cases reads as before.
    plain = texts(build(static_params()))
    assert "Load cases" not in plain
    assert "Reactions: " not in plain


def a_set(number: int, membrane: float, ratio: float) -> dict[str, Any]:  # M22.19, ADR-399
    """A line's row for one load case or combination: twice the membrane at the start with
    bending, one and a half times it at the end."""
    return {
        "set": number,
        "membrane": membrane * MPA,
        "membraneBendingStart": 2 * membrane * MPA,
        "membraneBendingEnd": 1.5 * membrane * MPA,
        "ratios": [
            {
                "category": "PL",
                "limit": "1.5S",
                "value": membrane * MPA,
                "limitValue": 207 * MPA,
                "ratio": ratio,
            }
        ],
        "problem": None,
    }


def test_a_line_on_a_run_of_load_cases_is_printed_on_every_one() -> None:  # M22.19, ADR-399
    unread = {"set": 2, "problem": "The run's stresses could not be loaded."}
    line = a_line(set=3, sets=[a_set(1, 10, 0.048), unread, a_set(3, 22.27, 0.108)])
    text = texts(build({**load_cases_params(), "lines": [line, a_line(id="line-2", name="B")]}))
    assert "Each line is read on every load case and combination of the run." in text
    assert "The lines are read on the run's first load case" not in text
    assert (
        "Load case or combination | Membrane (MPa) | Membrane + bending, start (MPa)"
        " | Membrane + bending, end (MPa) | Ratio, PL to 1.5S" in text
    )
    assert 'Load case "Dead" | 10 | 20 | 15 | 0.05' in text
    assert 'Load case "Live" | – | – | – | –' in text
    assert 'Load case "Live": The run\'s stresses could not be loaded.' in text
    assert 'Combination "Ultimate" | 22.27 | 44.54 | 33.41 | 0.11' in text
    # The tables after it are of the combination, which their captions name.
    captions = [
        block.caption
        for section in build({**load_cases_params(), "lines": [line]}).sections
        for block in section.blocks
        if isinstance(block, Table) and "“Wall at 15°”" in block.caption
    ]
    assert captions == [
        "Classification line “Wall at 15°”",
        "“Wall at 15°” on each load case and combination, von Mises stress",
        'Linearised stress along “Wall at 15°”, ASME VIII-2 Annex 5-A, Combination "Ultimate"',
        'Ratios to the reference limits entered for “Wall at 15°”, Combination "Ultimate"',
    ]
    # A request from before says what its lines were read on, as it did.
    before = texts(build({**load_cases_params(), "lines": [a_line()]}))
    assert 'The lines are read on the run\'s first load case, "Dead".' in before
    assert "Each line is read on every load case" not in before
    assert "Load case or combination |" not in texts(build(static_params(lines=[a_line()])))


def test_the_figure_of_where_the_lines_are_stands_before_the_first_line() -> None:  # M22.19
    params = static_params(lines=[a_line()])
    where = {
        "file": "figure-3.png",
        "kind": "line",
        "item": "auto-locations",
        "caption": "The classification line on the model",
        "width": 800,
        "height": 500,
    }
    # Without it (an older page drew none) the section is as it was: no word of a missing figure.
    without = next(s for s in build(params).sections if s.title == "Linearisation tables")
    assert not any(isinstance(b, Figure) for b in without.blocks)
    params["figures"].append(where)
    section = next(s for s in build(params).sections if s.title == "Linearisation tables")
    kinds = [type(b).__name__ for b in section.blocks]
    assert kinds.index("Figure") < kinds.index("Heading")
    figure = section.blocks[kinds.index("Figure")]
    assert isinstance(figure, Figure) and figure.caption == "The classification line on the model"
    source = (REPO / "packages" / "spec" / "src" / "reportOptions.ts").read_text()
    assert f'LINE_LOCATIONS = "{where["item"]}"' in source


def test_the_combination_words_are_the_browsers() -> None:  # M21.4
    source = (REPO / "packages" / "spec" / "src" / "loadCases.ts").read_text()
    assert '"−" : " − "' in source and '" + "' in source and "× ${name}" in source
