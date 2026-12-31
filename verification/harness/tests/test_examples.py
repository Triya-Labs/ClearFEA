# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the examples loader (M19.6a, ADR-181; M19.6d, ADR-196): the manifest, each
example's definition against its own STEP file, the fingerprint, what the loader does and does not
send, the report it makes of each stored run, and the cases it holds.

No API, worker or solver: `make e2e`'s stack loads the examples through the platform.
"""

import json
import math
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from clearfea_worker.geometry.importer import import_geometry
from clearfea_worker.spec.report_schema import ReportRequest
from clearfea_worker.spec.simulation_schema import SimulationSpec
from clearfea_worker.spec.view_schema import ViewSettings

from harness import examples, report_lines
from harness.__main__ import Outcome, Row
from harness.cases import CaseError, build_spec, name_edges, name_faces
from harness.client import ApiError
from harness.examples import (
    HELD_BACK,
    MANIFEST,
    QUICK_LANE_SECONDS,
    SAMPLES,
    Definition,
    Result,
    WorkerVersions,
    all_case_folders,
    case_definition,
    case_folders,
    chosen,
    compared_rows,
    compared_versions,
    decide,
    downloaded_rows,
    fingerprint,
    held_pin,
    held_report,
    left_out_words,
    load,
    make_report,
    read_manifest,
    reason,
    software_of,
    version_change,
)
from harness.report_lines import LinesError

ROOT = Path(__file__).resolve().parents[3]
#: SPEC 13.4's examples at launch, the tutorial first (M19.6a, M19.6c).
EXAMPLES = [
    "plate-with-hole",
    "nozzle-on-shell",
    "flanged-pipe",
    "lifting-lug",
    "saddle-vessel",
    "bracket",
    "stepped-shaft",
    "cantilever-frequencies",
    "heat-sink",
    "bimetal-strip",
    "bonded-assembly",
    "rotating-disc",
]


def test_the_manifest_reads_and_each_example_is_complete() -> None:
    definitions = read_manifest()
    assert [d.id for d in definitions] == EXAMPLES
    for d in definitions:
        assert d.kind == "example"
        assert d.case.step is not None and d.case.step.is_file()
        assert d.view is not None
        ViewSettings.model_validate(d.view)
        assert d.view["result"] is not None, "an example's view shows its result"
        items = d.case.spec["supports"] + d.case.spec["loads"]
        faces = {f for item in items for f in item.get("faces", [])}
        local = d.case.spec["mesh"].get("local", [])
        faces |= {t for s in local if s["scope"] == "faces" for t in s["tags"]}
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
    # A bond is named by its two faces' tags, since the two lie on each other and share a box: the
    # setup has reviewed every bond the import finds, and names no other (M22.24).
    found = [(bond["faces"], "accepted") for bond in topology["bonds"] or []]
    assert [(bond["faces"], bond["status"]) for bond in spec.get("bonds", [])] == found


def test_the_tutorial_examples_checks_follow_from_its_hand_checks() -> None:
    plate = read_manifest()[0]
    checks = {c.name: c for c in plate.case.checks}
    force, area = 30e3, 0.1 * 0.005
    assert checks["Reaction at the fixed end"].reference == pytest.approx(-force)
    assert checks["Nominal stress at the loaded end"].reference == pytest.approx(force / area)
    assert checks["Peak stress at the side of the hole"].reference == pytest.approx(
        3.03 * force / area, rel=2e-3
    )
    assert plate.case.spec["loads"][0]["x"] == {"value": 30, "unit": "kN"}


@pytest.mark.parametrize("example", EXAMPLES[1:])
def test_each_examples_step_file_is_what_its_script_writes(example: str, tmp_path: Path) -> None:
    # The committed model is the output of the geometry.py beside it, byte for byte, so it was
    # made for this project by a script in the repository (M19.6c, samples/stepfile.py).
    folder = SAMPLES / example
    out = tmp_path / f"{example}.step"
    subprocess.run(
        [sys.executable, str(folder / "geometry.py"), str(out)], check=True, capture_output=True
    )
    assert out.read_bytes() == (folder / f"{example}.step").read_bytes(), (
        f"{example}.step is not what geometry.py writes; run it again and commit the file"
    )


def hand_checks() -> dict[str, dict[str, float]]:
    """Each example's reference values worked out again from its hand checks, in SI units: the
    formulas and figures each check's `why` states (M19.6c)."""
    pi, sqrt, log = math.pi, math.sqrt, math.log
    e_steel, rho_steel, nu_steel = 200e9, 7850.0, 0.3
    # Nozzle on a shell: Lamé with closed ends at the outside; statics at the held end.
    p, ri, ro = 4e6, 0.100, 0.110
    hoop = 2 * p * ri**2 / (ro**2 - ri**2)
    # Flanged pipe: log temperature through a long free tube (Timoshenko and Goodier).
    a, b, t_in, t_out, alpha = 0.050, 0.070, 150.0, 50.0, 12e-6
    lab = log(b / a)
    k = alpha * e_steel * (t_in - t_out) / (2 * (1 - nu_steel) * lab)
    # Saddle vessel: a quarter of the water and the steel; saddle as box less the seat, less its two
    # upright corners' rounding, and the fillet round it. Both are the area between a square corner
    # and its arc, (1 - pi / 4) r^2, taken at that area's centroid, a share `centroid` of r off.
    g, edge, r_seat = 9.81, math.radians(60), 0.208
    width, top = r_seat * math.sin(edge), -r_seat * math.cos(edge)
    seat = (width * sqrt(r_seat**2 - width**2) + r_seat**2 * math.asin(width / r_seat)) / 2
    saddle = 0.060 * (width * (top + 0.260) - (seat + top * width))
    corner, fillet, spandrel, centroid = 0.020, 0.008, 1 - pi / 4, (10 - 3 * pi) / (12 - 3 * pi)
    rounded = 0.260 - sqrt(r_seat**2 - (width - centroid * corner) ** 2)
    saddle -= 2 * spandrel * corner**2 * rounded
    around = (r_seat + centroid * fillet) * math.asin((width - corner) / r_seat)
    saddle += 2 * spandrel * fillet**2 * around
    steel = pi / 2 * (0.208**2 - 0.200**2) * 0.400 + pi / 2 * 0.208**2 * 0.016 + saddle
    water = pi * 0.200**2 * 0.200
    # Cantilever: Euler-Bernoulli, first and second roots.
    f1 = 1.875104**2 / (2 * pi) * sqrt(e_steel * 0.010**2 / (12 * rho_steel)) / 0.300**2
    # Heat sink: fin efficiency and the areas the air reaches.
    m = sqrt(2 * 10 / (200 * 0.003))
    eta = math.tanh(m * 0.030) / (m * 0.030)
    fins = 5 * (2 * 0.030 * 0.060 + 0.003 * 0.060 + 2 * 0.003 * 0.030)
    base = 0.060**2 - 5 * 0.003 * 0.060 + 4 * 0.060 * 0.006
    rise = 2500 * 0.060**2 / (10 * (base + eta * fins)) + 2500 * 0.006 / 200
    # Bimetal: Timoshenko, equal layers (m = 1), E ratio n = 2.
    n = 2.0
    kappa = 6 * 7e-6 * 80 * 4 / (0.004 * (12 + (1 + n) * (1 + 1 / n)))
    # Rotating disc: plane stress with a free bore.
    w2 = rho_steel * (10000 * 2 * pi / 60) ** 2
    rim = w2 / 4 * ((3 + nu_steel) * 0.020**2 + (1 - nu_steel) * 0.100**2)
    return {
        "nozzle-on-shell": {
            "Reaction at the fixed end along x": -(p * pi * ri**2 + 2e3),
            "Reaction at the fixed end along y": 3e3,
            "Membrane stress under the shell between the nozzle and the free end": hoop
            * sqrt(1 - 0.5 + 0.25),
        },
        "flanged-pipe": {
            "Temperature in the middle of the wall": 273.15
            + t_in
            + (t_out - t_in) * log(0.060 / a) / lab,
            "Thermal stress at the bore away from the flange": -k
            * (1 - 2 * b**2 * lab / (b**2 - a**2)),
            "Thermal stress at the outside away from the flange": k
            * (1 - 2 * a**2 * lab / (b**2 - a**2)),
        },
        "lifting-lug": {
            "Reaction under the pad": -40e3,
            "Stress in the lug halfway up": 40e3 / (0.080 * 0.016),
        },
        "saddle-vessel": {
            "Vertical reaction at the saddle base": g * (1000 * water + rho_steel * steel)
        },
        "bracket": {
            "Reaction at the bolts": 800.0,
            "Bending stress halfway up the upright": -800 * 0.075 / (0.080 * 0.010**2 / 6),
        },
        "stepped-shaft": {
            "Reaction torque at the fixed end": -100.0,
            "Torsional stress in the 24 mm section": sqrt(3) * 16 * 100 / (pi * 0.024**3),
            "Torsional stress in the 40 mm section": sqrt(3) * 16 * 100 / (pi * 0.040**3),
        },
        "cantilever-frequencies": {
            "First frequency, bending across the thickness": f1,
            "Second frequency, bending across the depth": 2 * f1,
            "Third frequency, second bending across the thickness": f1 * (4.694091 / 1.875104) ** 2,
        },
        "heat-sink": {
            "Heat flow by convection to the air": -2500 * 0.060**2,
            "Temperature of the heated base": 273.15 + 25 + rise,
        },
        "bimetal-strip": {"Deflection of the free end": -kappa * 0.100**2 / 2},
        "bonded-assembly": {
            "Reaction under the plate": 18e3,
            "Stress in the post halfway up": 18e3 / 0.030**2,
        },
        "rotating-disc": {
            "Hoop stress at the bore": (3 + nu_steel)
            / 4
            * w2
            * (0.100**2 + (1 - nu_steel) / (3 + nu_steel) * 0.020**2),
            "Hoop stress at the rim": rim,
            "Radial displacement of the rim": 0.100 * rim / e_steel,
        },
    }


@pytest.mark.parametrize("definition", read_manifest()[1:], ids=lambda d: d.id)
def test_each_examples_references_follow_from_its_hand_checks(definition: Definition) -> None:
    expected = hand_checks()[definition.id]
    found = {c.name: c.reference for c in definition.case.checks}
    assert set(found) == set(expected)
    for name, value in expected.items():
        assert found[name] == pytest.approx(value, rel=2e-4), name


def test_the_hand_checks_use_the_values_the_setups_give() -> None:
    specs = {d.id: d.case.spec for d in read_manifest()}
    loads = {i: {x["id"]: x for x in s["loads"]} for i, s in specs.items()}
    nozzle = loads["nozzle-on-shell"]
    assert nozzle["pressure"]["magnitude"] == {"value": 4, "unit": "MPa"}
    # The thrusts are the pressure times the bores' areas.
    assert nozzle["shell-thrust"]["x"]["value"] == pytest.approx(4 * math.pi * 100**2 / 1e3, 1e-5)
    assert nozzle["nozzle-thrust"]["y"]["value"] == pytest.approx(4 * math.pi * 30**2 / 1e3, 1e-4)
    assert nozzle["piping-load"]["force"]["x"] == {"value": 2, "unit": "kN"}
    assert nozzle["piping-load"]["force"]["y"] == {"value": -3, "unit": "kN"}
    pipe = loads["flanged-pipe"]
    assert pipe["hot"]["temperature"] == {"value": 150, "unit": "°C"}
    assert pipe["cool"]["temperature"] == {"value": 50, "unit": "°C"}
    pin = loads["lifting-lug"]["pin"]
    assert (pin["type"], pin["y"]) == ("bearing", {"value": 40, "unit": "kN"})
    water = loads["saddle-vessel"]["water"]
    assert water["fluidDensity"] == {"value": 1000, "unit": "kg/m³"}
    assert water["freeSurface"]["y"] == {"value": 200, "unit": "mm"}
    assert loads["bracket"]["push"]["x"] == {"value": -800, "unit": "N"}
    assert loads["stepped-shaft"]["torque"]["moment"]["x"] == {"value": 100, "unit": "N·m"}
    assert loads["heat-sink"]["heat"]["flux"] == {"value": 2500, "unit": "W/m²"}
    assert loads["heat-sink"]["air"]["coefficient"] == {"value": 10, "unit": "W/(m²·K)"}
    assert loads["bimetal-strip"]["warm"]["change"] == {"value": 80, "unit": "K"}
    assert loads["bonded-assembly"]["press"]["y"] == {"value": -18, "unit": "kN"}
    assert loads["rotating-disc"]["spin"]["angularVelocity"] == {"value": 10000, "unit": "rpm"}
    assert specs["cantilever-frequencies"]["modes"] == 6


def test_every_structural_example_can_state_a_safety_factor() -> None:
    """A material without a yield strength leaves a run's safety factor empty (M22.24)."""
    for d in read_manifest():
        if d.case.spec["analysis"] in ("linear_static", "thermal_stress"):
            for material in d.case.spec["materials"]:
                assert "yieldStrength" in material, f"{d.id}: {material['name']}"


def copy_samples(tmp_path: Path) -> Path:
    shutil.copytree(SAMPLES, tmp_path / "samples")
    return tmp_path / "samples" / "manifest.json"


def edit(path: Path, change: Any) -> None:
    data = json.loads(path.read_text())
    change(data)
    path.write_text(json.dumps(data))


def test_the_fingerprint_is_stable_and_changes_with_any_part(tmp_path: Path) -> None:
    first = read_manifest()[0]
    again = read_manifest()[0]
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
    plate = read_manifest()[0]
    held = {"fingerprint": plate.fingerprint, "runId": "r1", "projectId": "p1"}
    assert decide(plate, held, force=False, expect_unchanged=False).status == "unchanged"
    assert decide(plate, held, force=False, expect_unchanged=True).status == "unchanged"
    assert decide(plate, held, force=True, expect_unchanged=False) is None
    changed = {**held, "fingerprint": "0" * 64}
    assert decide(plate, changed, force=False, expect_unchanged=False) is None
    assert decide(plate, None, force=False, expect_unchanged=False) is None
    refused = decide(plate, changed, force=False, expect_unchanged=True)
    assert refused is not None and refused.status == "changed" and not refused.ok


#: The versions a worker names (jobs.schema.json, WorkerSoftware), as a no-op job shows them.
NOW = {"clearfea": "0.24.0", "deckFormat": 7, "calculix": "2.22", "gmsh": "4.13.1"}
MADE = {"status": "succeeded", "problem": None, "sizeBytes": 9000, "pdfSizeBytes": 12000}
MAKING = {"status": "making", "problem": None, "sizeBytes": None, "pdfSizeBytes": None}
FAILED = {"status": "failed", "problem": "The report could not be made.", "sizeBytes": None,
          "pdfSizeBytes": None}  # fmt: skip


class FakeApi:
    """Records what the loader sends; answers the load and the report as the server would. A run's
    report starts as `report` (None: none made yet); a POST makes one that `made` decides."""

    def __init__(
        self,
        stored: bool = True,
        report: dict[str, Any] | None = None,
        made: dict[str, Any] = MADE,
        pdf: bytes | ApiError = b"%PDF-1.7 ...",
        job: dict[str, Any] | None = None,
        pinning: ApiError | None = None,
    ) -> None:
        self.sent: list[tuple[str, str, Any]] = []
        self.stored = stored
        self.report, self.made, self.pdf = report, made, pdf
        self.job = job if job is not None else {"id": "j1", "status": "succeeded", "software": NOW}
        self.pinning = pinning

    def json(self, method: str, path: str, body: Any = None) -> Any:
        self.sent.append((method, path, body))
        if path == "/api/projects":
            return {"project": {"id": "new-project"}}
        if path.endswith("/pin"):
            if self.pinning is not None:
                raise self.pinning
            run_id = path.split("/")[3]
            return {"run": {"id": run_id, "rawOutput": {"pinned": body["pinned"]}}}
        if path == "/api/jobs":
            return {"job": {"id": self.job["id"], "status": "queued"}}
        if path.endswith("/loads"):
            example = {"runId": body["runId"], "fingerprint": body["fingerprint"]}
            return {"stored": self.stored, "example": example if self.stored else None}
        if path.endswith("/report"):
            if method == "POST":
                self.report = MAKING
                return {"report": MAKING}
            return {"report": self.report}
        return {}

    def wait(self, path: str, key: str, busy: set[str], timeout: float) -> dict[str, Any]:
        self.sent.append(("WAIT", path, None))
        if key == "job":
            return self.job
        self.report = self.made
        return self.made

    def bytes(self, path: str) -> bytes:
        self.sent.append(("GET", path, None))
        if isinstance(self.pdf, ApiError):
            raise self.pdf
        return self.pdf


def outcome_of(plate: Definition, rows: list[Row], estimate: int | None = 20) -> Outcome:
    outcome = Outcome(plate.case, rows=list(rows))
    outcome.run_id, outcome.simulation_id, outcome.estimated_seconds = "run-1", "sim-1", estimate
    return outcome


def test_a_load_reports_every_check_and_saves_the_view(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    plate = read_manifest()[0]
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
        "The run is in the quick lane",
        "The saved view is kept",
        "The report of the run is made",
    ]
    assert all(c["ok"] for c in report["checks"])
    # The report is asked for, and waited for, before the load is reported (M19.6d).
    order = [(m, p) for m, p, _ in api.sent]
    made = order.index(("POST", "/api/runs/run-1/report"))
    assert order.index(("WAIT", "/api/runs/run-1/report")) > made
    assert order.index(("POST", "/api/examples/plate-with-hole/loads")) > made

    # The stored run keeps its raw output (M24.9): the loader pins it.
    assert ("PUT", "/api/runs/run-1/pin", {"pinned": True}) in api.sent
    assert result.rows[-1].ok and "pinned" in result.rows[-1].check

    # A second load of a changed definition goes into the example's own project, and unpins the
    # stored run it replaced.
    held = {"projectId": "p-1", "fingerprint": "0" * 64, "runId": "r0"}
    again = FakeApi()
    result = load(again, plate, held, tmp_path, 60)  # type: ignore[arg-type]
    assert seen["project"] == "p-1" and result.status == "loaded"
    pins = [(p, b) for m, p, b in again.sent if p.endswith("/pin")]
    assert pins == [
        ("/api/runs/run-1/pin", {"pinned": True}),
        ("/api/runs/r0/pin", {"pinned": False}),
    ]

    # A stored run that cannot be pinned is said: the load is reported as failed, though stored.
    refused = load(FakeApi(pinning=ApiError("PUT answered 403")), plate, None, tmp_path, 60)  # type: ignore[arg-type]
    assert refused.status == "failed" and "403" in (refused.problem or "")
    assert refused.example is not None and refused.example["runId"] == "run-1"


def test_a_load_over_the_quick_lane_or_failing_a_check_is_reported_as_failing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    plate = read_manifest()[0]
    slow = outcome_of(plate, [Row("Stress", "60 MPa", "60 MPa", "", "1 %", True)], estimate=61)
    monkeypatch.setattr(examples, "run_case", lambda *args: slow)
    api = FakeApi(stored=False)
    result = load(api, plate, {"projectId": "p", "fingerprint": "x"}, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "kept" and not result.ok
    # The server keeps its stored run, and its pin: the loader pins and unpins nothing.
    assert not any(p.endswith("/pin") for _, p, _ in api.sent)
    [report] = [b for m, p, b in api.sent if p.endswith("/loads")]
    lane = next(c for c in report["checks"] if c["name"] == "The run is in the quick lane")
    assert lane["ok"] is False and lane["found"] == "estimated 61 s"
    assert lane["expected"] == f"at most {QUICK_LANE_SECONDS} s"


def test_the_quick_lane_is_the_lane_the_server_sorted_the_run_into(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """M23.2a, ADR-321 reading 7: the server's lane, whatever the estimate; every example and
    verification case is held to the quick lane, the acceptance cases are not."""
    plate = read_manifest()[0]
    standard = outcome_of(plate, [Row("Stress", "60 MPa", "60 MPa", "", "1 %", True)], estimate=20)
    standard.lane = "standard"
    monkeypatch.setattr(examples, "run_case", lambda *args: standard)
    api = FakeApi(stored=False)
    result = load(api, plate, {"projectId": "p", "fingerprint": "x"}, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "kept"
    [report] = [b for m, p, b in api.sent if p.endswith("/loads")]
    lane = next(c for c in report["checks"] if c["name"] == "The run is in the quick lane")
    assert (lane["ok"], lane["found"], lane["expected"]) == (
        False,
        "standard lane, estimated 20 s",
        "quick lane",
    )

    quick = examples.quick_lane_row(outcome_of(plate, [], estimate=70))
    assert quick.ok is False
    sorted_quick = outcome_of(plate, [], estimate=70)
    sorted_quick.lane = "quick"
    assert examples.quick_lane_row(sorted_quick).ok is True

    folders = all_case_folders()
    held = {case_definition(f).id: examples.held_to_quick_lane(case_definition(f)) for f in folders}
    assert held["V-01"] is True
    assert [k for k, v in held.items() if not v] == [k for k in held if not k.startswith("V-")]
    assert len([k for k, v in held.items() if not v]) == 2
    assert all(examples.held_to_quick_lane(d) for d in read_manifest())


def test_a_load_whose_run_fails_reports_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    plate = read_manifest()[0]

    def run_case(*args: Any) -> Outcome:
        raise ApiError("POST /api/simulations/s/runs answered 503: no solver host")

    monkeypatch.setattr(examples, "run_case", run_case)
    api = FakeApi()
    result = load(api, plate, {"projectId": "p", "fingerprint": "x"}, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "failed" and "503" in (result.problem or "")
    assert not any(p.endswith("/loads") for _, p, _ in api.sent)


def test_the_manifest_is_where_the_specification_puts_it() -> None:
    assert MANIFEST == ROOT / "packages" / "spec" / "samples" / "manifest.json"


def test_a_report_that_cannot_be_made_keeps_the_earlier_stored_run(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    plate = read_manifest()[0]
    rows = [Row("Stress", "60 MPa", "60 MPa", "", "1 %", True)]
    monkeypatch.setattr(examples, "run_case", lambda *args: outcome_of(plate, rows))
    api = FakeApi(stored=False, made=FAILED)
    result = load(api, plate, {"projectId": "p", "fingerprint": "x"}, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "kept"
    [report] = [b for m, p, b in api.sent if p.endswith("/loads")]
    row = next(c for c in report["checks"] if c["name"] == "The report of the run is made")
    assert row["ok"] is False and row["found"] == "The report could not be made."


def test_a_report_already_made_is_kept_one_being_made_is_waited_for_a_failed_one_made_again() -> (
    None
):
    kept = FakeApi(report=MADE)
    assert make_report(kept, "r", 60).ok  # type: ignore[arg-type]
    assert [m for m, _, _ in kept.sent] == ["GET"]

    waited = FakeApi(report=MAKING)
    assert make_report(waited, "r", 60).ok  # type: ignore[arg-type]
    assert [m for m, _, _ in waited.sent] == ["GET", "WAIT"]

    again = FakeApi(report=FAILED)
    row = make_report(again, "r", 60)  # type: ignore[arg-type]
    assert row.ok and row.computed == "Word 9000 bytes, PDF 12000 bytes"
    assert [m for m, _, _ in again.sent] == ["GET", "POST", "WAIT"]

    # A report from before reports had a PDF is not enough: the visitor downloads the PDF.
    old = FakeApi(report={**MADE, "pdfSizeBytes": None})
    assert make_report(old, "r", 60).ok  # type: ignore[arg-type]
    assert [m for m, _, _ in old.sent] == ["GET", "POST", "WAIT"]


def test_an_unchanged_definition_without_a_report_gets_one_and_nothing_else(
    tmp_path: Path,
) -> None:
    plate = read_manifest()[0]
    held = {"fingerprint": plate.fingerprint, "runId": "r1", "projectId": "p1"}

    api = FakeApi(report=None)
    result = held_report(api, Result(plate, "unchanged", held), False, 60, tmp_path)  # type: ignore[arg-type]
    assert result.status == "unchanged" and result.ok
    assert [(m, p) for m, p, _ in api.sent] == [
        ("GET", "/api/runs/r1/report"),
        ("POST", "/api/runs/r1/report"),
        ("WAIT", "/api/runs/r1/report"),
    ]

    broken = FakeApi(report=None, made=FAILED)
    result = held_report(broken, Result(plate, "unchanged", held), False, 60, tmp_path)  # type: ignore[arg-type]
    assert result.status == "failed" and not result.ok

    # --expect-unchanged makes nothing: a stored run without a report is refused instead.
    checked = FakeApi(report=None)
    result = held_report(checked, Result(plate, "unchanged", held), True, 60, tmp_path)  # type: ignore[arg-type]
    assert result.status == "changed" and not result.ok
    assert [m for m, _, _ in checked.sent] == ["GET"]
    fine = held_report(FakeApi(report=MADE), Result(plate, "unchanged", held), True, 60, tmp_path)  # type: ignore[arg-type]
    assert fine.status == "unchanged"


def nozzle() -> Definition:
    return next(d for d in read_manifest() if d.id == "nozzle-on-shell")


def test_a_setup_s_classification_lines_go_with_the_report_it_asks_for(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    # M22.27, ADR-409: the lines are read on the run before its report is asked for, and the
    # request carries them; a line that was not read keeps the earlier stored run.
    definition = nozzle()
    lines = definition.case.spec["classificationLines"]
    monkeypatch.setattr(examples, "run_case", lambda *args: outcome_of(definition, []))
    monkeypatch.setattr(examples, "node", lambda: "/usr/bin/node")
    request = {"lines": [{"name": line["name"], "problem": None} for line in lines]}
    asked: list[tuple[str, Path, str]] = []

    def lines_request(api, run_id, work, program):  # noqa: ANN001, ANN202
        asked.append((run_id, work, program))
        return request

    monkeypatch.setattr(examples, "lines_request", lines_request)
    api = FakeApi()
    result = load(api, definition, None, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "loaded" and not result.lines_left_out
    assert asked == [("run-1", tmp_path / "lines", "/usr/bin/node")]
    assert ("POST", "/api/runs/run-1/report", request) in api.sent
    [report] = [b for m, p, b in api.sent if p.endswith("/loads")]
    row = next(c for c in report["checks"] if c["name"].startswith("The classification lines"))
    assert row["ok"] and row["found"] == f"{len(lines)} of {len(lines)}"

    request["lines"][0]["problem"] = "The line leaves the model."
    api = FakeApi(stored=False)
    assert load(api, definition, None, tmp_path, 60).status == "kept"  # type: ignore[arg-type]
    [report] = [b for m, p, b in api.sent if p.endswith("/loads")]
    row = next(c for c in report["checks"] if c["name"].startswith("The classification lines"))
    assert not row["ok"] and "The line leaves the model." in row["found"]

    def broken(*args: Any) -> dict[str, Any]:
        raise LinesError("Error: no stress in stress.bin")

    monkeypatch.setattr(examples, "lines_request", broken)
    held = {"fingerprint": definition.fingerprint, "runId": "r1", "projectId": "p1"}
    unchanged = Result(definition, "unchanged", held)
    result = held_report(FakeApi(report=None), unchanged, False, 60, tmp_path)  # type: ignore[arg-type]
    assert result.status == "failed" and "no stress in stress.bin" in (result.problem or "")
    # A report already made is kept as it is: nothing is read for it.
    result = held_report(  # type: ignore[arg-type]
        FakeApi(report=MADE), Result(definition, "unchanged", held), False, 60, tmp_path
    )
    assert result.status == "unchanged"


def test_without_node_the_report_names_the_lines_as_before_and_the_loader_notes_it(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    definition = nozzle()
    monkeypatch.setattr(examples, "run_case", lambda *args: outcome_of(definition, []))
    monkeypatch.setattr(examples, "node", lambda: None)
    api = FakeApi()
    result = load(api, definition, None, tmp_path, 60)  # type: ignore[arg-type]
    assert result.status == "loaded" and result.lines_left_out
    assert ("POST", "/api/runs/run-1/report", None) in api.sent


def test_an_old_node_or_none_is_not_taken(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    program = tmp_path / "node"
    monkeypatch.setenv("PATH", str(tmp_path))
    assert report_lines.node() is None
    for version, taken in (("v20.19.4", False), ("v22.5.1", False), ("v22.6.0", True)):
        program.write_text(f"#!/bin/sh\necho {version}\n")
        program.chmod(0o755)
        assert (report_lines.node() is not None) is taken


@pytest.mark.skipif(report_lines.node() is None, reason="needs Node 22.6 or later")
def test_the_lines_are_worked_out_by_the_web_app_s_own_functions(tmp_path: Path) -> None:
    # The whole way through Node, on a run with no result files to read: apps/web's own test,
    # reportLinesScript.test.ts, holds the numbers of a run that has them.
    lines = nozzle().case.spec["classificationLines"]
    answers = {
        "/api/runs/r1": {
            "run": {
                "simulationId": "s1",
                "meshId": "m1",
                "spec": {"analysis": "modal", "geometryId": "g1"},
                "result": {},
            }
        },
        "/api/simulations/s1": {"simulation": {"spec": {"classificationLines": lines}}},
        "/api/meshes/m1": {"mesh": {"preparationId": "p1"}},
        "/api/geometries/g1/preparations/p1/topology": {"bodies": [{"tag": 1}]},
    }

    class Answers:
        def json(self, method: str, path: str, body: Any = None) -> Any:
            return answers[path]

    program = report_lines.node()
    assert program is not None
    request = report_lines.lines_request(Answers(), "r1", tmp_path / "lines", program)  # type: ignore[arg-type]
    ReportRequest.model_validate(request)
    assert [line["id"] for line in request["lines"]] == [line["id"] for line in lines]
    assert all("no stress to linearise" in line["problem"] for line in request["lines"])

    (tmp_path / "lines" / "run.json").unlink()
    answers["/api/runs/r1"]["run"]["spec"]["analysis"] = "linear_static"
    Answers.bytes = lambda self, path: b"not a mesh"  # type: ignore[attr-defined]
    with pytest.raises(LinesError):
        report_lines.lines_request(Answers(), "r1", tmp_path / "lines", program)  # type: ignore[arg-type]


def test_each_stored_run_s_report_is_downloaded_from_the_example_s_page() -> None:
    plate = read_manifest()[0]
    api = FakeApi()
    ok = Result(plate, "loaded", {"runId": "r1"})
    downloaded_rows(api, [ok])  # type: ignore[arg-type]
    assert ("GET", "/api/visit/plate-with-hole/run/report/pdf", None) in api.sent
    assert ok.status == "loaded" and ok.rows[-1].ok

    missing = Result(plate, "loaded", {"runId": "r1"})
    error = ApiError("GET /api/visit/plate-with-hole/run/report/pdf answered 404: no report")
    downloaded_rows(FakeApi(pdf=error), [missing])  # type: ignore[arg-type]
    assert missing.status == "failed" and not missing.rows[-1].ok

    page = Result(plate, "unchanged", {"runId": "r1"})
    downloaded_rows(FakeApi(pdf=b"<html>"), [page])  # type: ignore[arg-type]
    assert page.status == "failed"

    # Nothing is asked for a definition that holds no stored run.
    none = FakeApi()
    downloaded_rows(none, [Result(plate, "failed", None)])  # type: ignore[arg-type]
    assert none.sent == []


def test_a_case_s_differences_must_equal_those_of_the_make_verify_run() -> None:
    [folder] = case_folders(["V-03"])
    v03 = case_definition(folder)
    names = [check.name for check in v03.case.checks]
    assert names

    def loaded(errors: list[str]) -> Result:
        outcome = Outcome(
            v03.case, rows=[Row(n, "", "", e, "", True) for n, e in zip(names, errors, strict=True)]
        )
        return Result(v03, "loaded", {"runId": "r"}, outcome)

    same = ["+0.10 %"] * len(names)
    verified = [
        {
            "case": "V-03",
            "rows": [{"check": n, "error": e} for n, e in zip(names, same, strict=True)],
        }
    ]
    equal = loaded(same)
    compared_rows([equal], verified)
    assert equal.status == "loaded" and equal.rows[-1].computed == "equal"

    other = loaded(["+0.11 %"] + same[1:])
    compared_rows([other], verified)
    assert other.status == "failed" and "+0.11 % against +0.10 %" in other.rows[-1].computed

    absent = loaded(same)
    compared_rows([absent], [])
    assert absent.status == "failed" and absent.rows[-1].computed == "not in that run"


def test_cases_takes_every_verification_case_and_both_acceptance_cases() -> None:
    folders = all_case_folders()
    ids = [case_definition(f).id for f in folders]
    assert len([i for i in ids if i.startswith("V-")]) == 59
    assert [f.parent.name for f in folders if not f.name.startswith("V-")] == ["acceptance"] * 2
    assert len(set(ids)) == len(ids) == 61
    # Every case held back names a case there is, and says why.
    assert set(HELD_BACK) <= set(ids) and all(HELD_BACK.values())


def test_an_unchanged_definition_is_loaded_again_when_the_workers_run_other_versions() -> None:
    plate = read_manifest()[0]
    held = {"fingerprint": plate.fingerprint, "runId": "r1", "projectId": "p1"}
    stored = {"software": {**NOW, "gmsh": "4.13.1", "occt": "7.8.1"}}
    assert software_of(stored) == NOW
    assert software_of({"software": None}) is None and software_of({}) is None
    assert version_change(software_of(stored), NOW) is None

    newer = {**NOW, "calculix": "2.23", "deckFormat": 8}
    words = version_change(NOW, newer)
    assert words == (
        "the server's workers run other versions: deck format 7 to 8, CalculiX 2.22 to 2.23"
    )
    assert version_change(None, NOW) == "the versions that made its stored run are not known"
    # A stored run from before workers named a version reads as none.
    partly = version_change({**NOW, "deckFormat": None}, NOW)
    assert partly == "the server's workers run other versions: deck format none to 7"

    assert decide(plate, held, force=False, expect_unchanged=False, versions=words) is None
    assert reason(plate, held, False, words) == words
    refused = decide(plate, held, force=False, expect_unchanged=True, versions=words)
    assert refused is not None and refused.status == "changed"
    assert refused.problem == f"Not loaded: {words}."
    # The definition's own change is named before the versions, and --force last.
    assert reason(plate, {**held, "fingerprint": "0" * 64}, True, words).startswith(
        "its definition"
    )
    assert reason(plate, held, True, None) == "--force"
    assert reason(plate, None, False, None) == "nothing stored"


def test_the_workers_versions_are_asked_once_by_a_no_op_job() -> None:
    api = FakeApi()
    workers = WorkerVersions(api, 60)  # type: ignore[arg-type]
    assert workers.get() == NOW and workers.get() == NOW
    assert [(m, p) for m, p, _ in api.sent] == [("POST", "/api/jobs"), ("WAIT", "/api/jobs/j1")]
    assert api.sent[0][2] == {"type": "noop"}
    assert workers.note is None

    # A server from before M24.9 shows no versions: definitions are compared alone, and said so.
    old = WorkerVersions(FakeApi(job={"id": "j2", "status": "succeeded"}), 60)  # type: ignore[arg-type]
    assert old.get() is None and old.note is not None and "before M24.9" in old.note

    # A no-op job that did not succeed fails every definition that needs the answer, once asked.
    failing = FakeApi(job={"id": "j3", "status": "failed", "failureMessage": "no worker"})
    workers = WorkerVersions(failing, 60)  # type: ignore[arg-type]
    for _ in range(2):
        with pytest.raises(ApiError, match="j3 .* ended failed: no worker"):
            workers.get()
    assert [p for m, p, _ in failing.sent if m == "POST"] == ["/api/jobs"]

    # A worker that names no versions is not taken as "the same versions".
    silent = WorkerVersions(FakeApi(job={"id": "j4", "status": "succeeded", "software": None}), 60)  # type: ignore[arg-type]
    with pytest.raises(ApiError, match="named no versions"):
        silent.get()


def test_an_unchanged_definition_whose_stored_run_is_not_pinned_gets_its_pin_and_nothing_else() -> (
    None
):
    plate = read_manifest()[0]
    held = {"fingerprint": plate.fingerprint, "runId": "r1", "projectId": "p1"}
    unpinned = {"id": "r1", "rawOutput": {"pinned": False}}

    api = FakeApi()
    result = held_pin(api, Result(plate, "unchanged", held), unpinned, False)  # type: ignore[arg-type]
    assert result.status == "unchanged" and result.ok
    assert api.sent == [("PUT", "/api/runs/r1/pin", {"pinned": True})]

    pinned = FakeApi()
    stored = {"id": "r1", "rawOutput": {"pinned": True}}
    assert held_pin(pinned, Result(plate, "unchanged", held), stored, False).ok  # type: ignore[arg-type]
    assert pinned.sent == []

    # --expect-unchanged pins nothing: a stored run without its pin is refused instead.
    checked = FakeApi()
    result = held_pin(checked, Result(plate, "unchanged", held), unpinned, True)  # type: ignore[arg-type]
    assert result.status == "changed" and "not pinned" in (result.problem or "")
    assert checked.sent == []

    refused = FakeApi(pinning=ApiError("PUT /api/runs/r1/pin answered 404"))
    result = held_pin(refused, Result(plate, "unchanged", held), unpinned, False)  # type: ignore[arg-type]
    assert result.status == "failed" and "404" in (result.problem or "")

    # A definition already failed (its report) is left as it is.
    failed = Result(plate, "failed", held, problem="The stored run's report: none")
    assert held_pin(FakeApi(), failed, unpinned, False) is failed  # type: ignore[arg-type]


def test_all_takes_every_example_and_every_case() -> None:
    examples, cases = read_manifest(), all_case_folders()
    everything = chosen([], cases=False, everything=True)
    assert [d.id for d in everything[: len(examples)]] == [d.id for d in examples]
    assert len(everything) == len(examples) + len(cases)
    assert [d.id for d in chosen([], cases=False, everything=False)] == [d.id for d in examples]
    assert len(chosen([], cases=True, everything=False)) == len(cases)
    named = chosen(["plate-with-hole", "V-01"], cases=False, everything=False)
    assert [d.id for d in named] == ["plate-with-hole", "V-01"]
    with pytest.raises(ValueError, match="either --all or ids"):
        chosen(["V-01"], cases=False, everything=True)
    with pytest.raises(ValueError, match="V-999"):
        chosen(["V-999"], cases=False, everything=False)


def test_versions_chooses_which_versions_a_stored_run_is_compared_by() -> None:
    """M24.45 (ADR-430): --versions names the versions compared, every one by default."""
    assert compared_versions("clearfea,deckFormat,calculix,gmsh") == tuple(examples.VERSIONS)
    # In VERSIONS' order, whatever the list's, spaces and a trailing comma taken.
    assert compared_versions(" gmsh, deckFormat ,calculix,") == ("deckFormat", "calculix", "gmsh")
    with pytest.raises(ValueError, match="clearfea, deckFormat, calculix, gmsh; occt is not one"):
        compared_versions("gmsh,occt")
    with pytest.raises(ValueError, match="it names none"):
        compared_versions(" , ")

    keys = compared_versions("deckFormat,calculix,gmsh")
    release = {**NOW, "clearfea": "0.25.0+abc1234"}
    # Only the ClearFEA version differs: compared by every version it is loaded again, without
    # the ClearFEA version it is not.
    assert version_change(NOW, release) == (
        "the server's workers run other versions: ClearFEA 0.24.0 to 0.25.0+abc1234"
    )
    assert version_change(NOW, release, keys) is None
    # A version that is still compared still loads it, and names only what is compared.
    solver = {**release, "calculix": "2.23"}
    assert version_change(NOW, solver, keys) == (
        "the server's workers run other versions: CalculiX 2.22 to 2.23"
    )
    assert version_change(None, release, keys) == (
        "the versions that made its stored run are not known"
    )
    assert left_out_words(keys) == (
        "Stored runs were compared by deck format, CalculiX, Gmsh alone (--versions): "
        "one made by another ClearFEA was kept."
    )


class SystemSpaceApi(FakeApi):
    """FakeApi as main() reaches it: the system space holds `held`, whose stored run is `run`."""

    def __init__(self, held: dict[str, Any], run: dict[str, Any], software: dict[str, Any]) -> None:
        super().__init__(report=MADE, job={"id": "j1", "status": "succeeded", "software": software})
        self.held, self.run = held, run
        self.queue_patience = 0.0

    def sign_in_system(self) -> None:
        self.sent.append(("POST", "/api/session/verification?account=system", None))

    def json(self, method: str, path: str, body: Any = None) -> Any:
        if path == "/api/examples":
            self.sent.append((method, path, body))
            return {"examples": [self.held]}
        if method == "GET" and path == f"/api/runs/{self.held['runId']}":
            self.sent.append((method, path, body))
            return {"run": self.run}
        return super().json(method, path, body)


@pytest.mark.parametrize(
    ("flags", "code", "changed"),
    [
        ([], 1, True),
        (["--versions", "clearfea,deckFormat,calculix,gmsh"], 1, True),
        (["--versions", "deckFormat,calculix,gmsh"], 0, False),
    ],
)
def test_the_loader_leaves_out_of_its_comparison_what_versions_leaves_out(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, flags: list[str], code: int, changed: bool
) -> None:
    """Through main(): a stored run made by another ClearFEA release alone is changed by default
    and unchanged with the ClearFEA version left out, which the table says (M24.45, ADR-430)."""
    plate = read_manifest()[0]
    held = {"id": plate.id, "fingerprint": plate.fingerprint, "runId": "r1", "projectId": "p1"}
    run = {"id": "r1", "software": NOW, "rawOutput": {"pinned": True}}
    api = SystemSpaceApi(held, run, {**NOW, "clearfea": "0.25.0+abc1234"})
    monkeypatch.setattr(examples, "Client", lambda base: api)
    argv = ["examples", plate.id, "--api", "http://server", "--out", str(tmp_path)]
    monkeypatch.setattr(sys, "argv", [*argv, "--expect-unchanged", *flags])
    assert examples.main() == code
    saved = json.loads((tmp_path / "results.json").read_text())
    assert [r["status"] for r in saved] == ["changed" if changed else "unchanged"]
    text = (tmp_path / "results.md").read_text()
    assert ("ClearFEA 0.24.0 to 0.25.0+abc1234" in text) is changed
    assert ("one made by another ClearFEA was kept" in text) is not changed
    # Nothing was loaded either way.
    assert not [s for s in api.sent if s[1].endswith("/loads") or s[1] == "/api/projects"]


def test_versions_refuses_a_key_that_is_not_a_version(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(examples, "Client", lambda base: pytest.fail("no server is asked"))
    argv = ["examples", "--api", "http://server", "--out", str(tmp_path), "--versions", "release"]
    monkeypatch.setattr(sys, "argv", argv)
    assert examples.main() == 2
    assert "release is not one of them" in capsys.readouterr().err
