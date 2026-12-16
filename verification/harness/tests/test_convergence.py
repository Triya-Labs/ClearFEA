# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the convergence tables (M21.13) and of the published benchmark cases' reference
values: the meshes a case lists, the case run on one of them, the table, and the numbers each
NAFEMS case's reference.md derives. No API, worker or solver."""

import copy
import json
import math
import re
from pathlib import Path

import numpy as np
import pytest
import yaml
from clearfea_worker.units import to_si
from numpy.polynomial import legendre

from harness.__main__ import Outcome, Row
from harness.cases import CaseError, build_spec, load_case, parse_case
from harness.convergence import at_mesh, figures, label, table

ROOT = Path(__file__).resolve().parents[3]
CASES = ROOT / "verification" / "cases"
#: SPEC 19.1's Tier B: the NAFEMS cases, each with its convergence table (M21.13).
TIER_B = {
    "V-23": "V-23-thick-plate",
    "V-40": "V-40-elliptic-membrane",
    "V-41": "V-41-membrane-hot-spot",
    "V-42": "V-42-convection-plate",
    "V-43": "V-43-thick-plate-frequencies",
    "V-44": "V-44-thick-plate-in-plane",
}


def raw_and_spec(folder: str) -> tuple[dict, dict]:  # type: ignore[type-arg]
    raw = yaml.safe_load((CASES / folder / "case.yaml").read_text())
    spec = json.loads((CASES / folder / "spec.json").read_text())
    return raw, spec


# --- The meshes of a table ---


def test_a_case_lists_its_meshes_and_runs_on_each() -> None:
    case = load_case(CASES / TIER_B["V-40"])
    assert len(case.convergence) == 4
    step = case.convergence[0]
    assert label(step) == "200 mm, hole 100 mm"
    one = at_mesh(case, step)
    spec = build_spec(one, {n: i for i, n in enumerate(case.faces, 1)}, "g", "full")
    assert spec["mesh"]["size"] == {"value": 200, "unit": "mm"}
    assert [x["size"] for x in spec["mesh"]["local"]] == [{"value": 100, "unit": "mm"}]
    # Both tiers take the mesh: a table's runs are read as the full tier.
    assert one.mesh["coarse"] == one.mesh["full"] == {"value": 200, "unit": "mm"}
    assert case.mesh["coarse"] == {"value": 100, "unit": "mm"}  # the case itself is unchanged


def test_a_mesh_sizes_a_region_and_keeps_what_it_does_not_name() -> None:
    case = load_case(CASES / TIER_B["V-41"])
    one = at_mesh(case, case.convergence[0])
    spec = build_spec(one, {n: i for i, n in enumerate(case.faces, 1)}, "g", "full")
    assert [r["size"] for r in spec["mesh"]["regions"]] == [{"value": 0.2, "unit": "mm"}]
    assert label(case.convergence[0]) == "1 mm, around-spot 0.2 mm"
    # The tiers size the same region from case.yaml.
    coarse = build_spec(case, {n: i for i, n in enumerate(case.faces, 1)}, "g", "coarse")
    assert [r["size"] for r in coarse["mesh"]["regions"]] == [{"value": 0.1, "unit": "mm"}]


@pytest.mark.parametrize(
    ("convergence", "message"),
    [
        ("not a list", "is a list of meshes"),
        ([{"local": {}}], "gives size, local and regions"),
        ([{"size": {"value": 0, "unit": "mm"}}], "above 0"),
        ([{"size": {"value": 5, "unit": "MPa"}}], "MPa"),
        (
            [{"size": {"value": 5, "unit": "mm"}, "local": {"other": {"value": 1, "unit": "mm"}}}],
            "names ids spec.json lacks",
        ),  # fmt: skip
        ([{"size": {"value": 5, "unit": "mm"}, "mesh": 3}], "gives size, local and regions"),
    ],
)
def test_a_wrong_mesh_list_says_what_to_fix(convergence: object, message: str) -> None:
    raw, spec = raw_and_spec(TIER_B["V-40"])
    raw["convergence"] = convergence
    with pytest.raises((CaseError, ValueError, KeyError), match=message):
        parse_case(raw, spec, CASES / TIER_B["V-40"])


def test_a_region_sized_per_tier_must_be_in_the_spec() -> None:
    raw, spec = raw_and_spec(TIER_B["V-41"])
    spec = copy.deepcopy(spec)
    spec["mesh"]["regions"] = []
    with pytest.raises(CaseError, match="region 'around-spot', which spec.json lacks"):
        parse_case(raw, spec, CASES / TIER_B["V-41"])


# --- The table ---


def test_the_table_has_a_column_per_mesh_and_the_figures_follow_it() -> None:
    case = load_case(CASES / TIER_B["V-42"])
    check = case.checks[0]
    outcomes = []
    for n, kelvin in enumerate((291.6, 291.45, 291.41, 291.4038)):
        o = Outcome(case, nodes=1000 * (n + 1), elements=500 * (n + 1))
        o.rows.append(Row(check.name, "", "", "", "", True, kelvin, kelvin / check.reference - 1))
        o.rows.append(Row("The run's heat balance closes", "", "", "", "", n != 1))
        o.software = {"calculix": "2.21", "gmsh": "4.15.2"}
        outcomes.append(o)
    text = table(case, outcomes)
    lines = text.splitlines()
    assert lines[0] == "#### V-42 NAFEMS T4, plate cooled by convection"
    assert lines[2] == "|  | Mesh 1 | Mesh 2 | Mesh 3 | Mesh 4 |"
    assert "| Nodes | 1000 | 2000 | 3000 | 4000 |" in lines
    # A temperature's difference is shown in its own unit, not as a share of kelvins.
    row = next(line for line in lines if line.startswith(f"| {check.name}"))
    assert "18.45 °C (+0.196 °C)" in row
    # A difference that rounds to nothing has no sign.
    assert "18.254 °C (0.000 °C)" in row
    assert "| Other rows of the case | pass | failed: The run's heat balance closes |" in text
    assert text.endswith("Versions: calculix 2.21, gmsh 4.15.2")
    document = figures(case, outcomes)
    assert [m["nodes"] for m in document["meshes"]] == [1000, 2000, 3000, 4000]
    assert document["meshes"][0]["checks"][0]["value"] == pytest.approx(18.45)
    assert [m["otherRowsPass"] for m in document["meshes"]] == [True, False, True, True]


def test_a_mesh_that_failed_shows_why() -> None:
    case = load_case(CASES / TIER_B["V-40"])
    outcomes = [Outcome(case, problem="Meshing failed: too large")] * 4
    assert "| Meshing failed: too large |" in table(case, outcomes)


# --- The published benchmark cases ---


@pytest.mark.parametrize("case_id", sorted(TIER_B))
def test_every_tier_b_case_carries_its_convergence_table(case_id: str) -> None:
    folder = CASES / TIER_B[case_id]
    case = load_case(folder)
    assert len(case.convergence) >= 3, f"{case_id} lists fewer than three meshes"
    sizes = [to_si(s["size"]["value"], s["size"]["unit"], "length") for s in case.convergence]
    assert sizes == sorted(sizes, reverse=True), f"{case_id}: list its meshes coarsest first"
    text = (folder / "reference.md").read_text()
    assert "## Convergence" in text, f"{case_id}'s reference.md has no Convergence section"
    found = re.findall(r"^\| Sizes \|(.*)\|$", text, re.M)
    assert [label(s) for s in case.convergence] == [c.strip() for c in found[0].split("|")]
    for name in (c.name for c in case.checks):
        assert f"| {name}; reference" in text, f"{case_id}'s table has no row for {name!r}"
    assert "NAFEMS" in text and "Sources" in text


def test_v41_materials_are_the_benchmark_turned_into_plane_strain() -> None:
    # T1: E = 100 GPa, ν = 0.3, a thermal strain of 1e-3 in the hot spot, in plane stress. In
    # plane strain the same in-plane stresses need E' = E (1 + 2ν) / (1 + ν)², ν' = ν / (1 + ν)
    # and an expansion of ε (1 + ν) / (1 + 2ν) (reference.md).
    case = load_case(CASES / TIER_B["V-41"])
    e, nu, strain = 100e9, 0.3, 1e-3
    spot, membrane = case.spec["materials"]
    change = to_si(case.spec["loads"][0]["change"]["value"], "°F", "temperatureDifference")
    for m in (spot, membrane):
        modulus = to_si(m["youngsModulus"]["value"], m["youngsModulus"]["unit"], "pressure")
        assert modulus == pytest.approx(e * (1 + 2 * nu) / (1 + nu) ** 2, rel=1e-10)
        assert m["poissonsRatio"] == pytest.approx(nu / (1 + nu), rel=1e-11)
    alpha = to_si(spot["thermalExpansion"]["value"], spot["thermalExpansion"]["unit"],
                  "thermalExpansion")  # fmt: skip
    assert alpha * change == pytest.approx(strain * (1 + nu) / (1 + 2 * nu), rel=1e-12)
    assert membrane["thermalExpansion"]["value"] == 0
    # The target is the unbounded membrane's E ε / 2 just outside the hot spot.
    assert case.checks[0].reference == pytest.approx(e * strain / 2, rel=1e-12)


def t4_series(x: float, y: float, terms: int = 60) -> float:
    """NAFEMS T4's temperature (°C) by separation of variables (reference.md): the plate
    0 ≤ x ≤ 0.6, 0 ≤ y ≤ 1 m at 100 °C on y = 0, insulated on x = 0, cooled by h = 750 W/m²K to
    0 °C on x = 0.6 and y = 1, k = 52 W/mK."""
    a, b, k, h, held = 0.6, 1.0, 52.0, 750.0, 100.0
    total = 0.0
    for n in range(terms):
        # The n-th root of λ tan(λ a) = h / k, between n π / a and (n + 1/2) π / a.
        lo, hi = n * math.pi / a + 1e-12, (n + 0.5) * math.pi / a - 1e-12
        for _ in range(200):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if mid * math.tan(mid * a) < h / k else (lo, mid)
        lam = (lo + hi) / 2
        weight = held * (math.sin(lam * a) / lam) / (a / 2 + math.sin(2 * lam * a) / (4 * lam))
        beta = h / (k * lam)
        # Y(y) / Y(0) with Y = cosh λ(b − y) + β sinh λ(b − y), written to stay finite.
        ratio = (math.exp(-lam * y) * ((1 + beta) + (1 - beta) * math.exp(-2 * lam * (b - y)))) / (
            (1 + beta) + (1 - beta) * math.exp(-2 * lam * b)
        )
        total += weight * math.cos(lam * x) * ratio
    return total


def test_v42_reference_is_the_series_solution_at_point_e() -> None:
    case = load_case(CASES / TIER_B["V-42"])
    at_e = t4_series(0.6, 0.2)
    assert at_e == pytest.approx(18.2538, abs=5e-5)
    assert case.checks[0].reference == pytest.approx(at_e + 273.15, abs=1e-4)
    # The series holds the plate's edge at 100 °C, and the published target is its value.
    assert t4_series(0.3, 0.0, 400) == pytest.approx(100.0, abs=0.5)
    assert round(at_e, 1) == 18.3


def test_v40_and_v23_share_the_plan_of_the_nafems_ellipses() -> None:
    le1, le10 = (load_case(CASES / TIER_B[c]) for c in ("V-40", "V-23"))
    for case in (le1, le10):
        assert case.faces["outside-upper" if case.id == "V-23" else "outside"].hi[:2] == (
            pytest.approx(3.25),
            pytest.approx(2.75),
        )
    assert le1.checks[0].reference == pytest.approx(92.7e6)


#: NAFEMS FV52's plate: 10 m square, 1 m thick, E = 200 GPa, ν = 0.3, ρ = 8000 kg/m³.
FV52 = {"side": 10.0, "thickness": 1.0, "e": 200e9, "nu": 0.3, "rho": 8000.0}


def fv52_bending(m: int, n: int) -> float:
    """The bending frequency (Hz) of FV52's plate in thick plate theory, simply supported with the
    sides' tangential rotation held (reference.md): m and n half-waves along x and y, the shear
    correction factor π²/12. The lower root of the theory's two equations in the deflection and
    the rotation."""
    a, h, e, nu, rho = (FV52[k] for k in ("side", "thickness", "e", "nu", "rho"))
    g, d, inertia = e / (2 * (1 + nu)), e * h**3 / (12 * (1 - nu**2)), h**3 / 12
    shear = math.pi**2 / 12 * g * h
    k2 = (m * m + n * n) * math.pi**2 / a**2
    # (shear k² − ρ h ω²)(D k² + shear − ρ I ω²) − shear² k² = 0, a quadratic in ω².
    qa = rho * h * rho * inertia
    qb = -(shear * k2 * rho * inertia + rho * h * (d * k2 + shear))
    qc = shear * k2 * d * k2
    omega2 = (-qb - math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa)
    return math.sqrt(omega2) / (2 * math.pi)


def fv52_in_plane(terms: int = 10) -> list[float]:
    """The in-plane frequencies (Hz) of FV52's plate, free on every side, in plane stress
    (reference.md): a Ritz sum of Legendre polynomials up to degree terms − 1 in x and in y for
    each of the two displacements; ten terms give seven figures."""
    a, e, nu, rho = (FV52[k] for k in ("side", "e", "nu", "rho"))
    xi, w = legendre.leggauss(2 * terms)
    p = np.array([legendre.legval(xi, row) for row in np.eye(terms)])
    dp = np.array([legendre.legval(xi, legendre.legder(row)) for row in np.eye(terms)])
    half = a / 2  # x = half × ξ
    m1, k1, c1 = (p * w) @ p.T * half, (dp * w) @ dp.T / half, (p * w) @ dp.T
    c, g = e / (1 - nu**2), e / (2 * (1 + nu))
    mass = rho * np.kron(m1, m1)
    kuu = c * np.kron(k1, m1) + g * np.kron(m1, k1)
    kvv = c * np.kron(m1, k1) + g * np.kron(k1, m1)
    kuv = c * nu * np.kron(c1.T, c1) + g * np.kron(c1, c1.T)
    stiffness = np.block([[kuu, kuv], [kuv.T, kvv]])
    zero = np.zeros_like(mass)
    inverse = np.linalg.inv(np.linalg.cholesky(np.block([[mass, zero], [zero, mass]])))
    eigen = np.linalg.eigvalsh(inverse @ stiffness @ inverse.T)
    return [math.sqrt(max(x, 0.0)) / (2 * math.pi) for x in eigen]


def test_v43_references_are_the_thick_plate_theory_bending_modes() -> None:
    case = load_case(CASES / TIER_B["V-43"])
    theory = [fv52_bending(1, 1), fv52_bending(1, 2), fv52_bending(2, 1), fv52_bending(2, 2)]
    assert [c.mode for c in case.checks] == [1, 2, 3, 4]
    assert [c.reference for c in case.checks] == pytest.approx(theory, rel=1e-4)
    # The pair with one half-wave one way and three the other comes next, at 204.5 Hz, below the
    # benchmark's 206.19: the benchmark's modes 9 and 10 are not these (V-44 has them).
    assert fv52_bending(1, 3) == pytest.approx(204.51, abs=0.01)


def test_v44_references_are_the_free_plate_in_plane_modes() -> None:
    case = load_case(CASES / TIER_B["V-44"])
    theory = fv52_in_plane()
    assert theory[:3] == pytest.approx([0, 0, 0], abs=1e-3)  # moving in its own plane
    checked = [c for c in case.checks if c.relative_to is None]
    assert [c.mode for c in checked] == [4, 5, 6]
    assert [c.reference for c in checked] == pytest.approx(theory[3:6], rel=1e-4)
