// SPDX-License-Identifier: AGPL-3.0-or-later
// Configuration values (docs/ARCHITECTURE.md section 4): rows of `settings`, set by migrations and
// changed by the admin on the dashboard's Settings tab (M13.3, ADR-128) or with `wrangler d1 execute`.
// Not user data, so not owner-scoped.

/** The storage rules (M8.6, ADR-086; M23.5, ADR-322). */
export interface StorageSettings {
  /**
   * Bytes each user may store outside the trash (SPEC 15.6): while what they store is at or over
   * it, new uploads and runs are refused (M23.5, ADR-322).
   */
  freeBytes: number;
  /** Days a run's raw solver output is kept after the run ends, unless the run is pinned. */
  retentionDays: number;
  /** Days before its removal that a run's raw output is listed as going soon (M23.5, migration 0064). */
  noticeDays: number;
}

const NAMES = {
  freeBytes: "storage_free_bytes",
  retentionDays: "raw_output_retention_days",
  noticeDays: "raw_output_notice_days",
} as const satisfies Record<keyof StorageSettings, string>;

export async function storageSettings(db: D1Database): Promise<StorageSettings> {
  const { results } = await db
    .prepare(`SELECT name, value FROM settings WHERE name IN (?, ?, ?)`)
    .bind(NAMES.freeBytes, NAMES.retentionDays, NAMES.noticeDays)
    .all<{ name: string; value: number }>();
  const value = (name: string) => {
    const row = results.find((r) => r.name === name);
    if (row === undefined) throw new Error(`The setting ${name} is missing; apply the migrations.`);
    return row.value;
  };
  return {
    freeBytes: value(NAMES.freeBytes),
    retentionDays: value(NAMES.retentionDays),
    noticeDays: value(NAMES.noticeDays),
  };
}

/** SQL for the retention days, for queries that work out when a run's raw output expires. */
export const RETENTION_DAYS_SQL = `(SELECT value FROM settings WHERE name = '${NAMES.retentionDays}')`;

/**
 * Seconds without a heartbeat after which a claimed or running job's worker counts as lost
 * (M8.4): the job is failed as a fault in ClearFEA.
 */
export async function heartbeatTimeoutSeconds(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE name = 'heartbeat_timeout_seconds'")
    .first<{ value: number }>();
  if (row === null) throw new Error("The setting heartbeat_timeout_seconds is missing; apply the migrations.");
  return row.value;
}

/** How solver machines are started on AWS (M10.7, ADR-100). */
export interface MachineSettings {
  /** Machine hours per calendar month (UTC) after which nothing more is started; 0 pauses the solver. */
  hoursCap: number;
  /** Seconds a start may take to produce a worker before it counts as failed. */
  startWaitSeconds: number;
  /** Machines running or starting at once, over all sizes. */
  maxRunning: number;
}

const MACHINE_NAMES = {
  hoursCap: "machine_hours_cap",
  startWaitSeconds: "machine_start_wait_seconds",
  maxRunning: "machine_max_running",
} as const satisfies Record<keyof MachineSettings, string>;

export async function machineSettings(db: D1Database): Promise<MachineSettings> {
  const { results } = await db
    .prepare("SELECT name, value FROM settings WHERE name IN (?, ?, ?)")
    .bind(MACHINE_NAMES.hoursCap, MACHINE_NAMES.startWaitSeconds, MACHINE_NAMES.maxRunning)
    .all<{ name: string; value: number }>();
  const value = (name: string) => {
    const row = results.find((r) => r.name === name);
    if (row === undefined) throw new Error(`The setting ${name} is missing; apply the migrations.`);
    return row.value;
  };
  return {
    hoursCap: value(MACHINE_NAMES.hoursCap),
    startWaitSeconds: value(MACHINE_NAMES.startWaitSeconds),
    maxRunning: value(MACHINE_NAMES.maxRunning),
  };
}

/** Sets the monthly machine-hours cap, from the admin page (DEPLOYMENT.md sections 7.4 and 7.6). */
export async function setMachineHoursCap(db: D1Database, hours: number): Promise<void> {
  await db.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(hours, MACHINE_NAMES.hoursCap).run();
}

/** What one user, and everyone together, may queue (M11.3, ADR-112). */
export interface QueueLimits {
  /** Jobs one user may have waiting in each lane. */
  waitingPerUser: number;
  /** Runs one user may start per calendar day (UTC). */
  runsPerDay: number;
  /** Jobs waiting over all users and lanes. */
  totalCap: number;
}

const QUEUE_NAMES = {
  waitingPerUser: "queue_waiting_per_user",
  runsPerDay: "runs_per_user_per_day",
  totalCap: "queue_total_cap",
} as const satisfies Record<keyof QueueLimits, string>;

export async function queueLimits(db: D1Database): Promise<QueueLimits> {
  const { results } = await db
    .prepare("SELECT name, value FROM settings WHERE name IN (?, ?, ?)")
    .bind(QUEUE_NAMES.waitingPerUser, QUEUE_NAMES.runsPerDay, QUEUE_NAMES.totalCap)
    .all<{ name: string; value: number }>();
  const value = (name: string) => {
    const row = results.find((r) => r.name === name);
    if (row === undefined) throw new Error(`The setting ${name} is missing; apply the migrations.`);
    return row.value;
  };
  return {
    waitingPerUser: value(QUEUE_NAMES.waitingPerUser),
    runsPerDay: value(QUEUE_NAMES.runsPerDay),
    totalCap: value(QUEUE_NAMES.totalCap),
  };
}

/**
 * The lanes of SPEC 10.4 (M23.2a, ADR-368), in seconds of a run's estimated solve time: a run is
 * quick when its estimate is at most `quickAdmit` and it fits a Quick slot's memory, standard when
 * it is at most `standardAdmit` and fits a Standard slot's, and refused otherwise; it is stopped at
 * its lane's stop time at the latest (`quickStop`, `standardStop`).
 */
export interface LaneSettings {
  quickAdmit: number;
  quickStop: number;
  standardAdmit: number;
  standardStop: number;
}

export const LANE_NAMES = {
  quickAdmit: "lane_quick_admit_seconds",
  quickStop: "lane_quick_stop_seconds",
  standardAdmit: "lane_standard_admit_seconds",
  standardStop: "lane_standard_stop_seconds",
} as const satisfies Record<keyof LaneSettings, string>;

export async function laneSettings(db: D1Database): Promise<LaneSettings> {
  const names = Object.values(LANE_NAMES);
  const { results } = await db
    .prepare(`SELECT name, value FROM settings WHERE name IN (${names.map(() => "?").join(", ")})`)
    .bind(...names)
    .all<{ name: string; value: number }>();
  const value = (name: string) => {
    const row = results.find((r) => r.name === name);
    if (row === undefined) throw new Error(`The setting ${name} is missing; apply the migrations.`);
    return row.value;
  };
  return {
    quickAdmit: value(LANE_NAMES.quickAdmit),
    quickStop: value(LANE_NAMES.quickStop),
    standardAdmit: value(LANE_NAMES.standardAdmit),
    standardStop: value(LANE_NAMES.standardStop),
  };
}

/** Days a project or folder stays in the trash before the storage sweep purges it (M14.2, ADR-124). */
export async function trashRetentionDays(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE name = 'trash_retention_days'")
    .first<{ value: number }>();
  if (row === null) throw new Error("The setting trash_retention_days is missing; apply the migrations.");
  return row.value;
}

/**
 * Whether the admin has paused the queue (M13.2, ADR-127): no worker claims a job while it is, so
 * nothing new starts; running jobs finish and new jobs still queue. As SQL for the claim.
 */
export const QUEUE_PAUSED_SQL = "(SELECT value FROM settings WHERE name = 'queue_paused')";

export async function queuePaused(db: D1Database): Promise<boolean> {
  const row = await db.prepare(`SELECT ${QUEUE_PAUSED_SQL} AS value`).first<{ value: number | null }>();
  if (row === null || row.value === null) throw new Error("The setting queue_paused is missing; apply the migrations.");
  return row.value !== 0;
}

/** Pauses or resumes the queue, from the dashboard. Returns false when it already was so. */
export async function setQueuePaused(db: D1Database, paused: boolean): Promise<boolean> {
  const result = await db
    .prepare("UPDATE settings SET value = ? WHERE name = 'queue_paused' AND value != ?")
    .bind(paused ? 1 : 0, paused ? 1 : 0)
    .run();
  return result.meta.changes === 1;
}

/** The groups the dashboard's Settings tab shows the settings in (M13.3, ADR-128). */
export type SettingGroup = "accounts" | "queue" | "storage" | "machines" | "costs" | "alerts";

/**
 * A setting the admin may change on the dashboard: its row name, where and how it is shown, and
 * the stored values allowed. The stored value is a whole number (bytes, seconds, days, cents);
 * it is shown divided by `scale` in `unit`.
 */
export interface SettingDefinition {
  name: string;
  group: SettingGroup;
  label: string;
  description: string;
  unit: string;
  scale: number;
  min: number;
  max: number;
}

const GIB = 2 ** 30;

/**
 * The job types that get their type's time limit when they are claimed (M24.17, ADR-345), each
 * with the row of `settings` that holds it in seconds. A solve has its run's stop limit (M8.3),
 * and a no-op job none.
 */
export const JOB_LIMIT_SETTINGS = {
  import: "import_max_seconds",
  prepare: "prepare_max_seconds",
  mesh: "mesh_max_seconds",
  report: "report_max_seconds",
} as const;

/** The longest a job's time limit may be set: the ceiling of a solve's stop limit (M11.3, ADR-112). */
export const JOB_LIMIT_MAX_SECONDS = 12 * 60 * 60;

/**
 * SQL for the time limit a job of the type in `type` (a column) is claimed with: its type's
 * setting, or `otherwise` (the limit the job has already, a solve's) for a type without one. The
 * names are constants of the code, written into the statement. A row somebody set to 0 with SQL,
 * which the Settings tab refuses and the table takes, reads as 1 s: `jobs.stop_after_seconds`
 * refuses 0, and the claim that wrote it would fail for every job of the type, and for every
 * other job its slot would take after it.
 */
export const jobLimitSql = (type: string, otherwise: string) =>
  `CASE ${type} ${Object.entries(JOB_LIMIT_SETTINGS)
    .map(([jobType, name]) => `WHEN '${jobType}' THEN (SELECT MAX(value, 1) FROM settings WHERE name = '${name}')`)
    .join(" ")} ELSE ${otherwise} END`;

/**
 * Every row of `settings` the dashboard edits, in the order it shows them. `queue_paused` is left
 * out: the Overview's Pause and Resume set it (ADR-127). A new setting goes here with its
 * migration; a test checks that every row is listed.
 */
export const SETTINGS: readonly SettingDefinition[] = [
  {
    name: "queue_waiting_per_user",
    group: "queue",
    label: "Jobs waiting per user and lane",
    description: "One more is refused until one of them starts.",
    unit: "jobs",
    scale: 1,
    min: 1,
    max: 100,
  },
  {
    name: "queue_running_per_user",
    group: "queue",
    label: "Jobs running per user and lane",
    description: "The user's next job waits behind other users' jobs.",
    unit: "jobs",
    scale: 1,
    min: 1,
    max: 10,
  },
  {
    name: "runs_per_user_per_day",
    group: "queue",
    label: "Runs per user per day",
    description: "New runs and runs again alike, per calendar day (UTC).",
    unit: "runs",
    scale: 1,
    min: 1,
    max: 10_000,
  },
  {
    name: "queue_total_cap",
    group: "queue",
    label: "Jobs waiting in all",
    description: "Over all users and lanes; one more is refused until the queue drains.",
    unit: "jobs",
    scale: 1,
    min: 1,
    max: 10_000,
  },
  {
    name: "heartbeat_timeout_seconds",
    group: "queue",
    label: "Silence before a worker counts as lost",
    description:
      "A held job whose worker sends no heartbeat for this long is ended as a fault in ClearFEA, or queued again (ADR-122). Workers send one every 5 s.",
    unit: "s",
    scale: 1,
    min: 30,
    max: 3600,
  },
  {
    name: "host_silent_seconds",
    group: "queue",
    label: "Silence before the solver counts as offline",
    description:
      "Once a solver host has checked in to this server, new imports, meshes, runs and reports are refused while none has checked in for this long; queued work waits. Hosts check in every 30 s. A server no host has checked in to refuses nothing for it.",
    unit: "s",
    scale: 1,
    min: 60,
    max: 3600,
  },
  {
    name: "lane_quick_admit_seconds",
    group: "queue",
    label: "Quick lane: longest estimate",
    description:
      "A run whose estimated solve time is at most this, and whose estimated memory fits the smallest Quick slot the hosts report, goes in the quick lane, which a Quick slot takes and a Standard slot takes when no standard run waits. Runs already queued keep their lane.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "lane_quick_stop_seconds",
    group: "queue",
    label: "Quick lane: stop time",
    description:
      "A quick run is stopped here at the latest; a user may set a lower stop limit, never a higher one. One stopped here although its estimate was inside the lane counts no solver time. Keep it above the longest estimate.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "lane_standard_admit_seconds",
    group: "queue",
    label: "Standard lane: longest estimate",
    description:
      "A run that is not quick goes in the standard lane when its estimated solve time is at most this and its estimated memory fits the largest Standard slot the hosts report; a longer or larger run is refused before it is queued, with the limit and what to change.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "lane_standard_stop_seconds",
    group: "queue",
    label: "Standard lane: stop time",
    description:
      "A standard run is stopped here at the latest, as for the quick lane. Keep it above the longest estimate.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "import_max_seconds",
    group: "queue",
    label: "Time limit of an import",
    description:
      "Counted from the moment a solver host takes the import. At the limit it is stopped and ends as the file's, with words that name the limit, and is not tried again; the compute manager ends whatever of it still goes on a minute later. Jobs already taken keep the limit they were given.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "prepare_max_seconds",
    group: "queue",
    label: "Time limit of a preparation",
    description:
      "As for an import: a preparation or its preview is stopped at the limit and ends as the recipe's, and is not tried again.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "mesh_max_seconds",
    group: "queue",
    label: "Time limit of a mesh",
    description:
      "As for an import: a mesh job is stopped at the limit and ends as the setup's, and is not tried again. The time it used counts as solver time used, as for a run stopped at its stop limit.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "report_max_seconds",
    group: "queue",
    label: "Time limit of a report",
    description:
      "As for an import: a report job is stopped at the limit and is not tried again. The conversion to PDF alone is stopped after 300 s.",
    unit: "s",
    scale: 1,
    min: 1,
    max: JOB_LIMIT_MAX_SECONDS,
  },
  {
    name: "storage_free_bytes",
    group: "storage",
    label: "Storage per user",
    description:
      "While what a user stores outside the trash is at or over this, their new STEP uploads and runs are refused until they free space. The Usage page shows each user what they store against it. 0 refuses every upload and run.",
    unit: "GiB",
    scale: GIB,
    min: 0,
    max: 1024 * GIB,
  },
  {
    name: "raw_output_retention_days",
    group: "storage",
    label: "Days raw solver output is kept",
    description:
      "After a run ends, unless its owner pins it. Lowering it removes older output at the next daily sweep, and it cannot be brought back.",
    unit: "days",
    scale: 1,
    min: 1,
    max: 3650,
  },
  {
    name: "raw_output_notice_days",
    group: "storage",
    label: "Days of notice before raw solver output is removed",
    description:
      "The start page and the Usage page tell each user which of their runs lose their raw solver output within this many days, so that they can pin them first.",
    unit: "days",
    scale: 1,
    min: 1,
    max: 365,
  },
  {
    name: "trash_retention_days",
    group: "storage",
    label: "Days in the trash",
    description:
      "Projects and folders in the trash longer than this are deleted for good, with their files, at the next daily sweep.",
    unit: "days",
    scale: 1,
    min: 1,
    max: 3650,
  },
  {
    name: "database_export_days",
    group: "storage",
    label: "Days a database export is kept",
    description:
      "Each night the whole database is exported to the file store, under database-exports/. Exports older than this are removed once the next night's export has been written.",
    unit: "days",
    scale: 1,
    min: 1,
    max: 3650,
  },
  {
    name: "machine_hours_cap",
    group: "machines",
    label: "Monthly limit of machine hours",
    description:
      "Cloud machines only (MACHINES=cloud): once reached, no machine is started and new runs and meshes are refused until the 1st. 0 pauses the solver.",
    unit: "h",
    scale: 1,
    min: 0,
    max: 744,
  },
  {
    name: "machine_start_wait_seconds",
    group: "machines",
    label: "Time a machine may take to start",
    description: "Cloud machines only: a start that produces no worker in this time counts as failed.",
    unit: "s",
    scale: 1,
    min: 60,
    max: 3600,
  },
  {
    name: "machine_max_running",
    group: "machines",
    label: "Machines at once",
    description: "Cloud machines only: running or starting, over all sizes.",
    unit: "machines",
    scale: 1,
    min: 1,
    max: 20,
  },
  {
    name: "solver_host_monthly_cents",
    group: "costs",
    label: "Solver host per month",
    description: "The VPS each month, used or not: a note for whoever runs this server. Shown on the Month tab only.",
    unit: "USD",
    scale: 100,
    min: 0,
    max: 10_000_000,
  },
  {
    name: "platform_monthly_cents",
    group: "costs",
    label: "Cloudflare per month",
    description: "Workers Paid, with D1 and R2 inside the included amounts: a note for whoever runs this server. Shown on the Month tab only.",
    unit: "USD",
    scale: 100,
    min: 0,
    max: 10_000_000,
  },
  {
    name: "alert_disk_free_bytes",
    group: "alerts",
    label: "Disk low below",
    description:
      "Free space on the solver host's scratch disk below which the Overview alerts. The lanes stop taking jobs at the host's CLEARFEA_SCRATCH_MIN_FREE (20 GiB by default).",
    unit: "GiB",
    scale: GIB,
    min: 0,
    max: 10_240 * GIB,
  },
  {
    name: "alert_window_hours",
    group: "alerts",
    label: "Hours the failure alerts look back",
    description: "Tries that ran out of memory or ended by a fault in ClearFEA count while they are this recent.",
    unit: "h",
    scale: 1,
    min: 1,
    max: 720,
  },
  {
    name: "alert_platform_failures",
    group: "alerts",
    label: "Platform failures that alert",
    description:
      "Tries ended by a fault in ClearFEA (a lost worker, a crashed container, an internal error) within the hours above that raise an alert. The admin's cancels and re-queues do not count.",
    unit: "tries",
    scale: 1,
    min: 1,
    max: 1000,
  },
];

/** The thresholds of the dashboard's alerts (M13.5, ADR-130). */
export interface AlertSettings {
  /** Free bytes on the solver host's disk below which the disk counts as low. */
  diskFreeBytes: number;
  /** Hours back that tries out of memory and platform faults are counted over. */
  windowHours: number;
  /** Platform faults within the window that alert. */
  platformFailures: number;
}

const ALERT_NAMES = {
  diskFreeBytes: "alert_disk_free_bytes",
  windowHours: "alert_window_hours",
  platformFailures: "alert_platform_failures",
} as const satisfies Record<keyof AlertSettings, string>;

export async function alertSettings(db: D1Database): Promise<AlertSettings> {
  const { results } = await db
    .prepare("SELECT name, value FROM settings WHERE name IN (?, ?, ?)")
    .bind(ALERT_NAMES.diskFreeBytes, ALERT_NAMES.windowHours, ALERT_NAMES.platformFailures)
    .all<{ name: string; value: number }>();
  const value = (name: string) => {
    const row = results.find((r) => r.name === name);
    if (row === undefined) throw new Error(`The setting ${name} is missing; apply the migrations.`);
    return row.value;
  };
  return {
    diskFreeBytes: value(ALERT_NAMES.diskFreeBytes),
    windowHours: value(ALERT_NAMES.windowHours),
    platformFailures: value(ALERT_NAMES.platformFailures),
  };
}

/** The dashboard's settings with their stored values, in the order of SETTINGS. */
export async function listSettings(db: D1Database): Promise<(SettingDefinition & { value: number })[]> {
  const { results } = await db.prepare("SELECT name, value FROM settings").all<{ name: string; value: number }>();
  const values = new Map(results.map((row) => [row.name, row.value]));
  return SETTINGS.map((definition) => {
    const value = values.get(definition.name);
    if (value === undefined) throw new Error(`The setting ${definition.name} is missing; apply the migrations.`);
    return { ...definition, value };
  });
}

/**
 * Sets one of the dashboard's settings, from the Settings tab. Returns the value it had, or null
 * when it already had this one (so an unchanged value is not recorded as a change).
 */
export async function setSetting(db: D1Database, name: string, value: number): Promise<number | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE name = ?").bind(name).first<{ value: number }>();
  if (row === null) throw new Error(`The setting ${name} is missing; apply the migrations.`);
  if (row.value === value) return null;
  await db.prepare("UPDATE settings SET value = ? WHERE name = ?").bind(value, name).run();
  return row.value;
}

/** The solver host's and Cloudflare's monthly amounts in US cents, for the Month tab (M13.3). */
export async function fixedCosts(db: D1Database): Promise<{ solverHostCents: number; platformCents: number }> {
  const { results } = await db
    .prepare("SELECT name, value FROM settings WHERE name IN ('solver_host_monthly_cents', 'platform_monthly_cents')")
    .all<{ name: string; value: number }>();
  const value = (name: string) => {
    const row = results.find((r) => r.name === name);
    if (row === undefined) throw new Error(`The setting ${name} is missing; apply the migrations.`);
    return row.value;
  };
  return { solverHostCents: value("solver_host_monthly_cents"), platformCents: value("platform_monthly_cents") };
}
