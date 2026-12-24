# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field


class MeshSizeZones(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    near_gap: Annotated[float, Field(alias="nearGap", ge=0.0)]
    """
    The depth beside a narrow gap meshed at the gap's own size, in gaps.
    """
    rim: Annotated[float, Field(ge=0.0)]
    """
    How much of a zone lies past its face's edges: its volume is depth times area plus this times perimeter times half the depth squared.
    """
    curve_slope: Annotated[float, Field(alias="curveSlope", gt=0.0)]
    """
    The growth of the element size per unit of distance from a curved face.
    """


type FittedElement = Annotated[int, Field(ge=0)]


type Order1Item = Annotated[int, Field(ge=0)]


type Order2Item = Annotated[int, Field(ge=0)]


class FittedElements(BaseModel):
    """
    The smallest and largest element counts each order's memory law was measured on.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    order1: Annotated[list[Order1Item], Field(max_length=2, min_length=2)]
    order2: Annotated[list[Order2Item], Field(max_length=2, min_length=2)]


type RangeItem = Annotated[float, Field(gt=0.0)]


type RangeWithoutGap = Annotated[float, Field(gt=0.0)]


type HexahedraRangeItem = Annotated[float, Field(gt=0.0)]


class MeshSizeLaw(BaseModel):
    """
    A count as the sum over the bodies of a coefficient times the cells the body's volume holds and one times each of its faces' areas over the face's element size squared, with coefficients for bodies of tetrahedra and for bodies swept into hexahedra. A face of a body of tetrahedra is meshed at the largest element, at its narrow gap over the cells across it where proximity capture is on, or at its radius times curvature capture's angle, whichever is smallest, and the sizes grow from there into the body; a swept body's volume is at the largest element (worker/benchmarks/solver/fit.py, size_features; packages/spec/src/estimator.ts, sizeTerms).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tetrahedra_volume: Annotated[float, Field(alias="tetrahedraVolume", ge=0.0)]
    """
    Per cell of a body of tetrahedra: its volume over the element size cubed, summed over the sizes in it.
    """
    tetrahedra_area: Annotated[float, Field(alias="tetrahedraArea", ge=0.0)]
    """
    Per face area over the element size squared, for a body of tetrahedra.
    """
    hexahedra_volume: Annotated[float, Field(alias="hexahedraVolume", ge=0.0)]
    """
    Per volume over the element size cubed, for a swept body; 0 for first-order meshes, which are never swept.
    """
    hexahedra_area: Annotated[float, Field(alias="hexahedraArea", ge=0.0)]
    """
    Per face area over the element size squared, for a swept body.
    """
    range: Annotated[list[RangeItem], Field(max_length=2, min_length=2)]
    """
    The ratios of measured to fitted at the low and the high end of the share, for bodies of tetrahedra.
    """
    range_without_gaps: Annotated[
        list[RangeWithoutGap],
        Field(alias="rangeWithoutGaps", max_length=2, min_length=2),
    ]
    """
    The same for a geometry whose import recorded neither the faces' gaps nor their bends (from before M24.39), each face taken at its body's thickness, twice its volume over its area.
    """
    hexahedra_range: Annotated[
        list[HexahedraRangeItem],
        Field(alias="hexahedraRange", max_length=2, min_length=2),
    ]
    """
    The same for swept bodies; 1 and 1 for first-order meshes, which are never swept.
    """


type FittedNode = Annotated[int, Field(ge=1)]


type FittedMode = Annotated[int, Field(ge=1)]


class PeakMemoryShape(BaseModel):
    """
    A term for a part's shape in a static run's memory (M23.3c, ADR-384): a mesh of ten-node tetrahedra alone with more nodes per element than nodesPerElement, in a run of one step, is estimated at peakMemoryBytes's constant plus its growing part times (nodes per element / nodesPerElement) ^ -exponent. A part whose elements lie near its surface fills in less than the block the law was fitted on. nodesPerElement is the block solves' largest, so none of them changes; exponent is the largest that keeps every mesh of one body measured, the host benchmark's parts and the plates of plates.json, at the block solves' lowest estimate over peak or above it, an envelope over every row. Since M23.3d (ADR-387) the term is the largest body's, by that body's own nodes and elements: what is joined to it takes joinedMemoryShare. A mesh with hexahedra, a four-node mesh, a run of load cases, and an estimate without the mesh's bodies do not take it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    nodes_per_element: Annotated[float, Field(alias="nodesPerElement", gt=0.0)]
    exponent: Annotated[float, Field(gt=0.0)]
    parts: Annotated[int, Field(ge=1)]
    """
    The solves the exponent is held to.
    """


class MaxElements(BaseModel):
    """
    The elements of the largest solid block this solver holds, per element order, on a machine of limitMemoryBytes, which sizes the measurements at the limit (verification/harness/limits.py); a run is judged by the memory its own mesh's degrees of freedom need, not by this count (M24.34, ADR-398): the node count whose fitted peak memory times memoryMargin fits in usableMemoryFraction of it, turned into elements with the nodes per element of the measured mesh nearest it, at most the largest mesh measured, rounded down to a thousand.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    order1: Annotated[int, Field(ge=1)]
    """
    Four-node tetrahedra.
    """
    order2: Annotated[int, Field(ge=1)]
    """
    Ten-node tetrahedra.
    """


class MaxNodes(BaseModel):
    """
    The node count each element limit stands for, per element order: maxElements times the nodes per element of the measured mesh it was worked out from (M20.50, ADR-292). With maxElements it is the solid block of tetrahedra that a size given without a mesh is for.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    order1: Annotated[int, Field(ge=1)]
    """
    Four-node tetrahedra.
    """
    order2: Annotated[int, Field(ge=1)]
    """
    Ten-node tetrahedra.
    """


class HexahedralNodes(BaseModel):
    """
    What one node of a body of 20-node hexahedra counts as, in nodes of tetrahedra, for this solver (M20.50, ADR-292): a mesh's memory is estimated at its other nodes plus memory times its hexahedral nodes, and its time at its other nodes plus time times them. Measured on hexahedral and mixed meshes (worker/benchmarks/solver/hexsteps.json), among those that need a quarter or more of the memory of a ten-node mesh at the limit: memory against this model's memory law, from the largest mesh of each family (the swept block, the mixed block, the swept shaft), the one nearest the limit, the largest of those; time the largest of every such mesh against tetrahedral meshes timed on the same machine. Each rounded up to a thousandth.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    memory: Annotated[float, Field(ge=1.0)]
    time: Annotated[float, Field(gt=0.0)]


class PowerLaw(BaseModel):
    """
    constant + coefficient * nodes ^ exponent, where nodes is the mesh's node count.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    constant: Annotated[float, Field(ge=0.0)]
    coefficient: Annotated[float, Field(gt=0.0)]
    exponent: Annotated[float, Field(gt=0.0)]
    largest_ratio: Annotated[float, Field(alias="largestRatio", gt=0.0)]
    """
    Largest measured value over the fitted one among the measurements: how far the fit fell short at worst.
    """


class MeshSizeOrder(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    elements: MeshSizeLaw
    nodes: MeshSizeLaw
    meshes: Annotated[int, Field(ge=1)]
    """
    How many meshes of the corpus the laws were fitted on.
    """
    fitted_elements: Annotated[
        list[FittedElement], Field(alias="fittedElements", max_length=2, min_length=2)
    ]
    """
    The fewest and the most elements among those meshes.
    """


class MeshJobLaws(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    order1: PowerLaw
    order2: PowerLaw


class ModalModel(BaseModel):
    """
    A modal run's peak memory and job time are a part for the mesh plus a part per mode found: peakMemoryBytes + modes × peakMemoryBytesPerMode, and the same for jobSeconds (M6.3). Each part is a power law in the node count. The largestRatio of peakMemoryBytes and jobSeconds is the worst shortfall of the whole sum among the modal measurements.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    solver: str
    """
    The solver and threads the fit was measured with.
    """
    peak_memory_bytes: Annotated[PowerLaw, Field(alias="peakMemoryBytes")]
    """
    Peak resident memory of the solver process, the part that does not grow with the modes.
    """
    peak_memory_bytes_per_mode: Annotated[PowerLaw, Field(alias="peakMemoryBytesPerMode")]
    """
    Peak resident memory added by each mode asked for.
    """
    job_seconds: Annotated[PowerLaw, Field(alias="jobSeconds")]
    """
    Wall time of the solve job's billable phase, the part that does not grow with the modes.
    """
    job_seconds_per_mode: Annotated[PowerLaw, Field(alias="jobSecondsPerMode")]
    """
    Wall time added by each mode asked for.
    """
    fitted_nodes: Annotated[
        list[FittedNode], Field(alias="fittedNodes", max_length=2, min_length=2)
    ]
    """
    Smallest and largest node count among the measurements; outside this range the estimate is an extrapolation.
    """
    fitted_modes: Annotated[
        list[FittedMode], Field(alias="fittedModes", max_length=2, min_length=2)
    ]
    """
    Fewest and most modes among the measurements.
    """
    max_elements: Annotated[MaxElements, Field(alias="maxElements")]
    """
    As for a linear static run, for a modal run that asks for the most modes a setup may have (100), so the count holds for every modal run.
    """
    max_nodes: Annotated[MaxNodes, Field(alias="maxNodes")]
    hexahedral_nodes: Annotated[HexahedralNodes, Field(alias="hexahedralNodes")]


class JobSecondsByOrder(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    order1: PowerLaw
    """
    Four-node tetrahedra.
    """
    order2: PowerLaw
    """
    Ten-node tetrahedra.
    """


class MeshSizeModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    source: str
    """
    What the model was fitted on, for people.
    """
    share: Annotated[float, Field(gt=0.0, le=1.0)]
    """
    The share of the benchmark's meshes whose ratio of measured to fitted lies inside each range; of the meshes of tetrahedra the parts of the corpus, the generated parts and the machined parts count as a third each, however many meshes each has. Of the swept bodies' meshes the range holds fewer, about nine in ten: its high end leaves out those a thin wall or a small feature of the section holds down at a coarse size.
    """
    zones: MeshSizeZones
    """
    How far small elements reach from a face sized below the largest element (M24.39, ADR-412).
    """
    body_element_limit: Annotated[int, Field(alias="bodyElementLimit", ge=1)]
    """
    The tetrahedra the engine makes in one body at most: over it the mesh job leaves the body's narrow gaps out and meshes it again.
    """
    order1: MeshSizeOrder
    """
    Meshes of 4-node tetrahedra.
    """
    order2: MeshSizeOrder
    """
    Second-order meshes: 10-node tetrahedra and, on swept bodies, 20-node hexahedra.
    """


class MeshJobModel(BaseModel):
    """
    Laws of the engine's mesh job in elements, by element order: constant + coefficient * elements ^ exponent. A 20-node hexahedron counts as hexahedralElements second-order tetrahedra.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    peak_memory_bytes: Annotated[MeshJobLaws, Field(alias="peakMemoryBytes")]
    """
    Peak memory of the job, bytes: its own process and the largest of the children it starts one after the other.
    """
    job_seconds: Annotated[MeshJobLaws, Field(alias="jobSeconds")]
    """
    Seconds the job holds its Light slot with every slot busy, from its claim to its outcome.
    """
    fitted_elements: Annotated[FittedElements, Field(alias="fittedElements")]
    """
    The smallest and largest element counts each order's memory law was measured on.
    """
    hexahedral_elements: Annotated[float, Field(alias="hexahedralElements", gt=0.0)]
    """
    What one 20-node hexahedron counts as in second-order tetrahedra, in the job's memory and time: the largest ratio found on the swept block.
    """


class ModalSolverModels(BaseModel):
    """
    One model per equation solver a modal run may use (M6.3). A solver without one cannot solve a modal run: CalculiX refuses the iterative solvers on a frequency step (ADR-070), and PaStiX is not measured (ADR-072).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    pastix: ModalModel | None = None
    spooles: ModalModel | None = None


class AnalysisModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    solver: str
    """
    The solver and threads the fit was measured with.
    """
    threads: Annotated[int | None, Field(ge=1)] = None
    """
    The threads the solver runs on in a Standard slot, which jobSecondsByOrder is for (M23.5b, ADR-378; M23.3a, ADR-379): two for PaStiX, one for every other solver. A table without it is for one thread.
    """
    peak_memory_bytes: Annotated[PowerLaw, Field(alias="peakMemoryBytes")]
    """
    Peak resident memory of the solver process, for both element orders.
    """
    job_seconds_by_order: Annotated[JobSecondsByOrder, Field(alias="jobSecondsByOrder")]
    """
    Wall time of the solve job, fitted per element order: per node a ten-node mesh takes longer to solve than a four-node one, most of all with the iterative solvers (M8.9). Since M23.3a (ADR-379) the whole time the job holds a Standard slot on the host the benchmark ran on, every slot busy, on the slot's threads: the constant is the time a job holds its slot however small its mesh.
    """
    job_seconds_one_thread_by_order: Annotated[
        JobSecondsByOrder | None, Field(alias="jobSecondsOneThreadByOrder")
    ] = None
    """
    For a solver that runs on more than one thread in a Standard slot: its time laws on one thread, as a slot of one thread runs it (M23.3a, ADR-379).
    """
    fitted_nodes: Annotated[
        list[FittedNode], Field(alias="fittedNodes", max_length=2, min_length=2)
    ]
    """
    Smallest and largest node count among the measurements; outside this range the estimate is an extrapolation.
    """
    max_elements: Annotated[MaxElements, Field(alias="maxElements")]
    max_nodes: Annotated[MaxNodes, Field(alias="maxNodes")]
    hexahedral_nodes: Annotated[HexahedralNodes, Field(alias="hexahedralNodes")]
    peak_memory_shape: Annotated[PeakMemoryShape | None, Field(alias="peakMemoryShape")] = None
    joined_memory_share: Annotated[float | None, Field(alias="joinedMemoryShare", ge=1.0)] = None
    """
    The share of peakMemoryBytes's growing part that the bodies joined to a mesh's largest body are estimated at, on a mesh of ten-node tetrahedra (M23.3d, ADR-387): the growing part of all its nodes less that of the largest body's, which takes peakMemoryShape's share. Bodies bonded or sharing faces fill in as one solid part does however slender each is. The most any static solve of plates.json, or of the host benchmark's parts, of several bodies needs to stay at the block solves' lowest estimate over peak; never less than 1. A table without it takes 1.
    """
    thermal_stress_memory_share: Annotated[
        float | None, Field(alias="thermalStressMemoryShare", ge=1.0)
    ] = None
    """
    What a thermal stress run's share of peakMemoryBytes's growing part is multiplied by (M23.3d, ADR-387): the temperatures and the stresses are solved in one process, whose peak is above the static solve's on the same mesh. The most any thermal stress solve measured needs to stay at the block solves' lowest estimate over peak; never less than 1. A table without it estimates a thermal stress run as a static one.
    """
    load_cases_memory_share: Annotated[
        float | None, Field(alias="loadCasesMemoryShare", ge=1.0)
    ] = None
    """
    What the share of peakMemoryBytes's growing part is multiplied by for a static run of several load cases (M23.3d, ADR-387): each case is a step of its own, and the peak over several steps is above one step's on the same mesh, by as much for three cases as for ten to within a tenth. The most any solve of several load cases in plates.json needs to stay at the block solves' lowest estimate over peak; never less than 1. A table without it estimates such a run as one of one step on the law whole.
    """
    steady_thermal_memory_share: Annotated[
        float | None, Field(alias="steadyThermalMemoryShare", gt=0.0, le=1.0)
    ] = None
    """
    The share of peakMemoryBytes's growing part (the law less its constant) a steady thermal run's memory is estimated at (M23.3c, ADR-384): one unknown a node where a structural run solves three, about a ninth of the matrix's entries, but the solver's index arrays and the mesh's own do not shrink with them; never less than a ninth, and at least what every thermal part the host benchmark measured and every steady thermal solve of the block (steps.json) needs to stay at the block solves' lowest estimate over peak. A table without it estimates a thermal run with the static law whole (ADR-064).
    """


class SolverModels(BaseModel):
    """
    One model per equation solver a run can use (ADR-063), keyed as SimulationSpec's solver.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    pastix: AnalysisModel
    spooles: AnalysisModel
    iterative_cholesky: AnalysisModel
    iterative_scaling: AnalysisModel


class Analyses(BaseModel):
    """
    One model per analysis type a run can have.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    linear_static: SolverModels
    """
    Linear static runs; steady-state thermal and thermal stress runs are estimated with it too (ADR-064).
    """
    modal: ModalSolverModels


class EstimatorTable(BaseModel):
    """
    Shape of packages/spec/estimator.json, the run estimator's fitted coefficients (ARCHITECTURE.md, Estimator; ADR-049). Written by worker/benchmarks/solver/fit.py from the benchmark data; never edited by hand. Every quantity is SI: bytes and seconds.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    version: Annotated[int, Field(ge=1)]
    """
    Bumped whenever a coefficient changes, so a run's frozen estimate says which fit made it.
    """
    source: str
    """
    Where the fit's data came from, for people.
    """
    analyses: Analyses
    """
    One model per analysis type a run can have.
    """
    memory_margin: Annotated[float, Field(alias="memoryMargin", ge=1.0)]
    """
    Factor on the fitted peak memory that a machine size must hold before it is recommended. Recommendations are conservative on memory, because the platform pays when its recommendation is too small (ARCHITECTURE.md).
    """
    usable_memory_fraction: Annotated[float, Field(alias="usableMemoryFraction", gt=0.0, le=1.0)]
    """
    Share of a machine size's memory the solver may use; the rest is left to the system and the worker.
    """
    limit_memory_bytes: Annotated[int, Field(alias="limitMemoryBytes", ge=1)]
    """
    Memory of the machine maxElements is for (ADR-063), and the solver slot's where no host says its own (ADR-368).
    """
    mesh_size: Annotated[MeshSizeModel, Field(alias="meshSize")]
    """
    The mesh-size model (M20.11, ADR-242; ADR-210 reading 11): how many elements and nodes a mesh will have before it is generated, from each body's volume, its faces' areas and radii and the sizes the mesh settings give, fitted on the committed part corpus (worker/benchmarks/solver/sizes.json). The estimate card shows the fitted count times each end of the range.
    """
    mesh_job: Annotated[MeshJobModel, Field(alias="meshJob")]
    """
    The engine's mesh job (M23.3b, ADR-381; SPEC 10.4, 4.6): its peak memory and the time it holds its Light slot, by the elements it makes and their order. Memory is fitted on the job measured in a container (the rows of worker/benchmarks/solver/meshjob.py in mesh.json), time on the host benchmark's mesh rows (fit.py's TIME_BENCHMARK). A mesh whose range's low end needs more than the largest Light slot's memory is refused at the estimate (ADR-321 reading 9).
    """
