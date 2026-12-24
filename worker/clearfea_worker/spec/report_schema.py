# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Report = Annotated[Any, Field(title="Report")]
"""
Report options (M7.1, ADR-074): what a simulation's report prints (its sections, the saved views drawn as result plots, the title block) and the user's own company name and logo, which every report of theirs carries. The report job (M7.3) reads them, with the figures captured in the browser for a run (M7.2, ADR-011). Text is printed as typed. Each message is a definition under $defs.
"""


type ReportSection = Literal[
    "keyResults",
    "project",
    "revisions",
    "scope",
    "assumptions",
    "codes",
    "model",
    "geometry",
    "materials",
    "mesh",
    "connections",
    "loadsSupports",
    "analysisSettings",
    "solver",
    "warnings",
    "reactions",
    "extremes",
    "results",
    "linearisation",
    "conclusion",
    "appendix",
]
"""
A section the report can print. The first eleven are DECISIONS.md's Report row: project and revision, geometry and units, materials, mesh statistics, each load and support with a picture, solver settings and versions, result plots, the reaction (or heat) balance check, minimum and maximum tables, the linearisation tables of the simulation's classification lines (SPEC 12.2 section 17; M21.1, ADR-286), run warnings. The other eight are SPEC 12.2's sections 2, 3, 4, 5, 10, 12, 19 and 20 (M21.12, ADR-305): the revision table and sign-off lines, scope and objective, assumptions, codes and standards referenced, connections, analysis settings, conclusion and the appendix. Two more are the Summary's own (M25.9, ADR-348 item 7, ADR-356): the key results (the run's largest values at a glance, which a report that prints them opens on) and the model in brief (one picture of each support and load and one table of the geometry, materials, mesh with what its quality limits found, supports, loads and analysis). The values are listed in SPEC 12.2's order, which is the order a report prints them in until its author moves them. The standing statements (M7.5) are always printed and are not a section.
"""


type ReportText = Annotated[str, Field(max_length=200)]
"""
One line of the title block or the company name, printed as typed; may be empty.
"""


type ReportLongText = Annotated[str, Field(max_length=4000)]
"""
A passage the author writes for the report (scope, assumptions, conclusion; M21.12, ADR-305), printed as typed, each line a paragraph of its own (empty lines are left out); may be empty.
"""


class ReportRevision(BaseModel):
    """
    A row of the report's revision table (SPEC 12.2 section 2; M21.12, ADR-305), printed as typed: the revision, its date, what it changed, and who prepared, checked and approved it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    revision: ReportText
    date: ReportText
    description: ReportText
    prepared_by: Annotated[ReportText, Field(alias="preparedBy")]
    checked_by: Annotated[ReportText, Field(alias="checkedBy")]
    approved_by: Annotated[ReportText, Field(alias="approvedBy")]


type Code = Annotated[str, Field(max_length=200, min_length=1)]


class ReportAuthorText(BaseModel):
    """
    What the report's author writes for it beyond the title block (SPEC 12.2 sections 2, 3, 4, 5 and 19; M21.12, ADR-305): the revision rows, the scope and objective, the author's own assumptions (printed after those ClearFEA lists from the model), the codes and standards referenced (each named as the author types it, listed for reference only) and the conclusion. Printed as typed; a section whose text is empty prints what the model gives it or is left out.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    revisions: Annotated[list[ReportRevision], Field(max_length=30)]
    scope: ReportLongText
    assumptions: ReportLongText
    codes: Annotated[list[Code], Field(max_length=30)]
    conclusion: ReportLongText


class TitleBlock(BaseModel):
    """
    The title block printed on the cover and in every page header. Empty fields are left out.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    title: ReportText
    document_number: Annotated[ReportText, Field(alias="documentNumber")]
    revision: ReportText
    prepared_by: Annotated[ReportText, Field(alias="preparedBy")]
    checked_by: Annotated[ReportText, Field(alias="checkedBy")]
    approved_by: Annotated[ReportText, Field(alias="approvedBy")]


class ReportOptions(BaseModel):
    """
    Body of PUT /api/simulations/:id/report-options. Sections are printed in the order they are listed in (M21.12, ADR-305; options saved before list them in the order of ReportSection then); views (ids of the simulation's saved views, ADR-055) are drawn as result plots in the order listed.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    sections: list[ReportSection]
    views: list[str]
    title_block: Annotated[TitleBlock, Field(alias="titleBlock")]
    unit_system: Annotated[str, Field(alias="unitSystem", max_length=50, min_length=1)]
    """
    Id of the unit system in packages/spec/units.json that every value of the report prints in (M7.6, ADR-076), whatever the browser's result view shows. Starts as the project's unit system; an id the table no longer lists is answered as the project's.
    """
    author_text: Annotated[ReportAuthorText | None, Field(alias="authorText")] = None
    """
    The author's own text (M21.12, ADR-305). Absent from options saved before, which read as none.
    """


class ReportOptionsResponse(BaseModel):
    """
    Answer to GET and PUT /api/simulations/:id/report-options. Until options are saved the answer holds the defaults (the Summary preset's sections since M25.9, ADR-348 item 7; no views, the simulation's name as the title, the project's unit system) with saved false. Views deleted since are left out.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    options: ReportOptions
    saved: bool
    updated_at: Annotated[str | None, Field(alias="updatedAt")]


class ReportLogo(BaseModel):
    """
    The user's logo: a PNG or JPEG image, its size in bytes and in pixels. The image itself is GET /api/report-branding/logo.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    content_type: Annotated[Literal["image/png", "image/jpeg"], Field(alias="contentType")]
    size_bytes: Annotated[int, Field(alias="sizeBytes", ge=1)]
    width: Annotated[int, Field(ge=1)]
    height: Annotated[int, Field(ge=1)]
    updated_at: Annotated[str, Field(alias="updatedAt")]


class ReportBranding(BaseModel):
    """
    The company name and logo every report of the user carries, set once per user.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    company_name: Annotated[ReportText, Field(alias="companyName")]
    logo: ReportLogo | None


class SaveReportBrandingRequest(BaseModel):
    """
    Body of PUT /api/report-branding. The logo is sent on its own to POST /api/report-branding/logo.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    company_name: Annotated[ReportText, Field(alias="companyName")]


class ReportBrandingResponse(BaseModel):
    """
    Answer to the /api/report-branding routes.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    branding: ReportBranding


type ReportFigureKind = Literal["support", "load", "view", "line"]
"""
What a report figure shows (M7.2): one support or one load of the run's setup, drawn on the geometry with its faces picked out, one saved view of the simulation drawn as saved (a result plot, or the geometry for a view saved without results) or, under an item that begins with auto-, one of the plots drawn of the run's main quantities when the report picks no saved view (M25.9, ADR-356; automaticPlots in packages/spec/src/reportOptions.ts), or the graph of one classification line of the simulation's setup linearised on the run (M21.1, ADR-286) or, under the item auto-locations, all of the setup's classification lines drawn on the model where they are (M22.19, ADR-399).
"""


class ReportFigure(BaseModel):
    """
    A figure captured in the browser for a run's report (M7.2, ADR-011): a PNG drawn by the same viewer the user sees. kind and item name what it shows: a support or load by its id in the run's frozen setup, a saved view by its id, or a classification line by its id in the simulation's setup. The image is GET /api/runs/:id/figures/:kind/:item.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    kind: ReportFigureKind
    item: Annotated[str, Field(pattern="^[A-Za-z0-9_-]{1,64}$")]
    caption: ReportText
    """
    The caption printed under the figure, as captured.
    """
    position: Annotated[int, Field(ge=0, le=999)]
    """
    Where the figure comes among the run's figures, from 0.
    """
    width: Annotated[int, Field(ge=1)]
    height: Annotated[int, Field(ge=1)]
    size_bytes: Annotated[int, Field(alias="sizeBytes", ge=1)]
    created_at: Annotated[str, Field(alias="createdAt")]


class ReportFigureResponse(BaseModel):
    """
    Answer to PUT /api/runs/:id/figures/:kind/:item, which takes the PNG as the body and the caption and position in the query.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    figure: ReportFigure


class ReportFigureListResponse(BaseModel):
    """
    Answer to GET and DELETE /api/runs/:id/figures: the run's figures in order of position (none after a DELETE).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    figures: list[ReportFigure]


class ReportJobFigure(BaseModel):
    """
    A figure the report job places (M7.3): one of the run's stored figures (ReportFigure), downloaded under file.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    file: Annotated[str, Field(pattern="^figure-[0-9]{1,3}\\.png$")]
    """
    Its download among the job's transfers, for example figure-0.png.
    """
    kind: ReportFigureKind
    item: Annotated[str, Field(pattern="^[A-Za-z0-9_-]{1,64}$")]
    caption: ReportText
    width: Annotated[int, Field(ge=1)]
    height: Annotated[int, Field(ge=1)]


class ReportJobText(BaseModel):
    """
    A standing statement or a note as printed, its names already filled from the run (ADR-062, ADR-073).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: Annotated[str, Field(min_length=1)]
    title: Annotated[str, Field(min_length=1)]
    text: Annotated[str, Field(min_length=1)]


class ReportGeometry(BaseModel):
    """
    The geometry a report's run uses: its uploaded file's name, the length unit confirmed for it and, since M21.12 (ADR-305), the SHA-256 of the file as uploaded, which the appendix prints (null for a geometry stored before files were hashed). Its bodies and size come from topology.json.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: str
    unit: str | None
    sha256: Annotated[str | None, Field(pattern="^[0-9a-f]{64}$")] = None


type UnsentLine = Annotated[str, Field(max_length=200, min_length=1)]


type ReportLineRowName = Literal[
    "membrane",
    "bendingStart",
    "bendingEnd",
    "membraneBendingStart",
    "membraneBendingEnd",
    "peakStart",
    "peakEnd",
    "totalStart",
    "totalMiddle",
    "totalEnd",
]
"""
A row of a classification line's table (SPEC 11.4): membrane, bending at both ends, membrane plus bending at both ends, peak at both ends, total at both ends and at the middle.
"""


class ReportLineRow(BaseModel):
    """
    One row of a line's table: σx, σy, σz, τxy, τyz, τzx in the line's frame, then von Mises and Tresca from that tensor, in Pa.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    row: ReportLineRowName
    values: Annotated[list[float], Field(max_length=8, min_length=8)]


class ReportLineRatio(BaseModel):
    """
    A linearised equivalent stress over a reference limit the user entered (SPEC 11.4), never a verdict: the category ("PL + Pb + Q"), the limit's name ("1.5S", "SPS = max(3S, 2Sy)"), the stress and the limit in Pa, and their ratio.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    category: Annotated[str, Field(max_length=40, min_length=1)]
    limit: Annotated[str, Field(max_length=40, min_length=1)]
    value: float
    limit_value: Annotated[float, Field(alias="limitValue", gt=0.0)]
    ratio: float


class ReportLineSet(BaseModel):
    """
    A classification line read on one load case or combination of a run of load cases (M22.19, ADR-399): set is its number among the run's result sets, from 1. The membrane stress and the membrane plus bending stress at the line's start and end are the equivalent stress its method's limits read (von Mises for asme, Tresca for en), in Pa, with the ratios to the limits entered; all four are absent, and problem says why, where the line could not be read on it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    set: Annotated[int, Field(ge=1, le=20)]
    membrane: Annotated[float | None, Field(ge=0.0)] = None
    membrane_bending_start: Annotated[float | None, Field(alias="membraneBendingStart", ge=0.0)] = (
        None
    )
    membrane_bending_end: Annotated[float | None, Field(alias="membraneBendingEnd", ge=0.0)] = None
    ratios: Annotated[list[ReportLineRatio] | None, Field(max_length=2)] = None
    problem: Annotated[str | None, Field(max_length=1000)]
    """
    Why the line could not be read on this load case or combination; null when it was.
    """


type ReportVector = Annotated[list[float], Field(max_length=3, min_length=3)]


type Warning = Annotated[str, Field(max_length=1000, min_length=1)]


class ReportLine(BaseModel):
    """
    A classification line of the simulation's setup as the report prints it (SPEC 11.4, 12.2 section 17; M21.1, ADR-286), made in the browser. The definition (ends in m, method, the frame's coordinate system, categories, strengths in Pa) is the setup's; the results (frame axes in global axes, thickness, rows, ratios, warnings) are the browser's linearisation of the run's nodal-averaged stress, present when it read the line; problem says why it could not. On a run of load cases (M22.19, ADR-399) sets holds the line read on every load case and combination, and set names the one the results are of, the one with the largest membrane plus bending stress; both are absent for a run of one result, and in a request made before them, whose results are of the first load case.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: Annotated[str, Field(pattern="^[A-Za-z0-9_-]{1,64}$")]
    name: Annotated[str, Field(max_length=200, min_length=1)]
    method: Literal["asme", "en"]
    samples: Annotated[int, Field(ge=3, le=999)]
    start: ReportVector | None
    """
    The start in m; null while not entered.
    """
    end: ReportVector | None
    """
    The end in m; null while not entered.
    """
    system: Annotated[str | None, Field(max_length=200)]
    """
    The name of the coordinate system the hoop direction goes round; null for the automatic frame.
    """
    membrane: Literal["Pm", "PL"] | None
    bending: Literal["Pb", "Q"] | None
    peak: Literal["F"] | None
    allowable: float | None
    """
    S (asme) or f (en), Pa; null when not entered.
    """
    yield_strength: Annotated[float | None, Field(alias="yieldStrength")]
    """
    Sy, Pa; null when not entered.
    """
    problem: Annotated[str | None, Field(max_length=1000)]
    """
    Why the line could not be read on the run, in words for the reader; null when it was read or was not tried.
    """
    axes: Annotated[list[ReportVector] | None, Field(max_length=3, min_length=3)] = None
    """
    The frame's x (through the wall), y (hoop) and z (meridional) axes, unit vectors in global axes.
    """
    thickness: Annotated[float | None, Field(gt=0.0)] = None
    """
    The line's length through the wall, m.
    """
    rows: Annotated[list[ReportLineRow] | None, Field(max_length=10, min_length=10)] = None
    ratios: Annotated[list[ReportLineRatio] | None, Field(max_length=2)] = None
    warnings: Annotated[list[Warning] | None, Field(max_length=20)] = None
    set: Annotated[int | None, Field(ge=1, le=20)] = None
    """
    The result set the frame, thickness, rows, ratios and warnings are of, from 1.
    """
    sets: list[ReportLineSet] | None = None
    """
    One to a load case or combination of the run, each at most once (the API holds them to the run's).
    """


class ReportRequest(BaseModel):
    """
    Body of POST /api/runs/:id/report (M21.1, ADR-286), optional: the simulation's classification lines linearised in the browser on the run, which the linearisation section prints; without it the section names the setup's lines and says their tables were not made.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    lines: Annotated[list[ReportLine], Field(max_length=100)]


type Step = Annotated[str, Field(max_length=64, min_length=1)]


class ReportPreparation(BaseModel):
    """
    A preparation as the report names it (M20.9b): its number, the name its user gave it (null without one; it is then called by its number and last step) and the kinds of its recipe's steps in order (PrepStepKind of prep-recipe.schema.json; none for the model as imported).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    number: Annotated[int, Field(ge=1)]
    name: str | None
    steps: Annotated[list[Step], Field(max_length=1000)]


class ReportJobResult(BaseModel):
    """
    Result of a succeeded report job (M7.3): the size of report.docx, the size of report.pdf printed from it (M7.4; absent from reports made before) and how many figures it placed.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    size_bytes: Annotated[int, Field(alias="sizeBytes", ge=1)]
    pdf_size_bytes: Annotated[int | None, Field(alias="pdfSizeBytes", ge=1)] = None
    figures: Annotated[int, Field(ge=0)]


type ReportStatus = Literal["queued", "making", "succeeded", "failed"]
"""
Where a run's report is: queued for the worker, being made, made (it can be downloaded) or failed.
"""


class RunReport(BaseModel):
    """
    The latest report asked for of a run (M7.3). Once it has succeeded its DOCX is GET /api/runs/:id/report/docx and its PDF (M7.4) GET /api/runs/:id/report/pdf.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    status: ReportStatus
    problem: str | None
    """
    Why it failed, in plain language.
    """
    size_bytes: Annotated[int | None, Field(alias="sizeBytes")]
    pdf_size_bytes: Annotated[int | None, Field(alias="pdfSizeBytes")]
    """
    Size of its PDF; null until it has succeeded, and for a report made before M7.4, which has none.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]


class RunReportResponse(BaseModel):
    """
    Answer to GET and POST /api/runs/:id/report: the run's latest report, or null when none has been asked for.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    report: RunReport | None
    wait: dict[str, Any] | None = None
    """
    On GET while the report job has not finished: a JobWait (jobs.schema.json), checked against that schema by the browser (M11.2, ADR-112).
    """


class ReportJobParams(BaseModel):
    """
    Parameters of a report job (M7.3, ADR-077), built by the API when the report is asked for from the run's frozen record, the simulation's saved report options and the user's company name and logo. The job downloads the figures, the logo, the topology.json of the run's preparation (found by the API from the run, M20.3d), the run's solver.log and, since M21.12 (ADR-305), the run's deck.inp, results.frd and results.dat while they are stored and its mesh's mesh.bin, which it reads for the analysis settings and hashes for the appendix and every page's footer; it uploads report.docx and report.pdf (M7.4). run and meshQuality are a RunView and a MeshQuality of simulation.schema.json, which the job checks against that schema.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    run_id: Annotated[str, Field(alias="runId", min_length=1)]
    generated_at: Annotated[str, Field(alias="generatedAt", min_length=10)]
    """
    When the report was asked for (UTC, ISO 8601); its date is the report's date.
    """
    unit_system: Annotated[str, Field(alias="unitSystem", max_length=50, min_length=1)]
    """
    Id of the unit system in packages/spec/units.json that every value prints in (M7.6).
    """
    sections: list[ReportSection]
    """
    The sections to print, in printing order.
    """
    title_block: Annotated[TitleBlock, Field(alias="titleBlock")]
    company_name: Annotated[ReportText, Field(alias="companyName")]
    logo: ReportLogo | None
    """
    The user's logo, downloaded as logo; null when they have none.
    """
    project_name: Annotated[str, Field(alias="projectName")]
    simulation_name: Annotated[str, Field(alias="simulationName")]
    geometry: ReportGeometry
    run: dict[str, Any]
    """
    The run as its owner sees it (RunView in simulation.schema.json); it has succeeded.
    """
    mesh_quality: Annotated[dict[str, Any] | None, Field(alias="meshQuality")]
    """
    The quality summary of the run's mesh (MeshQuality in simulation.schema.json); null for meshes made before M2.8.
    """
    figures: Annotated[list[ReportJobFigure], Field(max_length=1000)]
    """
    The run's stored figures in order, without those of sections not printed.
    """
    statements: list[ReportJobText]
    """
    The standing statements, in printing order.
    """
    notes: list[ReportJobText]
    """
    The notes the run's frozen setup calls for, in printing order.
    """
    preparation: ReportPreparation | None = None
    """
    The preparation the run's mesh was made from, for the mesh section's preparation notes (SPEC 12.2, M20.9b); absent for a mesh of no preparation and in jobs queued before M20.9b.
    """
    lines: Annotated[list[ReportLine] | None, Field(max_length=100)] = None
    """
    The simulation's classification lines as the linearisation section prints them (M21.1, ADR-286), each linearised in the browser on the run when the report was asked for (ReportRequest). Absent when the section is not printed, when the request sent none, and in jobs queued before M21.1.
    """
    unsent_lines: Annotated[list[UnsentLine] | None, Field(alias="unsentLines", max_length=100)] = (
        None
    )
    """
    The names of the simulation's classification lines when the report was asked for without their tables (a client that sends none, such as the examples loader): the section names them and says how to make them. Absent when lines were sent or the section is not printed.
    """
    author_text: Annotated[ReportAuthorText | None, Field(alias="authorText")] = None
    """
    The author's own text from the report options (M21.12, ADR-305). Absent in jobs queued before M21.12 and for options that hold none.
    """
