# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the families of generated parts (M20.18a, ADR-239): the sets, the generator on
a few parts and on the truth of the whole quick set, the unit lines, the mesh's own volume and
the judge.

No import job and no mesh here: `make families` runs them.
"""

import json
import struct
from dataclasses import replace
from pathlib import Path

import pytest

from families import generate, recipes, stepfile
from families.parts import Built, limit, refused
from harness import families
from harness.corpus import Stage

# ---- the sets ------------------------------------------------------------------------------------


def test_each_set_holds_the_one_before_and_the_quick_set_both_ends_of_every_sweep():
    parts = recipes.all_parts()
    quick, standard = recipes.parts_of("quick"), recipes.parts_of("standard")
    assert {p.id for p in quick} <= {p.id for p in standard} <= {p.id for p in parts}
    assert (len(quick), len(standard), len(parts)) == (68, 196, 346)
    assert {p.family for p in quick} == {"wall", "small", "sharp", "curved", "units"}
    ladders = {(p.family, p.sweep) for p in parts if p.steps == 13}
    in_quick = {(p.family, p.sweep) for p in quick}
    for family, sweep in ladders & in_quick:
        places = sorted(p.index for p in quick if (p.family, p.sweep) == (family, sweep))
        assert places == [0, 6, 12], sweep
    for family, sweep in ladders:
        places = sorted(p.index for p in standard if (p.family, p.sweep) == (family, sweep))
        assert places == [0, 2, 4, 6, 8, 10, 12], sweep


def test_every_small_feature_is_in_the_quick_set_once_and_on_both_part_sizes():
    sweeps = {p.sweep for p in recipes.parts_of("quick") if p.family == "small"}
    assert sweeps == {"hole-10mm", "fillet-1m", "chamfer-10mm", "step-1m", "pin-10mm", "fillets"}
    every = {p.sweep for p in recipes.parts_of("standard") if p.family == "small"}
    assert len(every) == 11


def test_a_run_is_narrowed_by_a_family_a_sweep_or_a_part():
    assert {p.family for p in generate.select("quick", ["wall"])} == {"wall"}
    assert {p.sweep for p in generate.select("full", ["small-pin-10mm"])} == {"pin-10mm"}
    assert [p.id for p in generate.select("full", ["wall-plate-0.1"])] == ["wall-plate-0.1"]
    with pytest.raises(ValueError, match="No set is called nightly"):
        generate.select("nightly", [])


# ---- the generator -------------------------------------------------------------------------------

#: One part of each family, a unit by conversion and a part with no closed form.
A_FEW = [
    "wall-shelled-box-0.00316",
    "small-fillets-0.000316",
    "sharp-drill-point-118",
    "curved-torus-0.5",
    "curved-revolved-spline-0.5",
    "units-unit-line-inch-lower-case",
]


def few() -> list:
    parts = [p for p in recipes.all_parts() if p.id in A_FEW]
    assert len(parts) == len(A_FEW)
    return parts


def test_the_generator_writes_the_same_files_twice():
    assert generate.differences(few()) == []


@pytest.fixture(scope="module")
def quick(tmp_path_factory) -> dict:
    out = tmp_path_factory.mktemp("families")
    manifest = generate.generate(recipes.parts_of("quick"), out)
    return {"out": out, "parts": {r["id"]: r for r in manifest["parts"]}}


def test_the_truth_of_every_part_of_the_quick_set_is_what_opencascade_measures(quick):
    # generate() stops on a truth that is not the part's; here, that every part has one.
    for record in quick["parts"].values():
        path = quick["out"] / record["file"]
        assert path.read_bytes().startswith(b"ISO-10303-21;"), record["id"]
        truth = record["truth"]
        if record["expect"]["cause"] == "unit_unreadable":
            assert truth is None
            continue
        assert truth["bodies"] == 1 and truth["faces"] >= 1 and truth["edges"] >= 1
        assert truth["volume"] > 0 and len(truth["centre"]) == 3
    sources = {r["truth"]["source"] for r in quick["parts"].values() if r["truth"]}
    assert sources == {generate.CLOSED_FORM, generate.OPENCASCADE}
    observed = {r["sweep"] for r in quick["parts"].values() if r["truth"]} - {
        r["sweep"]
        for r in quick["parts"].values()
        if r["truth"] and r["truth"]["source"] == generate.CLOSED_FORM
    }
    assert observed == {"revolved-spline"}


def test_the_truth_is_in_metres_at_the_unit_the_import_is_given(quick):
    parts = quick["parts"]
    plate = parts["wall-plate-0.1"]["truth"]
    assert plate["volume"] == pytest.approx(0.1 * 0.06 * 0.01, rel=1e-12)
    assert plate["centre"] == pytest.approx([0.05, 0.03, 0.005], rel=1e-12)
    assert (plate["bodies"], plate["faces"], plate["edges"]) == (1, 6, 12)
    # One part of 100 mm, whatever unit its file is in.
    mm, inch = parts["units-unit-mm"]["truth"], parts["units-unit-in"]["truth"]
    assert inch["volume"] == pytest.approx(mm["volume"], rel=1e-11)
    assert inch["centre"] == pytest.approx(mm["centre"], rel=1e-11)
    # A file whose 100 is millimetres, confirmed as metres, is a part of 100 m.
    as_m = parts["units-confirmed-mm-as-m"]
    assert as_m["confirmed"] == "m" and as_m["unit_line"] == "mm"
    assert as_m["truth"]["volume"] == pytest.approx(mm["volume"] * 1e9, rel=1e-11)
    # A sphere with its two poles and its seam; a cone closing in a point.
    assert parts["curved-sphere-whole"]["truth"]["edges"] == 3
    assert parts["sharp-cone-80"]["truth"]["edges"] == 3


def test_a_truth_that_is_not_the_part_s_stops_the_generator(tmp_path):
    part = next(p for p in recipes.all_parts() if p.id == "wall-plate-0.1")
    right = part.build

    def wrong(occ: object) -> Built:
        built = right(occ)
        assert built.volume is not None
        return replace(built, volume=built.volume * (1 + 1e-6), edges=11)

    with pytest.raises(generate.TruthError) as raised:
        generate.generate([replace(part, build=wrong)], tmp_path)
    assert "edges: the recipe says 11, the part has 12" in str(raised.value)
    assert "volume: the recipe says" in str(raised.value)


def test_the_expected_outcomes_that_are_not_a_mesh_name_their_job_and_cause():
    parts = {p.id: p for p in recipes.all_parts()}
    unread = parts["units-unit-line-micrometre"].expect
    assert (unread.outcome, unread.stage, unread.cause) == ("refused", "import", "unit_unreadable")
    assert unread.text == "import refused: unit_unreadable"
    for part in parts.values():
        if part.expect.outcome == "known limit":
            assert part.expect.shows and part.expect.limit, part.id
        if part.expect.outcome == "refused":
            assert part.expect.stage in ("import", "mesh") and part.expect.cause, part.id


def test_a_part_past_a_measured_threshold_expects_its_limit_or_its_refusal():
    expect = {p.id: p.expect.text for p in recipes.all_parts()}
    sharp = "known limit (mesh refused: sharp_tip)"
    assert (expect["sharp-cone-40"], expect["sharp-cone-30"]) == ("meshed", sharp)
    assert (expect["sharp-drill-point-60"], expect["sharp-drill-point-45"]) == ("meshed", sharp)
    assert {expect[f"sharp-countersink-{a}"] for a in (170, 20)} == {"meshed"}
    too_large = "mesh refused: mesh_too_large"
    assert (expect["wall-plate-0.00316"], expect["wall-plate-0.00178"]) == ("meshed", too_large)
    assert {expect[f"wall-{w}-0.0001"] for w in ("shelled-box", "tube", "rib")} == {"meshed"}
    small = "known limit (mesh refused: mesher_failed)"
    assert (expect["units-confirmed-m-as-mm"], expect["units-confirmed-mm-as-m"]) == (
        small,
        "meshed",
    )


def test_every_known_limit_is_a_row_of_the_verification_document():
    text = (Path(__file__).resolve().parents[3] / "docs" / "VERIFICATION.md").read_text()
    section = text.split("## Known limits of import and meshing", 1)[1].split("\n## ", 1)[0]
    limits = [line for line in section.splitlines() if line.startswith("| **")]
    rows = {line.split("|")[1].strip().strip("*") for line in limits}
    named = {p.expect.limit for p in recipes.all_parts() if p.expect.outcome == "known limit"}
    assert named and named <= rows


# ---- the unit lines ------------------------------------------------------------------------------


def test_every_unit_line_is_written_once_with_its_factor_from_the_units_table(quick):
    text = (quick["out"] / quick["parts"]["units-unit-in"]["file"]).read_text()
    assert "CONVERSION_BASED_UNIT('INCH',#" in text and "LENGTH_MEASURE(25.4)" in text
    assert "SI_UNIT(.MILLI.,.METRE.)" in text  # the unit the inch is written in
    spaced = (quick["out"] / quick["parts"]["units-unit-line-mm-spaced"]["file"]).read_text()
    assert "( LENGTH_UNIT ( ) NAMED_UNIT ( * ) SI_UNIT ( .MILLI., .METRE. ) );" in spaced
    by_conversion = quick["parts"]["units-unit-line-mm-by-conversion"]
    text = (quick["out"] / by_conversion["file"]).read_text()
    assert "CONVERSION_BASED_UNIT('MILLIMETRE',#" in text and "LENGTH_MEASURE(0.001)" in text
    assert "SI_UNIT($,.METRE.)" in text
    assert "PRODUCT('units-unit-line-mm-by-conversion'," in text
    assert stepfile.FIXED_STAMP in text
    assert {stepfile.UNIT_LINES[k].unit for k in ("mm", "m", "cm", "in", "ft")} == {
        "mm",
        "m",
        "cm",
        "in",
        "ft",
    }


def test_a_step_real_keeps_its_decimal_point():
    assert stepfile.real(25.4) == "25.4"
    assert stepfile.real(0.0254 / 0.001) == "25.4"
    assert stepfile.real(1.0) == "1."
    assert stepfile.real(1e-7) == "1.E-7"
    assert stepfile.factor("ft") == 0.3048


# ---- the mesh's own volume -----------------------------------------------------------------------


def mesh_bin(order: int, positions: list[tuple[float, float, float]]) -> bytes:
    """A version 3 mesh.bin of one tetrahedron and nothing else (packages/spec/volume-mesh.md)."""
    per = len(positions)
    header = struct.pack("<4s11I", b"CFVM", 3, order, per, 1, per, 1, 0, 0, 0, 0, 0)
    flat = [value for position in positions for value in position]
    body = struct.pack(f"<{len(flat)}d", *flat) + struct.pack(f"<{per}I", *range(per))
    return header + body + struct.pack("<iIIII", 1, order, per, 0, 1)


CORNERS = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)]


def ten_nodes() -> list[tuple[float, float, float]]:
    edges = ((0, 1), (1, 2), (2, 0), (3, 0), (3, 2), (3, 1))
    middles = [
        tuple((a + b) / 2 for a, b in zip(CORNERS[i], CORNERS[j], strict=True)) for i, j in edges
    ]
    return CORNERS + middles


def test_the_mesh_s_volume_counts_a_curved_element_as_it_is_curved():
    assert families.mesh_volume(mesh_bin(1, CORNERS)) == pytest.approx(1 / 6, rel=1e-14)
    straight = ten_nodes()
    assert families.mesh_volume(mesh_bin(2, straight)) == pytest.approx(1 / 6, rel=1e-14)
    # The middle node of the edge from corner 0 to corner 1 moved by d adds -(d_y + d_z) / 6:
    # the integral of d . grad(4 (1 - x - y - z) x) over the tetrahedron.
    bulged = list(straight)
    bulged[4] = (0.5, -0.1, -0.1)
    assert families.mesh_volume(mesh_bin(2, bulged)) == pytest.approx(0.2, rel=1e-13)
    with pytest.raises(ValueError, match="not a version 3"):
        families.mesh_volume(b"CFVM" + struct.pack("<II", 2, 2) + bytes(40))


# ---- the judge -----------------------------------------------------------------------------------

TRUTH = {
    "bodies": 1,
    "faces": 7,
    "edges": 15,
    "volume": 4.0e-4,
    "centre": [0.05, 0.05, 0.025],
    "source": "closed form",
}


def record(expect: object = None, tolerance: float = 5e-3) -> dict:
    expect = expect or recipes.Expect()
    return {
        "id": "small-hole-10mm-0.1",
        "family": "small",
        "sweep": "hole-10mm",
        "step": "0.1",
        "confirmed": None,
        "tolerance": tolerance,
        "expect": json.loads(json.dumps(expect.__dict__)),
        "truth": dict(TRUTH),
    }


def row(**changes: object) -> families.Row:
    made = families.Row(
        id="small-hole-10mm-0.1",
        family="small",
        sweep="hole-10mm",
        step="0.1",
        expected="meshed",
        imported=Stage("ok", seconds=2.5),
        bodies=1,
        faces=7,
        edges=15,
        volume=4.0e-4,
        centre=[0.05, 0.05, 0.025],
        size=0.15,
        meshed=Stage("ok", seconds=4.0),
        elements=20000,
        nodes=30000,
        verdict="pass",
        failed_elements=0,
        warned_elements=0,
        mesh_volume=4.0e-4 * (1 + 1e-4),
    )
    return replace(made, **changes)


def test_a_part_that_meshes_as_its_truth_says_is_as_expected():
    judged = families.judge(record(), row())
    assert (judged.did, judged.judged, judged.reasons) == ("meshed, pass", "as expected", [])
    assert judged.volume_error == 0 and judged.mesh_volume_error == pytest.approx(1e-4)
    assert families.judge(record(), row(verdict="warn")).judged == "as expected"


def test_a_verdict_of_fail_a_refusal_and_a_time_limit_are_not_as_expected():
    failed = families.judge(record(), row(verdict="fail", failed_elements=3))
    assert (failed.did, failed.judged) == ("meshed, fail", families.NOT)
    assert failed.reasons == ["expected: meshed, pass or warn"]
    refusal = Stage("refused: mesh_too_large", "Make the mesh sizes larger.", 1.0)
    refusedrow = families.judge(record(), row(meshed=refusal, verdict="", mesh_volume=None))
    assert refusedrow.did == "mesh refused: mesh_too_large" and refusedrow.judged == families.NOT
    assert refusedrow.reasons[-1] == "Make the mesh sizes larger."
    late = families.judge(record(), row(meshed=Stage("time limit", "", 300.2), mesh_volume=None))
    assert (late.did, late.judged) == ("mesh time limit", families.NOT)
    fault = Stage("fault: adapter_error", "x")
    crashed = families.judge(record(), row(imported=fault, meshed=None))
    assert crashed.did == "import fault: adapter_error" and crashed.judged == families.NOT


def test_the_truth_is_held_exactly_for_counts_and_closely_for_volume_and_centre():
    counts = families.judge(record(), row(edges=16))
    assert counts.did == "meshed, pass; counts differ" and counts.judged == families.NOT
    assert "bodies, faces, edges [1, 7, 16], the truth [1, 7, 15]" in counts.reasons
    assert families.judge(record(), row(volume=4.0e-4 * (1 + 5e-7))).judged == "as expected"
    volume = families.judge(record(), row(volume=4.0e-4 * (1 + 2e-6)))
    assert volume.did == "meshed, pass; volume at import off"
    assert "the volume at import is off by 2.0e-06" in volume.reasons
    centre = families.judge(record(), row(centre=[0.05, 0.05, 0.025 + 0.15 * 3e-6]))
    assert centre.did == "meshed, pass; centre at import off"
    mesh = families.judge(record(), row(mesh_volume=4.0e-4 * 1.01))
    assert mesh.did == "meshed, pass; mesh volume off" and mesh.judged == families.NOT
    assert "the mesh's volume is off by 1.0e-02, over 5e-03" in mesh.reasons
    assert families.judge(record(tolerance=2e-2), row(mesh_volume=4.0e-4 * 1.01)).judged == (
        "as expected"
    )


def test_a_refusal_is_expected_by_its_job_and_its_cause():
    sharp = record(refused("mesh", "sharp_tip"))
    refusal = Stage("refused: sharp_tip", "The part could not be meshed at the sharp tip.", 2.0)
    met = families.judge(sharp, row(meshed=refusal, verdict="", mesh_volume=None))
    assert (met.did, met.judged) == ("mesh refused: sharp_tip", "as expected")
    other = Stage("refused: mesher_failed", "no", 2.0)
    missed = families.judge(sharp, row(meshed=other, verdict="", mesh_volume=None))
    assert missed.judged == families.NOT
    assert missed.reasons[0] == "expected: mesh refused: sharp_tip"
    assert families.judge(sharp, row()).judged == families.NOT
    unread = record(refused("import", "unit_unreadable"))
    unread["truth"] = None
    stage = Stage("refused: unit_unreadable", "x", 0.1)
    assert families.judge(unread, row(imported=stage, meshed=None)).judged == "as expected"


def test_a_known_limit_is_met_by_what_it_shows_or_by_a_good_mesh_and_by_nothing_else():
    limited = record(limit("mesh refused: mesh_too_large", "walls"))
    assert families.expected_text(limited["expect"]) == "known limit: mesh refused: mesh_too_large"
    refusal = Stage("refused: mesh_too_large", "Make the mesh sizes larger.", 1.0)
    met = families.judge(limited, row(meshed=refusal, verdict="", mesh_volume=None))
    assert (met.judged, met.reasons) == (families.KNOWN_LIMIT, [])
    better = families.judge(limited, row())
    assert better.judged == families.BETTER
    assert better.reasons == ["its limit says: mesh refused: mesh_too_large"]
    worse = families.judge(limited, row(meshed=Stage("time limit", "", 300.0), mesh_volume=None))
    assert worse.judged == families.NOT
    assert worse.reasons[0] == "expected: mesh refused: mesh_too_large"
    # A limit may be a truth the part misses: the words are the row's own.
    coarse = record(limit("meshed, warn; mesh volume off", "curved"))
    judged = families.judge(coarse, row(verdict="warn", mesh_volume=4.0e-4 * 1.01))
    assert judged.judged == families.KNOWN_LIMIT


# ---- the tables ----------------------------------------------------------------------------------


def test_the_tables_say_what_each_part_did_and_where_each_sweep_stops():
    good = families.judge(record(), row())
    refusal = Stage("refused: mesh_too_large", "Make the mesh sizes larger.", 1.0)
    limited = record(limit("mesh refused: mesh_too_large", "small features"))
    limited_row = row(id="small-hole-10mm-0.01", step="0.01", meshed=refusal, verdict="")
    met = families.judge(limited, replace(limited_row, mesh_volume=None, elements=None))
    late = Stage("time limit", "", 300.2)
    last = row(id="small-hole-10mm-1e-06", step="1e-06", meshed=late, verdict="", elements=None)
    bad = families.judge(record(), replace(last, mesh_volume=None))
    rows = [good, met, bad]
    text = families.table(rows)
    assert (
        "| small-hole-10mm-0.1 | meshed | meshed, pass | 1 / 7 / 15 | 0.0e+00 | 20,000 "
        "| pass (0 / 0) | 1.0e-04 | 2.5 | 4.0 | as expected |"
    ) in text
    assert "| 2.5 | 1.0 | known limit |" in text
    assert "| **NOT as expected**: expected: meshed, pass or warn |" in text
    sweeps = families.by_sweep(rows)
    assert (
        "| small | hole-10mm | 0.1: meshed, pass<br>0.01: mesh refused: mesh_too_large"
        "<br>1e-06: **mesh time limit** |"
    ) in sweeps
    assert families.totals(rows, 12.0) == (
        "3 parts: 3 imported, 1 meshed (verdicts: pass 1); 1 as expected, 1 known limit, "
        "1 NOT as expected; 313 s in the jobs, 12 s on the clock"
    )


def test_a_run_s_rows_are_read_back_from_its_results(tmp_path):
    judged = families.judge(record(), row())
    document = {"rows": [json.loads(json.dumps(judged, default=lambda o: o.__dict__))]}
    (tmp_path / "results.json").write_text(json.dumps(document))
    assert families.read_rows(tmp_path / "results.json") == [judged]
