// SPDX-License-Identifier: AGPL-3.0-or-later
// Storage per user (M8.6, ADR-086): what each user keeps in R2, measured from the files
// themselves: those the records of the space the user acts in name, wherever they are stored
// (M20.3e, db/storedFiles.ts; a file two records name counts for each, as its own copy would),
// and the daily sweep that removes raw solver output past its retention period. Storage above the free
// allowance is shown, not charged (SPEC 15.6, ADR-169). Reads are scoped to the space the policy
// gives (db/policy.ts, M19.4b); the sweep is the one caller that goes over every space, and it
// runs only from the scheduled handler.

import type { RunFileName, StorageKind, StoragePart } from "@clearfea/spec";
import { scope } from "./policy";
import { RAW_OUTPUT } from "./runs";
import { storageSettings } from "./settings";
import { namedFiles, removeRawOutput } from "./storedFiles";
import { purgeTrash } from "./trash";

/**
 * The kind of a stored file, from its key below owners/<id>/ (see the key functions in db/), or
 * the key it would have there when a record names another's (db/storedFiles.ts, namedFiles).
 */
export function storageKind(relativeKey: string): StorageKind {
  const [area, , name, ...rest] = relativeKey.split("/");
  if (area === "geometries") return "geometry";
  if (area === "meshes") return "mesh";
  if (area === "report") return "report";
  // The profile picture (M15.4) is counted with the report logo.
  if (area === "profile") return "report";
  if (area === "runs") {
    if (name === "figures" || name === "reports") return "report";
    if (rest.length === 0 && (RAW_OUTPUT as readonly string[]).includes(name ?? "")) return "rawOutput";
    return "results";
  }
  // Nothing else is written under owners/<id>/; count anything that is as results, so it is
  // still measured.
  return "results";
}

const KINDS: readonly StorageKind[] = ["geometry", "mesh", "results", "rawOutput", "report"];

export interface StorageUse {
  usedBytes: number;
  /** One entry per kind, in the order of StorageKind. */
  parts: StoragePart[];
  /** Bytes of raw solver output per run id. */
  rawBytesByRun: Map<string, number>;
}

/** Every file the records of the space the user acts in name, listed from R2 and added up by kind. */
export async function measureStorage(db: D1Database, files: R2Bucket, userId: string): Promise<StorageUse> {
  const parts = new Map<StorageKind, StoragePart>(KINDS.map((kind) => [kind, { kind, bytes: 0, files: 0 }]));
  const rawBytesByRun = new Map<string, number>();
  let usedBytes = 0;
  for (const file of await namedFiles(db, files, userId)) {
    const kind = storageKind(file.key);
    const part = parts.get(kind);
    if (part === undefined) throw new Error(`No storage part for ${kind}.`);
    part.bytes += file.bytes;
    part.files += 1;
    usedBytes += file.bytes;
    if (kind === "rawOutput") {
      const runId = file.key.split("/")[1] ?? "";
      rawBytesByRun.set(runId, (rawBytesByRun.get(runId) ?? 0) + file.bytes);
    }
  }
  return { usedBytes, parts: [...parts.values()], rawBytesByRun };
}

export interface RawOutputRun {
  id: string;
  simulationId: string;
  simulationName: string;
  startedAt: string;
  pinned: boolean;
  finishedAt: string | null;
  files: RunFileName[];
}

/** The user's runs whose raw solver output has not been removed, newest first. */
export async function runsWithRawOutput(db: D1Database, userId: string): Promise<RawOutputRun[]> {
  const { results } = await db
    .prepare(
      `SELECT runs.id, runs.simulation_id, simulations.name AS simulation_name, runs.created_at,
              runs.pinned, runs.finished_at, runs.files
         FROM runs JOIN simulations ON simulations.id = runs.simulation_id AND simulations.space_id = runs.space_id
        WHERE runs.space_id = ? AND runs.raw_removed_at IS NULL
          AND EXISTS (SELECT 1 FROM json_each(runs.files) f WHERE f.value IN ('results.frd', 'results.dat'))
        ORDER BY runs.created_at DESC, runs.id DESC`,
    )
    .bind(scope(userId, "read"))
    .all<{
      id: string;
      simulation_id: string;
      simulation_name: string;
      created_at: string;
      pinned: number;
      finished_at: string | null;
      files: string;
    }>();
  return results.map((row) => ({
    id: row.id,
    simulationId: row.simulation_id,
    simulationName: row.simulation_name,
    startedAt: row.created_at,
    pinned: row.pinned === 1,
    finishedAt: row.finished_at,
    files: JSON.parse(row.files) as RunFileName[],
  }));
}

export interface SweepSummary {
  /** The UTC day of the sweep. */
  day: string;
  /** Projects and folders purged from the trash (M14.2, ADR-124). */
  purgedProjects: number;
  purgedFolders: number;
  /** Runs whose raw output the sweep removed. */
  removed: number;
}

/**
 * The daily storage sweep. First purges projects and folders in the trash past its retention
 * period, with their files (M14.2); then removes the raw solver output of every unpinned run that
 * ended at least the retention period before `now`. Running it again changes nothing.
 */
export async function sweepStorage(db: D1Database, files: R2Bucket, now: Date): Promise<SweepSummary> {
  const purged = await purgeTrash(db, files, now);
  const settings = await storageSettings(db);
  const stamp = now.toISOString();
  const day = stamp.slice(0, 10);
  const cutoff = new Date(now.getTime() - settings.retentionDays * 86_400_000).toISOString();
  const { results: expired } = await db
    .prepare(
      // A run without a space waits for the repair (db/spaces.ts), which gives it one within a minute.
      `SELECT id, space_id, files_at FROM runs
        WHERE pinned = 0 AND raw_removed_at IS NULL AND finished_at IS NOT NULL AND finished_at <= ?
          AND space_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM json_each(runs.files) f WHERE f.value IN ('results.frd', 'results.dat'))`,
    )
    .bind(cutoff)
    .all<{ id: string; space_id: string; files_at: string | null }>();
  let removed = 0;
  for (const run of expired) {
    // Marked first, and only while still unpinned: a pin that lands meanwhile wins, and a pin
    // after this point is refused, so a pinned run never loses its output.
    const marked = await db
      .prepare(`UPDATE runs SET raw_removed_at = ? WHERE id = ? AND pinned = 0 AND raw_removed_at IS NULL`)
      .bind(stamp, run.id)
      .run();
    if (marked.meta.changes !== 1) continue;
    // The files go unless another run that keeps its raw output names them (M20.3e).
    await removeRawOutput(files, db, { id: run.id, spaceId: run.space_id, filesAt: run.files_at }, RAW_OUTPUT);
    removed += 1;
  }
  return { day, purgedProjects: purged.projects, purgedFolders: purged.folders, removed };
}
