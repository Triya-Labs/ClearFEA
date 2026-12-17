# SPDX-License-Identifier: AGPL-3.0-or-later
"""Each body's volume, mass and centre of gravity (SPEC 11.3; M21.11, ADR-307). Physics-critical.

The deck asks CalculiX for each body's totals in its last step (deck.generator, body_totals) and
the result reader keeps them (results/totals.py). The fixtures are CalculiX 2.21's files (the
worker image's) for the deck snapshots named beside them, each body a straight tetrahedron, a
straight hexahedron or a union of them, so every volume, mass and centre below is worked by hand:

- two_tets: the corner tetrahedron of the 10 mm cube, 10³/6 mm³ with its centre at 2.5 mm on each
  axis, and the tetrahedron beside it, 10³/3 mm³ centred at 5 mm; together 500 mm³, centred at
  (1/6 · 2.5 + 1/3 · 5) / (1/2) = 25/6 mm on each axis;
- bonded_tets: the corner tetrahedron of 10 mm below z = 0, centred at (2.5, 2.5, -2.5) mm, and a
  tetrahedron 10 mm over a right triangle of 4 mm sides, 80/3 mm³, centred at the mean of its
  corners, (3.25, 2.25, 2.5) mm;
- hex_beside_tet_cube: a block of 20 x 10 x 10 mm and a 10 mm cube, of materials without a
  density, so volumes only.

CalculiX prints seven significant figures, so they are compared to 1e-6.
"""

from pathlib import Path

import pytest

from clearfea_worker.deck import generate_deck
from clearfea_worker.deck.generator import body_totals
from clearfea_worker.results import read_results
from clearfea_worker.results.dat import DatError
from clearfea_worker.results.summary import body_densities, body_rows
from clearfea_worker.results.totals import BodyTotals, read_body_totals
from clearfea_worker.spec.simulation_schema import SimulationSpec

from . import test_results_hex as hexes
from .deck_meshes import bonded_tets, two_tets
from .test_deck import (
    fixture_spec,
    heat_density_spec,
    heat_spec,
    modal_free_spec,
    modal_spec,
    thermal_stress_spec,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures"
DIGITS = 1e-6
STEEL = 7850.0
ALUMINIUM = 2700.0


def deck(spec: dict, mesh: object) -> str:
    return generate_deck(SimulationSpec.model_validate(spec), mesh)  # type: ignore[arg-type]


def last_step(text: str) -> list[str]:
    return text[text.rindex("*STEP") :].splitlines()


# --- The deck ---


def test_every_body_gets_its_volume_and_its_mass_where_it_has_a_density() -> None:
    spec = SimulationSpec.model_validate(modal_free_spec())
    assert body_totals(spec, [(1, 0, "M1"), (2, 1, "M2")]) == [
        "*EL PRINT, ELSET=B1, TOTALS=ONLY",
        "EVOL, EMAS",
        "*EL PRINT, ELSET=B2, TOTALS=ONLY",
        "EVOL, EMAS",
    ]
    without = fixture_spec()
    assert without["materials"][0].get("density") is None
    lines = last_step(deck(without, two_tets(order=2)))
    assert lines[-3:] == ["*EL PRINT, ELSET=B1, TOTALS=ONLY", "EVOL", "*END STEP"]


@pytest.mark.parametrize(
    ("spec", "mesh"),
    [
        (fixture_spec, lambda: two_tets(order=2)),
        (heat_spec, lambda: two_tets(order=2)),
        (modal_spec, lambda: two_tets(order=2)),
        (modal_free_spec, lambda: bonded_tets(2)),
        (thermal_stress_spec, lambda: two_tets(order=2)),
    ],
)
def test_the_totals_are_asked_for_once_at_the_end_of_the_last_step(spec, mesh) -> None:  # type: ignore[no-untyped-def]
    text = deck(spec(), mesh())
    asked = [x for x in text.splitlines() if x.endswith("TOTALS=ONLY")]
    assert asked == [f"*EL PRINT, ELSET=B{tag}, TOTALS=ONLY" for tag in mesh().bodies]
    # In the last step (a thermal stress deck's static step), just before it ends.
    lines = last_step(text)
    assert lines[-1] == "*END STEP"
    assert lines[-1 - 2 * len(asked) : -1 : 2] == asked


def test_a_steady_thermal_deck_writes_the_densities_it_weighs_the_bodies_by() -> None:
    # Its heat transfer step does not use a density, but without the card CalculiX prints a
    # mass of 0 and a centre of NaN (the heat sink's run failed so): each used material's is
    # written, in kg/m³, and the unused material's not.
    text = deck(heat_density_spec(), bonded_tets(1))
    assert text.count("*DENSITY") == 2
    assert "*DENSITY\n7850.0\n" in text and "*DENSITY\n8960.0\n" in text
    assert last_step(text)[-5:] == [
        "*EL PRINT, ELSET=B1, TOTALS=ONLY",
        "EVOL, EMAS",
        "*EL PRINT, ELSET=B2, TOTALS=ONLY",
        "EVOL, EMAS",
        "*END STEP",
    ]
    # Without a density the deck is the one of before, card for card.
    assert "*DENSITY" not in deck(heat_spec(), two_tets(order=2))


# --- The reader, on CalculiX's own files ---


def test_one_body_of_two_tetrahedra_without_a_density_has_its_volume() -> None:
    (body,) = read_body_totals(FIXTURES / "solve" / "job.dat", {1: False})
    assert body.body == 1 and body.mass is None and body.centre is None
    assert body.volume == pytest.approx(5e-7, rel=DIGITS)


def test_a_body_with_a_density_has_its_mass_and_centre() -> None:
    # The modal snapshot's steel: every mode prints the totals again, the last is read.
    (body,) = read_body_totals(FIXTURES / "modal" / "modal-c3d10.dat", {1: True})
    assert body.volume == pytest.approx(5e-7, rel=DIGITS)
    assert body.mass == pytest.approx(STEEL * 5e-7, rel=DIGITS)
    assert body.centre == pytest.approx((25e-3 / 6,) * 3, rel=DIGITS)


def test_two_bodies_of_two_materials_each_have_their_own() -> None:
    dat = FIXTURES / "modal" / "modal-free-bonded-c3d10.dat"
    bodies = read_body_totals(dat, {1: True, 2: True})
    small = 8e-6 * 0.01 / 3
    assert [b.body for b in bodies] == [1, 2]
    assert bodies[0].volume == pytest.approx(1e-6 / 6, rel=DIGITS)
    assert bodies[0].mass == pytest.approx(STEEL * 1e-6 / 6, rel=DIGITS)
    assert bodies[0].centre == pytest.approx((2.5e-3, 2.5e-3, -2.5e-3), rel=DIGITS)
    assert bodies[1].volume == pytest.approx(small, rel=DIGITS)
    assert bodies[1].mass == pytest.approx(ALUMINIUM * small, rel=DIGITS)
    assert bodies[1].centre == pytest.approx((3.25e-3, 2.25e-3, 2.5e-3), rel=DIGITS)


def test_a_body_whose_mass_was_not_asked_for_has_none_even_if_the_file_has_one() -> None:
    (body,) = read_body_totals(FIXTURES / "modal" / "modal-c3d10.dat", {1: False})
    assert body.mass is None and body.centre is None


def test_hexahedra_beside_tetrahedra_have_the_volumes_of_the_block_and_the_cube() -> None:
    mesh, _, result = hexes.read()
    assert result.bodies is not None
    rows = [b.model_dump(exclude_none=True) for b in result.bodies]
    assert rows == [
        {"body": 1, "volume": pytest.approx(2e-6, rel=DIGITS)},
        {"body": 2, "volume": pytest.approx(1e-6, rel=DIGITS)},
    ]
    assert body_densities(hexes.spec(), mesh) == {1: False, 2: False}


def test_a_thermal_stress_run_weighs_its_body_in_the_static_step() -> None:
    # The heat transfer step asks for nothing; the static step's mass is the material's
    # density (0.284 lb/in³ as kg/m³) times the undeformed volume.
    spec = SimulationSpec.model_validate(thermal_stress_spec())
    _, result = read_results(
        spec,
        two_tets(order=2),
        FIXTURES / "heat" / "thermal-stress-c3d10.frd",
        FIXTURES / "heat" / "thermal-stress-c3d10.dat",
        "2.21",
    )
    density = 0.284 * 0.45359237 / 0.0254**3
    assert result.bodies is not None
    (body,) = result.bodies
    assert body.volume == pytest.approx(5e-7, rel=DIGITS)
    assert body.mass == pytest.approx(density * 5e-7, rel=DIGITS)
    assert body.centre == pytest.approx([25e-3 / 6] * 3, rel=DIGITS)


def test_a_steady_thermal_run_weighs_its_bodies_in_its_heat_step() -> None:
    # The densities change no temperature: the same deck without them gives the same .frd.
    spec = SimulationSpec.model_validate(heat_density_spec())
    _, result = read_results(
        spec,
        bonded_tets(1),
        FIXTURES / "heat" / "heat-density-c3d4.frd",
        FIXTURES / "heat" / "heat-density-c3d4.dat",
        "2.21",
    )
    assert result.bodies is not None
    first, second = result.bodies
    small = 8e-6 * 0.01 / 3
    assert (first.body, second.body) == (1, 2)
    assert first.volume == pytest.approx(1e-6 / 6, rel=DIGITS)
    assert first.mass == pytest.approx(STEEL * 1e-6 / 6, rel=DIGITS)
    assert first.centre == pytest.approx([2.5e-3, 2.5e-3, -2.5e-3], rel=DIGITS)
    assert second.volume == pytest.approx(small, rel=DIGITS)
    assert second.mass == pytest.approx(8960.0 * small, rel=DIGITS)
    assert second.centre == pytest.approx([3.25e-3, 2.25e-3, 2.5e-3], rel=DIGITS)


def test_the_summary_rows_leave_out_what_was_not_asked_for() -> None:
    rows = body_rows(
        [BodyTotals(1, 2e-6, None, None), BodyTotals(2, 1e-6, 2.7e-3, (1.0, 2.0, 3.0))]
    )
    assert rows == [
        {"body": 1, "volume": 2e-6},
        {"body": 2, "volume": 1e-6, "mass": 2.7e-3, "centre": [1.0, 2.0, 3.0]},
    ]


# --- The reader, on files that are not right ---

VOLUME = " total volume for set B1 and time  0.1000000E+01\n\n        {}\n\n"
MASS = " total mass for set B1 and time  0.1000000E+01\n\n        {}\n\n"
INERTIA = (
    " total mass moment of inertia (xx,yy,zz,xy,xz,yz) for set B1 and time  0.1000000E+01\n\n"
    "        9.158333E-08  9.158333E-08  9.158333E-08  7.195833E-08  7.195833E-08  7.195833E-08\n\n"
)
CENTRE = " center of gravity for set B1 and time  0.1000000E+01\n\n        {}\n\n"


def write(tmp_path: Path, text: str) -> Path:
    path = tmp_path / "job.dat"
    path.write_text(text)
    return path


def test_the_moment_of_inertia_is_not_read_as_the_mass(tmp_path: Path) -> None:
    text = (
        VOLUME.format("5.000000E-07")
        + MASS.format("3.925000E-03")
        + INERTIA
        + CENTRE.format("4.166667E-03  4.166667E-03  4.166667E-03")
    )
    (body,) = read_body_totals(write(tmp_path, text), {1: True})
    assert body.mass == 3.925e-3 and body.centre == (4.166667e-3,) * 3


def test_the_last_block_of_a_set_is_read_and_other_sets_are_left(tmp_path: Path) -> None:
    other = VOLUME.replace("B1", "B7").format("9.000000E-07")
    text = VOLUME.format("1.000000E-07") + other + VOLUME.format("2.000000E-07")
    (body,) = read_body_totals(write(tmp_path, text), {1: False})
    assert body.volume == 2e-7


@pytest.mark.parametrize(
    ("text", "densities", "message"),
    [
        ("", {1: False}, "no total volume for set B1"),
        (VOLUME.format("5.000000E-07"), {1: True}, "no total mass or centre of gravity for set B1"),
        (VOLUME.format("0.000000E+00"), {1: False}, "a volume of 0.0, not above zero"),
        (VOLUME.format("-1.000000E-07"), {1: False}, "not above zero"),
        (VOLUME.format("NaN"), {1: False}, "unreadable"),
        (VOLUME.format("5.000000E-07 1.0"), {1: False}, "unreadable"),
        (VOLUME.format("five"), {1: False}, "unreadable"),
        (
            # Without a density CalculiX prints a mass of 0 and a centre of NaN.
            VOLUME.format("5.000000E-07")
            + MASS.format("0.000000E+00")
            + CENTRE.format("NaN NaN NaN"),
            {1: True},
            "unreadable",
        ),
        (
            VOLUME.format("5.000000E-07")
            + MASS.format("0.000000E+00")
            + CENTRE.format("0.0 0.0 0.0"),
            {1: True},
            "a mass of 0.0, not above zero",
        ),
    ],
)
def test_refuses_a_missing_or_unreadable_total(
    tmp_path: Path, text: str, densities: dict[int, bool], message: str
) -> None:
    with pytest.raises(DatError, match=message):
        read_body_totals(write(tmp_path, text), densities)


def test_a_run_without_the_totals_is_refused(tmp_path: Path) -> None:
    # A .dat file written before M21.11 has none: the run cannot be read as one of now.
    source = (FIXTURES / "solve" / "job.dat").read_text()
    dat = write(tmp_path, source[: source.index(" total volume")])
    with pytest.raises(DatError, match="no total volume for set B1"):
        read_results(
            SimulationSpec.model_validate(fixture_spec()),
            two_tets(order=2),
            FIXTURES / "solve" / "job.frd",
            dat,
            "2.21",
        )
