// SPDX-License-Identifier: AGPL-3.0-or-later
// Mapping reports (M20.3d, SPEC 3.4 rules 3 and 5, 3.8 rule 6; ADR-228, migration 0056). A prepare
// job that applies a recipe maps the preparations its geometry's simulations are on (its sources)
// to the new preparation, and writes each mapping beside the new preparation's files. When the job's
// outcome is recorded, every simulation on one of the sources gets a report to the new preparation,
// open until its user accepts it (the simulation moves, its tags re-mapped) or keeps the simulation
// where it is. A report's items are worked out from the mapping and the setup (remap.ts) when it is
// read, and stored with the simulation's time of change they were worked out against: accepting
// needs that time to be the simulation's still, so a setup changed since is never moved unread.
//
// Functions used on behalf of a user take the user id and compare the space the policy gives
// (db/policy.ts). The reports' insert is part of a prepare job's outcome: the worker's answer for a
// job it holds, in the job's space. The preparation of a run's mesh is read for a run its caller
// read already, through the policy or a share link, in that run's space.

import type { MappingItem, MappingReportStatus, PrepareResult, PrepareSource, SimulationSpec } from "@clearfea/spec";
import type { Job } from "./jobs";
import { scope } from "./policy";
import { NEW_ID } from "./preparations";

/** At most this many preparations are mapped by one prepare job (the schema's `sources`). */
export const MAX_SOURCES = 100;

export interface MappingReport {
  id: string;
  ownerId: string;
  spaceId: string;
  simulationId: string;
  geometryId: string;
  fromPreparationId: string;
  toPreparationId: string;
  /** The folder of the preparation it moves to, below its geometry's files: always one a recipe made. */
  toFolder: string;
  /** The files that preparation names when it is a copy's (M20.3e); null for its own folder. */
  toFilesAt: string | null;
  /** The mapping's file in that folder (mapping-<n>.json). */
  mappingFile: string;
  status: MappingReportStatus;
  /** The items as last worked out; null until the report is first read. */
  items: MappingItem[] | null;
  /** The simulation's time of change the items were worked out against. */
  basis: string | null;
  createdAt: string;
  decidedAt: string | null;
}

interface MappingReportRow {
  id: string;
  owner_id: string;
  space_id: string;
  simulation_id: string;
  geometry_id: string;
  from_preparation_id: string;
  to_preparation_id: string;
  to_folder: string | null;
  to_files_at: string | null;
  mapping_file: string;
  status: MappingReportStatus;
  items: string | null;
  basis: string | null;
  created_at: string;
  decided_at: string | null;
}

function toReport(row: MappingReportRow): MappingReport {
  if (row.to_folder === null) throw new Error("A mapping report moves to a preparation without a folder of its own.");
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id,
    simulationId: row.simulation_id,
    geometryId: row.geometry_id,
    fromPreparationId: row.from_preparation_id,
    toPreparationId: row.to_preparation_id,
    toFolder: row.to_folder,
    toFilesAt: row.to_files_at ?? null,
    mappingFile: row.mapping_file,
    status: row.status,
    items: row.items === null ? null : (JSON.parse(row.items) as MappingItem[]),
    basis: row.basis,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

const REPORT = `SELECT r.*, p.folder AS to_folder, p.files_at AS to_files_at FROM mapping_reports r JOIN preparations p ON p.id = r.to_preparation_id`;

/**
 * The preparations of one of the user's geometries that a recipe applied now maps from: every one
 * a simulation of the geometry is set up on, the first (on which a new simulation is set up) and
 * the current one, first to last. Past MAX_SOURCES, the first, the current one and the newest.
 * None when the geometry is not the user's.
 */
export async function mappingSources(db: D1Database, userId: string, geometryId: string): Promise<PrepareSource[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.folder, p.number FROM preparations p
         JOIN geometries g ON g.id = p.geometry_id AND g.space_id = p.space_id
        WHERE p.geometry_id = ?1 AND p.space_id = ?2
          AND (p.number = 1 OR p.id = g.current_preparation_id
               OR EXISTS (SELECT 1 FROM simulations s WHERE s.preparation_id = p.id AND s.space_id = p.space_id))
        ORDER BY p.number = 1 OR p.id = g.current_preparation_id DESC, p.number DESC
        LIMIT ?3`,
    )
    .bind(geometryId, scope(userId, "read"), MAX_SOURCES)
    .all<{ id: string; folder: string | null; number: number }>();
  return results.sort((a, b) => a.number - b.number).map((p) => ({ preparationId: p.id, folder: p.folder }));
}

/** The name the prepare job gives the mapping from its nth source, in the new preparation's folder. */
export function mappingFile(index: number): `mapping-${number}.json` {
  return `mapping-${index}.json`;
}

/**
 * The statements that open a report for every simulation on one of a prepare job's sources, to the
 * preparation `preparationId` the job made: for the end of the batch that records the job's
 * outcome (db/preparations.ts), so a report is made only with its preparation. None when the job
 * was given no sources or its result maps none of them (a worker from before M20.3d).
 */
export function reportStatements(db: D1Database, job: Job, result: PrepareResult, preparationId: string): D1PreparedStatement[] {
  const sources = Array.isArray(job.params?.sources) ? (job.params.sources as PrepareSource[]) : [];
  const mappings = result.mappings ?? [];
  return sources.flatMap((source, index) =>
    mappings[index]?.fromPreparationId !== source.preparationId
      ? []
      : [
          db
            .prepare(
              `INSERT INTO mapping_reports (id, owner_id, space_id, simulation_id, geometry_id, from_preparation_id, to_preparation_id, mapping_file)
               SELECT ${NEW_ID}, s.owner_id, s.space_id, s.id, s.geometry_id, s.preparation_id, p.id, ?1
                 FROM simulations s
                 JOIN preparations p ON p.id = ?2 AND p.job_id = ?3 AND p.geometry_id = s.geometry_id AND p.space_id = s.space_id
                WHERE s.preparation_id = ?4 AND s.space_id = ?5
                ON CONFLICT (simulation_id, from_preparation_id, to_preparation_id) DO NOTHING`,
            )
            .bind(mappingFile(index), preparationId, job.id, source.preparationId, job.spaceId),
        ],
  );
}

/** The mapping reports of one of the user's simulations, newest first; none when it is not theirs. */
export async function listMappingReports(db: D1Database, userId: string, simulationId: string): Promise<MappingReport[]> {
  const { results } = await db
    .prepare(`${REPORT} WHERE r.simulation_id = ?1 AND r.space_id = ?2 ORDER BY r.created_at DESC, r.id DESC`)
    .bind(simulationId, scope(userId, "read"))
    .all<MappingReportRow>();
  return results.map(toReport);
}

/** One mapping report of one of the user's simulations, or null. */
export async function getMappingReport(
  db: D1Database,
  userId: string,
  simulationId: string,
  reportId: string,
): Promise<MappingReport | null> {
  const row = await db
    .prepare(`${REPORT} WHERE r.id = ?1 AND r.simulation_id = ?2 AND r.space_id = ?3`)
    .bind(reportId, simulationId, scope(userId, "read"))
    .first<MappingReportRow>();
  return row === null ? null : toReport(row);
}

/** Stores an open report's items as worked out against the simulation's time of change `basis`. */
export async function storeReportItems(
  db: D1Database,
  userId: string,
  reportId: string,
  items: readonly MappingItem[],
  basis: string,
): Promise<void> {
  await db
    .prepare("UPDATE mapping_reports SET items = ?1, basis = ?2 WHERE id = ?3 AND space_id = ?4 AND status = 'open'")
    .bind(JSON.stringify(items), basis, reportId, scope(userId, "write"))
    .run();
}

/**
 * Accepts an open report (SPEC 3.8 rule 6): in one batch, the simulation is given the re-mapped
 * setup and moved to the report's preparation, the report is marked accepted with the items the
 * user read, and the simulation's other open reports, which move from where it no longer is, are
 * superseded. Nothing changes unless the report is still open and the simulation is still on the
 * report's first preparation, unchanged since `basis`. A preparation made later from the one it
 * moves to, whose prepare job mapped from that one, gets a report too. Returns whether it moved.
 */
export async function acceptMappingReport(
  db: D1Database,
  userId: string,
  report: MappingReport,
  moved: { spec: SimulationSpec; items: readonly MappingItem[]; basis: string },
): Promise<boolean> {
  const space = scope(userId, "write");
  const onIt = "EXISTS (SELECT 1 FROM simulations s WHERE s.id = ?2 AND s.space_id = ?3 AND s.preparation_id = ?4)";
  const [simulation] = await db.batch([
    db
      .prepare(
        `UPDATE simulations SET spec = ?1, analysis_type = ?2, spec_version = ?3, preparation_id = ?4, updated_at = ${NOW}
          WHERE id = ?5 AND space_id = ?6 AND preparation_id = ?7 AND updated_at = ?8
            AND EXISTS (SELECT 1 FROM mapping_reports r WHERE r.id = ?9 AND r.space_id = ?6 AND r.status = 'open'
                          AND r.simulation_id = ?5 AND r.from_preparation_id = ?7 AND r.to_preparation_id = ?4)`,
      )
      .bind(
        JSON.stringify(moved.spec),
        moved.spec.analysis,
        moved.spec.version,
        report.toPreparationId,
        report.simulationId,
        space,
        report.fromPreparationId,
        moved.basis,
        report.id,
      ),
    db
      .prepare(
        `UPDATE mapping_reports SET status = 'accepted', items = ?5, basis = ?6, decided_at = ${NOW}
          WHERE id = ?1 AND simulation_id = ?2 AND space_id = ?3 AND status = 'open' AND ${onIt}`,
      )
      .bind(report.id, report.simulationId, space, report.toPreparationId, JSON.stringify(moved.items), moved.basis),
    db
      .prepare(
        `UPDATE mapping_reports SET status = 'superseded', decided_at = ${NOW}
          WHERE simulation_id = ?2 AND space_id = ?3 AND status = 'open' AND id <> ?1 AND from_preparation_id <> ?4 AND ${onIt}`,
      )
      .bind(report.id, report.simulationId, space, report.toPreparationId),
    // A newer preparation whose prepare job mapped from the one the simulation now is on: a report to it.
    db
      .prepare(
        `INSERT INTO mapping_reports (id, owner_id, space_id, simulation_id, geometry_id, from_preparation_id, to_preparation_id, mapping_file)
         SELECT ${NEW_ID}, s.owner_id, s.space_id, s.id, s.geometry_id, s.preparation_id, q.id, 'mapping-' || src.key || '.json'
           FROM simulations s
           JOIN preparations q ON q.geometry_id = s.geometry_id AND q.space_id = s.space_id AND q.id <> s.preparation_id
           JOIN jobs j ON j.id = q.job_id AND j.space_id = q.space_id AND j.type = 'prepare'
           JOIN json_each(j.params, '$.sources') src
          WHERE s.id = ?1 AND s.space_id = ?2 AND s.preparation_id = ?3
            AND json_extract(src.value, '$.preparationId') = s.preparation_id
            AND json_extract(j.result, '$.mappings[' || src.key || '].fromPreparationId') = s.preparation_id
         ON CONFLICT (simulation_id, from_preparation_id, to_preparation_id) DO NOTHING`,
      )
      .bind(report.simulationId, space, report.toPreparationId),
  ]);
  return simulation?.meta.changes === 1;
}

/** Keeps the simulation where it is (SPEC 3.4 rule 5): an open report is closed as kept. Returns whether it was open. */
export async function keepMappingReport(db: D1Database, userId: string, report: MappingReport): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE mapping_reports SET status = 'kept', decided_at = ${NOW} WHERE id = ?1 AND simulation_id = ?2 AND space_id = ?3 AND status = 'open'`)
    .bind(report.id, report.simulationId, scope(userId, "write"))
    .run();
  return result.meta.changes === 1;
}

/**
 * The preparation a run's mesh was made from, whose topology names the run's tags (M20.3d): its
 * folder (null for a first preparation, whose files are its geometry's) and the files it names
 * when it is a copy's (M20.3e). Null when the mesh names none. In the run's own space; no user
 * acts (a report job's files, a share link's viewer).
 */
export async function runPreparationFiles(
  db: D1Database,
  spaceId: string,
  runId: string,
): Promise<{ folder: string | null; filesAt: string | null } | null> {
  const row = await db
    .prepare(
      `SELECT p.folder, p.files_at FROM runs r
         JOIN meshes m ON m.id = r.mesh_id AND m.space_id = r.space_id
         JOIN preparations p ON p.id = m.preparation_id AND p.space_id = m.space_id
        WHERE r.id = ?1 AND r.space_id = ?2`,
    )
    .bind(runId, spaceId)
    .first<{ folder: string | null; files_at: string | null }>();
  return row === null ? null : { folder: row.folder, filesAt: row.files_at };
}
