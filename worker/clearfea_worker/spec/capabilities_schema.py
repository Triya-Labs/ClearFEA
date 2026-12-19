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
    Show the Publish command on a finished run (SPEC 14.4; M22.5b). The route behind it is the server's own, mounted through the extension seam's `routes`: `POST /api/x/publish`, asked with PublishRequest and answered with PublishResponse, or refused as any route refuses (ErrorResponse of jobs.schema.json: its words, and `retryAt` where it gives a time). This repository mounts no such route and answers false.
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


class PublishRequest(BaseModel):
    """
    Body of POST /api/x/publish, the route a server whose capabilities say `publish` provides (SPEC 14.4, 17.14, 17.15; M22.5b): the run the signed-in person pressed Publish on, and nothing else of it. The workbench sends no name, setup, model or result; whose run it is, and whether it may be published, is the route's to check.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    run_id: Annotated[str, Field(alias="runId", max_length=200, min_length=1)]
    """
    The run's id, as GET /api/runs/:id names it.
    """


class PublishResponse(BaseModel):
    """
    A 2xx answer of POST /api/x/publish: the server's words, which the run's panel shows as plain text, and, if it wishes, an address the workbench opens in a new tab, where the server's own page takes over (what is shared, under which terms, confirming).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    message: Annotated[str, Field(max_length=2000, min_length=1)]
    """
    What the server did or asks next, in plain words. Shown as text: nothing in it is drawn as markup or as a link.
    """
    url: Annotated[str | None, Field(max_length=2000, min_length=1)] = None
    """
    An address to open in a new tab: one starting with https://, or a path of this same site starting with /. Any other is not opened and not shown.
    """
