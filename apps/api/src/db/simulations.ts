// SPDX-License-Identifier: AGPL-3.0-or-later
// Simulations (docs/ARCHITECTURE.md section 4, ADR-026). Every function takes the acting
// user's id and scopes its statements to the space the policy gives (db/policy.ts, M19.4b).
// Specs are checked by the caller before they get here.

import type { InterfaceMode, SimulationSpec } from "@clearfea/spec";
import { NO_SPACE, scope } from "./policy";
import { firstPreparationStatements } from "./preparations";

export interface Simulation {
  id: string;
  /** The user who made it. */
  ownerId: string;
  /** The space it belongs to (SPEC 14.2). */
  spaceId: string;
  /** Always the project of the geometry (migration 0029). */
  projectId: string;
  geometryId: string;
  /**
   * The preparation of its geometry it is set up on (SPEC 3.8, migration 0050, ADR-211); null only
   * for one that code from before the migration made, until the next scheduled tick gives it one.
   */
  preparationId: string | null;
  name: string;
  spec: SimulationSpec;
  /** The spec's text as it is stored, for a save that must not write over another (`saveSpec`). */
  specText: string;
  /** The interface mode it opens in, overriding its owner's; null follows the owner's (migration 0045, ADR-183). */
  mode: InterfaceMode | null;
  createdAt: string;
  updatedAt: string;
}

interface SimulationRow {
  id: string;
  owner_id: string;
  space_id: string | null;
  project_id: string;
  geometry_id: string;
  /** Absent before migration 0050 is applied. */
  preparation_id?: string | null;
  name: string;
  spec: string;
  /** Absent before migration 0045 is applied. */
  interface_mode?: InterfaceMode | null;
  created_at: string;
  updated_at: string;
}

function toSimulation(row: SimulationRow): Simulation {
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id ?? NO_SPACE,
    projectId: row.project_id,
    geometryId: row.geometry_id,
    preparationId: row.preparation_id ?? null,
    name: row.name,
    spec: JSON.parse(row.spec),
    specText: row.spec,
    mode: row.interface_mode ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/**
 * Creates a simulation on one of the user's geometries, in the geometry's project, set up on the
 * geometry's first preparation (SPEC 3.8 rule 1, ADR-211), or on the preparation of that geometry
 * named by `preparationId` (M20.22, ADR-243), which must be in the same space. The insert happens
 * only while the geometry is ready, in the same statement, so a unit change cannot slip in between
 * the check and the insert; returns null if the geometry is not (or no longer) ready. The same batch
 * first brings the first preparation in step with the import result, so a geometry that code from
 * before migration 0050 imported gets its first one here.
 */
export async function createSimulation(
  db: D1Database,
  userId: string,
  simulation: { id: string; name: string; spec: SimulationSpec; preparationId?: string },
): Promise<Simulation | null> {
  const { spec } = simulation;
  const space = scope(userId, "write");
  // The first preparation, or the one named: either way of this geometry and in its space.
  const which = simulation.preparationId === undefined ? "p.number = 1" : "p.id = ?";
  const results = await db.batch([
    ...firstPreparationStatements(db, spec.geometryId, space),
    db
      .prepare(
        `INSERT INTO simulations (id, owner_id, space_id, geometry_id, project_id, preparation_id, name, analysis_type, spec_version, spec)
         SELECT ?, ?, ?, g.id, g.project_id, p.id, ?, ?, ?, ? FROM geometries g
           JOIN preparations p ON p.geometry_id = g.id AND p.space_id = g.space_id AND ${which}
          WHERE g.id = ? AND g.space_id = ? AND g.status = 'ready'`,
      )
      .bind(
        simulation.id,
        userId,
        space,
        simulation.name,
        spec.analysis,
        spec.version,
        JSON.stringify(spec),
        ...(simulation.preparationId === undefined ? [] : [simulation.preparationId]),
        spec.geometryId,
        space,
      ),
  ]);
  if (results.at(-1)?.meta.changes !== 1) return null;
  return getSimulation(db, userId, simulation.id);
}

export async function getSimulation(
  db: D1Database,
  userId: string,
  simulationId: string,
): Promise<Simulation | null> {
  const row = await db
    .prepare("SELECT * FROM simulations WHERE id = ? AND space_id = ?")
    .bind(simulationId, scope(userId, "read"))
    .first<SimulationRow>();
  return row === null ? null : toSimulation(row);
}

/**
 * The user's most recent simulations, newest first, optionally only those on one geometry or in
 * one project.
 */
export async function listSimulations(
  db: D1Database,
  userId: string,
  options: { geometryId?: string; projectId?: string; limit?: number } = {},
): Promise<Simulation[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM simulations WHERE space_id = ?1 AND (?2 IS NULL OR geometry_id = ?2) AND (?3 IS NULL OR project_id = ?3)
        ORDER BY created_at DESC, id DESC LIMIT ?4`,
    )
    .bind(scope(userId, "read"), options.geometryId ?? null, options.projectId ?? null, options.limit ?? 50)
    .all<SimulationRow>();
  return results.map(toSimulation);
}

/**
 * Replaces a simulation's spec. Returns the updated simulation, or null if it is not the user's.
 * With `over`, the simulation as the caller read and checked it, only that setup on that
 * preparation is replaced, in the statement itself: "changed" when another save or an accepted
 * mapping report came between (M24.37, ADR-407). A rename or a mesh made meanwhile is no change of it.
 */
export async function saveSpec(
  db: D1Database,
  userId: string,
  simulationId: string,
  spec: SimulationSpec,
  over?: Pick<Simulation, "specText" | "preparationId">,
): Promise<Simulation | "changed" | null> {
  // The row as this statement wrote it: read by a second one, it could hold a later save's setup.
  const saved = await db
    .prepare(
      `UPDATE simulations SET spec = ?1, analysis_type = ?2, spec_version = ?3, updated_at = ${NOW}
        WHERE id = ?4 AND space_id = ?5${over === undefined ? "" : " AND spec = ?6 AND preparation_id IS ?7"}
        RETURNING *`,
    )
    .bind(
      JSON.stringify(spec),
      spec.analysis,
      spec.version,
      simulationId,
      scope(userId, "write"),
      ...(over === undefined ? [] : [over.specText, over.preparationId]),
    )
    .first<SimulationRow>();
  if (saved !== null) return toSimulation(saved);
  return over === undefined || (await getSimulation(db, userId, simulationId)) === null ? null : "changed";
}

/**
 * Sets the interface mode one of the user's simulations opens in, or null to follow the user's
 * (M19.2d, ADR-183); null when it is not the user's. The mode is not part of the setup, so the
 * simulation's spec and its time of change stay as they are.
 */
export async function setSimulationMode(
  db: D1Database,
  userId: string,
  simulationId: string,
  mode: InterfaceMode | null,
): Promise<Simulation | null> {
  const result = await db
    .prepare("UPDATE simulations SET interface_mode = ? WHERE id = ? AND space_id = ?")
    .bind(mode, simulationId, scope(userId, "write"))
    .run();
  if (result.meta.changes !== 1) return null;
  return getSimulation(db, userId, simulationId);
}

/** Renames one of the user's simulations; null when it is not the user's. */
export async function renameSimulation(
  db: D1Database,
  userId: string,
  simulationId: string,
  name: string,
): Promise<Simulation | null> {
  const result = await db
    .prepare(`UPDATE simulations SET name = ?, updated_at = ${NOW} WHERE id = ? AND space_id = ?`)
    .bind(name, simulationId, scope(userId, "write"))
    .run();
  if (result.meta.changes !== 1) return null;
  return getSimulation(db, userId, simulationId);
}
