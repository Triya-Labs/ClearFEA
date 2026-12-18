# SPDX-License-Identifier: AGPL-3.0-or-later
"""Result quantities and what a contour says about itself (M21.7, ADR-303). Physics-critical;
no solver runs here.

The deck asks CalculiX for its error estimate (ERR) in every static step, for the mechanical
strain (ME) where the step has temperatures, and for the stress at every integration point of
each body (*EL PRINT S). The reader keeps the error estimate as a fraction, works out Tresca,
the maximum shear stress, the equivalent strain and the thermal strain, and the largest
stresses at the integration points beside the nodal ones. Each value below is worked by hand:

- the hex-mixed fixture (tests/fixtures/hex-mixed, test_results_hex.py): a steel block of two
  C3D20R elements in uniform tension of 50 MPa and an aluminium cube of six C3D10 elements in
  20 MPa, solved by CalculiX 2.21. In uniform uniaxial stress σ, Tresca is σ, the maximum shear
  σ / 2, the equivalent strain 2 (1 + ν) σ / (3 E) (the von Mises stress over 3 G), every
  integration point holds σ, and the error estimate is zero: nothing varies over an element.
- the thermal-two-bodies-c3d10 deck snapshot (tests/fixtures/heat/thermal-two-bodies-c3d10.*): a
  linear static run of two 10-node tetrahedra, a steel one (α = 6.5e-6 /°F) and an aluminium
  one (α = 23e-6 /°C), cooled by 90 °F. At a node of one element alone the thermal strain is
  α ΔT on each normal component and nothing in shear: -5.85e-4 in the steel and -1.15e-3 in
  the aluminium.
"""

import math
from array import array
from pathlib import Path

import numpy as np
import pytest

from clearfea_worker.deck import generate_deck
from clearfea_worker.deck.loads.thermal import static_temperatures
from clearfea_worker.results import read_results
from clearfea_worker.results.dat import DatError, read_node_forces
from clearfea_worker.results.fields import (
    equivalent_strain,
    principal_stresses,
    read_fields,
    thermal_strain_field,
    tresca,
    von_mises,
)
from clearfea_worker.results.integration import (
    PointExtremes,
    PointValue,
    point_quantities,
    read_point_extremes,
)
from clearfea_worker.results.summary import (
    POINT_DIFFERENCE_LIMIT,
    ROUND_OFF,
    integration_points,
    point_difference,
    stress_floor,
)
from clearfea_worker.results.surface import node_fields
from clearfea_worker.spec.simulation_schema import SimulationSpec

from . import test_results_hex as hexes
from .deck_meshes import hex_beside_tet_cube, two_tets
from .test_deck import fixture_spec, modal_spec, thermal_spec, thermal_stress_spec

FIXTURES = Path(__file__).resolve().parent / "fixtures"
HEX = FIXTURES / "hex-mixed"
SOLVE = FIXTURES / "solve"
COOLED = FIXTURES / "heat" / "thermal-two-bodies-c3d10"

#: Pull (Pa), E (Pa) and ν of the hex-mixed fixture's block (body 1) and cube (body 2).
BLOCK = hexes.BLOCK[:3]
CUBE = hexes.CUBE[:3]
#: The .frd file's five significant digits and CalculiX's noise under a uniform stress (5e-5
#: of the stress, ADR-214).
NOISE = 1e-4


def deck(spec: dict, mesh: object) -> str:
    return generate_deck(SimulationSpec.model_validate(spec), mesh)  # type: ignore[arg-type]


# --- What the deck asks for ---


def test_a_static_deck_asks_for_the_error_estimate_and_each_bodys_integration_points() -> None:
    text = deck(fixture_spec(), two_tets(order=2))
    assert "*EL FILE\nS, E, ERR\n*EL PRINT, ELSET=B1\nS\n" in text
    assert "ME" not in text.split("*EL FILE")[1].splitlines()[1]
    two = deck(thermal_spec(), two_tets(order=2, bodies=2))
    assert "*EL PRINT, ELSET=B1\nS\n*EL PRINT, ELSET=B2\nS\n" in two


def test_the_mechanical_strain_is_asked_for_where_the_step_has_temperatures() -> None:
    # A temperature change in a linear static run, and a thermal stress run's static step.
    cooled = SimulationSpec.model_validate(thermal_spec())
    assert static_temperatures(cooled)
    assert "*EL FILE\nS, E, ERR, ME\n" in deck(thermal_spec(), two_tets(order=2, bodies=2))
    text = deck(thermal_stress_spec(), two_tets(order=2))
    heat, static = text.split("*STEP")[1:]
    assert "*EL FILE\nHFL\n" in heat and "ERR" not in heat and "*EL PRINT" not in heat
    assert "*EL FILE\nS, E, ERR, ME\n*EL PRINT, ELSET=B1\nS\n" in static
    assert not static_temperatures(SimulationSpec.model_validate(fixture_spec()))


def test_a_modal_deck_asks_for_none_of_it() -> None:
    text = deck(modal_spec(), two_tets(order=2))
    assert "ERR" not in text and "*EL FILE" not in text
    # The one element output: the body's totals (M21.11, ADR-307).
    assert [x for x in text.splitlines() if x.startswith("*EL PRINT")] == [
        "*EL PRINT, ELSET=B1, TOTALS=ONLY"
    ]


# --- Quantities worked from a tensor ---


def test_tresca_and_the_maximum_shear_of_a_tensor() -> None:
    # Uniaxial: the stress itself, its shear half of it; pure shear τ: 2 τ.
    s1, _, s3 = principal_stresses(80.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    assert tresca(s1, s3) == 80.0
    s1, _, s3 = principal_stresses(0.0, 0.0, 0.0, 30.0, 0.0, 0.0)
    assert tresca(s1, s3) == pytest.approx(60.0, rel=1e-12)
    # Hydrostatic: no shear at all.
    s1, _, s3 = principal_stresses(-5.0, -5.0, -5.0, 0.0, 0.0, 0.0)
    assert tresca(s1, s3) == 0.0


def test_the_equivalent_strain_of_a_uniaxial_stress_is_the_von_mises_stress_over_3_g() -> None:
    e, nu, sigma = 200e9, 0.3, 50e6
    strain = (sigma / e, -nu * sigma / e, -nu * sigma / e, 0.0, 0.0, 0.0)
    g = e / (2 * (1 + nu))
    assert equivalent_strain(*strain) == pytest.approx(sigma / (3 * g), rel=1e-12)
    assert equivalent_strain(*strain) == pytest.approx(2 * (1 + nu) * sigma / (3 * e), rel=1e-12)


def test_the_equivalent_strain_leaves_out_a_change_of_volume() -> None:
    # An even expansion (a thermal strain) has none; pure shear γ has γ / sqrt(3).
    assert equivalent_strain(1e-3, 1e-3, 1e-3, 0.0, 0.0, 0.0) == pytest.approx(0.0, abs=1e-18)
    gamma = 2e-4
    assert equivalent_strain(0.0, 0.0, 0.0, 0.0, gamma / 2, 0.0) == pytest.approx(
        gamma / math.sqrt(3), rel=1e-12
    )


def test_the_dat_files_shear_columns_are_xy_xz_yz() -> None:
    # A row σxx = 100, τyz = 50 in the .dat file's order: principal stresses 100, 50, -50 (the
    # yz block's eigenvalues ±50). Read as τzx it would give 120.7, 0, -20.7.
    rows = np.array([[100.0, 0.0, 0.0, 0.0, 0.0, 50.0]])
    values = point_quantities(rows)
    expected = principal_stresses(100.0, 0.0, 0.0, 0.0, 50.0, 0.0)
    assert values["principal1"][0] == pytest.approx(expected[0], rel=1e-12)
    assert values["principal3"][0] == pytest.approx(expected[2], rel=1e-12)
    assert values["tresca"][0] == pytest.approx(150.0, rel=1e-12)
    assert values["vonMises"][0] == pytest.approx(von_mises(100.0, 0, 0, 0, 50.0, 0), rel=1e-12)


def test_the_point_difference_and_its_limit() -> None:
    assert point_difference(110.0, 100.0) == pytest.approx(0.10)
    assert point_difference(90.0, 100.0) == pytest.approx(-0.10)
    assert point_difference(0.0, 0.0) == 0.0
    assert POINT_DIFFERENCE_LIMIT == 0.10


def test_a_stress_of_round_off_does_not_warn() -> None:
    # A part free to expand: its stresses are CalculiX's noise, a millionth of a pascal, and the
    # two maxima 20 % apart by chance. The floor is 1e-9 of the stiffest material's modulus
    # (the block's steel, 200 GPa) times the largest strain component, 1e-3 here: 0.2 Pa.
    spec = SimulationSpec.model_validate(hexes.spec())
    strain = [6e-4, 6e-4, 6e-4, 0.0, 0.0, 0.0, -1e-3, 0.0, 0.0, 0.0, 0.0, 2e-4]
    floor = stress_floor(spec, array("d", strain))
    assert ROUND_OFF == 1e-9
    assert floor == pytest.approx(1e-9 * BLOCK[1] * 1e-3)
    mesh = hex_beside_tet_cube()

    def extremes(von_mises: float) -> PointExtremes:
        at = PointValue(value=von_mises, element=0, point=1)
        return PointExtremes(von_mises=at, tresca=at, principal1=at, principal3=at, points=8)

    noise = integration_points(mesh, extremes(1e-5), 1.2e-5, floor)
    assert noise["difference"] == pytest.approx(0.2)
    assert noise["warned"] is False
    # Without the floor, or with a stress above it, the same difference warns.
    assert integration_points(mesh, extremes(1e-5), 1.2e-5)["warned"] is True
    assert integration_points(mesh, extremes(1e6), 1.2e6, floor)["warned"] is True


# --- The hex-mixed fixture, worked by hand ---


def test_uniform_stress_reads_as_its_own_tresca_shear_strain_and_points() -> None:
    mesh = hex_beside_tet_cube()
    fields, result = read_results(hexes.spec(), mesh, HEX / "job.frd", HEX / "job.dat", "2.21")
    pull, e, nu = BLOCK
    assert result.tresca is not None
    assert result.tresca.max.value == pytest.approx(pull, rel=NOISE)
    # The cube's equivalent strain is the larger: 2 (1.33) 20 MPa / (3 · 70 GPa) = 2.533e-4,
    # against the block's 2 (1.3) 50 MPa / (3 · 200 GPa) = 2.167e-4.
    cube_pull, cube_e, cube_nu = CUBE
    assert result.equivalent_strain is not None
    assert result.equivalent_strain.max.value == pytest.approx(
        2 * (1 + cube_nu) * cube_pull / (3 * cube_e), rel=NOISE
    )
    by_name = {f.name: f for f in node_fields(fields)}
    body = hexes.body_of_nodes(mesh)
    for node in range(mesh.node_count):
        p, e, nu = BLOCK if body[node] == 1 else CUBE
        assert by_name["tresca"].values[node] == pytest.approx(p, rel=NOISE)
        assert by_name["maxShear"].values[node] == pytest.approx(p / 2, rel=NOISE)
        assert by_name["equivalentStrain"].values[node] == pytest.approx(
            2 * (1 + nu) * p / (3 * e), rel=NOISE
        )
        # Nothing varies over an element, so nothing is estimated.
        assert by_name["stressError"].values[node] == pytest.approx(0.0, abs=NOISE)
    assert "mechanicalStrain" not in by_name and "thermalStrain" not in by_name


def test_uniform_stress_holds_every_integration_point_at_the_stress() -> None:
    mesh = hex_beside_tet_cube()
    _, result = read_results(hexes.spec(), mesh, HEX / "job.frd", HEX / "job.dat", "2.21")
    points = result.integration_points
    assert points is not None
    # Two C3D20R elements of 8 points and six C3D10 of 4.
    assert points.points == 2 * 8 + 6 * 4
    pull = BLOCK[0]
    assert points.von_mises.value == pytest.approx(pull, rel=NOISE)
    assert points.tresca.value == pytest.approx(pull, rel=NOISE)
    assert points.principal1.value == pytest.approx(pull, rel=NOISE)
    assert points.principal3.value == pytest.approx(0.0, abs=NOISE * pull)
    # The block's points, in a hexahedron of the block, whose centre is inside it.
    assert points.von_mises.body == 1 and points.von_mises.element in (0, 1)
    assert 1 <= points.von_mises.point <= 8
    x, y, z = points.von_mises.position
    assert 0.0 < x < 0.02 and 0.0 < y < 0.01 and 0.0 < z < 0.01
    # The nodal maximum is the stress too: no difference, no spread, no warning.
    assert abs(points.difference) < NOISE and not points.warned
    assert points.spread is not None and points.spread < NOISE
    assert result.stress_error is not None
    assert result.stress_error.max.value == pytest.approx(0.0, abs=NOISE)
    assert result.stress_error.at_peak == pytest.approx(0.0, abs=NOISE)


# --- A stress that varies: the solve fixture, against the .dat file read by hand ---


def dat_rows(path: Path, name: str) -> list[list[float]]:
    lines = path.read_text().splitlines()
    k = next(i for i, x in enumerate(lines) if x.strip().startswith("stresses") and name in x)
    rows = []
    for line in lines[k + 2 :]:
        if not line.strip():
            break
        rows.append([float(v) for v in line.split()])
    return rows


def test_the_largest_values_at_the_points_are_those_of_the_file() -> None:
    mesh = two_tets(order=2)
    spec = SimulationSpec.model_validate(fixture_spec())
    _, result = read_results(spec, mesh, SOLVE / "job.frd", SOLVE / "job.dat", "2.21")
    rows = dat_rows(SOLVE / "job.dat", "B1")
    # Two C3D10 elements of four points each.
    assert len(rows) == 8
    by_hand = []
    for element, point, xx, yy, zz, xy, xz, yz in rows:
        s1, _, s3 = principal_stresses(xx, yy, zz, xy, yz, xz)
        by_hand.append((von_mises(xx, yy, zz, xy, yz, xz), s1 - s3, s1, s3, element, point))
    points = result.integration_points
    assert points is not None and points.points == 8
    top = max(by_hand, key=lambda r: r[0])
    assert points.von_mises.value == pytest.approx(top[0], rel=1e-12)
    assert (points.von_mises.element, points.von_mises.point) == (top[4] - 1, top[5])
    assert points.tresca.value == pytest.approx(max(r[1] for r in by_hand), rel=1e-12)
    assert points.principal1.value == pytest.approx(max(r[2] for r in by_hand), rel=1e-12)
    assert points.principal3.value == pytest.approx(min(r[3] for r in by_hand), rel=1e-12)
    # The element's centre, the mean of its ten nodes.
    element = points.von_mises.element
    nodes = mesh.elements[10 * element : 10 * element + 10]
    centre = [sum(mesh.positions[3 * n + i] for n in nodes) / 10 for i in range(3)]
    assert points.von_mises.position == pytest.approx(centre, rel=1e-12)
    # The nodal maximum, extrapolated and averaged, against it.
    assert result.von_mises is not None
    nodal = result.von_mises.max.value
    assert points.difference == pytest.approx((nodal - top[0]) / top[0], rel=1e-12)
    # Two elements meeting on a face, whose own stresses there are far apart (M21.15).
    assert points.spread is not None and points.spread > 0.05
    assert points.warned == (abs(points.difference) > 0.10)


def test_the_error_estimate_is_calculixs_percent_as_a_fraction() -> None:
    mesh = two_tets(order=2)
    fields = read_fields(SOLVE / "job.frd", mesh.node_count)
    text = (SOLVE / "job.frd").read_text().splitlines()
    k = text.index(" -5  STR(%)      1    1    0    0")
    percent = {int(x[3:13]): float(x[13:25]) for x in text[k + 1 :] if x.startswith(" -1")}
    assert fields.stress_error is not None
    for node, value in percent.items():
        assert fields.stress_error[node - 1] == pytest.approx(value / 100, rel=1e-12)
    spec = SimulationSpec.model_validate(fixture_spec())
    _, result = read_results(spec, mesh, SOLVE / "job.frd", SOLVE / "job.dat", "2.21")
    assert result.stress_error is not None and result.von_mises is not None
    assert result.stress_error.max.value == pytest.approx(max(percent.values()) / 100)
    peak = result.von_mises.max.node
    assert result.stress_error.at_peak == pytest.approx(percent[peak + 1] / 100)


# --- Thermal and mechanical strain, worked by hand ---


def test_the_thermal_strain_of_a_cooled_node_is_alpha_times_the_change() -> None:
    spec = SimulationSpec.model_validate(thermal_spec())
    mesh = two_tets(order=2, bodies=2)
    fields, _ = read_results(
        spec, mesh, COOLED.with_suffix(".frd"), COOLED.with_suffix(".dat"), "2.21"
    )
    assert fields.mechanical_strain is not None
    thermal = thermal_strain_field(fields)
    steel = 6.5e-6 * -90.0  # per °F, cooled by 90 °F
    alu = 23e-6 * -50.0  # per °C, cooled by 50 °C
    # Body 1 (steel) is element 0, body 2 (aluminium) element 1; their nodes alone.
    alone = {1: (0, 5, 7, 8), 2: (4, 11, 12, 13)}
    for body, alpha_dt in ((1, steel), (2, alu)):
        for node in alone[body]:
            assert list(thermal[6 * node : 6 * node + 3]) == pytest.approx(
                [alpha_dt] * 3, rel=NOISE
            )
            assert list(thermal[6 * node + 3 : 6 * node + 6]) == pytest.approx([0.0] * 3, abs=1e-9)
    # Total = mechanical + thermal at every node, to the file's digits.
    total, mechanical = fields.strain, fields.mechanical_strain
    for k in range(len(total)):
        assert total[k] == pytest.approx(mechanical[k] + thermal[k], abs=1e-12)
    names = [f.name for f in node_fields(fields)]
    assert names[-2:] == ["mechanicalStrain", "thermalStrain"]


def test_a_step_without_temperatures_has_no_mechanical_strain() -> None:
    fields = read_fields(SOLVE / "job.frd", 14)
    assert fields.mechanical_strain is None
    with pytest.raises(AssertionError, match="only a step with temperatures"):
        thermal_strain_field(fields)


# --- The reader of the integration points ---


HEADER = " stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set {} and time  0.1000000E+01"


def write_dat(path: Path, blocks: list[tuple[str, list[str]]]) -> None:
    out = ["", "                        S T E P       1", ""]
    for name, rows in blocks:
        out += [HEADER.format(name), "", *rows, ""]
    out += [" forces (fx,fy,fz) for set RALL and time  0.1000000E+01", ""]
    out += ["         1  1.000000E+00  2.000000E+00  3.000000E+00", ""]
    path.write_text("\n".join(out) + "\n")


def row(element: int, point: int, *stress: float) -> str:
    return f"{element:10d}{point:4d}" + "".join(f" {v:13.6E}" for v in stress)


def test_reads_every_set_and_keeps_the_first_of_a_tie(tmp_path: Path, monkeypatch) -> None:
    # Slices of two lines, so a block's points are folded in over several slices.
    monkeypatch.setattr("clearfea_worker.results.integration._SLICE", 2)
    path = tmp_path / "job.dat"
    write_dat(
        path,
        [
            ("B1", [row(1, 1, 10, 0, 0, 0, 0, 0), row(1, 2, 30, 0, 0, 0, 0, 0)]),
            ("B1", [row(1, 1, 20, 0, 0, 0, 0, 0), row(1, 2, 40, 0, 0, 0, 0, 0)]),
            ("B2", [row(2, 1, 40, 0, 0, 0, 0, 0), row(2, 2, 0, 0, -30, 0, 0, 0)]),
        ],
    )
    got = read_point_extremes(path, ["B1", "B2"], 2)
    # The last block of B1 counts; its 40 ties B2's and keeps B1's, the first set.
    assert (got.von_mises.value, got.von_mises.element, got.von_mises.point) == (40.0, 0, 2)
    assert (got.principal3.value, got.principal3.element) == (-30.0, 1)
    assert got.points == 4
    # The reactions after the blocks are still read.
    assert read_node_forces(path, "RALL") == {0: (1.0, 2.0, 3.0)}


@pytest.mark.parametrize(
    ("rows", "message"),
    [
        ([row(1, 1, 1, 2, 3, 4, 5, 6)[:-14]], "line 6: a line of the stresses of set B1"),
        ([row(1, 1, 1, 2, 3, 4, 5, 6).replace("E+00", "X+00", 1)], "line 6: a line"),
        ([row(3, 1, 1, 2, 3, 4, 5, 6)], "line 6: an integration point of set B1"),
        ([row(1, 0, 1, 2, 3, 4, 5, 6)], "line 6: an integration point of set B1"),
    ],
)
def test_refuses_a_malformed_line(tmp_path: Path, rows: list[str], message: str) -> None:
    path = tmp_path / "job.dat"
    write_dat(path, [("B1", rows)])
    with pytest.raises(DatError, match=message):
        read_point_extremes(path, ["B1"], 2)


def test_refuses_a_file_without_a_bodys_points(tmp_path: Path) -> None:
    path = tmp_path / "job.dat"
    write_dat(path, [("B1", [row(1, 1, 1, 2, 3, 4, 5, 6)])])
    with pytest.raises(DatError, match="no stresses at the integration points of set B2"):
        read_point_extremes(path, ["B1", "B2"], 2)
