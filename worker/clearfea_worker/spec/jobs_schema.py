# SPDX-License-Identifier: AGPL-3.0-or-later
# Generated from packages/spec/schemas by packages/spec/scripts/generate-python.sh.
# Do not edit by hand; change the schema and run `make spec`.

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

type Jobs = Annotated[Any, Field(title="Jobs")]
"""
Wire shapes of the job routes: the worker's internal routes and the signed-in user's public routes (docs/ARCHITECTURE.md sections 6 and 8). Each message is a definition under $defs.
"""


type JobType = Literal["noop", "import", "prepare", "mesh", "solve", "report"]
"""
What a job does (SPEC 17.4): prepare applies a prep recipe to a geometry (M20.3c), in the light lane, and counts no solver time.
"""


type JobStatus = Literal[
    "queued", "claimed", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"
]


type FailureCategory = Literal["user_fault", "platform_fault"]


type FailureSituation = Literal[
    "size",
    "sweep",
    "small_features",
    "crossing",
    "crash",
    "quality",
    "volume",
    "settings",
    "folded",
]
"""
Which situation of SPEC 4.5's table stopped a mesh job (M20.9d, ADR-304): size, a body cannot be meshed at the size asked, or its mesh would be too large; sweep, a body asked for hexahedra cannot be swept; small_features, small faces, short edges or slivers of the geometry check in the way; crossing, bodies that cross each other (a mesh that was made warns of them; no job stops for them); crash, the mesher or ClearFEA's own step stopped without an answer; quality, elements that fail the quality gate; volume, a body's mesh that does not hold its volume; settings, a control of the mesh that does not fit the model; folded, a body two of whose faces lie on each other, which no mesh size meshes (M20.51).
"""


type FailureAction = Literal[
    "mesh_size",
    "curvature",
    "order",
    "algorithm",
    "local_size",
    "region",
    "merge_faces",
    "collapse_edges",
    "defeature",
    "split",
    "suppress",
    "tetrahedra",
    "source",
    "fix_interferences",
    "retry",
    "report",
]
"""
What a failed mesh job offers to try (SPEC 4.5's last column; M20.9d, ADR-304), each opening what it names: mesh_size, the mesh's Settings at its global size or fineness; curvature, the same at its curvature angle; order, the same at its element order; algorithm, the same at its volume algorithm; local_size, a new local size on the faces, or else the bodies, named; region, a new sphere of influence round the point named; merge_faces, collapse_edges, defeature, split and suppress, that Prepare step on what is named; tetrahedra, a method of tetrahedra on the bodies named; source, a sweep of the body with its source and target to pick; fix_interferences, the geometry check's Fix interferences, which is not built yet; retry, Generate again; report, the fault in words to copy and send to the server's administrator.
"""


type Body = Annotated[int, Field(ge=1)]


type Face = Annotated[int, Field(ge=1)]


type Edge = Annotated[int, Field(ge=1)]


class FailureEvidence(BaseModel):
    """
    What stopped a mesh job, beside its words (SPEC 4.5, M20.9d, ADR-304): the situation, the entities in the way by their tags in the mesh's preparation, the point where the mesher stopped when it says, and what to try, best first. The workbench turns it into a Messages entry that names and highlights the entities, saves them as a selection and opens each action's panel.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    situation: FailureSituation
    bodies: list[Body]
    faces: list[Face]
    edges: list[Edge]
    point: Annotated[list[float] | None, Field(max_length=3, min_length=3)] = None
    """
    Where the mesher stopped, x, y and z in metres, when it says (elements that came out flat).
    """
    step: Annotated[str | None, Field(min_length=1)] = None
    """
    For a crash: the step the job was in when it stopped, in words.
    """
    actions: list[FailureAction]


type HeartbeatAction = Literal["continue", "cancel", "stop"]
"""
What the worker should do next: carry on, or end the job because the user cancelled it or it reached its stop limit.
"""


type WorkerId = Annotated[str, Field(max_length=200, min_length=1)]


class Transfer(BaseModel):
    """
    One file a job reads or writes (ADR-005). Locally the url points at the API's /internal/jobs/{id}/files route and needs the worker token; in the cloud it is a presigned storage URL.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    name: Annotated[str, Field(min_length=1)]
    """
    The file's name within the job, for example model.step.
    """
    direction: Literal["download", "upload"]
    url: Annotated[str, Field(min_length=1)]


class ClaimedJob(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    type: JobType
    target_id: Annotated[str | None, Field(alias="targetId")]
    params: dict[str, Any] | None
    """
    Job-type specific parameters, for example an ImportParams (geometry.schema.json); null when the type has none.
    """
    transfers: list[Transfer]
    stop_after_seconds: Annotated[int | None, Field(alias="stopAfterSeconds", ge=1)] = None
    """
    The job's time limit, in whole seconds since it was claimed (M24.17, ADR-345): a solve's stop limit (M8.3), and for an import, a preparation, a mesh or a report the server's limit for its type. The API asks the job to stop there in a heartbeat's answer; the compute manager holds it from the claim too, and ends whatever of the job still goes on a grace period after it. Only in the answer to a claim that asked for it (ClaimRequest.limits), and absent for a job without a limit.
    """


class WorkerSoftware(BaseModel):
    """
    Versions of the worker that claims a job (ADR-032), recorded on the job so a run can state what produced it. Null where the worker lacks the program.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    clearfea: Annotated[str, Field(max_length=100, min_length=1)]
    """
    The worker package's version, with the source commit it was built from after a + when known, for example 0.11.0+d9d394b.
    """
    deck_format: Annotated[int, Field(alias="deckFormat", ge=1)]
    """
    The deck generator's DECK_FORMAT.
    """
    calculix: Annotated[str | None, Field(max_length=100)]
    gmsh: Annotated[str | None, Field(max_length=100)]


type SlotClass = Literal["standard", "quick", "light"]
"""
A container size a host runs jobs in (SPEC 10.4; M23.1a, ADR-325): standard, quick or light. Table 1 of SPEC 10.4, a host's two lanes as built, is one standard slot (solves) and one light slot (imports, preparations, meshes and reports).
"""


type Lane = Literal["quick", "standard", "light"]
"""
The lane a job is queued in (SPEC 10.4; M23.2a, ADR-368): a run's solve job in the quick or the standard lane by its estimated solve time and memory, every other job in the light lane. Each lane runs in the slot class of its name; a free Standard slot also takes a quick run when no standard one waits.
"""


type CpuSet = Annotated[
    str, Field(max_length=200, pattern="^\\d{1,4}(-\\d{1,4})?(,\\d{1,4}(-\\d{1,4})?)*$")
]


class HostSlots(BaseModel):
    """
    One class of a host's slot table (SPEC 10.4, 17.5; M23.1a, ADR-325): how many slots of the class the host runs, one job at a time in each, and each slot's container.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    slot_class: Annotated[SlotClass, Field(alias="slotClass")]
    count: Annotated[int, Field(ge=1, le=64)]
    cpus: Annotated[float, Field(ge=0.01, le=1024.0)]
    """
    Whole or fractional CPUs of each slot's container.
    """
    cpu_sets: Annotated[
        list[CpuSet] | None, Field(alias="cpuSets", max_length=64, min_length=1)
    ] = None
    """
    The CPUs each slot's container is pinned to, in Docker's form ("0-5", "6"), one per slot in order; absent when the slots are not pinned.
    """
    memory_bytes: Annotated[int, Field(alias="memoryBytes", ge=1, le=1125899906842624)]
    """
    Memory of each slot's container, with swap off; at most 1 PiB.
    """
    threads: Annotated[int, Field(ge=1, le=256)]
    """
    The solver threads each slot's job is given.
    """


class ClaimResponse(BaseModel):
    """
    Answer to a claim when a job was claimed (HTTP 200). No job to claim is HTTP 204 with no body.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    job: ClaimedJob


class JobProgress(BaseModel):
    """
    A solve's progress as steps finished of the steps its deck has (SPEC 10.6 as ADR-321 reading 10 reads it): a run of several steps only, such as a run of load cases or a thermal stress run, since a run of one step says nothing until it ends. stepsDone is never more than steps.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    steps_done: Annotated[int, Field(alias="stepsDone", ge=0, le=10000)]
    steps: Annotated[int, Field(ge=2, le=10000)]


class HeartbeatResponse(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    action: HeartbeatAction


class HostLoad(BaseModel):
    """
    The solver host's load when it checked in (M12.3, ADR-109, ADR-123), kept as host_stats for 14 days. CPU and steal are shares of all the host's CPU time since the previous check-in, from 0 to 1, absent at the manager's first check-in; memory and disk in bytes.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    cpu: Annotated[float | None, Field(ge=0.0, le=1.0)] = None
    steal: Annotated[float | None, Field(ge=0.0, le=1.0)] = None
    """
    CPU time the hypervisor gave to other machines while this one wanted it.
    """
    load1: Annotated[float, Field(ge=0.0)]
    load5: Annotated[float, Field(ge=0.0)]
    load15: Annotated[float, Field(ge=0.0)]
    memory_total_bytes: Annotated[int, Field(alias="memoryTotalBytes", ge=0)]
    memory_available_bytes: Annotated[int, Field(alias="memoryAvailableBytes", ge=0)]
    disk_total_bytes: Annotated[int, Field(alias="diskTotalBytes", ge=0)]
    """
    Of the file system holding Docker's data, where the jobs' scratch volumes are.
    """
    disk_free_bytes: Annotated[int, Field(alias="diskFreeBytes", ge=0)]
    containers: Annotated[int, Field(ge=0)]
    """
    Containers running on the host, job containers and others.
    """


class ContainerStats(BaseModel):
    """
    Body of POST /internal/jobs/{id}/stats (M12.3, ADR-109, ADR-123): what the compute manager measured of one try of a job from its container, sent once the container has ended. Memory, CPU and disk come from Docker's container statistics sampled every 5 s, so a peak shorter than that can be missed. The API answers 204, or 404 when the worker has no try of that job still without these statistics.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    worker_id: Annotated[WorkerId, Field(alias="workerId")]
    host: Annotated[str, Field(pattern="^[A-Za-z0-9._-]{1,64}$")]
    lane: Annotated[str, Field(max_length=32, min_length=1)]
    image: Annotated[str, Field(max_length=100, min_length=1)]
    """
    The id of the worker image the container ran (sha256:...).
    """
    exit_code: Annotated[int | None, Field(alias="exitCode")]
    """
    The container's exit code; above 128 it was ended by signal exitCode - 128. Null when it never started.
    """
    out_of_memory: Annotated[bool, Field(alias="outOfMemory")]
    """
    Docker stopped the container at its memory limit.
    """
    run_ms: Annotated[int, Field(alias="runMs", ge=0)]
    """
    From the container's start to its end.
    """
    samples: Annotated[int, Field(ge=0)]
    """
    Statistics samples taken; with none, memory, CPU and disk are left out.
    """
    peak_memory_bytes: Annotated[int | None, Field(alias="peakMemoryBytes", ge=0)] = None
    cpu_seconds: Annotated[float | None, Field(alias="cpuSeconds", ge=0.0)] = None
    """
    CPU time the container used over all its CPUs, at the last sample.
    """
    cpu_peak: Annotated[float | None, Field(alias="cpuPeak", ge=0.0)] = None
    """
    The most CPUs busy between two samples (6 is six CPUs busy).
    """
    disk_written_bytes: Annotated[int | None, Field(alias="diskWrittenBytes", ge=0)] = None
    """
    Bytes the container wrote to block devices, its scratch volume among them, at the last sample.
    """


class HostCheckInResponse(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    interval_seconds: Annotated[int, Field(alias="intervalSeconds", ge=1)]
    """
    Seconds until the next check-in is due.
    """


class Host(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    slots: list[HostSlots] | None
    """
    One entry per class; null when the host's manager sends no table (one from before M23.1b), which the server reads as table 1 of SPEC 10.4.
    """


class HostSlotTablesResponse(BaseModel):
    """
    Answer of GET /api/jobs/slots (M23.4c, ADR-352), which only the verification and system accounts are given: the slot table of each solver host that has checked in within host_silent_seconds, as its last check-in sent it. It names no host. The host benchmark sizes its models by it (verification/harness/benchmark.py).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    hosts: list[Host]


class WorkerImage(BaseModel):
    """
    Answer of GET /internal/worker-image (M12.5, ADR-110, ADR-131): the worker image the solver host should run, a compressed `docker save` archive in R2 that the deploy stored for the API's own commit, or the tag asked for in ?tag= to roll back. The host's image updater downloads it from url, checks its size and SHA-256, and loads it between jobs.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    tag: Annotated[str, Field(pattern="^src-[0-9a-f]{20}$")]
    """
    The image's tag: src- and 20 hex digits, a hash of the worker/ and packages/spec/ source it was built from.
    """
    bytes: Annotated[int, Field(ge=1)]
    """
    The archive's size.
    """
    sha256: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]
    """
    The archive's SHA-256, in hex, as the deploy recorded it.
    """
    url: Annotated[str, Field(min_length=1)]
    """
    Where to download the archive: a presigned R2 URL in production, valid for urlSeconds, else the API's own pass-through route, which needs the worker token.
    """
    url_seconds: Annotated[int | None, Field(alias="urlSeconds", ge=1)] = None


class Metering(BaseModel):
    """
    What the worker measured of a job (ADR-033): billableMs is the wall-clock time from the start to the end of the job's handler on the machine, in whole milliseconds. Queue time and the worker's start-up are outside it. Sent for every job; the API charges only metered job types.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    billable_ms: Annotated[int, Field(alias="billableMs", ge=0, le=2592000000)]
    peak_memory_bytes: Annotated[int | None, Field(alias="peakMemoryBytes", ge=0)] = None
    """
    The largest resident memory of the job's solver the worker measured, or the job container's memory limit when the kernel stopped it there (M12.2, ADR-108). Absent where it was not measured.
    """


class CompleteSucceeded(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    worker_id: Annotated[WorkerId, Field(alias="workerId")]
    status: Literal["succeeded"]
    metering: Metering
    result: dict[str, Any] | None = None
    """
    Job-type specific summary, stored as given.
    """


class CompleteFailed(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    worker_id: Annotated[WorkerId, Field(alias="workerId")]
    status: Literal["failed"]
    metering: Metering
    failure_category: Annotated[FailureCategory, Field(alias="failureCategory")]
    failure_cause: Annotated[str, Field(alias="failureCause", min_length=1)]
    failure_message: Annotated[str | None, Field(alias="failureMessage", min_length=1)] = None
    """
    What went wrong and what to do about it, in plain language for the job's owner.
    """
    failure_evidence: Annotated[FailureEvidence | None, Field(alias="failureEvidence")] = None
    """
    For a mesh job (M20.9d, ADR-304): what stopped it, by entity, with what to try. An API from before refuses the field; the worker then reports the failure again without it.
    """


class CompleteStopped(BaseModel):
    """
    The worker ended the job because a heartbeat told it to (cancel or stop, M8.2): it reports the time it used. The API records the job as cancelled or stopped at its limit, as it asked, and charges the time (DECISIONS "Failed runs").
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    worker_id: Annotated[WorkerId, Field(alias="workerId")]
    status: Literal["stopped"]
    metering: Metering


type CompleteRequest = CompleteSucceeded | CompleteFailed | CompleteStopped
"""
Body of POST /internal/jobs/{id}/complete.
"""


class CompletedJob(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    type: JobType
    target_id: Annotated[str | None, Field(alias="targetId")]
    status: JobStatus


class CompleteResponse(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    job: CompletedJob


class CreateJobRequest(BaseModel):
    """
    Body of POST /api/jobs. Only a noop job is queued directly; later job types are created by the routes for the records they work on.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    type: Literal["noop"]


class JobView(BaseModel):
    """
    A job as its owner sees it. Timestamps are ISO 8601 UTC strings.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    type: JobType
    target_id: Annotated[str | None, Field(alias="targetId")]
    status: JobStatus
    stage: str | None
    failure_category: Annotated[FailureCategory | None, Field(alias="failureCategory")]
    failure_cause: Annotated[str | None, Field(alias="failureCause")]
    failure_message: Annotated[str | None, Field(alias="failureMessage")]
    failure_evidence: Annotated[FailureEvidence | None, Field(alias="failureEvidence")] = None
    """
    What stopped a failed mesh job, by entity (M20.9d, ADR-304); absent for any other job, and for one that failed without it.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    claimed_at: Annotated[str | None, Field(alias="claimedAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]
    software: WorkerSoftware | None = None
    """
    The versions of the worker that claimed the job, as its claim named them (ADR-032); null before a claim, or when the claim named none. The examples loader reads a no-op job's to learn what the server's workers run now (M24.9, ADR-338). Absent from a server from before M24.9.
    """
    progress: JobProgress | None = None
    """
    How far a solve of several steps has got while it runs (M23.2c, ADR-374): steps finished of steps, as the worker last reported them; null for a job that is not running, a run of one step, and before the solver has said. Absent from a server from before M23.2c.
    """


class JobListResponse(BaseModel):
    """
    Answer to GET /api/jobs: the signed-in user's most recent jobs, newest first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    jobs: list[JobView]


class WaitSeconds(BaseModel):
    """
    The expected wait before a new job of a lane starts, for each lane where the server knows one (the lanes of M23.2a, ADR-368).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    quick: Annotated[float | None, Field(ge=0.0)] = None
    standard: Annotated[float | None, Field(ge=0.0)] = None
    light: Annotated[float | None, Field(ge=0.0)] = None


class LoadResponse(BaseModel):
    """
    Body of GET /api/load (M18.3, SPEC 17.14 `Scheduler.load`, 17.15 `load`): how busy this server's solver is, for the load indicator beside Run that a server may switch on. Needs no sign-in; an answer is kept for 5 s. This repository's own answer counts the queue and estimates no wait.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    state: Literal["idle", "busy", "full", "offline"]
    """
    idle: nothing waiting or running; busy: work is waiting or running; full: the queue holds as many waiting jobs as it takes; offline: no solver host is there to start work.
    """
    wait_seconds: Annotated[WaitSeconds, Field(alias="waitSeconds")]
    """
    The expected wait before a new job of a lane starts, for each lane where the server knows one (the lanes of M23.2a, ADR-368).
    """


class JobWait(BaseModel):
    """
    How a job that has not finished is getting on (M11.2, ADR-112). Sent as `wait` with the answers the screens poll while a job works on what they show: GET /api/jobs/{id}, /api/geometries/{id}, /api/simulations/{id}/mesh, /api/runs/{id} and /api/runs/{id}/report, and with those that start or cancel an import or a mesh (M24.36). Left out once the job has finished.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    status: JobStatus
    queue_position: Annotated[int | None, Field(alias="queuePosition", ge=1)]
    """
    While the job is queued, its place among the queued jobs of its machine size, counting every user's jobs: 1 is next. Null once a worker has claimed it.
    """
    machine_starting: Annotated[bool, Field(alias="machineStarting")]
    """
    True on the live site while the job is queued and no machine of its size is running, or one is being started (ADR-103). Always false locally, where the worker is always there.
    """
    retry_after: Annotated[int, Field(alias="retryAfter", ge=1, le=30)]
    """
    Seconds after which asking again is worth it. The browser waits at least this long, and never more than 30 s.
    """
    lane: Lane | None = None
    """
    The lane the job is queued in (M23.2a, ADR-368). Absent from a server from before it.
    """
    expected_start_seconds: Annotated[int | None, Field(alias="expectedStartSeconds", ge=0)] = None
    """
    While a run is queued, the seconds until it is expected to start (SPEC 10.6; M23.2a, ADR-368): the estimated solve time still ahead of it in the slots its lane runs in (the runs started there and the runs queued before it), shared among those slots, whole seconds rounded up; 0 when nothing is ahead. Absent once it has been taken, and for a job that is not a run.
    """
    no_slot_holds: Annotated[Literal[True] | None, Field(alias="noSlotHolds")] = None
    """
    True while a run is queued and no slot of the hosts checking in holds its estimated memory, by the rule the claim's idle-capacity check uses (M24.24, ADR-383): the run may wait until a host with a slot that holds it checks in, though a scheduler that does not weigh memory may still give it to a smaller slot. expectedStartSeconds is then absent. Absent otherwise, and from a server from before it.
    """
    cancelling: Literal[True] | None = None
    """
    True once the job's owner asked to cancel it while a worker has it, until the worker stops at its next check-in, within a few seconds (M24.36, ADR-404). Absent otherwise, and from a server from before it.
    """


class ProjectJob(BaseModel):
    """
    A job of one project for the workbench's job status strip (M15.1, ADR-115): the import of one of its geometries, a mesh of one of them, or a run or report of one of its simulations. Timestamps are ISO 8601 UTC strings.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    type: JobType
    status: JobStatus
    stage: str | None
    label: str
    """
    What the job works on, in words: the geometry's file name for an import or a mesh, the simulation's name and the run's number for a run or a report.
    """
    geometry_id: Annotated[str | None, Field(alias="geometryId")]
    """
    The geometry an import or a mesh works on, or the simulation's geometry for a run or a report.
    """
    simulation_id: Annotated[str | None, Field(alias="simulationId")]
    """
    The simulation of a run or a report; null for an import or a mesh.
    """
    run_id: Annotated[str | None, Field(alias="runId")]
    """
    The run a solve or report job works on; null otherwise.
    """
    mesh_id: Annotated[str | None, Field(alias="meshId")] = None
    """
    The mesh a mesh job makes (M20.9d); absent for any other job.
    """
    failure_message: Annotated[str | None, Field(alias="failureMessage")]
    failure_evidence: Annotated[FailureEvidence | None, Field(alias="failureEvidence")] = None
    """
    What stopped a failed mesh job, by entity (M20.9d, ADR-304); absent for any other job, and for one that failed without it.
    """
    created_at: Annotated[str, Field(alias="createdAt")]
    finished_at: Annotated[str | None, Field(alias="finishedAt")]
    wait: JobWait | None = None


class ProjectJobListResponse(BaseModel):
    """
    Answer to GET /api/projects/{id}/jobs: the project's unfinished jobs and at most 10 that finished in the last 24 hours, newest first.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    jobs: list[ProjectJob]


class Warning(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    id: str
    message: str


class ErrorResponse(BaseModel):
    """
    Body of any 4xx or 5xx answer: what is wrong and what to do about it.
    """

    model_config = ConfigDict(
        populate_by_name=True,
    )
    error: str
    retry_at: Annotated[str | None, Field(alias="retryAt")] = None
    """
    When trying again can work (UTC, ISO 8601), on a refusal by a server's own rule that says so (M18.2, SPEC 17.14); the same moment as the Retry-After header.
    """
    warnings: list[Warning] | None = None
    """
    On a run refused for Warnings not acknowledged (HTTP 409; M21.8, ADR-310): each Warning's id, which CreateRunRequest.acknowledgeWarnings names, and its words.
    """


class ClaimRequest(BaseModel):
    """
    Body of POST /internal/jobs/claim.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    worker_id: Annotated[WorkerId, Field(alias="workerId")]
    job_types: Annotated[list[JobType], Field(alias="jobTypes")]
    software: WorkerSoftware | None = None
    machine_size: Annotated[
        str | None, Field(alias="machineSize", pattern="^[a-z0-9][a-z0-9-]{0,31}$")
    ] = None
    """
    The machine size the worker runs on (M10.6, ADR-099), from CLEARFEA_MACHINE_SIZE: it is given only that size's jobs, and the default size's also takes the jobs that have no size (import, prepare, report). Left out by a local worker, which takes every size's jobs.
    """
    slot_class: Annotated[SlotClass | None, Field(alias="slotClass")] = None
    """
    The class of the free slot the claim is for (SPEC 17.5; M23.1a, ADR-325; M23.2a, ADR-368): it is given only a job its class takes, among jobTypes: quick, a run of the quick lane; standard, a run of the standard lane, or of the quick lane when no standard run that may start now waits (on a host that reports no Quick slot, a quick run before a standard one); light, an import, a preparation, a mesh or a report. Left out by a worker or a compute manager from before M23.1b, whose claim has one free slot of each class its job types run in: standard for solves (either lane), light for the rest.
    """
    limits: Literal[True] | None = None
    """
    Asks for the claimed job's time limit in the answer (ClaimedJob.stopAfterSeconds; M24.17, ADR-345). Sent by a compute manager, which holds the job to it; an API from before M24.17 refuses the field, and the manager then claims without it.
    """


class HeartbeatRequest(BaseModel):
    """
    Body of POST /internal/jobs/{id}/heartbeat.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    worker_id: Annotated[WorkerId, Field(alias="workerId")]
    stage: str | None = None
    log: Annotated[str | None, Field(max_length=65536)] = None
    """
    Log text the job wrote since the previous heartbeat, appended to the job's log as one chunk (ADR-030).
    """
    progress: JobProgress | None = None
    """
    How far a solve of several steps has got, from the solver's status file (M23.2c, ADR-374); absent while nothing is known, for a run of one step, for every other job and from a worker from before M23.2c. A heartbeat without it leaves the progress recorded before.
    """


class HostCheckIn(BaseModel):
    """
    Body of POST /internal/hosts/check-in (M12.4, ADR-120; M23.1a, ADR-325): the solver host's compute manager says it is up, with its slot table and image tag (SPEC 17.5), at start and every intervalSeconds whatever its slots are doing. On a server any host has checked in to, the API refuses new jobs while none has checked in for host_silent_seconds (ADR-321 reading 5).
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    host: Annotated[str, Field(pattern="^[A-Za-z0-9._-]{1,64}$")]
    """
    The host's name, as the admin page shows it.
    """
    manager_version: Annotated[
        str | None, Field(alias="managerVersion", max_length=100, min_length=1)
    ] = None
    started_at: Annotated[str | None, Field(alias="startedAt", max_length=40, min_length=1)] = None
    """
    ISO 8601 UTC: when the compute manager started (M13.1, ADR-125). A new value while the host stays online is recorded as a restart of the manager.
    """
    load: HostLoad | None = None
    slots: Annotated[list[HostSlots] | None, Field(max_length=3, min_length=1)] = None
    """
    The host's slot table (SPEC 10.4, 17.5; M23.1a, ADR-325): one entry per class it runs, each class once. A manager that sends none (one from before M23.1b) is read as table 1 of SPEC 10.4: one standard slot and one light slot.
    """
    image_tag: Annotated[
        str | None,
        Field(alias="imageTag", pattern="^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$"),
    ] = None
    """
    The worker image the host runs its jobs on (SPEC 17.5, "a host reports the tag it runs"): the src- tag its updater loaded (ADR-131), or a local image's name. Absent from a manager from before M23.1b.
    """


class JobResponse(BaseModel):
    """
    Answer to POST /api/jobs (HTTP 201) and GET /api/jobs/{id}.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    job: JobView
    wait: JobWait | None = None


class PrepareJobResponse(BaseModel):
    """
    A prepare job as its owner sees it (M20.3c): the answer to POST /api/geometries/{id}/preparations and /preparations/preview (HTTP 201) and to GET /api/geometries/{id}/prepare-jobs/{jobId}. result is the job's PrepareResult (prep-recipe.schema.json) once it has succeeded, and null before; preparationId names the preparation an applied recipe made, once it is made, and is null for a preview.
    """

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
    )
    job: JobView
    wait: JobWait | None = None
    preview: bool
    result: dict[str, Any] | None
    preparation_id: Annotated[str | None, Field(alias="preparationId")]
