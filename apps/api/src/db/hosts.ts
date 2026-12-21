// SPDX-License-Identifier: AGPL-3.0-or-later
// The solver hosts' check-ins (M12.4, ADR-120): configuration of the site, the same for every
// user, so not owner-scoped. Written by the compute manager through /internal/hosts/check-in, with
// its slot table and image tag since M23.1a (SPEC 10.4, 17.5, ADR-325).

import type { HostSlots, SlotClass, SolverHost, SolverHostSlots } from "@clearfea/spec";
import { eventStatement } from "./events";

/** Seconds between the manager's check-ins. */
export const HOST_CHECK_IN_SECONDS = 30;

/**
 * The seconds without a check-in after which a host counts as offline (ADR-106 item 3), as SQL:
 * the setting `host_silent_seconds` (M23.1a, ADR-321 reading 5), 120 at first.
 */
export const HOST_SILENT_SECONDS_SQL = "(SELECT value FROM settings WHERE name = 'host_silent_seconds')";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
/** The time before which a host's last check-in leaves it offline. */
export const SILENT_SINCE = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || ${HOST_SILENT_SECONDS_SQL} || ' seconds')`;

/** The seconds without a check-in after which a host counts as offline. */
export async function hostSilentSeconds(db: D1Database): Promise<number> {
  const row = await db.prepare(`SELECT ${HOST_SILENT_SECONDS_SQL} AS value`).first<{ value: number | null }>();
  if (row === null || row.value === null) throw new Error("The setting host_silent_seconds is missing; apply the migrations.");
  return row.value;
}

/** What a check-in says of the host (SPEC 17.5), beyond its name. */
export interface CheckIn {
  managerVersion: string | null;
  startedAt: string | null;
  /** Its slot table; null from a manager that sends none, read as table 1 (ADR-321 reading 4). */
  slots: HostSlots[] | null;
  /** The worker image it runs; null from a manager that says none. */
  imageTag: string | null;
}

/**
 * Why a slot table cannot be taken, or null when it can: a class named twice, or CPU sets that
 * do not give one set to each slot. The schema checks the rest.
 */
export function slotTableProblem(slots: readonly HostSlots[]): string | null {
  const seen = new Set<SlotClass>();
  for (const entry of slots) {
    if (seen.has(entry.slotClass)) return `The slot table names the class ${entry.slotClass} twice; give each class once, with its count.`;
    seen.add(entry.slotClass);
    if (entry.cpuSets !== undefined && entry.cpuSets.length !== entry.count) {
      return `The slot table gives ${entry.cpuSets.length} CPU sets for ${entry.count} ${entry.slotClass} slots; give one per slot, or none.`;
    }
  }
  return null;
}

/**
 * Records a check-in. A host heard from again after a silence starts a new run of check-ins, so
 * the admin page can say since when it has been up. That, and a manager that started again while
 * the host stayed online (a new `startedAt`), are events (M13.1, ADR-125). The slot table and the
 * image tag are each check-in's own: a manager that stops sending them is read as table 1 again.
 */
export async function recordCheckIn(db: D1Database, host: string, checkIn: CheckIn): Promise<void> {
  const { managerVersion, startedAt } = checkIn;
  const before = await db
    .prepare(`SELECT last_seen_at, manager_started_at, last_seen_at >= ${SILENT_SINCE} AS online FROM hosts WHERE name = ?`)
    .bind(host)
    .first<{ last_seen_at: string; manager_started_at: string | null; online: number }>();
  const statements = [
    db
      .prepare(
        `INSERT INTO hosts (name, first_seen_at, last_seen_at, manager_version, manager_started_at, slots, image_tag)
         VALUES (?, ${NOW}, ${NOW}, ?, ?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET
           first_seen_at = CASE WHEN hosts.last_seen_at < ${SILENT_SINCE} THEN ${NOW} ELSE hosts.first_seen_at END,
           last_seen_at = ${NOW},
           manager_version = excluded.manager_version,
           manager_started_at = COALESCE(excluded.manager_started_at, hosts.manager_started_at),
           slots = excluded.slots,
           image_tag = excluded.image_tag`,
      )
      .bind(host, managerVersion, startedAt, checkIn.slots === null ? null : JSON.stringify(checkIn.slots), checkIn.imageTag),
  ];
  const version = managerVersion === null ? "" : ` (manager ${managerVersion})`;
  if (before === null || before.online !== 1) {
    statements.push(
      eventStatement(db, {
        kind: "host_online",
        level: "info",
        host,
        message:
          before === null
            ? `The solver host ${host} checked in for the first time${version}.`
            : `The solver host ${host} is online again${version}; it was last heard from at ${before.last_seen_at}.`,
        detail: { managerVersion, startedAt, lastSeenAt: before?.last_seen_at ?? null, imageTag: checkIn.imageTag },
      }),
    );
  } else if (startedAt !== null && before.manager_started_at !== null && startedAt !== before.manager_started_at) {
    statements.push(
      eventStatement(db, {
        kind: "manager_started",
        level: "info",
        host,
        message: `The compute manager on ${host} restarted at ${startedAt}${version}; running jobs carry on in their containers.`,
        detail: { managerVersion, startedAt, previousStartedAt: before.manager_started_at, imageTag: checkIn.imageTag },
      }),
    );
  }
  await db.batch(statements);
}

/**
 * SQL: whether the worker id `worker` is one of the slots of the host named `name`. Each slot of a
 * compute manager claims as `<host>-<class>-<n>` (M23.1b, ADR-328: `solver-1-standard-1`,
 * `solver-1-quick-2`), and a manager from before M23.1b as `<host>-solve` and `<host>-light`
 * (ADR-121). Both arguments are SQL expressions; a host name holds no character of a pattern.
 */
export function slotOfHostSql(worker: string, name: string): string {
  const rest = `substr(${worker}, length(${name}) + 2)`;
  const digitsOff = `rtrim(${rest}, '0123456789')`;
  return `(substr(${worker}, 1, length(${name}) + 1) = ${name} || '-'
           AND (${rest} IN ('solve', 'light')
                OR (${digitsOff} IN ('standard-', 'quick-', 'light-') AND length(${digitsOff}) < length(${rest}))))`;
}

/**
 * The solver host a worker id belongs to: a worker id of one of a host's slots is that host's
 * (`slotOfHostSql`), the longest host name winning where two could be meant. Any other worker is
 * named as it names itself.
 */
export async function hostOfWorker(db: D1Database, workerId: string): Promise<string> {
  const row = await db
    .prepare(`SELECT name FROM hosts WHERE ${slotOfHostSql("?1", "name")} ORDER BY length(name) DESC LIMIT 1`)
    .bind(workerId)
    .first<{ name: string }>();
  return row?.name ?? workerId;
}

interface HostRow {
  name: string;
  first_seen_at: string;
  last_seen_at: string;
  manager_version: string | null;
  slots: string | null;
  image_tag: string | null;
  online: number;
  silent_seconds: number;
}

const HOST_COLUMNS = `name, first_seen_at, last_seen_at, manager_version, slots, image_tag,
       last_seen_at >= ${SILENT_SINCE} AS online,
       CAST((julianday('now') - julianday(last_seen_at)) * 86400 AS INTEGER) AS silent_seconds`;

function toHost(row: HostRow): SolverHost {
  return {
    host: row.name,
    online: row.online === 1,
    lastSeenAt: row.last_seen_at,
    firstSeenAt: row.first_seen_at,
    managerVersion: row.manager_version,
    secondsSinceCheckIn: Math.max(0, row.silent_seconds),
    slots: row.slots === null ? null : (JSON.parse(row.slots) as SolverHostSlots[]),
    imageTag: row.image_tag,
  };
}

/** The host that checked in last, or null when none ever has. */
export async function latestHost(db: D1Database): Promise<SolverHost | null> {
  const row = await db
    .prepare(`SELECT ${HOST_COLUMNS} FROM hosts ORDER BY last_seen_at DESC, name LIMIT 1`)
    .first<HostRow>();
  return row === null ? null : toHost(row);
}

/** Most hosts the Overview lists. */
export const HOSTS_LISTED = 100;

/** Every host that has checked in, the one that checked in last first (M23.1a), for the Overview. */
export async function listHosts(db: D1Database): Promise<SolverHost[]> {
  const { results } = await db
    .prepare(`SELECT ${HOST_COLUMNS} FROM hosts ORDER BY last_seen_at DESC, name LIMIT ?`)
    .bind(HOSTS_LISTED)
    .all<HostRow>();
  return results.map(toHost);
}

/**
 * The slot table of every host that has checked in within `host_silent_seconds`, the one that
 * checked in last first, without its name (M23.4c, ADR-352): what the host benchmark sizes its
 * models by. Null for a host whose manager sends no table.
 */
export async function onlineSlotTables(db: D1Database): Promise<{ slots: HostSlots[] | null }[]> {
  const { results } = await db
    .prepare(`SELECT slots FROM hosts WHERE last_seen_at >= ${SILENT_SINCE} ORDER BY last_seen_at DESC, name LIMIT ?`)
    .bind(HOSTS_LISTED)
    .all<{ slots: string | null }>();
  return results.map((row) => ({ slots: row.slots === null ? null : (JSON.parse(row.slots) as HostSlots[]) }));
}

/**
 * Whether the solver is offline (SPEC 17.5, ADR-321 reading 5): some host has checked in to this
 * server, and none has for `host_silent_seconds`. A server no host has ever checked in to (a
 * developer's worker container, machines started on demand) is never offline, whatever MACHINES
 * says; neither is one whose hosts' rows were removed.
 */
export async function solverOffline(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM hosts) AND NOT EXISTS (SELECT 1 FROM hosts WHERE last_seen_at >= ${SILENT_SINCE}) AS offline`,
    )
    .first<{ offline: number }>();
  return row?.offline === 1;
}

/**
 * Whether the host's last check-in reported a Quick slot (SPEC 10.4). A host without one (table 1,
 * a manager that sends no table, a worker that never checks in) runs the quick lane in its
 * Standard slots, which take quick runs before standard ones (17.5).
 */
export async function hasQuickSlots(db: D1Database, host: string): Promise<boolean> {
  const row = await db.prepare("SELECT slots FROM hosts WHERE name = ?").bind(host).first<{ slots: string | null }>();
  if (row?.slots == null) return false;
  return (JSON.parse(row.slots) as HostSlots[]).some((slot) => slot.slotClass === "quick" && slot.count > 0);
}
