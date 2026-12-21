# SPDX-License-Identifier: AGPL-3.0-or-later
"""Thermal conditions on hexahedra (M20.5b, ADR-217): a fixed temperature, a heat flux, a
convection and a radiation on 8-node faces, a heat generation in 20-node elements, and a
thermal stress analysis on them, each worked by hand: the solver input written for each face
(CalculiX face number, unit, sign) and the heat flows the result reader integrates for it, with
the rule CalculiX uses for the element (2 x 2 points on a C3D20R face, 3 x 3 on a C3D20 face,
e_c3d_th.f), and the deck snapshots of each condition.

The meshes are built by hand (tests/deck_meshes.py), since no mesher makes hexahedra before
M20.8a; worker/spikes/hex_check solves a slab and a hollow cylinder with CalculiX.
"""

import math
import os
from pathlib import Path

import pytest

from clearfea_worker.deck import EXCHANGE_SET, HEAT_SET, generate_deck
from clearfea_worker.deck.elements import HEX_CCX_FACE_NUMBER, HEX_FACE_NODES, Cells
from clearfea_worker.deck.generator import STEFAN_BOLTZMANN
from clearfea_worker.deck.loads import fixed_support_nodes
from clearfea_worker.meshing.volume import VolumeMesh
from clearfea_worker.results.heat import read_heat_flows
from clearfea_worker.spec.simulation_schema import SimulationSpec

from .deck_meshes import HEX_SIDES, hex_block
from .test_deck import heat_loads_spec, heat_spec, thermal_stress_spec

SNAPSHOTS = Path(__file__).resolve().parent / "snapshots" / "deck"

#: The block of most tests: 20 x 10 x 10 mm, two elements along x.
LX, LY, LZ = 0.02, 0.01, 0.01


def spec_of(data: dict) -> SimulationSpec:
    return SimulationSpec.model_validate(data)


def position(mesh: VolumeMesh, node: int) -> tuple[float, float, float]:
    p = mesh.positions
    return (p[3 * node], p[3 * node + 1], p[3 * node + 2])


def bulged(x: tuple[float, float, float]) -> tuple[float, float, float]:
    """The straight block with its x = LX side pushed out by up to 1 mm in the middle, as in
    test_deck_hex.py: element edges and faces curve."""
    y, z = x[1] / LY, x[2] / LZ
    return (x[0] + 0.001 * (x[0] / LX) * 4 * y * (1 - y) * 4 * z * (1 - z), x[1], x[2])


def with_loads(*loads: dict) -> dict:
    """heat_spec (steel, face 1 held at 100 °C) with ``loads`` in place of its second
    fixed temperature."""
    spec = heat_spec()
    spec["loads"] = [spec["loads"][0], *loads]
    return spec


def flux(faces: list[int], value: float = 20.0, unit: str = "kW/m²") -> dict:
    return {
        "id": "q",
        "type": "heat_flux",
        "name": "Heater",
        "faces": faces,
        "flux": {"value": value, "unit": unit},
    }


def film(faces: list[int], h: float = 50.0, ambient: float = 300.0) -> dict:
    return {
        "id": "h",
        "type": "convection",
        "name": "Air",
        "faces": faces,
        "coefficient": {"value": h, "unit": "W/(m²·K)"},
        "ambientTemperature": {"value": ambient, "unit": "K"},
    }


def radiation(faces: list[int], emissivity: float = 0.8, ambient: float = 300.0) -> dict:
    return {
        "id": "r",
        "type": "radiation",
        "name": "Sky",
        "faces": faces,
        "emissivity": emissivity,
        "ambientTemperature": {"value": ambient, "unit": "K"},
    }


def generation(value: float = 1000.0) -> dict:
    return {
        "id": "g",
        "type": "heat_generation",
        "name": "Coil",
        "bodies": [1],
        "power": {"value": value, "unit": "kW/m³"},
    }


def deck(data: dict, mesh: VolumeMesh, **options: object) -> str:
    return generate_deck(spec_of(data), mesh, **options)  # type: ignore[arg-type]


def dat_file(path: Path, temperatures: dict[int, float], flows: dict[int, float]) -> Path:
    """A .dat file as CalculiX prints it for the deck's node sets: the temperatures of the
    exchanging faces' nodes and the heat flows at the held nodes (0-based keys)."""
    lines: list[str] = []
    if temperatures:
        lines += ["", f" temperatures for set {EXCHANGE_SET} and time  0.1000000E+01", ""]
        lines += [f"{n + 1:10d}  {t:.7E}" for n, t in sorted(temperatures.items())]
    if flows:
        lines += ["", f" heat generation for set {HEAT_SET} and time  0.1000000E+01", ""]
        lines += [f"{n + 1:10d}  {q:.7E}" for n, q in sorted(flows.items())]
    path.write_text("\n".join([*lines, ""]))
    return path


def linear(mesh: VolumeMesh, t0: float, gradient: float) -> list[float]:
    """A temperature at each node that rises along x: t0 + gradient x."""
    return [t0 + gradient * position(mesh, n)[0] for n in range(mesh.node_count)]


# --- The solver input: each condition on each side, with the side's CalculiX face number ---


def test_every_face_load_names_the_calculix_face_of_each_side() -> None:
    """A heat flux, a convection and a radiation on each side of a one-element block are
    written on the element with the face number CalculiX gives that side (the face numbers
    test_deck_hex.py checks against the CalculiX manual for a pressure), in SI, with the flux
    into the body positive (*DFLUX Sn), the film's sink temperature and coefficient (*FILM Fn)
    and the emissivity (*RADIATE Rn)."""
    mesh = hex_block((1, 1, 1))
    expected = {1: 6, 2: 4, 3: 3, 4: 5, 5: 1, 6: 2}
    for tag, (_, _, local) in HEX_SIDES.items():
        assert HEX_CCX_FACE_NUMBER[local] == expected[tag]
        free = tag % 6 + 1
        spec = heat_spec()
        spec["loads"] = [
            spec["loads"][0] | {"faces": [free]},
            flux([tag], 0.02, "W/mm²"),
            film([tag], 5, 20) | {"ambientTemperature": {"value": 20, "unit": "°C"}},
            radiation([tag], 0.25, 400),
        ]
        lines = deck(spec, mesh).splitlines()
        n = expected[tag]
        assert lines[lines.index("*DFLUX") + 1] == f"1, S{n}, 20000.0"
        assert lines[lines.index("*FILM") + 1] == f"1, F{n}, 293.15, 5.0"
        assert lines[lines.index("*RADIATE") + 1] == f"1, R{n}, 400.0, 0.25"


def test_a_fixed_temperature_holds_the_corners_and_mid_edge_nodes_of_its_faces() -> None:
    """On a 2 x 2 x 2 block a side is four 8-node faces: 21 nodes (a 5 x 5 grid without the
    four face centres, which a 20-node element does not have), held at the temperature in
    kelvin on degree of freedom 11."""
    mesh = hex_block((2, 2, 2))
    text = deck(heat_spec(), mesh)
    held = fixed_support_nodes(mesh, [1])
    assert len(held) == 21
    assert {position(mesh, n)[0] for n in held} == {0.0}
    lines = text.splitlines()
    start = lines.index("*NSET, NSET=T1") + 1
    written = []
    for line in lines[start:]:
        if line.startswith("*"):
            break
        written += [int(x) for x in line.split(",") if x.strip()]
    assert written == [n + 1 for n in held]
    assert "T1, 11, 11, 373.15" in lines


def test_heat_generation_is_written_on_the_hexahedral_bodys_element_set() -> None:
    text = deck(with_loads(generation()), hex_block())
    assert "*ELEMENT, TYPE=C3D20R, ELSET=B1" in text
    lines = text.splitlines()
    assert lines[lines.index("*DFLUX") + 1] == "B1, BF, 1000000.0"


def test_full_integration_writes_c3d20_in_a_thermal_deck() -> None:
    text = deck(heat_loads_spec(), hex_block(), full_integration_bodies={1})
    assert "*ELEMENT, TYPE=C3D20, ELSET=B1" in text
    assert "C3D20R" not in text


def test_a_thermal_stress_deck_on_hexahedra_has_both_steps_on_the_same_elements() -> None:
    """The heat transfer step, then the static step on its temperatures, on one C3D20R
    element set; the nodes start at the stress-free temperature, 68 °F."""
    text = deck(thermal_stress_spec(), hex_block())
    assert text.count("*ELEMENT, TYPE=C3D20R, ELSET=B1") == 1
    assert "*INITIAL CONDITIONS, TYPE=TEMPERATURE \nNALL, 293.15" in text
    steps = [x for x in text.splitlines() if x.startswith(("*HEAT TRANSFER", "*STATIC"))]
    assert [x.split(",")[0] for x in steps] == ["*HEAT TRANSFER", "*STATIC"]


# --- The heat flows the result reader integrates on 8-node faces ---


@pytest.mark.parametrize("full", [frozenset(), frozenset({1})])
def test_a_heat_flux_gives_corners_minus_a_twelfth_and_mid_edge_nodes_a_third(
    tmp_path: Path, full: frozenset
) -> None:
    """A uniform flux q into a flat 8-node face of area A is q A, of which each corner takes
    -1/12 and each mid-edge node 1/3 (the shares of a uniform traction, SPEC 4.10 item 2),
    with either rule. No fixed temperature here: the flux's own flow needs no solver output."""
    mesh = hex_block((2, 1, 1))
    q = 20000.0
    spec = spec_of(heat_spec() | {"loads": [flux([2])]})
    temperature = [300.0] * mesh.node_count
    (flow,) = read_heat_flows(spec, mesh, temperature, dat_file(tmp_path / "a.dat", {}, {}), full)
    area = LY * LZ
    assert flow.heat == pytest.approx(q * area, rel=1e-13)
    ((e, local),) = mesh.faces[2]
    face = [Cells(mesh).nodes(e)[k] for k in HEX_FACE_NODES[local]]
    assert sorted(flow.nodal) == sorted(face)
    for k, node in enumerate(face):
        share = -1 / 12 if k < 4 else 1 / 3
        assert flow.nodal[node] == pytest.approx(q * area * share, rel=1e-12)


def test_a_fixed_temperatures_heat_flow_takes_out_a_flux_on_its_edge(tmp_path: Path) -> None:
    """Face 1 (x = 0) held, a flux q into face 3 (y = 0), which shares the edge x = y = 0
    with it. CalculiX's RFL at the held nodes holds the flux applied there: on the first
    element's face of area A_e, its two corners on that edge -q A_e / 12 each and the
    mid-edge node q A_e / 3, q A_e / 6 in all, which the reader takes back out."""
    mesh = hex_block((2, 1, 1))
    q = 20000.0
    spec = spec_of(with_loads(flux([3])))
    held = fixed_support_nodes(mesh, [1])
    rfl = {n: 0.5 + 0.01 * k for k, n in enumerate(held)}
    dat = dat_file(tmp_path / "a.dat", {}, rfl)
    fixed, heated = read_heat_flows(spec, mesh, [373.15] * mesh.node_count, dat)
    a_e = (LX / 2) * LZ
    assert heated.heat == pytest.approx(q * LX * LZ, rel=1e-13)
    assert fixed.heat == pytest.approx(sum(rfl.values()) - q * a_e / 6, rel=1e-12)
    assert sorted(fixed.nodal) == held


@pytest.mark.parametrize("full", [frozenset(), frozenset({1})])
def test_a_convection_integrates_a_temperature_that_varies_over_the_face(
    tmp_path: Path, full: frozenset
) -> None:
    """Convection h to T_amb from the top side (z = LZ) of a block whose temperature rises
    along x as T0 + g x: h LY (T_amb LX - T0 LX - g LX² / 2), exactly with either rule (the
    integrand is linear). The reader takes the face's temperatures from the .dat file's seven
    digits where it prints them (here a degree off the .frd's, to show which it uses)."""
    mesh = hex_block((2, 1, 1))
    h, ambient, t0, g = 50.0, 300.0, 350.0, 2000.0
    spec = spec_of(with_loads(film([6], h, ambient)))
    precise = linear(mesh, t0, g)
    face = sorted(fixed_support_nodes(mesh, [6]))
    temperature = [t + (1.0 if n in face else 0.0) for n, t in enumerate(precise)]
    held = fixed_support_nodes(mesh, [1])
    dat = dat_file(tmp_path / "a.dat", {n: precise[n] for n in face}, {n: 0.0 for n in held})
    _, convected = read_heat_flows(spec, mesh, temperature, dat, full)
    want = h * LY * (ambient * LX - t0 * LX - g * LX**2 / 2)
    assert convected.heat == pytest.approx(want, rel=1e-12)
    assert sum(convected.nodal.values()) == pytest.approx(want, rel=1e-12)
    assert convected.gross == pytest.approx(abs(want), rel=1e-12)  # one sign everywhere


def _two_point(f: object, a: float, b: float) -> float:
    """Gauss's two-point rule for the integral of f over [a, b]."""
    m, d = (a + b) / 2, (b - a) / (2 * math.sqrt(3))
    return (b - a) / 2 * (f(m - d) + f(m + d))  # type: ignore[operator]


def test_a_radiation_is_integrated_with_the_rule_of_the_element(tmp_path: Path) -> None:
    """Radiation from the top side of the block, whose temperature rises along x: the
    integrand e sigma (T_amb⁴ - T⁴) is of degree four along x. C3D20's 3 x 3 rule integrates
    it exactly, ((T0 + g LX)⁵ - T0⁵) / (5 g) for the T⁴ part; C3D20R's 2 x 2 rule gives what
    two Gauss points per element give, worked here element by element. The two differ, which
    shows the reader takes the element's own rule, as CalculiX does."""
    mesh = hex_block((2, 1, 1))
    e, ambient, t0, g = 0.8, 300.0, 400.0, 20000.0
    spec = spec_of(with_loads(radiation([6], e, ambient)))
    temperature = linear(mesh, t0, g)
    face = fixed_support_nodes(mesh, [6])
    held = fixed_support_nodes(mesh, [1])
    dat = dat_file(tmp_path / "a.dat", {n: temperature[n] for n in face}, {n: 0.0 for n in held})
    sigma = STEFAN_BOLTZMANN
    exact_t4 = ((t0 + g * LX) ** 5 - t0**5) / (5 * g)
    full = e * sigma * LY * (ambient**4 * LX - exact_t4)
    _, got = read_heat_flows(spec, mesh, temperature, dat, {1})
    assert got.heat == pytest.approx(full, rel=1e-12)

    def t4(x: float) -> float:
        return (t0 + g * x) ** 4

    reduced_t4 = _two_point(t4, 0.0, LX / 2) + _two_point(t4, LX / 2, LX)
    reduced = e * sigma * LY * (ambient**4 * LX - reduced_t4)
    _, got = read_heat_flows(spec, mesh, temperature, dat, frozenset())
    assert got.heat == pytest.approx(reduced, rel=1e-12)
    assert abs(reduced - full) > 1e-6 * abs(full)


def test_a_heat_generation_is_its_power_times_the_volume_of_the_hexahedra(tmp_path: Path) -> None:
    mesh = hex_block((2, 2, 1))
    spec = spec_of(with_loads(generation()))
    held = fixed_support_nodes(mesh, [1])
    dat = dat_file(tmp_path / "a.dat", {}, {n: 0.0 for n in held})
    for full in (frozenset(), frozenset({1})):
        _, generated = read_heat_flows(spec, mesh, [300.0] * mesh.node_count, dat, full)
        assert generated.heat == pytest.approx(1e6 * LX * LY * LZ, rel=1e-12)


def test_the_two_rules_differ_on_a_curved_face_and_agree_on_a_flat_one(tmp_path: Path) -> None:
    """A uniform flux on the bulged side: its flow is q times the face's area as each rule
    measures it, which differ on the curved face and agree on the flat one."""
    q = 20000.0
    spec = spec_of(with_loads(flux([2, 6])))
    for mesh, differ in ((hex_block((2, 2, 2), place=bulged), True), (hex_block((2, 2, 2)), False)):
        held = fixed_support_nodes(mesh, [1])
        dat = dat_file(tmp_path / "a.dat", {}, {n: 0.0 for n in held})
        temperature = [300.0] * mesh.node_count
        _, reduced = read_heat_flows(spec, mesh, temperature, dat, frozenset())
        _, full = read_heat_flows(spec, mesh, temperature, dat, {1})
        flat = q * (LY * LZ + LX * LY)
        assert reduced.heat > flat * (1 + 1e-4) if differ else reduced.heat == pytest.approx(flat)
        gap = abs(reduced.heat - full.heat) / flat
        assert (gap > 1e-9) if differ else (gap < 1e-14)


# --- Snapshots: each thermal condition on hexahedron faces ---


def fixed_hex() -> dict:
    """heat_spec: face 1 (x = 0) held at 100 °C and face 3 (y = 0) at 373.15 K, the same
    temperature, so the edge they share is held once."""
    return heat_spec()


def flux_hex() -> dict:
    loads = heat_loads_spec()["loads"]
    return with_loads(loads[1], loads[2])


def convection_hex() -> dict:
    return with_loads(heat_loads_spec()["loads"][3])


def radiation_hex() -> dict:
    return with_loads(heat_loads_spec()["loads"][4])


def generation_hex() -> dict:
    return with_loads(heat_loads_spec()["loads"][5])


HEX_HEAT_SNAPSHOTS = {
    "hex-fixed-temperature-c3d20r": (fixed_hex, lambda: hex_block(), {}),
    "hex-heat-flux-c3d20r": (flux_hex, lambda: hex_block(), {}),
    "hex-convection-c3d20r": (convection_hex, lambda: hex_block(), {}),
    "hex-radiation-c3d20r": (radiation_hex, lambda: hex_block(), {}),
    "hex-heat-generation-c3d20r": (generation_hex, lambda: hex_block(), {}),
    "hex-heat-loads-c3d20": (
        heat_loads_spec,
        lambda: hex_block(),
        {"full_integration_bodies": {1}},
    ),
    "hex-heat-loads-curved-c3d20r": (
        heat_loads_spec,
        lambda: hex_block((2, 2, 2), place=bulged),
        {},
    ),
    "hex-thermal-stress-c3d20r": (thermal_stress_spec, lambda: hex_block(), {}),
}


@pytest.mark.parametrize("name", sorted(HEX_HEAT_SNAPSHOTS))
def test_hex_thermal_deck_matches_snapshot(name: str) -> None:
    make_spec, make_mesh, options = HEX_HEAT_SNAPSHOTS[name]
    text = deck(make_spec(), make_mesh(), **options)
    path = SNAPSHOTS / f"{name}.inp"
    if not path.exists():
        if os.environ.get("CLEARFEA_WRITE_SNAPSHOTS") == "1":
            path.write_text(text)
        pytest.fail(f"No snapshot {path.name}. Review the deck, then commit it as the snapshot.")
    assert text == path.read_text()
