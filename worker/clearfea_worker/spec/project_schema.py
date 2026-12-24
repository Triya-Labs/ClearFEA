# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Project = Annotated[Any, Field(title="Project")]
"""
Wire shapes of the project and folder routes (docs/ARCHITECTURE.md section 4, ADR-038, ADR-114, ADR-124). Each user has projects, at the top of their home or in folders; a deleted project or folder goes to the trash and is purged after the trash retention period. Times are ISO 8601 UTC. Each message is a definition under $defs.
"""


type Name = Annotated[str, Field(max_length=120, min_length=1)]
"""
A project or folder name. Spaces at either end are removed; an empty name is refused.
"""


class ProjectView(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: str
    description: str | None
    """
    What the project is for, as given in the new-project dialog (SPEC 13.8, ADR-188); null when none was given.
    """
    unit_system: Annotated[str, Field(alias="unitSystem")]
    """
    Id of a unit system in packages/spec/units.json: the unit every quantity field offers first and the unit results are shown in.
    """
    folder_id: Annotated[str | None, Field(alias="folderId")]
    """
    The folder holding the project; null at the top of the home.
    """
    deleted_at: Annotated[str | None, Field(alias="deletedAt")]
    """
    When the project went to the trash; null outside it.
    """
    last_opened_at: Annotated[str | None, Field(alias="lastOpenedAt")]
    thumbnail_at: Annotated[str | None, Field(alias="thumbnailAt")]
    """
    When the viewer last stored the project's thumbnail; null for none.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    updated_at: Annotated[str, Field(alias="updatedAt")]


class FolderView(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: str
    parent_id: Annotated[str | None, Field(alias="parentId")]
    """
    The folder holding this one; null at the top of the home.
    """
    deleted_at: Annotated[str | None, Field(alias="deletedAt")]
    """
    When the folder went to the trash; null outside it.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    updated_at: Annotated[str, Field(alias="updatedAt")]


class ProjectResponse(BaseModel):
    """
    Answer to GET and PATCH /api/project, and to the routes under /api/projects that act on one project.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    project: ProjectView


class FolderResponse(BaseModel):
    """
    Answer to the routes under /api/folders that act on one folder.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    folder: FolderView


class HomeResponse(BaseModel):
    """
    Answer to GET /api/projects: every folder and project of the user, those in the trash included (deletedAt set). An item in the trash is shown at the top of the trash when its folder is outside the trash or went there at a different time; the rest went with that folder and come back with it. Each is purged trashRetentionDays after its deletedAt.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    folders: list[FolderView]
    projects: list[ProjectView]
    trash_retention_days: Annotated[int, Field(alias="trashRetentionDays", ge=0)]


class ProjectUpdate(BaseModel):
    """
    Body of PATCH /api/project. The unit system must be one units.json lists.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    unit_system: Annotated[str, Field(alias="unitSystem", max_length=50, min_length=1)]


type Description = Annotated[str, Field(max_length=1000)]
"""
A project's description. Spaces at either end are removed; an empty one is kept as none.
"""


class ProjectCreate(BaseModel):
    """
    Body of POST /api/projects: a new, empty project, at the top of the home (folderId null or left out) or in a folder outside the trash, as the new-project dialog makes it (SPEC 13.8, ADR-188). description is left out or empty for none; unitSystem, one units.json lists, is left out for the unit system of the user's profile.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Name
    folder_id: Annotated[str | None, Field(alias="folderId")] = None
    description: Description | None = None
    unit_system: Annotated[str | None, Field(alias="unitSystem", max_length=50, min_length=1)] = (
        None
    )


class ProjectChange(BaseModel):
    """
    Body of PATCH /api/projects/{id}: rename it, move it (folderId null for the top of the home), or set its unit system. At least one; a project in the trash is restored first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Name | None = None
    folder_id: Annotated[str | None, Field(alias="folderId")] = None
    unit_system: Annotated[str | None, Field(alias="unitSystem", max_length=50, min_length=1)] = (
        None
    )


class FolderCreate(BaseModel):
    """
    Body of POST /api/folders: a new folder at the top of the home (parentId null or left out) or inside a folder outside the trash.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Name
    parent_id: Annotated[str | None, Field(alias="parentId")] = None


class FolderChange(BaseModel):
    """
    Body of PATCH /api/folders/{id}: rename it or move it (parentId null for the top of the home, never into itself or a folder inside it). At least one; a folder in the trash is restored first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Name | None = None
    parent_id: Annotated[str | None, Field(alias="parentId")] = None


class DuplicateRequest(BaseModel):
    """
    Body of POST /api/projects/{id}/duplicate and POST /api/folders/{id}/duplicate, which may be empty: the copy's name (default: the original's with " (copy)") and where it goes (default: beside the original). The copy holds the geometries and simulation setups, not meshes, runs or reports.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Name | None = None
    folder_id: Annotated[str | None, Field(alias="folderId")] = None


class ExampleCopyResponse(BaseModel):
    """
    Answer to POST /api/projects/examples/{exampleId}/copy (HTTP 201), whose body is a DuplicateRequest that may be empty (default name: the example's title; default place: the top of the home). The new project is the signed-in user's own and holds the example's geometry, its setup with its saved views and report options, the mesh its stored run was solved on and that run, copied without solving (M19.7c, SPEC 13.4 visitor mode item 3, 14.3). simulationId and runId name the copy's simulation and run, so the workbench can open the result at once.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    project: ProjectView
    simulation_id: Annotated[str, Field(alias="simulationId")]
    run_id: Annotated[str, Field(alias="runId")]


class ProjectPageGeometry(BaseModel):
    """
    A geometry of the project, as the project page lists it (SPEC 13.8, M19.5b). Its preparations join with M20.3.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: str
    """
    The STEP file's name as uploaded.
    """
    status: Literal["importing", "needs_unit", "unconfirmed", "ready", "failed", "cancelled"]
    """
    The geometry's state, as GeometryStatus of geometry.schema.json names it.
    """
    size_bytes: Annotated[int, Field(alias="sizeBytes", ge=0)]
    body_count: Annotated[int | None, Field(alias="bodyCount", ge=0)]
    face_count: Annotated[int | None, Field(alias="faceCount", ge=0)]
    created_at: Annotated[str, Field(alias="createdAt")]
    """
    When it was uploaded.
    """


class ProjectPageSimulation(BaseModel):
    """
    A simulation of the project, as the project page lists it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: str
    geometry_id: Annotated[str, Field(alias="geometryId")]
    analysis: Literal["linear_static", "steady_thermal", "thermal_stress", "modal"]
    """
    The analysis type of its setup, as AnalysisType of simulation.schema.json names it.
    """
    run_count: Annotated[int, Field(alias="runCount", ge=0)]
    created_at: Annotated[str, Field(alias="createdAt")]
    updated_at: Annotated[str, Field(alias="updatedAt")]


class CopiedFrom(BaseModel):
    """
    The example the run was copied from (M19.7c); null for a run solved here.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    example_id: Annotated[str, Field(alias="exampleId")]
    title: str


class ProjectPageRun(BaseModel):
    """
    A row of the project page's runs table (SPEC 13.8): name, state, lane, duration and solver time used.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    simulation_id: Annotated[str, Field(alias="simulationId")]
    simulation_name: Annotated[str, Field(alias="simulationName")]
    number: Annotated[int, Field(ge=1)]
    """
    Its number in its simulation, 1 for the first; with the simulation's name it is the run's name.
    """
    status: Literal["solving", "succeeded", "failed", "cancelled", "stopped"]
    """
    As RunStatus of simulation.schema.json names it.
    """
    lane: Literal["quick", "standard"]
    """
    The lane its solve job is queued in, as UsageLane of usage.schema.json names it (SPEC 10.4; M23.2a, ADR-368): quick or standard; a run queued before M23.2a, or copied from an example, standard.
    """
    queued_at: Annotated[str, Field(alias="queuedAt")]
    started_at: Annotated[str | None, Field(alias="startedAt")]
    """
    When a worker took its solve job; null while it waits, and for a run copied from an example.
    """
    finished_at: Annotated[str | None, Field(alias="finishedAt")]
    duration_seconds: Annotated[int | None, Field(alias="durationSeconds", ge=0)]
    """
    Whole seconds from startedAt to its end; null until both are known.
    """
    solver_seconds: Annotated[int | None, Field(alias="solverSeconds", ge=0)]
    """
    The solver time it used, in whole seconds, as the usage ledger counts it: 0 when nothing was counted (a fault in ClearFEA, a cancel before the start, a return); null while it solves and for a run copied from an example, which used none.
    """
    copied_from: Annotated[CopiedFrom | None, Field(alias="copiedFrom")]
    """
    The example the run was copied from (M19.7c); null for a run solved here.
    """


class ProjectPageReport(BaseModel):
    """
    The latest report asked for of one of the project's runs. Once it has succeeded its DOCX is GET /api/runs/{runId}/report/docx and its PDF GET /api/runs/{runId}/report/pdf.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    run_id: Annotated[str, Field(alias="runId")]
    simulation_id: Annotated[str, Field(alias="simulationId")]
    simulation_name: Annotated[str, Field(alias="simulationName")]
    run_number: Annotated[int, Field(alias="runNumber", ge=1)]
    status: Literal["queued", "making", "succeeded", "failed"]
    """
    As ReportStatus of report.schema.json names it.
    """
    size_bytes: Annotated[int | None, Field(alias="sizeBytes", ge=0)]
    pdf_size_bytes: Annotated[int | None, Field(alias="pdfSizeBytes", ge=0)]
    created_at: Annotated[str, Field(alias="createdAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]


class ProjectPageShareLink(BaseModel):
    """
    A run of the project with an active read-only share link (M8.7). The link itself is shown only when it is made: the server keeps no more than its token's hash.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    run_id: Annotated[str, Field(alias="runId")]
    simulation_id: Annotated[str, Field(alias="simulationId")]
    simulation_name: Annotated[str, Field(alias="simulationName")]
    run_number: Annotated[int, Field(alias="runNumber", ge=1)]
    created_at: Annotated[str, Field(alias="createdAt")]
    """
    When the active link was made.
    """


class ProjectActivity(BaseModel):
    """
    One line of the project page's activity log, read from the records the server already keeps (ADR-173 reading 7, ADR-198): no separate trail is written. project_created, geometry_uploaded, simulation_created, mesh_started, run_started, run_copied (a run copied from an example, M19.7c, which was never solved), report_asked and share_link_made happen when the record is made; mesh_finished, run_finished and report_finished when its job ends, with how it ended in status.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    at: str
    kind: Literal[
        "project_created",
        "geometry_uploaded",
        "simulation_created",
        "mesh_started",
        "mesh_finished",
        "run_started",
        "run_finished",
        "run_copied",
        "report_asked",
        "report_finished",
        "share_link_made",
    ]
    label: str
    """
    What it happened to, in words: the project's or a geometry's or simulation's name, or the simulation's name and the run's number.
    """
    status: Literal["succeeded", "failed", "cancelled", "stopped"] | None
    """
    How a job ended, for the three kinds that end one; null for the rest.
    """
    geometry_id: Annotated[str | None, Field(alias="geometryId")]
    simulation_id: Annotated[str | None, Field(alias="simulationId")]
    run_id: Annotated[str | None, Field(alias="runId")]


class ProjectPageResponse(BaseModel):
    """
    Answer to GET /api/projects/{id}/page: the project page of SPEC 13.8 (M19.5b, ADR-198), for the project's owner only. Geometries and simulations oldest first; runs, reports, share links and the activity log newest first. The activity log holds at most the 200 newest lines.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    project: ProjectView
    geometries: list[ProjectPageGeometry]
    simulations: list[ProjectPageSimulation]
    runs: list[ProjectPageRun]
    reports: list[ProjectPageReport]
    share_links: Annotated[list[ProjectPageShareLink], Field(alias="shareLinks")]
    activity: Annotated[list[ProjectActivity], Field(max_length=200)]
