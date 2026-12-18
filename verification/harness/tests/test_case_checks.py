# SPDX-License-Identifier: AGPL-3.0-or-later
"""The checks the web app compares a user's run of a copied case with (M21.6, ADR-320): the
committed verification/case-checks.json is what every case's case.yaml gives, as the harness
reads it."""

import json
import sys
from dataclasses import fields
from pathlib import Path

import pytest
from clearfea_worker.units import to_si

from harness import case_checks
from harness.case_checks import PATH, VERSION, build, case_folders
from harness.cases import BOX_SLACK, FACE_MATCH, QUANTITIES, Check, load_case


def test_the_committed_file_is_what_the_cases_give() -> None:
    assert PATH.read_text() == build(), (
        "verification/case-checks.json is out of date: run "
        "`cd verification && uv run --project ../worker --locked python -m harness.case_checks`."
    )


def test_every_case_and_both_acceptance_cases_are_in_it_by_id() -> None:
    document = json.loads(PATH.read_text())
    assert document["version"] == VERSION
    assert document["boxSlack"] == BOX_SLACK
    ids = [load_case(folder).id for folder in case_folders()]
    assert list(document["cases"]) == ids
    assert "A" in ids and "B" in ids and "V-01" in ids


def test_each_check_is_the_harness_check_in_si_units() -> None:
    document = json.loads(PATH.read_text())
    for folder in case_folders():
        case = load_case(folder)
        entry = document["cases"][case.id]
        assert entry["faceSlack"] == pytest.approx(to_si(FACE_MATCH, case.unit, "length"))
        assert [c["name"] for c in entry["checks"]] == [c.name for c in case.checks]
        for written, check in zip(entry["checks"], case.checks, strict=True):
            assert written["quantity"] == check.quantity
            assert written["reference"] == check.reference
            assert written["unit"] == check.unit
            assert written.get("face") == check.face
            assert written.get("support") == check.support
            assert written.get("load") == check.load
            assert written.get("mode") == check.mode
            assert written.get("relativeTo") == check.relative_to
            assert written.get("set") == check.result_set
            assert written.get("inside", False) == check.inside
            if check.box is None:
                assert "box" not in written
            else:
                assert written["box"] == {"min": list(check.box.lo), "max": list(check.box.hi)}
            if check.face is not None:
                box = case.faces[check.face]
                assert entry["faces"][check.face] == {"min": list(box.lo), "max": list(box.hi)}
        assert set(entry["faces"]) == {c.face for c in case.checks if c.face is not None}


def test_every_field_of_a_check_is_written() -> None:
    # A field the harness adds to a check (a new place a check is read at) is one the web app
    # would leave out and read the check without: write it in _check and read it in
    # apps/web/src/setup/caseComparison.ts first, then add it here.
    written_or_not_shown = {
        "name", "quantity", "face", "box", "reference", "unit", "support", "inside", "load",
        "mode", "relative_to", "components", "result_set",
        "tolerance",  # never shown: numbers only (SPEC 1.6)
    }  # fmt: skip
    assert {f.name for f in fields(Check)} == written_or_not_shown


def test_the_quantities_are_the_harness_quantities() -> None:
    assert json.loads(PATH.read_text())["quantities"] == sorted(QUANTITIES)


def test_a_reference_in_another_unit_is_kept_in_si_with_the_unit_it_was_entered_in() -> None:
    v24 = json.loads(PATH.read_text())["cases"]["V-24"]
    end = next(c for c in v24["checks"] if c["name"] == "von Mises stress at the end (E ε)")
    assert end["unit"] == "ksi" and end["kind"] == "pressure"
    assert end["reference"] == pytest.approx(14.5 * 6894757.293168361)
    # V-24's faces are boxes in inches; the file holds metres and the slack of 0.01 inch.
    assert v24["faces"]["end"] == {"min": [0.1016, 0.0, 0.0], "max": [0.1016, 0.0127, 0.0127]}
    assert v24["faceSlack"] == pytest.approx(0.000254)


def test_a_coordinate_systems_axes_and_origin_are_written_for_a_check_in_its_components() -> None:
    document = json.loads(PATH.read_text())
    found = [c for e in document["cases"].values() for c in e["checks"] if "components" in c]
    assert found, "no case reads a check in a coordinate system's components"
    for check in found:
        frame = check["components"]
        assert frame["kind"] in ("cartesian", "cylindrical")
        assert len(frame["axes"]) == 3 and all(len(a) == 3 for a in frame["axes"])
        assert len(frame["origin"]) == 3


def test_check_fails_on_a_stale_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    stale = tmp_path / "case-checks.json"
    stale.write_text("{}\n")
    monkeypatch.setattr(case_checks, "PATH", stale)
    monkeypatch.setattr(case_checks, "ROOT", tmp_path)
    monkeypatch.setattr(sys, "argv", ["harness.case_checks", "--check"])
    assert case_checks.main() == 1
    monkeypatch.setattr(sys, "argv", ["harness.case_checks"])
    assert case_checks.main() == 0
    monkeypatch.setattr(sys, "argv", ["harness.case_checks", "--check"])
    assert case_checks.main() == 0
