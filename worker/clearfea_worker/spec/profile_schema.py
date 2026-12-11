# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Profile = Annotated[Any, Field(title="Profile")]
"""
Wire shapes of the profile routes (M15.4, ADR-137): the signed-in user's name and picture, the unit system new projects start with, the names their new reports' title blocks start with, the interface mode their simulations open in (M19.2d), whether they have been shown the first-run overlay (M19.14a), their sign-in sessions and a download of their data. Each message is a definition under $defs.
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


class ProfileResponse(BaseModel):
    """
    Answer to GET and PATCH /api/profile, and to PUT and DELETE /api/profile/picture.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    profile: UserProfile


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


class DataExport(BaseModel):
    """
    The file GET /api/profile/export downloads: everything ClearFEA keeps about the user as records, in SI units as stored. Stored files (STEP files, meshes, results, reports) are listed by name with their size, not included; each is downloaded from its own page.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    format: Literal[1]
    """
    The layout of this file; raised when it changes.
    """
    exported_at: Annotated[str, Field(alias="exportedAt")]
    profile: UserProfile
    folders: list[dict[str, Any]]
    projects: list[dict[str, Any]]
    geometries: list[dict[str, Any]]
    simulations: list[dict[str, Any]]
    meshes: list[dict[str, Any]]
    runs: list[dict[str, Any]]
    ledger: list[dict[str, Any]]
    files: list[File]
