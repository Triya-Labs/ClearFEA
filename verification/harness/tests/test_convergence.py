# SPDX-License-Identifier: AGPL-3.0-or-later
"""Fast tests of the convergence tables (M21.13, M21.6) and of the published benchmark cases'
reference values: the meshes a case lists, or its two tiers, the case run on one of them, the
table, the table written into reference.md, every case's table, and the numbers each NAFEMS case's
reference.md derives. No API, worker or solver."""

import copy
import json
import math
import re
from pathlib import Path

import numpy as np
import pytest
import yaml
from clearfea_worker.deck.formula import read
from clearfea_worker.units import to_si
from numpy.polynomial import legendre

from harness.__main__ import Outcome, Row
from harness.cases import CaseError, build_spec, load_case, parse_case
from harness.convergence import at_mesh, figures, label, meshes, table, tier_mesh, written

ROOT = Path(__file__).resolve().parents[3]
CASES = ROOT / "verification" / "cases"
ACCEPTANCE = ROOT / "verification" / "acceptance"
#: Every case folder, verification and acceptance: each has a reference.md with its table (M21.6).
FOLDERS = sorted(
    p for root in (CASES, ACCEPTANCE) for p in root.iterdir() if (p / "case.yaml").exists()
)
#: SPEC 19.1's Tier B: the NAFEMS cases, each with its convergence table (M21.13).
TIER_B = {
    "V-23": "V-23-thick-plate",
    "V-40": "V-40-elliptic-membrane",
    "V-41": "V-41-membrane-hot-spot",
    "V-42": "V-42-convection-plate",
    "V-43": "V-43-thick-plate-frequencies",
    "V-44": "V-44-thick-plate-in-plane",
    "V-45": "V-45-cylinder-taper-sphere",
    "V-59": "V-59-thin-cantilever-plate",
}


def raw_and_spec(folder: str) -> tuple[dict, dict]:  # type: ignore[type-arg]
    raw = yaml.safe_load((CASES / folder / "case.yaml").read_text())
    spec = json.loads((CASES / folder / "spec.json").read_text())
    return raw, spec


# --- The meshes of a table ---


def test_a_case_without_a_list_has_its_two_tiers_coarsest_first() -> None:
    case = load_case(CASES / "V-03-plate-with-hole")
    assert not case.convergence
    coarse, full = meshes(case)
    assert coarse == tier_mesh(case, "coarse")
    assert [label(coarse), label(full)] == ["5 mm, hole 0.5 mm", "2.5 mm, hole 0.25 mm"]
    # Run on its coarse mesh, the case is the case at its coarse tier: its stored run's mesh.
    faces = {n: i for i, n in enumerate(case.faces, 1)}
    one = build_spec(at_mesh(case, coarse), faces, "g", "full")
    assert one["mesh"] == build_spec(case, faces, "g", "coarse")["mesh"]
    # A published benchmark's table is its own list, not its tiers.
    v40 = load_case(CASES / TIER_B["V-40"])
    assert meshes(v40) == v40.convergence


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


def test_a_bar_in_a_check_name_stays_in_its_cell() -> None:
    case = load_case(CASES / "V-19-temperature-dependent-wall")
    named = [c.name for c in case.checks if "|" in c.name]
    assert named, "V-19 names a check for |σ|"
    outcomes = [Outcome(case, nodes=10, elements=5)] * 2
    row = next(line for line in table(case, outcomes).splitlines() if "σxx = 0" in line)
    assert len(re.split(r"(?<!\\)\|", row)) == 2 + 3  # the name and two meshes, between bars
    assert named[0].replace("|", "\\|") in row


def test_a_mesh_that_failed_shows_why() -> None:
    case = load_case(CASES / TIER_B["V-40"])
    outcomes = [Outcome(case, problem="Meshing failed: too large")] * 4
    assert "| Meshing failed: too large |" in table(case, outcomes)


# --- The table in reference.md ---


PAGE = """# V-03 Plate: reference values

## Model

Words.

## Sources

- A book.
"""


def test_a_table_goes_into_its_own_section_before_the_sources_and_then_in_place() -> None:
    case = load_case(CASES / "V-03-plate-with-hole")
    one = "\n".join(
        [
            "#### V-03 Plate with central hole",
            "",
            "| | Mesh 1 |",
            "| --- | --- |",
            "| Sizes | 5 mm |",
        ]
        + ["", "Versions: gmsh 1"]
    )
    first = written(PAGE, case, one)
    assert first.index("## Model") < first.index("## Convergence") < first.index("## Sources")
    assert "python -m harness.convergence V-03 --write" in first
    assert "\n\n## Sources" in first and first.endswith("- A book.\n")
    # Written again, the new table takes the old one's place and nothing else changes.
    two = one.replace("5 mm", "4 mm").replace("gmsh 1", "gmsh 2")
    second = written(first, case, two)
    assert second == first.replace("5 mm |", "4 mm |").replace("gmsh 1", "gmsh 2")
    assert written(second, case, two) == second
    # A page without Sources takes the section at its end.
    last = written(PAGE.split("## Sources")[0], case, one)
    assert last.rstrip().endswith("Versions: gmsh 1")


def test_a_table_without_its_versions_line_is_replaced_to_its_last_row() -> None:
    case = load_case(CASES / "V-03-plate-with-hole")
    old = PAGE.replace(
        "## Sources", "## Convergence\n\n#### V-03 Plate\n\n| a |\n| b |\n\nAfter.\n\n## Sources"
    )
    new = written(old, case, "#### V-03 Plate\n\n| c |")
    assert "| a |" not in new and "| c |\n\nAfter." in new


def test_a_convergence_section_without_the_cases_table_is_refused() -> None:
    case = load_case(CASES / "V-03-plate-with-hole")
    with pytest.raises(CaseError, match="Convergence section without its table"):
        written(
            PAGE.replace("## Sources", "## Convergence\n\nWords.\n\n## Sources"),
            case,
            "#### V-03 x",
        )


@pytest.mark.parametrize("folder", FOLDERS, ids=lambda p: p.name)
def test_every_case_carries_its_convergence_table(folder: Path) -> None:
    """SPEC 19.6: a case's page shows its mesh refinement table and the versions it last ran with,
    which its reference.md carries (``python -m harness.convergence ID --write``)."""
    case = load_case(folder)
    text = (folder / "reference.md").read_text()
    assert "## Convergence" in text, f"{case.id}'s reference.md has no Convergence section"
    heading = re.findall(rf"^#### {re.escape(case.id)} .*$", text, re.M)
    assert len(heading) == 1, f"{case.id}'s reference.md has {len(heading)} tables of its own"
    found = re.findall(r"^\| Sizes \|(.*)\|$", text, re.M)
    assert [label(s) for s in meshes(case)] == [c.strip() for c in found[0].split("|")], (
        f"{case.id}'s table is not on the meshes of its case.yaml: write it again"
    )
    for row in ("Nodes", "Elements"):
        assert re.search(rf"^\| {row} \|( \d+ \|)+$", text, re.M), f"{case.id}: no {row} row"
    for name in (c.name.replace("|", "\\|") for c in case.checks):
        assert f"| {name}; reference" in text, f"{case.id}'s table has no row for {name!r}"
    for row in re.findall(r"^\|.*\|$", text[text.index(heading[0]) :], re.M):
        cells = re.split(r"(?<!\\)\|", row)[1:-1]
        assert len(cells) == len(meshes(case)) + 1, f"{case.id}: a row of its table is cut: {row}"
    assert re.search(r"^Versions: clearfea \S+, .*calculix \S+, gmsh \S+", text, re.M), (
        f"{case.id}'s table has no versions line"
    )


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


def t1_edge_correction(x: float, y: float, cells: int = 20) -> tuple[float, float]:
    """What NAFEMS T1's finite plate adds to the unbounded membrane's σxx and σyy (MPa) at (x, y)
    mm (reference.md). One material throughout, so the finite plate's field is the unbounded one
    plus that of the plain quarter square, 10 mm a side on its symmetry planes, loaded on its free
    edges by minus the unbounded solution's tractions there, normal and shear. That field is
    smooth: cells × cells nine-node quadrilaterals in plane stress solve it."""
    e, nu, side = 100e3, 0.3, 10.0  # MPa, -, mm
    a = e * 1e-3 * 1.0**2 / 2  # E ε a² / 2 in MPa mm², the spot's radius a = 1 mm
    law = e / (1 - nu**2) * np.array([[1, nu, 0], [nu, 1, 0], [0, 0, (1 - nu) / 2]])
    h, row = side / cells, 2 * cells + 1  # a cell's side; nodes along a side of the square

    def basis(t: float) -> tuple[np.ndarray, np.ndarray]:
        """The three quadratic shape functions on [-1, 1] at t, and their slopes."""
        return np.array([t * (t - 1) / 2, 1 - t * t, t * (t + 1) / 2]), np.array(
            [t - 0.5, -2 * t, t + 0.5]
        )

    def strains(xi: float, eta: float) -> np.ndarray:
        """A cell's 3 × 18 matrix from its nodes' displacements to εxx, εyy, γxy at (ξ, η)."""
        (nx, dx), (ny, dy) = basis(xi), basis(eta)
        ddx, ddy = np.outer(ny, dx).ravel() * 2 / h, np.outer(dy, nx).ravel() * 2 / h
        b = np.zeros((3, 18))
        b[0, 0::2], b[1, 1::2], b[2, 0::2], b[2, 1::2] = ddx, ddy, ddy, ddx
        return b

    def unknowns(i: int, j: int) -> np.ndarray:
        """The 18 displacements of the cell in column i and row j."""
        nodes = [(2 * j + r) * row + 2 * i + c for r in range(3) for c in range(3)]
        return np.ravel([[2 * q, 2 * q + 1] for q in nodes])

    points, weights = legendre.leggauss(3)
    cell = (
        sum(
            wi * wj * strains(pi, pj).T @ law @ strains(pi, pj)
            for pi, wi in zip(points, weights, strict=True)
            for pj, wj in zip(points, weights, strict=True)
        )
        * (h / 2) ** 2
    )
    size = 2 * row * row
    stiffness, force = np.zeros((size, size)), np.zeros(size)
    for i in range(cells):
        for j in range(cells):
            d = unknowns(i, j)
            stiffness[np.ix_(d, d)] += cell
    # Minus the unbounded solution's tractions on x = 10 mm and on y = 10 mm, which by symmetry
    # are the same at the same distance s along the edge from the symmetry plane.
    points, weights = legendre.leggauss(6)
    for k in range(cells):
        for t, w in zip(points, weights, strict=True):
            s = (k + (t + 1) / 2) * h
            share = basis(t)[0] * w * h / 2
            normal = a * (side * side - s * s) / (side * side + s * s) ** 2
            shear = 2 * a * side * s / (side * side + s * s) ** 2
            for m in range(3):
                q = (2 * k + m) * row + row - 1  # on x = 10 mm, at y = s
                force[2 * q] += share[m] * normal
                force[2 * q + 1] += share[m] * shear
                q = (row - 1) * row + 2 * k + m  # on y = 10 mm, at x = s
                force[2 * q] += share[m] * shear
                force[2 * q + 1] += share[m] * normal
    # Held: ux on x = 0 and uy on y = 0, the symmetry planes.
    held = [2 * j * row for j in range(row)] + [2 * i + 1 for i in range(row)]
    free = np.setdiff1d(np.arange(size), held)
    u = np.zeros(size)
    u[free] = np.linalg.solve(stiffness[np.ix_(free, free)], force[free])
    i, j = min(int(x / h), cells - 1), min(int(y / h), cells - 1)
    b = strains(2 * (x - i * h) / h - 1, 2 * (y - j * h) / h - 1)
    sxx, syy, _ = law @ b @ u[unknowns(i, j)]
    return float(sxx), float(syy)


def test_v41_reference_is_the_finite_plate_at_point_d() -> None:
    case = load_case(CASES / TIER_B["V-41"])
    unbounded = 100e3 * 1e-3 / 2  # E ε / 2 in MPa just outside the spot, the benchmark's target
    added = t1_edge_correction(1.0, 0.0)[1]
    # 0.4457 MPa with 20 × 20 cells, 0.4459 with 40 × 40 and 0.4460 with 80 × 80.
    assert added == pytest.approx(0.446, abs=5e-4)
    assert case.checks[0].reference == pytest.approx((unbounded + added) * 1e6, abs=1e3)
    assert case.checks[0].name.endswith("(NAFEMS target 50 MPa)")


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


#: NAFEMS FV16's plate: 10 m square, 0.05 m thick, E = 200 GPa, ν = 0.3, ρ = 8000 kg/m³, and the
#: benchmark's six frequencies (Hz).
FV16 = {"side": 10.0, "thickness": 0.05, "e": 200e9, "nu": 0.3, "rho": 8000.0}
FV16_NAFEMS = [0.421, 1.029, 2.582, 3.306, 3.753, 6.555]


def fv16_plate(terms: int = 28) -> list[float]:
    """The first six frequencies (Hz) of FV16's plate in thin plate theory, clamped along x = 0 and
    free elsewhere (reference.md): a Ritz sum of x² P(x) P(y), with the first ``terms`` Legendre
    polynomials P each way. The clamped edge's conditions hold in every term and the free edges'
    come out of the sum, so each frequency is an upper bound that falls as terms are added."""
    points, w = legendre.leggauss(2 * terms)
    x, w = (points + 1) / 2, w / 2  # on 0 to 1, in sides of the plate
    # P and its first two derivatives by x, a row per polynomial.
    p, dp, ddp = (
        2**k * np.array([legendre.legval(points, legendre.legder(r, k)) for r in np.eye(terms)])
        for k in range(3)
    )
    along = [x**2 * p, 2 * x * p + x**2 * dp, 2 * p + 4 * x * dp + x**2 * ddp]
    return _fv16_sum(along, [p, dp, ddp], w)


def fv16_beam_sum(along: int, across: int) -> list[float]:
    """The same six frequencies from the older sums the benchmark's values are: products of the
    first shapes of a vibrating beam, clamped and free along x and free at both ends across it
    (its two rigid motions first). They do not fit a plate's free edges."""
    points, w = legendre.leggauss(60)
    x, w = (points + 1) / 2, w / 2

    def shape(b: float, sign: int) -> list[np.ndarray]:
        """cosh bx - sign cos bx - s (sinh bx - sign sin bx) with its first two derivatives."""
        for _ in range(20):  # cos b cosh b = -sign, by Newton's method
            f = math.cos(b) + sign / math.cosh(b)
            b += f / (math.sin(b) + sign * math.tanh(b) / math.cosh(b))
        if sign > 0:
            s = (math.sinh(b) - math.sin(b)) / (math.cosh(b) + math.cos(b))
        else:
            s = (math.cosh(b) - math.cos(b)) / (math.sinh(b) - math.sin(b))
        ch, sh, c, si = np.cosh(b * x), np.sinh(b * x), np.cos(b * x), np.sin(b * x)
        return [
            ch - sign * c - s * (sh - sign * si),
            b * (sh + sign * si - s * (ch - sign * c)),
            b**2 * (ch + sign * c - s * (sh + sign * si)),
        ]

    clamped = [shape((n + 0.5) * math.pi, 1) for n in range(along)]
    free = [[x**0, 0 * x, 0 * x], [1 - 2 * x, 0 * x - 2, 0 * x]]
    free += [shape((n + 1.5) * math.pi, -1) for n in range(across - 2)]
    by_order = [[np.array([f[k] for f in fs]) for k in range(3)] for fs in (clamped, free)]
    return _fv16_sum(by_order[0], by_order[1], w)


def _fv16_sum(along: list[np.ndarray], across: list[np.ndarray], w: np.ndarray) -> list[float]:
    """The Ritz sum of every product of a shape along x and one across it: each list holds the
    shapes, their first and their second derivatives at the points the weights ``w`` belong to."""
    a, h, e, nu, rho = (FV16[k] for k in ("side", "thickness", "e", "nu", "rho"))

    def product(fx: int, gx: int, fy: int, gy: int) -> np.ndarray:
        """The integral over the plate of two terms' derivatives of those orders, for all terms."""
        return np.kron((along[fx] * w) @ along[gx].T, (across[fy] * w) @ across[gy].T)

    stiffness = (
        product(2, 2, 0, 0)
        + product(0, 0, 2, 2)
        + nu * (product(2, 0, 0, 2) + product(0, 2, 2, 0))
        + 2 * (1 - nu) * product(1, 1, 1, 1)
    )
    inverse = np.linalg.inv(np.linalg.cholesky(product(0, 0, 0, 0)))
    lambdas = np.sqrt(np.linalg.eigvalsh(inverse @ stiffness @ inverse.T)[:6])
    d = e * h**3 / (12 * (1 - nu**2))
    return [float(v) for v in lambdas / (2 * math.pi * a**2) * math.sqrt(d / (rho * h))]


def test_v59_references_are_the_converged_thin_plate_theory() -> None:
    case = load_case(CASES / TIER_B["V-59"])
    theory = fv16_plate()
    assert [c.mode for c in case.checks] == [1, 2, 3, 4, 5, 6]
    assert [c.reference for c in case.checks] == pytest.approx(theory, rel=2e-5)
    # Few terms give too much and more give less; from 24 to 28 the sum has settled.
    assert all(few > many for few, many in zip(fv16_plate(4), theory, strict=True))
    assert fv16_plate(24) == pytest.approx(theory, rel=1e-5)
    # The benchmark's own values are early Ritz sums, 0.4 to 1 percent above the theory, and
    # each check's name gives its mode's.
    # Modes 1 to 5 are Young's sum of 18 terms and the sixth Leissa's of 36, whose λ (reference.md)
    # come out again to every figure they gave.
    young, leissa = ([f / 0.12040619 for f in fv16_beam_sum(n, 6)] for n in (3, 6))
    assert [f"{v:.4g}" for v in young[:5]] == ["3.494", "8.547", "21.44", "27.46", "31.17"]
    assert f"{leissa[5]:.5g}" == "54.443"
    slow = [f / value - 1 for f, value in zip(fv16_beam_sum(10, 10), theory, strict=True)]
    assert all(0.0015 < s < 0.0045 for s in slow)  # 100 terms, 0.2 to 0.4 percent high
    for check, nafems, value in zip(case.checks, FV16_NAFEMS, theory, strict=True):
        assert f"(NAFEMS {nafems} Hz)" in check.name
        assert 0.004 < nafems / value - 1 < 0.01


def test_v45_formula_is_the_benchmark_field_and_gives_its_temperature_checks() -> None:
    """LE11's field is T = r + z in °C with r and z in metres; V-45 enters it in °F with x, y and
    z in millimetres (M21.14, ADR-293), so that the formula's conversions at both ends count."""
    case = load_case(CASES / TIER_B["V-45"])
    formula = case.spec["temperatureField"]["formula"]
    assert (formula["lengthUnit"], formula["unit"]) == ("mm", "°F")
    field = read(formula["expression"])

    def celsius(x: float, y: float, z: float) -> float:  # x, y, z in mm
        return to_si(field(x, y, z), "°F", "temperature") - 273.15

    for x, y, z in [(1000, 0, 0), (0, 1400, 0), (707.1, 707.1, 1790), (300, 400, 1234.5)]:
        assert celsius(x, y, z) == pytest.approx((math.hypot(x, y) + z) / 1000, abs=1e-12)
    for check in (c for c in case.checks if c.quantity == "temperature"):
        assert check.box is not None and check.box.lo == check.box.hi  # in metres
        x, y, z = (1000 * c for c in check.box.lo)
        assert check.reference == pytest.approx(celsius(x, y, z) + 273.15, abs=5e-5)
    assert case.spec["stressFreeTemperature"] == {"value": 273.15, "unit": "K"}
    (material,) = case.spec["materials"]
    assert to_si(material["youngsModulus"]["value"], "GPa", "pressure") == 210e9
    assert material["poissonsRatio"] == 0.3
    assert material["thermalExpansion"] == {"value": 2.3e-4, "unit": "1/°C"}
