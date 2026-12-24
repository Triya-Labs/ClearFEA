// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's meshes and the files the viewer draws them from (M1.6, ADR-028). Meshes
// are requested through POST /api/simulations/:id/mesh, and one being made is cancelled here
// (M24.36, ADR-404). Shapes: simulation.schema.json.

import {
  estimatorTable,
  type HostSlots,
  type MeshResponse,
  type MeshSettings,
  type MeshView,
  meshBeforeGenerate,
  meshJobProblem,
  type Topology,
} from "@clearfea/spec";
import { type Context, Hono } from "hono";
import { onlineSlotTables } from "../db/hosts";
import { cancelMesh, getMesh, type Mesh, type MeshFile } from "../db/meshes";
import { meshFileKey } from "../db/storedFiles";
import { jobWait } from "../jobs/wait";
import { requireUser, type SessionEnv } from "../session";

export const meshes = new Hono<SessionEnv>();

/**
 * The memory of the largest Light slot among the slot tables of the hosts checking in (SPEC 10.4,
 * M23.1a), which a mesh job runs in; the estimator's limits' machine, limitMemoryBytes, while no
 * host reports a Light slot (a developer's worker container, a manager from before M23.1b), as
 * the lanes read a server without a slot table (M23.2a).
 */
export function lightSlotMemory(tables: readonly { slots: readonly HostSlots[] | null }[]): number {
  const light = tables.flatMap((table) => table.slots ?? []).filter((slot) => slot.slotClass === "light");
  return light.length === 0 ? estimatorTable.limitMemoryBytes : Math.max(...light.map((slot) => slot.memoryBytes));
}

/**
 * Why a mesh of `settings` on the preparation `topology` is refused before its job is queued
 * (SPEC 10.4, ADR-321 reading 9; M23.3b, ADR-381): even the low end of the range the estimate card
 * shows needs more memory than the largest Light slot of the hosts checking in. Null otherwise,
 * and when the settings give no range; the mesh job's own counts (M20.40, M20.43, M20.47) refuse
 * the rest once it runs, with exact numbers.
 */
export async function meshEstimateRefusal(db: D1Database, settings: MeshSettings, topology: Topology): Promise<string | null> {
  const before = meshBeforeGenerate(settings, topology);
  if (before === null) return null;
  return meshJobProblem(before, lightSlotMemory(await onlineSlotTables(db)));
}

meshes.use("*", requireUser);

const NOT_FOUND = "There is no mesh with that id in your account.";

export function meshView(mesh: Mesh): MeshView {
  return {
    id: mesh.id,
    geometryId: mesh.geometryId,
    // The preparation whose tags its surface carries (M20.4b), which the viewer reads (M20.10b).
    preparationId: mesh.preparationId,
    size: mesh.size,
    order: mesh.order,
    local: mesh.local,
    ...mesh.set,
    status: mesh.status,
    problem: mesh.problem,
    nodeCount: mesh.nodeCount,
    elementCount: mesh.elementCount,
    quality: mesh.quality,
    edgesKept: mesh.edgeCount !== null,
    createdAt: mesh.createdAt,
  };
}

meshes.get("/:id", async (c) => {
  const mesh = await getMesh(c.env.DB, c.var.userId, c.req.param("id"));
  // Another user's mesh answers exactly like a missing one, so ids reveal nothing.
  if (mesh === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ mesh: meshView(mesh) } satisfies MeshResponse);
});

/**
 * Cancels a mesh while it is being made (M24.36, ADR-404), as a run is cancelled: one whose job is
 * still queued ends at once and counts nothing; one a worker is on stops at the worker's next
 * check-in, and the time it used counts when the worker reports it. Answers the mesh as it is now,
 * with how its job is getting on while that has not ended; cancelling twice changes nothing.
 */
meshes.post("/:id/cancel", async (c) => {
  const mesh = await getMesh(c.env.DB, c.var.userId, c.req.param("id"));
  if (mesh === null) return c.json({ error: NOT_FOUND }, 404);
  if (mesh.status !== "meshing") {
    return c.json({ error: "The mesh is no longer being made, so there is nothing to cancel." }, 409);
  }
  await cancelMesh(c.env.DB, c.var.userId, mesh.id);
  const now = await getMesh(c.env.DB, c.var.userId, mesh.id);
  if (now === null) return c.json({ error: NOT_FOUND }, 404);
  const wait = await jobWait(c.env, c.var.userId, now.status === "meshing" ? now.jobId : null);
  return c.json({ mesh: meshView(now), ...(wait && { wait }) } satisfies MeshResponse);
});

/** Why a mesh that is not ready has no files to serve. */
function notReady(mesh: Mesh): string {
  return mesh.status === "meshing"
    ? "The mesh is still being made. Try again when it has finished."
    : mesh.status === "cancelled"
      ? "The mesh was cancelled, so there is no mesh to show. Generate it again."
      : "Meshing failed, so there is no mesh to show. Change the mesh size and generate it again.";
}

/** One of a ready mesh's files, or the answer that says why there is none. */
function meshFile(missing: (c: Context<SessionEnv>) => Response, file: MeshFile) {
  return async (c: Context<SessionEnv>) => {
    const mesh = await getMesh(c.env.DB, c.var.userId, c.req.param("id") ?? "");
    if (mesh === null) return c.json({ error: NOT_FOUND }, 404);
    if (mesh.status !== "ready") return c.json({ error: notReady(mesh) }, 409);
    const object = await c.env.FILES.get(meshFileKey(mesh, file));
    if (object === null) return missing(c);
    return c.body(object.body, 200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(object.size),
    });
  };
}

/** The mesh's surface for the viewer, in the display mesh format (packages/spec/display-mesh.md). */
meshes.get(
  "/:id/display",
  meshFile((c) => c.json({ error: "The display file of this mesh is missing from storage. Generate the mesh again." }, 500), "display.bin"),
);

/**
 * The mesh itself (packages/spec/volume-mesh.md), for the quality views' elements and the mesh's
 * section cut (M20.9c, ADR-245), before any run is made on it.
 */
meshes.get(
  "/:id/volume",
  meshFile((c) => c.json({ error: "The file of this mesh is missing from storage. Generate the mesh again." }, 500), "mesh.bin"),
);

/**
 * Each element's quality (packages/spec/mesh-quality.md; M20.9c, ADR-245). A mesh made before
 * M20.9c has none: 404, and the browser says to generate the mesh again.
 */
meshes.get(
  "/:id/quality",
  meshFile(
    (c) =>
      c.json(
        {
          error:
            "This mesh was made before each element's quality was kept, so its elements cannot be shown by quality. Change a mesh setting and generate the mesh again.",
        },
        404,
      ),
    "quality.bin",
  ),
);
