# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the examples loader (M19.6a, ADR-181): the manifest, each example's definition
against its own STEP file, the fingerprint, and what the loader does and does not send.

No API, worker or solver: `make e2e`'s stack loads the examples through the platform.
"""

import json
import shutil
from pathlib import Path
from typing import Any

import pytest
from clearfea_worker.geometry.importer import import_geometry
from clearfea_worker.spec.simulation_schema import SimulationSpec
from clearfea_worker.spec.view_schema import ViewSettings

from harness import examples
from harness.__main__ import Outcome, Row
from harness.cases import CaseError, build_spec, name_edges, name_faces
from harness.client import ApiError
from harness.examples import (
    MANIFEST,
    QUICK_LANE_SECONDS,
    SAMPLES,
    Definition,
    case_definition,
    case_folders,
    decide,
    fingerprint,
    load,
    read_manifest,
)

ROOT = Path(__file__).resolve().parents[3]


def test_the_manifest_reads_and_each_example_is_complete() -> None:
    definitions = read_manifest()
    assert [d.id for d in definitions] == ["plate-with-hole"]
    for d in definitions:
        assert d.kind == "example"
        assert d.case.step is not None and d.case.step.is_file()
        assert d.view is not None
        ViewSettings.model_validate(d.view)
        assert d.view["result"] is not None, "an example's view shows its result"
        items = d.case.spec["supports"] + d.case.spec["loads"]
        faces = {f for item in items for f in item.get("faces", [])}
        faces |= {t for s in d.case.spec["mesh"].get("local", []) for t in s["tags"]}
        assert faces <= set(d.case.faces), f"{d.id} names a face it does not define"


def test_the_tutorial_example_is_the_plate_the_site_serves() -> None:
    served = ROOT / "apps" / "web" / "public" / "tutorial" / "plate-with-hole.step"
    sample = SAMPLES / "plate-with-hole" / "plate-with-hole.step"
    assert sample.read_bytes() == served.read_bytes()


@pytest.mark.parametrize("definition", read_manifest(), ids=lambda d: d.id)
def test_each_example_names_its_faces_on_its_own_step_file(
    definition: Definition, tmp_path: Path
) -> None:
    # The worker's own import, as the platform runs it: every named face is exactly one face of
    # the file, and the setup with those tags is a valid SimulationSpec.
    assert definition.case.step is not None
    import_geometry(definition.case.step, tmp_path, definition.case.unit)
    topology = json.loads((tmp_path / "topology.json").read_text())
    tags = name_faces(definition.case, topology)
    spec = build_spec(
        definition.case, tags, "geometry", "coarse", name_edges(definition.case, topology)
    )
    SimulationSpec.model_validate(spec)
    assert len(set(tags.values())) == len(tags)


def test_the_tutorial_examples_checks_follow_from_its_hand_checks() -> None:
    [plate] = read_manifest()
    checks = {c.name: c for c in plate.case.checks}
    force, area = 30e3, 0.1 * 0.005
    assert checks["Reaction at the fixed end"].reference == pytest.approx(-force)
    assert checks["Stress at the pulled end"].reference == pytest.approx(force / area)
    assert checks["Peak stress at the side of the hole"].reference == pytest.approx(
        3.03 * force / area, rel=2e-3
    )
    assert plate.case.spec["loads"][0]["x"] == {"value": 30, "unit": "kN"}


def copy_samples(tmp_path: Path) -> Path:
    shutil.copytree(SAMPLES, tmp_path / "samples")
    return tmp_path / "samples" / "manifest.json"


def edit(path: Path, change: Any) -> None:
    data = json.loads(path.read_text())
    change(data)
    path.write_text(json.dumps(data))


def test_the_fingerprint_is_stable_and_changes_with_any_part(tmp_path: Path) -> None:
    [first] = read_manifest()
    [again] = read_manifest()
    assert first.fingerprint == again.fingerprint
    manifest = copy_samples(tmp_path)
    # The same definition written differently is the same definition.
    data = json.loads(manifest.read_text())
    manifest.write_text(json.dumps(data, indent=4))
    assert read_manifest(manifest)[0].fingerprint == first.fingerprint

    def summary(d: dict[str, Any]) -> None:
        d["examples"][0]["summary"] = "Another line."

    edit(manifest, summary)
    assert read_manifest(manifest)[0].fingerprint != first.fingerprint

    manifest = copy_samples(tmp_path / "spec")

    def force(d: dict[str, Any]) -> None:
        d["loads"][0]["x"]["value"] = 31

    edit(manifest.parent / "plate-with-hole" / "spec.json", force)
    assert read_manifest(manifest)[0].fingerprint != first.fingerprint

    manifest = copy_samples(tmp_path / "step")
    step = manifest.parent / "plate-with-hole" / "plate-with-hole.step"
    step.write_bytes(step.read_bytes() + b"\n")
    assert read_manifest(manifest)[0].fingerprint != first.fingerprint
    assert fingerprint([("a", b"b")]) != fingerprint([("a", b"c")])


def test_a_manifest_that_breaks_its_schema_or_repeats_an_id_is_refused(tmp_path: Path) -> None:
    manifest = copy_samples(tmp_path)

    def twice(d: dict[str, Any]) -> None:
        d["examples"].append(d["examples"][0])

    edit(manifest, twice)
    with pytest.raises(CaseError, match="used twice"):
        read_manifest(manifest)

    def no_checks(d: dict[str, Any]) -> None:
        d["examples"] = d["examples"][:1]
        d["examples"][0]["checks"] = []

    edit(manifest, no_checks)
    with pytest.raises(ValueError, match="checks"):
        read_manifest(manifest)


def test_verification_cases_are_definitions_of_their_own() -> None:
    [folder] = case_folders(["V-03"])
    definition = case_definition(folder)
    assert (definition.id, definition.kind, definition.view) == ("V-03", "verification", None)
    assert definition.title == "Plate with central hole in tension"
    assert definition.summary.startswith("Checks local mesh refinement")
    assert definition.case.step is None
    assert case_definition(folder).fingerprint == definition.fingerprint


def test_an_unchanged_definition_is_not_loaded_again() -> None:
    [plate] = read_manifest()
    held = {"fingerprint": plate.fingerprint, "runId": "r1", "projectId": "p1"}
    assert decide(plate, held, force=False, expect_unchanged=False).status == "unchanged"
    assert decide(plate, held, force=False, expect_unchanged=True).status == "unchanged"
    assert decide(plate, held, force=True, expect_unchanged=False) is None
    changed = {**held, "fingerprint": "0" * 64}
    assert decide(plate, changed, force=False, expect_unchanged=False) is None
    assert decide(plate, None, force=False, expect_unchanged=False) is None
    refused = decide(plate, changed, force=False, expect_unchanged=True)
    assert refused is not None and refused.status == "changed" and not refused.ok


class FakeApi:
    """Records what the loader sends; answers the report as the server would."""

    def __init__(self, stored: bool = True) -> None:
        self.sent: list[tuple[str, str, Any]] = []
        self.stored = stored

    def json(self, method: str, path: str, body: Any = None) -> Any:
        self.sent.append((method, path, body))
        if path == "/api/projects":
            return {"project": {"id": "new-project"}}
        if path.endswith("/loads"):
            example = {"runId": body["runId"], "fingerprint": body["fingerprint"]}
            return {"stored": self.stored, "example": example if self.stored else None}
        return {}


def outcome_of(plate: Definition, rows: list[Row], estimate: int | None = 20) -> Outcome:
    outcome = Outcome(plate.case, rows=list(rows))
    outcome.run_id, outcome.simulation_id, outcome.estimated_seconds = "run-1", "sim-1", estimate
    return outcome


def test_a_load_reports_every_check_and_saves_the_view(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    [plate] = read_manifest()
    seen: dict[str, Any] = {}

    def run_case(api, case, tier, work, timeout, project_id):  # noqa: ANN001, ANN202
        seen["project"] = project_id
        return outcome_of(plate, [Row("Stress", "60 MPa", "60.1 MPa", "+0.2 %", "1 %", True)])

    monkeypatch.setattr(examples, "run_case", run_case)
    api = FakeApi()
    result = load(api, plate, None, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "loaded"
    assert seen["project"] == "new-project"
    assert ("POST", "/api/projects", {"name": "Plate with a hole"}) in api.sent
    [view] = [b for m, p, b in api.sent if p == "/api/simulations/sim-1/views"]
    assert view == {"name": "Example", "settings": plate.view}
    [report] = [b for m, p, b in api.sent if p == "/api/examples/plate-with-hole/loads"]
    assert report["runId"] == "run-1" and report["fingerprint"] == plate.fingerprint
    assert [c["name"] for c in report["checks"]] == [
        "Stress",
        "Estimated solve time fits the quick lane",
        "The saved view is kept",
    ]
    assert all(c["ok"] for c in report["checks"])

    # A second load of a changed definition goes into the example's own project.
    held = {"projectId": "p-1", "fingerprint": "0" * 64, "runId": "r0"}
    load(FakeApi(), plate, held, tmp_path, 60)  # type: ignore[arg-type]
    assert seen["project"] == "p-1"


def test_a_load_over_the_quick_lane_or_failing_a_check_is_reported_as_failing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    [plate] = read_manifest()
    slow = outcome_of(plate, [Row("Stress", "60 MPa", "60 MPa", "", "1 %", True)], estimate=61)
    monkeypatch.setattr(examples, "run_case", lambda *args: slow)
    api = FakeApi(stored=False)
    result = load(api, plate, {"projectId": "p", "fingerprint": "x"}, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "kept" and not result.ok
    [report] = [b for m, p, b in api.sent if p.endswith("/loads")]
    lane = next(c for c in report["checks"] if c["name"].startswith("Estimated solve time"))
    assert lane["ok"] is False and lane["found"] == "61 s"
    assert lane["expected"] == f"at most {QUICK_LANE_SECONDS} s"


def test_a_load_whose_run_fails_reports_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    [plate] = read_manifest()

    def run_case(*args: Any) -> Outcome:
        raise ApiError("POST /api/simulations/s/runs answered 503: no solver host")

    monkeypatch.setattr(examples, "run_case", run_case)
    api = FakeApi()
    result = load(api, plate, {"projectId": "p", "fingerprint": "x"}, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "failed" and "503" in (result.problem or "")
    assert not any(p.endswith("/loads") for _, p, _ in api.sent)


def test_the_manifest_is_where_the_specification_puts_it() -> None:
    assert MANIFEST == ROOT / "packages" / "spec" / "samples" / "manifest.json"
