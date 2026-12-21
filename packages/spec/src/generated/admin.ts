// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/admin.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/admin.schema.json";
import { validator } from "../validate";

/**
 * Why an admin acts (M19.9, SPEC 16.1 item 2, ADR-186 item 5), stored with the action's audit event. Demanded for cancel, re-queue, reclassify (ADR-189), a grant of solver time (ADR-191), allowlist changes and an account's deletion asked for or taken back (ADR-299); taken and not demanded for a settings change and the pause switch. When given it holds some text.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminReason".
 */
export type AdminReason = string;

/**
 * Wire shapes of the admin routes (M10.3, ADR-097): the allowlist of addresses that may sign in with Google, the users, the cloud machine sizes (M10.6) the solver machines started on AWS (M10.7), the statistics (M12.3) the event log (M13.1) the dashboard's overview and jobs (M13.2), and its settings and costs (M13.3). Only a user with the admin role reaches them (M19.9, ADR-186). Each message is a definition under $defs.
 */
export interface Admin {
  [k: string]: unknown;
}
/**
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AllowedEmail".
 */
export interface AllowedEmail {
  /**
   * Lower case.
   */
  email: string;
  /**
   * ISO 8601 UTC.
   */
  addedAt: string;
}
/**
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminUser".
 */
export interface AdminUser {
  id: string;
  name: string;
  /**
   * Null for a seeded local test user without one.
   */
  email: string | null;
  createdAt: string;
  /**
   * When their latest Google session started, or null.
   */
  lastSignIn: string | null;
  /**
   * Seconds their jobs that finished this calendar month (UTC) held a slot, rounded up per job.
   */
  machineSecondsThisMonth: number;
  /**
   * Their jobs that finished this calendar month (UTC), whatever the outcome.
   */
  jobsThisMonth: number;
  /**
   * Of those, the ones that failed, whoever's fault.
   */
  failedJobsThisMonth: number;
  /**
   * True when their address may sign in now: the address ADMIN_EMAIL names, or on the allowlist.
   */
  allowed: boolean;
  /**
   * Their role (M19.9, SPEC 16.1 item 1, ADR-186): an admin reaches this dashboard. No route changes it; ADMIN_EMAIL makes the first admin at that address's sign-in while no user holds the role.
   */
  role: "user" | "admin";
  /**
   * How they sign in (M19.13b, SPEC 16.2 Users, ADR-191): the sign-in library's provider of each account linked to them (google today), password for a seeded local test user, and token for the two accounts the server's own token signs in (the verification account and the system account). Empty for a user who has none of these. Sorted.
   */
  signIn: string[];
  deletion?: AdminUserDeletion;
}
/**
 * Present only when the account's deletion was asked for (M24.4, ADR-278; M24.13, ADR-299), until the sweep has begun it and after.
 */
export interface AdminUserDeletion {
  /**
   * When it was asked for.
   */
  requestedAt: string;
  /**
   * When the grace period of 30 days ends: requestedAt and 30 days.
   */
  deleteAfter: string;
  /**
   * Who asked: the user, from their Profile page, or an admin, from this tab; the event log names which admin, with the reason.
   */
  requestedBy: "user" | "admin";
  /**
   * When the daily sweep began the deletion; null while it may still be cancelled.
   */
  deletedAt: string | null;
}
/**
 * Where an account's deletion stands, on the Users tab (M24.13, ADR-299). Until `deleteAfter` the user may cancel it, and an admin may cancel it when an admin asked for it; the first daily sweep after it begins the deletion (`deletedAt`), which nobody can take back.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminUserDeletion".
 */
export interface AdminUserDeletion1 {
  /**
   * When it was asked for.
   */
  requestedAt: string;
  /**
   * When the grace period of 30 days ends: requestedAt and 30 days.
   */
  deleteAfter: string;
  /**
   * Who asked: the user, from their Profile page, or an admin, from this tab; the event log names which admin, with the reason.
   */
  requestedBy: "user" | "admin";
  /**
   * When the daily sweep began the deletion; null while it may still be cancelled.
   */
  deletedAt: string | null;
}
/**
 * A machine size the live site can run on AWS (M10.6, ADR-099).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "CloudMachineSize".
 */
export interface CloudMachineSize {
  name: string;
  cores: number;
  memoryBytes: number;
  /**
   * Switched on: runs on the live site may choose it.
   */
  enabled: boolean;
  /**
   * The default size, which runs every import, mesh and report job and cannot be switched off.
   */
  default: boolean;
}
/**
 * One solver machine the API asked AWS to start (M10.7, ADR-100).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "MachineStart".
 */
export interface MachineStart {
  /**
   * A machine_sizes name: medium (standard) or large.
   */
  size: string;
  /**
   * ISO 8601 UTC.
   */
  requestedAt: string;
  /**
   * starting: asked for, its worker not seen yet; running: its worker made contact in the last minute; ended: its worker was seen and has stopped; failed: AWS refused it or its worker never made contact.
   */
  state: "starting" | "running" | "ended" | "failed";
  /**
   * Why AWS refused the start, in AWS's words; null otherwise.
   */
  problem: string | null;
}
/**
 * A solver host (M12.4, ADR-120), from its compute manager's check-ins, with its slot table and image tag (M23.1a, ADR-325).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SolverHost".
 */
export interface SolverHost {
  host: string;
  /**
   * True when it checked in within the last host_silent_seconds (120 at first); while no host is online, new jobs are refused (ADR-321 reading 5).
   */
  online: boolean;
  /**
   * ISO 8601 UTC.
   */
  lastSeenAt: string;
  /**
   * ISO 8601 UTC: when this run of check-ins began, after a silence of more than host_silent_seconds or the first ever.
   */
  firstSeenAt: string;
  managerVersion: string | null;
  /**
   * Whole seconds since its last check-in, by the database's clock.
   */
  secondsSinceCheckIn: number;
  /**
   * The slot table its last check-in sent, one entry per class; null when its manager sends none (one from before M23.1b), which the server reads as table 1 of SPEC 10.4: one standard slot and one light slot.
   */
  slots: SolverHostSlots[] | null;
  /**
   * The worker image its last check-in said it runs; null when its manager says none.
   */
  imageTag: string | null;
}
/**
 * One class of a host's slot table as its check-in sent it (HostSlots of jobs.schema.json; SPEC 10.4, M23.1a).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SolverHostSlots".
 */
export interface SolverHostSlots {
  slotClass: "standard" | "quick" | "light";
  count: number;
  cpus: number;
  cpuSets?: string[];
  memoryBytes: number;
  threads: number;
}
/**
 * The live site's solver machines and their monthly cap (M10.7, ADR-100).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SolverMachines".
 */
export interface SolverMachines {
  /**
   * ready: the API can start machines on AWS; not_set_up: it runs on cloud machines but lacks what starting one needs, which problem names; local: jobs run on the local worker and nothing is started.
   */
  launcher: "ready" | "not_set_up" | "local";
  problem: string | null;
  /**
   * Machine hours used this calendar month (UTC), from each start to its worker's last contact.
   */
  hoursThisMonth: number;
  /**
   * The monthly machine-hours cap; 0 pauses the solver.
   */
  hoursCap: number;
  /**
   * The latest starts, newest first, at most 10.
   */
  starts: MachineStart[];
}
/**
 * Answer to GET /api/admin and to adding or removing an address.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminResponse".
 */
export interface AdminResponse {
  /**
   * The address the API's configuration names (ADMIN_EMAIL), lower case, or empty when none is set. It may always sign in, and it makes the first admin at its sign-in while no user holds the admin role (ADR-186); the role, not this address, decides who is an admin.
   */
  adminEmail: string;
  allowed: AllowedEmail[];
  users: AdminUser[];
  /**
   * Where jobs run: cloud machines started on AWS (MACHINES=cloud), the always-on solver host (MACHINES=vps, M12.4, ADR-120) or the local worker, which simulates every size and ignores the cloud size list.
   */
  machines: "cloud" | "vps" | "local";
  cloudSizes: CloudMachineSize[];
  solverMachines: SolverMachines;
  /**
   * The solver host that checked in last; null when none ever has.
   */
  solverHost: SolverHost | null;
}
/**
 * One try of a job (M12.3, ADR-109, ADR-123), for support: queue wait, stage times, model size, solver and what its container used. Admin only.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "JobTry".
 */
export interface JobTry {
  jobId: string;
  jobType: "noop" | "import" | "prepare" | "mesh" | "solve" | "report";
  /**
   * The user the job is for; nothing else of their records is shown.
   */
  ownerId: string;
  /**
   * The geometry, mesh or run the job works on: a run id for a solve job.
   */
  targetId: string | null;
  /**
   * 1 for the first try; a job re-queued after a platform fault (M12.2) is tried again under the same id.
   */
  attempt: number;
  workerId: string;
  /**
   * The solver host, from the compute manager's statistics; null from any other worker.
   */
  host: string | null;
  lane: string | null;
  /**
   * The worker image id the container ran.
   */
  image: string | null;
  /**
   * ISO 8601 UTC: when this try began to wait: the job's creation, or the end of its previous try.
   */
  queuedAt: string;
  claimedAt: string;
  /**
   * Null while the try runs.
   */
  endedAt: string | null;
  queueWaitMs: number;
  /**
   * Milliseconds in each stage the worker reported, as seen by its heartbeats every 5 s; "starting" is from the claim to the first heartbeat.
   */
  stageMs: {
    [k: string]: number;
  };
  /**
   * The stage the try was in when it ended, or is in now.
   */
  lastStage: string | null;
  /**
   * How the try ended; null while it runs.
   */
  status: "succeeded" | "failed" | "cancelled" | "stopped_at_limit" | null;
  failureCategory: "user_fault" | "platform_fault" | null;
  failureCause: string | null;
  /**
   * Of the mesh made (mesh job) or solved on (solve job).
   */
  nodes: number | null;
  elements: number | null;
  /**
   * Unknowns of the solve: three per node for a structural run, one for a thermal one.
   */
  dofs: number | null;
  solver: string | null;
  analysis: string | null;
  exitCode: number | null;
  /**
   * exitCode - 128 when the container was ended by a signal (9: killed).
   */
  signal: number | null;
  outOfMemory: boolean | null;
  /**
   * The container's run time.
   */
  runMs: number | null;
  peakMemoryBytes: number | null;
  cpuSeconds: number | null;
  /**
   * cpuSeconds over runMs, in CPUs.
   */
  cpuAverage: number | null;
  cpuPeak: number | null;
  diskWrittenBytes: number | null;
  /**
   * The class of the slot that claimed the try (SPEC 17.8; M23.1a, ADR-325): the class the claim named, else standard for a solve and light for any other job, as table 1 reads a claim that names none. Null for tries from before M23.1a.
   */
  slotClass: "standard" | "quick" | "light" | null;
  /**
   * Elements per type of the mesh made (mesh job: C3D4, C3D10, C3D20) or solved on (solve job: as the solver input writes them, C3D20R or C3D20 by the setup's integration scheme). Null for any other job, a failed mesh job, and tries from before M23.1a.
   */
  elementTypes: {
    [k: string]: number;
  } | null;
  /**
   * The solver threads a solve ran on: the run's own count for PaStiX where its parameters carry one, else 1. Null for any other job and tries from before M23.1a.
   */
  threads: number | null;
  /**
   * A run's estimated time (its RunEstimate); null for any other job.
   */
  estimateSeconds: number | null;
  /**
   * A run's estimated peak memory; null for any other job.
   */
  estimateMemoryBytes: number | null;
  /**
   * The version of estimator.json that made the run's estimate; null for any other job.
   */
  estimatorVersion: number | null;
}
/**
 * Answer of GET /api/admin/stats/jobs: tries newest first, of one job (?job=), of the jobs of one record such as a run (?target=), or of all jobs (?before= pages on).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "JobTriesResponse".
 */
export interface JobTriesResponse {
  tries: JobTry[];
}
/**
 * The solver host's load at one check-in (M12.3, ADR-109): shares from 0 to 1, bytes.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "HostLoadSample".
 */
export interface HostLoadSample {
  host: string;
  /**
   * ISO 8601 UTC.
   */
  at: string;
  cpu: number | null;
  steal: number | null;
  load1: number;
  load5: number;
  load15: number;
  memoryTotalBytes: number;
  memoryAvailableBytes: number;
  diskTotalBytes: number;
  diskFreeBytes: number;
  containers: number;
}
/**
 * Answer of GET /api/admin/stats/host: the host's load samples since ?since= (default the last hour), oldest first, kept 14 days.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "HostLoadResponse".
 */
export interface HostLoadResponse {
  samples: HostLoadSample[];
}
/**
 * One entry of the event log (M13.1, ADR-113, ADR-125): what happened, to whom and how serious it is. For support: ids and plain words, never a project's name, model or results.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminEvent".
 */
export interface AdminEvent {
  id: number;
  /**
   * ISO 8601 UTC.
   */
  at: string;
  /**
   * sign_in and sign_in_refused: a sign-in, or one refused (Google, a local password or the verification token); job_failed: a job ended failed, through the user's setup (info) or a fault in ClearFEA (error); job_retried: a machine fault ended a try and the job was queued again; host_online and host_offline: the solver host checked in after a silence (or for the first time), or has been silent for 120 s; manager_started: its compute manager restarted while the host stayed online; admin_action: the admin changed something; example_not_stored: a load of an example or verification case by the examples loader did not meet all its checks, so its earlier stored run stays (M24.9, ADR-338).
   */
  kind:
    | "sign_in"
    | "sign_in_refused"
    | "job_failed"
    | "job_retried"
    | "host_online"
    | "host_offline"
    | "manager_started"
    | "admin_action"
    | "example_not_stored";
  level: "info" | "warning" | "error";
  /**
   * The user it is about: who signed in, whose job it was, the admin who acted.
   */
  userId: string | null;
  jobId: string | null;
  host: string | null;
  /**
   * One line in plain words.
   */
  message: string;
  /**
   * The particulars as named values, such as the failure cause, the try, or the address refused.
   */
  detail: {} | null;
}
/**
 * Answer of GET /api/admin/events: events newest first, filtered by ?kind=, ?level=, ?user=, ?since= and ?before= (times), at most ?limit= (up to 500).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "EventsResponse".
 */
export interface EventsResponse {
  events: AdminEvent[];
}
/**
 * A job of any user as the dashboard's Overview and Jobs and runs tabs show it (M13.2, ADR-113, ADR-127): its state, tries and failure, for support. Ids and an address, never a project's name, model or results.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminJob".
 */
export interface AdminJob {
  id: string;
  type: "noop" | "import" | "prepare" | "mesh" | "solve" | "report";
  /**
   * The lane it is queued in (SPEC 10.4; M23.2a, ADR-368): a run in the quick or the standard lane by its estimate, every other job in the light lane; a run queued before M23.2a in the standard lane.
   */
  lane: "quick" | "standard" | "light";
  status: "queued" | "claimed" | "running" | "succeeded" | "failed" | "cancelled" | "stopped_at_limit";
  /**
   * The stage its worker reported last.
   */
  stage: string | null;
  ownerId: string;
  /**
   * The owner's address; null for a local test user without one.
   */
  ownerEmail: string | null;
  /**
   * The geometry, mesh or run the job works on: a run id for a solve job.
   */
  targetId: string | null;
  attempt: number;
  machineSize: string | null;
  /**
   * The worker id holding it, or that last held it.
   */
  claimedBy: string | null;
  /**
   * How its owner or its stop limit asked it to end, while it still runs.
   */
  stopRequested: "cancelled" | "stopped_at_limit" | null;
  /**
   * ISO 8601 UTC.
   */
  createdAt: string;
  claimedAt: string | null;
  heartbeatAt: string | null;
  finishedAt: string | null;
  failureCategory: "user_fault" | "platform_fault" | null;
  failureCause: string | null;
  /**
   * What its owner was told, for support.
   */
  failureMessage: string | null;
  peakMemoryBytes: number | null;
  billedSeconds: number | null;
  /**
   * Its place among the queued jobs of its lane, oldest first; null unless queued.
   */
  queuePosition: number | null;
  /**
   * When an admin reclassified this job's failure as a fault in ClearFEA (M19.13a, SPEC 10.7, ADR-189): the return entry that gave its solver time back. failureCategory stays as the worker reported it. Null when it was never reclassified.
   */
  reclassified: AdminReclassified | null;
}
/**
 * A reclassified failure, from its return entry on the ledger (ADR-168 item 1, ADR-189): when, the reason stated (which the job's owner reads on the run), the seconds returned, and the admin who did it.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminReclassified".
 */
export interface AdminReclassified {
  /**
   * ISO 8601 UTC.
   */
  at: string;
  reason: string;
  /**
   * Exactly the seconds the job's use entry counted.
   */
  seconds: number;
  byId: string;
  byEmail: string | null;
}
/**
 * Answer of GET /api/admin/jobs: jobs newest first, filtered by ?status=, ?type=, ?user= and ?before= (a creation time, to page on), at most ?limit= (up to 500).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminJobsResponse".
 */
export interface AdminJobsResponse {
  jobs: AdminJob[];
}
/**
 * Answer of POST /api/admin/jobs/{id}/cancel, /requeue and /reclassify: the job as it is now.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminJobResponse".
 */
export interface AdminJobResponse {
  job: AdminJob;
}
/**
 * Answer of GET /api/admin/jobs/{id}/log?after={n}: the job's log written after chunk n, the n to ask with next time, and whether more chunks are already written.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminJobLogResponse".
 */
export interface AdminJobLogResponse {
  text: string;
  next: number;
  more: boolean;
}
/**
 * One lane (SPEC 10.4; M23.2a, ADR-368): the jobs running in it and the jobs waiting for it, oldest first.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminLane".
 */
export interface AdminLane {
  lane: "quick" | "standard" | "light";
  /**
   * Claimed or running.
   */
  running: AdminJob[];
  queued: AdminJob[];
}
/**
 * Something the admin should act on, shown on the dashboard only (Shubham, 2026-10-22).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminAlert".
 */
export interface AdminAlert {
  kind: "no_host" | "host_offline" | "queue_paused" | "disk_low" | "out_of_memory" | "platform_failures";
  level: "warning" | "error";
  /**
   * What is wrong and what to do, in plain words.
   */
  message: string;
}
/**
 * Answer of GET /api/admin/overview and PUT /api/admin/queue-paused: the solver hosts and the latest load of the one that checked in last, the lanes and their queues, whether the queue is paused, and the alerts.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "OverviewResponse".
 */
export interface OverviewResponse {
  machines: "cloud" | "vps" | "local";
  /**
   * True while the admin has paused the queue: no job starts, running jobs finish, new jobs still queue.
   */
  paused: boolean;
  /**
   * When the admin paused it, ISO 8601 UTC; null while it runs.
   */
  pausedAt: string | null;
  /**
   * The solver host that checked in last; null when none ever has.
   */
  host: SolverHost | null;
  /**
   * Every host that has checked in, the one that checked in last first (M23.1a, ADR-325): each with its slot table, image tag and the seconds since its check-in.
   */
  hosts: SolverHost[];
  /**
   * That host's latest load sample in the last 10 minutes, or null.
   */
  load: HostLoadSample | null;
  /**
   * The quick lane, the standard lane, then the light lane.
   */
  lanes: AdminLane[];
  alerts: AdminAlert[];
  /**
   * People who signed in or queued a job since 00:00 UTC today (M19.13b, SPEC 16.2 Overview, ADR-191). The verification account and the system account are not counted.
   */
  activeUsersToday: number;
}
/**
 * Body of POST /api/admin/jobs/{id}/cancel, /requeue and /reclassify: the reason, which is demanded (ADR-186 item 5, ADR-189).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "JobActionRequest".
 */
export interface JobActionRequest {
  reason: AdminReason;
}
/**
 * Body of POST /api/admin/users/{id}/grant (M19.13b, SPEC 15.7 item 5, 16.2 Users, ADR-191): whole seconds of solver time given to the user through grantSeconds, with the reason, which is demanded (ADR-186 item 5). Answered with the AdminResponse.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "GrantTimeRequest".
 */
export interface GrantTimeRequest {
  /**
   * Whole seconds, from 1 s to 1000 h.
   */
  seconds: number;
  reason: AdminReason;
}
/**
 * What one user's space keeps in file storage, measured from the files.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminStorageUser".
 */
export interface AdminStorageUser {
  userId: string;
  bytes: number;
  files: number;
}
/**
 * Answer to GET /api/admin/storage (M19.13b, SPEC 16.2 Users, ADR-191): each user's storage, measured now from the files under each personal space, as the user's own Storage page measures it. Users with no file are left out. complete is false when the server stopped listing after its most pages, so the figures are lower bounds.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminStorageResponse".
 */
export interface AdminStorageResponse {
  measuredAt: string;
  complete: boolean;
  users: AdminStorageUser[];
}
/**
 * Body of POST /api/admin/users/{id}/deletion (M24.13, SPEC 14.5, 16.1 item 2, ADR-299): an admin sets another user's account to be deleted in the user's place, for a person who asked the server's operator and cannot sign in to ask themselves. The same deletion as the user's own request: 30 days held to reading, which the user may cancel, then the daily sweep. `confirm` is the address the account signs in with (its login for a local test user), typed again, so that no stray request deletes an account; the reason is demanded (ADR-186 item 5). Answered with the AdminResponse.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminAccountDeletionRequest".
 */
export interface AdminAccountDeletionRequest {
  confirm: string;
  reason: AdminReason;
}
/**
 * Body of DELETE /api/admin/users/{id}/deletion (M24.13, ADR-299): an admin takes back a deletion an admin asked for, before the sweep begins it, never one the user asked for themselves; the reason is demanded (ADR-186 item 5). Answered with the AdminResponse.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminDeletionCancelRequest".
 */
export interface AdminDeletionCancelRequest {
  reason: AdminReason;
}
/**
 * Body of DELETE /api/admin/allowed/{email}: the reason, which is demanded (ADR-186 item 5).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "RemoveAllowedRequest".
 */
export interface RemoveAllowedRequest {
  reason: AdminReason;
}
/**
 * Body of PUT /api/admin/queue-paused; a reason is taken and not demanded (ADR-186 item 5).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SetQueuePausedRequest".
 */
export interface SetQueuePausedRequest {
  paused: boolean;
  reason?: AdminReason;
}
/**
 * Body of PUT /api/admin/machine-sizes/{name}; a reason is taken and not demanded (ADR-186 item 5).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SwitchCloudSizeRequest".
 */
export interface SwitchCloudSizeRequest {
  enabled: boolean;
  reason?: AdminReason;
}
/**
 * Body of PUT /api/admin/machine-hours-cap; a reason is taken and not demanded (ADR-186 item 5).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SetMachineHoursCapRequest".
 */
export interface SetMachineHoursCapRequest {
  /**
   * Machine hours per calendar month (UTC); 744 is one machine for a whole month.
   */
  hours: number;
  reason?: AdminReason;
}
/**
 * Body of POST /api/admin/allowed: the address and the reason, which is demanded (ADR-186 item 5).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AddAllowedRequest".
 */
export interface AddAllowedRequest {
  email: string;
  reason: AdminReason;
}
/**
 * One setting the admin may change on the Settings tab (M13.3, ADR-128). The stored value is a whole number; the dashboard shows it divided by scale, in unit.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "AdminSetting".
 */
export interface AdminSetting {
  /**
   * The row of the settings table.
   */
  name: string;
  group: "accounts" | "queue" | "storage" | "machines" | "costs" | "alerts";
  label: string;
  /**
   * What it does, in plain words.
   */
  description: string;
  /**
   * The unit it is shown in, such as GiB, days or USD.
   */
  unit: string;
  /**
   * Stored units per shown unit, such as 1073741824 bytes per GiB.
   */
  scale: number;
  /**
   * The smallest stored value allowed.
   */
  min: number;
  /**
   * The largest stored value allowed.
   */
  max: number;
  /**
   * The stored value now.
   */
  value: number;
}
/**
 * Answer of GET /api/admin/settings and PUT /api/admin/settings/{name}.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SettingsResponse".
 */
export interface SettingsResponse {
  settings: AdminSetting[];
}
/**
 * Body of PUT /api/admin/settings/{name}: the new stored value, which must be a whole number from the setting's min to its max; a reason is taken and not demanded (ADR-186 item 5).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "SetSettingRequest".
 */
export interface SetSettingRequest {
  value: number;
  reason?: AdminReason;
}
/**
 * One user's usage in the month.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "CostsUser".
 */
export interface CostsUser {
  userId: string;
  name: string;
  email: string | null;
  /**
   * Jobs that finished in the month.
   */
  jobs: number;
  /**
   * Solve jobs that finished in the month.
   */
  solveRuns: number;
  /**
   * Seconds their jobs held a slot, rounded up per job, whether or not they counted.
   */
  machineSeconds: number;
  /**
   * Solver time counted as use in the month (ADR-169): ledger uses less returns written in it.
   */
  usedSeconds: number;
}
/**
 * One job type's usage in the month.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "CostsJobType".
 */
export interface CostsJobType {
  type: "noop" | "import" | "prepare" | "mesh" | "solve" | "report";
  /**
   * Jobs that finished in the month.
   */
  jobs: number;
  /**
   * Seconds their jobs held a slot, rounded up per job, whether or not they counted.
   */
  machineSeconds: number;
  /**
   * Solver time counted as use in the month (ADR-169): ledger uses less returns written in it.
   */
  usedSeconds: number;
}
/**
 * The month's usage over all users.
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "CostsTotals".
 */
export interface CostsTotals {
  /**
   * Jobs that finished in the month.
   */
  jobs: number;
  /**
   * Solve jobs that finished in the month.
   */
  solveRuns: number;
  /**
   * Seconds their jobs held a slot, rounded up per job, whether or not they counted.
   */
  machineSeconds: number;
  /**
   * Solver time counted as use in the month (ADR-169): ledger uses less returns written in it.
   */
  usedSeconds: number;
}
/**
 * Answer of GET /api/admin/costs?month=YYYY-MM (M13.3, ADR-128): one calendar month's (UTC) usage by user and by job type, and the server's monthly hosting amounts from the settings, a note for whoever runs it (ADR-169).
 *
 * This interface was referenced by `Admin`'s JSON-Schema
 * via the `definition` "CostsResponse".
 */
export interface CostsResponse {
  month: string;
  /**
   * The solver host a month, in US cents (setting solver_host_monthly_cents).
   */
  solverHostCents: number;
  /**
   * The platform a month, in US cents (setting platform_monthly_cents).
   */
  platformCents: number;
  totals: CostsTotals;
  /**
   * Users with any job or ledger entry in the month, the most machine time first.
   */
  byUser: CostsUser[];
  /**
   * Job types with any job in the month, the most machine time first.
   */
  byType: CostsJobType[];
}

export const validateAllowedEmail = validator<AllowedEmail>(schema, "AllowedEmail");
export const validateAdminUser = validator<AdminUser>(schema, "AdminUser");
export const validateAdminUserDeletion = validator<AdminUserDeletion>(schema, "AdminUserDeletion");
export const validateCloudMachineSize = validator<CloudMachineSize>(schema, "CloudMachineSize");
export const validateMachineStart = validator<MachineStart>(schema, "MachineStart");
export const validateSolverHost = validator<SolverHost>(schema, "SolverHost");
export const validateSolverHostSlots = validator<SolverHostSlots>(schema, "SolverHostSlots");
export const validateSolverMachines = validator<SolverMachines>(schema, "SolverMachines");
export const validateAdminResponse = validator<AdminResponse>(schema, "AdminResponse");
export const validateJobTry = validator<JobTry>(schema, "JobTry");
export const validateJobTriesResponse = validator<JobTriesResponse>(schema, "JobTriesResponse");
export const validateHostLoadSample = validator<HostLoadSample>(schema, "HostLoadSample");
export const validateHostLoadResponse = validator<HostLoadResponse>(schema, "HostLoadResponse");
export const validateAdminEvent = validator<AdminEvent>(schema, "AdminEvent");
export const validateEventsResponse = validator<EventsResponse>(schema, "EventsResponse");
export const validateAdminJob = validator<AdminJob>(schema, "AdminJob");
export const validateAdminReclassified = validator<AdminReclassified>(schema, "AdminReclassified");
export const validateAdminJobsResponse = validator<AdminJobsResponse>(schema, "AdminJobsResponse");
export const validateAdminJobResponse = validator<AdminJobResponse>(schema, "AdminJobResponse");
export const validateAdminJobLogResponse = validator<AdminJobLogResponse>(schema, "AdminJobLogResponse");
export const validateAdminLane = validator<AdminLane>(schema, "AdminLane");
export const validateAdminAlert = validator<AdminAlert>(schema, "AdminAlert");
export const validateOverviewResponse = validator<OverviewResponse>(schema, "OverviewResponse");
export const validateAdminReason = validator<AdminReason>(schema, "AdminReason");
export const validateJobActionRequest = validator<JobActionRequest>(schema, "JobActionRequest");
export const validateGrantTimeRequest = validator<GrantTimeRequest>(schema, "GrantTimeRequest");
export const validateAdminStorageUser = validator<AdminStorageUser>(schema, "AdminStorageUser");
export const validateAdminStorageResponse = validator<AdminStorageResponse>(schema, "AdminStorageResponse");
export const validateAdminAccountDeletionRequest = validator<AdminAccountDeletionRequest>(schema, "AdminAccountDeletionRequest");
export const validateAdminDeletionCancelRequest = validator<AdminDeletionCancelRequest>(schema, "AdminDeletionCancelRequest");
export const validateRemoveAllowedRequest = validator<RemoveAllowedRequest>(schema, "RemoveAllowedRequest");
export const validateSetQueuePausedRequest = validator<SetQueuePausedRequest>(schema, "SetQueuePausedRequest");
export const validateSwitchCloudSizeRequest = validator<SwitchCloudSizeRequest>(schema, "SwitchCloudSizeRequest");
export const validateSetMachineHoursCapRequest = validator<SetMachineHoursCapRequest>(schema, "SetMachineHoursCapRequest");
export const validateAddAllowedRequest = validator<AddAllowedRequest>(schema, "AddAllowedRequest");
export const validateAdminSetting = validator<AdminSetting>(schema, "AdminSetting");
export const validateSettingsResponse = validator<SettingsResponse>(schema, "SettingsResponse");
export const validateSetSettingRequest = validator<SetSettingRequest>(schema, "SetSettingRequest");
export const validateCostsUser = validator<CostsUser>(schema, "CostsUser");
export const validateCostsJobType = validator<CostsJobType>(schema, "CostsJobType");
export const validateCostsTotals = validator<CostsTotals>(schema, "CostsTotals");
export const validateCostsResponse = validator<CostsResponse>(schema, "CostsResponse");
