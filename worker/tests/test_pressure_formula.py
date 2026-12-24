# SPDX-License-Identifier: AGPL-3.0-or-later
"""Pressure by formula (M21.3, ADR-296): a pressure p(x, y, z) on faces as consistent nodal
loads, integrated by loads/varying.py; no solver runs. V-49 solves it (V-05's tank wall entered
as a formula)."""

import math

import pytest

from clearfea_worker.deck import DeckError, generate_deck
from clearfea_worker.deck.applied import applied_nodal_loads, load_resultants
from clearfea_worker.deck.loads import varying
from clearfea_worker.deck.loads.force import face_node_weights
from clearfea_worker.deck.loads.hydrostatic import hydrostatic_nodal_loads
from clearfea_worker.deck.loads.pressure_formula import pressure_formula_nodal_loads
from clearfea_worker.deck.loads.varying import SPLITS
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.spec.simulation_schema import (
    HydrostaticLoad,
    PressureFormulaLoad,
    SimulationSpec,
)

from .deck_meshes import hex_block, two_tets
from .test_deck import fixture_spec
from .test_loads import A, bent, hydrostatic, resultant, wet_force


def formula(
    faces: list[int], expression: str, unit: str = "Pa", length: str = "m", name: str = "P(x)"
) -> dict:
    return {
        "id": "pf",
        "type": "pressure_formula",
        "name": name,
        "faces": faces,
        "formula": {"expression": expression, "lengthUnit": length, "unit": unit},
    }


def nodal(mesh: VolumeMesh, data: dict) -> dict[int, tuple[float, float, float]]:
    return pressure_formula_nodal_loads(mesh, PressureFormulaLoad.model_validate(data))


def spec_with(loads: list[dict]) -> SimulationSpec:
    spec = fixture_spec()
    spec["loads"] = loads
    return SimulationSpec.model_validate(spec)


def close(
    a: dict[int, tuple[float, float, float]], b: dict[int, tuple[float, float, float]], rel: float
) -> None:
    """Same nodes, and every component within ``rel`` of the largest nodal load."""
    assert set(a) == set(b)
    size = max(abs(c) for f in b.values() for c in f)
    for node, f in a.items():
        assert f == pytest.approx(b[node], abs=rel * size), node


# --- The formula's value at each point ---


@pytest.mark.parametrize("order", [1, 2])
def test_a_constant_formula_is_a_uniform_pressure_on_the_face(order: int) -> None:
    # Face 1 is x = 0, the body on its +x side: 5 kPa pushes each node by its share of the area.
    mesh = two_tets(order=order)
    loads = nodal(mesh, formula([1], "5", "kPa"))
    weights = face_node_weights(mesh, [1])
    assert set(loads) == set(weights)
    for node, w in weights.items():
        assert loads[node] == pytest.approx((5000 * w, 0.0, 0.0), abs=1e-12 * 5000 * A * A)
    assert sum(f[0] for f in loads.values()) == pytest.approx(5000 * A * A / 2, rel=1e-12)


@pytest.mark.parametrize("order", [1, 2])
def test_a_formula_of_a_linear_pressure_has_its_force_and_moment(order: int) -> None:
    # Face 2 (z = 0, A C B: x, y >= 0, x + y <= A) with p = 3e5 x - 1e5 y + 400 (Pa, m): the
    # force is p at the centroid times the area, along +z, and its moment about the origin is
    # (integral of y p, -integral of x p, 0), from the triangle's moments: x and y integrate to
    # A³/6, x² and y² to A⁴/12 and x y to A⁴/24.
    mesh = two_tets(order=order)
    loads = nodal(mesh, formula([2], "3e5*x - 1e5*y + 400"))
    force, moment = resultant(mesh, loads, (0.0, 0.0, 0.0))
    area, c = A * A / 2, A / 3
    assert force[0] == pytest.approx(0.0, abs=1e-18)
    assert force[1] == pytest.approx(0.0, abs=1e-18)
    assert force[2] == pytest.approx((3e5 * c - 1e5 * c + 400) * area, rel=1e-12)
    first, square, product = A**3 / 6, A**4 / 12, A**4 / 24
    py = 3e5 * product - 1e5 * square + 400 * first
    px = 3e5 * square - 1e5 * product + 400 * first
    assert moment == pytest.approx((py, -px, 0.0), rel=1e-12, abs=1e-18)


def test_a_curved_face_takes_the_pressure_along_its_own_normal() -> None:
    # On faces whose mid-edge nodes are pushed off (bent), a constant formula is a uniform
    # pressure: its force on a closed surface still adds up to nothing.
    mesh = bent(two_tets(order=2))
    loads = nodal(mesh, formula([1, 2, 3, 4], "7e4"))
    force, _ = resultant(mesh, loads, (0.0, 0.0, 0.0))
    assert force == pytest.approx([0.0, 0.0, 0.0], abs=1e-12)


def test_lengths_and_pressures_are_read_in_the_formulas_units() -> None:
    # The same pressure entered in m and Pa, in mm and MPa, and in in and psi.
    mesh = two_tets(order=2)
    si = nodal(mesh, formula([2, 3], "2e6*x + 1e6*z + 3e4"))
    mm = nodal(mesh, formula([2, 3], "2e-3*x + 1e-3*z + 0.03", "MPa", "mm"))
    psi = 6894.757293168361
    inch = nodal(
        mesh,
        formula([2, 3], f"(2e6*x*0.0254 + 1e6*z*0.0254 + 3e4)/{psi!r}", "psi", "in"),
    )
    close(mm, si, 1e-12)
    close(inch, si, 1e-12)


@pytest.mark.parametrize("order", [1, 2])
def test_a_formula_that_changes_sign_on_a_face_is_integrated_exactly_where_linear(
    order: int,
) -> None:
    # p = 1e5 (0.004 - y) changes sign inside face 2; it is still linear, so the split pieces
    # agree with the whole and the force is exact: p at the centroid times the area.
    mesh = two_tets(order=order)
    loads = nodal(mesh, formula([2], "1e5*(0.004 - y)"))
    force, _ = resultant(mesh, loads, (0.0, 0.0, 0.0))
    assert force[2] == pytest.approx(1e5 * (0.004 - A / 3) * A * A / 2, rel=1e-12)


# --- A free surface written as max(0, ...) ---


@pytest.mark.parametrize("order", [1, 2])
@pytest.mark.parametrize(
    ("level", "rel"),
    # As test_loads' hydrostatic case: wholly under water and crossed on a split line exact,
    # elsewhere the crossing pieces integrated across the kink.
    [(0.02, 1e-12), (0.005, 1e-12), (0.0031, 1e-5), (0.0087, 1e-5)],
)
def test_a_free_surface_formula_presses_with_the_wet_parts_force(
    order: int, level: float, rel: float
) -> None:
    mesh = two_tets(order=order)
    loads = nodal(mesh, formula([2], f"max(0, 1000*9.81*({level!r} - y))"))
    force, _ = resultant(mesh, loads, (0.0, 0.0, 0.0))
    assert force[0] == pytest.approx(0.0, abs=1e-15)
    assert force[1] == pytest.approx(0.0, abs=1e-15)
    assert force[2] == pytest.approx(wet_force(level), rel=rel)


@pytest.mark.parametrize(
    "mesh",
    [two_tets(order=1), two_tets(order=2), bent(two_tets(order=2)), hex_block((2, 2, 2))],
    ids=["c3d4", "c3d10", "c3d10-bent", "c3d20"],
)
@pytest.mark.parametrize(
    ("surface", "g"),
    [((0.0, 0.006, 0.0), (0.0, -9.81, 0.0)), ((0.004, 0.003, 0.002), (2.0, -9.0, 3.5))],
    ids=["level", "tilted"],
)
def test_the_hydrostatic_formula_gives_a_hydrostatic_pressures_nodal_loads(
    mesh: VolumeMesh, surface: tuple[float, float, float], g: tuple[float, float, float]
) -> None:
    """SPEC 19.5: a pressure by formula reproduces the hydrostatic case. The formula
    max(0, rho g . (x - s)) is split where it falls to zero as a hydrostatic pressure is split
    at its free surface, so the two give the same nodal loads on every face, crossed or not, to
    round-off."""
    faces = sorted(mesh.faces)
    water = HydrostaticLoad.model_validate(hydrostatic(faces, surface, g))
    head = " + ".join(
        f"{gi!r}*({axis} - {si!r})" for axis, gi, si in zip("xyz", g, surface, strict=True)
    )
    loads = nodal(mesh, formula(faces, f"max(0, 1000*({head}))"))
    close(loads, hydrostatic_nodal_loads(mesh, water), 1e-12)


def test_a_piece_is_split_no_more_than_splits_times() -> None:
    # A kink the pieces never agree across is split down to SPLITS levels, where the rule on
    # the smallest pieces is taken: close to the integral, not exact.
    assert SPLITS == 6
    mesh = two_tets(order=2)
    loads = nodal(mesh, formula([2], "max(0, 1e5*(0.0031 - y))"))
    force, _ = resultant(mesh, loads, (0.0, 0.0, 0.0))
    # The integral of (h - y)(A - y) for y from 0 to h, h = 3.1 mm.
    exact = 1e5 * (0.0031 * A * 0.0031 - (0.0031 + A) * 0.0031**2 / 2 + 0.0031**3 / 3)
    assert force[2] == pytest.approx(exact, rel=1e-5)


# --- In the deck and the reactions ---


def test_applied_loads_and_totals_include_a_pressure_by_formula() -> None:
    mesh = two_tets(order=2)
    spec = spec_with([formula([2], f"max(0, 1000*9.81*({0.02!r} - y))")])
    applied = applied_nodal_loads(spec, mesh, range(mesh.node_count))
    total = [sum(f[i] for f in applied.values()) for i in range(3)]
    assert total == pytest.approx([0.0, 0.0, wet_force(0.02)], rel=1e-12, abs=1e-15)
    (resultant_,) = load_resultants(spec, mesh)
    assert resultant_.force == pytest.approx(tuple(total), rel=1e-12, abs=1e-15)


def test_the_deck_writes_the_formula_as_a_comment_and_nodal_loads() -> None:
    spec = spec_with([formula([2, 3], "max(0, 9.81*(6 - y))", "kPa", "mm", "Water by formula")])
    text = generate_deck(spec, two_tets(order=2))
    assert '** Pressure by formula pf "Water by formula", faces 2, 3: p(x, y, z) =' in text
    assert "max(0, 9.81*(6 - y)) (kPa, x, y and z in mm, global axes)" in " ".join(
        line[3:] for line in text.splitlines() if line.startswith("** ")
    )
    assert "*CLOAD" in text
    assert "*DLOAD" not in text
    assert all(len(line) <= 132 for line in text.splitlines())


def test_a_long_formula_is_wrapped_to_lines_calculix_reads() -> None:
    long = " + ".join(f"{k}*x" for k in range(1, 70))
    assert len(long) > 400
    spec = spec_with([formula([2], long)])
    text = generate_deck(spec, two_tets(order=2))
    assert all(len(line) <= 132 for line in text.splitlines())


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"faces": []}, "has no faces"),
        ({"faces": [2, 9]}, "uses faces [9], which the mesh does not have"),
        ({"formula": {"expression": " ", "lengthUnit": "mm", "unit": "Pa"}}, "formula is empty"),
        (
            {"formula": {"expression": "2*", "lengthUnit": "mm", "unit": "Pa"}},
            'Pressure by formula "P(x)": the formula cannot be read.',
        ),
        (
            {"formula": {"expression": "max(0, 1,5*x)", "lengthUnit": "mm", "unit": "Pa"}},
            '"1,5" at character 8 can be read two ways. Type 1.5 if the comma marks decimals',
        ),
        (
            {"formula": {"expression": "1", "lengthUnit": "mm", "unit": "N"}},
            "the unit of the formula: 'N' is not a pressure unit",
        ),
        (
            {"formula": {"expression": "1", "lengthUnit": "Pa", "unit": "Pa"}},
            "the length unit of the formula: 'Pa' is not a length unit",
        ),
        (
            {"formula": {"expression": "1/x", "lengthUnit": "mm", "unit": "Pa"}},
            "gives no pressure at (x, y, z) = (0,",
        ),
        (
            {"formula": {"expression": "max(0, y - 20)", "lengthUnit": "mm", "unit": "Pa"}},
            "is zero everywhere on its faces",
        ),
    ],
)
def test_refuses_a_pressure_by_formula_it_cannot_write(change: dict, message: str) -> None:
    spec = spec_with([formula([2], "1") | change])
    with pytest.raises(DeckError) as error:
        generate_deck(spec, two_tets(order=2))
    assert message in str(error.value)


def test_a_formula_with_a_kink_where_it_keeps_its_sign_is_followed_by_the_quarters() -> None:
    # abs(x - 0.005) + 100 keeps its sign, so the samples see no kink; the rule on the face's
    # quarters does not agree with the rule on the whole face (the seven-point rule alone is
    # 2.4 percent off here), so the quarters are taken, and theirs, down to where they agree.
    mesh = two_tets(order=2)
    loads = nodal(mesh, formula([2], "1e5*abs(x - 0.005) + 100"))
    force, _ = resultant(mesh, loads, (0.0, 0.0, 0.0))
    # Integral over the triangle x, y >= 0, x + y <= A of |x - A/2|: A³/8 (by symmetry of the
    # strips), plus 100 times the area.
    exact = 1e5 * A**3 / 8 + 100 * A * A / 2
    assert force[2] == pytest.approx(exact, rel=1e-4)


def test_a_gas_pressure_above_a_liquids_is_followed_across_the_liquids_surface() -> None:
    # p_gas + max(0, rho g (h - y)): the kink at the surface keeps the pressure's sign.
    mesh = two_tets(order=2)
    loads = nodal(mesh, formula([2], "2e4 + max(0, 1e5*(0.0031 - y))"))
    force, _ = resultant(mesh, loads, (0.0, 0.0, 0.0))
    # The integral of (h - y)(A - y) for y from 0 to h, h = 3.1 mm, and the gas's over the face.
    exact = 1e5 * (0.0031 * A * 0.0031 - (0.0031 + A) * 0.0031**2 / 2 + 0.0031**3 / 3)
    exact += 2e4 * A * A / 2
    assert force[2] == pytest.approx(exact, rel=1e-4)


def test_a_load_narrower_than_an_element_face_is_found_by_the_quarters() -> None:
    # A pad of radius 1 mm on a 10 mm face, between the samples and the rule's points: the rule
    # on the whole face sees only the 1 kPa beside it (the pad's 157 N lost); the rule on the
    # quarters sees part of the pad, and the pieces are cut down to where they agree.
    mesh = hex_block((1, 1, 1), (0.01, 0.01, 0.01))
    pad = "1e8 * max(0, 1 - ((x - 2.8)^2 + (y - 2.8)^2) / 1)"
    loads = nodal(mesh, formula([6], f"1e3 + {pad}", length="mm"))
    force, _ = resultant(mesh, loads, (0.0, 0.0, 0.0))
    # A paraboloid of height 1e8 Pa over a disc of 1 mm: half its cylinder, and 1 kPa on 1 cm².
    exact = 1e8 * math.pi * 1e-6 / 2 + 1e3 * 1e-4
    assert -force[2] == pytest.approx(exact, rel=5e-3)


def test_a_load_the_rule_takes_exactly_is_written_as_without_the_quarters(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A linear pressure on flat faces: the quarters agree with the whole face, whose rule is
    # kept, so the nodal loads are bit for bit those of the rule alone.
    mesh = hex_block((2, 2, 2))
    data = formula([2, 4, 6], "1e5 * (1 + 30*x - 20*y + 10*z)")
    checked = nodal(mesh, data)
    monkeypatch.setattr(varying, "AGREE", math.inf)
    assert nodal(mesh, data) == checked
