# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the families of generated parts (M20.18a and M20.18b, ADR-239): the sets, the
generator on a few parts and on the truth of the whole quick set, the unit lines, the files of
several bodies, the damage done to a file, the mesh's own volume and elements through a wall,
the recipe of a part's preparation steps and the judge.

No import job and no mesh here: `make families` runs them.
"""

import json
import re
import struct
from dataclasses import replace
from pathlib import Path

import pytest

from families import damaged, generate, recipes, stepfile
from families.parts import Built, limit, pair_up, refused
from harness import families
from harness.corpus import Stage

# ---- the sets ------------------------------------------------------------------------------------

#: The families of one body (M20.18a) and the later ones (M20.18b).
ONE_BODY = {"wall", "small", "sharp", "curved", "units"}
LATER = {"together", "sweeps", "steps", "repair", "damaged"}


def test_each_set_holds_the_one_before_and_the_quick_set_both_ends_of_every_sweep():
    parts = recipes.all_parts()
    quick, standard = recipes.parts_of("quick"), recipes.parts_of("standard")
    assert {p.id for p in quick} <= {p.id for p in standard} <= {p.id for p in parts}
    assert (len(quick), len(standard), len(parts)) == (128, 351, 579)
    assert {p.family for p in quick} == ONE_BODY | LATER
    one_body = [[p for p in chosen if p.family in ONE_BODY] for chosen in (quick, standard, parts)]
    assert [len(chosen) for chosen in one_body] == [68, 196, 346]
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
        if truth is None:
            assert record["expect"]["outcome"] == "refused" and record["damage"], record["id"]
            continue
        assert truth["bodies"] >= 1 and truth["faces"] >= 1 and truth["edges"] >= 1
        assert (truth["bodies"] == 1) == (record["family"] in ONE_BODY or not truth["together"])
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
            assert part.expect.stage in ("import", "prepare", "mesh") and part.expect.cause, part.id


def test_a_part_past_a_measured_threshold_expects_its_limit_or_its_refusal():
    expect = {p.id: p.expect.text for p in recipes.all_parts()}
    sharp = "known limit (mesh refused: sharp_tip)"
    assert (expect["sharp-cone-40"], expect["sharp-cone-30"]) == ("meshed", sharp)
    assert (expect["sharp-drill-point-60"], expect["sharp-drill-point-45"]) == ("meshed", sharp)
    assert {expect[f"sharp-countersink-{a}"] for a in (170, 20)} == {"meshed"}
    # Every wall is expected to mesh: one too thin for proximity capture's sizes is meshed again
    # without its narrow gap (ADR-248), the plate as the shelled box and the tube (ADR-284 item 5;
    # until M20.47 the plate under a 300th was expected refused as too large, ADR-258 item 8).
    walls = ("plate", "shelled-box", "tube", "rib")
    assert {expect[f"wall-{w}-{t}"] for w in walls for t in ("0.00178", "0.0001")} == {"meshed"}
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
        "| pass (0 / 0) | 1.0e-04 |  | 2.5 |  | 4.0 | as expected |"
    ) in text
    assert "| 2.5 |  | 1.0 | known limit |" in text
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


# ---- the later families (M20.18b): the sets and the generator -----------------------------------


def test_each_later_family_has_a_part_that_must_mesh_and_one_that_must_be_refused():
    """PLAN M20.18b's exit, in the quick set already. A family none of whose parts a job
    should refuse holds the refusal of its own kind (ADR-260): an imprint left with its
    reason, a sweep left with its reason. Repair's own, that a mesh with nothing to repair is
    left as it is, is the judge's rule (below)."""
    quick = recipes.parts_of("quick")
    for family in LATER:
        outcomes = {p.expect.outcome for p in quick if p.family == family}
        assert "meshed" in outcomes, family
    refusals = {(p.family, p.expect.stage, p.expect.cause) for p in quick if p.expect.cause}
    assert ("steps", "prepare", "step_failed") in refusals
    assert {("damaged", "import", "open_sheet"), ("damaged", "import", "step_unreadable")} <= (
        refusals
    )


def test_the_refusals_of_their_own_kind_are_in_the_truth(quick):
    parts = quick["parts"]
    left = {
        r["truth"]["together"]["imprint"]
        for r in parts.values()
        if r["family"] == "together" and r["truth"]["together"]
    }
    assert {"none", "imprinted", "left: gap", "left: overlap"} <= left
    classes = {
        body["sweep"]
        for r in parts.values()
        if r["family"] == "sweeps"
        for body in r["truth"]["solids"]
    }
    assert {"one_to_one", "none"} <= classes
    assert all(r["run"]["automatic"] for r in parts.values() if r["family"] == "sweeps")
    assert all(r["run"]["repair"] for r in parts.values() if r["family"] == "repair")


#: One part of each later family: two bodies whose file the import imprints, a pin in a hole,
#: a sweep, a near-sweep, a part in metres, each kind of step, a repair part, a damaged file.
A_FEW_MORE = [
    "together-touching-part-of-a-face",
    "together-pin-in-hole-0.0119",
    "together-stack-5",
    "sweeps-star-14.1",
    "sweeps-nearly-draft-0.01",
    "sweeps-in-metres-with-holes",
    "steps-split-tangent-to-a-fillet",
    "steps-imprint-part-of-a-face",
    "steps-suppress-a-pin-from-its-hole",
    "repair-nearly-one-plane-0.001",
    "damaged-two-blocks-face-turned-over",
    "damaged-holed-block-edge-missing",
]


def test_the_generator_writes_files_of_several_bodies_the_same_twice():
    parts = [p for p in recipes.all_parts() if p.id in A_FEW_MORE]
    assert len(parts) == len(A_FEW_MORE)
    assert generate.differences(parts) == []


def test_a_file_of_two_bodies_names_each_and_carries_one_unit_each(quick):
    record = quick["parts"]["together-touching-part-of-a-face"]
    text = (quick["out"] / record["file"]).read_text()
    for name in ("", "-1", "-2"):
        assert f"PRODUCT('together-touching-part-of-a-face{name}'," in text
    # The writer numbers the places of the bodies across its session: here from 1, always.
    assert "NEXT_ASSEMBLY_USAGE_OCCURRENCE('1'," in text
    assert "NEXT_ASSEMBLY_USAGE_OCCURRENCE('2'," in text
    assert text.count("NEXT_ASSEMBLY_USAGE_OCCURRENCE(") == 2
    assert "SI_UNIT(.MILLI.,.METRE.)" in text and stepfile.FIXED_STAMP in text


def test_the_truth_of_bodies_together_is_in_metres_and_holds_what_the_import_must_find(quick):
    parts = quick["parts"]
    touching = parts["together-touching-part-of-a-face"]["truth"]
    # The file holds two blocks of six faces; the import cuts the larger one's face.
    assert touching["file"] == [12, 24]
    assert (touching["bodies"], touching["faces"], touching["edges"]) == (2, 13, 28)
    assert [b["volume"] for b in touching["solids"]] == pytest.approx([1.2e-4, 3.6e-5], rel=1e-12)
    assert touching["together"] == {
        "bonds": [{"area": pytest.approx(1.2e-3, rel=1e-12), "gap": 0.0, "overlap": 0.0}],
        "imprint": "imprinted",
        "crossing": 0,
        "imprinted": [13, 28],
    }
    edge = parts["together-touching-edge"]["truth"]
    assert edge["together"]["bonds"] == [] and edge["together"]["imprint"] == "none"
    # A gap wider than the tolerance of contact detection is no pair; a narrower one is.
    wide, narrow = parts["together-gap-1"]["truth"], parts["together-gap-0.0005"]["truth"]
    assert wide["together"]["bonds"] == [] and wide["together"]["imprint"] == "none"
    (bond,) = narrow["together"]["bonds"]
    assert bond["gap"] == pytest.approx(5e-7, rel=1e-12) and bond["overlap"] == 0
    assert narrow["together"]["imprint"] == "left: gap"
    crossing = parts["together-overlap-1"]["truth"]["together"]
    assert (crossing["crossing"], crossing["imprint"]) == (1, "left: overlap")
    stack = parts["together-stack-50"]["truth"]
    assert stack["bodies"] == 50 and len(stack["together"]["bonds"]) == 49


def test_a_sweep_s_run_names_its_method_and_the_line_across_its_thinnest_wall(quick):
    bar = quick["parts"]["sweeps-rectangle-200"]
    assert bar["run"]["automatic"] and bar["run"]["through"] == 2
    start, end = bar["run"]["probe"]
    # Across the thickness of 10 mm, in metres, away from the middle of the width and from
    # any layer's end.
    assert (start[1], end[1]) == pytest.approx((0.0, 0.01))
    assert start[0] == end[0] != pytest.approx(0.02) and start[2] == end[2]
    assert bar["truth"]["solids"][0]["sweep"] == "one_to_one"
    metres = quick["parts"]["sweeps-in-metres-with-holes"]
    assert metres["unit_line"] == "m"
    assert metres["truth"]["volume"] == pytest.approx(
        quick["parts"]["sweeps-with-holes-14.1"]["truth"]["volume"], rel=1e-9
    )
    draft = quick["parts"]["sweeps-nearly-draft-0.01"]
    assert draft["truth"]["solids"][0]["sweep"] == "none" and draft["run"]["probe"] is None


def test_the_truth_after_a_part_s_steps_is_checked_by_opencascade_s_own_cuts(quick, tmp_path):
    split = quick["parts"]["steps-split-through-a-hole"]
    assert split["run"]["steps"] == [
        {
            "kind": "split",
            "body": 0,
            "point": [0.05, 0.0, 0.0],
            "normal": [1.0, 0.0, 0.0],
            "keep": "both",
        }
    ]
    after = split["truth"]["after"]
    assert (after["bodies"], after["faces"], after["edges"]) == (2, 17, 39)
    assert sum(after["volumes"]) == pytest.approx(split["truth"]["volume"], rel=1e-12)
    refused_ = quick["parts"]["steps-split-past-the-part"]
    assert refused_["truth"]["after"] is None and refused_["expect"]["cause"] == "step_failed"

    part = next(p for p in recipes.all_parts() if p.id == "steps-split-through-a-hole")
    right = part.build

    def wrong(occ: object) -> Built:
        built = right(occ)
        assert built.after is not None
        return replace(built, after=replace(built.after, faces=16))

    with pytest.raises(generate.TruthError, match="after its steps"):
        generate.generate([replace(part, build=wrong)], tmp_path)


def test_bodies_are_paired_by_centre_and_volume_and_none_twice():
    said = [(1.0, (0.0, 0.0, 0.0)), (0.2, (0.0, 0.0, 0.0)), (1.0, (5.0, 0.0, 0.0))]
    found = [(1.0, (5.0, 0.0, 1e-9)), (0.2, (0.0, 0.0, 0.0)), (1.0, (0.0, 0.0, 0.0))]
    assert pair_up(said, found, 10.0) == [2, 1, 0]
    assert pair_up(said, found[:2], 10.0) == [None, 1, 0]


# ---- damaged files -------------------------------------------------------------------------------


def test_each_damage_changes_the_file_in_its_own_way(quick):
    record = quick["parts"]["sweeps-rectangle-1"]
    text = (quick["out"] / record["file"]).read_text()
    faces = text.count("ADVANCED_FACE(")
    assert faces == 6
    assert damaged.damage(text, "face-left-out").count("ADVANCED_FACE(") == 6
    shell = damaged.damage(text, "face-left-out").split("CLOSED_SHELL(", 1)[1].split(";", 1)[0]
    assert shell.count("#") == 5
    twice = damaged.damage(text, "face-twice").split("CLOSED_SHELL(", 1)[1].split(";", 1)[0]
    assert twice.count("#") == 7 and len(set(re.findall(r"#\d+", twice))) == 6
    turned = damaged.damage(text, "face-turned-over")
    changed = [
        (a, b) for a, b in zip(text.splitlines(), turned.splitlines(), strict=True) if a != b
    ]
    ((before, after),) = changed
    assert "ADVANCED_FACE(" in before and {before[-5:], after[-5:]} == {".T.);", ".F.);"}
    short = damaged.damage(text, "cut-short")
    assert len(short) < len(text) and "END-ISO-10303-21;" not in short
    assert not damaged.damage(text, "end-missing").rstrip().endswith("END-ISO-10303-21;")
    for kind, entity in (
        ("surface-missing", "PLANE("),
        ("edge-missing", "EDGE_CURVE("),
        ("vertex-missing", "VERTEX_POINT("),
    ):
        assert damaged.damage(text, kind).count(entity) == text.count(entity) - 1, kind
    with pytest.raises(damaged.DamageError, match="the file has no closed shell"):
        damaged.damage("ISO-10303-21;\nEND-ISO-10303-21;\n", "face-left-out")


def test_a_damaged_file_s_truth_is_the_whole_part_s_or_none(quick):
    parts = quick["parts"]
    twice = parts["damaged-plate-face-twice"]
    assert twice["damage"] == "face-twice" and twice["expect"]["outcome"] == "meshed"
    assert (twice["truth"]["bodies"], twice["truth"]["faces"]) == (1, 6)
    left_out = parts["damaged-plate-face-left-out"]
    assert left_out["truth"] is None
    assert (left_out["expect"]["stage"], left_out["expect"]["cause"]) == ("import", "open_sheet")
    # A file of two blocks with one's shell left open still holds the other block, whole: the
    # import is held to that block, and to blocking on the open sheet.
    one_left = parts["damaged-two-blocks-face-left-out"]
    assert one_left["expect"]["outcome"] == "meshed"
    assert (one_left["truth"]["bodies"], one_left["truth"]["faces"]) == (1, 6)
    assert one_left["truth"]["volume"] == pytest.approx(3.6e-5, rel=1e-12)
    assert one_left["truth"]["blocked"] == ["open_sheet"]
    assert twice["truth"]["blocked"] == []
    assert parts["wall-plate-0.1"]["truth"]["blocked"] is None
    # The file on disk is the damaged one, and its digest the damaged file's.
    whole = (quick["out"] / parts["damaged-plate-face-twice"]["file"]).read_text()
    assert len((quick["out"] / left_out["file"]).read_text()) < len(whole)


def test_a_file_that_names_an_entity_it_no_longer_holds_must_be_refused():
    """M20.33 (ADR-262): whatever a reader could still make of such a file, an open sheet
    beside a whole body among it. Only a face left out of its shell, which leaves every entity
    the file names in the file, still expects the open sheet."""
    kinds = {"surface-missing", "edge-missing", "vertex-missing", "cut-short"}
    held = [p for p in recipes.parts_of("full") if p.family == "damaged" and p.damage in kinds]
    assert len(held) == 3 * len(kinds)
    for part in held:
        assert (part.expect.stage, part.expect.cause) == ("import", "step_unreadable"), part.id
        assert part.remains is None, part.id
    sheets = {
        p.id
        for p in recipes.parts_of("full")
        if p.family == "damaged" and (p.expect.cause == "open_sheet" or p.blocked)
    }
    assert sheets == {f"damaged-{name}-face-left-out" for name in damaged.DAMAGED}


# ---- hexahedra in the mesh file ------------------------------------------------------------------

#: The corners of a 20-node hexahedron in the file's order, and the corners each of its twelve
#: mid-edge nodes lies between (packages/spec/volume-mesh.md).
HEX_CORNERS = [
    (0, 0, 0),
    (1, 0, 0),
    (1, 1, 0),
    (0, 1, 0),
    (0, 0, 1),
    (1, 0, 1),
    (1, 1, 1),
    (0, 1, 1),
]
HEX_EDGES = [(0, 1), (0, 3), (0, 4), (1, 2), (1, 5), (2, 3), (2, 6), (3, 7), (4, 5), (4, 7)]
HEX_EDGES += [(5, 6), (6, 7)]


def hexahedron(place) -> list[tuple[float, float, float]]:
    """The twenty nodes of the unit cube's hexahedron, each corner moved by ``place``."""
    corners = [place(*corner) for corner in HEX_CORNERS]
    middles = [
        tuple((a + b) / 2 for a, b in zip(corners[i], corners[j], strict=True))
        for i, j in HEX_EDGES
    ]
    return corners + middles


def hex_bin(elements: list[list[tuple[float, float, float]]]) -> bytes:
    """A version 3 mesh.bin of 20-node hexahedra in one body, no node shared."""
    positions = [node for element in elements for node in element]
    nodes, count = len(positions), len(elements)
    header = struct.pack("<4s11I", b"CFVM", 3, 2, nodes, count, nodes, 1, 0, 0, 0, 0, 0)
    flat = [value for position in positions for value in position]
    body = struct.pack(f"<{len(flat)}d", *flat) + struct.pack(f"<{nodes}I", *range(nodes))
    return header + body + struct.pack("<iIIII", 1, 4, 20, 0, count)


def test_the_mesh_s_volume_counts_hexahedra():
    box = hexahedron(lambda x, y, z: (2.0 * x, 3.0 * y, 5.0 * z))
    assert families.mesh_volume(hex_bin([box])) == pytest.approx(30.0, rel=1e-14)
    # A frustum, 2 by 2 below and 1 by 1 above, 1 high: (4 + 1 + 2) / 3.
    frustum = hexahedron(lambda x, y, z: ((2 - z) * (x - 0.5), (2 - z) * (y - 0.5), float(z)))
    assert families.mesh_volume(hex_bin([frustum])) == pytest.approx(7 / 3, rel=1e-13)
    # The middle node of the edge from corner 0 to corner 1, moved out of the face y = 0 by d,
    # adds d times the integral of its shape function over that face: a third of the face.
    bulged = hexahedron(lambda x, y, z: (float(x), float(y), float(z)))
    assert families.mesh_volume(hex_bin([bulged])) == pytest.approx(1.0, rel=1e-14)
    bulged[8] = (0.5, -0.1, 0.0)
    assert families.mesh_volume(hex_bin([bulged])) == pytest.approx(1 + 0.1 / 3, rel=1e-13)
    with pytest.raises(ValueError, match="elements of type 9"):
        data = bytearray(hex_bin([box]))
        struct.pack_into("<I", data, len(data) - 16, 9)
        families.mesh_volume(bytes(data))


def test_the_elements_through_a_wall_are_counted_on_the_mesh_itself():
    # A wall 1 thick in y, of three layers of 0.2, 0.3 and 0.5, two elements wide in x.
    layers = [(0.0, 0.2), (0.2, 0.5), (0.5, 1.0)]
    elements = [
        hexahedron(lambda x, y, z, a=a, b=b, left=left: (left + x, a + (b - a) * y, float(z)))
        for a, b in layers
        for left in (0.0, 1.0)
    ]
    data = hex_bin(elements)
    assert families.elements_across(data, (0.37, 0.0, 0.46), (0.37, 1.0, 0.46)) == 3
    assert families.elements_across(data, (1.37, 0.0, 0.46), (1.37, 0.45, 0.46)) == 2
    assert families.elements_across(data, (0.37, 0.0, 0.46), (1.63, 0.19, 0.46)) == 2
    assert families.elements_across(data, (0.37, 2.0, 0.46), (0.37, 3.0, 0.46)) == 0
    # Tetrahedra are not counted: the wall of a body that was not swept has none.
    assert families.elements_across(mesh_bin(2, ten_nodes()), (0.1, 0.1, 0.0), (0.1, 0.1, 1.0)) == 0


# ---- the recipe of a part's steps ----------------------------------------------------------------


class _Mark:
    def __init__(self, centre: tuple[float, float, float], size: float) -> None:
        self.centre, self.size, self.type = centre, size, "solid"


class _Body:
    def __init__(self, tag: int, volume: float, centre: tuple[float, float, float]) -> None:
        self.tag, self.volume, self.fingerprint = tag, volume, _Mark(centre, volume ** (1 / 3))


class _Reference:
    size = 0.1
    # The import numbers the bodies in an order of its own.
    bodies = [_Body(1, 3.6e-5, (0.04, 0.025, 0.035)), _Body(2, 1.2e-4, (0.05, 0.03, 0.01))]


def test_a_step_names_its_body_by_the_fingerprint_the_import_gave_it():
    solids = [
        {"volume": 1.2e-4, "centre": [0.05, 0.03, 0.01]},
        {"volume": 3.6e-5, "centre": [0.04, 0.025, 0.035]},
    ]
    steps = [
        {"kind": "split", "body": 0, "point": [0.05, 0, 0], "normal": [1, 0, 0], "keep": "both"},
        {"kind": "imprint", "tolerance": 1e-4},
        {"kind": "suppress_body", "bodies": [1]},
    ]
    recipe = families.recipe_of(steps, _Reference, solids)
    assert recipe["version"] == 1
    split, imprint, suppress = recipe["steps"]
    assert (split["id"], split["kind"], split["keep"]) == ("step-1", "split", "both")
    assert split["body"]["tag"] == 2
    assert split["body"]["fingerprint"]["centre"] == [0.05, 0.03, 0.01]
    assert imprint == {"id": "step-2", "kind": "imprint", "bodies": [], "tolerance": 1e-4}
    assert [b["tag"] for b in suppress["bodies"]] == [1]
    with pytest.raises(ValueError, match="No step of the families is of the kind fillet"):
        families.recipe_of([{"kind": "fillet"}], _Reference, solids)


# ---- the judge of the later families -------------------------------------------------------------

BLOCKS = [
    {"volume": 1.2e-4, "centre": [0.05, 0.03, 0.01], "sweep": None},
    {"volume": 3.6e-5, "centre": [0.04, 0.025, 0.035], "sweep": None},
]


def together_record(**together: object) -> dict:
    made = record(tolerance=1e-6)
    made["truth"] = {
        "bodies": 2,
        "faces": 13,
        "edges": 28,
        "volume": 1.56e-4,
        "centre": [0.0476923076923, 0.0288461538462, 0.0157692307692],
        "solids": BLOCKS,
        "together": {
            "bonds": [{"area": 1.2e-3, "gap": 0.0, "overlap": 0.0}],
            "imprint": "imprinted",
            "crossing": 0,
        }
        | together,
        "after": None,
        "blocked": [],
    }
    made["run"] = {"automatic": False, "through": 2, "probe": None, "steps": [], "repair": False}
    return made


def together_row(**changes: object) -> families.Row:
    # The import's bodies in its own order, the smaller first.
    solids = [dict(b, tag=n) for n, b in enumerate(reversed(BLOCKS), 1)]
    made = row(
        bodies=2,
        faces=13,
        edges=28,
        volume=1.56e-4,
        centre=[0.0476923076923, 0.0288461538462, 0.0157692307692],
        size=0.12,
        solids=solids,
        bonds=[{"area": 1.2e-3, "gap": 0.0, "overlap": 0.0}],
        imprint="imprinted",
        crossing=0,
        blocked=[],
        mesh_volume=1.56e-4,
    )
    return replace(made, **changes)


def test_bodies_together_are_held_to_their_bonds_their_imprint_and_what_crosses():
    assert families.judge(together_record(), together_row()).judged == "as expected"
    left = families.judge(together_record(), together_row(imprint="left: gap"))
    assert left.did == "meshed, pass; imprint differs" and left.judged == families.NOT
    assert "the import's imprint is 'left: gap', the truth 'imprinted'" in left.reasons
    none = families.judge(together_record(), together_row(bonds=[]))
    assert none.did == "meshed, pass; bond pairs differ"
    assert "0 candidate bonds, the truth 1" in none.reasons
    area = [{"area": 1.3e-3, "gap": 0.0, "overlap": 0.0}]
    smaller = families.judge(together_record(), together_row(bonds=area))
    assert smaller.did == "meshed, pass; bond pairs differ"
    assert "a candidate bond: area 0.0013 m2, the truth 0.0012" in smaller.reasons
    # A gap is held to a nanometre and a thousandth of itself.
    gap = {"bonds": [{"area": 1.2e-3, "gap": 5e-5, "overlap": 0.0}], "imprint": "left: gap"}
    found = [{"area": 1.2e-3, "gap": 5e-5 * (1 + 5e-4), "overlap": 0.0}]
    near = together_row(bonds=found, imprint="left: gap")
    assert families.judge(together_record(**gap), near).judged == "as expected"
    found = [{"area": 1.2e-3, "gap": 5.2e-5, "overlap": 0.0}]
    far = families.judge(together_record(**gap), together_row(bonds=found, imprint="left: gap"))
    assert "a candidate bond: gap 5.2e-05 m, the truth 5e-05" in far.reasons
    crossing = families.judge(together_record(), together_row(crossing=1))
    assert crossing.did == "meshed, pass; crossing bodies differ"
    # A part of the later families is held to what the import's check blocks on.
    blocked = families.judge(together_record(), together_row(blocked=["open_sheet"]))
    assert blocked.did == "meshed, pass; blocking checks differ"
    assert "the import's check blocks on ['open_sheet'], the truth nothing" in blocked.reasons
    assert families.found_text(blocked).startswith("the import's check blocks: open_sheet; ")
    sheet = together_record()
    sheet["truth"]["blocked"] = ["open_sheet"]
    assert families.judge(sheet, together_row(blocked=["open_sheet"])).judged == "as expected"
    assert families.judge(sheet, together_row()).did == "meshed, pass; blocking checks differ"
    assert families.judge(record(), row(blocked=["invalid_shape"])).judged == "as expected"
    body = families.judge(
        together_record(),
        together_row(solids=[dict(BLOCKS[0], tag=1), dict(BLOCKS[1], tag=2, volume=3.7e-5)]),
    )
    assert body.did == "meshed, pass; a body's volume off"
    assert body.reasons[1].startswith("body 2: its volume at import is off by 2.8e-02")


def swept_record(kind: str = "one_to_one") -> dict:
    made = record(tolerance=1e-6)
    made["truth"] = dict(
        TRUTH, solids=[{"volume": 4.0e-4, "centre": [0.05, 0.05, 0.025], "sweep": kind}]
    )
    made["run"] = {"automatic": True, "through": 2, "probe": [[0, 0, 0], [0, 1, 0]], "steps": []}
    return made


def swept_row(element: str = "C3D20", reason: str | None = None, **changes: object) -> families.Row:
    kind = changes.pop("kind", "one_to_one")
    layers = changes.pop("layers", 12 if element == "C3D20" else None)
    made = row(
        solids=[{"tag": 1, "volume": 4.0e-4, "centre": [0.05, 0.05, 0.025], "sweep": kind}],
        meshed_bodies=[{"tag": 1, "element": element, "reason": reason, "layers": layers}],
        across=2 if element == "C3D20" else 0,
        mesh_volume=4.0e-4,
    )
    return replace(made, **changes)


def test_a_one_to_one_body_must_be_swept_with_the_elements_asked_through_its_wall():
    good = families.judge(swept_record(), swept_row())
    assert good.judged == "as expected"
    assert families.found_text(good) == "body 1 swept, 12 layers, 2 across"
    kept = families.judge(swept_record(), swept_row("C3D10", "sweep_failed"))
    assert kept.did == "meshed, pass; not swept" and kept.judged == families.NOT
    assert "body 1 is one-to-one and kept tetrahedra (sweep_failed)" in kept.reasons
    thin = families.judge(swept_record(), swept_row(across=1))
    assert thin.did == "meshed, pass; fewer elements through the thickness than asked"
    assert "body 1: 1 elements across its thinnest wall, 2 asked" in thin.reasons
    few_layers = families.judge(swept_record(), swept_row(layers=1))
    assert few_layers.did == "meshed, pass; fewer layers than asked"
    other = families.judge(swept_record(), swept_row(kind="stacked"))
    assert other.did == "meshed, pass; sweep class differs"
    assert "body 1: its sweep class is stacked, the truth one_to_one" in other.reasons


def test_a_body_of_another_class_must_keep_tetrahedra_and_say_why():
    kept = families.judge(swept_record("none"), swept_row("C3D10", "class_none", kind="none"))
    assert kept.judged == "as expected"
    assert families.found_text(kept) == "body 1 tetrahedra (class_none)"
    swept = families.judge(swept_record("none"), swept_row(kind="none"))
    assert swept.did == "meshed, pass; swept against its class" and swept.judged == families.NOT
    silent = families.judge(swept_record("none"), swept_row("C3D10", None, kind="none"))
    assert silent.did == "meshed, pass; tetrahedra without a reason"


@pytest.mark.parametrize("kind", ["stacked", "revolve"])
def test_a_stacked_or_revolved_body_may_be_swept_or_keep_tetrahedra_with_a_reason(kind: str):
    # M20.8b (ADR-289): swept, held to the layers and elements through its wall asked ...
    good = families.judge(swept_record(kind), swept_row(kind=kind))
    assert good.judged == "as expected"
    few = families.judge(swept_record(kind), swept_row(kind=kind, layers=1))
    assert few.did == "meshed, pass; fewer layers than asked"
    # ... or tetrahedra with the reason, never without one.
    kept = families.judge(swept_record(kind), swept_row("C3D10", "thin_section", kind=kind))
    assert kept.judged == "as expected"
    silent = families.judge(swept_record(kind), swept_row("C3D10", None, kind=kind))
    assert silent.did == "meshed, pass; tetrahedra without a reason"


def steps_record(expect: object = None) -> dict:
    made = record(expect, tolerance=5e-3)
    made["truth"] = dict(
        TRUTH,
        solids=[],
        after={"bodies": 2, "faces": 17, "edges": 39, "volumes": [2.0e-4, 2.0e-4]},
    )
    made["run"] = {"automatic": False, "through": 2, "probe": None, "repair": False}
    made["run"]["steps"] = [{"kind": "split"}]
    return made


def steps_row(**changes: object) -> families.Row:
    made = row(
        prepared=Stage("ok", seconds=3.0),
        preview=[2, 17, 39],
        after=[2, 17, 39],
        after_volumes=[2.0e-4, 2.0e-4],
    )
    return replace(made, **changes)


def test_a_part_s_steps_are_held_to_the_truth_after_them_and_the_preview_to_the_result():
    good = families.judge(steps_record(), steps_row())
    assert good.judged == "as expected" and good.seconds == pytest.approx(9.5)
    assert families.found_text(good) == "steps made 2 / 17 / 39, preview the same"
    preview = families.judge(steps_record(), steps_row(preview=[2, 16, 39]))
    assert preview.did == "meshed, pass; preview differs" and preview.judged == families.NOT
    counts = families.judge(steps_record(), steps_row(preview=[2, 18, 39], after=[2, 18, 39]))
    assert counts.did == "meshed, pass; counts after the steps differ"
    volumes = families.judge(steps_record(), steps_row(after_volumes=[2.0e-4, 2.1e-4]))
    assert volumes.did == "meshed, pass; volumes after the steps differ"
    # The mesh is the preparation's: held to the volumes after the steps, not to the file's.
    half = steps_record()
    half["truth"]["after"] = {"bodies": 1, "faces": 9, "edges": 21, "volumes": [2.0e-4]}
    kept = steps_row(preview=[1, 9, 21], after=[1, 9, 21], after_volumes=[2.0e-4])
    assert families.judge(half, replace(kept, mesh_volume=2.0e-4)).judged == "as expected"
    assert families.judge(half, kept).did == "meshed, pass; mesh volume off"


def test_a_step_that_must_be_refused_is_expected_by_the_prepare_job_s_cause():
    refusal = Stage("refused: step_failed", "The plane does not cut body 1.", 2.0)
    stopped = steps_row(prepared=refusal, meshed=None, preview=None, after=None, verdict="")
    stopped = replace(stopped, after_volumes=None, mesh_volume=None, elements=None)
    expecting = steps_record(refused("prepare", "step_failed"))
    expecting["truth"]["after"] = None
    met = families.judge(expecting, stopped)
    assert (met.did, met.judged) == ("prepare refused: step_failed", "as expected")
    missed = families.judge(steps_record(), replace(stopped))
    assert missed.judged == families.NOT
    assert missed.reasons == ["expected: meshed, pass or warn", "The plane does not cut body 1."]
    assert families.judge(expecting, steps_row()).judged == families.NOT


def mesh_record(verdict: str, failed: int, warned: int, outcome: str = "") -> dict:
    made = {"elements": 5000, "verdict": verdict, "failed": failed, "warned": warned}
    return made | {
        "sha256": "a" * 64,
        "seconds": 5.0,
        "repair": {"outcome": outcome} if outcome else {},
    }


def repair_row(
    off: dict, automatic: dict | None, holds: bool = True, why: str = ""
) -> families.Row:
    repaired = {"holds": holds, "why": why, "off": off, "automatic": automatic, "seconds": 7.0}
    return row(verdict=off["verdict"], warned_elements=off["warned"], repaired=repaired)


def test_repair_is_held_to_the_never_worse_rule_and_leaves_a_clean_mesh_alone():
    rec = record()
    rec["run"] = {"automatic": False, "through": 2, "probe": None, "steps": [], "repair": True}
    better = repair_row(mesh_record("warn", 0, 40), mesh_record("warn", 0, 3, "improved"))
    judged = families.judge(rec, better)
    assert judged.judged == "as expected" and judged.seconds == pytest.approx(13.5)
    assert families.found_text(judged) == "repair improved: 5,000 elements, warn (0 / 3)"
    clean = mesh_record("pass", 0, 0)
    alone = repair_row(clean, mesh_record("pass", 0, 0, "nothing_to_repair"))
    assert families.judge(rec, alone).judged == "as expected"
    worse = repair_row(
        mesh_record("warn", 0, 3),
        mesh_record("warn", 0, 9, "improved"),
        holds=False,
        why="9 elements outside a limit, 3 with repair Off",
    )
    judged = families.judge(rec, worse)
    assert (
        judged.did == "meshed, warn; repair made the mesh worse" and judged.judged == families.NOT
    )
    assert "with repair Automatic: 9 elements outside a limit, 3 with repair Off" in judged.reasons
    # Repair's own refusal: a mesh with no element outside a limit is left as it is.
    acted = families.judge(rec, repair_row(clean, mesh_record("pass", 0, 0, "improved")))
    assert acted.did == "meshed, pass; repair acted on a mesh with nothing to repair"
    assert acted.judged == families.NOT
    stopped = repair_row(clean, None, holds=False, why="the mesh with repair Automatic: time limit")
    assert families.judge(rec, stopped).judged == families.NOT
    assert families.found_text(stopped) == "the mesh with repair Automatic: time limit"


def test_a_row_of_a_later_family_is_read_back_from_a_run_s_results(tmp_path):
    rows = [
        families.judge(together_record(), together_row()),
        families.judge(steps_record(), steps_row()),
        families.judge(swept_record(), swept_row()),
    ]
    document = {"rows": [json.loads(json.dumps(r, default=lambda o: o.__dict__)) for r in rows]}
    (tmp_path / "results.json").write_text(json.dumps(document))
    assert families.read_rows(tmp_path / "results.json") == rows
    text = families.table(rows)
    assert "| 1 bond, imprint imprinted, 0 crossing |" in text
    assert "| steps made 2 / 17 / 39, preview the same | 2.5 | 3.0 | 4.0 | as expected |" in text
