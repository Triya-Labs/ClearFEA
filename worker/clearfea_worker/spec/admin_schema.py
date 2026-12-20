# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Admin = Annotated[Any, Field(title="Admin")]
"""
Wire shapes of the admin routes (M10.3, ADR-097): the allowlist of addresses that may sign in with Google, the users, the cloud machine sizes (M10.6) the solver machines started on AWS (M10.7), the statistics (M12.3) the event log (M13.1) the dashboard's overview and jobs (M13.2), and its settings and costs (M13.3). Only a user with the admin role reaches them (M19.9, ADR-186). Each message is a definition under $defs.
"""


class AllowedEmail(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    email: str
    """
    Lower case.
    """
    added_at: Annotated[str, Field(alias="addedAt")]
    """
    ISO 8601 UTC.
    """


type SignInItem = Annotated[str, Field(min_length=1)]


class AdminUserDeletion(BaseModel):
    """
    Where an account's deletion stands, on the Users tab (M24.13, ADR-299). Until `deleteAfter` the user may cancel it, and an admin may cancel it when an admin asked for it; the first daily sweep after it begins the deletion (`deletedAt`), which nobody can take back.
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
    requested_by: Annotated[Literal["user", "admin"], Field(alias="requestedBy")]
    """
    Who asked: the user, from their Profile page, or an admin, from this tab; the event log names which admin, with the reason.
    """
    deleted_at: Annotated[str | None, Field(alias="deletedAt")]
    """
    When the daily sweep began the deletion; null while it may still be cancelled.
    """


class CloudMachineSize(BaseModel):
    """
    A machine size the live site can run on AWS (M10.6, ADR-099).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: str
    cores: Annotated[int, Field(ge=1)]
    memory_bytes: Annotated[int, Field(alias="memoryBytes", ge=0)]
    enabled: bool
    """
    Switched on: runs on the live site may choose it.
    """
    default: bool
    """
    The default size, which runs every import, mesh and report job and cannot be switched off.
    """


class MachineStart(BaseModel):
    """
    One solver machine the API asked AWS to start (M10.7, ADR-100).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    size: str
    """
    A machine_sizes name: medium (standard) or large.
    """
    requested_at: Annotated[str, Field(alias="requestedAt")]
    """
    ISO 8601 UTC.
    """
    state: Literal["starting", "running", "ended", "failed"]
    """
    starting: asked for, its worker not seen yet; running: its worker made contact in the last minute; ended: its worker was seen and has stopped; failed: AWS refused it or its worker never made contact.
    """
    problem: str | None
    """
    Why AWS refused the start, in AWS's words; null otherwise.
    """


class SolverHostSlots(BaseModel):
    """
    One class of a host's slot table as its check-in sent it (HostSlots of jobs.schema.json; SPEC 10.4, M23.1a).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    slot_class: Annotated[Literal["standard", "quick", "light"], Field(alias="slotClass")]
    count: Annotated[int, Field(ge=1)]
    cpus: Annotated[float, Field(gt=0.0)]
    cpu_sets: Annotated[list[str] | None, Field(alias="cpuSets")] = None
    memory_bytes: Annotated[int, Field(alias="memoryBytes", ge=1)]
    threads: Annotated[int, Field(ge=1)]


class SolverMachines(BaseModel):
    """
    The live site's solver machines and their monthly cap (M10.7, ADR-100).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    launcher: Literal["ready", "not_set_up", "local"]
    """
    ready: the API can start machines on AWS; not_set_up: it runs on cloud machines but lacks what starting one needs, which problem names; local: jobs run on the local worker and nothing is started.
    """
    problem: str | None
    hours_this_month: Annotated[float, Field(alias="hoursThisMonth", ge=0.0)]
    """
    Machine hours used this calendar month (UTC), from each start to its worker's last contact.
    """
    hours_cap: Annotated[int, Field(alias="hoursCap", ge=0)]
    """
    The monthly machine-hours cap; 0 pauses the solver.
    """
    starts: list[MachineStart]
    """
    The latest starts, newest first, at most 10.
    """


class JobTry(BaseModel):
    """
    One try of a job (M12.3, ADR-109, ADR-123), for support: queue wait, stage times, model size, solver and what its container used. Admin only.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    job_id: Annotated[str, Field(alias="jobId")]
    job_type: Annotated[
        Literal["noop", "import", "prepare", "mesh", "solve", "report"],
        Field(alias="jobType"),
    ]
    owner_id: Annotated[str, Field(alias="ownerId")]
    """
    The user the job is for; nothing else of their records is shown.
    """
    target_id: Annotated[str | None, Field(alias="targetId")]
    """
    The geometry, mesh or run the job works on: a run id for a solve job.
    """
    attempt: Annotated[int, Field(ge=1)]
    """
    1 for the first try; a job re-queued after a platform fault (M12.2) is tried again under the same id.
    """
    worker_id: Annotated[str, Field(alias="workerId")]
    host: str | None
    """
    The solver host, from the compute manager's statistics; null from any other worker.
    """
    lane: str | None
    image: str | None
    """
    The worker image id the container ran.
    """
    queued_at: Annotated[str, Field(alias="queuedAt")]
    """
    ISO 8601 UTC: when this try began to wait: the job's creation, or the end of its previous try.
    """
    claimed_at: Annotated[str, Field(alias="claimedAt")]
    ended_at: Annotated[str | None, Field(alias="endedAt")]
    """
    Null while the try runs.
    """
    queue_wait_ms: Annotated[int, Field(alias="queueWaitMs", ge=0)]
    stage_ms: Annotated[dict[str, int], Field(alias="stageMs")]
    """
    Milliseconds in each stage the worker reported, as seen by its heartbeats every 5 s; "starting" is from the claim to the first heartbeat.
    """
    last_stage: Annotated[str | None, Field(alias="lastStage")]
    """
    The stage the try was in when it ended, or is in now.
    """
    status: Literal["succeeded", "failed", "cancelled", "stopped_at_limit"] | None
    """
    How the try ended; null while it runs.
    """
    failure_category: Annotated[
        Literal["user_fault", "platform_fault"] | None, Field(alias="failureCategory")
    ]
    failure_cause: Annotated[str | None, Field(alias="failureCause")]
    nodes: int | None
    """
    Of the mesh made (mesh job) or solved on (solve job).
    """
    elements: int | None
    dofs: int | None
    """
    Unknowns of the solve: three per node for a structural run, one for a thermal one.
    """
    solver: str | None
    analysis: str | None
    exit_code: Annotated[int | None, Field(alias="exitCode")]
    signal: int | None
    """
    exitCode - 128 when the container was ended by a signal (9: killed).
    """
    out_of_memory: Annotated[bool | None, Field(alias="outOfMemory")]
    run_ms: Annotated[int | None, Field(alias="runMs")]
    """
    The container's run time.
    """
    peak_memory_bytes: Annotated[int | None, Field(alias="peakMemoryBytes")]
    cpu_seconds: Annotated[float | None, Field(alias="cpuSeconds")]
    cpu_average: Annotated[float | None, Field(alias="cpuAverage")]
    """
    cpuSeconds over runMs, in CPUs.
    """
    cpu_peak: Annotated[float | None, Field(alias="cpuPeak")]
    disk_written_bytes: Annotated[int | None, Field(alias="diskWrittenBytes")]
    slot_class: Annotated[Literal["standard", "quick", "light"] | None, Field(alias="slotClass")]
    """
    The class of the slot that claimed the try (SPEC 17.8; M23.1a, ADR-325): the class the claim named, else standard for a solve and light for any other job, as table 1 reads a claim that names none. Null for tries from before M23.1a.
    """
    element_types: Annotated[dict[str, int] | None, Field(alias="elementTypes")]
    """
    Elements per type of the mesh made (mesh job: C3D4, C3D10, C3D20) or solved on (solve job: as the solver input writes them, C3D20R or C3D20 by the setup's integration scheme). Null for any other job, a failed mesh job, and tries from before M23.1a.
    """
    threads: int | None
    """
    The solver threads a solve ran on: the run's own count for PaStiX where its parameters carry one, else 1. Null for any other job and tries from before M23.1a.
    """
    estimate_seconds: Annotated[int | None, Field(alias="estimateSeconds")]
    """
    A run's estimated time (its RunEstimate); null for any other job.
    """
    estimate_memory_bytes: Annotated[int | None, Field(alias="estimateMemoryBytes")]
    """
    A run's estimated peak memory; null for any other job.
    """
    estimator_version: Annotated[int | None, Field(alias="estimatorVersion")]
    """
    The version of estimator.json that made the run's estimate; null for any other job.
    """


class JobTriesResponse(BaseModel):
    """
    Answer of GET /api/admin/stats/jobs: tries newest first, of one job (?job=), of the jobs of one record such as a run (?target=), or of all jobs (?before= pages on).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tries: list[JobTry]


class HostLoadSample(BaseModel):
    """
    The solver host's load at one check-in (M12.3, ADR-109): shares from 0 to 1, bytes.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    host: str
    at: str
    """
    ISO 8601 UTC.
    """
    cpu: float | None
    steal: float | None
    load1: float
    load5: float
    load15: float
    memory_total_bytes: Annotated[int, Field(alias="memoryTotalBytes")]
    memory_available_bytes: Annotated[int, Field(alias="memoryAvailableBytes")]
    disk_total_bytes: Annotated[int, Field(alias="diskTotalBytes")]
    disk_free_bytes: Annotated[int, Field(alias="diskFreeBytes")]
    containers: int


class HostLoadResponse(BaseModel):
    """
    Answer of GET /api/admin/stats/host: the host's load samples since ?since= (default the last hour), oldest first, kept 14 days.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    samples: list[HostLoadSample]


class AdminEvent(BaseModel):
    """
    One entry of the event log (M13.1, ADR-113, ADR-125): what happened, to whom and how serious it is. For support: ids and plain words, never a project's name, model or results.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: Annotated[int, Field(ge=1)]
    at: str
    """
    ISO 8601 UTC.
    """
    kind: Literal[
        "sign_in",
        "sign_in_refused",
        "job_failed",
        "job_retried",
        "host_online",
        "host_offline",
        "manager_started",
        "admin_action",
        "example_not_stored",
    ]
    """
    sign_in and sign_in_refused: a sign-in, or one refused (Google, a local password or the verification token); job_failed: a job ended failed, through the user's setup (info) or a fault in ClearFEA (error); job_retried: a machine fault ended a try and the job was queued again; host_online and host_offline: the solver host checked in after a silence (or for the first time), or has been silent for 120 s; manager_started: its compute manager restarted while the host stayed online; admin_action: the admin changed something; example_not_stored: a load of an example or verification case by the examples loader did not meet all its checks, so its earlier stored run stays (M24.9, ADR-338).
    """
    level: Literal["info", "warning", "error"]
    user_id: Annotated[str | None, Field(alias="userId")]
    """
    The user it is about: who signed in, whose job it was, the admin who acted.
    """
    job_id: Annotated[str | None, Field(alias="jobId")]
    host: str | None
    message: str
    """
    One line in plain words.
    """
    detail: dict[str, Any] | None
    """
    The particulars as named values, such as the failure cause, the try, or the address refused.
    """


class EventsResponse(BaseModel):
    """
    Answer of GET /api/admin/events: events newest first, filtered by ?kind=, ?level=, ?user=, ?since= and ?before= (times), at most ?limit= (up to 500).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    events: list[AdminEvent]


class AdminReclassified(BaseModel):
    """
    A reclassified failure, from its return entry on the ledger (ADR-168 item 1, ADR-189): when, the reason stated (which the job's owner reads on the run), the seconds returned, and the admin who did it.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    at: str
    """
    ISO 8601 UTC.
    """
    reason: Annotated[str, Field(min_length=1)]
    seconds: Annotated[int, Field(ge=0)]
    """
    Exactly the seconds the job's use entry counted.
    """
    by_id: Annotated[str, Field(alias="byId", min_length=1)]
    by_email: Annotated[str | None, Field(alias="byEmail")]


class AdminJobLogResponse(BaseModel):
    """
    Answer of GET /api/admin/jobs/{id}/log?after={n}: the job's log written after chunk n, the n to ask with next time, and whether more chunks are already written.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    text: str
    next: Annotated[int, Field(ge=0)]
    more: bool


class AdminAlert(BaseModel):
    """
    Something the admin should act on, shown on the dashboard only (Shubham, 2026-10-22).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    kind: Literal[
        "no_host", "host_offline", "queue_paused", "disk_low", "out_of_memory", "platform_failures"
    ]
    level: Literal["warning", "error"]
    message: str
    """
    What is wrong and what to do, in plain words.
    """


type AdminReason = Annotated[str, Field(max_length=500, min_length=1, pattern="\\S")]
"""
Why an admin acts (M19.9, SPEC 16.1 item 2, ADR-186 item 5), stored with the action's audit event. Demanded for cancel, re-queue, reclassify (ADR-189), a grant of solver time (ADR-191), allowlist changes and an account's deletion asked for or taken back (ADR-299); taken and not demanded for a settings change and the pause switch. When given it holds some text.
"""


class JobActionRequest(BaseModel):
    """
    Body of POST /api/admin/jobs/{id}/cancel, /requeue and /reclassify: the reason, which is demanded (ADR-186 item 5, ADR-189).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    reason: AdminReason


class GrantTimeRequest(BaseModel):
    """
    Body of POST /api/admin/users/{id}/grant (M19.13b, SPEC 15.7 item 5, 16.2 Users, ADR-191): whole seconds of solver time given to the user through grantSeconds, with the reason, which is demanded (ADR-186 item 5). Answered with the AdminResponse.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    seconds: Annotated[int, Field(ge=1, le=3600000)]
    """
    Whole seconds, from 1 s to 1000 h.
    """
    reason: AdminReason


class AdminStorageUser(BaseModel):
    """
    What one user's space keeps in file storage, measured from the files.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    user_id: Annotated[str, Field(alias="userId")]
    bytes: Annotated[int, Field(ge=0)]
    files: Annotated[int, Field(ge=0)]


class AdminStorageResponse(BaseModel):
    """
    Answer to GET /api/admin/storage (M19.13b, SPEC 16.2 Users, ADR-191): each user's storage, measured now from the files under each personal space, as the user's own Storage page measures it. Users with no file are left out. complete is false when the server stopped listing after its most pages, so the figures are lower bounds.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    measured_at: Annotated[str, Field(alias="measuredAt")]
    complete: bool
    users: list[AdminStorageUser]


class AdminAccountDeletionRequest(BaseModel):
    """
    Body of POST /api/admin/users/{id}/deletion (M24.13, SPEC 14.5, 16.1 item 2, ADR-299): an admin sets another user's account to be deleted in the user's place, for a person who asked the server's operator and cannot sign in to ask themselves. The same deletion as the user's own request: 30 days held to reading, which the user may cancel, then the daily sweep. `confirm` is the address the account signs in with (its login for a local test user), typed again, so that no stray request deletes an account; the reason is demanded (ADR-186 item 5). Answered with the AdminResponse.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    confirm: Annotated[str, Field(max_length=320, min_length=1)]
    reason: AdminReason


class AdminDeletionCancelRequest(BaseModel):
    """
    Body of DELETE /api/admin/users/{id}/deletion (M24.13, ADR-299): an admin takes back a deletion an admin asked for, before the sweep begins it, never one the user asked for themselves; the reason is demanded (ADR-186 item 5). Answered with the AdminResponse.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    reason: AdminReason


class RemoveAllowedRequest(BaseModel):
    """
    Body of DELETE /api/admin/allowed/{email}: the reason, which is demanded (ADR-186 item 5).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    reason: AdminReason


class SetQueuePausedRequest(BaseModel):
    """
    Body of PUT /api/admin/queue-paused; a reason is taken and not demanded (ADR-186 item 5).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    paused: bool
    reason: AdminReason | None = None


class SwitchCloudSizeRequest(BaseModel):
    """
    Body of PUT /api/admin/machine-sizes/{name}; a reason is taken and not demanded (ADR-186 item 5).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    enabled: bool
    reason: AdminReason | None = None


class SetMachineHoursCapRequest(BaseModel):
    """
    Body of PUT /api/admin/machine-hours-cap; a reason is taken and not demanded (ADR-186 item 5).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    hours: Annotated[int, Field(ge=0, le=744)]
    """
    Machine hours per calendar month (UTC); 744 is one machine for a whole month.
    """
    reason: AdminReason | None = None


class AddAllowedRequest(BaseModel):
    """
    Body of POST /api/admin/allowed: the address and the reason, which is demanded (ADR-186 item 5).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    email: Annotated[
        str,
        Field(
            max_length=254,
            min_length=3,
            pattern="^\\s*[^@\\s]+@[^@\\s]+\\.[^@\\s]+\\s*$",
        ),
    ]
    reason: AdminReason


class AdminSetting(BaseModel):
    """
    One setting the admin may change on the Settings tab (M13.3, ADR-128). The stored value is a whole number; the dashboard shows it divided by scale, in unit.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: str
    """
    The row of the settings table.
    """
    group: Literal["accounts", "queue", "storage", "machines", "costs", "alerts"]
    label: str
    description: str
    """
    What it does, in plain words.
    """
    unit: str
    """
    The unit it is shown in, such as GiB, days or USD.
    """
    scale: Annotated[int, Field(ge=1)]
    """
    Stored units per shown unit, such as 1073741824 bytes per GiB.
    """
    min: int
    """
    The smallest stored value allowed.
    """
    max: int
    """
    The largest stored value allowed.
    """
    value: int
    """
    The stored value now.
    """


class SettingsResponse(BaseModel):
    """
    Answer of GET /api/admin/settings and PUT /api/admin/settings/{name}.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    settings: list[AdminSetting]


class SetSettingRequest(BaseModel):
    """
    Body of PUT /api/admin/settings/{name}: the new stored value, which must be a whole number from the setting's min to its max; a reason is taken and not demanded (ADR-186 item 5).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    value: int
    reason: AdminReason | None = None


class CostsUser(BaseModel):
    """
    One user's usage in the month.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    user_id: Annotated[str, Field(alias="userId")]
    name: str
    email: str | None
    jobs: Annotated[int, Field(ge=0)]
    """
    Jobs that finished in the month.
    """
    solve_runs: Annotated[int, Field(alias="solveRuns", ge=0)]
    """
    Solve jobs that finished in the month.
    """
    machine_seconds: Annotated[int, Field(alias="machineSeconds", ge=0)]
    """
    Seconds their jobs held a slot, rounded up per job, whether or not they counted.
    """
    used_seconds: Annotated[int, Field(alias="usedSeconds", ge=0)]
    """
    Solver time counted as use in the month (ADR-169): ledger uses less returns written in it.
    """


class CostsJobType(BaseModel):
    """
    One job type's usage in the month.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    type: Literal["noop", "import", "prepare", "mesh", "solve", "report"]
    jobs: Annotated[int, Field(ge=0)]
    """
    Jobs that finished in the month.
    """
    machine_seconds: Annotated[int, Field(alias="machineSeconds", ge=0)]
    """
    Seconds their jobs held a slot, rounded up per job, whether or not they counted.
    """
    used_seconds: Annotated[int, Field(alias="usedSeconds", ge=0)]
    """
    Solver time counted as use in the month (ADR-169): ledger uses less returns written in it.
    """


class CostsTotals(BaseModel):
    """
    The month's usage over all users.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    jobs: Annotated[int, Field(ge=0)]
    """
    Jobs that finished in the month.
    """
    solve_runs: Annotated[int, Field(alias="solveRuns", ge=0)]
    """
    Solve jobs that finished in the month.
    """
    machine_seconds: Annotated[int, Field(alias="machineSeconds", ge=0)]
    """
    Seconds their jobs held a slot, rounded up per job, whether or not they counted.
    """
    used_seconds: Annotated[int, Field(alias="usedSeconds", ge=0)]
    """
    Solver time counted as use in the month (ADR-169): ledger uses less returns written in it.
    """


class CostsResponse(BaseModel):
    """
    Answer of GET /api/admin/costs?month=YYYY-MM (M13.3, ADR-128): one calendar month's (UTC) usage by user and by job type, and the server's monthly hosting amounts from the settings, a note for whoever runs it (ADR-169).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    month: Annotated[str, Field(pattern="^[0-9]{4}-(0[1-9]|1[0-2])$")]
    solver_host_cents: Annotated[int, Field(alias="solverHostCents", ge=0)]
    """
    The solver host a month, in US cents (setting solver_host_monthly_cents).
    """
    platform_cents: Annotated[int, Field(alias="platformCents", ge=0)]
    """
    The platform a month, in US cents (setting platform_monthly_cents).
    """
    totals: CostsTotals
    by_user: Annotated[list[CostsUser], Field(alias="byUser")]
    """
    Users with any job or ledger entry in the month, the most machine time first.
    """
    by_type: Annotated[list[CostsJobType], Field(alias="byType")]
    """
    Job types with any job in the month, the most machine time first.
    """


class AdminUser(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    name: str
    email: str | None
    """
    Null for a seeded local test user without one.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    last_sign_in: Annotated[str | None, Field(alias="lastSignIn")]
    """
    When their latest Google session started, or null.
    """
    machine_seconds_this_month: Annotated[int, Field(alias="machineSecondsThisMonth", ge=0)]
    """
    Seconds their jobs that finished this calendar month (UTC) held a slot, rounded up per job.
    """
    jobs_this_month: Annotated[int, Field(alias="jobsThisMonth", ge=0)]
    """
    Their jobs that finished this calendar month (UTC), whatever the outcome.
    """
    failed_jobs_this_month: Annotated[int, Field(alias="failedJobsThisMonth", ge=0)]
    """
    Of those, the ones that failed, whoever's fault.
    """
    allowed: bool
    """
    True when their address may sign in now: the address ADMIN_EMAIL names, or on the allowlist.
    """
    role: Literal["user", "admin"]
    """
    Their role (M19.9, SPEC 16.1 item 1, ADR-186): an admin reaches this dashboard. No route changes it; ADMIN_EMAIL makes the first admin at that address's sign-in while no user holds the role.
    """
    sign_in: Annotated[list[SignInItem], Field(alias="signIn")]
    """
    How they sign in (M19.13b, SPEC 16.2 Users, ADR-191): the sign-in library's provider of each account linked to them (google today), password for a seeded local test user, and token for the two accounts the server's own token signs in (the verification account and the system account). Empty for a user who has none of these. Sorted.
    """
    deletion: AdminUserDeletion | None = None
    """
    Present only when the account's deletion was asked for (M24.4, ADR-278; M24.13, ADR-299), until the sweep has begun it and after.
    """


class SolverHost(BaseModel):
    """
    A solver host (M12.4, ADR-120), from its compute manager's check-ins, with its slot table and image tag (M23.1a, ADR-325).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    host: str
    online: bool
    """
    True when it checked in within the last host_silent_seconds (120 at first); while no host is online, new jobs are refused (ADR-321 reading 5).
    """
    last_seen_at: Annotated[str, Field(alias="lastSeenAt")]
    """
    ISO 8601 UTC.
    """
    first_seen_at: Annotated[str, Field(alias="firstSeenAt")]
    """
    ISO 8601 UTC: when this run of check-ins began, after a silence of more than host_silent_seconds or the first ever.
    """
    manager_version: Annotated[str | None, Field(alias="managerVersion")]
    seconds_since_check_in: Annotated[int, Field(alias="secondsSinceCheckIn", ge=0)]
    """
    Whole seconds since its last check-in, by the database's clock.
    """
    slots: list[SolverHostSlots] | None
    """
    The slot table its last check-in sent, one entry per class; null when its manager sends none (one from before M23.1b), which the server reads as table 1 of SPEC 10.4: one standard slot and one light slot.
    """
    image_tag: Annotated[str | None, Field(alias="imageTag")]
    """
    The worker image its last check-in said it runs; null when its manager says none.
    """


class AdminResponse(BaseModel):
    """
    Answer to GET /api/admin and to adding or removing an address.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    admin_email: Annotated[str, Field(alias="adminEmail")]
    """
    The address the API's configuration names (ADMIN_EMAIL), lower case, or empty when none is set. It may always sign in, and it makes the first admin at its sign-in while no user holds the admin role (ADR-186); the role, not this address, decides who is an admin.
    """
    allowed: list[AllowedEmail]
    users: list[AdminUser]
    machines: Literal["cloud", "vps", "local"]
    """
    Where jobs run: cloud machines started on AWS (MACHINES=cloud), the always-on solver host (MACHINES=vps, M12.4, ADR-120) or the local worker, which simulates every size and ignores the cloud size list.
    """
    cloud_sizes: Annotated[list[CloudMachineSize], Field(alias="cloudSizes")]
    solver_machines: Annotated[SolverMachines, Field(alias="solverMachines")]
    solver_host: Annotated[SolverHost | None, Field(alias="solverHost")]
    """
    The solver host that checked in last; null when none ever has.
    """


class AdminJob(BaseModel):
    """
    A job of any user as the dashboard's Overview and Jobs and runs tabs show it (M13.2, ADR-113, ADR-127): its state, tries and failure, for support. Ids and an address, never a project's name, model or results.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    type: Literal["noop", "import", "prepare", "mesh", "solve", "report"]
    lane: Literal["quick", "standard", "light"]
    """
    The lane it is queued in (SPEC 10.4; M23.2a, ADR-368): a run in the quick or the standard lane by its estimate, every other job in the light lane; a run queued before M23.2a in the standard lane.
    """
    status: Literal[
        "queued", "claimed", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"
    ]
    stage: str | None
    """
    The stage its worker reported last.
    """
    owner_id: Annotated[str, Field(alias="ownerId")]
    owner_email: Annotated[str | None, Field(alias="ownerEmail")]
    """
    The owner's address; null for a local test user without one.
    """
    target_id: Annotated[str | None, Field(alias="targetId")]
    """
    The geometry, mesh or run the job works on: a run id for a solve job.
    """
    attempt: Annotated[int, Field(ge=1)]
    machine_size: Annotated[str | None, Field(alias="machineSize")]
    claimed_by: Annotated[str | None, Field(alias="claimedBy")]
    """
    The worker id holding it, or that last held it.
    """
    stop_requested: Annotated[
        Literal["cancelled", "stopped_at_limit"] | None, Field(alias="stopRequested")
    ]
    """
    How its owner or its stop limit asked it to end, while it still runs.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    """
    ISO 8601 UTC.
    """
    claimed_at: Annotated[str | None, Field(alias="claimedAt")]
    heartbeat_at: Annotated[str | None, Field(alias="heartbeatAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]
    failure_category: Annotated[
        Literal["user_fault", "platform_fault"] | None, Field(alias="failureCategory")
    ]
    failure_cause: Annotated[str | None, Field(alias="failureCause")]
    failure_message: Annotated[str | None, Field(alias="failureMessage")]
    """
    What its owner was told, for support.
    """
    peak_memory_bytes: Annotated[int | None, Field(alias="peakMemoryBytes")]
    billed_seconds: Annotated[int | None, Field(alias="billedSeconds")]
    queue_position: Annotated[int | None, Field(alias="queuePosition", ge=1)]
    """
    Its place among the queued jobs of its lane, oldest first; null unless queued.
    """
    reclassified: AdminReclassified | None
    """
    When an admin reclassified this job's failure as a fault in ClearFEA (M19.13a, SPEC 10.7, ADR-189): the return entry that gave its solver time back. failureCategory stays as the worker reported it. Null when it was never reclassified.
    """


class AdminJobsResponse(BaseModel):
    """
    Answer of GET /api/admin/jobs: jobs newest first, filtered by ?status=, ?type=, ?user= and ?before= (a creation time, to page on), at most ?limit= (up to 500).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    jobs: list[AdminJob]


class AdminJobResponse(BaseModel):
    """
    Answer of POST /api/admin/jobs/{id}/cancel, /requeue and /reclassify: the job as it is now.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    job: AdminJob


class AdminLane(BaseModel):
    """
    One lane (SPEC 10.4; M23.2a, ADR-368): the jobs running in it and the jobs waiting for it, oldest first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    lane: Literal["quick", "standard", "light"]
    running: list[AdminJob]
    """
    Claimed or running.
    """
    queued: list[AdminJob]


class OverviewResponse(BaseModel):
    """
    Answer of GET /api/admin/overview and PUT /api/admin/queue-paused: the solver hosts and the latest load of the one that checked in last, the lanes and their queues, whether the queue is paused, and the alerts.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    machines: Literal["cloud", "vps", "local"]
    paused: bool
    """
    True while the admin has paused the queue: no job starts, running jobs finish, new jobs still queue.
    """
    paused_at: Annotated[str | None, Field(alias="pausedAt")]
    """
    When the admin paused it, ISO 8601 UTC; null while it runs.
    """
    host: SolverHost | None
    """
    The solver host that checked in last; null when none ever has.
    """
    hosts: list[SolverHost]
    """
    Every host that has checked in, the one that checked in last first (M23.1a, ADR-325): each with its slot table, image tag and the seconds since its check-in.
    """
    load: HostLoadSample | None
    """
    That host's latest load sample in the last 10 minutes, or null.
    """
    lanes: list[AdminLane]
    """
    The quick lane, the standard lane, then the light lane.
    """
    alerts: list[AdminAlert]
    active_users_today: Annotated[int, Field(alias="activeUsersToday", ge=0)]
    """
    People who signed in or queued a job since 00:00 UTC today (M19.13b, SPEC 16.2 Overview, ADR-191). The verification account and the system account are not counted.
    """
