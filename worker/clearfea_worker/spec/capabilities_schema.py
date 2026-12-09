# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class Challenge(BaseModel):
    """
    A bot-check widget for the sign-in screen, whose token comes back as `RequestMeta.challengeToken`; null for none.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    widget: str
    site_key: Annotated[str, Field(alias="siteKey")]


class SignIn(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    providers: list[Literal["google", "github", "local"]]
    """
    The sign-in buttons to show.
    """
    challenge: Challenge | None
    """
    A bot-check widget for the sign-in screen, whose token comes back as `RequestMeta.challengeToken`; null for none.
    """


class Links(BaseModel):
    """
    Footer links a server wants shown.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    home: str | None = None
    status: str | None = None
    terms: str | None = None
    privacy: str | None = None


class Commits(BaseModel):
    """
    The footer's "running" line: this repository's commit, and a second one if the server adds its own.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    workbench: str
    server: str | None = None


class Capabilities(BaseModel):
    """
    Body of GET /api/capabilities: what this server offers, for the web app (SPEC 17.15). Read once at start; needs no sign-in. A server's `capabilities(env)` of the extension seam (SPEC 17.14) answers it; this repository's own answer has everything optional off.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    sign_in: Annotated[SignIn, Field(alias="signIn")]
    access: Literal["allowlist", "waitlist", "open"]
    """
    Who may get an account, which sets the wording of the visitor prompt and the sign-in screen.
    """
    quota: bool
    """
    The server rations solver time: the title bar shows time left, from `Entitlements.usage`.
    """
    load: bool
    """
    Show the load indicator beside Run, from `Scheduler.load`.
    """
    visitor_examples: Annotated[bool, Field(alias="visitorExamples")]
    """
    Serve the examples and verification cases to visitors who are not signed in.
    """
    publish: bool
    """
    Show the Publish command on a run; the route behind it is the server's own.
    """
    feedback: str
    """
    Where the Feedback command sends its note: an address to open.
    """
    links: Links
    """
    Footer links a server wants shown.
    """
    commits: Commits
    """
    The footer's "running" line: this repository's commit, and a second one if the server adds its own.
    """
