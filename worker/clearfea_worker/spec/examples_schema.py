# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Examples = Annotated[Any, Field(title="Examples")]
"""
The examples a server holds in its system space (SPEC 13.4, M19.6a, ADR-181): the manifest that defines them (packages/spec/samples/manifest.json), what the loader reports after running one through the platform, and the list of what the system space holds. Lengths in a definition are in its STEP file's unit; a view's are in metres. Each message is a definition under $defs.
"""


type ExampleId = Annotated[str, Field(pattern="^[A-Za-z0-9][A-Za-z0-9-]{0,63}$")]
"""
An example's id in the manifest (lower case, digits and hyphens), or a verification case's id such as V-01.
"""


type ExampleKind = Literal["example", "verification"]
"""
An example of the manifest, or a verification case of verification/cases (M19.6d).
"""


type ExamplePoint = Annotated[list[float], Field(max_length=3, min_length=3)]
"""
x, y, z in the definition's unit.
"""


class ExampleBox(BaseModel):
    """
    An axis-aligned box in the definition's unit. A face is named by the one face of the geometry whose bounding box this is (within 0.01 of the unit); a check's box limits it to the part of its face inside.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    min: ExamplePoint
    max: ExamplePoint


class ExampleReference(BaseModel):
    """
    A check's expected value as entered, in any unit of packages/spec/units.json for its quantity.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    value: float
    unit: Annotated[str, Field(min_length=1)]


class ExampleDefinitionCheck(BaseModel):
    """
    A check the example's result must meet, read as a verification case's check is (verification/README.md): a quantity on a named face (optionally inside a box), or a support's reaction. A load whose checks are not all met keeps the stored run it had.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Annotated[str, Field(max_length=200, min_length=1)]
    quantity: Annotated[str, Field(min_length=1)]
    """
    A quantity of the verification harness, such as vonMises, displacement.x or reaction.x.
    """
    face: Annotated[str | None, Field(min_length=1)] = None
    """
    The named face it is read on.
    """
    support: Annotated[str | None, Field(min_length=1)] = None
    """
    For a reaction or moment: the id of a support in spec.json.
    """
    load: Annotated[str | None, Field(min_length=1)] = None
    """
    For a heat flow: the id of a load in spec.json.
    """
    mode: Annotated[int | None, Field(ge=1)] = None
    """
    For a frequency or mode shape: the mode, from 1.
    """
    box: ExampleBox | None = None
    reference: ExampleReference
    tolerance: Annotated[float, Field(gt=0.0, le=1.0)]
    """
    The relative difference allowed, such as 0.01 for 1 percent.
    """
    why: Annotated[str, Field(min_length=1)]
    """
    The hand check behind the expected value, in one or two sentences.
    """


class ExampleDefinition(BaseModel):
    """
    One example: a STEP file, a setup with its mesh settings (spec.json in the folder, faces by the names below), a saved view, one line on what it shows, and the checks its result must meet. Made for this project.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ExampleId
    title: Annotated[str, Field(max_length=100, min_length=1)]
    summary: Annotated[str, Field(max_length=200, min_length=1)]
    """
    One line on what it shows.
    """
    folder: Annotated[str, Field(pattern="^[a-z0-9][a-z0-9-]*$")]
    """
    Its folder beside the manifest.
    """
    step: Annotated[str, Field(pattern="^[A-Za-z0-9][A-Za-z0-9._-]*\\.(step|stp)$")]
    """
    Its STEP file in that folder.
    """
    unit: Annotated[str, Field(min_length=1)]
    """
    The length unit the STEP file declares, confirmed after the upload.
    """
    faces: dict[str, ExampleBox]
    """
    Each face the setup and the checks name, by its bounding box.
    """
    edges: dict[str, ExampleBox] | None = None
    """
    Each edge a support names, by its bounding box (ADR-105).
    """
    view: dict[str, Any]
    """
    The saved view of the example's result, a ViewSettings of view.schema.json; packages/spec/test/examples.test.ts checks it against that definition, and the API does again when the loader saves it.
    """
    checks: Annotated[list[ExampleDefinitionCheck], Field(min_length=1)]


class ExampleManifest(BaseModel):
    """
    packages/spec/samples/manifest.json.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    version: Literal[1]
    examples: list[ExampleDefinition]


class ExampleCheckResult(BaseModel):
    """
    One row of a load's result table, as the loader printed it: the expected and found values with their units, the difference and what was allowed.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Annotated[str, Field(max_length=200, min_length=1)]
    expected: Annotated[str, Field(max_length=200)]
    found: Annotated[str, Field(max_length=300)]
    error: Annotated[str, Field(max_length=200)]
    tolerance: Annotated[str, Field(max_length=100)]
    ok: bool


type ExampleChecks = Annotated[list[ExampleCheckResult], Field(max_length=100, min_length=1)]


class ExampleLoadRequest(BaseModel):
    """
    Body of POST /api/examples/{id}/loads, sent by the loader signed in as the system account: a succeeded run of the system space and how its checks came out. With every check met the run becomes the example's stored run; otherwise the stored run stays and the failure is kept beside it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    kind: ExampleKind
    title: Annotated[str, Field(max_length=100, min_length=1)]
    summary: Annotated[str, Field(max_length=200, min_length=1)]
    fingerprint: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]
    """
    The definition's SHA-256 as the loader computed it, in hex: an unchanged definition is not loaded again.
    """
    run_id: Annotated[str, Field(alias="runId", min_length=1)]
    checks: ExampleChecks


class ExampleFailure(BaseModel):
    """
    The last load whose checks were not all met, kept beside the stored run it did not replace; null when the stored run is the last load.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    at: str
    fingerprint: str
    run_id: Annotated[str, Field(alias="runId")]
    checks: ExampleChecks


class Example(BaseModel):
    """
    What the system space holds for one definition: its stored run, the records it belongs to, and how its checks came out. Names and words come from the definition, never from a user's records.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: ExampleId
    kind: ExampleKind
    title: str
    summary: str
    analysis: str
    """
    The stored run's analysis type, as its spec names it.
    """
    fingerprint: str
    project_id: Annotated[str, Field(alias="projectId")]
    simulation_id: Annotated[str, Field(alias="simulationId")]
    run_id: Annotated[str, Field(alias="runId")]
    """
    The stored run.
    """
    estimated_seconds: Annotated[int | None, Field(alias="estimatedSeconds")]
    """
    The stored run's estimated solve time; null when it has none.
    """
    used_seconds: Annotated[int | None, Field(alias="usedSeconds")]
    """
    The solver time the stored run used, in whole seconds; null when not recorded.
    """
    checks: ExampleChecks
    loaded_at: Annotated[str, Field(alias="loadedAt")]
    """
    When the stored run became the example's.
    """
    last_failure: Annotated[ExampleFailure | None, Field(alias="lastFailure")]


class ExampleListResponse(BaseModel):
    """
    Answer to GET /api/examples: every definition the system space holds a stored run for, by id.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    examples: list[Example]


class ExampleLoadResponse(BaseModel):
    """
    Answer to POST /api/examples/{id}/loads: whether the run became the stored run, and what the system space now holds for the definition (null when a first load failed its checks).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    stored: bool
    example: Example | None
