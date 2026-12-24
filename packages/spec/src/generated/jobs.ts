// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/jobs.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/jobs.schema.json";
import { validator } from "../validate";

/**
 * What a job does (SPEC 17.4): prepare applies a prep recipe to a geometry (M20.3c), in the light lane, and counts no solver time.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "JobType".
 */
export type JobType = "noop" | "import" | "prepare" | "mesh" | "solve" | "report";
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "JobStatus".
 */
export type JobStatus = "queued" | "claimed" | "running" | "succeeded" | "failed" | "cancelled" | "stopped_at_limit";
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "FailureCategory".
 */
export type FailureCategory = "user_fault" | "platform_fault";
/**
 * Which situation of SPEC 4.5's table stopped a mesh job (M20.9d, ADR-304): size, a body cannot be meshed at the size asked, or its mesh would be too large; sweep, a body asked for hexahedra cannot be swept; small_features, small faces, short edges or slivers of the geometry check in the way; crossing, bodies that cross each other (a mesh that was made warns of them; no job stops for them); crash, the mesher or ClearFEA's own step stopped without an answer; quality, elements that fail the quality gate; volume, a body's mesh that does not hold its volume; settings, a control of the mesh that does not fit the model; folded, a body two of whose faces lie on each other, which no mesh size meshes (M20.51).
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "FailureSituation".
 */
export type FailureSituation =
  "size" | "sweep" | "small_features" | "crossing" | "crash" | "quality" | "volume" | "settings" | "folded";
/**
 * What a failed mesh job offers to try (SPEC 4.5's last column; M20.9d, ADR-304), each opening what it names: mesh_size, the mesh's Settings at its global size or fineness; curvature, the same at its curvature angle; order, the same at its element order; algorithm, the same at its volume algorithm; local_size, a new local size on the faces, or else the bodies, named; region, a new sphere of influence round the point named; merge_faces, collapse_edges, defeature, split and suppress, that Prepare step on what is named; tetrahedra, a method of tetrahedra on the bodies named; source, a sweep of the body with its source and target to pick; fix_interferences, the geometry check's Fix interferences, which is not built yet; retry, Generate again; report, the fault in words to copy and send to the server's administrator.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "FailureAction".
 */
export type FailureAction =
  | "mesh_size"
  | "curvature"
  | "order"
  | "algorithm"
  | "local_size"
  | "region"
  | "merge_faces"
  | "collapse_edges"
  | "defeature"
  | "split"
  | "suppress"
  | "tetrahedra"
  | "source"
  | "fix_interferences"
  | "retry"
  | "report";
/**
 * What the worker should do next: carry on, or end the job because the user cancelled it or it reached its stop limit.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HeartbeatAction".
 */
export type HeartbeatAction = "continue" | "cancel" | "stop";
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "WorkerId".
 */
export type WorkerId = string;
/**
 * A container size a host runs jobs in (SPEC 10.4; M23.1a, ADR-325): standard, quick or light. Table 1 of SPEC 10.4, a host's two lanes as built, is one standard slot (solves) and one light slot (imports, preparations, meshes and reports).
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "SlotClass".
 */
export type SlotClass = "standard" | "quick" | "light";
/**
 * The lane a job is queued in (SPEC 10.4; M23.2a, ADR-368): a run's solve job in the quick or the standard lane by its estimated solve time and memory, every other job in the light lane. Each lane runs in the slot class of its name; a free Standard slot also takes a quick run when no standard one waits.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "Lane".
 */
export type Lane = "quick" | "standard" | "light";
/**
 * Body of POST /internal/jobs/{id}/complete.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "CompleteRequest".
 */
export type CompleteRequest = CompleteSucceeded | CompleteFailed | CompleteStopped;

/**
 * Wire shapes of the job routes: the worker's internal routes and the signed-in user's public routes (docs/ARCHITECTURE.md sections 6 and 8). Each message is a definition under $defs.
 */
export interface Jobs {
  [k: string]: unknown;
}
/**
 * What stopped a mesh job, beside its words (SPEC 4.5, M20.9d, ADR-304): the situation, the entities in the way by their tags in the mesh's preparation, the point where the mesher stopped when it says, and what to try, best first. The workbench turns it into a Messages entry that names and highlights the entities, saves them as a selection and opens each action's panel.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "FailureEvidence".
 */
export interface FailureEvidence {
  situation: FailureSituation;
  bodies: number[];
  faces: number[];
  edges: number[];
  /**
   * Where the mesher stopped, x, y and z in metres, when it says (elements that came out flat).
   *
   * @minItems 3
   * @maxItems 3
   */
  point?: [number, number, number];
  /**
   * For a crash: the step the job was in when it stopped, in words.
   */
  step?: string;
  actions: FailureAction[];
}
/**
 * One file a job reads or writes (ADR-005). Locally the url points at the API's /internal/jobs/{id}/files route and needs the worker token; in the cloud it is a presigned storage URL.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "Transfer".
 */
export interface Transfer {
  /**
   * The file's name within the job, for example model.step.
   */
  name: string;
  direction: "download" | "upload";
  url: string;
}
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "ClaimedJob".
 */
export interface ClaimedJob {
  id: string;
  type: JobType;
  targetId: string | null;
  /**
   * Job-type specific parameters, for example an ImportParams (geometry.schema.json); null when the type has none.
   */
  params: {} | null;
  transfers: Transfer[];
  /**
   * The job's time limit, in whole seconds since it was claimed (M24.17, ADR-345): a solve's stop limit (M8.3), and for an import, a preparation, a mesh or a report the server's limit for its type. The API asks the job to stop there in a heartbeat's answer; the compute manager holds it from the claim too, and ends whatever of the job still goes on a grace period after it. Only in the answer to a claim that asked for it (ClaimRequest.limits), and absent for a job without a limit.
   */
  stopAfterSeconds?: number;
}
/**
 * Versions of the worker that claims a job (ADR-032), recorded on the job so a run can state what produced it. Null where the worker lacks the program.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "WorkerSoftware".
 */
export interface WorkerSoftware {
  /**
   * The worker package's version, with the source commit it was built from after a + when known, for example 0.11.0+d9d394b.
   */
  clearfea: string;
  /**
   * The deck generator's DECK_FORMAT.
   */
  deckFormat: number;
  calculix: string | null;
  gmsh: string | null;
}
/**
 * Body of POST /internal/jobs/claim.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "ClaimRequest".
 */
export interface ClaimRequest {
  workerId: WorkerId;
  jobTypes: JobType[];
  software?: WorkerSoftware;
  /**
   * The machine size the worker runs on (M10.6, ADR-099), from CLEARFEA_MACHINE_SIZE: it is given only that size's jobs, and the default size's also takes the jobs that have no size (import, prepare, report). Left out by a local worker, which takes every size's jobs.
   */
  machineSize?: string;
  /**
   * The class of the free slot the claim is for (SPEC 17.5; M23.1a, ADR-325; M23.2a, ADR-368): it is given only a job its class takes, among jobTypes: quick, a run of the quick lane; standard, a run of the standard lane, or of the quick lane when no standard run that may start now waits (on a host that reports no Quick slot, a quick run before a standard one); light, an import, a preparation, a mesh or a report. Left out by a worker or a compute manager from before M23.1b, whose claim has one free slot of each class its job types run in: standard for solves (either lane), light for the rest.
   */
  slotClass?: "standard" | "quick" | "light";
  /**
   * Asks for the claimed job's time limit in the answer (ClaimedJob.stopAfterSeconds; M24.17, ADR-345). Sent by a compute manager, which holds the job to it; an API from before M24.17 refuses the field, and the manager then claims without it.
   */
  limits?: true;
}
/**
 * One class of a host's slot table (SPEC 10.4, 17.5; M23.1a, ADR-325): how many slots of the class the host runs, one job at a time in each, and each slot's container.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HostSlots".
 */
export interface HostSlots {
  slotClass: SlotClass;
  count: number;
  /**
   * Whole or fractional CPUs of each slot's container.
   */
  cpus: number;
  /**
   * The CPUs each slot's container is pinned to, in Docker's form ("0-5", "6"), one per slot in order; absent when the slots are not pinned.
   *
   * @minItems 1
   * @maxItems 64
   */
  cpuSets?: [string, ...string[]];
  /**
   * Memory of each slot's container, with swap off; at most 1 PiB.
   */
  memoryBytes: number;
  /**
   * The solver threads each slot's job is given.
   */
  threads: number;
}
/**
 * Answer to a claim when a job was claimed (HTTP 200). No job to claim is HTTP 204 with no body.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "ClaimResponse".
 */
export interface ClaimResponse {
  job: ClaimedJob;
}
/**
 * Body of POST /internal/jobs/{id}/heartbeat.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HeartbeatRequest".
 */
export interface HeartbeatRequest {
  workerId: WorkerId;
  stage?: string | null;
  /**
   * Log text the job wrote since the previous heartbeat, appended to the job's log as one chunk (ADR-030).
   */
  log?: string;
  progress?: JobProgress;
}
/**
 * How far a solve of several steps has got, from the solver's status file (M23.2c, ADR-374); absent while nothing is known, for a run of one step, for every other job and from a worker from before M23.2c. A heartbeat without it leaves the progress recorded before.
 */
export interface JobProgress {
  stepsDone: number;
  steps: number;
}
/**
 * A solve's progress as steps finished of the steps its deck has (SPEC 10.6 as ADR-321 reading 10 reads it): a run of several steps only, such as a run of load cases or a thermal stress run, since a run of one step says nothing until it ends. stepsDone is never more than steps.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "JobProgress".
 */
export interface JobProgress1 {
  stepsDone: number;
  steps: number;
}
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HeartbeatResponse".
 */
export interface HeartbeatResponse {
  action: HeartbeatAction;
}
/**
 * Body of POST /internal/hosts/check-in (M12.4, ADR-120; M23.1a, ADR-325): the solver host's compute manager says it is up, with its slot table and image tag (SPEC 17.5), at start and every intervalSeconds whatever its slots are doing. On a server any host has checked in to, the API refuses new jobs while none has checked in for host_silent_seconds (ADR-321 reading 5).
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HostCheckIn".
 */
export interface HostCheckIn {
  /**
   * The host's name, as the admin page shows it.
   */
  host: string;
  managerVersion?: string;
  /**
   * ISO 8601 UTC: when the compute manager started (M13.1, ADR-125). A new value while the host stays online is recorded as a restart of the manager.
   */
  startedAt?: string;
  load?: HostLoad;
  /**
   * The host's slot table (SPEC 10.4, 17.5; M23.1a, ADR-325): one entry per class it runs, each class once. A manager that sends none (one from before M23.1b) is read as table 1 of SPEC 10.4: one standard slot and one light slot.
   *
   * @minItems 1
   * @maxItems 3
   */
  slots?: [HostSlots] | [HostSlots, HostSlots] | [HostSlots, HostSlots, HostSlots];
  /**
   * The worker image the host runs its jobs on (SPEC 17.5, "a host reports the tag it runs"): the src- tag its updater loaded (ADR-131), or a local image's name. Absent from a manager from before M23.1b.
   */
  imageTag?: string;
}
/**
 * The solver host's load when it checked in (M12.3, ADR-109, ADR-123), kept as host_stats for 14 days. CPU and steal are shares of all the host's CPU time since the previous check-in, from 0 to 1, absent at the manager's first check-in; memory and disk in bytes.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HostLoad".
 */
export interface HostLoad {
  cpu?: number;
  /**
   * CPU time the hypervisor gave to other machines while this one wanted it.
   */
  steal?: number;
  load1: number;
  load5: number;
  load15: number;
  memoryTotalBytes: number;
  memoryAvailableBytes: number;
  /**
   * Of the file system holding Docker's data, where the jobs' scratch volumes are.
   */
  diskTotalBytes: number;
  diskFreeBytes: number;
  /**
   * Containers running on the host, job containers and others.
   */
  containers: number;
}
/**
 * Body of POST /internal/jobs/{id}/stats (M12.3, ADR-109, ADR-123): what the compute manager measured of one try of a job from its container, sent once the container has ended. Memory, CPU and disk come from Docker's container statistics sampled every 5 s, so a peak shorter than that can be missed. The API answers 204, or 404 when the worker has no try of that job still without these statistics.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "ContainerStats".
 */
export interface ContainerStats {
  workerId: WorkerId;
  host: string;
  lane: string;
  /**
   * The id of the worker image the container ran (sha256:...).
   */
  image: string;
  /**
   * The container's exit code; above 128 it was ended by signal exitCode - 128. Null when it never started.
   */
  exitCode: number | null;
  /**
   * Docker stopped the container at its memory limit.
   */
  outOfMemory: boolean;
  /**
   * From the container's start to its end.
   */
  runMs: number;
  /**
   * Statistics samples taken; with none, memory, CPU and disk are left out.
   */
  samples: number;
  peakMemoryBytes?: number;
  /**
   * CPU time the container used over all its CPUs, at the last sample.
   */
  cpuSeconds?: number;
  /**
   * The most CPUs busy between two samples (6 is six CPUs busy).
   */
  cpuPeak?: number;
  /**
   * Bytes the container wrote to block devices, its scratch volume among them, at the last sample.
   */
  diskWrittenBytes?: number;
}
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HostCheckInResponse".
 */
export interface HostCheckInResponse {
  /**
   * Seconds until the next check-in is due.
   */
  intervalSeconds: number;
}
/**
 * Answer of GET /api/jobs/slots (M23.4c, ADR-352), which only the verification and system accounts are given: the slot table of each solver host that has checked in within host_silent_seconds, as its last check-in sent it. It names no host. The host benchmark sizes its models by it (verification/harness/benchmark.py).
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "HostSlotTablesResponse".
 */
export interface HostSlotTablesResponse {
  hosts: {
    /**
     * One entry per class; null when the host's manager sends no table (one from before M23.1b), which the server reads as table 1 of SPEC 10.4.
     */
    slots: HostSlots[] | null;
  }[];
}
/**
 * Answer of GET /internal/worker-image (M12.5, ADR-110, ADR-131): the worker image the solver host should run, a compressed `docker save` archive in R2 that the deploy stored for the API's own commit, or the tag asked for in ?tag= to roll back. The host's image updater downloads it from url, checks its size and SHA-256, and loads it between jobs.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "WorkerImage".
 */
export interface WorkerImage {
  /**
   * The image's tag: src- and 20 hex digits, a hash of the worker/ and packages/spec/ source it was built from.
   */
  tag: string;
  /**
   * The archive's size.
   */
  bytes: number;
  /**
   * The archive's SHA-256, in hex, as the deploy recorded it.
   */
  sha256: string;
  /**
   * Where to download the archive: a presigned R2 URL in production, valid for urlSeconds, else the API's own pass-through route, which needs the worker token.
   */
  url: string;
  urlSeconds?: number;
}
/**
 * What the worker measured of a job (ADR-033): billableMs is the wall-clock time from the start to the end of the job's handler on the machine, in whole milliseconds. Queue time and the worker's start-up are outside it. Sent for every job; the API charges only metered job types.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "Metering".
 */
export interface Metering {
  billableMs: number;
  /**
   * The largest resident memory of the job's solver the worker measured, or the job container's memory limit when the kernel stopped it there (M12.2, ADR-108). Absent where it was not measured.
   */
  peakMemoryBytes?: number;
}
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "CompleteSucceeded".
 */
export interface CompleteSucceeded {
  workerId: WorkerId;
  status: "succeeded";
  metering: Metering;
  /**
   * Job-type specific summary, stored as given.
   */
  result?: {};
}
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "CompleteFailed".
 */
export interface CompleteFailed {
  workerId: WorkerId;
  status: "failed";
  metering: Metering;
  failureCategory: FailureCategory;
  failureCause: string;
  /**
   * What went wrong and what to do about it, in plain language for the job's owner.
   */
  failureMessage?: string;
  failureEvidence?: FailureEvidence1;
}
/**
 * For a mesh job (M20.9d, ADR-304): what stopped it, by entity, with what to try. An API from before refuses the field; the worker then reports the failure again without it.
 */
export interface FailureEvidence1 {
  situation: FailureSituation;
  bodies: number[];
  faces: number[];
  edges: number[];
  /**
   * Where the mesher stopped, x, y and z in metres, when it says (elements that came out flat).
   *
   * @minItems 3
   * @maxItems 3
   */
  point?: [number, number, number];
  /**
   * For a crash: the step the job was in when it stopped, in words.
   */
  step?: string;
  actions: FailureAction[];
}
/**
 * The worker ended the job because a heartbeat told it to (cancel or stop, M8.2): it reports the time it used. The API records the job as cancelled or stopped at its limit, as it asked, and charges the time (DECISIONS "Failed runs").
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "CompleteStopped".
 */
export interface CompleteStopped {
  workerId: WorkerId;
  status: "stopped";
  metering: Metering;
}
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "CompletedJob".
 */
export interface CompletedJob {
  id: string;
  type: JobType;
  targetId: string | null;
  status: JobStatus;
}
/**
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "CompleteResponse".
 */
export interface CompleteResponse {
  job: CompletedJob;
}
/**
 * Body of POST /api/jobs. Only a noop job is queued directly; later job types are created by the routes for the records they work on.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "CreateJobRequest".
 */
export interface CreateJobRequest {
  type: "noop";
}
/**
 * A job as its owner sees it. Timestamps are ISO 8601 UTC strings.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "JobView".
 */
export interface JobView {
  id: string;
  type: JobType;
  targetId: string | null;
  status: JobStatus;
  stage: string | null;
  failureCategory: FailureCategory | null;
  failureCause: string | null;
  failureMessage: string | null;
  failureEvidence?: FailureEvidence2;
  createdAt: string;
  claimedAt: string | null;
  finishedAt: string | null;
  /**
   * The versions of the worker that claimed the job, as its claim named them (ADR-032); null before a claim, or when the claim named none. The examples loader reads a no-op job's to learn what the server's workers run now (M24.9, ADR-338). Absent from a server from before M24.9.
   */
  software?: WorkerSoftware | null;
  /**
   * How far a solve of several steps has got while it runs (M23.2c, ADR-374): steps finished of steps, as the worker last reported them; null for a job that is not running, a run of one step, and before the solver has said. Absent from a server from before M23.2c.
   */
  progress?: JobProgress1 | null;
}
/**
 * What stopped a failed mesh job, by entity (M20.9d, ADR-304); absent for any other job, and for one that failed without it.
 */
export interface FailureEvidence2 {
  situation: FailureSituation;
  bodies: number[];
  faces: number[];
  edges: number[];
  /**
   * Where the mesher stopped, x, y and z in metres, when it says (elements that came out flat).
   *
   * @minItems 3
   * @maxItems 3
   */
  point?: [number, number, number];
  /**
   * For a crash: the step the job was in when it stopped, in words.
   */
  step?: string;
  actions: FailureAction[];
}
/**
 * Answer to POST /api/jobs (HTTP 201) and GET /api/jobs/{id}.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "JobResponse".
 */
export interface JobResponse {
  job: JobView;
  wait?: JobWait;
}
/**
 * How a job that has not finished is getting on (M11.2, ADR-112). Sent as `wait` with the answers the screens poll while a job works on what they show: GET /api/jobs/{id}, /api/geometries/{id}, /api/simulations/{id}/mesh, /api/runs/{id} and /api/runs/{id}/report, and with those that start or cancel an import or a mesh (M24.36). Left out once the job has finished.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "JobWait".
 */
export interface JobWait {
  status: JobStatus;
  /**
   * While the job is queued, its place among the queued jobs of its machine size, counting every user's jobs: 1 is next. Null once a worker has claimed it.
   */
  queuePosition: number | null;
  /**
   * True on the live site while the job is queued and no machine of its size is running, or one is being started (ADR-103). Always false locally, where the worker is always there.
   */
  machineStarting: boolean;
  /**
   * Seconds after which asking again is worth it. The browser waits at least this long, and never more than 30 s.
   */
  retryAfter: number;
  /**
   * The lane the job is queued in (M23.2a, ADR-368). Absent from a server from before it.
   */
  lane?: "quick" | "standard" | "light";
  /**
   * While a run is queued, the seconds until it is expected to start (SPEC 10.6; M23.2a, ADR-368): the estimated solve time still ahead of it in the slots its lane runs in (the runs started there and the runs queued before it), shared among those slots, whole seconds rounded up; 0 when nothing is ahead. Absent once it has been taken, and for a job that is not a run.
   */
  expectedStartSeconds?: number;
  /**
   * True while a run is queued and no slot of the hosts checking in holds its estimated memory, by the rule the claim's idle-capacity check uses (M24.24, ADR-383): the run may wait until a host with a slot that holds it checks in, though a scheduler that does not weigh memory may still give it to a smaller slot. expectedStartSeconds is then absent. Absent otherwise, and from a server from before it.
   */
  noSlotHolds?: true;
  /**
   * True once the job's owner asked to cancel it while a worker has it, until the worker stops at its next check-in, within a few seconds (M24.36, ADR-404). Absent otherwise, and from a server from before it.
   */
  cancelling?: true;
}
/**
 * A prepare job as its owner sees it (M20.3c): the answer to POST /api/geometries/{id}/preparations and /preparations/preview (HTTP 201) and to GET /api/geometries/{id}/prepare-jobs/{jobId}. result is the job's PrepareResult (prep-recipe.schema.json) once it has succeeded, and null before; preparationId names the preparation an applied recipe made, once it is made, and is null for a preview.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "PrepareJobResponse".
 */
export interface PrepareJobResponse {
  job: JobView;
  wait?: JobWait;
  preview: boolean;
  result: {} | null;
  preparationId: string | null;
}
/**
 * Answer to GET /api/jobs: the signed-in user's most recent jobs, newest first.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "JobListResponse".
 */
export interface JobListResponse {
  jobs: JobView[];
}
/**
 * Body of GET /api/load (M18.3, SPEC 17.14 `Scheduler.load`, 17.15 `load`): how busy this server's solver is, for the load indicator beside Run that a server may switch on. Needs no sign-in; an answer is kept for 5 s. This repository's own answer counts the queue and estimates no wait.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "LoadResponse".
 */
export interface LoadResponse {
  /**
   * idle: nothing waiting or running; busy: work is waiting or running; full: the queue holds as many waiting jobs as it takes; offline: no solver host is there to start work.
   */
  state: "idle" | "busy" | "full" | "offline";
  /**
   * The expected wait before a new job of a lane starts, for each lane where the server knows one (the lanes of M23.2a, ADR-368).
   */
  waitSeconds: {
    quick?: number;
    standard?: number;
    light?: number;
  };
}
/**
 * A job of one project for the workbench's job status strip (M15.1, ADR-115): the import of one of its geometries, a mesh of one of them, or a run or report of one of its simulations. Timestamps are ISO 8601 UTC strings.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "ProjectJob".
 */
export interface ProjectJob {
  id: string;
  type: JobType;
  status: JobStatus;
  stage: string | null;
  /**
   * What the job works on, in words: the geometry's file name for an import or a mesh, the simulation's name and the run's number for a run or a report.
   */
  label: string;
  /**
   * The geometry an import or a mesh works on, or the simulation's geometry for a run or a report.
   */
  geometryId: string | null;
  /**
   * The simulation of a run or a report; null for an import or a mesh.
   */
  simulationId: string | null;
  /**
   * The run a solve or report job works on; null otherwise.
   */
  runId: string | null;
  /**
   * The mesh a mesh job makes (M20.9d); absent for any other job.
   */
  meshId?: string;
  failureMessage: string | null;
  failureEvidence?: FailureEvidence3;
  createdAt: string;
  finishedAt: string | null;
  wait?: JobWait;
}
/**
 * What stopped a failed mesh job, by entity (M20.9d, ADR-304); absent for any other job, and for one that failed without it.
 */
export interface FailureEvidence3 {
  situation: FailureSituation;
  bodies: number[];
  faces: number[];
  edges: number[];
  /**
   * Where the mesher stopped, x, y and z in metres, when it says (elements that came out flat).
   *
   * @minItems 3
   * @maxItems 3
   */
  point?: [number, number, number];
  /**
   * For a crash: the step the job was in when it stopped, in words.
   */
  step?: string;
  actions: FailureAction[];
}
/**
 * Answer to GET /api/projects/{id}/jobs: the project's unfinished jobs and at most 10 that finished in the last 24 hours, newest first.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "ProjectJobListResponse".
 */
export interface ProjectJobListResponse {
  jobs: ProjectJob[];
}
/**
 * Body of any 4xx or 5xx answer: what is wrong and what to do about it.
 *
 * This interface was referenced by `Jobs`'s JSON-Schema
 * via the `definition` "ErrorResponse".
 */
export interface ErrorResponse {
  error: string;
  /**
   * When trying again can work (UTC, ISO 8601), on a refusal by a server's own rule that says so (M18.2, SPEC 17.14); the same moment as the Retry-After header.
   */
  retryAt?: string;
  /**
   * On a run refused for Warnings not acknowledged (HTTP 409; M21.8, ADR-310): each Warning's id, which CreateRunRequest.acknowledgeWarnings names, and its words.
   */
  warnings?: {
    id: string;
    message: string;
  }[];
}

export const JobTypeValues = ["noop", "import", "prepare", "mesh", "solve", "report"] as const satisfies readonly JobType[];
export const validateJobType = validator<JobType>(schema, "JobType");
export const JobStatusValues = ["queued", "claimed", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"] as const satisfies readonly JobStatus[];
export const validateJobStatus = validator<JobStatus>(schema, "JobStatus");
export const FailureCategoryValues = ["user_fault", "platform_fault"] as const satisfies readonly FailureCategory[];
export const validateFailureCategory = validator<FailureCategory>(schema, "FailureCategory");
export const FailureSituationValues = ["size", "sweep", "small_features", "crossing", "crash", "quality", "volume", "settings", "folded"] as const satisfies readonly FailureSituation[];
export const validateFailureSituation = validator<FailureSituation>(schema, "FailureSituation");
export const FailureActionValues = ["mesh_size", "curvature", "order", "algorithm", "local_size", "region", "merge_faces", "collapse_edges", "defeature", "split", "suppress", "tetrahedra", "source", "fix_interferences", "retry", "report"] as const satisfies readonly FailureAction[];
export const validateFailureAction = validator<FailureAction>(schema, "FailureAction");
export const validateFailureEvidence = validator<FailureEvidence>(schema, "FailureEvidence");
export const HeartbeatActionValues = ["continue", "cancel", "stop"] as const satisfies readonly HeartbeatAction[];
export const validateHeartbeatAction = validator<HeartbeatAction>(schema, "HeartbeatAction");
export const validateWorkerId = validator<WorkerId>(schema, "WorkerId");
export const validateTransfer = validator<Transfer>(schema, "Transfer");
export const validateClaimedJob = validator<ClaimedJob>(schema, "ClaimedJob");
export const validateWorkerSoftware = validator<WorkerSoftware>(schema, "WorkerSoftware");
export const validateClaimRequest = validator<ClaimRequest>(schema, "ClaimRequest");
export const SlotClassValues = ["standard", "quick", "light"] as const satisfies readonly SlotClass[];
export const validateSlotClass = validator<SlotClass>(schema, "SlotClass");
export const LaneValues = ["quick", "standard", "light"] as const satisfies readonly Lane[];
export const validateLane = validator<Lane>(schema, "Lane");
export const validateHostSlots = validator<HostSlots>(schema, "HostSlots");
export const validateClaimResponse = validator<ClaimResponse>(schema, "ClaimResponse");
export const validateHeartbeatRequest = validator<HeartbeatRequest>(schema, "HeartbeatRequest");
export const validateJobProgress = validator<JobProgress>(schema, "JobProgress");
export const validateHeartbeatResponse = validator<HeartbeatResponse>(schema, "HeartbeatResponse");
export const validateHostCheckIn = validator<HostCheckIn>(schema, "HostCheckIn");
export const validateHostLoad = validator<HostLoad>(schema, "HostLoad");
export const validateContainerStats = validator<ContainerStats>(schema, "ContainerStats");
export const validateHostCheckInResponse = validator<HostCheckInResponse>(schema, "HostCheckInResponse");
export const validateHostSlotTablesResponse = validator<HostSlotTablesResponse>(schema, "HostSlotTablesResponse");
export const validateWorkerImage = validator<WorkerImage>(schema, "WorkerImage");
export const validateMetering = validator<Metering>(schema, "Metering");
export const validateCompleteSucceeded = validator<CompleteSucceeded>(schema, "CompleteSucceeded");
export const validateCompleteFailed = validator<CompleteFailed>(schema, "CompleteFailed");
export const validateCompleteStopped = validator<CompleteStopped>(schema, "CompleteStopped");
export const validateCompleteRequest = validator<CompleteRequest>(schema, "CompleteRequest");
export const validateCompletedJob = validator<CompletedJob>(schema, "CompletedJob");
export const validateCompleteResponse = validator<CompleteResponse>(schema, "CompleteResponse");
export const validateCreateJobRequest = validator<CreateJobRequest>(schema, "CreateJobRequest");
export const validateJobView = validator<JobView>(schema, "JobView");
export const validateJobResponse = validator<JobResponse>(schema, "JobResponse");
export const validatePrepareJobResponse = validator<PrepareJobResponse>(schema, "PrepareJobResponse");
export const validateJobListResponse = validator<JobListResponse>(schema, "JobListResponse");
export const validateLoadResponse = validator<LoadResponse>(schema, "LoadResponse");
export const validateJobWait = validator<JobWait>(schema, "JobWait");
export const validateProjectJob = validator<ProjectJob>(schema, "ProjectJob");
export const validateProjectJobListResponse = validator<ProjectJobListResponse>(schema, "ProjectJobListResponse");
export const validateErrorResponse = validator<ErrorResponse>(schema, "ErrorResponse");
