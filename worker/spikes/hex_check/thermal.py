# SPDX-License-Identifier: AGPL-3.0-or-later
"""M20.5b's part of the hex check (ADR-217): thermal conditions on 20-node hexahedra, solved by
CalculiX and compared with closed forms at every node. The cases of SPEC 19.5's "Hex, thermal"
row on hand-built meshes, as C3D20R and C3D20: the thermal slab (a fixed temperature and a
convection, a heat flux and a radiation, a heat generation between two fixed temperatures) and
the hollow cylinder with convection inside and out (and a fixed bore with convection outside);
a thermal stress bar on a linear temperature; and the heat flows the result reader integrates
on 8-node faces, against the closed form and against the heat balance of what CalculiX solved.

The meshes are built by hand (tests/deck_meshes.py), since no mesher makes hexahedra before
M20.8a: the slab is the distorted block of check.py's patch test where its profile is linear,
the cylinder a 30° sector of a tube whose every node, corner and mid-edge, lies on its circle.
"""

import math
from collections.abc import Callable
from pathlib import Path

from clearfea_worker.deck import generate_deck
from clearfea_worker.deck.generator import STEFAN_BOLTZMANN
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.results import read_results
from clearfea_worker.results.heat import heat_balance, read_heat_flows
from clearfea_worker.spec.simulation_schema import SimulationSpec
from tests.deck_meshes import hex_block

Solve = Callable[[str, Path, str], Path]
Row = Callable[[str, str, str, bool], None]

#: Steel: conductivity (W/(m·K)), Young's modulus, Poisson's ratio, expansion (1/K).
K, E, NU, ALPHA = 50.0, 200e9, 0.3, 12e-6
INTEGRATION = {"C3D20R": frozenset(), "C3D20": frozenset({1})}


def q(value: float, unit: str) -> dict:
    return {"value": value, "unit": unit}


def spec(loads: list[dict], **more: object) -> SimulationSpec:
    data: dict = {
        "version": 1,
        "analysis": "steady_thermal",
        "geometryId": "00000000-0000-4000-8000-000000000005",
        "bodies": [{"tag": 1, "material": "steel"}],
        "materials": [
            {
                "id": "steel",
                "name": "Steel",
                "model": "isotropic_elastic",
                "youngsModulus": q(E, "Pa"),
                "poissonsRatio": NU,
                "thermalConductivity": q(K, "W/(m·K)"),
                "thermalExpansion": q(ALPHA, "1/K"),
            }
        ],
        "supports": [],
        "loads": loads,
        "mesh": {"size": q(5, "mm")},
    }
    data.update(more)
    return SimulationSpec.model_validate(data)


def fixed(lid: str, faces: list[int], kelvin: float) -> dict:
    return {
        "id": lid,
        "type": "fixed_temperature",
        "name": lid,
        "faces": faces,
        "temperature": q(kelvin, "K"),
    }


def film(lid: str, faces: list[int], h: float, ambient: float) -> dict:
    return {
        "id": lid,
        "type": "convection",
        "name": lid,
        "faces": faces,
        "coefficient": q(h, "W/(m²·K)"),
        "ambientTemperature": q(ambient, "K"),
    }


def nodal(base: Path, block: str) -> dict[int, list[float]]:
    """A nodal block of the .frd file (" -4  NDTEMP", " -4  DISP"), 0-based node -> values."""
    out: dict[int, list[float]] = {}
    inside = False
    for line in base.with_suffix(".frd").read_text().splitlines():
        if line.startswith(f" -4  {block}"):
            inside = True
        elif inside and line.startswith(" -3"):
            break
        elif inside and line.startswith(" -1"):
            values = line[13:]
            out[int(line[3:13]) - 1] = [
                float(values[12 * k : 12 * k + 12]) for k in range(len(values) // 12)
            ]
    return out


def worst_temperature(
    mesh: VolumeMesh, base: Path, exact: Callable[[tuple[float, float, float]], float]
) -> float:
    """The largest difference (K) between the solved and the exact temperature at a node."""
    t = nodal(base, "NDTEMP")
    p = mesh.positions
    return max(
        abs(t[n][0] - exact((p[3 * n], p[3 * n + 1], p[3 * n + 2]))) for n in range(mesh.node_count)
    )


def flows_of(
    model: SimulationSpec, mesh: VolumeMesh, base: Path, full: frozenset
) -> tuple[dict[str, float], float]:
    """Each load's heat flow (W) as the result reader works it out for the element written,
    and the heat balance's ratio."""
    temperature = [v[0] for _, v in sorted(nodal(base, "NDTEMP").items())]
    flows = read_heat_flows(model, mesh, temperature, base.with_suffix(".dat"), full)
    ids = [x.id for x in model.loads]
    ratio = heat_balance(flows, 0.0)["ratio"]
    return dict(zip(ids, (f.heat for f in flows), strict=True)), ratio


def slab_mesh() -> VolumeMesh:
    """check.py's distorted 2 x 2 x 2 block (20 x 10 x 10 mm): every element a different shape,
    with straight edges, so a temperature linear in x is in its space."""
    from check import distorted

    return distorted(hex_block((2, 2, 2)))


LX, LY, LZ = 0.02, 0.01, 0.01


def slab_convection(work: Path, solve: Solve, row: Row) -> None:
    """The thermal slab: x = 0 held at T1, convection h to T_amb from x = LX, every other side
    insulated. q = (T1 - T_amb) / (1/h + L/k) crosses it and T(x) = T1 - q x / k."""
    t1, h, ambient = 400.0, 500.0, 300.0
    flux = (t1 - ambient) / (1 / h + LX / K)
    mesh = slab_mesh()
    model = spec([fixed("hot", [1], t1), film("air", [2], h, ambient)])
    for element, full in INTEGRATION.items():
        base = solve(
            generate_deck(model, mesh, full_integration_bodies=full), work, f"slab-film-{element}"
        )
        worst = worst_temperature(mesh, base, lambda x: t1 - flux * x[0] / K)
        row(
            f"thermal slab, fixed and convection, {element}: temperature at every node",
            f"worst {worst:.1e} K of a {t1 - ambient:.0f} K drop",
            "< 2e-5 of the drop (the .frd's digits)",
            worst < 2e-5 * (t1 - ambient),
        )
        flows, ratio = flows_of(model, mesh, base, full)
        want = flux * LY * LZ
        gap = max(abs(flows["hot"] - want), abs(flows["air"] + want)) / want
        row(
            f"thermal slab, fixed and convection, {element}: heat flows",
            f"{flows['hot']:.6g} W in, {flows['air']:.6g} W out; balance {ratio:.1e}",
            f"±{want:.6g} W within 1e-5, balance < 1e-6",
            gap < 1e-5 and ratio < 1e-6,
        )


def slab_radiation(work: Path, solve: Solve, row: Row) -> None:
    """A heat flux q0 into x = 0, radiation with emissivity e to T_amb from x = LX: the
    radiating face settles at Ts with e sigma (Ts⁴ - T_amb⁴) = q0, and T(x) = Ts + q0 (LX - x)/k.
    Radiation makes the step nonlinear: CalculiX iterates to its own tolerance."""
    q0, e, ambient = 20000.0, 0.8, 300.0
    ts = (q0 / (e * STEFAN_BOLTZMANN) + ambient**4) ** 0.25
    mesh = slab_mesh()
    loads = [
        {
            "id": "heater",
            "type": "heat_flux",
            "name": "heater",
            "faces": [1],
            "flux": q(q0, "W/m²"),
        },
        {
            "id": "sky",
            "type": "radiation",
            "name": "sky",
            "faces": [2],
            "emissivity": e,
            "ambientTemperature": q(ambient, "K"),
        },
    ]
    model = spec(loads)
    for element, full in INTEGRATION.items():
        base = solve(
            generate_deck(model, mesh, full_integration_bodies=full), work, f"slab-sky-{element}"
        )
        worst = worst_temperature(mesh, base, lambda x: ts + q0 * (LX - x[0]) / K)
        rise = ts - ambient
        row(
            f"thermal slab, heat flux and radiation, {element}: temperature at every node",
            f"worst {worst:.1e} K, radiating face at {ts:.2f} K",
            f"< 1e-4 of its {rise:.0f} K above ambient",
            worst < 1e-4 * rise,
        )
        flows, ratio = flows_of(model, mesh, base, full)
        want = q0 * LY * LZ
        gap = max(abs(flows["heater"] - want), abs(flows["sky"] + want)) / want
        row(
            f"thermal slab, heat flux and radiation, {element}: heat flows",
            f"{flows['heater']:.6g} W in, {flows['sky']:.6g} W out; balance {ratio:.1e}",
            f"±{want:.6g} W within 1e-4",
            gap < 1e-4,
        )


def slab_generation(work: Path, solve: Solve, row: Row) -> None:
    """Heat generated at g W/m³ in a straight slab held at T0 on both ends: T(x) = T0 +
    g x (L - x) / (2 k), a quadratic, which 20-node elements hold exactly; each end takes half
    of g V."""
    t0, g = 300.0, 5e7
    mesh = hex_block((2, 1, 1))
    generated = {
        "id": "coil",
        "type": "heat_generation",
        "name": "coil",
        "bodies": [1],
        "power": q(g, "W/m³"),
    }
    model = spec([fixed("left", [1], t0), fixed("right", [2], t0), generated])
    rise = g * LX**2 / (8 * K)
    for element, full in INTEGRATION.items():
        base = solve(
            generate_deck(model, mesh, full_integration_bodies=full), work, f"slab-coil-{element}"
        )
        worst = worst_temperature(mesh, base, lambda x: t0 + g * x[0] * (LX - x[0]) / (2 * K))
        row(
            f"thermal slab, heat generation, {element}: temperature at every node",
            f"worst {worst:.1e} K of a {rise:.1f} K rise",
            "< 2e-5 of the rise",
            worst < 2e-5 * rise,
        )
        flows, ratio = flows_of(model, mesh, base, full)
        total = g * LX * LY * LZ
        gap = (
            max(
                abs(flows["coil"] - total),
                abs(flows["left"] + total / 2),
                abs(flows["right"] + total / 2),
            )
            / total
        )
        row(
            f"thermal slab, heat generation, {element}: heat flows",
            f"{flows['coil']:.6g} W made, ends {flows['left']:.6g} and {flows['right']:.6g} W; "
            f"balance {ratio:.1e}",
            f"{total:.6g} W, half out of each end, within 1e-6",
            gap < 1e-6 and ratio < 1e-6,
        )


#: The tube: bore A, outside B (m), a sector of SECTOR radians, HEIGHT tall.
A, B, SECTOR, HEIGHT = 0.05, 0.08, math.radians(30), 0.01


def tube(divisions: tuple[int, int]) -> VolumeMesh:
    """A sector of the tube in 20-node hexahedra: hex_block's unit box taken to radius (x),
    angle (y) and height (z), every node on its circle. Face 1 is the bore, 2 the outside, 3 and
    4 the cut planes, 5 and 6 the ends."""

    def place(x: tuple[float, float, float]) -> tuple[float, float, float]:
        r = A + (B - A) * x[0]
        angle = SECTOR * x[1]
        return (r * math.cos(angle), r * math.sin(angle), x[2] * HEIGHT)

    return hex_block((divisions[0], divisions[1], 1), size=(1.0, 1.0, 1.0), place=place)


def radius(x: tuple[float, float, float]) -> float:
    return math.hypot(x[0], x[1])


def cylinder(work: Path, solve: Solve, row: Row) -> None:
    """The hollow cylinder with convection: hot fluid at T_h in the bore (h_i), cool air at T_c
    outside (h_o). Per unit length Q' = 2 pi (T_h - T_c) / (1/(a h_i) + ln(b/a)/k + 1/(b h_o)),
    T(r) = T_h - Q'/(2 pi) (1/(a h_i) + ln(r/a)/k); the sector carries Q' SECTOR/(2 pi) HEIGHT.
    The cut planes and the ends are insulated, as symmetry asks. Then the bore held at the
    temperature the first case gives it, with the same air outside."""
    th, hi, tc, ho = 450.0, 1000.0, 300.0, 50.0
    resistance = 1 / (A * hi) + math.log(B / A) / K + 1 / (B * ho)
    per_length = 2 * math.pi * (th - tc) / resistance
    share = per_length * SECTOR / (2 * math.pi) * HEIGHT

    def exact(x: tuple[float, float, float]) -> float:
        return th - per_length / (2 * math.pi) * (1 / (A * hi) + math.log(radius(x) / A) / K)

    bore = exact((A, 0.0, 0.0))
    mesh = tube((4, 2))
    cases = {
        "convection inside and out": (
            spec([film("hot", [1], hi, th), film("air", [2], ho, tc)]),
            "hot",
        ),
        "fixed bore, convection outside": (
            spec([fixed("hot", [1], bore), film("air", [2], ho, tc)]),
            "hot",
        ),
    }
    for name, (model, inner) in cases.items():
        for element, full in INTEGRATION.items():
            label = f"cylinder-{'film' if 'inside' in name else 'bore'}-{element}"
            base = solve(generate_deck(model, mesh, full_integration_bodies=full), work, label)
            worst = worst_temperature(mesh, base, exact)
            row(
                f"hollow cylinder, {name}, {element}: temperature at every node",
                f"worst {worst:.2e} K of the wall's {exact((A, 0, 0)) - exact((B, 0, 0)):.2f} K "
                f"and the {th - tc:.0f} K overall",
                "< 0.5 % of the overall drop (Tier A)",
                worst < 0.005 * (th - tc),
            )
            flows, ratio = flows_of(model, mesh, base, full)
            gap = max(abs(flows[inner] - share), abs(flows["air"] + share)) / share
            # The bore's convection is integrated at the temperatures the .dat file prints to
            # seven digits, which leave about 3e-6 of its heat; a held bore's heat comes from
            # CalculiX's own nodal heat flows, so its balance shows the outside's rule alone.
            limit = 1e-5 if "inside" in name else 1e-6
            row(
                f"hollow cylinder, {name}, {element}: heat flows",
                f"{flows[inner]:.6g} W in, {flows['air']:.6g} W out; balance {ratio:.1e}",
                f"±{share:.6g} W within 0.5 %, balance < {limit:.0e}",
                gap < 0.005 and ratio < limit,
            )
            if "inside" not in name:
                other = frozenset() if full else frozenset({1})
                _, miss = flows_of(model, mesh, base, other)
                row(
                    f"hollow cylinder, {name}, {element}: the other element's rule on the "
                    "curved outside",
                    f"balance {miss:.1e}",
                    "> 1e-6: the check tells the two rules apart",
                    miss > 1e-6,
                )


def thermal_stress(work: Path, solve: Solve, row: Row) -> None:
    """A thermal stress bar on hexahedra: x = 0 held at T0, x = LX at T1, stress-free at Tref,
    on frictionless supports on x = 0 and the four long sides, the far end free. Then
    εyy = εzz = 0 and σxx = 0: σyy = σzz = -E α (T - Tref) / (1 - ν) and
    u_x = α (1 + ν)/(1 - ν) ∫ (T - Tref) dx, at every node, for a temperature linear in x."""
    t0, t1, ref = 400.0, 320.0, 300.0
    mesh = hex_block((2, 2, 2))
    model = spec(
        [fixed("hot", [1], t0), fixed("cold", [2], t1)],
        analysis="thermal_stress",
        stressFreeTemperature=q(ref, "K"),
        supports=[
            {"id": f"s{f}", "type": "frictionless", "name": f"s{f}", "faces": [f]}
            for f in (1, 3, 4, 5, 6)
        ],
    )
    g = (t1 - t0) / LX
    grow = ALPHA * (1 + NU) / (1 - NU)
    for element, full in INTEGRATION.items():
        base = solve(
            generate_deck(model, mesh, full_integration_bodies=full), work, f"bar-{element}"
        )
        u = nodal(base, "DISP")
        s = nodal(base, "STRESS")
        p = mesh.positions
        worst_u, worst_s = 0.0, 0.0
        for n in range(mesh.node_count):
            x = p[3 * n]
            want_u = grow * ((t0 - ref) * x + g * x * x / 2)
            worst_u = max(worst_u, abs(u[n][0] - want_u), abs(u[n][1]), abs(u[n][2]))
            side = -E * ALPHA * (t0 + g * x - ref) / (1 - NU)
            stress = s[n]
            worst_s = max(
                worst_s,
                abs(stress[0]),
                abs(stress[1] - side),
                abs(stress[2] - side),
                *(abs(c) for c in stress[3:6]),
            )
        scale_u = grow * (t0 - ref) * LX
        scale_s = E * ALPHA * (t0 - ref) / (1 - NU)
        row(
            f"thermal stress bar, {element}: displacement at every node",
            f"worst {worst_u / scale_u:.1e} of the end's growth",
            "< 1e-5",
            worst_u < 1e-5 * scale_u,
        )
        row(
            f"thermal stress bar, {element}: stress at every node",
            f"worst {worst_s / scale_s:.1e} of the largest stress",
            "< 1e-4, as the patch test",
            worst_s < 1e-4 * scale_s,
        )
    base = work / "bar-C3D20R"
    _, result = read_results(
        model, mesh, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
    )
    flows = {f.load_id: f.heat for f in result.heat_flows or []}
    want = K * (t0 - t1) / LX * LY * LZ
    gap = max(abs(flows["hot"] - want), abs(flows["cold"] + want)) / want
    row(
        "reader: thermal stress bar, C3D20R: heat flows and reactions",
        f"{flows['hot']:.6g} W in, {flows['cold']:.6g} W out; force balance "
        f"{result.balance.force_ratio:.1e}",
        f"±{want:.6g} W within 1e-5",
        gap < 1e-5,
    )


def reader(work: Path, solve: Solve, row: Row) -> None:
    """The whole result reader on the C3D20R cylinder with convection: its summary's heat
    flows and balance, and the temperature range against the closed form's bore and outside."""
    th, hi, tc, ho = 450.0, 1000.0, 300.0, 50.0
    mesh = tube((4, 2))
    model = spec([film("hot", [1], hi, th), film("air", [2], ho, tc)])
    base = solve(generate_deck(model, mesh), work, "reader-cylinder")
    fields, result = read_results(
        model, mesh, base.with_suffix(".frd"), base.with_suffix(".dat"), "2.21"
    )
    resistance = 1 / (A * hi) + math.log(B / A) / K + 1 / (B * ho)
    per_length = 2 * math.pi * (th - tc) / resistance
    hot = th - per_length / (2 * math.pi) / (A * hi)
    cold = tc + per_length / (2 * math.pi) / (B * ho)
    temperature = result.temperature
    assert temperature is not None
    gap = max(abs(temperature.max.value - hot), abs(temperature.min.value - cold))
    row(
        "reader: hollow cylinder's temperature range",
        f"{temperature.min.value:.3f} to {temperature.max.value:.3f} K",
        f"{cold:.3f} to {hot:.3f} K within 0.5 % of the drop",
        gap < 0.005 * (th - tc),
    )
    balance = result.heat_balance
    assert balance is not None
    row(
        "reader: hollow cylinder's heat balance",
        f"in {balance.heat_in:.6g} W, out {balance.heat_out:.6g} W, ratio {balance.ratio:.1e}",
        "< 1e-5",
        balance.ratio < 1e-5,
    )
    del fields


CHECKS = (slab_convection, slab_radiation, slab_generation, cylinder, thermal_stress, reader)
