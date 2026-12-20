# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Usage = Annotated[Any, Field(title="Usage")]
"""
Wire shapes of the usage routes (M18.4, SPEC 15, ADR-169; docs/ARCHITECTURE.md sections 4 and 6). Usage is in whole seconds of solver time. Each message is a definition under $defs.
"""


type LedgerKind = Literal["use", "return", "grant"]
"""
Which way a ledger entry counts (ADR-168): use is a mesh or solve job's solver time; return is time given back for a job whose failure was reclassified; grant is time given by an admin or a server's own rule.
"""


type UsageLane = Literal["quick", "standard", "light"]
"""
The lane a job ran in (SPEC 10.4; M23.2a, ADR-368): a solve job in the quick or the standard lane by its estimate (one queued before M23.2a in the standard lane), a mesh job in the light lane.
"""


class UsageRun(BaseModel):
    """
    The run a solve job solved.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    simulation_id: Annotated[str, Field(alias="simulationId")]
    simulation_name: Annotated[str, Field(alias="simulationName")]


class UsageMesh(BaseModel):
    """
    The mesh a mesh job made. A mesh belongs to a geometry and may serve several simulations (ADR-047), so it is named by its geometry. Counts are null when meshing failed.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    geometry_name: Annotated[str, Field(alias="geometryName")]
    elements: Annotated[int | None, Field(ge=0)]
    nodes: Annotated[int | None, Field(ge=0)]


class UsageJob(BaseModel):
    """
    One mesh or solve job of the user's, as the Usage page lists it (SPEC 15.4). seconds is the solver time it counted (its use less any return), 0 when it counted nothing; measuredSeconds is the time it held its slot, rounded up to whole seconds, whether or not it counted (null while it runs and for jobs from before metering). notCounted says why nothing was counted, and is null when seconds is above 0: in_progress (still waiting or running), platform_fault (a fault in ClearFEA, SPEC 10.7), cancelled_before_start (cancelled before a worker took it), returned (given back after a reclassified failure), zero (counted, and measured as 0 s) or not_measured (from before metering).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    type: Literal["mesh", "solve"]
    lane: UsageLane
    status: Literal[
        "queued", "claimed", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"
    ]
    queued_at: Annotated[str, Field(alias="queuedAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]
    measured_seconds: Annotated[int | None, Field(alias="measuredSeconds", ge=0)]
    seconds: Annotated[int, Field(ge=0)]
    not_counted: Annotated[
        Literal[
            "in_progress",
            "platform_fault",
            "cancelled_before_start",
            "returned",
            "zero",
            "not_measured",
        ]
        | None,
        Field(alias="notCounted"),
    ]
    run: UsageRun | None
    mesh: UsageMesh | None


class UsageView(BaseModel):
    """
    The signed-in user's Usage page: the solver time they used in all, and every mesh and solve job, newest first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    used_seconds: Annotated[int, Field(alias="usedSeconds", ge=0)]
    jobs: list[UsageJob]


class UsageQuota(BaseModel):
    """
    What a server's quota says (SPEC 15.5, Entitlements.usage): the allowance, what was used of it and when the next block of time returns (null when none is due).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    allowance_seconds: Annotated[int, Field(alias="allowanceSeconds", ge=0)]
    used_seconds: Annotated[int, Field(alias="usedSeconds", ge=0)]
    next_return_at: Annotated[str | None, Field(alias="nextReturnAt")]


class UsageMeter(BaseModel):
    """
    Answer to GET /api/usage: what the title bar's meter shows (SPEC 15.4, 15.5). usedTodaySeconds is the solver time used since the start of the day the request names (since), or of the UTC day; quota is what the server's Entitlements.usage answers, null on a server without a quota.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    used_today_seconds: Annotated[int, Field(alias="usedTodaySeconds", ge=0)]
    since: str
    """
    The start of the day counted, ISO 8601.
    """
    quota: UsageQuota | None


class UsageResponse(BaseModel):
    """
    Answer to GET /api/usage/jobs: the Usage page.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    usage: UsageView
