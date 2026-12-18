# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type View = Annotated[Any, Field(title="View")]
"""
Saved views of a simulation (M3.6, ADR-055): where the camera is, which bodies are hidden and, for views saved on results, what the result view shows. The report (M7) draws its pictures from them. Lengths are in metres. Each message is a definition under $defs.
"""


type ViewPoint = Annotated[list[float], Field(max_length=3, min_length=3)]
"""
x, y, z in metres, in the geometry's axes.
"""


class ViewCamera(BaseModel):
    """
    The camera looks from position at target, with the y axis up on screen (the viewer orbits about y). Its field of view is the viewer's own.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    position: ViewPoint
    target: ViewPoint


type ResultQuantity = Literal[
    "displacement",
    "displacementX",
    "displacementY",
    "displacementZ",
    "vonMises",
    "principal1",
    "principal2",
    "principal3",
    "stressXX",
    "stressYY",
    "stressZZ",
    "stressXY",
    "stressYZ",
    "stressZX",
    "strainXX",
    "strainYY",
    "strainZZ",
    "strainXY",
    "strainYZ",
    "strainZX",
    "safetyFactor",
    "tresca",
    "maxShear",
    "equivalentStrain",
    "mechanicalStrainXX",
    "mechanicalStrainYY",
    "mechanicalStrainZZ",
    "mechanicalStrainXY",
    "mechanicalStrainYZ",
    "mechanicalStrainZX",
    "thermalStrainXX",
    "thermalStrainYY",
    "thermalStrainZZ",
    "thermalStrainXY",
    "thermalStrainYZ",
    "thermalStrainZX",
    "stressError",
    "temperature",
    "heatFlux",
    "heatFluxX",
    "heatFluxY",
    "heatFluxZ",
    "modeShape",
]
"""
A quantity the result view can colour the model by (apps/web/src/viewer/resultFields.ts); temperature for a steady-state thermal run (M5.1), and its heat flux magnitude and components (M5.3); a modal run's mode shape (M6.2), whose mode a view keeps in mode; the displacement's components (M16.2); the Tresca and maximum shear stress, the equivalent strain, the mechanical and thermal strain of a static step with temperatures, and CalculiX's error estimate (M21.7, ADR-303).
"""


class ResultComponents(BaseModel):
    """
    The components a vector or tensor quantity is shown in (M16.2, ADR-139): along the axes of one of the run's coordinate systems (cartesian), or radial, hoop and axial about its z axis through its origin (cylindrical). Null or left out: global axes. Display only; the run's fields stay in global components.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    system: Annotated[str, Field(min_length=1)]
    """
    The id of a coordinate system in the run's spec.
    """
    kind: Literal["cartesian", "cylindrical"]


type Deformation = Literal["undeformed", "true", "auto"]
"""
How the result view draws the shape: undeformed, at true scale, or exaggerated to be seen.
"""


class ViewCut(BaseModel):
    """
    A cut plane across one axis (M3.4): at is where along the model it lies, 0 at the smallest coordinate and 1 at the largest; it cuts away the larger coordinates unless flipped.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    axis: Literal[0, 1, 2]
    at: Annotated[float, Field(ge=0.0, le=1.0)]
    flipped: bool


type ColourMap = Literal["rainbow", "coolWarm", "viridis", "greyscale"]
"""
The colours of the result bands from the smallest value to the largest (M17.1, ADR-118): rainbow (blue to red, the default), cool to warm (blue through white to red), viridis (purple through green to yellow) or greyscale (black to white).
"""


class Range(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    min: float
    max: float


class ViewLegend(BaseModel):
    """
    How the result bands are drawn (M17.1, ADR-118): how many bands, in which colours, and over the values drawn (range null) or a fixed range in SI units, values beyond it taking the end colours. Display only: no value is computed differently.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    bands: Annotated[int, Field(ge=3, le=16)]
    """
    How many bands; with continuous colours, how many steps the legend's values are written at.
    """
    colour_map: Annotated[ColourMap, Field(alias="colourMap")]
    scale: Literal["linear", "log"] | None = None
    """
    How values are placed between the ends (M21.11, ADR-307): linear, or logarithmic, which needs values above zero (where the values drawn reach zero or below, the scale starts at the smallest value above zero, at most six decades below the largest, and values at or below it take the lowest colour; with none above zero the view is drawn linear and says so). Left out for linear.
    """
    continuous: bool | None = None
    """
    True for colours that change smoothly with the value in place of bands of one colour each (M21.11, ADR-307). Left out for bands.
    """
    range: Range | None


type Tension = Annotated[float, Field(gt=0.0)]


type Compression = Annotated[float, Field(gt=0.0)]


class ViewSafety(BaseModel):
    """
    The safety factor tool's settings (SPEC 11.5; M21.11, ADR-307): a field worked out in the browser from the run's nodal stresses, by a theory (von Mises, Tresca, maximum principal stress or Mohr-Coulomb) against a limit (each material's yield strength, its ultimate tensile strength or a limit typed in), drawn as a safety factor, a safety margin (factor minus one) or a stress ratio. Display only. Limits typed in are in pascals: tension for a limit typed in, compression for Mohr-Coulomb's compressive limit (left out or null: the tensile limit).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    theory: Literal["vonMises", "tresca", "maxPrincipal", "mohrCoulomb"]
    limit: Literal["yield", "ultimate", "custom"]
    output: Literal["factor", "margin", "ratio"]
    tension: Tension | None = None
    compression: Compression | None = None


class ViewResult(BaseModel):
    """
    What a view saved on results shows. Probes are not kept: they belong to one run's mesh.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    quantity: ResultQuantity
    deformation: Deformation
    extremes: bool
    """
    Whether the min and max markers are drawn.
    """
    mode: Annotated[int | None, Field(ge=1)] = None
    """
    The mode a view of a modal run's mode shape shows, from 1 (M6.2); left out for other quantities.
    """
    result_set: Annotated[str | None, Field(alias="resultSet", pattern="^[A-Za-z0-9_-]{1,64}$")] = (
        None
    )
    """
    The load case or combination a view of a run with load cases shows, by its id in the setup (M21.4, ADR-317); left out for the first load case and for runs without load cases. A run without that id shows its first.
    """
    cut: ViewCut | None
    components: ResultComponents | None = None
    """
    The components the quantity is shown in (M16.2); left out or null for global axes.
    """
    legend: ViewLegend | None = None
    """
    The legend's bands, colours and range (M17.1); left out or null for 9 rainbow bands over the values drawn.
    """
    safety: ViewSafety | None = None
    """
    The safety factor tool's settings when the view shows safetyFactor (M21.11); left out or null for the run's stored safety factor against yield.
    """


class ViewSettings(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    camera: ViewCamera
    hidden_bodies: Annotated[list[int], Field(alias="hiddenBodies")]
    """
    Tags (topology.json) of the bodies not drawn. At least one body of the geometry stays shown.
    """
    result: ViewResult | None
    """
    Null for a view saved on the geometry or the mesh.
    """


type ViewName = Annotated[str, Field(max_length=100, min_length=1, pattern="\\S")]


class SavedView(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: ViewName
    settings: ViewSettings
    updated_at: Annotated[str, Field(alias="updatedAt")]


class SaveViewRequest(BaseModel):
    """
    Body of POST /api/simulations/:id/views. A view of the same name in the simulation is replaced.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: ViewName
    settings: ViewSettings


class ViewResponse(BaseModel):
    """
    Answer to POST /api/simulations/:id/views.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    view: SavedView


class ViewListResponse(BaseModel):
    """
    Answer to GET /api/simulations/:id/views: the simulation's views by name.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    views: list[SavedView]
