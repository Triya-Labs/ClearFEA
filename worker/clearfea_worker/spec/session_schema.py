# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Session = Annotated[Any, Field(title="Session")]
"""
Wire shapes of the session routes (docs/ARCHITECTURE.md section 8, ADR-022, ADR-097). Each message is a definition under $defs.
"""


class LoginRequest(BaseModel):
    """
    Body of POST /api/session.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    login: Annotated[str, Field(max_length=100, min_length=1)]
    password: Annotated[str, Field(max_length=200, min_length=1)]


class Deletion(BaseModel):
    """
    Present only while the account is set to be deleted (SPEC 14.5; M24.14, ADR-302), so that the workbench says so under its title bar from the first page it opens, with the date and who asked, and the way to cancel. The profile's AccountDeletion (profile.schema.json) is the same deletion, with when it was asked for.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    delete_after: Annotated[str, Field(alias="deleteAfter")]
    """
    When the grace period of 30 days ends; the first daily sweep after it deletes the account.
    """
    requested_by: Annotated[Literal["user", "admin"], Field(alias="requestedBy")]
    """
    Who asked: the user, from their Profile page, or an admin of the server, from the dashboard's Users tab, in the user's place (M24.13, ADR-299).
    """


class SessionUser(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    login: str
    name: str
    admin: bool
    """
    True for a user with the admin role, who sees the admin page (M10.3; the role since M19.9, ADR-186).
    """
    standing: Literal["active", "waiting", "suspended"]
    """
    The account's standing on this server (M18.2, SPEC 17.14): active unless a server's own rule holds it. A waiting or suspended account can read its work, edit its profile, export its data and sign out; every other request is refused (HTTP 403). A banned account has no session, so it is never seen here.
    """
    standing_message: Annotated[str | None, Field(alias="standingMessage")] = None
    """
    What a waiting or suspended account is told, in the server's words. Absent for an active account.
    """
    deletion: Deletion | None = None
    """
    Present only while the account is set to be deleted (SPEC 14.5; M24.14, ADR-302), so that the workbench says so under its title bar from the first page it opens, with the date and who asked, and the way to cancel. The profile's AccountDeletion (profile.schema.json) is the same deletion, with when it was asked for.
    """


class SessionResponse(BaseModel):
    """
    Answer to POST /api/session and GET /api/session when signed in (HTTP 200). Not signed in is HTTP 401 with an ErrorResponse.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    user: SessionUser


class SignedOutResponse(BaseModel):
    """
    Answer to GET /api/session when nobody is signed in (HTTP 401): an ErrorResponse that may carry a server's own words for a sign-in it just refused (M22.1b, ADR-323 reading 3).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    error: str
    refusal: str | None = None
    """
    A server's own words for the sign-in it refused through a provider (SPEC 17.14 rule 3, the code SIGN_IN_REFUSED), kept by the API from the provider's return in a cookie of its own and given once, in the first answer after it, for the sign-in screen to show as plain text. Absent otherwise. Never taken from the page's address.
    """


class SignInOptions(BaseModel):
    """
    Answer to GET /api/session/options: how this site signs people in (AUTH_MODE, ADR-097). "password" for the seeded local test users, "google" for Google sign-in on the live site.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    sign_in: Annotated[Literal["password", "google"], Field(alias="signIn")]
