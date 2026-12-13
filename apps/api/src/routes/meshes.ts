// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's meshes and the files the viewer draws them from (M1.6, ADR-028). Meshes
// are requested through POST /api/simulations/:id/mesh. Shapes: simulation.schema.json.

import type { MeshResponse, MeshView } from "@clearfea/spec";
import { type Context, Hono } from "hono";
import { getMesh, type Mesh, type MeshFile } from "../db/meshes";
import { meshFileKey } from "../db/storedFiles";
import { requireUser, type SessionEnv } from "../session";

export const meshes = new Hono<SessionEnv>();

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

/** Why a mesh that is not ready has no files to serve. */
function notReady(mesh: Mesh): string {
  return mesh.status === "meshing"
    ? "The mesh is still being made. Try again when it has finished."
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
