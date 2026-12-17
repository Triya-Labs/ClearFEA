# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Profile = Annotated[Any, Field(title="Profile")]
"""
Wire shapes of the profile routes (M15.4, ADR-137): the signed-in user's name and picture, the unit system new projects start with, the names their new reports' title blocks start with, the interface mode their simulations open in (M19.2d), whether they have been shown the first-run overlay (M19.14a), their sign-in sessions, a download of their data with its files and the deletion of their account (M24.4, ADR-278). Each message is a definition under $defs.
"""


type InterfaceMode = Literal["simple", "advanced"]
"""
How much of the workbench a user sees (SPEC 0.6, 13.2 rule 5; M19.2d, ADR-183): simple shows the L1 commands and fields, advanced every level. A simulation may override it (SimulationView.mode in simulation.schema.json).
"""


class DefaultTitleBlock(BaseModel):
    """
    The names a simulation's report title block starts with until its report options are saved (ReportOptions in report.schema.json); empty fields stay empty.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    prepared_by: Annotated[str, Field(alias="preparedBy", max_length=200)]
    checked_by: Annotated[str, Field(alias="checkedBy", max_length=200)]
    approved_by: Annotated[str, Field(alias="approvedBy", max_length=200)]


class AccountDeletion(BaseModel):
    """
    An account set to be deleted (SPEC 14.5, M24.4, ADR-278): until `deleteAfter` the user may cancel it, and meanwhile the account may read its work, download its data and change its profile, but starts and changes nothing else. The first daily sweep after `deleteAfter` deletes the account, every record of its space and every file no other record names.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    requested_at: Annotated[str, Field(alias="requestedAt")]
    """
    When it was asked for.
    """
    delete_after: Annotated[str, Field(alias="deleteAfter")]
    """
    When the grace period of 30 days ends: requestedAt and 30 days.
    """
    requested_by: Annotated[Literal["user", "admin"] | None, Field(alias="requestedBy")] = None
    """
    Who asked (M24.13, ADR-299): the user, from their Profile page, or an admin of the server, from the dashboard's Users tab, in the user's place; the deletion is the same either way, and the user may cancel it. This server always sends it; absent reads as user.
    """


class AccountDeletionRequest(BaseModel):
    """
    Body of POST /api/profile/deletion (M24.4, ADR-278): the address the user signs in with (their login for a local test user), typed again, so that no stray request deletes an account.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    confirm: Annotated[str, Field(max_length=320, min_length=1)]


class ProfileChange(BaseModel):
    """
    Body of PATCH /api/profile: what changes; a field left out stays.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Annotated[str | None, Field(max_length=100, min_length=1)] = None
    default_unit_system: Annotated[
        str | None, Field(alias="defaultUnitSystem", max_length=40, min_length=1)
    ] = None
    title_block: Annotated[DefaultTitleBlock | None, Field(alias="titleBlock")] = None
    interface_mode: Annotated[InterfaceMode | None, Field(alias="interfaceMode")] = None
    first_run_seen: Annotated[Literal[True] | None, Field(alias="firstRunSeen")] = None
    """
    Records that the user has been shown the first-run overlay, or chose not to follow it (ADR-197). Only the first time is kept; it cannot be taken back.
    """


class SignInSession(BaseModel):
    """
    One signed-in browser of the user (Google sign-in only).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    created_at: Annotated[str, Field(alias="createdAt")]
    last_active_at: Annotated[str, Field(alias="lastActiveAt")]
    """
    When the session was last renewed.
    """
    expires_at: Annotated[str, Field(alias="expiresAt")]
    browser: str | None
    """
    The browser's user agent, as it sent it.
    """
    current: bool
    """
    True for the session that asked.
    """


class SignInSessionListResponse(BaseModel):
    """
    Answer to GET /api/profile/sessions. With password sign-in (the local test users) sessions are signed cookies that are not stored, so none are listed and `listed` is false.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    listed: bool
    sessions: list[SignInSession]


class SignOutOthersResponse(BaseModel):
    """
    Answer to POST /api/profile/sessions/sign-out-others: how many other sessions were ended.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    ended: Annotated[int, Field(ge=0)]


class File(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    key: str
    bytes: Annotated[int, Field(ge=0)]


class UserProfile(BaseModel):
    """
    The signed-in user as their profile page shows them.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    login: str
    name: str
    email: str | None
    """
    The address they sign in with; null for the local test users.
    """
    picture: str | None
    """
    When the picture they uploaded was stored, to tell the browser a new one apart; null without one.
    """
    default_unit_system: Annotated[str, Field(alias="defaultUnitSystem")]
    """
    The unit system id (packages/spec/units.json) new projects start with. A project keeps its own once made.
    """
    title_block: Annotated[DefaultTitleBlock, Field(alias="titleBlock")]
    interface_mode: Annotated[InterfaceMode, Field(alias="interfaceMode")]
    """
    The mode the user's simulations open in unless one says otherwise; advanced until the user chooses (ADR-183).
    """
    first_run_seen_at: Annotated[str | None, Field(alias="firstRunSeenAt")]
    """
    When the user was shown the first-run overlay of the tutorial example, or chose not to follow it (SPEC 13.9, ADR-197); null until then, while the start page marks the tutorial "start here".
    """
    sign_in: Annotated[Literal["password", "google"], Field(alias="signIn")]
    """
    How this site signs people in (ADR-097).
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    deletion: AccountDeletion | None = None
    """
    Present only while the account is set to be deleted (SPEC 14.5, M24.4, ADR-278).
    """


class ProfileResponse(BaseModel):
    """
    Answer to GET and PATCH /api/profile, and to PUT and DELETE /api/profile/picture.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    profile: UserProfile


class DataExport(BaseModel):
    """
    Everything ClearFEA keeps about the user as records, in SI units as stored, table by table: the file GET /api/profile/export downloads, and records.json in the archive GET /api/profile/export/archive downloads with the files (M24.4, ADR-278). `files` lists every stored file the records name, by the key it has below the user's own folder, with its size; the archive holds each of them.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    format: Literal[2]
    """
    The layout of this file; raised when it changes. 2 since M24.4 (ADR-278), which added the tables after `meshes` but `ledger`.
    """
    exported_at: Annotated[str, Field(alias="exportedAt")]
    profile: UserProfile
    folders: list[dict[str, Any]]
    projects: list[dict[str, Any]]
    geometries: list[dict[str, Any]]
    preparations: list[dict[str, Any]]
    preparation_names: Annotated[list[dict[str, Any]], Field(alias="preparationNames")]
    mapping_reports: Annotated[list[dict[str, Any]], Field(alias="mappingReports")]
    simulations: list[dict[str, Any]]
    simulation_meshes: Annotated[list[dict[str, Any]], Field(alias="simulationMeshes")]
    meshes: list[dict[str, Any]]
    runs: list[dict[str, Any]]
    materials: list[dict[str, Any]]
    views: list[dict[str, Any]]
    report_options: Annotated[list[dict[str, Any]], Field(alias="reportOptions")]
    report_branding: Annotated[list[dict[str, Any]], Field(alias="reportBranding")]
    report_figures: Annotated[list[dict[str, Any]], Field(alias="reportFigures")]
    share_links: Annotated[list[dict[str, Any]], Field(alias="shareLinks")]
    """
    Each link's run and times; the token is never stored, and its hash is left out.
    """
    ledger: list[dict[str, Any]]
    files: list[File]
