# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Simulation = Annotated[Any, Field(title="Simulation")]
"""
The SimulationSpec, the one document that describes a simulation's setup (docs/ARCHITECTURE.md section 4, ADR-006, ADR-026), and the wire shapes of /api/simulations. Physical quantities are stored as the user typed them, { value, unit }, and converted to SI only by the deck generator. A spec may be incomplete (null values, items without faces) so the setup can be saved as it is built; pre-run validation (M1.12) lists what is missing. Each message is a definition under $defs.
"""


class Quantity(BaseModel):
    """
    A physical value exactly as the user entered it. unit is a symbol from packages/spec/units.json of the kind the field names; a unit of the wrong kind is refused when the spec is saved.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    value: float
    unit: Annotated[str, Field(max_length=20, min_length=1)]


type OptionalQuantity = Quantity | None
"""
A Quantity, or null until the user has entered it.
"""


type ItemId = Annotated[str, Field(pattern="^[A-Za-z0-9_-]{1,64}$")]
"""
Identifier of a material, support or load, chosen by the client and unique within the spec.
"""


type ItemName = Annotated[str, Field(max_length=100, min_length=1)]
"""
The name shown in the simulation tree and the report.
"""


type FaceTags = list[int]
"""
Face tags from the geometry's topology.json (ARCHITECTURE.md section 3). Empty while the user has not picked any.
"""


type EdgeTags = list[int]
"""
Edge tags from the geometry's topology.json (M2.8). A fixed support or a prescribed displacement may hold edges as well as faces, or instead of them (ADR-105); absent or empty when it holds none.
"""


type AnalysisType = Literal["linear_static", "steady_thermal", "thermal_stress", "modal"]
"""
linear_static: small-displacement linear elastic static analysis, one load step, or one static step per load case when the spec has loadCases (M21.4, ADR-317). steady_thermal: steady-state heat conduction, one step (M5.1, ADR-064), with convection and radiation from faces (M5.2); it solves temperatures only, so it uses thermal loads and no supports. thermal_stress: a steady-state thermal step followed by a linear static step on the temperatures it solved, in one deck (M5.4, ADR-067); it uses supports, the structural loads other than a uniform temperature change, and the thermal loads, and needs the spec's stressFreeTemperature. With the spec's temperatureField (M21.14, ADR-293) its static step takes the temperatures that field gives instead, there is no thermal step, and it takes no thermal load. modal: the natural frequencies of the bodies as they are held, one *FREQUENCY step (M6.1, ADR-070); it uses supports and no loads, and needs the spec's modes; bodies no support holds have rigid-body modes at or near zero.
"""


class BodyAssignment(BaseModel):
    """
    A body of the geometry and the material it is made of. Every body of the geometry appears exactly once.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: int
    """
    Body (volume) tag from topology.json.
    """
    material: ItemId | None
    """
    Id of an entry in materials; null until one is assigned.
    """
    name: ItemName | None = None
    """
    The name the user gave the body (M20.10e, ADR-222), shown wherever the body is named instead of its part name from the STEP file. Absent while the body keeps the file's name, and in specs saved before M20.10e.
    """
    colour: Annotated[str | None, Field(pattern="^#[0-9a-f]{6}$")] = None
    """
    The colour the viewer draws the body in on the geometry and the mesh (M20.10e, ADR-222), as #rrggbb. Absent for the viewer's own grey, and in specs saved before M20.10e. Nothing but the viewer reads it.
    """


type BondStatus = Literal["detected", "accepted", "removed"]
"""
detected: found by bond detection and not yet reviewed; it is tied. accepted: the user reviewed it and keeps it; it is tied. removed: the user removed it; it is not tied, and stays listed so it can be restored.
"""


class Bond(BaseModel):
    """
    A candidate bond of the geometry (topology.json bonds, M4.2) and what the user decided about it: its review and, once swapped, which face follows (M20.27). A bond is identified by its two faces.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    faces: Annotated[list[int], Field(max_length=2, min_length=2)]
    """
    The two face tags of a candidate bond, smaller first.
    """
    status: BondStatus
    area: Annotated[float | None, Field(ge=0.0)] = None
    """
    Square metres over which the faces lie within the detection tolerance, as Re-detect found it (M20.13a). Absent for a bond of the preparation's own candidates, whose topology.json holds it.
    """
    gap: Annotated[float | None, Field(ge=0.0)] = None
    """
    Largest distance, in metres, at which a point of one face stands off the other face's body over that area, as Re-detect found it (M20.13a, SPEC 7.1). 0 where the faces touch.
    """
    overlap: Annotated[float | None, Field(ge=0.0)] = None
    """
    Largest depth, in metres, at which a point of one face lies inside the other face's body over that area (a penetration), as Re-detect found it (M20.13a, SPEC 7.1). 0 where the faces do not cross.
    """
    slave: int | None = None
    """
    The face of the pair whose nodes follow the other face (the slave of SPEC 7.1), as the user chose it with Swap sides (M20.27, ADR-255): one of faces. The deck ties this face's nodes to the other face, whatever the two meshes are. Absent, as in every setup saved before M20.27 and every pair the user has not swapped: the deck picks the face with the finer mesh (ADR-219).
    """


class BondDetection(BaseModel):
    """
    How the bonds of a setup were found (SPEC 7.1, M20.13a, ADR-249): the detection tolerance, a length quantity greater than zero, and the preparation they were found on. redetected: true when the user found them again with Re-detect, so bonds lists exactly the candidates found then, each with its area, gap and overlap; false when they are the preparation's own candidates (topology.json, found at its bondTolerance). Absent in a setup whose bonds follow its preparation; a run's frozen spec always has it (runs made before M20.13a excepted). The deck ties a slave node within the tolerance of its master face, never less than a tenth of the master element's edge.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tolerance: Quantity
    preparation_id: Annotated[str, Field(alias="preparationId", max_length=100, min_length=1)]
    redetected: bool


class BondNodes(BaseModel):
    """
    How the nodes of one bond were tied in a run (SPEC 7.1, M20.13a): the bond's faces, the slave face whose nodes follow the other, its node count, the nodes tied, those held in every direction by supports (or at a fixed temperature, for a thermal run) with nothing left to tie, those left untied because another bond ties them already where three bodies meet, and the unmatched ones: farther from the master face than the detection tolerance (CalculiX's WarnNodeMissMasterIntersect), shown as a Warning.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    faces: Annotated[list[int], Field(max_length=2, min_length=2)]
    slave: int
    nodes: Annotated[int, Field(ge=0)]
    tied: Annotated[int, Field(ge=0)]
    held: Annotated[int, Field(ge=0)]
    shared: Annotated[int, Field(ge=0)]
    unmatched: Annotated[int, Field(ge=0)]
    finer: int | None = None
    """
    The face of the bond whose mesh is finer on the run's mesh by the finer-side rule's margin (its mean element face under three quarters of the other's, ADR-219), given only when the setup chose the bond's slave (Bond.slave, M20.27, ADR-255) and the two meshes differ by that margin: where it is not the slave, the coarser face followed by the user's choice, which the bonds panel and the report say. Absent for a bond left to the rule, for one whose two faces are meshed alike (the rule then names a face by its area or tag, and either side is as accurate), and for runs solved before M20.27.
    """


class DetectBondsRequest(BaseModel):
    """
    Body of POST /api/simulations/{id}/bonds/detect (SPEC 7.1 Re-detect, M20.13a): the detection tolerance, a length quantity greater than zero and under 1 % of the model's size. Answered with the prepare job that finds the bonds on the simulation's preparation (JobStatusResponse, 202); PUT /api/simulations/{id}/bonds/detection with its id writes them into the setup.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tolerance: Quantity


class ApplyBondDetectionRequest(BaseModel):
    """
    Body of PUT /api/simulations/{id}/bonds/detection (M20.13a): the succeeded Re-detect job whose bonds become the setup's. The review of a pair found again is kept; a pair found for the first time is detected; a pair no longer found leaves the list. Answered with the SimulationResponse.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    job_id: Annotated[str, Field(alias="jobId", max_length=100, min_length=1)]


type PoissonsRatio = Annotated[float, Field(gt=-1.0, lt=0.5)]
"""
Poisson's ratio, dimensionless, between -1 and 0.5 exclusive; null until entered.
"""


class PropertyTableRow(BaseModel):
    """
    One row of a property table: a temperature and the property's value there, as typed in the table's units; either is null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    temperature: float | None
    value: float | None


class PropertyTable(BaseModel):
    """
    A material property that varies with temperature (M5.5, ADR-068): rows of a temperature and the value there, in rising temperature, at least two. Between rows the value is interpolated linearly; below the first row and above the last it is the first and last value (as CalculiX does). temperatureUnit is a temperature unit and unit a unit of the property's kind from packages/spec/units.json; unit is absent for Poisson's ratio. Used in place of the material's single value by steady-state thermal and thermal stress analyses, whose temperatures are solved; a linear static analysis uses the single value.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    temperature_unit: Annotated[str, Field(alias="temperatureUnit", max_length=20, min_length=1)]
    unit: Annotated[str | None, Field(max_length=20, min_length=1)] = None
    rows: Annotated[list[PropertyTableRow], Field(max_length=50)]


class ExpansionTable(BaseModel):
    """
    A thermal expansion coefficient that varies with temperature (M5.5, ADR-068): a PropertyTable of mean (secant) coefficients, each measured from referenceTemperature, as handbooks print them: the thermal strain at T is alpha(T) (T - referenceTemperature), counted from the stress-free temperature. referenceTemperature is a temperature quantity, null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    temperature_unit: Annotated[str, Field(alias="temperatureUnit", max_length=20, min_length=1)]
    unit: Annotated[str, Field(max_length=20, min_length=1)]
    rows: Annotated[list[PropertyTableRow], Field(max_length=50)]
    reference_temperature: Annotated[OptionalQuantity, Field(alias="referenceTemperature")]


class MaterialReference(BaseModel):
    """
    A document the material library cites.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: Annotated[str, Field(min_length=1)]
    citation: Annotated[str, Field(min_length=1)]
    links: list[str]


type LinearisationMethod = Literal["asme", "en"]
"""
How a classification line is linearised (SPEC 11.4; M21.1, ADR-286). asme: ASME VIII-2 Annex 5-A, bending only for the local hoop (y) and meridional (z) normal stresses, the through-thickness normal stress and the three shears membrane only, equivalent stress von Mises. en: EN 13445-3 Annex C, bending for all six components, equivalent stress Tresca.
"""


type SelectionEntity = Literal["bodies", "faces", "edges", "elements"]
"""
What a saved selection holds: bodies, faces or edges of the preparation, by their topology.json tags (M20.10d, ADR-231); or elements of one mesh, by their index in its mesh.bin (M20.9c, ADR-245), which scope nothing.
"""


class SavedSelection(BaseModel):
    """
    A named set of bodies, faces or edges of the simulation's preparation (SPEC 3.3, M20.10d, ADR-231), or of elements of one of its meshes (SPEC 4.4, M20.9c, ADR-245). origin: manual when the user made it, imported when it came from an NS_ name in the CAD file (SPEC 3.1). Items scoped by it (their selection) hold its tags, which the API writes again from it whenever the setup is saved; the deck reads the items' own tags, never the selection.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    entity: SelectionEntity
    tags: list[int]
    origin: Literal["manual", "imported"]
    mesh: Annotated[str | None, Field(min_length=1)] = None
    """
    For a selection of elements: the mesh whose elements, by their index in its mesh.bin, the tags are (M20.9c, ADR-245). Absent for bodies, faces and edges. Once the simulation's meshes no longer include it, the selection still names its elements but shows none.
    """


type SelectionRef = ItemId
"""
The id of the saved selection that scopes the item (SPEC 7, "Scoping method: Saved selection"; M20.10d, ADR-231): the item's faces, edges or bodies, whichever the selection holds, are the selection's tags. Absent when the item is scoped by picking in the viewer, and in specs saved before M20.10d.
"""


type Suppressed = bool
"""
True when the item is left out of the solve as if it were deleted, and kept in the setup with the Suppressed mark (SPEC 8.2, 9.2; M21.9, ADR-312): the solver input, the pre-run checks and the run's results leave it out. Absent or false: the item is solved, as every item saved before M21.9.
"""


class FixedSupport(BaseModel):
    """
    All displacement components of the nodes of its faces and edges held at zero. An edge holds the nodes along it (a line support, ADR-105).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["fixed"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    edges: EdgeTags | None = None


type DisplacementComponent = Quantity | Literal["free"] | None
"""
One component of a prescribed displacement, along a global axis or an axis of the support's coordinate system: a length quantity (zero holds it, any other value moves the faces by that much), "free" when the component is not prescribed, or null until the user has chosen.
"""


class FrictionlessSupport(BaseModel):
    """
    Each face held against moving along its own normal and free to slide in its plane, in both directions (it does not lift off). The support for symmetry planes. Flat faces only (DECISIONS.md, gate scope).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["frictionless"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags


class SymmetrySupport(BaseModel):
    """
    A plane of symmetry of the model (SPEC 8.1's symmetry region; M21.9, ADR-312): each flat face held against moving along its own normal and free in its plane, written to the solver exactly as a frictionless support. Flat faces only. Antisymmetry is not offered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["symmetry"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags


class ElasticSupport(BaseModel):
    """
    The faces rest on an elastic foundation (M2.6): at every point the foundation pushes back along the face's normal with a pressure equal to the stiffness times the displacement along the normal, in both directions (it does not lift off). It does not resist sliding along the faces. Written as grounded springs along the normal at each node, each with the stiffness times the node's share of the face area.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["elastic"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    stiffness: OptionalQuantity
    """
    Foundation stiffness, the pressure per unit of normal displacement, a foundationStiffness quantity greater than zero.
    """


type CylindricalComponent = Literal["fixed", "free"]
"""
One direction of a cylindrical support: "fixed" holds the faces in it, "free" leaves it to the solution.
"""


class CylindricalSupport(BaseModel):
    """
    Cylindrical faces held in the radial, tangential and axial directions of each face's own cylinder, each fixed or free (SPEC 8.1; M21.2, ADR-291); a new one holds the radial direction only. At every node of a face the radial direction points away from the cylinder's axis, the axial one along it, and the tangential one round it. The deck generator finds each face's axis from the mesh, the cylinder the solver sees, and refuses a face whose nodes do not lie on one. At least one direction must be fixed before a run.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["cylindrical"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    radial: CylindricalComponent
    tangential: CylindricalComponent
    axial: CylindricalComponent


class PressureLoad(BaseModel):
    """
    A uniform pressure normal to each face. A positive magnitude pushes on the face towards the body (along the inward normal), as a fluid does; a negative one pulls (suction).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["pressure"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    magnitude: Quantity | None
    """
    A pressure quantity; null until entered.
    """


class Formula(BaseModel):
    """
    A value given by a formula in the position x, y, z (M21.14, ADR-293), as the user typed it: the expression, the length unit x, y and z are in, and the unit of the value it gives, a symbol from packages/spec/units.json of the kind the field that holds the formula names. The expression is evaluated at the undeformed position of each node, in global axes, with the grammar of packages/spec/src/formula.ts and worker/clearfea_worker/deck/formula.py (numbers, x, y, z, pi, + - * / and ^ or ** for a power, parentheses, and the functions sqrt, abs, exp, ln, log10, sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, min and max; angles in radians; names in either case); empty until entered. Every value it takes on the way must be a finite number.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    expression: Annotated[str, Field(max_length=500)]
    length_unit: Annotated[str, Field(alias="lengthUnit", max_length=20, min_length=1)]
    unit: Annotated[str, Field(max_length=20, min_length=1)]


class TemperatureField(BaseModel):
    """
    The temperatures the static step of a thermal stress analysis takes in place of its thermal step's (M21.14, ADR-293): a formula T(x, y, z) whose unit is an absolute temperature unit (with its offset: 20 °C is 293.15 K), evaluated at every node. The thermal strain is the thermal expansion times this temperature minus the stress-free one, and a property given against temperature is read at it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    type: Literal["formula"]
    formula: Formula


class TemperatureLoad(BaseModel):
    """
    A uniform temperature change of every body from the stress-free state (M2.7): each material expands by its thermal expansion coefficient times the change, and the supports resist it. change is a temperatureDifference quantity, null until entered; a fall is negative. One per setup.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["temperature"]
    name: ItemName
    suppressed: Suppressed | None = None
    change: OptionalQuantity


class FixedTemperatureLoad(BaseModel):
    """
    The faces held at one temperature in a steady-state thermal analysis (M5.1, ADR-064). temperature is an absolute temperature quantity (with its offset: 20 °C is 293.15 K), null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["fixed_temperature"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    temperature: OptionalQuantity


class HeatFluxLoad(BaseModel):
    """
    A uniform heat flux through faces in a steady-state thermal analysis (M5.2). flux is a heatFlux quantity, positive into the body and negative out of it, null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["heat_flux"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    flux: OptionalQuantity


class HeatFlowLoad(BaseModel):
    """
    A total heat flow through faces in a steady-state thermal analysis (SPEC 8.1; M21.9, ADR-312), spread over them as a uniform heat flux: the flow over the faces' area. flow is a heatFlow quantity, positive into the body and negative out of it, null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["heat_flow"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    flow: OptionalQuantity


class ConvectionLoad(BaseModel):
    """
    Convection from faces to a surrounding fluid in a steady-state thermal analysis (M5.2): the heat leaving a face is coefficient x (surface temperature - ambientTemperature). coefficient is a heatTransferCoefficient quantity greater than zero; ambientTemperature an absolute temperature quantity above 0 K; each null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["convection"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    coefficient: OptionalQuantity
    ambient_temperature: Annotated[OptionalQuantity, Field(alias="ambientTemperature")]


type Emissivity = Annotated[float, Field(gt=0.0, le=1.0)]


class RadiationLoad(BaseModel):
    """
    Radiation from faces to surroundings at one temperature in a steady-state thermal analysis (M5.2): the heat leaving a face is emissivity x Stefan-Boltzmann constant x (surface temperature^4 - ambientTemperature^4), every face seeing only the surroundings. emissivity is dimensionless, above 0 and at most 1; ambientTemperature an absolute temperature quantity above 0 K; each null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["radiation"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    emissivity: Emissivity | None
    ambient_temperature: Annotated[OptionalQuantity, Field(alias="ambientTemperature")]


class HeatGenerationLoad(BaseModel):
    """
    Heat produced uniformly inside bodies in a steady-state thermal analysis (M5.2). bodies are body tags of the geometry, empty until picked; power is a heatGeneration quantity (per unit of volume), negative for heat absorbed, null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["heat_generation"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    bodies: list[int]
    power: OptionalQuantity


class InsulatedLoad(BaseModel):
    """
    Faces through which no heat flows (SPEC 8.1's perfectly insulated; M21.9, ADR-312). A face with no thermal condition is insulated already, so the item writes nothing to the solver: it records that the faces are meant to be insulated, and the solver input is refused while another thermal condition acts on one of them.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["insulated"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags


class AxisPoint(BaseModel):
    """
    A point in global coordinates; each coordinate a length quantity, null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    x: OptionalQuantity
    y: OptionalQuantity
    z: OptionalQuantity


class AxisDirection(BaseModel):
    """
    A direction in global axes, dimensionless and of any length other than zero; each component null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    x: float | None
    y: float | None
    z: float | None


class CoordinateSystem(BaseModel):
    """
    A local Cartesian coordinate system (M16.1, ADR-116, ADR-138) whose axes the components of a force, a remote load, gravity or a prescribed displacement can be given in. Its x axis points along xDirection; its y axis is the part of xyDirection at right angles to x; its z axis is x × y, so the system is right-handed. Both directions are dimensionless, of any length other than zero, in global axes, and must not be parallel. origin is a point in global coordinates; it does not change a direction, and the result components of a later task are measured about it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["cartesian"]
    name: ItemName
    origin: AxisPoint
    """
    The system's origin.
    """
    x_direction: Annotated[AxisDirection, Field(alias="xDirection")]
    """
    The direction of the system's x axis.
    """
    xy_direction: Annotated[AxisDirection, Field(alias="xyDirection")]
    """
    A direction in the system's x-y plane, not along x; the y axis is its part at right angles to x.
    """


type CoordinateSystemRef = ItemId | None
"""
Id of an entry in the spec's coordinateSystems whose axes the item's components are given in (M16.1); absent or null for the global axes.
"""


class CentrifugalLoad(BaseModel):
    """
    Every body spinning steadily about an axis: a body force density times angular velocity squared times the distance from the axis, pointing away from it. The sense of rotation does not matter. One per setup.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["centrifugal"]
    name: ItemName
    suppressed: Suppressed | None = None
    angular_velocity: Annotated[OptionalQuantity, Field(alias="angularVelocity")]
    """
    An angular velocity quantity; null until entered.
    """
    axis_point: Annotated[AxisPoint, Field(alias="axisPoint")]
    """
    A point on the axis of rotation.
    """
    axis_direction: Annotated[AxisDirection, Field(alias="axisDirection")]
    """
    The direction of the axis of rotation.
    """


class Components(BaseModel):
    """
    Components along the global x, y and z axes; each a quantity, null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    x: OptionalQuantity
    y: OptionalQuantity
    z: OptionalQuantity


class RemoteLoad(BaseModel):
    """
    A force and a moment acting at a reference point, carried to the faces as the statically equivalent linear traction (a deformable, distributing connection; consistent nodal loads in the deck). The force acting at the point also turns the faces about it. Force components are force quantities, moment components moment quantities, in global axes, or in the axes of its coordinateSystem (M16.1), and right-handed; each null until entered. The reference point is in global coordinates either way.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["remote"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    point: AxisPoint
    """
    The reference point the force and moment act at.
    """
    force: Components
    """
    The force at the reference point.
    """
    moment: Components
    """
    The moment at the reference point.
    """
    coordinate_system: Annotated[CoordinateSystemRef | None, Field(alias="coordinateSystem")] = None


class HydrostaticLoad(BaseModel):
    """
    The pressure of a still fluid on the faces: p = density × (gravity · (x − s)) at a point x at or below the free surface through s, zero above it. The fluid is on the outside of each face, so the pressure pushes on the face towards the body. Consistent nodal loads in the deck. Each value null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["hydrostatic"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    fluid_density: Annotated[OptionalQuantity, Field(alias="fluidDensity")]
    """
    The fluid's density, a density quantity.
    """
    gravity: Components
    """
    The acceleration of gravity acting on the fluid, acceleration quantities in global axes (z = -1 g for gravity downwards along z). Depth is measured along it; it is not applied to the bodies (add a gravity load for their weight).
    """
    free_surface: Annotated[AxisPoint, Field(alias="freeSurface")]
    """
    A point on the fluid's free surface, the plane normal to gravity where the pressure is zero.
    """


class BearingLoad(BaseModel):
    """
    A force on cylindrical faces carried as a bearing's pressure (SPEC 9.1; M21.3, ADR-296): a pressure p0 cos θ normal to the faces on the half of them the force pushes on and none on the other half, where θ is the angle round the faces' axis from the force's direction and p0 makes the pressure add up to the force. The axis is found from the mesh as a cylindrical support's is (ADR-291), so the faces must lie on one cylinder; on a bore the pressure pushes away from the axis, on a shaft towards it. The force must be at right angles to the axis: a bearing load carries no axial force. Each component is a force quantity in the x, y and z directions of the global axes, or of its coordinateSystem, null until entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["bearing"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    x: OptionalQuantity
    y: OptionalQuantity
    z: OptionalQuantity
    coordinate_system: Annotated[CoordinateSystemRef | None, Field(alias="coordinateSystem")] = None


class LineLoad(BaseModel):
    """
    A force per unit length along edges (SPEC 9.1's line pressure; M21.3, ADR-296), the same at every point of them, in the x, y and z directions of the global axes or of its coordinateSystem; each component a forcePerLength quantity, null until entered. Consistent nodal loads along the edges' mesh segments, which add up to the force per length times the edges' length. edges are edge tags of the geometry, empty until picked.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["line"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    edges: list[int]
    x: OptionalQuantity
    y: OptionalQuantity
    z: OptionalQuantity
    coordinate_system: Annotated[CoordinateSystemRef | None, Field(alias="coordinateSystem")] = None


class PressureFormulaLoad(BaseModel):
    """
    A pressure normal to each face that varies with the position (SPEC 9.1's spatially varying pressure; M21.3, ADR-296): a formula p(x, y, z) whose unit is a pressure unit, evaluated on the undeformed faces in global axes. A positive value pushes on the face towards the body, a negative one pulls, as a uniform pressure does. Consistent nodal loads in the deck; where the formula changes sign inside an element face, the face is split so that the change is followed closely, as a hydrostatic pressure's free surface is.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["pressure_formula"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    formula: Formula


type LocalMeshScope = Literal["faces", "edges", "bodies", "vertices"]
"""
What a local mesh size applies to: faces, edges or bodies of the geometry, by their topology.json tags, or vertices of the geometry, by where they are (M20.4c, ADR-226; topology.json lists no vertices).
"""


type LocalSizeBehaviour = Literal["soft", "hard"]
"""
How a local size holds (SPEC 4.2, M20.4c, ADR-226). soft: the size is the largest an element on the entity may have, and curvature and proximity capture may make it finer there. hard: the entity's own mesh has that size and nothing automatic changes it; a finer local size on the same entity still wins. Both grow to the global size away from the entity, and neither is held up by the global minimum.
"""


class LocalMeshSize(BaseModel):
    """
    A smaller element size on some faces, edges, bodies or vertices (M2.8, ADR-045; vertices M20.4c). The mesh grows from it to the global size away from them.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    selection: SelectionRef | None = None
    scope: LocalMeshScope
    tags: list[int]
    """
    Face, edge or body tags, as scope says; empty until picked, and always empty for vertices.
    """
    points: list[AxisPoint] | None = None
    """
    For scope vertices: where each vertex is, in global coordinates (a vertex of the geometry within a millionth of the model's size of it). Absent for the other scopes.
    """
    size: Quantity | None
    """
    Element size on them, a length quantity greater than zero and no larger than the global size; null until entered.
    """
    behaviour: LocalSizeBehaviour | None = None
    """
    Soft or hard (M20.4c). Absent in specs saved before M20.4c, which means soft.
    """


type MeshPreset = Literal["mechanical", "nonlinear", "custom"]
"""
What sets the curvature angle, the growth and the minimum size together (SPEC 4.1, M20.4c, ADR-226). mechanical: the default. nonlinear: a growth of 1.2, half the curvature angle and half the minimum size. custom: mechanical's values, with any of minSize, curvatureAngle and growth set by hand.
"""


type MeshAlgorithm = Literal["automatic", "delaunay", "frontal", "hxt"]
"""
The volume mesher (SPEC 4.2, an L3 setting). automatic: Delaunay on one thread, so the same settings give the same mesh. delaunay: the same. frontal: Gmsh's frontal mesher, on one thread. hxt: Gmsh's HXT, on one thread; its mesh may differ between two runs of the same settings.
"""


class MeshSizing(BaseModel):
    """
    The sizing set of SPEC 4.1 and 4.2 (M20.4c, ADR-226). Absent in specs saved before M20.4c, which keep the sizing they had: the global size as a custom maximum, no curvature or proximity capture, and the growth the mesher had then. With it, the global maximum is the mesh's size when one is entered (a custom maximum) and otherwise follows fineness, as the engine maps it: a fraction of the model's diagonal, 6.6 percent at 1, 3.1 percent at 5 and 1.2 percent at 10, evenly on a log scale.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    preset: MeshPreset
    fineness: Annotated[int, Field(ge=1, le=10)]
    """
    1 (very coarse) to 10 (very fine), 5 by default; step n is the engine's fineness of 10 n percent. It also scales the automatic curvature angle and the minimum size, unless the mesh's size is entered.
    """
    min_size: Annotated[OptionalQuantity | None, Field(alias="minSize")] = None
    """
    The global minimum size, for the custom preset only; absent or null for the preset's (the maximum over 20, scaled with fineness). Never larger than the maximum. A local size below it is not held up by it.
    """
    curvature: bool | None = None
    """
    Curvature capture; absent means on.
    """
    curvature_angle: Annotated[float | None, Field(alias="curvatureAngle", ge=3.0, le=90.0)] = None
    """
    Degrees of arc an element may span on a curved face or edge, 3 to 90, for the custom preset only; absent or null for the automatic angle (36 degrees for quadratic elements and 18 for linear at fineness 5, finer with fineness; half that in the nonlinear preset).
    """
    growth: Annotated[float | None, Field(ge=1.05, le=3.0)] = None
    """
    The largest ratio between the sizes of neighbouring elements, 1.05 to 3, for the custom preset only; absent or null for the preset's (1.5 mechanical, 1.2 nonlinear). Local sizes grow to the global size at the same ratio.
    """
    proximity: bool | None = None
    """
    Proximity capture: elements across every narrow gap between faces of the same body; absent means on.
    """
    cells_across: Annotated[int | None, Field(alias="cellsAcross", ge=1, le=10)] = None
    """
    Elements across a narrow gap when proximity is on, 1 to 10; absent means 1. A gap is narrow when it is less than this many global maximum sizes across.
    """
    algorithm: MeshAlgorithm | None = None
    """
    Absent means automatic.
    """


class EdgeDivisions(BaseModel):
    """
    A fixed number of elements along each of some edges (SPEC 4.2, M20.4c). The mesh around grows from the edge's element length to the global size.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    tags: list[int]
    """
    Edge tags; empty until picked.
    """
    count: Annotated[int | None, Field(ge=1, le=1000)]
    """
    Elements along each edge, 1 to 1000; null until entered.
    """


type MeshRegionShape = Literal["sphere", "box"]
"""
sphere: a ball around centre of radius. box: a box along the global axes around centre, extents long in x, y and z.
"""


class MeshRegion(BaseModel):
    """
    A region of influence (SPEC 4.2, M20.4c): elements of size or smaller inside it, growing to the global size outside it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    shape: MeshRegionShape
    centre: AxisPoint
    radius: OptionalQuantity | None = None
    """
    For a sphere: its radius, greater than zero.
    """
    extents: AxisPoint | None = None
    """
    For a box: its length along x, y and z, each greater than zero.
    """
    size: OptionalQuantity
    """
    Element size inside the region, no larger than the global size; null until entered.
    """


class GapRefinement(BaseModel):
    """
    Elements across the gap between two faces of a body (SPEC 4.2, M20.4c). Proximity capture of the sizing set does the same for every narrow gap.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    faces: Annotated[list[int], Field(max_length=2)]
    """
    The two faces across the gap; fewer until picked.
    """
    cells_across: Annotated[int, Field(alias="cellsAcross", ge=1, le=10)]
    """
    Elements across the gap, 1 to 10.
    """


type MeshMethod = Literal["automatic", "tetrahedra"]
"""
How the bodies of a mesh are meshed (SPEC 4.1, 4.10; M20.8a, ADR-234). automatic: every body that a built sweep method can mesh gets 20-node hexahedra, swept along an axis or turned about one, and every other body gets tetrahedra, with the reason per body in the mesh's summary; one-to-one, stacked and revolved sweeps are built (M20.8b, ADR-289), and since M20.8c (ADR-309) a body with no sweep direction that plane cuts leave in sweepable blocks is meshed in those blocks, unless the mesh's blocks setting is false. tetrahedra: every body gets tetrahedra, as every mesh did before M20.8a. Hexahedra are quadratic only: with linear elements every body gets tetrahedra, with that reason (ADR-210 reading 1).
"""


type BodyMethod = Literal["tetrahedra", "swept"]
"""
The mesh method chosen for some bodies (SPEC 4.2, 4.10's per-body override; M20.8a). tetrahedra keeps them out of the sweep; swept asks for swept hexahedra whatever the mesh's method, and a body that cannot be swept gets tetrahedra with the reason, as a warning. A body named by two items takes the later one.
"""


class BodyMeshMethod(BaseModel):
    """
    A mesh method for some bodies, and for a sweep of one body its source and target end faces (SPEC 4.2; M20.8a). Source and target are found by the sweep analysis unless picked here: a picked face must be one of the two end faces the analysis found, and picking one end makes the other the target; otherwise the body gets tetrahedra with the reason.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    tags: list[int]
    """
    Body tags; empty until picked.
    """
    method: BodyMethod
    source: int | None = None
    """
    The face the sweep starts from, for method swept on one body; absent or null for the analysis's own.
    """
    target: int | None = None
    """
    The face the sweep ends on, for method swept on one body; absent or null for the analysis's own.
    """


type HexIntegration = Literal["reduced", "full"]
"""
The integration scheme of 20-node hexahedra in the solver input (SPEC 4.2, L3; M20.8a): reduced writes C3D20R, the default (SPEC 5); full writes C3D20. Tetrahedra are not changed by it.
"""


type MeshRepairMode = Literal["automatic", "off"]
"""
Automatic repair of a mesh (SPEC 4.2, 4.11; M20.9b): automatic, the default, repairs the linear tetrahedra at or below the repair's target before the quadratic step and keeps a repair only when the finished mesh is never worse by the quality gate; off delivers the mesh as the mesher made it.
"""


class MeshRepair(BaseModel):
    """
    The repair setting of a mesh (SPEC 4.2, M20.9b): its mode, and the contract's target at L3. An element is a target of the repair when its straight-sided SICN is at or below targetSicn (0.01, the default, is the near-flat element that fails once it is curved; a target may be stricter, never looser) or, with targetEdgeRatio, its longest over shortest edge is above it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mode: MeshRepairMode
    target_sicn: Annotated[float | None, Field(alias="targetSicn", ge=0.01, lt=1.0)] = None
    """
    Absent means 0.01.
    """
    target_edge_ratio: Annotated[float | None, Field(alias="targetEdgeRatio", gt=1.0, le=30.0)] = (
        None
    )
    """
    Absent means none: the edge ratio is not a target.
    """


type Solver = Literal["pastix", "spooles", "iterative_cholesky", "iterative_scaling"]
"""
CalculiX's equation solver for a run (ADR-063). pastix, the default but for a modal analysis, which uses spooles (ADR-072), and spooles are direct solvers, verified to the 0.1 percent checks. iterative_cholesky and iterative_scaling need far less memory but stop at CalculiX 2.21's fixed relative residual of 1e-4, which left verification results up to about 0.5 percent off.
"""


class OutputRequests(BaseModel):
    """
    What a static step writes for the results beside the displacement (SPEC 2.2.1's output requests, 2.3; M21.9, ADR-312): stress (the stress, and the largest at the integration points), strain (the total strain, and the mechanical strain where the step has temperatures), reactions (each support's reaction, and the balance check that compares them with the loads) and errorEstimate (CalculiX's error estimate). Each is true when absent, as in every setup saved before M21.9; false leaves the quantity out of the solver's output and of the run's results. A thermal step always writes the temperature and the heat flux, and a frequency step the mode shapes.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    stress: bool | None = None
    strain: bool | None = None
    reactions: bool | None = None
    error_estimate: Annotated[bool | None, Field(alias="errorEstimate")] = None


class FrequencyRange(BaseModel):
    """
    The range a modal analysis keeps natural frequencies in (SPEC 2.2.2's frequency range; M21.9, ADR-312): lower and upper are frequency quantities, lower at least zero and below upper, either null for no bound on that side (a lower bound of zero is none). The solver finds the lowest modes natural frequencies, rigid-body modes included, and keeps those inside the range, the lowest first: a range can give fewer than modes, and none above the highest of the lowest modes, so it is searched whole only when modes reaches past its upper bound (SolveResult.frequencyRangeCovered); a run with none inside fails.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    lower: OptionalQuantity
    upper: OptionalQuantity


class LoadCase(BaseModel):
    """
    A load case of a linear static analysis (SPEC 9.1; M21.4, ADR-317): the loads it applies, by id. The run solves one static step for each load case, on the same supports, bonds and mesh, with only its loads. A load may be in more than one load case; a suppressed load named here is left out of it, as of the setup.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    loads: Annotated[list[ItemId], Field(max_length=1000)]


class LoadCombinationTerm(BaseModel):
    """
    One load case of a combination and the factor its results are multiplied by: any finite number, negative for a load case acting the other way, 0 leaving it out.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    load_case: Annotated[ItemId, Field(alias="loadCase")]
    factor: Annotated[float, Field(ge=-1000.0, le=1000.0)]


class LoadCombination(BaseModel):
    """
    A load-case combination (SPEC 9.1; M21.4, ADR-317): the sum of the results of its load cases, each times its factor, which the run works out from the load cases' results by superposition, never by another solve. Exact for a linear static analysis, whose results are linear in its loads. Each term names a load case of the setup, each at most once.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    terms: Annotated[list[LoadCombinationTerm], Field(max_length=100)]


type Modes = Annotated[int, Field(ge=1, le=100)]
"""
How many natural frequencies a modal analysis finds, the lowest first (M6.1, ADR-070); absent or null until entered.
"""


class KeptItem(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    key: Annotated[str, Field(max_length=200, min_length=1)]
    factor: Annotated[float, Field(gt=0.0)]
    """
    Every length of the model is this many times what it was when the value was typed.
    """
    value: dict[str, Any]
    """
    The value as it was carried: the support's x, y and z components, or the formula.
    """


class ScaledSetup(BaseModel):
    """
    The values the setup kept as typed when it was carried onto a preparation that scales the model (M20.55, ADR-311). Accepting a mapping report across a scale scales the setup's places and sizes on the model with it and keeps these: a prescribed displacement's components, and a formula in x, y and z (key support:<id>:displacement, load:<id>:formula or temperatureField:formula), each with the factor the model has been scaled by since it was typed and its value as it was carried. A run is asked for an acknowledgement while one is still exactly that value; one changed since, or gone, no longer counts. Absent when nothing was kept. A run's frozen spec leaves it out.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    kept: Annotated[list[KeptItem], Field(max_length=1000)]


class EntityFingerprint(BaseModel):
    """
    A tag the setup names and its fingerprint, as the preparation's topology.json gives it: its centre in metres, its size (volume, area or length) and its type (solid for a body; Gmsh's surface or curve type for a face or an edge).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: int
    centre: Annotated[list[float], Field(max_length=3, min_length=3)]
    size: Annotated[float, Field(ge=0.0)]
    type: Annotated[str, Field(min_length=1)]


class SpecFingerprints(BaseModel):
    """
    The fingerprints of the bodies, faces and edges a setup names, each list in order of tag. An entity whose preparation records no fingerprint (a geometry imported before the engine) is left out; a face of such a geometry is fingerprinted from its centroid, area and Gmsh type.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    bodies: list[EntityFingerprint]
    faces: list[EntityFingerprint]
    edges: list[EntityFingerprint]


class SimulationModeChange(BaseModel):
    """
    Body of PUT /api/simulations/{id}/mode (M19.2d, ADR-183): the interface mode the simulation opens in, or null to follow its owner's.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mode: Literal["simple", "advanced"] | None


class SimulationChange(BaseModel):
    """
    Body of PATCH /api/simulations/{id} (M15.1): a new name for the simulation, as the workbench tree shows it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: ItemName


type ElementOrder = Literal[1, 2]
"""
1: four-node tetrahedra (CalculiX C3D4), allowed for a steady-state thermal analysis only: a structural run on them is refused before it is queued (SPEC 4.1, 5, 10.5 row 10; M20.13a). 2: ten-node tetrahedra with curved edges on curved faces (C3D10), the default (ADR-028, ADR-045).
"""


class MeshRepairParams(BaseModel):
    """
    Automatic repair as a mesh is made with it (M20.9b): mode automatic, and the target when it is not the default.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mode: Literal["automatic"]
    target_sicn: Annotated[float | None, Field(alias="targetSicn", ge=0.01, lt=1.0)] = None
    target_edge_ratio: Annotated[float | None, Field(alias="targetEdgeRatio", gt=1.0, le=30.0)] = (
        None
    )


class LengthPoint(BaseModel):
    """
    A point in global coordinates, each coordinate a length quantity as entered.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    x: Quantity
    y: Quantity
    z: Quantity


class MeshSizingParams(BaseModel):
    """
    MeshSizing as a mesh is made with it (M20.4c): every setting written out, the defaults included, and minSize, curvatureAngle and growth present only when the custom preset sets them.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    preset: MeshPreset
    fineness: Annotated[int, Field(ge=1, le=10)]
    min_size: Annotated[Quantity | None, Field(alias="minSize")] = None
    curvature: bool
    curvature_angle: Annotated[float | None, Field(alias="curvatureAngle", ge=3.0, le=90.0)] = None
    growth: Annotated[float | None, Field(ge=1.05, le=3.0)] = None
    proximity: bool
    cells_across: Annotated[int, Field(alias="cellsAcross", ge=1, le=10)]
    algorithm: MeshAlgorithm


class EdgeDivisionParams(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tags: list[int]
    """
    Never empty when sent by the API; sorted.
    """
    count: Annotated[int, Field(ge=1, le=1000)]


class MeshRegionParams(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    shape: MeshRegionShape
    centre: LengthPoint
    radius: Quantity | None = None
    """
    A sphere's.
    """
    extents: LengthPoint | None = None
    """
    A box's.
    """
    size: Quantity


class GapParams(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    faces: Annotated[list[int], Field(max_length=2, min_length=2)]
    """
    Two different faces, smaller tag first.
    """
    cells_across: Annotated[int, Field(alias="cellsAcross", ge=1, le=10)]


class BodyMethodParams(BaseModel):
    """
    A complete BodyMeshMethod as a mesh is made with it (M20.8a): bodies picked, tags sorted; source and target only when picked.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tags: Annotated[list[int], Field(min_length=1)]
    method: BodyMethod
    source: int | None = None
    target: int | None = None


class LocalSizeParams(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    scope: LocalMeshScope
    tags: list[int]
    """
    Never empty when sent by the API, but for vertices, which have none.
    """
    points: list[LengthPoint] | None = None
    """
    For vertices only, never empty then (M20.4c).
    """
    size: Quantity
    behaviour: Literal["hard"] | None = None
    """
    Present only for a hard size (M20.4c); absent is soft.
    """


type ShapeHistogramItem = Annotated[int, Field(ge=0)]


type MeshRepairOutcome = Literal[
    "off", "no_tetrahedra", "nothing_to_repair", "repaired", "improved", "unchanged", "not_kept"
]
"""
What automatic repair came to (M20.9b). off: repair was off. no_tetrahedra: the mesh has no tetrahedra to repair. nothing_to_repair: no element was at or below the target; the mesh is the one made without repair. repaired: every such element was repaired. improved: some were, the rest are left (after says how many). unchanged: no repair step was kept. not_kept: the repair changed the linear mesh, but the finished mesh would have been worse by the quality gate than the one made without repair, which is delivered (without gives its gate).
"""


class MeshRepairOperator(BaseModel):
    """
    One repair operator of SPEC 4.11, in the order tried: collapse (a short boundary edge), snap (a node onto the opposite edge), peel (a flat element off a face), patch_remesh (a patch re-meshed with its surface frozen), finer_remesh (one re-mesh with a finer size around what is left). elements: the elements it worked on; before and after: the targets among them; steps: the single steps kept; kept: whether its result was kept.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Literal["collapse", "snap", "peel", "patch_remesh", "finer_remesh"]
    elements: Annotated[int, Field(ge=0)]
    before: Annotated[int, Field(ge=0)]
    after: Annotated[int, Field(ge=0)]
    steps: Annotated[int, Field(ge=0)]
    kept: bool


class MeshRepairTarget(BaseModel):
    """
    The repair contract's target as a mesh was repaired to it (M20.9b): an element is a target when its straight-sided SICN is at or below minSicn or, with maxEdgeRatio, its longest over shortest edge is above it (absent: the edge ratio was not a target).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    min_sicn: Annotated[float, Field(alias="minSicn")]
    max_edge_ratio: Annotated[float | None, Field(alias="maxEdgeRatio")] = None


type MeshVerdict = Literal["pass", "warn", "fail"]
"""
The verdict of SPEC 4.3's gate on a mesh: about the mesh, never the design. fail blocks a run; warn allows it, and a run waits for its user to acknowledge the warned rows, which the run records, only when more than 0.2 percent of the mesh's elements are warned (M20.35), or more than 5 percent of one body's (M20.36).
"""


type MeshGateRuleId = Literal[
    "jacobian_fail",
    "volume_fail",
    "duplicate_nodes",
    "free_nodes",
    "jacobian_warn",
    "aspect_warn",
    "aspect_hard",
    "min_angle_warn",
    "max_angle_warn",
    "shape_factor_warn",
    "skewness_warn",
]
"""
A row of SPEC 4.3's gate table.
"""


class MeshGateRule(BaseModel):
    """
    One row of the gate: what it counts, in words written by the mesh job, and how many elements or nodes it counted.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: MeshGateRuleId
    level: Literal["fail", "warn"]
    unit: Literal["elements", "nodes"]
    label: Annotated[str, Field(min_length=1)]
    count: Annotated[int, Field(ge=0)]


class MeshGate(BaseModel):
    """
    SPEC 4.3's gate on a mesh (M20.9a): the verdict, the elements that failed or only warned, and every row in the table's order.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    verdict: MeshVerdict
    failed_elements: Annotated[int, Field(alias="failedElements", ge=0)]
    warned_elements: Annotated[int, Field(alias="warnedElements", ge=0)]
    """
    Elements on a warn row and on no fail row.
    """
    rules: list[MeshGateRule]


type MeshMetricName = Literal[
    "jacobian",
    "scaled_jacobian",
    "volume",
    "element_quality",
    "sicn",
    "gamma",
    "aspect",
    "skewness",
    "min_angle",
    "max_angle",
    "shape_factor",
]
"""
A quality metric (SPEC 4.3, 4.11): the Jacobian ratio (smallest over largest determinant), the scaled Jacobian, the volume in m3, Ansys's element quality, Gmsh's SICN and gamma, the aspect ratio (longest over shortest edge), the equivolume skewness, the smallest and largest angle in degrees (dihedral for a tetrahedron, face corner for a hexahedron) and Abaqus's tet shape factor.
"""


type HistogramItem = Annotated[int, Field(ge=0)]


class WorstItem(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    element: Annotated[int, Field(ge=0)]
    body: int
    value: float


class MeshMetric(BaseModel):
    """
    One metric over the elements of one shape: its statistics, a ten-bin histogram over range (the first and last bins take what lies outside it), tail (the 0.1st percentile, or the 99.9th where smaller is better) and the 25 worst elements, each by its index in mesh.bin, with its body.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    metric: MeshMetricName
    shape: Literal["tetrahedron", "hexahedron"]
    count: Annotated[int, Field(ge=1)]
    min: float
    max: float
    mean: float
    std: float
    tail: float
    range: Annotated[list[float], Field(max_length=2, min_length=2)]
    histogram: Annotated[list[HistogramItem], Field(max_length=10, min_length=10)]
    worst: Annotated[list[WorstItem], Field(max_length=25)]


class MeshCurving(BaseModel):
    """
    SPEC 4.11's curving rule (M20.9a): quadratic tetrahedra curved onto the model, those given straight edges again, or edges as straight as the move limit allows, because they would fail the gate only when curved, those kept curved because a boundary mid-side node would have moved farther than allowed (0.5 percent of its body's diagonal, the smallest body's where bodies share the node; ADR-283), and the largest move of a boundary node, in m.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    curved: Annotated[int, Field(ge=0)]
    straightened: Annotated[int, Field(ge=0)]
    over_limit: Annotated[int, Field(alias="overLimit", ge=0)]
    largest_boundary_move: Annotated[float, Field(alias="largestBoundaryMove", ge=0.0)]


class Across(BaseModel):
    """
    Where a stacked or revolved body's section has fewer elements across its narrowest walls than the elements through the thickness asked (M20.8b, ADR-289): the count asked and about how many its section's quad mesh has, the swept mesh being kept. Absent where the count was met, for a one-to-one body, and for meshes made before.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    asked: Annotated[int, Field(ge=1)]
    got: Annotated[int, Field(ge=1)]


class MeshBlock(BaseModel):
    """
    One block of a body meshed in blocks (M20.8c, ADR-309): the axis it is swept along, its layers and the quads of its section.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    axis: Annotated[list[float], Field(max_length=3, min_length=3)]
    """
    A unit vector along the block's sweep.
    """
    layers: Annotated[int, Field(ge=1)]
    source_quads: Annotated[int, Field(alias="sourceQuads", ge=1)]


class Reason(BaseModel):
    """
    Why a body that asked for hexahedra got tetrahedra; absent for a swept body and for a body that asked for none.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    code: str
    text: str


class Proximity(BaseModel):
    """
    What proximity capture left out on this body so that it stays under the per-body limit of elements (M20.25, ADR-248): narrow_gaps_left_out, the gaps narrower than the minimum size; proximity_off, proximity capture off on the body (thin walls). In words, with a code for programs; absent when proximity capture sized the body as set, and for meshes made before M20.25.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    code: Literal["narrow_gaps_left_out", "proximity_off"]
    text: str


class Software(BaseModel):
    """
    Versions that made the mesh.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    gmsh: str
    occt: str


type MeshStatus = Literal["meshing", "ready", "failed", "cancelled"]
"""
meshing: the mesh job is queued or running. ready: the mesh and its display file exist. failed: problem says why. cancelled: its owner cancelled it before it was made (M24.36, ADR-404); problem says so, with the time that counts.
"""


class CreateMeshRequest(BaseModel):
    """
    Body of POST /api/simulations/{id}/mesh (M15.2), which may be empty: the named mesh of the saved setup to make, by its id; without it, the mesh a run uses.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mesh_id: Annotated[str | None, Field(alias="meshId", max_length=100, min_length=1)] = None


class SimulatedMachine(BaseModel):
    """
    How the worker simulates the run's machine size on one physical machine (M8.5, ADR-082): the solver process is held to `cores` processors and is stopped as out of memory when its resident memory passes memoryLimitBytes, the size's usable memory (the estimator's usableMemoryFraction of it). Jobs queued before M8.5 have none and run unlimited.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    size: Annotated[str, Field(min_length=1)]
    """
    The machine size's name.
    """
    cores: Annotated[int, Field(ge=1)]
    """
    Processors the solver process may run on.
    """
    memory_limit_bytes: Annotated[int, Field(alias="memoryLimitBytes", ge=1)]
    """
    Resident memory past which the solver is stopped as out of memory.
    """


type XYZ = Annotated[list[float], Field(max_length=3, min_length=3)]
"""
x, y and z components.
"""


class NodeValue(BaseModel):
    """
    A nodal result value and where it occurs. SI units; position in metres.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    value: float
    node: Annotated[int, Field(ge=0)]
    """
    Index of the node in mesh.bin, from 0.
    """
    position: XYZ


class PointValue(BaseModel):
    """
    A stress at one integration point and where it is (M21.7, ADR-303). SI units; position in metres.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    value: float
    element: Annotated[int, Field(ge=0)]
    """
    Index of the element in mesh.bin, from 0: the deck's element number less one.
    """
    point: Annotated[int, Field(ge=1)]
    """
    CalculiX's number of the integration point in its element, from 1.
    """
    body: int
    """
    The tag of the element's body.
    """
    position: XYZ
    """
    The element's centre: the mean of its nodes' positions.
    """


class IntegrationPoints(BaseModel):
    """
    The largest stresses at the integration points, where CalculiX computes them, beside its nodal values, which it extrapolates from them and averages over the elements of each node (SPEC 11.1; M21.7, ADR-303). In pascals.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    points: Annotated[int, Field(ge=1)]
    """
    The integration points of the mesh.
    """
    von_mises: Annotated[PointValue, Field(alias="vonMises")]
    """
    Largest von Mises stress.
    """
    tresca: PointValue
    """
    Largest Tresca stress.
    """
    principal1: PointValue
    """
    Largest maximum principal stress σ1.
    """
    principal3: PointValue
    """
    Smallest minimum principal stress σ3.
    """
    difference: float
    """
    The largest nodal von Mises stress less the largest at the integration points, over the latter: 0.08 is 8 % higher at the nodes.
    """
    warned: bool
    """
    True when difference is more than 0.10 either way (SPEC 11.1), the largest von Mises stress at the points is more than round-off (1e-9 of the stiffest material's Young's modulus times the largest strain component) and, since M21.15 (ADR-315), spread is more than 0.05, so that the run warns that the peak needs a finer mesh where it is before it is relied on.
    """
    spread: Annotated[float | None, Field(ge=0.0)] = None
    """
    How far the elements round the largest nodal von Mises stress disagree there (M21.15, ADR-315), as a fraction: at each node of the elements that hold the peak node, the von Mises stress of the difference between each element's own stress there, extrapolated from its integration points, and the nodal-averaged stress, over the averaged von Mises stress there or half the peak where that is less; the largest. Near 0 where the elements reproduce the stress, however steeply it changes (bending through a few elements). Absent on runs solved before M21.15, and where a 20-node hexahedron that holds the peak is the only element through a wall the stress changes across (its elements cannot disagree through the wall, the second reading of M21.15); warned is then the 10 % line alone.
    """


class QuantityExtremes(BaseModel):
    """
    One row of the result summary table (SPEC 11.7; M21.11, ADR-307): a quantity's smallest and largest value over every node of the mesh, each at the first node holding it. SI units; position in metres.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    quantity: Annotated[str, Field(pattern="^[a-z][A-Za-z0-9]*$")]
    """
    The quantity, named as the result view names it (view.schema.json's ResultQuantity): displacement and its components displacementX to Z, vonMises, tresca, maxShear, principal1 to 3, stressXX to stressZX, strainXX to strainZX, equivalentStrain, mechanicalStrainXX to ZX and thermalStrainXX to ZX (a static step with temperatures), safetyFactor, temperature, heatFlux and heatFluxX to Z. Components are in the global axes. The error estimate (stressError) is left out: its largest is where the stress is small or changes sign (ADR-303); the summary's stressError gives it at the largest von Mises stress.
    """
    min: NodeValue
    max: NodeValue


class BodyTotals(BaseModel):
    """
    One body's volume (m³), and its mass (kg) and centre of gravity (m) when its material has a density, as CalculiX integrates them over the body's elements on the undeformed mesh (*EL PRINT, TOTALS=ONLY with EVOL and EMAS; SPEC 11.3; M21.11, ADR-307), to seven significant figures.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    body: int
    """
    The body's tag (topology.json).
    """
    volume: Annotated[float, Field(gt=0.0)]
    mass: Annotated[float | None, Field(gt=0.0)] = None
    centre: XYZ | None = None


class SupportReaction(BaseModel):
    """
    Total reaction of one support: the sum over its nodes of the force along the directions it holds, shared with other supports at nodes they also hold (ADR-039), with the loads applied at those nodes taken out (ADR-040, ADR-051); an elastic support's is its springs' force (ADR-043). Forces in newtons, moment in newton metres, point in metres. Runs solved before M3.2 have no moment or point.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    support_id: Annotated[ItemId, Field(alias="supportId")]
    force: XYZ
    moment: XYZ | None = None
    """
    Moment of the reaction about point.
    """
    point: XYZ | None = None
    """
    The area centroid of the support's faces, which the moment is taken about.
    """


class LoadTotal(BaseModel):
    """
    Total force (N) of one load as the solver applies it, and its moment about the origin (N·m) (ADR-051). A temperature change applies none.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    load_id: Annotated[ItemId, Field(alias="loadId")]
    force: XYZ
    moment: XYZ


class BalanceCheck(BaseModel):
    """
    Applied loads against reactions, both about the origin (ADR-051). The imbalance is applied plus reactions; forceRatio is its size over forceScale, the larger of the loads' gross size (the sum of the sizes of their nodal forces, so a load that cancels itself is still measured against its size) and the sum of the reactions' sizes, and momentRatio its moment's size over momentScale, the largest of the applied moment's size, the sum of the reactions' moment sizes about the origin and forceScale times the mesh's bounding-box diagonal. Numbers only; no verdict.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    applied_force: Annotated[XYZ, Field(alias="appliedForce")]
    applied_moment: Annotated[XYZ, Field(alias="appliedMoment")]
    reaction_force: Annotated[XYZ, Field(alias="reactionForce")]
    reaction_moment: Annotated[XYZ, Field(alias="reactionMoment")]
    force_scale: Annotated[float, Field(alias="forceScale", ge=0.0)]
    moment_scale: Annotated[float, Field(alias="momentScale", ge=0.0)]
    force_ratio: Annotated[float, Field(alias="forceRatio", ge=0.0)]
    moment_ratio: Annotated[float, Field(alias="momentRatio", ge=0.0)]


class HeatFlow(BaseModel):
    """
    Net heat flow (W) of one load of a steady-state thermal run into the body, positive in, negative out (M5.3). A fixed temperature's is the heat its faces take in or give out, from the solver's nodal heat flows with the heat other loads apply at its nodes taken out; a heat flux's, a convection's and a radiation's are integrated over their faces as the solver does, the last two at the solved surface temperatures; a heat generation's is its power times the volume of its bodies.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    load_id: Annotated[ItemId, Field(alias="loadId")]
    heat: float


class HeatBalance(BaseModel):
    """
    Heat in against heat out of a steady-state thermal run (M5.3). heatIn is the sum of the loads' heat flows into the body, heatOut the sum of those out of it (positive); ratio is |heatIn - heatOut| over scale, half the sum of the sizes of every load's nodal heat flows, which equals heatIn and heatOut when no load both heats and cools, so a convection that heats part of a face and cools the rest is still measured against its own size. Numbers only; no verdict.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    heat_in: Annotated[float, Field(alias="heatIn", ge=0.0)]
    heat_out: Annotated[float, Field(alias="heatOut", ge=0.0)]
    scale: Annotated[float, Field(ge=0.0)]
    ratio: Annotated[float, Field(ge=0.0)]


class Displacement(BaseModel):
    """
    Largest displacement magnitude.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    max: NodeValue


class VonMises(BaseModel):
    """
    Smallest and largest von Mises stress of CalculiX's nodal stresses.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    min: NodeValue
    max: NodeValue


class Tresca(BaseModel):
    """
    Largest Tresca stress (stress intensity: the largest principal stress less the smallest) of CalculiX's nodal stresses (M21.7, ADR-303). Absent for runs solved before M21.7.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    max: NodeValue


class EquivalentStrain(BaseModel):
    """
    Largest equivalent strain of CalculiX's nodal total strains, sqrt(2/3 e':e') with e' the deviatoric strain, in m/m (M21.7, ADR-303). Absent for runs solved before M21.7.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    max: NodeValue


class StressError(BaseModel):
    """
    CalculiX's error estimate (ERR, which it writes as STR(%)) as a fraction (M21.7, ADR-303): an estimated error of the stress that CalculiX derives, by an empirical relationship of each element type's, from the spread of the principal stress largest in size between an element's integration points over its largest size there; at a corner node from the largest of its elements', at a mid-side node the mean of its two corners'. It is large wherever the stress is small or changes sign, whatever the mesh, so atPeak, the estimate at the node of the largest von Mises stress, is the figure to read; max is the largest over the mesh. Absent for runs solved before M21.7.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    max: NodeValue
    at_peak: Annotated[float, Field(alias="atPeak", ge=0.0)]


class Temperature(BaseModel):
    """
    Smallest and largest nodal temperature of a steady-state thermal run, in kelvin (M5.1).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    min: NodeValue
    max: NodeValue


class HeatFlux(BaseModel):
    """
    Largest heat flux magnitude of a steady-state thermal run, in W/m², from CalculiX's nodal heat flux (M5.3). Absent for thermal runs solved before M5.3.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    max: NodeValue


class RigidModes(BaseModel):
    """
    A modal run's rigid-body modes (SPEC 2.2.2, 11.1; M21.8, ADR-310). Absent for other runs and for modal runs solved before M21.8.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    expected: Annotated[int, Field(ge=0)]
    """
    The motions the supports leave free, as the deck generator counts them on the mesh: six for each piece of bodies bonded together that nothing holds.
    """
    found: Annotated[int | None, Field(ge=0)] = None
    """
    The modes solved that are rigid-body modes: the largest count k whose k lowest frequencies are all under a thousandth of mode k + 1's. Absent where no more modes were solved than expected, with no elastic mode above them to measure them by.
    """


class SafetyFactor(BaseModel):
    """
    Smallest safety factor against yield over every node of the mesh: the yield strength of the node's material over its von Mises stress, at most 15 (ADR-054). Absent when a material of the setup has no yield strength, and for runs solved before M3.5.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    min: NodeValue


class Software2(BaseModel):
    """
    Versions that solved the run.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    calculix: str


type RunStatus = Literal["solving", "succeeded", "failed", "cancelled", "stopped"]
"""
solving while the solve job is queued or running; succeeded, failed, cancelled (by its owner, M8.2) or stopped (at its stop limit, M8.3) once it ends.
"""


class StopLimit(BaseModel):
    """
    When a run is stopped (M8.3, ADR-087): once its solve job has had the machine for seconds, which is the estimated time times multiplier, rounded up, never less than 60 s (M24.34, ADR-398; 30 s before it, so a run made then may hold less) and never more than 12 hours (M11.3, ADR-112), nor than its lane's stop time (M23.2a, ADR-368).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    multiplier: Annotated[float, Field(ge=0.25, le=20.0)]
    seconds: Annotated[int, Field(ge=1)]


class RunProgress(BaseModel):
    """
    A solving run as it goes (M8.2): when the worker took it (null while queued), the time since then when the answer was made, and whether its owner has asked to cancel it and the worker has not stopped yet.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    started_at: Annotated[str | None, Field(alias="startedAt")]
    elapsed_ms: Annotated[int | None, Field(alias="elapsedMs", ge=0)]
    cancelling: bool
    steps_done: Annotated[int | None, Field(alias="stepsDone", ge=0)] = None
    """
    For a run of several steps (load cases, or a thermal stress run's heat and stress steps), the steps the solver has finished, from its status file (M23.2c, ADR-374); null for a run of one step and until the solver has said. Absent from a server from before M23.2c.
    """
    steps: Annotated[int | None, Field(ge=2)] = None
    """
    The steps of a run of several, given with stepsDone; null when stepsDone is.
    """


class RunSoftware(BaseModel):
    """
    Versions that produced a run (ADR-032): gmsh and occt made its mesh; clearfea, deckFormat and calculix are the worker's that solved it. Null when not known, for example before the worker has reported or for runs made before M1.10.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    clearfea: str | None
    deck_format: Annotated[int | None, Field(alias="deckFormat")]
    calculix: str | None
    gmsh: str | None
    occt: str | None


type RunFileName1 = Annotated[str, Field(pattern="^(fields|nodes)-([2-9]|1[0-9]|20)\\.bin$")]
"""
The viewer files of a run's result set after its first (M21.4, ADR-317): fields-<set>.bin and nodes-<set>.bin, as fields.bin and nodes.bin are set 1's.
"""


type RunFileName = (
    Literal[
        "deck.inp",
        "solver.log",
        "results.frd",
        "results.dat",
        "surface.bin",
        "fields.bin",
        "nodes.bin",
    ]
    | RunFileName1
)
"""
A file a solve job stores for its run. deck.inp and solver.log can be viewed and downloaded through GET /api/runs/{id}/files/{name}; results.frd and results.dat, the raw solver output, can be downloaded there while they are kept (M8.6, ADR-086).
"""


class RunSlot(BaseModel):
    """
    Where a run was solved (SPEC 15.4, ADR-169): its slot class (as built, the lane: a run is solved in the solve lane, ADR-165 item 2) and the host whose worker took it, null while it waits and for runs from before workers reported one.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    slot_class: Annotated[Literal["quick", "standard", "solve"], Field(alias="slotClass")]
    """
    The lane its solve job is queued in (M23.2a, ADR-368): quick or standard. solve in a run view frozen into a report before M23.2a, for the one solve lane there was.
    """
    host: str | None


class RunReclassified(BaseModel):
    """
    When the failure was reclassified and the reason the admin stated (ADR-189).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    at: str
    """
    ISO 8601 UTC.
    """
    reason: Annotated[str, Field(min_length=1)]


class RunUsage(BaseModel):
    """
    The solver time a finished run's solve job used (SPEC 15.2, ADR-169). seconds is the time it held its slot, rounded up to whole seconds; counted is false when the job failed through a fault in ClearFEA, whose time is recorded but not counted as the owner's use.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    seconds: Annotated[int, Field(ge=0)]
    counted: bool
    peak_memory_bytes: Annotated[int | None, Field(alias="peakMemoryBytes", ge=0)] = None
    """
    The solver's peak memory as the solve job measured it, for the estimate against actual (SPEC 4.6, 15.3; M20.11); absent when the job did not report one.
    """
    threads: Annotated[int | None, Field(ge=1)] = None
    """
    The threads the equation solver ran on, as the solve job reported them with its result (SPEC 2.2.1's L3 thread count, read-only; M23.5b, ADR-378); absent for a run that ended without a result and for runs solved before M23.5b.
    """


class SizeEstimate(BaseModel):
    """
    Whether a run fits one machine size (M2.12, ADR-049). Sizes are internal: the user interface does not show them (SPEC 15.4).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    size: Annotated[str, Field(min_length=1)]
    cores: Annotated[int, Field(ge=1)]
    memory_bytes: Annotated[int, Field(alias="memoryBytes", ge=1)]
    """
    The machine size's memory.
    """
    fits: bool
    """
    Whether the size's usable memory holds the estimated peak memory with the estimator's margin.
    """


class RunEstimate(BaseModel):
    """
    Memory and time estimated for solving a simulation on its mesh, from the estimator's fitted coefficients (packages/spec/estimator.json, ADR-049), and the machine size recommended: the smallest that fits, or null when none does.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    estimator: Annotated[int, Field(ge=1)]
    """
    Version of estimator.json that made the estimate.
    """
    nodes: Annotated[int, Field(ge=0)]
    """
    The mesh's node count the estimate is made from.
    """
    memory_bytes: Annotated[int, Field(alias="memoryBytes", ge=0)]
    """
    Estimated peak memory of the solver.
    """
    seconds: Annotated[int, Field(ge=0)]
    """
    Estimated billable time of the solve job, whole seconds.
    """
    extrapolated: bool
    """
    True when the mesh is larger than any the estimator was fitted on, so the estimate is less certain.
    """
    sizes: list[SizeEstimate]
    recommended: str | None
    solver: Solver | None = None
    """
    The solver the estimate is for (ADR-063); absent in estimates made before it, which were for spooles.
    """
    analysis: AnalysisType | None = None
    """
    The analysis the estimate is for (M6.3); absent in estimates made before it, which used the linear static model for every analysis.
    """
    modes: Annotated[int | None, Field(ge=1)] = None
    """
    The modes a modal estimate is for (M6.3); absent for other analyses.
    """
    load_cases: Annotated[int | None, Field(alias="loadCases", ge=2)] = None
    """
    The load cases a linear static estimate is for, each solved as a static step of its own (M21.4, ADR-317): its time is that many times one step's. Absent for one.
    """


class RunRoom(BaseModel):
    """
    What the largest run this server takes now may use (SPEC 4.6, 10.4; M24.39, ADR-412), whatever its model: the standard lane's limits, by which the estimate before Generate says whether a run on the mesh would be taken.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    seconds: Annotated[int, Field(ge=1)]
    """
    The longest estimated solve time the standard lane takes.
    """
    memory_bytes: Annotated[int, Field(alias="memoryBytes", ge=0)]
    """
    The memory of the largest Standard slot, which an estimate must fit by the estimator's margin within its usable share.
    """
    threads: Literal["standard", "one"]
    """
    The threads the estimate's time is worked out on: a Standard slot's, or one where a Standard slot has one.
    """


class RunRoomResponse(BaseModel):
    """
    Answer to GET /api/jobs/room.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    room: RunRoom


class LaneLimit(BaseModel):
    """
    One lane's limits as they are set now (SPEC 10.4; M23.2a, ADR-368): the longest estimated solve time it takes, the time it stops a run at, the memory of the slot an estimate must fit (by the estimator's margin within its usable share), and about how large a model of this mesh's own proportions fits both for this analysis and solver, never past the largest the solver was measured to solve, in degrees of freedom and in elements (M24.34, ADR-398), rounded down to two significant figures but never under a mesh that fits; 0 when none does.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    lane: Literal["quick", "standard"]
    admit_seconds: Annotated[int, Field(alias="admitSeconds", ge=1)]
    stop_seconds: Annotated[int, Field(alias="stopSeconds", ge=1)]
    memory_bytes: Annotated[int, Field(alias="memoryBytes", ge=0)]
    dofs: Annotated[int, Field(ge=0)]
    """
    Degrees of freedom: the mesh's nodes times the unknowns each has in this analysis.
    """
    elements: Annotated[int, Field(ge=0)]
    """
    The elements such a model has.
    """
    threads: Annotated[int | None, Field(ge=1)] = None
    """
    The threads PaStiX, the one solver that runs on more than one, is given in the slots a run of the lane may go in, as the hosts checking in report them (HostSlots.threads of jobs.schema.json; M24.27, ADR-386): a Standard slot's for the standard lane, a Quick or a Standard slot's for the quick lane, the fewest where they differ. Absent where no host has reported such a slot, and from a server from before it.
    """


type AcknowledgeWarning = Annotated[str, Field(max_length=300, min_length=1)]


class CreateRunRequest(BaseModel):
    """
    Body of POST /api/simulations/{id}/runs, which may also be sent empty. machineSize names the machine size to run on; without it the run takes the recommended size (the largest when none fits). stopMultiplier sets the run's stop limit as a multiple of its estimated time (M8.3); without it the run is stopped at 3 times the estimate.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    machine_size: Annotated[str | None, Field(alias="machineSize", min_length=1)] = None
    stop_multiplier: Annotated[float | None, Field(alias="stopMultiplier", ge=0.25, le=20.0)] = None
    threads: Annotated[int | None, Field(ge=1, le=8)] = None
    """
    The equation solver's threads for this run (SPEC 10.2, 10.4; M23.4a, ADR-321 reading 8, ADR-324): taken from the verification account alone, whose host benchmark measures PaStiX on one and two threads, and refused from every other account, whose runs the server gives their thread count. PaStiX runs on this many; SPOOLES and the iterative solvers always on one. At most the run's machine size's cores. Absent means one.
    """
    acknowledge_mesh_warnings: Annotated[
        Literal[True] | None, Field(alias="acknowledgeMeshWarnings")
    ] = None
    """
    The user has read the warned rows of the mesh's quality gate and runs on it anyway (SPEC 4.3, 4.11; M20.9a). A mesh whose verdict is warn with more than 0.2 percent of its elements warned, or more than 5 percent of one body's, or several bodies that were not counted one by one, is refused without it, and the run records it; on any other mesh it is taken and not recorded (M20.35, M20.36).
    """
    acknowledge_warnings: Annotated[
        list[AcknowledgeWarning] | None,
        Field(alias="acknowledgeWarnings", max_length=500),
    ] = None
    """
    The ids of the Warnings before a run that the user has read and runs with anyway (SPEC 1.4, 10.5; M21.8, ADR-310): the supports' rigid-body modes in a modal analysis, the sanity ranges and unit pitfall guards on materials and loads, bodies meshed without proximity capture, a line load on hexahedra with reduced integration and bodies that cross each other. A run with a Warning whose id is not listed is refused with the Warnings' ids and words (ErrorResponse.warnings); the run records the words of those it had. Ids of Warnings the run does not have are taken and not recorded.
    """


class RunRawOutput(BaseModel):
    """
    What happens to a run's raw solver output, results.frd and results.dat (M8.6, ADR-086). It is removed by the daily storage sweep once the retention period after the run ended has passed, unless the run is pinned; running the same setup again regenerates it. Everything else a run keeps is kept permanently.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    pinned: bool
    """
    True when the owner pinned the run, so its raw output is kept.
    """
    kept_until: Annotated[str | None, Field(alias="keptUntil")]
    """
    When the retention period ends: the run's end time plus the retention days. Null while the run solves, when it is pinned, when its job stored no raw output, or after the raw output was removed. The sweep after this time removes the output.
    """
    removed_at: Annotated[str | None, Field(alias="removedAt")]
    """
    When the sweep removed the raw output; null while it is kept.
    """
    rerun_of: Annotated[str | None, Field(alias="rerunOf")]
    """
    The run whose frozen setup and mesh this run solved again (POST /api/runs/{id}/rerun), or null.
    """


class PinRunRequest(BaseModel):
    """
    Body of PUT /api/runs/{id}/pin: pin the run so its raw solver output is kept, or unpin it so the retention period applies again.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    pinned: bool


type AcknowledgedWarning = Annotated[str, Field(min_length=1)]


class RunCopiedFrom(BaseModel):
    """
    The example a copied run came from (M19.7c): its id in the server's catalogue and its title, as they were when the run was copied.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    example_id: Annotated[str, Field(alias="exampleId")]
    title: str


class ShareLinkView(BaseModel):
    """
    A run's active read-only share link as its owner sees it (M8.7). Only a hash of the link's token is stored, so the link itself is shown once, when it is made.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    created_at: Annotated[str, Field(alias="createdAt")]


class ShareLinkResponse(BaseModel):
    """
    Answer to GET and DELETE /api/runs/{id}/share: the run's active share link, or null when it has none (after DELETE, always null).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    share: ShareLinkView | None


class CreatedShareLinkResponse(BaseModel):
    """
    Answer to POST /api/runs/{id}/share (HTTP 201): the new link and its token, which opens the run read-only at /share/{token} until it is revoked. Making a link revokes the run's earlier one.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    share: ShareLinkView
    token: Annotated[str, Field(pattern="^[A-Za-z0-9_-]{43}$")]


class RunLogResponse(BaseModel):
    """
    Answer to GET /api/runs/{id}/log?after={n}: the solver log written after chunk n, the n to ask with next time, and whether more chunks are already written.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    text: str
    next: Annotated[int, Field(ge=0)]
    more: bool
    """
    True when one read could not return every chunk written so far; ask again at once with next.
    """


class MappingItem(BaseModel):
    """
    One reference of the setup in a mapping report (SPEC 3.4 rule 3, 3.8 rule 6; M20.3d, ADR-228): a body, face, edge or vertex an assignment names in the preparation the simulation is on, and where it is in the new one. key: the item's own name in the report, which a choice gives back. kind: what names it: body (a body's material, name and colour), bond (a reviewed candidate bond, by its two faces), support, load, localSize, divisions or gap (mesh controls of the mesh meshId), or selection (a saved selection, M20.10d; an item scoped by a saved selection follows it and is not listed on its own). itemId and name: the assignment's own, a body's tag and name for kind body. tag: the entity in the preparation mapped from, null for a vertex of a local size, which is a point in space and is kept where it is (by position; meshing says if the model has no vertex there). status: matched (tags: where it is now, one entity or the pieces it was cut into), ambiguous (candidates: the entities that fit; the user chooses one or leaves it out), unmatched (it is left out and its assignment misses it). by: how it was matched. note: why a matched item changes the setup more than its tags (a body joined to others of other materials loses its material).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    key: str
    kind: Literal["body", "bond", "support", "load", "localSize", "divisions", "gap", "selection"]
    item_id: Annotated[str, Field(alias="itemId")]
    name: str
    mesh_id: Annotated[str | None, Field(alias="meshId")]
    entity: Literal["body", "face", "edge", "vertex"]
    tag: int | None
    status: Literal["matched", "ambiguous", "unmatched"]
    by: Literal["name", "tag", "fingerprint", "pieces", "merged", "position"] | None
    tags: list[int]
    candidates: list[int]
    note: str | None = None


type MappingReportStatus = Literal["open", "accepted", "kept", "superseded"]
"""
open: waiting for the user, who accepts it (the simulation moves to the new preparation) or keeps the simulation where it is (SPEC 3.4 rule 5); accepted; kept; superseded: the simulation moved by another report, so this one no longer applies.
"""


class Counts(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    matched: Annotated[int, Field(ge=0)]
    ambiguous: Annotated[int, Field(ge=0)]
    unmatched: Annotated[int, Field(ge=0)]


class MappingReportView(BaseModel):
    """
    A simulation's mapping report from the preparation it is set up on to a newer one of its geometry (SPEC 3.4 rule 3, 3.8 rule 6; M20.3d). Made for every simulation on a preparation the new one was mapped from, when the prepare job's preparation is recorded; its items are worked out from the setup as it is when the report is read (basis: the simulation's updatedAt they were worked out against), and an accepted report keeps the items it was accepted with. counts: the items by status.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    simulation_id: Annotated[str, Field(alias="simulationId")]
    geometry_id: Annotated[str, Field(alias="geometryId")]
    from_preparation_id: Annotated[str, Field(alias="fromPreparationId")]
    to_preparation_id: Annotated[str, Field(alias="toPreparationId")]
    status: MappingReportStatus
    basis: str | None
    counts: Counts
    items: list[MappingItem]
    created_at: Annotated[str, Field(alias="createdAt")]
    decided_at: Annotated[str | None, Field(alias="decidedAt")]


class MappingReportListResponse(BaseModel):
    """
    Answer to GET /api/simulations/{id}/mappings: the simulation's mapping reports, newest first, without their items (counts only, items empty).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    reports: list[MappingReportView]


class MappingReportResponse(BaseModel):
    """
    Answer to GET /api/simulations/{id}/mappings/{reportId} and to keeping one: the report with its items.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    report: MappingReportView


class MappingChoice(BaseModel):
    """
    The user's choice for an ambiguous item (SPEC 3.4 rule 3): the item's key and one of its candidates, or null to leave it out.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    key: Annotated[str, Field(max_length=300, min_length=1)]
    tag: int | None


class AcceptMappingRequest(BaseModel):
    """
    Body of POST /api/simulations/{id}/mappings/{reportId}/accept (SPEC 3.8 rule 6): the basis of the report the user read, which must still be the simulation's, and a choice for every ambiguous item of it, none for any other.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    basis: Annotated[str, Field(max_length=40, min_length=1)]
    choices: Annotated[list[MappingChoice], Field(max_length=10000)]


class IsotropicMaterial(BaseModel):
    """
    A linear elastic isotropic material. The spec holds its own copy of the values, so a run made from it never changes when a library material does.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    model: Literal["isotropic_elastic"]
    youngs_modulus: Annotated[Quantity | None, Field(alias="youngsModulus")]
    """
    Young's modulus, a pressure quantity greater than zero; null until entered.
    """
    poissons_ratio: Annotated[PoissonsRatio | None, Field(alias="poissonsRatio")]
    """
    Poisson's ratio, dimensionless, between -1 and 0.5 exclusive; null until entered.
    """
    density: Quantity | None = None
    """
    Mass density, a density quantity greater than zero (M2.3). Needed only by gravity and centrifugal loads; absent or null until entered.
    """
    thermal_expansion: Annotated[Quantity | None, Field(alias="thermalExpansion")] = None
    """
    Coefficient of linear thermal expansion, a thermalExpansion quantity (M2.7); zero and negative values are allowed. Needed only by a temperature change and a thermal stress analysis; absent or null until entered.
    """
    thermal_conductivity: Annotated[Quantity | None, Field(alias="thermalConductivity")] = None
    """
    Thermal conductivity, a thermalConductivity quantity greater than zero (M5.1, ADR-064). Needed only by a steady-state thermal and a thermal stress analysis; absent or null until entered.
    """
    youngs_modulus_table: Annotated[PropertyTable | None, Field(alias="youngsModulusTable")] = None
    """
    Young's modulus against temperature (M5.5, ADR-068), a PropertyTable of pressures; absent or null when it does not vary.
    """
    poissons_ratio_table: Annotated[PropertyTable | None, Field(alias="poissonsRatioTable")] = None
    """
    Poisson's ratio against temperature (M5.5, ADR-068), a PropertyTable without unit; absent or null when it does not vary.
    """
    thermal_expansion_table: Annotated[
        ExpansionTable | None, Field(alias="thermalExpansionTable")
    ] = None
    """
    Thermal expansion against temperature (M5.5, ADR-068), an ExpansionTable; absent or null when it does not vary.
    """
    thermal_conductivity_table: Annotated[
        PropertyTable | None, Field(alias="thermalConductivityTable")
    ] = None
    """
    Thermal conductivity against temperature (M5.5, ADR-068), a PropertyTable of thermal conductivities; absent or null when it does not vary.
    """
    yield_strength: Annotated[Quantity | None, Field(alias="yieldStrength")] = None
    """
    Tensile yield strength, a pressure quantity greater than zero (M3.5, ADR-054). Needed only for the safety factor against yield, which the result shows when every material of the setup has one; absent or null until entered.
    """
    tensile_strength: Annotated[Quantity | None, Field(alias="tensileStrength")] = None
    """
    Ultimate tensile strength, a pressure quantity greater than zero (M21.10, ADR-275). Not written to the deck: it is shown with the material and in the report, and the safety factor tool reads it as its ultimate limit (M21.11, ADR-307). Absent or null until entered.
    """
    source: Annotated[str | None, Field(max_length=500, min_length=1)] = None
    """
    Where the values came from, as text: a library material's citation, or a note the user saved with a custom material (M2.9, ADR-046). Information only; the setup drops it when a value is changed, since the values then no longer match it. Absent when unknown.
    """


class MaterialLibrary(BaseModel):
    """
    packages/spec/library/materials.json, the generic library materials (M2.9, ADR-046). Each material holds its values exactly as its source prints them, and its source names the table they come from; where the source gives an equation, the values are computed from it at the temperatures listed and the source names the equation (ADR-275).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    version: Literal[1]
    description: str
    references: list[MaterialReference]
    materials: list[IsotropicMaterial]


class MaterialsResponse(BaseModel):
    """
    Answer to GET /api/materials: the library's materials in library order, and the signed-in user's own materials by name (M2.9, ADR-046). A material is copied into a simulation with a new id; later changes to either side do not reach the other.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    library: list[IsotropicMaterial]
    custom: list[IsotropicMaterial]


class SaveMaterialRequest(BaseModel):
    """
    Body of POST /api/materials: a material to keep among the user's own materials, usable in every simulation of theirs. Its id is ignored and a new one given. Young's modulus and Poisson's ratio must be entered; its name must not be one of theirs already.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    material: IsotropicMaterial


class MaterialResponse(BaseModel):
    """
    Answer to POST /api/materials (HTTP 201): the saved material with its new id.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    material: IsotropicMaterial


class ClassificationLine(BaseModel):
    """
    A stress classification line (SCL) of the linearisation tool (SPEC 11.4; M21.1, ADR-286): a straight line through a wall from start (on the inner surface, x = 0 of the line's local frame) to end (on the outer surface), sampled at an odd number of evenly spaced points from the run's nodal-averaged stresses. Post-processing only: a run's frozen spec leaves the lines out and a change to them changes no setup that is solved. The categories and the two strengths are the user's own; the tool computes ratios of the linearised stresses to the reference limits they give and never a verdict.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    name: ItemName
    start: AxisPoint
    """
    Where the line starts, on the inner surface: x = 0 of its frame.
    """
    end: AxisPoint
    """
    Where the line ends, on the outer surface: x = t.
    """
    samples: Annotated[int, Field(ge=3, le=999)]
    """
    How many evenly spaced points the line is sampled at, both ends included: an odd number, so one lies at the middle (47 unless changed). An even number is refused by the setup's checks.
    """
    method: LinearisationMethod
    coordinate_system: Annotated[CoordinateSystemRef, Field(alias="coordinateSystem")]
    """
    The coordinate system whose z axis the hoop direction goes round (y, hoop, is the system's cylindrical hoop direction at the line's middle made square to the line; z, meridional, is x × y); null for the automatic frame (ADR-286).
    """
    membrane: Literal["Pm", "PL"] | None
    """
    The user's category of the membrane stress: Pm (general primary membrane) or PL (local primary membrane); null while not classified.
    """
    bending: Literal["Pb", "Q"] | None
    """
    The user's category of the bending stress: Pb (primary bending) or Q (the bending holds secondary stress, so membrane plus bending is read as PL + Pb + Q); null while not classified.
    """
    peak: Literal["F"] | None
    """
    The user's category of the peak stress: F, or null while not classified. F has no reference limit in the tool.
    """
    allowable: OptionalQuantity
    """
    The allowable stress the user entered: S for the asme method, f for en; null until entered.
    """
    yield_strength: Annotated[OptionalQuantity, Field(alias="yieldStrength")]
    """
    The yield strength Sy the user entered, read by the asme method's limit on primary plus secondary stress, SPS = max(3S, 2Sy); null for 3S.
    """


class PrescribedDisplacement(BaseModel):
    """
    The nodes of its faces and edges moved by a given displacement in the x, y and z directions of the global axes, or of its coordinateSystem (M16.1); a free component is left to the solution. At least one component must have a value before a run. An edge moves the nodes along it (a line support, ADR-105).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["displacement"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    edges: EdgeTags | None = None
    x: DisplacementComponent
    y: DisplacementComponent
    z: DisplacementComponent
    coordinate_system: Annotated[CoordinateSystemRef | None, Field(alias="coordinateSystem")] = None


type Support = (
    FixedSupport
    | PrescribedDisplacement
    | FrictionlessSupport
    | SymmetrySupport
    | ElasticSupport
    | CylindricalSupport
)


class ForceLoad(BaseModel):
    """
    A total force in the x, y and z directions of the global axes, or of its coordinateSystem (M16.1), on faces, on edges or on vertices (SPEC 9.1; edges and vertices M21.9, ADR-312); each component a force quantity, null until entered. On faces it is spread over them in proportion to area, as a uniform traction, and on edges in proportion to length, as a uniform force per length, both as consistent nodal loads in the deck; on vertices it is shared equally between them, each share on the mesh node at the vertex. A force acts on one kind of entity: faces, edges or vertices, the other two empty or absent. On edges or vertices it is a load on a line or at a point of a solid, where the stress is not meaningful.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["force"]
    name: ItemName
    suppressed: Suppressed | None = None
    selection: SelectionRef | None = None
    faces: FaceTags
    edges: EdgeTags | None = None
    """
    Edge tags of the geometry when the force acts on edges (M21.9, ADR-312); absent or empty otherwise.
    """
    points: list[AxisPoint] | None = None
    """
    Where each vertex is, in global coordinates, when the force acts on vertices (M21.9, ADR-312), as a local mesh size on vertices names them (a vertex of the geometry within a millionth of the model's size of the point; topology.json lists no vertices); absent or empty otherwise.
    """
    x: OptionalQuantity
    y: OptionalQuantity
    z: OptionalQuantity
    coordinate_system: Annotated[CoordinateSystemRef | None, Field(alias="coordinateSystem")] = None


class GravityLoad(BaseModel):
    """
    The acceleration of gravity in the x, y and z directions of the global axes, or of its coordinateSystem (M16.1), acting on every body through its material's density: the weight points along it (z = -1 g for gravity downwards along z). Each component is an acceleration quantity, null until entered. Several gravity loads add up.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["gravity"]
    name: ItemName
    suppressed: Suppressed | None = None
    x: OptionalQuantity
    y: OptionalQuantity
    z: OptionalQuantity
    coordinate_system: Annotated[CoordinateSystemRef | None, Field(alias="coordinateSystem")] = None


class AccelerationLoad(BaseModel):
    """
    The acceleration of the frame the bodies are in, in the x, y and z directions of the global axes, or of its coordinateSystem (SPEC 9.1's acceleration; M21.9, ADR-312): every body is loaded by its inertia, a body force of its density times the acceleration in the opposite direction, so an acceleration of +1 g along y loads the bodies as gravity of 1 g along -y does. Each component is an acceleration quantity, null until entered. It adds to the gravity loads.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId
    type: Literal["acceleration"]
    name: ItemName
    suppressed: Suppressed | None = None
    x: OptionalQuantity
    y: OptionalQuantity
    z: OptionalQuantity
    coordinate_system: Annotated[CoordinateSystemRef | None, Field(alias="coordinateSystem")] = None


type Load = (
    PressureLoad
    | ForceLoad
    | RemoteLoad
    | HydrostaticLoad
    | PressureFormulaLoad
    | BearingLoad
    | LineLoad
    | GravityLoad
    | AccelerationLoad
    | CentrifugalLoad
    | TemperatureLoad
    | FixedTemperatureLoad
    | HeatFluxLoad
    | HeatFlowLoad
    | ConvectionLoad
    | RadiationLoad
    | HeatGenerationLoad
    | InsulatedLoad
)


class MeshSettings(BaseModel):
    """
    The settings of one mesh. Since M15.2 (ADR-115) a simulation can have several named meshes; their settings carry the mesh's id and name, which specs saved before have not.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ItemId | None = None
    name: ItemName | None = None
    size: Quantity | None
    """
    Global element size, the largest an element may have, a length quantity greater than zero; null until entered. With the sizing set (M20.4c) it is a custom maximum, and null means the maximum that fineness gives.
    """
    order: ElementOrder | None = None
    """
    Element order (M2.8). Absent in specs saved before M2.8, which means 2.
    """
    local: list[LocalMeshSize] | None = None
    """
    Local mesh sizes (M2.8). Absent in specs saved before M2.8, which means none.
    """
    sizing: MeshSizing | None = None
    """
    The sizing set (M20.4c). Absent in specs saved before it: size is then a custom global maximum and the rest is sized as before M20.4c. With it, size may be null, and fineness gives the maximum.
    """
    divisions: list[EdgeDivisions] | None = None
    """
    Edge divisions (M20.4c). Absent means none.
    """
    regions: list[MeshRegion] | None = None
    """
    Sphere and box regions of influence (M20.4c). Absent means none.
    """
    gaps: list[GapRefinement] | None = None
    """
    Gap refinement per face pair (M20.4c). Absent means none.
    """
    method: MeshMethod | None = None
    """
    How the bodies are meshed (M20.8a). Absent in specs saved before M20.8a, which means tetrahedra, as those meshes were made.
    """
    body_methods: Annotated[list[BodyMeshMethod] | None, Field(alias="bodyMethods")] = None
    """
    The method chosen per body, over the mesh's method (M20.8a). Absent means none.
    """
    through_thickness: Annotated[int | None, Field(alias="throughThickness", ge=1, le=20)] = None
    """
    Elements through the thickness of a swept body, at least (SPEC 4.10, M20.8a): the layers along the sweep are never fewer than this, and the source's element size is never larger than its end face's width over this many, the width being the diameter of the largest circle inside the face, so a thin plate, a uniform thin wall or a ring gets them where the element size alone would give fewer; a thin flange beside a thicker part of the same end face is not refined by it. Edge divisions on a linking edge set the layers exactly. Absent means 2.
    """
    blocks: bool | None = None
    """
    Whether a body with no sweep direction may be cut into sweepable blocks (SPEC 4.2's Blocks, 4.10; M20.8c, ADR-309): true, the plane cuts the engine finds at straight concave edges leave blocks that are each swept and share their nodes where they meet, the model not being cut; false, such a body gets tetrahedra with that reason. It acts on the bodies the method or a body's own method asks to sweep. Absent means true.
    """
    integration: HexIntegration | None = None
    """
    The integration scheme of hexahedra (M20.8a). It changes the solver input, not the mesh, so a mesh is not made again for it. Absent means reduced.
    """
    repair: MeshRepair | None = None
    """
    Automatic repair (M20.9b, SPEC 4.2). Absent means off: a setup saved without it meshes as before M20.9b; a setup gets Automatic, SPEC 4.2's default, where the Mesh tab shows the setting (ADR-236 item 1).
    """


class SimulationSpec(BaseModel):
    """
    Version 1: one linear static analysis of the bodies of one geometry, isotropic materials, fixed supports, prescribed displacements and frictionless supports (M2.2), elastic supports (M2.6), pressures, forces, gravity and a centrifugal load (M2.3), a uniform temperature change (M2.7), or one steady-state thermal analysis with thermal conductivities and fixed temperatures (M5.1), heat fluxes, convection, radiation and heat generation (M5.2), or one thermal stress analysis with its stress-free temperature (M5.4), or one modal analysis with its number of modes (M6.1), material properties against temperature (M5.5), and the mesh settings: a global size, the element order and local sizes (M2.8), the review of the bonds between touching bodies (M4.2), the equation solver (ADR-063), and local Cartesian coordinate systems for the directions of forces, remote loads, gravity and prescribed displacements (M16.1). Item types joining an array do not change version (ADR-026 item 1); version changes whenever the meaning or shape of existing data does; older stored specs are upgraded by code, never reinterpreted.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    version: Literal[1]
    analysis: AnalysisType
    geometry_id: Annotated[str, Field(alias="geometryId")]
    """
    The geometry whose face and body tags the spec uses.
    """
    bodies: list[BodyAssignment]
    materials: list[IsotropicMaterial]
    supports: list[Support]
    loads: list[Load]
    mesh: MeshSettings
    """
    The settings of the mesh a run of this setup uses: the chosen one of meshes, with its id, when the simulation has named meshes (M15.2).
    """
    meshes: Annotated[list[MeshSettings] | None, Field(min_length=1)] = None
    """
    The simulation's named meshes, each with its id and name (M15.2, ADR-115). Absent in specs saved before M15.2, which have one mesh, mesh. When present, mesh is a copy of one of them. A run's frozen spec leaves it out: it keeps the mesh it used, as mesh.
    """
    solver: Solver | None = None
    """
    The equation solver (ADR-063). Absent means the analysis type's own: spooles for a modal analysis, pastix for every other (M22.28, ADR-410). It is absent in a modal setup whose solver nobody picked, and in specs saved before ADR-063. A run's frozen spec always names it, except for runs made before ADR-063, which were solved with spooles.
    """
    output_requests: Annotated[OutputRequests | None, Field(alias="outputRequests")] = None
    """
    What a static step writes for the results (M21.9, ADR-312); absent means everything, as before.
    """
    load_cases: Annotated[list[LoadCase] | None, Field(alias="loadCases")] = None
    """
    The load cases of a linear static analysis, in the order they are solved and shown (SPEC 9.1; M21.4, ADR-317), at most 10 (the checks before a run). Absent or empty, as in every setup saved before M21.4, the run solves every load together in one step, as before. Read only by a linear static analysis.
    """
    combinations: list[LoadCombination] | None = None
    """
    The load-case combinations of a linear static analysis, in the order they are shown (SPEC 9.1; M21.4, ADR-317), worked out after the load cases are solved, at most 10 (the checks before a run). Absent or empty for none. Read only with load cases.
    """
    temperature_field: Annotated[TemperatureField | None, Field(alias="temperatureField")] = None
    """
    Where the static step of a thermal stress analysis takes its temperatures (M21.14, ADR-293): absent or null, from its thermal step, which solves them from the thermal loads, as before; a TemperatureField, from a formula, with no thermal step and no thermal load. Read only by a thermal stress analysis.
    """
    stress_free_temperature: Annotated[Quantity | None, Field(alias="stressFreeTemperature")] = None
    """
    The temperature at which the bodies have no thermal strain, an absolute temperature quantity above 0 K (M5.4, ADR-067). Used by a thermal stress analysis, whose thermal strain is the thermal expansion times the solved temperature minus this one; absent or null until entered.
    """
    modes: Modes | None = None
    """
    How many natural frequencies a modal analysis finds, the lowest first (M6.1, ADR-070); absent or null until entered.
    """
    frequency_range: Annotated[FrequencyRange | None, Field(alias="frequencyRange")] = None
    """
    The range a modal analysis keeps natural frequencies in (M21.9, ADR-312): the lowest modes found, those inside kept; absent or null for none: the lowest frequencies, as before. Read only by a modal analysis.
    """
    coordinate_systems: Annotated[
        list[CoordinateSystem] | None, Field(alias="coordinateSystems")
    ] = None
    """
    Local coordinate systems (M16.1, ADR-116, ADR-138). Absent in specs saved before M16.1, which means none: every component is in global axes, as before, so the version stays 1.
    """
    bonds: list[Bond] | None = None
    """
    Every candidate bond of the geometry with the user's review of it (M4.2), in the order of topology.json, or, after Re-detect, the candidates found then (bondDetection). Absent in specs saved before M4.2, where every candidate counts as detected.
    """
    bond_detection: Annotated[BondDetection | None, Field(alias="bondDetection")] = None
    selections: list[SavedSelection] | None = None
    """
    The saved selections (SPEC 3.3, 2.1; M20.10d, ADR-231), in the order the tree lists them. Absent in specs saved before M20.10d, which means none.
    """
    classification_lines: Annotated[
        list[ClassificationLine] | None,
        Field(alias="classificationLines", max_length=100),
    ] = None
    """
    The stress classification lines of the linearisation tool (SPEC 11.4; M21.1, ADR-286), in the order the tool lists them. Absent in specs saved before M21.1, which means none. A run's frozen spec leaves them out: they are read with any run of the simulation, as its saved views are.
    """
    fingerprints: SpecFingerprints | None = None
    """
    The fingerprint of every body, face and edge the setup names, beside its tag (SPEC 3.4 rule 1; M20.3d, ADR-228), taken from the topology of the simulation's preparation whenever the setup is saved. Absent in specs saved before M20.3d: such a setup's references get their fingerprints from its preparation's topology when they are read, and it opens unchanged. Tags stay the references within a preparation; the fingerprints are what a reference is when the model changes.
    """
    scaled_setup: Annotated[ScaledSetup | None, Field(alias="scaledSetup")] = None
    """
    The values the setup kept as typed when it was carried onto a preparation that scales the model (M20.55, ADR-311). Accepting a mapping report across a scale scales the setup's places and sizes on the model with it and keeps these: a prescribed displacement's components, and a formula in x, y and z (key support:<id>:displacement, load:<id>:formula or temperatureField:formula), each with the factor the model has been scaled by since it was typed and its value as it was carried. A run is asked for an acknowledgement while one is still exactly that value; one changed since, or gone, no longer counts. Absent when nothing was kept. A run's frozen spec leaves it out.
    """


class SimulationView(BaseModel):
    """
    A simulation as its owner sees it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: ItemName
    geometry_id: Annotated[str, Field(alias="geometryId")]
    spec: SimulationSpec
    created_at: Annotated[str, Field(alias="createdAt")]
    updated_at: Annotated[str, Field(alias="updatedAt")]
    mode: Literal["simple", "advanced"] | None = None
    """
    The interface mode this simulation opens in, overriding its owner's (InterfaceMode in profile.schema.json; SPEC 0.6, M19.2d, ADR-183): simple or advanced. Null or absent, as for every simulation saved before M19.2d, it follows the owner's. It is the simulation's record, never its SimulationSpec, so a run never freezes it and changing it changes no setup.
    """
    preparation_id: Annotated[str | None, Field(alias="preparationId")] = None
    """
    The preparation of its geometry the setup's tags belong to (SPEC 3.8, M20.3d): its topology and display mesh are the ones to draw it on. Null only for a simulation older code made, until the scheduled tick gives it one; absent where a view leaves it out (a visitor's).
    """


class CreateSimulationRequest(BaseModel):
    """
    Body of POST /api/simulations. The geometry must be ready (its unit confirmed); from then on its unit is locked. Without spec the simulation starts empty, with every body of the geometry listed and no material assigned.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    geometry_id: Annotated[str, Field(alias="geometryId")]
    name: ItemName
    spec: SimulationSpec | None = None
    preparation_id: Annotated[str | None, Field(alias="preparationId")] = None
    """
    The preparation of the geometry to set the simulation up on, whose tags a spec given here names (SPEC 3.8; M20.22, ADR-243): the workbench sends the geometry's current one. Absent, the first preparation, the model as imported, as before.
    """


class SimulationResponse(BaseModel):
    """
    Answer to POST /api/simulations (HTTP 201), GET and PATCH /api/simulations/{id}, PUT /api/simulations/{id}/spec and PUT /api/simulations/{id}/mode.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    simulation: SimulationView


class SimulationListResponse(BaseModel):
    """
    Answer to GET /api/simulations[?geometryId=][&projectId=]: the signed-in user's simulations, newest first, those on one geometry or in one project when it is named.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    simulations: list[SimulationView]


class MeshParams(BaseModel):
    """
    Parameters of a mesh job (ADR-028, ADR-223). The worker reads the preparation's model (the geometry's STEP file with scaling, or a recipe's model.brep), checks it against the preparation's topology.json, and meshes it through the engine with elements no larger than size, or than the maximum fineness gives when size is null (M20.4c). The keys of the sizing set are left out when not used, so a mesh without them is asked for exactly as before M20.4c.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    geometry_id: Annotated[str, Field(alias="geometryId")]
    """
    The geometry whose model.step and topology.json the job reads.
    """
    preparation_id: Annotated[str | None, Field(alias="preparationId")] = None
    """
    The preparation of the geometry the mesh is made from (M20.4b, ADR-223); left out by an API from before it.
    """
    preparation_folder: Annotated[str | None, Field(alias="preparationFolder")] = None
    """
    Where a preparation a recipe made keeps its own files, below its geometry's (M20.3c, ADR-224): the job then reads that preparation's model.brep and topology.json, not the geometry's files. Left out for a geometry's first preparation, whose files are the geometry's own.
    """
    scaling: Annotated[float, Field(gt=0.0)]
    """
    Geometry.OCCScaling of the geometry's topology.json; the re-import must use the same.
    """
    size: Quantity | None
    """
    Global element size as the user entered it (a length quantity); the worker converts it to metres. Null only with sizing, for the maximum fineness gives (M20.4c).
    """
    order: ElementOrder
    local: list[LocalSizeParams] | None = None
    """
    Local sizes (M2.8), each complete: tags or points picked and a size entered.
    """
    sizing: MeshSizingParams | None = None
    divisions: list[EdgeDivisionParams] | None = None
    regions: list[MeshRegionParams] | None = None
    gaps: list[GapParams] | None = None
    method: Literal["automatic"] | None = None
    """
    automatic when the mesh's method is (M20.8a); left out for tetrahedra, so a mesh without hexahedra is asked for exactly as before M20.8a.
    """
    body_methods: Annotated[list[BodyMethodParams] | None, Field(alias="bodyMethods")] = None
    through_thickness: Annotated[int | None, Field(alias="throughThickness", ge=1, le=20)] = None
    """
    Elements through the thickness of a swept body, at least (M20.8a); present whenever a body may be swept.
    """
    blocks: Literal[False] | None = None
    """
    false when the mesh's Blocks setting is off (M20.8c, ADR-309); left out when it is on, so a mesh with blocks is asked for with the keys of before.
    """
    repair: MeshRepairParams | None = None
    """
    Automatic repair and its target (M20.9b); left out when repair is off, so a mesh without repair is asked for exactly as before M20.9b.
    """


class MeshRepairGate(BaseModel):
    """
    The quality gate's counts of a finished mesh, for the never-worse rule (M20.9b).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    verdict: MeshVerdict
    failed_elements: Annotated[int, Field(alias="failedElements", ge=0)]
    warned_elements: Annotated[int, Field(alias="warnedElements", ge=0)]


class MeshRepairRecord(BaseModel):
    """
    SPEC 4.11's record of automatic repair (M20.9b): what ran, on how many elements, with what result. target: the contract's target; tetrahedra: the linear tetrahedra checked; before and after: those at or below the target before and after the repair; largestNodeMove: the farthest a node moved, in m (at most a fifth of the local element size and 0.5 percent of the body's diagonal); volumeChangePercent: the change of the tetrahedra's volume; lockedFaces: faces between bodies held as they are; without: the gate of the mesh made without repair, when the two were compared; notes: what was not done and why.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mode: MeshRepairMode
    outcome: MeshRepairOutcome
    target: MeshRepairTarget | None = None
    tetrahedra: Annotated[int | None, Field(ge=0)] = None
    before: Annotated[int | None, Field(ge=0)] = None
    after: Annotated[int | None, Field(ge=0)] = None
    operators: list[MeshRepairOperator] | None = None
    largest_node_move: Annotated[float | None, Field(alias="largestNodeMove", ge=0.0)] = None
    volume_change_percent: Annotated[float | None, Field(alias="volumeChangePercent")] = None
    locked_faces: Annotated[int | None, Field(alias="lockedFaces", ge=0)] = None
    without: MeshRepairGate | None = None
    notes: list[str]


class MeshBodyBlocks(BaseModel):
    """
    How a body was meshed in blocks (SPEC 4.10; M20.8c, ADR-309): how many blocks, the plane cuts that made them, and each block, in the engine's order. The model is not cut: the blocks share their nodes on the faces between them.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    count: Annotated[int, Field(ge=2)]
    cuts: Annotated[int, Field(ge=1)]
    each: list[MeshBlock]


class SolveParams(BaseModel):
    """
    Parameters of a solve job (ADR-030): the run's frozen spec and the mesh it is solved on. The worker writes the deck from these two alone.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mesh_id: Annotated[str, Field(alias="meshId")]
    """
    The mesh whose mesh.bin the job reads.
    """
    spec: SimulationSpec
    machine: SimulatedMachine | None = None
    fallback_solver: Annotated[Solver | None, Field(alias="fallbackSolver")] = None
    """
    The solver the worker solves the run with again when its own solver crashes (M12.2, ADR-108): SPOOLES for a PaStiX run whose model SPOOLES holds too, since both give the same answers (ADR-048). Absent when there is none, and for jobs queued before M12.2.
    """
    threads: Annotated[int | None, Field(ge=1, le=8)] = None
    """
    The equation solver's threads, as the run asked for them (CreateRunRequest.threads; M23.4a, ADR-324): the worker gives PaStiX this many and every other solver one (ADR-048). Absent means one, as every job queued before M23.4a ran.
    """


class RunMesh(BaseModel):
    """
    The mesh a run was solved on, as it was made. Meshes do not change once ready.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    size: OptionalQuantity
    """
    As entered; null when fineness gave the maximum (M20.4c).
    """
    order: ElementOrder
    sizing: MeshSizingParams | None = None
    """
    The sizing set the mesh was made with (M20.4c); absent for a mesh made without it.
    """
    node_count: Annotated[int | None, Field(alias="nodeCount")]
    element_count: Annotated[int | None, Field(alias="elementCount")]
    element_types: Annotated[
        list[Literal["C3D4", "C3D10", "C3D20"]] | None,
        Field(alias="elementTypes", min_length=1),
    ] = None
    """
    The element types the mesh holds, as its quality summary names each body's (MeshBody.element; M22.26). Absent for a mesh whose summary lists no bodies, which is all tetrahedra of its order.
    """
    verdict: MeshVerdict | None = None
    """
    The verdict of the mesh's quality gate (M20.9a); absent for a mesh made before it.
    """
    warnings_acknowledged: Annotated[Literal[True] | None, Field(alias="warningsAcknowledged")] = (
        None
    )
    """
    True when the run was started after its user acknowledged the warned rows of its mesh, on a mesh the run was asked that for: every mesh whose verdict is warn until M20.35, since then one with more than 0.2 percent of its elements warned (M20.9a, M20.35), and since M20.36 also one with more than 5 percent of one body's elements warned or with bodies not counted. Absent otherwise.
    """
    repair: MeshRepairRecord | None = None
    """
    What automatic repair did to the mesh (M20.9b), as its quality summary records it; absent for a mesh made before it.
    """


class RunFailure(BaseModel):
    """
    The failure classification of a failed run (M8.4, docs/ARCHITECTURE.md section 6): user_fault when the cause is the owner's setup or choice, so the time used counts; platform_fault when it is a fault in ClearFEA, which counts nothing. cause is the code the worker or the API gave, for example singular_matrix, out_of_memory or worker_lost. A cancelled or stopped run has no failure: its status says why it ended, and its time counts. reclassified is there when an admin reclassified a failure of the owner's setup as a fault in ClearFEA (M19.13a, SPEC 10.7, ADR-189); category is then platform_fault and the time is returned.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    category: Literal["user_fault", "platform_fault"]
    cause: Annotated[str, Field(min_length=1)]
    reclassified: RunReclassified | None = None


class RunLanes(BaseModel):
    """
    Where a run of an estimate would go (SPEC 4.6, 10.4, 10.6; M23.2a, ADR-368): its lane, or null with the words it would be refused in when it is over the standard lane by time or by memory; the lanes' limits, each with about how large a model like this one fits it for this analysis and solver; and, for a lane it goes in, the seconds until it would start if it were queued now.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    lane: Literal["quick", "standard"] | None
    refusal: str | None
    """
    Why a run would be refused before it is queued, as the run's route words it; null when it has a lane.
    """
    expected_start_seconds: Annotated[int | None, Field(alias="expectedStartSeconds", ge=0)]
    """
    As JobWait.expectedStartSeconds of jobs.schema.json, for a run queued now in its lane; null without a lane.
    """
    limits: list[LaneLimit]


class AcceptMappingResponse(BaseModel):
    """
    Answer to accepting a mapping report: the report as accepted and the simulation, now set up on the new preparation with its tags.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    report: MappingReportView
    simulation: SimulationView


class MeshBodySweep(BaseModel):
    """
    How a swept body was built (SPEC 4.10; M20.8a, M20.8b): the kind of sweep, its end faces (a one-to-one body's two ends; a stacked body's caps that face against and along its axis; a partial turn's two plane ends; none for a full turn), the layers between them, the quad mesh of its source face or section (the rung of the source ladder that made it, its quads, and its smallest and median corner scaled Jacobian, which must reach 0.35 and 0.85), its volume against the CAD body's (relative), and its quadratic hexahedra given straight edges because they would be invalid curved.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    source_faces: Annotated[list[int], Field(alias="sourceFaces")]
    target_faces: Annotated[list[int], Field(alias="targetFaces")]
    layers: Annotated[int, Field(ge=1)]
    source_quads: Annotated[int, Field(alias="sourceQuads", ge=1)]
    source_method: Annotated[str, Field(alias="sourceMethod")]
    source_jacobian_min: Annotated[float, Field(alias="sourceJacobianMin")]
    source_jacobian_median: Annotated[float, Field(alias="sourceJacobianMedian")]
    volume_error: Annotated[float, Field(alias="volumeError")]
    straightened: Annotated[int, Field(ge=0)]
    kind: Literal["one_to_one", "stacked", "revolve", "blocks"] | None = None
    """
    The kind of sweep (M20.8b, ADR-289; M20.8c, ADR-309): one_to_one, a source face carried along the axis to the other end; stacked, the body's plane section carried along the axis through its cap levels, with hexahedra where the body is solid; revolve, the section turned about the axis; blocks, the body cut by plane cuts into blocks that are each swept along an axis of their own and share their nodes on the faces between them (the model is not cut). Absent for meshes made before M20.8b, which were one-to-one.
    """
    turn: Annotated[float | None, Field(gt=0.0, le=360.0)] = None
    """
    The angle a revolved sweep turns through, in degrees: 360 for a full turn (M20.8b); absent for the other kinds.
    """
    across: Across | None = None
    """
    Where a stacked or revolved body's section has fewer elements across its narrowest walls than the elements through the thickness asked (M20.8b, ADR-289): the count asked and about how many its section's quad mesh has, the swept mesh being kept. Absent where the count was met, for a one-to-one body, and for meshes made before.
    """
    blocks: MeshBodyBlocks | None = None
    """
    The blocks of a body meshed in blocks (M20.8c, ADR-309); layers is then the most of any block, sourceQuads all of theirs together, and the body has no end faces. Absent for the other kinds.
    """


class MeshBody(BaseModel):
    """
    How one body was meshed (SPEC 4.5, 4.10; M20.8a): its element type and count, and, for a body that asked for hexahedra (the mesh's automatic method or its own swept method) and got tetrahedra, why, in words, with a code for programs. Nothing falls back silently.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: int
    element: Literal["C3D4", "C3D10", "C3D20"]
    """
    C3D4, C3D10, or C3D20 for the 20-node hexahedron, which the solver input writes as C3D20R or C3D20 by the integration scheme.
    """
    elements: Annotated[int, Field(ge=1)]
    nodes: Annotated[int | None, Field(ge=1)] = None
    """
    The body's nodes: every node of its elements, those it shares with another body included (M20.50, ADR-292). A run counts the nodes of the bodies of 20-node hexahedra by the solver memory and time they were measured to need (estimator.json's hexahedralNodes). Absent for meshes made before M20.50: a run then counts every node of a mesh with hexahedra as hexahedral.
    """
    warned_elements: Annotated[int | None, Field(alias="warnedElements", ge=0)] = None
    """
    The body's elements on a warn row of the quality gate and on no fail row (SPEC 4.3; M20.36, ADR-266), counted as MeshGate.warnedElements counts the mesh's. A run waits for the acknowledgement when more than 5 percent of one body's elements are warned, as when more than 0.2 percent of the mesh's are. Absent for meshes made before M20.36.
    """
    volume_error: Annotated[float | None, Field(alias="volumeError")] = None
    """
    How far the body's meshed volume is from its geometry's: (meshed - geometry) / geometry, the meshed volume being its elements' own, curved edges included (M20.39, ADR-269). A mesh job refuses a mesh with a body more than 0.5 percent off. Absent for meshes made before M20.39.
    """
    reason: Reason | None = None
    """
    Why a body that asked for hexahedra got tetrahedra; absent for a swept body and for a body that asked for none.
    """
    chosen: Literal[True] | None = None
    """
    True when tetrahedra were chosen for the body, not a fallback.
    """
    sweep: MeshBodySweep | None = None
    proximity: Proximity | None = None
    """
    What proximity capture left out on this body so that it stays under the per-body limit of elements (M20.25, ADR-248): narrow_gaps_left_out, the gaps narrower than the minimum size; proximity_off, proximity capture off on the body (thin walls). In words, with a code for programs; absent when proximity capture sized the body as set, and for meshes made before M20.25.
    """


class EstimateResponse(BaseModel):
    """
    Answer to GET /api/simulations/{id}/estimate: the estimate for the simulation's current ready mesh, and the lane a run of it would go in (M23.2a, ADR-368).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    estimate: RunEstimate
    lanes: RunLanes | None = None
    """
    The lanes of SPEC 10.4 for this estimate (M23.2a, ADR-368). Absent from a server from before it.
    """


class MeshQuality(BaseModel):
    """
    Quality summary of a mesh (M2.8, ADR-045). shape is Gmsh's gamma, the inscribed to circumscribed sphere radius ratio scaled so a regular tetrahedron is 1 and a flat one 0; a hexahedron, which has no gamma, is measured by Gmsh's signed inverse condition number (SICN), 1 for a cube (M20.8a). jacobianMin is the smallest scaled Jacobian of any element, 1 for an undistorted one; curved second-order elements fall below 1.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    shape_min: Annotated[float, Field(alias="shapeMin")]
    shape_mean: Annotated[float, Field(alias="shapeMean")]
    shape_histogram: Annotated[
        list[ShapeHistogramItem],
        Field(alias="shapeHistogram", max_length=10, min_length=10),
    ]
    """
    Number of elements with shape in [0, 0.1), [0.1, 0.2), ... [0.9, 1].
    """
    jacobian_min: Annotated[float, Field(alias="jacobianMin")]
    gate: MeshGate | None = None
    """
    SPEC 4.3's quality gate (M20.9a, ADR-232); absent for meshes made before it, which were not graded.
    """
    metrics: list[MeshMetric] | None = None
    """
    Every metric per element shape (SPEC 4.4, 4.11; M20.9a); absent for meshes made before it.
    """
    curving: MeshCurving | None = None
    """
    What SPEC 4.11's curving rule did to the quadratic tetrahedra (M20.9a); null for a first-order mesh, which is not curved; absent for meshes made before it.
    """
    bodies: list[MeshBody] | None = None
    """
    Each body's elements and method (M20.8a), with the reason a body that asked for hexahedra got tetrahedra; absent for meshes made before M20.8a, which are tetrahedra throughout.
    """
    repair: MeshRepairRecord | None = None
    """
    What automatic repair did (SPEC 4.11's record; M20.9b); absent for meshes made before it.
    """


class MeshResult(BaseModel):
    """
    Result summary of a succeeded mesh job.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    order: ElementOrder
    quality: MeshQuality
    nodes: Annotated[int, Field(ge=4)]
    elements: Annotated[int, Field(ge=1)]
    """
    Elements in the volume mesh: tetrahedra, and 20-node hexahedra on swept bodies (M20.8a).
    """
    surface_triangles: Annotated[int, Field(alias="surfaceTriangles", ge=1)]
    """
    Triangles in the mesh display file.
    """
    edges: Annotated[int | None, Field(ge=0)] = None
    """
    Edges of the geometry whose mesh segments mesh.bin keeps (version 2, ADR-105), for supports on edges. Absent from meshes made before edge supports.
    """
    software: Software
    """
    Versions that made the mesh.
    """


class MeshView(BaseModel):
    """
    A mesh as its owner sees it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    geometry_id: Annotated[str, Field(alias="geometryId")]
    preparation_id: Annotated[str | None, Field(alias="preparationId")] = None
    """
    The preparation of the geometry it was made from (M20.4b), whose tags its surface carries; null for a mesh made before preparations or whose preparation is gone, read as the model as imported (M20.10b, ADR-233). Absent from a server from before M20.10b.
    """
    size: OptionalQuantity
    """
    The global size the mesh was made with, as entered; null when fineness gave it (M20.4c).
    """
    order: ElementOrder
    local: list[LocalSizeParams]
    """
    The local sizes the mesh was made with, as entered (M2.8).
    """
    sizing: MeshSizingParams | None = None
    """
    The sizing set the mesh was made with (M20.4c); absent for a mesh made without it.
    """
    divisions: list[EdgeDivisionParams] | None = None
    """
    Absent when none (M20.4c).
    """
    regions: list[MeshRegionParams] | None = None
    """
    Absent when none (M20.4c).
    """
    gaps: list[GapParams] | None = None
    """
    Absent when none (M20.4c).
    """
    status: MeshStatus
    problem: str | None
    """
    Why meshing failed, in plain language.
    """
    node_count: Annotated[int | None, Field(alias="nodeCount")]
    element_count: Annotated[int | None, Field(alias="elementCount")]
    quality: MeshQuality | None
    """
    Null until the mesh is ready, and for meshes made before M2.8.
    """
    edges_kept: Annotated[bool, Field(alias="edgesKept")]
    """
    True when mesh.bin keeps the segments along the geometry's edges (ADR-105). A support on edges needs such a mesh; one made before edge supports has none, and the simulation's mesh is then made again.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    method: Literal["automatic"] | None = None
    """
    automatic when the mesh was made with it (M20.8a); absent for a mesh of tetrahedra only.
    """
    body_methods: Annotated[list[BodyMethodParams] | None, Field(alias="bodyMethods")] = None
    """
    Absent when none (M20.8a).
    """
    through_thickness: Annotated[int | None, Field(alias="throughThickness", ge=1, le=20)] = None
    """
    Present when a body may have been swept (M20.8a).
    """
    blocks: Literal[False] | None = None
    """
    false when the mesh was made with Blocks off (M20.8c, ADR-309); absent when on, and for a mesh made before, whose bodies of the blocks class got tetrahedra.
    """
    repair: MeshRepairParams | None = None
    """
    Present when the mesh was made with automatic repair (M20.9b); absent for repair off, and for a mesh made before M20.9b, which had none.
    """


class MeshResponse(BaseModel):
    """
    Answer to POST /api/simulations/{id}/mesh (HTTP 201 for a new mesh, 200 when a mesh with the same settings hash is reused, ADR-047), GET /api/meshes/{id} and POST /api/meshes/{id}/cancel (M24.36).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mesh: MeshView
    reused: bool | None = None
    """
    Present on POST /api/simulations/{id}/mesh: true when an existing mesh of the same geometry, unit and mesh settings was reused, so no mesh job was queued or counted.
    """
    wait: dict[str, Any] | None = None
    """
    On both POSTs while the mesh job has not finished (M24.36, ADR-404): a JobWait (jobs.schema.json), checked against that schema by the browser, so that the first answer already says whether the mesh waits, is being made or is being cancelled.
    """


class SimulationMeshResponse(BaseModel):
    """
    Answer to GET /api/simulations/{id}/mesh: the latest mesh made or reused for the mesh a run of the saved setup uses, or null before the first one is requested.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mesh: MeshView | None
    wait: dict[str, Any] | None = None
    """
    On GET while the mesh job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112).
    """


class Mesh(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    mesh_id: Annotated[str, Field(alias="meshId")]
    """
    The named mesh's id in the setup.
    """
    mesh: MeshView | None
    wait: dict[str, Any] | None = None
    """
    While its mesh job has not finished: a JobWait (jobs.schema.json).
    """


class SimulationMeshesResponse(BaseModel):
    """
    Answer to GET /api/simulations/{id}/meshes (M15.2): each named mesh of the saved setup, in its order, with the latest mesh made or reused for it, or null before the first one is requested.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    meshes: list[Mesh]


class SolveResult(BaseModel):
    """
    Result summary of a succeeded solve job (ADR-030). Displacement in metres, stress in pascals, forces in newtons, temperature in kelvin, heat flux in W/m², heat flows in watts. A linear static run has displacement, vonMises and reactions; a steady-state thermal run has temperature instead (M5.1, ADR-064), and since M5.3 heatFlux, heatFlows and heatBalance. A modal run has frequencies only (M6.1, ADR-070). Since M21.7 (ADR-303) a linear static or thermal stress run also has tresca, equivalentStrain, stressError and integrationPoints.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    nodes: Annotated[int, Field(ge=4)]
    """
    Nodes with results; every node of the mesh.
    """
    extremes: list[QuantityExtremes] | None = None
    """
    The result summary table (SPEC 11.7; M21.11, ADR-307): every quantity the run keeps a field of, in the result view's menu order, with its smallest and largest value and where they are. A modal run has none (its table is the frequencies). Absent for runs solved before M21.11.
    """
    bodies: list[BodyTotals] | None = None
    """
    Each body's volume, and mass and centre of gravity where its material has a density, by ascending tag (M21.11, ADR-307). Absent for runs solved before M21.11.
    """
    solver: Solver | None = None
    """
    The equation solver that solved the run (M12.2, ADR-108). It differs from the frozen spec's when PaStiX crashed and the run was solved again with SPOOLES. Absent for runs solved before M12.2, which used the spec's.
    """
    threads: Annotated[int | None, Field(ge=1)] = None
    """
    The threads the equation solver ran on (M23.5b, ADR-378): PaStiX on its slot's count, or on the run's own where it names one; every other solver on one. Absent for runs solved before M23.5b.
    """
    displacement: Displacement | None = None
    """
    Largest displacement magnitude.
    """
    von_mises: Annotated[VonMises | None, Field(alias="vonMises")] = None
    """
    Smallest and largest von Mises stress of CalculiX's nodal stresses.
    """
    tresca: Tresca | None = None
    """
    Largest Tresca stress (stress intensity: the largest principal stress less the smallest) of CalculiX's nodal stresses (M21.7, ADR-303). Absent for runs solved before M21.7.
    """
    equivalent_strain: Annotated[EquivalentStrain | None, Field(alias="equivalentStrain")] = None
    """
    Largest equivalent strain of CalculiX's nodal total strains, sqrt(2/3 e':e') with e' the deviatoric strain, in m/m (M21.7, ADR-303). Absent for runs solved before M21.7.
    """
    stress_error: Annotated[StressError | None, Field(alias="stressError")] = None
    """
    CalculiX's error estimate (ERR, which it writes as STR(%)) as a fraction (M21.7, ADR-303): an estimated error of the stress that CalculiX derives, by an empirical relationship of each element type's, from the spread of the principal stress largest in size between an element's integration points over its largest size there; at a corner node from the largest of its elements', at a mid-side node the mean of its two corners'. It is large wherever the stress is small or changes sign, whatever the mesh, so atPeak, the estimate at the node of the largest von Mises stress, is the figure to read; max is the largest over the mesh. Absent for runs solved before M21.7.
    """
    integration_points: Annotated[IntegrationPoints | None, Field(alias="integrationPoints")] = None
    """
    Absent for runs solved before M21.7.
    """
    temperature: Temperature | None = None
    """
    Smallest and largest nodal temperature of a steady-state thermal run, in kelvin (M5.1).
    """
    heat_flux: Annotated[HeatFlux | None, Field(alias="heatFlux")] = None
    """
    Largest heat flux magnitude of a steady-state thermal run, in W/m², from CalculiX's nodal heat flux (M5.3). Absent for thermal runs solved before M5.3.
    """
    heat_flows: Annotated[list[HeatFlow] | None, Field(alias="heatFlows")] = None
    """
    One entry per thermal load of a steady-state thermal run, in spec order (M5.3). Absent for thermal runs solved before M5.3.
    """
    heat_balance: Annotated[HeatBalance | None, Field(alias="heatBalance")] = None
    """
    Absent for thermal runs solved before M5.3.
    """
    frequencies: list[float] | None = None
    """
    The natural frequencies of a modal run in hertz, lowest first: entry k is mode k + 1 (M6.1, ADR-070), and with a frequency range the k + 1st mode found inside it (M21.9, ADR-312). Each is the square root of CalculiX's eigenvalue (rad²/s²) over 2π; an eigenvalue below zero, which only rounding gives (the rigid-body modes of a body free to move), gives minus the square root of its size over 2π.
    """
    frequency_range_covered: Annotated[bool | None, Field(alias="frequencyRangeCovered")] = None
    """
    A modal run with a frequency range (M21.9, ADR-312): true when every natural frequency inside the range was found, false when the range may hold more than the run found. The solver finds the lowest modes asked for and keeps those inside the range, so it finds none above the highest of them: the range is covered only where it has an upper bound and that highest lies above it. Absent without a range.
    """
    rigid_modes: Annotated[RigidModes | None, Field(alias="rigidModes")] = None
    """
    A modal run's rigid-body modes (SPEC 2.2.2, 11.1; M21.8, ADR-310). Absent for other runs and for modal runs solved before M21.8.
    """
    reactions: list[SupportReaction] | None = None
    """
    One entry per support, in spec order.
    """
    bonds: list[BondNodes] | None = None
    """
    How each tied bond's nodes were tied, in the order of the spec's bonds (M20.13a); for a thermal stress run, the static step's ties. Absent for runs solved before M20.13a and for a setup without bonds.
    """
    loads: list[LoadTotal] | None = None
    """
    One entry per load, in spec order. Absent for runs solved before M3.2.
    """
    balance: BalanceCheck | None = None
    """
    Absent for runs solved before M3.2.
    """
    safety_factor: Annotated[SafetyFactor | None, Field(alias="safetyFactor")] = None
    """
    Smallest safety factor against yield over every node of the mesh: the yield strength of the node's material over its von Mises stress, at most 15 (ADR-054). Absent when a material of the setup has no yield strength, and for runs solved before M3.5.
    """
    result_sets: Annotated[list[ResultSet] | None, Field(alias="resultSets", max_length=100)] = None
    """
    A run of a setup with load cases (M21.4, ADR-317): the result of each load case, in the setup's order, then of each combination, each a summary of its own. The summary's own values above are those of the first load case, the first set. Absent for a run without load cases.
    """
    software: Annotated[Software2, Field(title="SolveSoftware")]
    """
    Versions that solved the run.
    """


class ResultSet(BaseModel):
    """
    The results of one load case or combination of a run (M21.4, ADR-317). id and name are the load case's or the combination's in the run's setup; set is its number among the run's sets, from 1, which names its viewer files (fields.bin and nodes.bin for set 1, fields-<set>.bin and nodes-<set>.bin after it). result is its summary, in the same units as the run's: a combination's displacement, stress and strain at each node and at each integration point, and its reactions and loads, are the sum of its load cases', each times its factor, and every other value is derived from those; it has no error estimate, which is not linear in the loads, and the same nodes, bodies and software as the run.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    set: Annotated[int, Field(ge=1)]
    kind: Literal["loadCase", "combination"]
    id: ItemId
    name: ItemName
    result: SolveResult


class RunView(BaseModel):
    """
    A run as its owner sees it, with the record frozen when it started (ADR-030, ADR-032, ADR-033).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    simulation_id: Annotated[str, Field(alias="simulationId")]
    mesh_id: Annotated[str, Field(alias="meshId")]
    spec: SimulationSpec
    """
    The setup as it was saved when the run started.
    """
    mesh: RunMesh
    software: RunSoftware
    files: list[RunFileName]
    """
    The files stored for the run, known once it has finished; empty while it solves.
    """
    slot: RunSlot
    estimate: RunEstimate | None
    """
    The estimate made when the run started (ADR-049); null for runs made before M2.12.
    """
    stop_limit: Annotated[StopLimit | None, Field(alias="stopLimit")]
    """
    When the run is stopped if it has not finished (M8.3); null for runs made before it.
    """
    usage: RunUsage | None
    """
    Known once the run has finished; null while it solves and for runs that were not metered.
    """
    status: RunStatus
    stage: str | None
    """
    What the solve job is doing: queued, then the worker's stage.
    """
    progress: RunProgress | None
    """
    While the run solves; null once it has ended.
    """
    problem: str | None
    """
    Why the run failed, or that it was cancelled or stopped at its limit, in plain language.
    """
    failure: RunFailure | None = None
    """
    Who is at fault for a failed run and the cause (M8.4); null unless status is failed. The API always sends it; it is optional only so that run views frozen into report jobs before M8.4 stay valid.
    """
    result: SolveResult | None
    number: Annotated[int | None, Field(ge=1)] = None
    """
    The run's number in its simulation, 1 for its first (M15.3). It counts every run of the simulation, so it stays when older runs are not listed.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]
    raw_output: Annotated[RunRawOutput, Field(alias="rawOutput")]
    copied_from: Annotated[RunCopiedFrom | None, Field(alias="copiedFrom")] = None
    """
    For a run copied from an example (M19.7c, SPEC 13.4 visitor mode item 3): the example it came from. No solver ran for the copy, so it used no solver time and its usage is null. Null for a run solved in its own simulation. The API always sends it; it is optional only so that run views frozen into report jobs before M19.7c stay valid.
    """
    acknowledged_warnings: Annotated[
        list[AcknowledgedWarning] | None,
        Field(alias="acknowledgedWarnings", min_length=1),
    ] = None
    """
    The words of the Warnings before a run that its user acknowledged when it started (SPEC 1.4; M21.8, ADR-310), in the order the Solver panel listed them; a rerun carries its run's. Absent for a run started with none, and for runs started before M21.8. The mesh quality gate's acknowledgement is mesh.warningsAcknowledged.
    """


class RunResponse(BaseModel):
    """
    Answer to POST /api/simulations/{id}/runs and POST /api/runs/{id}/rerun (HTTP 201), and to GET /api/runs/{id} and PUT /api/runs/{id}/pin.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    run: RunView
    wait: dict[str, Any] | None = None
    """
    On GET while the solve job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112).
    """


class RunListResponse(BaseModel):
    """
    Answer to GET /api/simulations/{id}/runs: the simulation's runs, newest first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    runs: list[RunView]


class SharedRunView(BaseModel):
    """
    A succeeded run as anyone holding its share link sees it (M8.7): the frozen setup, mesh, versions and results, without the owner's slot, estimate or usage.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    spec: SimulationSpec
    mesh: RunMesh
    software: RunSoftware
    status: Literal["succeeded"]
    """
    Always succeeded: only a succeeded run can be shared.
    """
    result: SolveResult
    created_at: Annotated[str, Field(alias="createdAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]


class SharedRunResponse(BaseModel):
    """
    Answer to GET /api/shared/{token}: the shared run, the name of the simulation it was run from, and the owner's unit system, which the results are first shown in.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    run: SharedRunView
    simulation_name: Annotated[str, Field(alias="simulationName")]
    unit_system: Annotated[str, Field(alias="unitSystem")]


SolveResult.model_rebuild()
