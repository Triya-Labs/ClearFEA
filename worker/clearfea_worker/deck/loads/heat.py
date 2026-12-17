# SPDX-License-Identifier: AGPL-3.0-or-later
"""Thermal loads and thermal conductivities of a steady-state thermal analysis (M5.1 and
M5.2, ADR-064 and ADR-065). Physics-critical.

A fixed temperature holds every node on its faces, corner and mid-edge, at one absolute
temperature: CalculiX's degree of freedom 11 under *BOUNDARY in a *HEAT TRANSFER step. Faces
with no thermal load are insulated (no heat crosses them), which is CalculiX's default; a
perfectly insulated item (M21.9, ADR-312) names such faces, writes nothing, and is refused where
another thermal load acts on one of them.

The other thermal loads act on element faces and element sets, as CalculiX distributes them:
a heat flux is *DFLUX with the face label Sn (positive into the body), heat generation is
*DFLUX with BF on a body's element set (per unit of volume), convection is *FILM with Fn
(coefficient and sink temperature) and radiation to surroundings at one temperature is
*RADIATE with Rn (emissivity and sink temperature; every face sees only the surroundings).
Each was checked with ccx 2.21 on a meshed bar against its closed form before use. A heat flow
(M21.9, ADR-312) is a total heat in watts written as a heat flux: the heat over the faces' area
as CalculiX integrates a face load on them (face_load_area), so the heat CalculiX applies is the
entered heat to rounding (worker/spikes/heat_check).

Since M20.5b (ADR-217) the same on the 8-node faces of 20-node hexahedra: the element faces
carry the hexahedron's CalculiX face number (``pressure_faces``) and a fixed temperature holds
the eight nodes of each face (``fixed_support_nodes``), both found per element type since
M20.5a; CalculiX integrates a face load with 2 x 2 points on a C3D20R face and 3 x 3 on a C3D20
face (e_c3d_th.f), which the result reader repeats for the heat flows (results/heat.py).
worker/spikes/hex_check solves each on hexahedra against its closed form.
"""

from collections.abc import Collection
from dataclasses import dataclass

from ...meshing.volume import VolumeMesh
from ...spec.simulation_schema import (
    ConvectionLoad,
    FixedTemperatureLoad,
    HeatFlowLoad,
    HeatFluxLoad,
    HeatGenerationLoad,
    InsulatedLoad,
    RadiationLoad,
    SimulationSpec,
)
from ..common import DeckError, si
from ..elements import LOCAL_FACE, Cells, full_integration
from ..faces import QUAD_RULE, QUAD_RULE_2, quad_nodes, quad_shape
from ..linalg import cross, norm
from ..materials import Property, positive, table
from .fixed import fixed_support_nodes
from .force import _triangle_nodes, _triangle_shape
from .pressure import _LOCAL_FACE, _RULE, pressure_faces

#: CalculiX's one-point rule for a distributed load on a three-node triangle: (L1, L2, weight).
CENTROID: tuple[tuple[float, float, float], ...] = ((1 / 3, 1 / 3, 1.0),)


@dataclass(frozen=True)
class FixedTemperature:
    """One fixed temperature: the load, its value in kelvin and its nodes (0-based, sorted)."""

    load: FixedTemperatureLoad
    kelvin: float
    nodes: list[int]


def fixed_temperatures(spec: SimulationSpec, mesh: VolumeMesh) -> list[FixedTemperature]:
    """Every fixed temperature of the setup, in spec order.

    DeckError for a temperature at or below absolute zero, and for a node two fixed
    temperatures hold at different values (faces that share an edge): the solver would keep
    one of them without saying which.
    """
    out: list[FixedTemperature] = []
    owner: dict[int, FixedTemperature] = {}
    for load in spec.loads:
        if not isinstance(load, FixedTemperatureLoad):
            continue
        kelvin = si(load.temperature, "temperature", f'Fixed temperature "{load.name}"')
        if kelvin <= 0.0:
            raise DeckError(
                f'Fixed temperature "{load.name}" is at or below absolute zero. Enter a '
                "temperature above 0 K."
            )
        item = FixedTemperature(load, kelvin, fixed_support_nodes(mesh, load.faces))
        for node in item.nodes:
            other = owner.setdefault(node, item)
            if other.kelvin != kelvin:
                raise DeckError(
                    f'Fixed temperatures "{other.load.name}" and "{load.name}" hold the same '
                    "nodes, on the edge or corner their faces share, at different temperatures. "
                    "Give them the same temperature, or fix the temperature of only one of "
                    "the touching faces."
                )
        out.append(item)
    return out


def conductivities(spec: SimulationSpec, mesh: VolumeMesh) -> dict[str, Property]:
    """Thermal conductivity (W/(m·K)) of every material a body of the mesh uses, by material
    id: its table against temperature where it has one (M5.5, ADR-068), else its one value.
    DeckError for a material without either, or with a value of zero or less."""
    material = {m.id: m for m in spec.materials}
    assigned = {b.tag: b.material for b in spec.bodies}
    out: dict[str, Property] = {}
    for tag in sorted(mesh.bodies):
        m = material.get(assigned.get(tag) or "")
        if m is None:
            raise DeckError(f"Body {tag} has no material. Assign a material to it.")
        if m.id in out:
            continue
        what = f'Material "{m.name}"'
        if m.thermal_conductivity_table is not None:
            out[m.id] = table(
                m.thermal_conductivity_table,
                "thermalConductivity",
                f"{what}: thermal conductivity table",
                positive,
            )
            continue
        if m.thermal_conductivity is None:
            raise DeckError(
                f"{what} has no thermal conductivity. A thermal analysis needs it; enter it."
            )
        k = si(m.thermal_conductivity, "thermalConductivity", f"{what}: thermal conductivity")
        if k <= 0.0:
            raise DeckError(f"{what}: the thermal conductivity must be greater than zero.")
        out[m.id] = k
    return out


#: The face loads of a steady-state thermal analysis other than a fixed temperature (M5.2): the
#: heat flow (M21.9) is written as a heat flux.
type FaceHeatLoad = HeatFluxLoad | HeatFlowLoad | ConvectionLoad | RadiationLoad

#: What each face load is called in messages, and the perfectly insulated item (M21.9), which
#: writes nothing.
FACE_LOAD_KINDS: dict[type, str] = {
    HeatFluxLoad: "Heat flux",
    HeatFlowLoad: "Heat flow",
    ConvectionLoad: "Convection",
    RadiationLoad: "Radiation",
    InsulatedLoad: "Perfectly insulated",
}

#: The face loads that add up where they meet, as the heat flux CalculiX is given.
_ADDED = (HeatFluxLoad, HeatFlowLoad)


def face_heat_loads(spec: SimulationSpec) -> list[FaceHeatLoad]:
    """The heat fluxes, heat flows, convections and radiations of the setup, in spec order."""
    return [
        x
        for x in spec.loads
        if isinstance(x, HeatFluxLoad | HeatFlowLoad | ConvectionLoad | RadiationLoad)
    ]


def insulated(spec: SimulationSpec) -> list[InsulatedLoad]:
    """The setup's perfectly insulated items (M21.9, ADR-312), in spec order."""
    return [x for x in spec.loads if isinstance(x, InsulatedLoad)]


def check_face_heat_loads(spec: SimulationSpec) -> None:
    """DeckError for a face that a fixed temperature holds and another thermal load also acts
    on (the fixed temperature sets the temperature there, so the load would have no effect),
    for a face with two convections or two radiations (CalculiX keeps one of them without
    saying which), and for a face a perfectly insulated item names and any other thermal load
    acts on, so heat crosses it (M21.9)."""
    held = {f: x for x in spec.loads if isinstance(x, FixedTemperatureLoad) for f in x.faces}
    sealed = {f: x for x in insulated(spec) for f in x.faces}
    for face, item in sealed.items():
        if face in held:
            raise DeckError(
                f'Perfectly insulated "{item.name}" names face {face}, which fixed temperature '
                f'"{held[face].name}" holds, so heat crosses it. Remove the face from one of them.'
            )
    seen: dict[tuple[type, int], FaceHeatLoad] = {}
    for load in face_heat_loads(spec):
        kind = FACE_LOAD_KINDS[type(load)]
        for face in load.faces:
            if face in sealed:
                raise DeckError(
                    f'Perfectly insulated "{sealed[face].name}" names face {face}, which '
                    f'{kind.lower()} "{load.name}" acts on, so heat crosses it. Remove the face '
                    "from one of them."
                )
            if face in held:
                raise DeckError(
                    f'{kind} "{load.name}" acts on face {face}, which fixed temperature '
                    f'"{held[face].name}" holds, so it would have no effect. Remove the face '
                    "from one of them."
                )
            if isinstance(load, _ADDED):
                continue  # fluxes and heat flows on the same face add up
            other = seen.setdefault((type(load), face), load)
            if other is not load:
                raise DeckError(
                    f'{kind} "{other.name}" and "{load.name}" both act on face {face}. Give '
                    f"each face one {kind.lower()}; combine them into one if both are meant."
                )


def _ambient(load: ConvectionLoad | RadiationLoad, kind: str) -> float:
    kelvin = si(
        load.ambient_temperature, "temperature", f'{kind} "{load.name}": ambient temperature'
    )
    if kelvin <= 0.0:
        raise DeckError(
            f'{kind} "{load.name}": the ambient temperature is at or below absolute zero. Enter '
            "a temperature above 0 K."
        )
    return kelvin


def face_load_area(
    mesh: VolumeMesh, pairs: list[tuple[int, int]], full: Collection[int] = frozenset()
) -> float:
    """The area (m²) of the (0-based element, CalculiX face number) ``pairs`` as CalculiX
    integrates a face load on them: three points on a six-node triangle, the centroid on a
    three-node one, 2 x 2 Gauss points on the 8-node face of a C3D20R and 3 x 3 on a C3D20's
    (``full`` names the bodies written as C3D20), as results/heat.py integrates a heat flux's
    heat flow. A uniform flux q on the faces then applies q times this area."""
    cells = Cells(mesh)
    p = mesh.positions
    triangle = [
        (w, _triangle_shape(mesh.order, l1, l2)[1])
        for l1, l2, w in (_RULE if mesh.order == 2 else CENTROID)
    ]
    quads = {
        rule: [(w, quad_shape(xi, eta)[1]) for xi, eta, w in rule]
        for rule in (QUAD_RULE, QUAD_RULE_2)
    }
    area = 0.0
    for element, face in pairs:
        if cells.mapping(element).quadrilateral:
            ids = quad_nodes(cells, element, LOCAL_FACE[cells.kind(element).code][face])
            rule = quads[QUAD_RULE if cells.body(element) in full else QUAD_RULE_2]
            scale = 1.0  # the reference square's area, 4, is what the weights add up to
        else:
            base = cells.start(element)
            ids = [mesh.elements[base + k] for k in _triangle_nodes(mesh.order, _LOCAL_FACE[face])]
            rule = triangle
            scale = 0.5  # the reference triangle's area; its weights add up to one
        xyz = [(p[3 * n], p[3 * n + 1], p[3 * n + 2]) for n in ids]
        for w, d in rule:
            t1 = [sum(d[k][0] * xyz[k][i] for k in range(len(ids))) for i in range(3)]
            t2 = [sum(d[k][1] * xyz[k][i] for k in range(len(ids))) for i in range(3)]
            area += scale * w * norm(cross(t1, t2))
    return area


def heat_flow_flux(
    mesh: VolumeMesh, load: HeatFlowLoad, full: Collection[int] = frozenset()
) -> tuple[float, float, float]:
    """A heat flow's heat (W, positive into the body), the uniform heat flux (W/m²) that
    applies it on its faces as CalculiX integrates them, and that area (m², face_load_area).
    DeckError when it has no value or its faces no area in the mesh."""
    heat = si(load.flow, "heatFlow", f'Heat flow "{load.name}"')
    area = face_load_area(mesh, pressure_faces(mesh, load.faces), full)
    if not area > 0.0:
        raise DeckError(
            f'Heat flow "{load.name}": its faces have no area in the mesh. Mesh the simulation '
            "again."
        )
    return heat, heat / area, area


def element_face_fluxes(
    spec: SimulationSpec, mesh: VolumeMesh, full: Collection[int] | None = None
) -> dict[tuple[int, int], float]:
    """The heat flux (W/m², positive into the body) on each (0-based element, CalculiX face
    number) of every heat flux and heat flow load (M21.9: its heat over its faces' area,
    heat_flow_flux), fluxes on the same element face added up (conduction with fixed
    conductivity is linear), in key order. ``full`` names the bodies written as C3D20,
    elements.full_integration(spec) unless given. DeckError when a load has no value."""
    if full is None:
        full = full_integration(spec)
    flux: dict[tuple[int, int], float] = {}
    for load in spec.loads:
        if isinstance(load, HeatFluxLoad):
            value = si(load.flux, "heatFlux", f'Heat flux "{load.name}"')
        elif isinstance(load, HeatFlowLoad):
            value = heat_flow_flux(mesh, load, full)[1]
        else:
            continue
        for key in pressure_faces(mesh, load.faces):
            flux[key] = flux.get(key, 0.0) + value
    return dict(sorted(flux.items()))


@dataclass(frozen=True)
class FaceExchange:
    """A convection or a radiation: the load, its ambient temperature (K), its coefficient
    (W/(m²·K)) or emissivity, and its (0-based element, CalculiX face number) pairs."""

    load: ConvectionLoad | RadiationLoad
    ambient: float
    value: float
    faces: list[tuple[int, int]]


def convections(spec: SimulationSpec, mesh: VolumeMesh) -> list[FaceExchange]:
    """Every convection of the setup, in spec order; DeckError for a missing value, a
    coefficient of zero or less, or an ambient temperature at or below absolute zero."""
    out = []
    for load in spec.loads:
        if not isinstance(load, ConvectionLoad):
            continue
        h = si(
            load.coefficient, "heatTransferCoefficient", f'Convection "{load.name}": coefficient'
        )
        if h <= 0.0:
            raise DeckError(f'Convection "{load.name}": the coefficient must be greater than zero.')
        out.append(
            FaceExchange(load, _ambient(load, "Convection"), h, pressure_faces(mesh, load.faces))
        )
    return out


def radiations(spec: SimulationSpec, mesh: VolumeMesh) -> list[FaceExchange]:
    """Every radiation of the setup, in spec order; DeckError for a missing value, an
    emissivity outside (0, 1], or an ambient temperature at or below absolute zero."""
    out = []
    for load in spec.loads:
        if not isinstance(load, RadiationLoad):
            continue
        if load.emissivity is None:
            raise DeckError(f'Radiation "{load.name}" has no emissivity. Enter one before running.')
        if not 0.0 < load.emissivity <= 1.0:
            raise DeckError(
                f'Radiation "{load.name}": the emissivity must be greater than 0 and at most 1.'
            )
        out.append(
            FaceExchange(
                load, _ambient(load, "Radiation"), load.emissivity, pressure_faces(mesh, load.faces)
            )
        )
    return out


def heat_generation(spec: SimulationSpec, mesh: VolumeMesh) -> dict[int, float]:
    """The heat generated (W/m³) in each body tag of every heat generation load, loads on the
    same body added up, in tag order. DeckError for a load with no bodies or no value, or with
    a body the mesh does not have."""
    out: dict[int, float] = {}
    for load in spec.loads:
        if not isinstance(load, HeatGenerationLoad):
            continue
        what = f'Heat generation "{load.name}"'
        if not load.bodies:
            raise DeckError(f"{what} has no bodies. Pick the bodies that produce the heat.")
        unknown = sorted(set(load.bodies) - set(mesh.bodies))
        if unknown:
            raise DeckError(
                f"{what} uses bodies {unknown}, which the mesh does not have. The setup and the "
                "mesh belong to different geometries; mesh the simulation again."
            )
        value = si(load.power, "heatGeneration", what)
        for tag in load.bodies:
            out[tag] = out.get(tag, 0.0) + value
    return dict(sorted(out.items()))
