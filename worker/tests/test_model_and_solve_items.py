# SPDX-License-Identifier: AGPL-3.0-or-later
"""The Model and Solve items of M21.9 (ADR-312) in the deck generator and the result reader: a
symmetry plane, an acceleration, a heat flow, perfectly insulated faces, a force on edges or
vertices, suppressed items, the output requests and the frequency range. No solver runs: V-53
solves a heat flow and V-54 a force on an edge and on vertices, and the frequency range's
behaviour was checked with ccx 2.21 (the .dat text below is what it wrote)."""

import math
import re
from pathlib import Path

import pytest

from clearfea_worker.deck import DeckError, generate_deck, solved_setup, support_set_names
from clearfea_worker.deck.applied import applied_nodal_loads, load_resultants
from clearfea_worker.deck.common import Outputs, outputs
from clearfea_worker.deck.coordinates import GLOBAL
from clearfea_worker.deck.elements import hourglass_warnings
from clearfea_worker.deck.loads import pressure_faces
from clearfea_worker.deck.loads.body import body_loads
from clearfea_worker.deck.loads.force import force_nodal_loads, vertex_nodes
from clearfea_worker.deck.loads.heat import element_face_fluxes, face_load_area
from clearfea_worker.deck.loads.line import edge_node_weights
from clearfea_worker.results import read_eigenvalues, read_fields, read_results
from clearfea_worker.results.heat import _face_flows
from clearfea_worker.results.modal import NoModesInRange
from clearfea_worker.results.summary import _eigenvalues, summarize_modal
from clearfea_worker.spec.simulation_schema import ForceLoad, SimulationSpec

from .deck_meshes import hex_block, two_tets
from .test_deck import fixture_spec, heat_spec

SOLVE = Path(__file__).resolve().parent / "fixtures" / "solve"

#: Edge of the cube two_tets is drawn in, in metres.
A = 0.01


def spec_of(data: dict) -> SimulationSpec:
    return SimulationSpec.model_validate(data)


def with_loads(loads: list[dict], supports: list[dict] | None = None, **extra) -> SimulationSpec:  # type: ignore[no-untyped-def]
    spec = fixture_spec()
    spec["loads"] = loads
    if supports is not None:
        spec["supports"] = supports
    return spec_of(spec | extra)


def force(scope: dict, f: tuple[float, float, float], unit: str = "N") -> dict:
    return {
        "id": "f",
        "type": "force",
        "name": "Point force",
        "faces": [],
        "x": {"value": f[0], "unit": unit},
        "y": {"value": f[1], "unit": unit},
        "z": {"value": f[2], "unit": unit},
    } | scope


def point(x: float, y: float, z: float, unit: str = "mm") -> dict:
    return {axis: {"value": v, "unit": unit} for axis, v in zip("xyz", (x, y, z), strict=True)}


# A symmetry plane ---------------------------------------------------------------------------


def test_a_symmetry_plane_is_written_exactly_as_a_frictionless_support() -> None:
    plane = {"id": "s", "name": "Mid-plane", "faces": [2]}
    fixed = fixture_spec()["supports"]
    as_symmetry = generate_deck(
        with_loads(fixture_spec()["loads"], [*fixed, plane | {"type": "symmetry"}]),
        two_tets(order=2),
    )
    as_frictionless = generate_deck(
        with_loads(fixture_spec()["loads"], [*fixed, plane | {"type": "frictionless"}]),
        two_tets(order=2),
    )
    assert '** Symmetry s "Mid-plane", faces 2; normals 2: (0.0, 0.0, -1.0)' in as_symmetry
    assert as_symmetry.replace("** Symmetry s", "** Frictionless support s") == as_frictionless


def test_a_symmetry_plane_holds_flat_faces_only() -> None:
    plane = {"id": "s", "type": "symmetry", "name": "Mid-plane", "faces": [3]}
    with pytest.raises(DeckError, match='Symmetry "Mid-plane": face 3 is not flat'):
        generate_deck(with_loads(fixture_spec()["loads"], [plane]), two_tets(order=2))


# An acceleration ----------------------------------------------------------------------------


def accelerating(loads: list[dict]) -> SimulationSpec:
    spec = fixture_spec()
    spec["materials"][0]["density"] = {"value": 7850, "unit": "kg/m³"}
    spec["loads"] = loads
    return spec_of(spec)


def frame(kind: str, a: tuple[float, float, float], unit: str = "m/s²") -> dict:
    return {
        "id": kind,
        "type": kind,
        "name": kind.capitalize(),
        **{axis: {"value": v, "unit": unit} for axis, v in zip("xyz", a, strict=True)},
    }


def test_an_acceleration_loads_the_bodies_as_gravity_the_other_way() -> None:
    up = generate_deck(accelerating([frame("acceleration", (0.0, 2.0, 0.0), "g")]), two_tets(2))
    down = generate_deck(accelerating([frame("gravity", (0.0, -2.0, 0.0), "g")]), two_tets(2))
    grav = [line for line in up.splitlines() if ", GRAV, " in line]
    assert grav == ["B1, GRAV, 19.6133, 0.0, -1.0, 0.0"]
    assert grav == [line for line in down.splitlines() if ", GRAV, " in line]
    assert '** Acceleration acceleration "Acceleration": (0.0 g, 2.0 g, 0.0 g) =' in up
    assert "** inertia written as gravity of (0.0, -19.6133, 0.0) m/s^2" in up


def test_an_acceleration_adds_to_gravity_and_its_total_is_the_inertia() -> None:
    spec = accelerating(
        [frame("gravity", (0.0, 0.0, -9.81)), frame("acceleration", (1.0, 0.0, 9.81))]
    )
    assert body_loads(spec)[0] == pytest.approx((-1.0, 0.0, -19.62))
    gravity, acceleration = load_resultants(spec, two_tets(order=2))
    volume = A**3 / 2  # the two tetrahedra of the 10 mm cube
    assert gravity.force == pytest.approx((0.0, 0.0, -9.81 * 7850 * volume), rel=1e-12)
    assert acceleration.force == pytest.approx(
        (-1.0 * 7850 * volume, 0.0, -9.81 * 7850 * volume), rel=1e-12
    )


def test_an_acceleration_needs_the_density() -> None:
    spec = with_loads([frame("acceleration", (0.0, 1.0, 0.0))])
    with pytest.raises(DeckError, match="Gravity, acceleration and centrifugal loads need it"):
        generate_deck(spec, two_tets(order=2))


# A heat flow and perfectly insulated faces --------------------------------------------------


def heated(loads: list[dict]) -> SimulationSpec:
    spec = heat_spec()
    spec["loads"] = [spec["loads"][0], *loads]
    return spec_of(spec)


def heat_flow(faces: list[int], value: float, unit: str = "W") -> dict:
    return {
        "id": "Q",
        "type": "heat_flow",
        "name": "Heater",
        "faces": faces,
        "flow": {"value": value, "unit": unit},
    }


def insulated(faces: list[int]) -> dict:
    return {"id": "ins", "type": "insulated", "name": "Lagging", "faces": faces}


@pytest.mark.parametrize("order", [1, 2])
def test_a_faces_area_as_the_solver_integrates_it_is_its_area(order: int) -> None:
    mesh = two_tets(order)
    assert face_load_area(mesh, pressure_faces(mesh, [2])) == pytest.approx(A * A / 2, rel=1e-14)
    tilted = math.sqrt(3) / 4 * (A * math.sqrt(2)) ** 2  # face 3's triangles: B C E and B D E
    assert face_load_area(mesh, pressure_faces(mesh, [3])) == pytest.approx(2 * tilted, rel=1e-12)


def test_a_hexahedral_face_is_integrated_with_the_elements_rule() -> None:
    mesh = hex_block()
    pairs = pressure_faces(mesh, [2])
    reduced, full = face_load_area(mesh, pairs), face_load_area(mesh, pairs, {1})
    side = [max(mesh.positions[i::3]) - min(mesh.positions[i::3]) for i in range(3)]
    assert reduced == pytest.approx(side[1] * side[2], rel=1e-12)
    assert full == pytest.approx(reduced, rel=1e-12)


def test_a_heat_flow_is_written_as_the_flux_that_applies_it() -> None:
    mesh = two_tets(order=2)
    spec = heated([heat_flow([2], 0.5, "kW")])
    flux = element_face_fluxes(spec, mesh)
    q = 500.0 / (A * A / 2)
    assert flux == {key: pytest.approx(q, rel=1e-12) for key in pressure_faces(mesh, [2])}
    # The heat the solver applies, integrated as the result reader integrates a flux.
    applied = _face_flows(mesh, pressure_faces(mesh, [2]), lambda _t: q, lambda _n: 0.0)
    assert applied.heat == pytest.approx(500.0, rel=1e-12)
    text = generate_deck(spec, mesh)
    assert '** Heat flow Q "Heater", faces 2: 0.5 kW = 500.0 W into the body,' in text
    written = re.search(r"\*\* a heat flux of (\S+) W/m² over the 5e-05 m² of the faces", text)
    assert written is not None and float(written.group(1)) == pytest.approx(q, rel=1e-12)
    dflux = re.search(r"\*DFLUX\n1, S1, (\S+)\n", text)
    assert dflux is not None and float(dflux.group(1)) == pytest.approx(q, rel=1e-12)


def test_a_heat_flow_adds_to_a_heat_flux_on_the_same_face() -> None:
    spec = heat_spec()
    spec["loads"] += [
        heat_flow([2], 1.0),
        {
            "id": "q",
            "type": "heat_flux",
            "name": "Flux",
            "faces": [2],
            "flux": {"value": 1, "unit": "W/m²"},
        },
    ]
    flux = element_face_fluxes(spec_of(spec), two_tets(order=1))
    assert list(flux.values()) == [pytest.approx(1.0 / (A * A / 2) + 1.0, rel=1e-12)]


def test_a_heat_flow_alone_does_not_set_the_temperature() -> None:
    spec = heat_spec()
    spec["loads"] = [heat_flow([2], 1.0)]
    with pytest.raises(DeckError, match="the temperatures are not set anywhere"):
        generate_deck(spec_of(spec), two_tets(order=2))


def test_perfectly_insulated_faces_write_nothing_but_a_comment() -> None:
    plain = generate_deck(heated([]), two_tets(order=2))
    text = generate_deck(heated([insulated([2, 4])]), two_tets(order=2))
    note = (
        '** Perfectly insulated ins "Lagging", faces 2, 4: no heat crosses them, every face\'s '
        "default (nothing written)\n"
    )
    assert note in text
    assert text.replace(note, "") == plain


@pytest.mark.parametrize(
    ("other", "message"),
    [
        (
            heat_flow([4], 1.0),
            'Perfectly insulated "Lagging" names face 4, which heat flow "Heater" acts on, so heat '
            "crosses it. Remove the face from one of them.",
        ),
        (
            {
                "id": "t",
                "type": "fixed_temperature",
                "name": "Held",
                "faces": [4],
                "temperature": {"value": 20, "unit": "°C"},
            },
            'Perfectly insulated "Lagging" names face 4, which fixed temperature "Held" holds, so '
            "heat crosses it. Remove the face from one of them.",
        ),
    ],
)
def test_perfectly_insulated_faces_refuse_another_thermal_load(other: dict, message: str) -> None:
    with pytest.raises(DeckError) as error:
        generate_deck(heated([insulated([4]), other]), two_tets(order=2))
    assert str(error.value) == message


def test_heat_flow_and_insulated_items_have_no_effect_in_a_structural_analysis() -> None:
    for item, kind in ((heat_flow([2], 1.0), "Heat flow"), (insulated([2]), "Perfectly insulated")):
        spec = fixture_spec()
        spec["loads"].append(item)
        with pytest.raises(DeckError, match=f'{kind} "[^"]+" has no effect in a linear static'):
            generate_deck(spec_of(spec), two_tets(order=2))


# A force on edges or vertices ---------------------------------------------------------------


def test_a_force_on_edges_is_spread_along_them_by_length() -> None:
    mesh = two_tets(order=2)
    load = ForceLoad.model_validate(force({"edges": [1, 3]}, (0.0, 0.0, -30.0)))
    loads = force_nodal_loads(mesh, load, GLOBAL)
    weights = edge_node_weights(mesh, [1, 3])
    length = A + math.dist((0.0, 0.0, A), (A, A, A))
    assert sum(weights.values()) == pytest.approx(length, rel=1e-12)
    for node, f in loads.items():
        assert f == pytest.approx((0.0, 0.0, -30.0 * weights[node] / length), rel=1e-12)
    assert [sum(f[i] for f in loads.values()) for i in range(3)] == pytest.approx(
        [0.0, 0.0, -30.0], rel=1e-12
    )


def test_a_force_on_vertices_is_shared_equally_at_their_nodes() -> None:
    mesh = two_tets(order=2)
    load = ForceLoad.model_validate(
        force({"points": [point(10, 0, 0), point(0, 0, 10), point(0, 10, 0)]}, (3.0, 0.0, 0.0))
    )
    assert vertex_nodes(mesh, load) == [1, 3, 2]
    assert force_nodal_loads(mesh, load, GLOBAL) == {
        1: pytest.approx((1.0, 0.0, 0.0)),
        2: pytest.approx((1.0, 0.0, 0.0)),
        3: pytest.approx((1.0, 0.0, 0.0)),
    }


def test_a_vertex_in_another_unit_is_found_by_where_it_is() -> None:
    mesh = two_tets(order=1)
    inches = 10 / 25.4
    load = ForceLoad.model_validate(
        force({"points": [point(inches, inches, inches, "in")]}, (0.0, 1.0, 0.0))
    )
    assert vertex_nodes(mesh, load) == [4]


@pytest.mark.parametrize(
    ("scope", "message"),
    [
        ({"points": []}, 'Force "Point force" has no vertices. Select at least one vertex for it.'),
        (
            {"points": [point(5, 0, 0)]},
            'Force "Point force" is on a vertex at (5, 0, 0) mm, where the mesh has no node. Pick '
            "the vertex again, or mesh the simulation again.",
        ),
        (
            {"points": [point(0, 0, 0), point(0, 0, 0)]},
            'Force "Point force" lists a vertex more than once. List each vertex once.',
        ),
        ({"edges": []}, "Point force has no edges. Select at least one edge for it."),
        ({"edges": [9]}, "Point force uses edges [9], which the mesh does not have"),
        (
            {"faces": [2], "edges": [1]},
            'Force "Point force" acts on faces and edges. A force acts on one kind of entity: '
            "split it into a force on each.",
        ),
    ],
)
def test_refuses_a_force_on_edges_or_vertices_it_cannot_write(scope: dict, message: str) -> None:
    with pytest.raises(DeckError) as error:
        generate_deck(with_loads([force(scope, (0.0, 0.0, 1.0))]), two_tets(order=2))
    assert message in str(error.value)


def test_the_deck_names_what_a_force_acts_on() -> None:
    edges = generate_deck(with_loads([force({"edges": [1]}, (0.0, 0.0, -2.0))]), two_tets(2))
    assert (
        '** Force f "Point force", edges 1: (0.0 N, 0.0 N, -2.0 N) = (0.0, 0.0, -2.0) N, spread'
        " along\n** the edges by length" in edges
    )
    vertices = generate_deck(
        with_loads([force({"points": [point(10, 0, 0), point(0, 10, 0)]}, (0.0, 0.0, -2.0))]),
        two_tets(2),
    )
    assert (
        '** Force f "Point force", vertices at (10.0 mm, 0.0 mm, 0.0 mm), (0.0 mm, 10.0 mm,'
        in vertices
    )
    assert "** (0.0 N, 0.0 N, -2.0 N) = (0.0, 0.0, -2.0) N, shared equally, 1/2 at the node of" in (
        vertices
    )
    assert "*CLOAD\n2, 3, -1.0\n3, 3, -1.0\n" in vertices


def test_applied_loads_and_totals_include_a_force_on_vertices() -> None:
    mesh = two_tets(order=2)
    spec = with_loads([force({"points": [point(10, 10, 10)]}, (1.0, 2.0, 3.0))])
    assert applied_nodal_loads(spec, mesh, [4, 0]) == {4: (1.0, 2.0, 3.0)}
    (total,) = load_resultants(spec, mesh)
    assert total.force == pytest.approx((1.0, 2.0, 3.0))
    assert total.moment == pytest.approx((A * 3.0 - A * 2.0, A * 1.0 - A * 3.0, A * 2.0 - A * 1.0))


def test_a_force_on_edges_or_vertices_of_a_reduced_hexahedral_body_warns() -> None:
    block = hex_block()
    corner = [block.positions[3 * n : 3 * n + 3] for n in block.edges[4][:1]][0]
    on_edges = with_loads([force({"edges": [4]}, (0.0, -10.0, 0.0))])
    on_vertex = with_loads(
        [force({"points": [point(*(1000 * c for c in corner))]}, (0.0, -10.0, 0.0))]
    )
    [edge_warning] = hourglass_warnings(on_edges, block)
    [vertex_warning] = hourglass_warnings(on_vertex, block)
    assert edge_warning.startswith(
        'Force "Point force" acts on edges of body 1, which is meshed with 20-node hexahedra '
        "with reduced integration (C3D20R). Loaded on a line, they can deform"
    )
    assert vertex_warning.startswith(
        'Force "Point force" acts on vertices of body 1, which is meshed with 20-node '
        "hexahedra with reduced integration (C3D20R). Loaded at a point, they can deform"
    )
    assert hourglass_warnings(on_edges, block, {1}) == []


# Suppressed items ---------------------------------------------------------------------------


def test_suppressed_supports_and_loads_are_left_out_of_the_deck() -> None:
    spec = fixture_spec()
    plain = generate_deck(spec_of(spec), two_tets(order=2))
    spec["supports"].insert(
        0, {"id": "off", "type": "fixed", "name": "Not now", "faces": [3], "suppressed": True}
    )
    spec["loads"].append(
        {
            "id": "g",
            "type": "gravity",
            "name": "Weight",
            "suppressed": True,
            "x": None,
            "y": None,
            "z": None,
        }
    )
    spec["supports"][1]["suppressed"] = False
    suppressed = spec_of(spec)
    assert generate_deck(suppressed, two_tets(order=2)) == plain
    solved = solved_setup(suppressed)
    assert [s.id for s in solved.supports] == ["fixed-1"]
    assert [x.id for x in solved.loads] == ["pressure-1"]
    assert support_set_names(solved) == ["S1"]
    assert solved_setup(solved) is solved


def test_the_results_of_a_setup_with_suppressed_items_are_those_of_the_setup_without() -> None:
    spec = fixture_spec()
    _, plain = read_results(
        spec_of(spec), two_tets(2), SOLVE / "job.frd", SOLVE / "job.dat", "2.21"
    )
    spec["supports"].append(
        {"id": "off", "type": "fixed", "name": "Off", "faces": [3], "suppressed": True}
    )
    spec["loads"].insert(
        0,
        {
            "id": "p",
            "type": "pressure",
            "name": "Off",
            "faces": [4],
            "suppressed": True,
            "magnitude": None,
        },
    )
    _, result = read_results(
        spec_of(spec), two_tets(2), SOLVE / "job.frd", SOLVE / "job.dat", "2.21"
    )
    assert result == plain


# Output requests ----------------------------------------------------------------------------


def requested(**asked: bool) -> SimulationSpec:
    return with_loads(fixture_spec()["loads"], outputRequests=asked)


def test_the_output_requests_are_all_on_unless_set_off() -> None:
    assert outputs(spec_of(fixture_spec())) == Outputs(True, True, True, True)
    assert outputs(requested()) == Outputs(True, True, True, True)
    assert outputs(requested(strain=False)) == Outputs(True, False, True, True)
    # The error estimate is given at the largest stress, so only with the stress.
    assert outputs(requested(stress=False)) == Outputs(False, True, True, False)


def test_a_static_step_writes_what_the_output_requests_ask_for() -> None:
    mesh = two_tets(order=2)
    everything = generate_deck(spec_of(fixture_spec()), mesh)
    assert generate_deck(requested(stress=True, strain=True), mesh) == everything
    assert "*EL FILE\nS, E, ERR\n*EL PRINT, ELSET=B1\nS\n*NODE PRINT, NSET=RALL" in everything
    text = generate_deck(requested(strain=False, errorEstimate=False, reactions=False), mesh)
    assert "*EL FILE\nS\n*EL PRINT, ELSET=B1\nS\n*EL PRINT, ELSET=B1, TOTALS=ONLY" in text
    assert "RF" not in text.split("*STATIC")[1]
    text = generate_deck(requested(stress=False), mesh)
    assert "*EL FILE\nE\n*NODE PRINT, NSET=RALL, GLOBAL=YES\nRF" in text
    assert "*EL PRINT, ELSET=B1\nS" not in text
    text = generate_deck(requested(stress=False, strain=False), mesh)
    assert "*EL FILE" not in text


def test_the_results_hold_what_the_output_requests_asked_for() -> None:
    mesh = two_tets(order=2)
    files = (SOLVE / "job.frd", SOLVE / "job.dat", "2.21")
    fields, result = read_results(requested(stress=False, reactions=False), mesh, *files)
    summary = result.model_dump(by_alias=True, exclude_none=True)
    assert fields.stress is None and fields.stress_error is None and fields.strain is not None
    assert "vonMises" not in summary and "tresca" not in summary
    assert "stressError" not in summary and "integrationPoints" not in summary
    assert "reactions" not in summary and "balance" not in summary
    assert summary["loads"] and summary["equivalentStrain"]
    quantities = [row["quantity"] for row in summary["extremes"]]
    assert "vonMises" not in quantities and "strainXX" in quantities
    fields, result = read_results(requested(strain=False, errorEstimate=False), mesh, *files)
    summary = result.model_dump(by_alias=True, exclude_none=True)
    assert fields.strain is None and fields.stress is not None and fields.stress_error is None
    assert "equivalentStrain" not in summary and "stressError" not in summary
    assert summary["vonMises"] and summary["reactions"] and summary["balance"]


def test_the_viewer_files_hold_the_fields_the_run_has() -> None:
    from clearfea_worker.results import node_fields

    full = read_fields(SOLVE / "job.frd", 14)
    names = [f.name for f in node_fields(full)]
    asked = Outputs(stress=False, strain=True, reactions=True, error_estimate=False)
    fields = read_fields(SOLVE / "job.frd", 14, asked=asked)
    assert [f.name for f in node_fields(fields)] == [
        n for n in names if n in ("displacement", "strain", "equivalentStrain")
    ]


# The frequency range ------------------------------------------------------------------------


def modal(frequency_range: dict | None, modes: int = 8) -> SimulationSpec:
    spec = fixture_spec()
    spec["materials"][0]["density"] = {"value": 7850, "unit": "kg/m³"}
    spec |= {"analysis": "modal", "modes": modes, "loads": [], "solver": "spooles"}
    if frequency_range is not None:
        spec["frequencyRange"] = frequency_range
    return spec_of(spec)


def hz(value: float | None, unit: str = "Hz") -> dict | None:
    return None if value is None else {"value": value, "unit": unit}


@pytest.mark.parametrize(
    ("lower", "upper", "line"),
    [
        (None, None, "8"),
        (20.0, 100.0, "8, 20.0, 100.0"),
        (20.0, None, "8, 20.0"),
        (None, 0.1, "8, , 100.0"),
        (0.0, 100.0, "8, , 100.0"),
        (0.0, None, "8"),
    ],
)
def test_the_frequency_step_gives_the_range_in_hertz(
    lower: float | None, upper: float | None, line: str
) -> None:
    unit = "kHz" if upper == 0.1 else "Hz"
    spec = modal({"lower": hz(lower), "upper": hz(upper, unit)})
    text = generate_deck(spec, two_tets(order=2))
    assert f"*FREQUENCY, SOLVER=SPOOLES\n{line}\n" in text
    # A lower bound of zero is none: CalculiX's filter would drop a rigid-body mode that
    # round-off put a little below zero (checked with ccx 2.21 on a free plate: two of six).
    assert ("Frequency range" in text) == (lower not in (None, 0.0) or upper is not None)
    assert generate_deck(modal(None), two_tets(order=2)).count("Frequency range") == 0


def test_the_deck_says_how_the_range_is_searched() -> None:
    text = generate_deck(modal({"lower": hz(20.0), "upper": hz(0.1, "kHz")}), two_tets(order=2))
    assert (
        "** Frequency range: lower bound 20.0 Hz = 20.0 Hz, upper bound 0.1 kHz = 100.0 Hz; the "
        "lowest\n** eigenvalues are found and those inside kept\n*FREQUENCY" in text
    )
    text = generate_deck(modal({"lower": hz(0.0), "upper": hz(100.0)}), two_tets(order=2))
    assert (
        "** Frequency range: lower bound 0.0 Hz, none, upper bound 100.0 Hz = 100.0 Hz; the "
        "lowest\n** eigenvalues are found and those inside kept\n*FREQUENCY, SOLVER=SPOOLES\n"
        "8, , 100.0\n" in text
    )


@pytest.mark.parametrize(
    ("lower", "upper", "message"),
    [
        (-1.0, None, "Frequency range: the lower bound is below zero. Enter 0 or more."),
        (50.0, 50.0, "Frequency range: the lower bound is not below the upper bound."),
        (None, 0.0, "Frequency range: the upper bound is not above zero. Enter more than 0."),
    ],
)
def test_refuses_a_range_it_cannot_search(
    lower: float | None, upper: float | None, message: str
) -> None:
    with pytest.raises(DeckError, match=message):
        generate_deck(modal({"lower": hz(lower), "upper": hz(upper)}), two_tets(order=2))


#: What ccx 2.21 wrote for a cantilever's modal deck asked for 8 modes from 20 to 100 Hz: the
#: two of the eight lowest that lie inside, numbered by their place among the eight (the
#: participation factors cut to five columns).
IN_RANGE = """
     E I G E N V A L U E   O U T P U T

 MODE NO    EIGENVALUE                       FREQUENCY
                                     REAL PART            IMAGINARY PART
                           (RAD/TIME)      (CYCLES/TIME     (RAD/TIME)

      2   0.1642340E+05   0.1281538E+03   0.2039631E+02   0.0000000E+00
      3   0.1613417E+06   0.4016736E+03   0.6392834E+02   0.0000000E+00

     P A R T I C I P A T I O N   F A C T O R S

MODE NO.   X-COMPONENT     Y-COMPONENT     Z-COMPONENT     X-ROTATION      Y-ROTATION

      1  -0.5770487E-07   0.6940290E-06  -0.7017781E+00  -0.5614230E-02   0.4079671E+00
"""

#: The same asked for 3 modes from 30 to 40 Hz, where none lies.
NONE_IN_RANGE = IN_RANGE.replace(
    "      2   0.1642340E+05   0.1281538E+03   0.2039631E+02   0.0000000E+00\n"
    "      3   0.1613417E+06   0.4016736E+03   0.6392834E+02   0.0000000E+00\n",
    "",
)


def test_the_modes_inside_a_range_are_read_from_the_first_found(tmp_path: Path) -> None:
    dat = tmp_path / "job.dat"
    dat.write_text(IN_RANGE)
    assert read_eigenvalues(dat, in_range=True) == [16423.40, 161341.7]
    with pytest.raises(Exception, match="mode 2 of the eigenvalues is out of place"):
        read_eigenvalues(dat)


#: What ccx 2.21 wrote for a 200 x 20 x 2 mm steel plate held at one end, asked for 10 modes
#: from 2 to 20 kHz, where 24 of its modes lie: the four of the ten lowest above 2 kHz, rows 7 to
#: 10 (the participation factors left out). CalculiX found no mode above the tenth.
REACHES_PAST = """
     E I G E N V A L U E   O U T P U T

 MODE NO    EIGENVALUE                       FREQUENCY
                                     REAL PART            IMAGINARY PART
                           (RAD/TIME)      (CYCLES/TIME     (RAD/TIME)

      7   0.2153794E+09   0.1467581E+05   0.2335728E+04   0.0000000E+00
      8   0.2180845E+09   0.1476769E+05   0.2350350E+04   0.0000000E+00
      9   0.2333477E+09   0.1527572E+05   0.2431207E+04   0.0000000E+00
     10   0.4813257E+09   0.2193914E+05   0.3491722E+04   0.0000000E+00
"""


@pytest.mark.parametrize(
    ("text", "modes", "lower", "upper", "kept", "covered"),
    [
        # Rows 2 and 3 of 8: the fourth of the eight lies above 100 Hz, so none inside is missed.
        (IN_RANGE, 8, 20.0, 100.0, 2, True),
        # Rows 7 to 10 of 10: the range reaches past the tenth, so it may hold more.
        (REACHES_PAST, 10, 2000.0, 20000.0, 4, False),
        # No upper bound: every mode above the tenth would be inside.
        (REACHES_PAST, 10, 2000.0, None, 4, False),
        # Without a range nothing is said.
        (
            REACHES_PAST.replace("      7 ", "      1 ")
            .replace("      8 ", "      2 ")
            .replace("      9 ", "      3 ")
            .replace("     10 ", "      4 "),
            4,
            None,
            None,
            4,
            None,
        ),
    ],
)
def test_says_whether_the_range_was_searched_whole(
    tmp_path: Path,
    text: str,
    modes: int,
    lower: float | None,
    upper: float | None,
    kept: int,
    covered: bool | None,
) -> None:
    """CalculiX finds the lowest modes whatever the range (its shift stays 1 (rad/s)²) and keeps
    those inside: a range that reaches past the highest of them may hold modes the run did not
    find, which the result says (frequencyRangeCovered) for the Run panel and the report."""
    dat = tmp_path / "job.dat"
    dat.write_text(text)
    rows = None if lower is None and upper is None else {"lower": hz(lower), "upper": hz(upper)}
    eigenvalues, said = _eigenvalues(modal(rows, modes=modes), dat)
    assert (len(eigenvalues), said) == (kept, covered)
    result = summarize_modal(eigenvalues, two_tets(order=2), "2.21", covered=said)
    assert result.frequency_range_covered is covered
    assert ("frequencyRangeCovered" in result.model_dump(by_alias=True, exclude_none=True)) == (
        covered is not None
    )


def test_a_range_with_no_mode_inside_says_what_to_change(tmp_path: Path) -> None:
    dat = tmp_path / "job.dat"
    dat.write_text(NONE_IN_RANGE)
    with pytest.raises(NoModesInRange):
        read_eigenvalues(dat, in_range=True)
    with pytest.raises(Exception, match="no eigenvalues"):
        read_eigenvalues(dat)
    spec = modal({"lower": hz(30.0), "upper": hz(40.0)}, modes=3)
    with pytest.raises(NoModesInRange) as error:
        read_results(spec, two_tets(order=2), tmp_path / "job.frd", dat, "2.21")
    assert str(error.value) == (
        "The solver finds the 3 lowest natural frequencies, and none of them lies between 30 Hz "
        "and 40 Hz: they all lie below the range, or it holds none. Ask for more modes, or widen "
        "the frequency range."
    )
    for rows, words in (
        (
            {"lower": hz(30.0), "upper": None},
            "The solver finds the 3 lowest natural frequencies, and all of them lie below 30 Hz. "
            "Ask for more modes.",
        ),
        (
            {"lower": None, "upper": hz(40.0)},
            "The solver finds the 3 lowest natural frequencies, and none of them lies below "
            "40 Hz: the range holds none. Widen the frequency range.",
        ),
    ):
        with pytest.raises(NoModesInRange) as error:
            _eigenvalues(modal(rows, modes=3), dat)
        assert str(error.value) == words
    with pytest.raises(NoModesInRange) as error:
        _eigenvalues(modal({"lower": hz(30.0), "upper": hz(40.0)}, modes=1), dat)
    assert str(error.value) == (
        "The solver finds the lowest natural frequency, and it does not lie between 30 Hz and "
        "40 Hz: it lies below the range, or it holds none. Ask for more modes, or widen the "
        "frequency range."
    )
