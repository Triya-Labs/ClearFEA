# SPDX-License-Identifier: AGPL-3.0-or-later
"""The solve job's result summary (ADR-030, ADR-051). Physics-critical.

Largest displacement magnitude, smallest and largest von Mises stress and (M3.5) the smallest
safety factor against yield with the node and position where each occurs, the reaction force
and moment of every support, each load's total force and moment, and the balance check of the
two. Since M21.7 (ADR-303) also the largest Tresca stress, equivalent strain and error estimate
(with the estimate where the von Mises stress is largest), and the largest stresses at the
integration points with how far the nodal von Mises maximum is from theirs. Since M21.11
(ADR-307) every run but a modal one has the result summary table (results.table: every
quantity's smallest and largest value and where they are), and every run has each body's volume,
and its mass and centre of gravity where its material has a density (results.totals). For a
steady-state thermal run, the smallest and largest temperature (M5.1), the largest heat flux,
each thermal load's heat flow and the heat balance (M5.3, results.heat); a thermal stress run
has both (M5.4). A modal run has its natural frequencies (M6.1, results.modal);
its mode shapes are fields (M6.2).
SI throughout.
"""

import math
from array import array
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np

from ..deck import REACTION_SET, TIE_SET, solved_setup, support_set_names
from ..deck.applied import Resultant, applied_nodal_loads, load_resultants
from ..deck.common import outputs
from ..deck.constraints import (
    cylinders,
    holds,
    node_constraints,
    node_frames,
    support_node_reactions,
)
from ..deck.elements import Cells, full_integration
from ..deck.generator import frequency_range
from ..deck.linalg import Vector, cross, norm
from ..deck.loads import edges_centroid, elastic_springs, faces_centroid, spring_forces
from ..deck.loads.thermal import by_formula, static_temperatures
from ..deck.loads.tie import tie_forces, ties
from ..meshing.volume import VolumeMesh
from ..spec.simulation_schema import (
    ElasticSupport,
    FixedSupport,
    PrescribedDisplacement,
    Quantity,
    SimulationSpec,
    SolveResult,
    Support,
)
from ..units import to_si
from .dat import DatError, read_node_displacements, read_node_forces
from .fields import (
    NodalFields,
    ThermalFields,
    displacement_magnitude,
    equivalent_strain_field,
    heat_flux_magnitude,
    principal_field,
    read_fields,
    read_temperatures,
    read_thermal_fields,
    tresca_field,
    von_mises_field,
)
from .heat import THERMAL_LOADS, HeatFlow, balance_floor, heat_balance, read_heat_flows
from .integration import PointExtremes, PointValue, read_point_extremes
from .modal import (
    ModalFields,
    NoModesInRange,
    frequency,
    read_eigenvalues,
    read_mode_shapes,
    read_range_eigenvalues,
)
from .safety import safety_factor_field
from .spread import peak_patch, peak_spread, spans_a_wall
from .surface import require_readable
from .table import extremes
from .totals import BodyTotals, read_body_totals


@dataclass(frozen=True)
class Reaction:
    """One support's reaction: total force (N), its moment (N·m) about ``point`` (m), the area
    centroid of the support's faces, its moment about the origin for the balance check, and
    the sum of the sizes of its nodal forces (N), which the balance check is measured against
    when no load is applied (M5.4)."""

    force: Vector
    moment: Vector
    point: Vector
    origin_moment: Vector
    gross: float = 0.0


def _at(mesh: VolumeMesh, field: array, node: int) -> dict[str, object]:
    return {
        "value": field[node],
        "node": node,
        "position": list(mesh.positions[3 * node : 3 * node + 3]),
    }


#: How far, either way, the largest nodal von Mises stress may be from the largest at the
#: integration points before the result warns: SPEC 11.1's 10 % (M21.7, ADR-303).
POINT_DIFFERENCE_LIMIT = 0.10

#: Past POINT_DIFFERENCE_LIMIT a result warns only where the elements round the nodal peak
#: disagree by more than this share of the stress there (results.spread; M21.15, ADR-315).
#: Where they agree, the elements reproduce the stress, however steeply it changes, and the
#: difference is only how far inside them the points lie: in bending through two 20-node
#: hexahedra the nodal value is 27 % above the points' on an exact result (the second reading
#: of M21.7). Half the 10 % line.
SPREAD_LIMIT = 0.05

#: A largest von Mises stress at the integration points below this share of the stiffest
#: material's Young's modulus times the largest strain is round-off, as on a part free to expand
#: (stresses of 1e-5 Pa beside a strain of 6e-4): the two maxima are noise, so their difference
#: says nothing and the run does not warn (second reading of M21.7, ADR-303).
ROUND_OFF = 1e-9


def _element_body(mesh: VolumeMesh, element: int) -> int:
    for tag, (first, count) in mesh.bodies.items():
        if first <= element < first + count:
            return tag
    raise IndexError(f"Element {element + 1} is in no body of the mesh.")


def _at_point(mesh: VolumeMesh, cells: Cells, at: PointValue) -> dict[str, object]:
    """An integration point's value, its element (0-based) and point, the element's body and
    centre (the mean of its nodes, the centroid of a straight-sided element)."""
    nodes = cells.nodes(at.element)
    p = mesh.positions
    centre = [sum(p[3 * n + i] for n in nodes) / len(nodes) for i in range(3)]
    return {
        "value": at.value,
        "element": at.element,
        "point": at.point,
        "body": _element_body(mesh, at.element),
        "position": centre,
    }


def point_difference(nodal: float, at_points: float) -> float:
    """(nodal - at the points) over the value at the points: how far the largest nodal von
    Mises stress, extrapolated and averaged, is from the largest one the solver computed. 0
    when there is no stress at all."""
    if at_points == 0.0:
        return 0.0 if nodal == 0.0 else math.copysign(1.0, nodal)
    return (nodal - at_points) / abs(at_points)


def stress_floor(spec: SimulationSpec, strain: array | None) -> float:
    """ROUND_OFF times the largest Young's modulus of the bodies' materials (their single
    values and the rows of their tables, in pascals) times the largest size of a component of
    the total strain: a stress below it is round-off. 0 when neither is known."""
    materials = {m.id: m for m in spec.materials}
    moduli = [0.0]
    for body in spec.bodies:
        material = materials.get(body.material) if body.material is not None else None
        if material is None:
            continue
        if material.youngs_modulus is not None:
            modulus = material.youngs_modulus
            moduli.append(to_si(modulus.value, modulus.unit, "pressure"))
        table = material.youngs_modulus_table
        if table is not None and table.unit is not None:
            unit = table.unit
            moduli.extend(
                to_si(row.value, unit, "pressure") for row in table.rows if row.value is not None
            )
    # Without the strain (the output requests, M21.9) there is no floor: every difference counts.
    largest_strain = max((abs(e) for e in strain or ()), default=0.0)
    return ROUND_OFF * max(moduli) * largest_strain


def points_per_element(spec: SimulationSpec, mesh: VolumeMesh) -> dict[int, int]:
    """Each body's number of integration points per element, as its deck writes the elements:
    C3D4 1, C3D10 4, C3D20R 8, C3D20 27 (deck.elements)."""
    full = full_integration(spec)
    counts = {4: 1, 10: 4}
    out = {}
    for tag in mesh.bodies:
        nodes = mesh.element_type(tag).nodes
        out[tag] = (27 if tag in full else 8) if nodes == 20 else counts[nodes]
    return out


def spread_of(
    spec: SimulationSpec, mesh: VolumeMesh, fields: NodalFields, peak: int, extremes: PointExtremes
) -> float | None:
    """results.spread round node ``peak`` from the points the reader kept, or None when it kept
    none (``read_point_extremes`` without ``keep``), where the run has no nodal stress (the output
    requests, M21.9), or where a hexahedron at the peak is the only element through a wall the
    stress changes across (results.spread.spans_a_wall): there the elements cannot disagree in
    that direction, so the 10 % line alone decides, as before M21.15. DatError when an element
    the spread needs is missing from the ``.dat`` file or has another number of points than its
    deck asked for."""
    if extremes.kept is None or fields.stress is None:
        return None
    counts = points_per_element(spec, mesh)
    _, wanted = peak_patch(mesh, peak)
    for tag, (first, count) in mesh.bodies.items():
        for element in np.flatnonzero(wanted[first : first + count]) + first:
            rows = extremes.kept.get(int(element))
            if rows is None or len(rows) != counts[tag]:
                found = "none" if rows is None else str(len(rows))
                raise DatError(
                    f"The .dat file has {found} integration points for element "
                    f"{int(element) + 1}, not the {counts[tag]} of its type."
                )
    stress = np.frombuffer(fields.stress, dtype=float).reshape(-1, 6)
    if spans_a_wall(mesh, stress, peak, SPREAD_LIMIT):
        return None
    return peak_spread(mesh, stress, peak, extremes.kept, counts)


def integration_points(
    mesh: VolumeMesh,
    extremes: PointExtremes,
    nodal_von_mises: float,
    floor: float = 0.0,
    spread: float | None = None,
) -> dict[str, object]:
    """The summary's ``integrationPoints``: the four extremes where they are and how far the
    largest nodal von Mises stress is from the largest at the points, with the warning past
    POINT_DIFFERENCE_LIMIT, unless the largest at the points is no more than ``floor``
    (stress_floor: round-off) or the elements round the nodal peak agree there to within
    SPREAD_LIMIT (``spread``, results.spread; None, not measured, as before M21.15)."""
    cells = Cells(mesh)
    difference = point_difference(nodal_von_mises, extremes.von_mises.value)
    disagree = spread is None or spread > SPREAD_LIMIT
    return {
        "points": extremes.points,
        "vonMises": _at_point(mesh, cells, extremes.von_mises),
        "tresca": _at_point(mesh, cells, extremes.tresca),
        "principal1": _at_point(mesh, cells, extremes.principal1),
        "principal3": _at_point(mesh, cells, extremes.principal3),
        "difference": difference,
        "warned": abs(difference) > POINT_DIFFERENCE_LIMIT
        and extremes.von_mises.value > floor
        and disagree,
        **({"spread": spread} if spread is not None else {}),
    }


def _argmax(field: array) -> int:
    # First occurrence of the largest value, so the answer does not depend on float noise order.
    return max(range(len(field)), key=field.__getitem__)


def _argmin(field: array) -> int:
    return min(range(len(field)), key=field.__getitem__)


def _diagonal(mesh: VolumeMesh) -> float:
    p = mesh.positions
    lo = [min(p[i::3]) for i in range(3)]
    hi = [max(p[i::3]) for i in range(3)]
    return math.dist(lo, hi)


def balance(
    mesh: VolumeMesh, loads: list[Resultant], reactions: list[Reaction]
) -> dict[str, object]:
    """The balance check (ADR-051): applied loads against reactions, both about the origin.

    The imbalance is measured against the larger of the loads' gross size (the sum of the
    sizes of their nodal forces, so a load that cancels itself, like a pressure all round a
    bore, is still measured against its own size) and the sum of the reactions' sizes (a
    temperature change or a prescribed displacement applies no load, and its reactions must
    balance each other, as in the verification harness, ADR-039); its moment also against
    that force times the model's size, so a load through the origin does not leave the
    moment measured against nothing. With no load at all, the reactions' sizes are those of
    their nodal forces: a body heated on one fixed support pushes on it at every node while
    the total is zero, which would otherwise measure the rounding against itself (ADR-067).
    """
    applied_f = [sum(load.force[i] for load in loads) for i in range(3)]
    applied_m = [sum(load.moment[i] for load in loads) for i in range(3)]
    reaction_f = [sum(r.force[i] for r in reactions) for i in range(3)]
    reaction_m = [sum(r.origin_moment[i] for r in reactions) for i in range(3)]
    applied = sum(load.gross for load in loads)
    held = sum(max(r.gross, norm(r.force)) if applied == 0.0 else norm(r.force) for r in reactions)
    force_scale = max(applied, held)
    moment_scale = max(
        norm(applied_m),
        sum(norm(r.origin_moment) for r in reactions),
        force_scale * _diagonal(mesh),
    )
    miss_f = norm([applied_f[i] + reaction_f[i] for i in range(3)])
    miss_m = norm([applied_m[i] + reaction_m[i] for i in range(3)])
    return {
        "appliedForce": applied_f,
        "appliedMoment": applied_m,
        "reactionForce": reaction_f,
        "reactionMoment": reaction_m,
        "forceScale": force_scale,
        "momentScale": moment_scale,
        "forceRatio": miss_f / force_scale if force_scale > 0.0 else 0.0,
        "momentRatio": miss_m / moment_scale if moment_scale > 0.0 else 0.0,
    }


def body_densities(spec: SimulationSpec, mesh: VolumeMesh) -> dict[int, bool]:
    """Body tag -> whether its material has a density, for every body of the mesh: the bodies
    whose mass and centre of gravity the deck asks for (deck.generator, body_totals)."""
    materials = {m.id: m for m in spec.materials}
    assigned = {b.tag: b.material for b in spec.bodies}
    out = {}
    for tag in mesh.bodies:
        material = materials.get(assigned.get(tag) or "")
        out[tag] = material is not None and material.density is not None
    return out


def body_rows(bodies: list[BodyTotals]) -> list[dict[str, object]]:
    """The summary's ``bodies``: each body's volume, and mass and centre where it has them."""
    return [
        {
            "body": b.body,
            "volume": b.volume,
            **({"mass": b.mass} if b.mass is not None else {}),
            **({"centre": list(b.centre)} if b.centre is not None else {}),
        }
        for b in bodies
    ]


def summarize(
    spec: SimulationSpec,
    mesh: VolumeMesh,
    fields: NodalFields,
    reactions: list[Reaction] | None,
    calculix: str,
    points: PointExtremes | None = None,
    bodies: list[BodyTotals] | None = None,
) -> SolveResult:
    """``reactions``: the reaction of each support, in spec order, or None where the output
    requests asked for none (M21.9, ADR-312), and then no balance check either. The loads are
    the structural ones; a thermal stress run's thermal loads apply no force (M5.4). ``points``:
    the extremes at the integration points (M21.7), and ``bodies`` each body's totals (M21.11),
    which a run's deck always asks for. The stress, Tresca, safety factor and the extremes at the
    integration points are there where the stress is, the equivalent strain where the strain
    is, and the error estimate where it was asked for."""
    magnitude = displacement_magnitude(fields)
    has_stress = fields.stress is not None
    mises = von_mises_field(fields) if has_stress else None
    peak = _argmax(mises) if mises is not None else 0
    tresca = tresca_field(principal_field(fields)) if has_stress else None
    equivalent = None if fields.strain is None else equivalent_strain_field(fields.strain)
    error = fields.stress_error
    pairs = [
        (load, total)
        for load, total in zip(spec.loads, load_resultants(spec, mesh), strict=True)
        if not isinstance(load, THERMAL_LOADS)
    ]
    loads = [total for _, total in pairs]
    return SolveResult.model_validate(
        {
            "nodes": fields.node_count,
            "extremes": extremes(mesh, fields),
            **({"bodies": body_rows(bodies)} if bodies is not None else {}),
            "displacement": {"max": _at(mesh, magnitude, _argmax(magnitude))},
            **(
                {
                    "vonMises": {
                        "min": _at(mesh, mises, _argmin(mises)),
                        "max": _at(mesh, mises, peak),
                    },
                    "tresca": {"max": _at(mesh, tresca, _argmax(tresca))},
                }
                if mises is not None and tresca is not None
                else {}
            ),
            **(
                {"equivalentStrain": {"max": _at(mesh, equivalent, _argmax(equivalent))}}
                if equivalent is not None
                else {}
            ),
            **(
                {
                    "stressError": {
                        "max": _at(mesh, error, _argmax(error)),
                        "atPeak": error[peak],
                    }
                }
                if error is not None and mises is not None
                else {}
            ),
            **(
                {
                    "integrationPoints": integration_points(
                        mesh,
                        points,
                        mises[peak],
                        stress_floor(spec, fields.strain),
                        spread_of(spec, mesh, fields, peak, points),
                    )
                }
                if points is not None and mises is not None
                else {}
            ),
            **(
                {
                    "reactions": [
                        {
                            "supportId": support.id,
                            "force": list(r.force),
                            "moment": list(r.moment),
                            "point": list(r.point),
                        }
                        for support, r in zip(spec.supports, reactions, strict=True)
                    ]
                }
                if reactions is not None
                else {}
            ),
            "loads": [
                {"loadId": load.id, "force": list(total.force), "moment": list(total.moment)}
                for load, total in pairs
            ],
            **({"balance": balance(mesh, loads, reactions)} if reactions is not None else {}),
            **(
                {"safetyFactor": {"min": _at(mesh, factor, _argmin(factor))}}
                if (factor := fields.safety_factor) is not None
                else {}
            ),
            "software": {"calculix": calculix},
        }
    )


def summarize_thermal(
    spec: SimulationSpec,
    mesh: VolumeMesh,
    fields: ThermalFields,
    flows: list[HeatFlow],
    calculix: str,
    bodies: list[BodyTotals] | None = None,
) -> SolveResult:
    """A steady-state thermal run's summary: the smallest and largest temperature (M5.1), the
    largest heat flux, and the heat flow of each thermal load (``flows``, in spec order, from
    results.heat) with the heat balance (M5.3); since M21.11 the result summary table and each
    body's totals."""
    return SolveResult.model_validate(
        {
            "nodes": fields.node_count,
            "extremes": extremes(mesh, fields),
            **({"bodies": body_rows(bodies)} if bodies is not None else {}),
            **_thermal_summary(spec, mesh, fields, flows),
            "software": {"calculix": calculix},
        }
    )


def summarize_modal(
    eigenvalues: list[float],
    mesh: VolumeMesh,
    calculix: str,
    bodies: list[BodyTotals] | None = None,
    covered: bool | None = None,
) -> SolveResult:
    """A modal run's summary (M6.1): the frequency of each mode in hertz, lowest first; since
    M21.11 each body's totals, its mass among them; with a frequency range (M21.9) whether
    every natural frequency inside it was found, ``covered``."""
    return SolveResult.model_validate(
        {
            "nodes": mesh.node_count,
            **({"bodies": body_rows(bodies)} if bodies is not None else {}),
            "frequencies": [frequency(value) for value in eigenvalues],
            **({"frequencyRangeCovered": covered} if covered is not None else {}),
            "software": {"calculix": calculix},
        }
    )


def _thermal_summary(
    spec: SimulationSpec, mesh: VolumeMesh, fields: ThermalFields, flows: list[HeatFlow]
) -> dict[str, object]:
    t = fields.temperature
    q = heat_flux_magnitude(fields)
    loads = [x for x in spec.loads if isinstance(x, THERMAL_LOADS)]
    return {
        "temperature": {"min": _at(mesh, t, _argmin(t)), "max": _at(mesh, t, _argmax(t))},
        "heatFlux": {"max": _at(mesh, q, _argmax(q))},
        "heatFlows": [
            {"loadId": load.id, "heat": flow.heat} for load, flow in zip(loads, flows, strict=True)
        ],
        "heatBalance": heat_balance(flows, balance_floor(spec, mesh, t)),
    }


def _read_thermal(
    spec: SimulationSpec, mesh: VolumeMesh, frd: Path, dat: Path
) -> tuple[ThermalFields, list[HeatFlow]]:
    thermal = read_thermal_fields(frd, mesh.node_count)
    try:
        flows = read_heat_flows(spec, mesh, thermal.temperature, dat)
    except ValueError as error:
        raise DatError(str(error)) from None
    return thermal, flows


def read_results(
    spec: SimulationSpec, mesh: VolumeMesh, frd: Path, dat: Path, calculix: str
) -> tuple[NodalFields | ThermalFields | ModalFields, SolveResult]:
    """Reads the solver output of a deck made from ``spec`` and ``mesh``, with the safety
    factor against yield when every material has a yield strength (ADR-054). A steady-state
    thermal run has temperatures and heat fluxes (M5.1, M5.3); a thermal stress run has those
    of its heat transfer step beside the structural results of its static step (M5.4): each
    block of the result files is asked for in one step only, so each is read as before. Where a
    formula gave a thermal stress run's temperatures (M21.14, ADR-293), its one static step
    wrote them beside its structural results, and it has no heat flux or heat flows. A
    modal run has its natural frequencies (M6.1, ADR-070) and since M6.2 its mode shapes
    (ADR-071).

    Since M20.7a a mesh may mix 10-node tetrahedra and 20-node hexahedra (C3D20R or C3D20) in
    a linear static or modal run: CalculiX writes the same nodal blocks for both, and the
    reactions, the loads taken out of them and the faces' centroids are found per element type
    (deck.elements.Cells). Since M20.5b (ADR-217) in a thermal run too, whose heat flows on
    8-node faces are integrated with the element's own rule (results/heat.py). An 8-node
    hexahedron (none at launch, ADR-210 reading 1) raises UnsupportedElements, as the deck
    generator does before any solve.

    Since M21.11 (ADR-307) every run has each body's volume, and its mass and centre of
    gravity where its material has a density, as CalculiX totalled them (results/totals.py),
    and every run but a modal one the table of each quantity's extremes (results/table.py).
    The totals are read after the blocks the run had before, so a file without those is
    refused for them as before.

    Since M21.9 (ADR-312) the setup is read as it was solved, without its suppressed supports and
    loads (deck.solved_setup); a static step's stress, strain, error estimate and reactions only
    where the output requests asked for them; and a modal run with a frequency range has the
    modes found inside it, numbered from 1, or raises NoModesInRange (results.modal)."""
    spec = solved_setup(spec)
    require_readable(mesh)
    densities = body_densities(spec, mesh)
    if spec.analysis == "modal":
        eigenvalues, covered = _eigenvalues(spec, dat)
        shapes = read_mode_shapes(frd, mesh.node_count, len(eigenvalues))
        bodies = read_body_totals(dat, densities)
        modal = summarize_modal(eigenvalues, mesh, calculix, bodies, covered)
        return ModalFields(mesh.node_count, shapes), modal
    if spec.analysis == "steady_thermal":
        thermal, flows = _read_thermal(spec, mesh, frd, dat)
        bodies = read_body_totals(dat, densities)
        return thermal, summarize_thermal(spec, mesh, thermal, flows, calculix, bodies)
    asked = outputs(spec)
    fields = read_fields(frd, mesh.node_count, temperatures=static_temperatures(spec), asked=asked)
    fields = replace(fields, safety_factor=safety_factor_field(spec, mesh, fields))
    # The elements round the nodal von Mises peak keep their points, for the spread (M21.15).
    points = (
        read_point_extremes(
            dat,
            [f"B{tag}" for tag in mesh.bodies],
            mesh.element_count,
            peak_patch(mesh, _argmax(von_mises_field(fields)))[1],
        )
        if asked.stress
        else None
    )
    reactions = read_reactions(spec, mesh, dat) if asked.reactions else None
    bodies = read_body_totals(dat, densities)
    result = summarize(spec, mesh, fields, reactions, calculix, points, bodies)
    if spec.analysis != "thermal_stress":
        return fields, result
    summary = result.model_dump(by_alias=True, exclude_none=True)
    if by_formula(spec):
        # Temperatures given by a formula (M21.14, ADR-293): those the static step took, read
        # back from its result file; no thermal step, so no heat flux or heat flows.
        thermal = read_temperatures(frd, mesh.node_count)
        t = thermal.temperature
        summary["temperature"] = {"min": _at(mesh, t, _argmin(t)), "max": _at(mesh, t, _argmax(t))}
    else:
        thermal, flows = _read_thermal(spec, mesh, frd, dat)
        summary.update(_thermal_summary(spec, mesh, thermal, flows))
    both = replace(fields, thermal=thermal)
    # The table's rows of the temperatures and heat fluxes after the structural ones (M21.11).
    summary["extremes"] = extremes(mesh, both)
    return both, SolveResult.model_validate(summary)


def _eigenvalues(spec: SimulationSpec, dat: Path) -> tuple[list[float], bool | None]:
    """A modal run's eigenvalues; with a frequency range (M21.9) those inside it and whether
    they are every one inside it (None without a range), and NoModesInRange, saying what to
    change, where there is none. CalculiX finds the lowest ``modes`` and keeps those inside
    (results.modal): the range is covered where it has an upper bound and the last mode kept
    is not the last of those it found, so the next lies above the range."""
    lower, upper = frequency_range(spec)
    if lower is None and upper is None:
        return read_eigenvalues(dat), None
    modes = spec.modes or 0
    try:
        kept = read_range_eigenvalues(dat)
    except NoModesInRange:
        given = spec.frequency_range
        assert given is not None
        one = modes == 1
        found = (
            "The solver finds the lowest natural frequency"
            if one
            else f"The solver finds the {modes} lowest natural frequencies"
        )
        if upper is None and given.lower is not None:
            words = (
                f"{found}, and {'it lies' if one else 'all of them lie'} below "
                f"{_quantity(given.lower)}. Ask for more modes."
            )
        elif lower is None and given.upper is not None:
            words = (
                f"{found}, and {'it does not lie' if one else 'none of them lies'} below "
                f"{_quantity(given.upper)}: the range holds none. Widen the frequency range."
            )
        else:
            assert given.lower is not None and given.upper is not None
            words = (
                f"{found}, and {'it does not lie' if one else 'none of them lies'} between "
                f"{_quantity(given.lower)} and {_quantity(given.upper)}: "
                f"{'it lies' if one else 'they all lie'} below the range, or it holds none. Ask "
                "for more modes, or widen the frequency range."
            )
        raise NoModesInRange(words) from None
    return kept.eigenvalues, upper is not None and kept.last < modes


def _quantity(q: Quantity) -> str:
    return f"{q.value:g} {q.unit}"


def read_reactions(spec: SimulationSpec, mesh: VolumeMesh, dat: Path) -> list[Reaction]:
    """The reaction of each support, in spec order (ADR-030, ADR-039, ADR-040, ADR-051).

    The force at each held node, shared between the supports holding it (deck.constraints),
    so a node on the edge between two supports is counted once. CalculiX's figure includes
    every load applied at the held nodes, which is taken back out (deck.applied). An elastic
    support's reaction is the force of its springs, worked out from the displacement of their
    nodes (deck.loads.elastic, M2.6). Moments are summed node by node at the undeformed
    positions (a linear analysis). Where bonds are tied (M4.3), a held node that tied nodes
    follow also carries its share of the tie forces, which CalculiX leaves out of its figure
    and the reader adds back (deck.loads.tie, ADR-060).
    """
    names = support_set_names(spec)
    fitted = cylinders(spec, mesh)
    held = node_constraints(spec, mesh, fitted)
    forces = read_node_forces(dat, REACTION_SET) if held else {}
    applied = applied_nodal_loads(spec, mesh, held)
    for node, (lx, ly, lz) in applied.items():
        if node in forces:
            fx, fy, fz = forces[node]
            forces[node] = (fx - lx, fy - ly, fz - lz)
    if held and spec.bonds:
        frames = node_frames(holds(spec, mesh, fitted))
        tie_list = ties(spec, mesh, frames)
        if any(t.equations for t in tie_list):
            residual = read_node_forces(dat, TIE_SET)
            loads = applied_nodal_loads(spec, mesh, residual)
            for node, (lx, ly, lz) in loads.items():
                fx, fy, fz = residual[node]
                residual[node] = (fx - lx, fy - ly, fz - lz)
            for node, (tx, ty, tz) in tie_forces(tie_list, frames, residual).items():
                if node in forces:
                    fx, fy, fz = forces[node]
                    forces[node] = (fx + tx, fy + ty, fz + tz)
    try:
        nodal = support_node_reactions(spec, mesh, forces, fitted)
    except ValueError as error:
        raise DatError(str(error)) from None
    for k, support in enumerate(spec.supports):
        if isinstance(support, ElasticSupport):
            nodal[k] = _spring_forces(mesh, support, dat, names[k])
    return [_reaction(mesh, s, f) for s, f in zip(spec.supports, nodal, strict=True)]


def _reaction(mesh: VolumeMesh, support: Support, nodal: dict[int, Vector]) -> Reaction:
    # About the area centroid of the support's faces, or, for one on edges only (ADR-105), the
    # length centroid of its edges.
    edges = (
        support.edges if isinstance(support, (FixedSupport, PrescribedDisplacement)) else None
    ) or []
    point = (
        edges_centroid(mesh, edges)
        if not support.faces and edges
        else faces_centroid(mesh, support.faces)
    )
    p = mesh.positions
    force = [0.0, 0.0, 0.0]
    moment = [0.0, 0.0, 0.0]
    origin = [0.0, 0.0, 0.0]
    gross = 0.0
    for node, f in nodal.items():
        gross += norm(f)
        x = (p[3 * node], p[3 * node + 1], p[3 * node + 2])
        about = cross([x[i] - point[i] for i in range(3)], f)
        m0 = cross(x, f)
        for i in range(3):
            force[i] += f[i]
            moment[i] += about[i]
            origin[i] += m0[i]
    return Reaction(
        (force[0], force[1], force[2]),
        (moment[0], moment[1], moment[2]),
        point,
        (origin[0], origin[1], origin[2]),
        gross,
    )


def _spring_forces(
    mesh: VolumeMesh, support: ElasticSupport, dat: Path, name: str
) -> dict[int, Vector]:
    displacements = read_node_displacements(dat, name)
    try:
        return spring_forces(elastic_springs(mesh, support), displacements)
    except KeyError as error:
        raise DatError(f"The solver gave no displacement for node {error.args[0] + 1}.") from None
