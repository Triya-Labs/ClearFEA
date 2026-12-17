# SPDX-License-Identifier: AGPL-3.0-or-later
"""The nodal loads the solver applies, for taking them back out of its reaction output (M2.3).

Physics-critical. CalculiX's RF at a held node is the reaction plus the load applied at that
node (manual section 6.11.5), so the result reader subtracts the loads this module computes:
forces on faces, edges and vertices (M21.9), remote loads, hydrostatic pressures, pressures by
formula, bearing loads and line loads (M21.3) exactly as the deck writes them (*CLOAD), and
uniform pressures (loads/pressure.py) and gravity, acceleration (M21.9) and centrifugal loads
(loads/body.py) the way CalculiX integrates them. The same nodal loads, added up over the whole
mesh, give each load's total force and moment for the balance check (M3.2, ADR-051).
"""

from collections.abc import Iterable
from dataclasses import dataclass

from ..meshing.volume import VolumeMesh
from ..spec.simulation_schema import (
    AccelerationLoad,
    BearingLoad,
    CentrifugalLoad,
    ForceLoad,
    GravityLoad,
    HydrostaticLoad,
    LineLoad,
    PressureFormulaLoad,
    PressureLoad,
    RemoteLoad,
    SimulationSpec,
)
from .common import si
from .coordinates import item_axes
from .elements import full_integration
from .linalg import Vector, cross, norm
from .loads import (
    BodyLoad,
    bearing_nodal_loads,
    body_load,
    body_load_resultant,
    body_nodal_forces,
    densities,
    element_face_pressures,
    force_nodal_loads,
    hydrostatic_nodal_loads,
    line_nodal_loads,
    pressure_faces,
    pressure_formula_nodal_loads,
    pressure_nodal_loads,
    remote_nodal_loads,
)
from .loads.body import gravity_vector, rotation

#: Nodal force components below this fraction of the largest are rounding and set to zero.
ROUNDING = 1e-12


def nodal_loads(spec: SimulationSpec, mesh: VolumeMesh, load: object) -> dict[int, Vector] | None:
    """The nodal forces (N) the deck writes for ``load`` as *CLOAD, or None for a load it writes
    otherwise (a uniform pressure, a body load) or that applies no force."""
    if isinstance(load, ForceLoad):
        return force_nodal_loads(mesh, load, item_axes(spec, load))
    if isinstance(load, RemoteLoad):
        return remote_nodal_loads(mesh, load, item_axes(spec, load))
    if isinstance(load, HydrostaticLoad):
        return hydrostatic_nodal_loads(mesh, load)
    if isinstance(load, PressureFormulaLoad):
        return pressure_formula_nodal_loads(mesh, load)
    if isinstance(load, BearingLoad):
        return bearing_nodal_loads(mesh, load, item_axes(spec, load)).loads
    if isinstance(load, LineLoad):
        return line_nodal_loads(mesh, load, item_axes(spec, load))
    return None


def force_loads(spec: SimulationSpec, mesh: VolumeMesh) -> dict[int, Vector]:
    """The *CLOAD of every node with a force on it, all force, remote, hydrostatic, pressure by
    formula, bearing and line loads added up, in node order."""
    total: dict[int, list[float]] = {}
    for load in spec.loads:
        nodal = nodal_loads(spec, mesh, load)
        if nodal is None:
            continue
        for node, f in nodal.items():
            t = total.setdefault(node, [0.0, 0.0, 0.0])
            for i in range(3):
                t[i] += f[i]
    # A flat six-node triangle's corners carry nothing; the integration leaves about 1e-16 of
    # the force there, which is written as zero.
    size = max((abs(c) for f in total.values() for c in f), default=0.0)
    for f in total.values():
        for i in range(3):
            if abs(f[i]) <= ROUNDING * size:
                f[i] = 0.0
    return {node: (f[0], f[1], f[2]) for node, f in sorted(total.items()) if any(f)}


def applied_nodal_loads(
    spec: SimulationSpec, mesh: VolumeMesh, nodes: Iterable[int]
) -> dict[int, Vector]:
    """Every load applied at ``nodes`` (0-based node -> N); nodes without load are left out."""
    wanted = set(nodes)
    out = {n: list(f) for n, f in force_loads(spec, mesh).items() if n in wanted}
    pressures = element_face_pressures(spec, mesh)
    full = full_integration(spec)
    for n, f in pressure_nodal_loads(mesh, pressures, full).items():
        if n in wanted:
            t = out.setdefault(n, [0.0, 0.0, 0.0])
            for i in range(3):
                t[i] += f[i]
    load = body_load(spec)
    if load is not None:
        for n, f in body_nodal_forces(mesh, densities(spec, mesh), load, wanted, full).items():
            t = out.setdefault(n, [0.0, 0.0, 0.0])
            for i in range(3):
                t[i] += f[i]
    return {n: (f[0], f[1], f[2]) for n, f in sorted(out.items())}


@dataclass(frozen=True)
class Resultant:
    """A load's total force (N), its moment about the origin (N·m), and its gross size (N):
    the sum of the sizes of its nodal forces (of its integration points' forces for a body
    load), which stays the load's size when the load cancels itself, as a pressure all
    round a bore does."""

    force: Vector
    moment: Vector
    gross: float


NO_LOAD = Resultant((0.0, 0.0, 0.0), (0.0, 0.0, 0.0), 0.0)


def _nodal_resultant(mesh: VolumeMesh, loads: dict[int, Vector]) -> Resultant:
    """The total of nodal forces, their moment about the origin and their gross size."""
    force = [0.0, 0.0, 0.0]
    moment = [0.0, 0.0, 0.0]
    gross = 0.0
    p = mesh.positions
    for node, f in loads.items():
        m = cross((p[3 * node], p[3 * node + 1], p[3 * node + 2]), f)
        for i in range(3):
            force[i] += f[i]
            moment[i] += m[i]
        gross += norm(f)
    return Resultant((force[0], force[1], force[2]), (moment[0], moment[1], moment[2]), gross)


def load_resultants(spec: SimulationSpec, mesh: VolumeMesh) -> list[Resultant]:
    """Each load's total force (N), its moment about the origin (N·m) and its gross size, in
    spec order, as the solver applies it: the nodal loads above added up over the mesh. A
    temperature change applies none. DeckError when a load lacks a value."""
    out: list[Resultant] = []
    full = full_integration(spec)
    rho: dict[int, float] | None = None
    for load in spec.loads:
        if isinstance(load, PressureLoad):
            value = si(load.magnitude, "pressure", f"{load.name}: magnitude")
            pressures: dict[tuple[int, int], float] = {}
            for key in pressure_faces(mesh, load.faces):
                pressures[key] = pressures.get(key, 0.0) + value
            out.append(_nodal_resultant(mesh, pressure_nodal_loads(mesh, pressures, full)))
        elif (nodal := nodal_loads(spec, mesh, load)) is not None:
            out.append(_nodal_resultant(mesh, nodal))
        elif isinstance(load, (GravityLoad, AccelerationLoad, CentrifugalLoad)):
            if isinstance(load, GravityLoad):
                field = BodyLoad(gravity_vector(load, item_axes(spec, load)))
            elif isinstance(load, AccelerationLoad):
                # The bodies' inertia: gravity of the frame's acceleration's opposite (M21.9).
                a = gravity_vector(load, item_axes(spec, load))
                field = BodyLoad((0.0 - a[0], 0.0 - a[1], 0.0 - a[2]))
            else:
                r = rotation(load)
                field = BodyLoad((0.0, 0.0, 0.0), r.omega**2, r.point, r.axis)
            if rho is None:
                rho = densities(spec, mesh)
            out.append(Resultant(*body_load_resultant(mesh, rho, field, full)))
        else:
            out.append(NO_LOAD)
    return out
