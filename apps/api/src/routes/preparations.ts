// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's preparations of a geometry (M20.3c, SPEC 3.8 rules 4 and 8; ADR-224):
// preview and apply a prep recipe, each a `prepare` job in the light lane that draws no solver
// time; follow such a job; list the geometry's preparations with their recipes; make one current;
// name one (M20.10b, ADR-233); read a preparation's own topology and display mesh. Mounted inside the geometries routes
// (/api/geometries). Shapes: packages/spec/schemas/prep-recipe.schema.json and jobs.schema.json.

import {
  type HealingOptions,
  type MakeCurrentRequest,
  type NamePreparationRequest,
  type PreparationListResponse,
  type PreparationView,
  type PrepareJobResponse,
  type PrepRecipe,
  validateHealingOptions,
  validateMakeCurrentRequest,
  validateNamePreparationRequest,
} from "@clearfea/spec";
import { Hono } from "hono";
import { readBody } from "../body";
import { type Geometry, getGeometry } from "../db/geometries";
import { cancelPrepareJob, createJob, getJob, type Job } from "../db/jobs";
import { mappingSources } from "../db/mappings";
import {
  makeCurrent,
  namePreparation,
  type Preparation,
  preparationHistory,
  preparationOfJob,
} from "../db/preparations";
import { geometryFileKey, preparationFileKey } from "../db/storedFiles";
import { launchesMachines, queueRefusal, refused } from "../jobs/limits";
import { prepareProblem } from "../jobs/outcome";
import { MAX_RECIPE_BYTES, readRecipe, withImportHealing } from "../jobs/recipe";
import { jobWait } from "../jobs/wait";
import { requestMeta, seamOf } from "../seam";
import type { SessionEnv } from "../session";
import { view as jobView } from "./jobs";
import { refusesInTrash } from "./trash";

/**
 * Mounted inside the geometries routes (`routes/geometries.ts`), whose sign-in check covers these
 * paths too: a second check here would count every request twice against the request limit and
 * ask the seam's standing twice.
 */
export const preparations = new Hono<SessionEnv>();

const NOT_FOUND = "There is no geometry with that id in your account.";
const NO_PREPARATION = "This geometry has no preparation with that id.";
const NO_JOB = "This geometry has no prepare job with that id.";

function preparationView(preparation: Preparation, currentId: string | null): PreparationView {
  return {
    id: preparation.id,
    geometryId: preparation.geometryId,
    number: preparation.number,
    recipe: preparation.recipe as PrepRecipe | null,
    jobId: preparation.jobId,
    current: preparation.id === currentId,
    bodyCount: preparation.bodyCount,
    faceCount: preparation.faceCount,
    size: preparation.size,
    bbox: preparation.bbox,
    createdAt: preparation.createdAt,
    name: preparation.name,
  };
}

async function listAnswer(db: D1Database, userId: string, geometryId: string): Promise<PreparationListResponse> {
  const history = await preparationHistory(db, userId, geometryId);
  return {
    preparations: history.preparations.map((p) => preparationView(p, history.currentId)),
    currentPreparationId: history.currentId,
  };
}

/** The answer about one prepare job: its state, and once it ends, its result or what stopped it. */
export async function jobAnswer(env: SessionEnv["Bindings"], userId: string, job: Job): Promise<PrepareJobResponse> {
  const wait = await jobWait(env, userId, job.id);
  const problem = prepareProblem(job);
  return {
    job: { ...jobView(job), ...(problem !== null && { failureMessage: problem }) },
    ...(wait && { wait }),
    preview: job.params?.preview !== false,
    result: job.status === "succeeded" && typeof job.result === "object" ? (job.result as Record<string, unknown>) : null,
    preparationId: job.params?.preview === false ? await preparationOfJob(env.DB, userId, job.id) : null,
  };
}

/**
 * The healing options the geometry's import took (SPEC 3.1, M20.2b), as its topology records
 * them; null when it took none or was imported before they were recorded. Read from the file, so
 * a copy of a geometry, which names no import job, carries its original's.
 */
export async function importHealing(files: R2Bucket, geometry: Geometry): Promise<HealingOptions | null> {
  const object = await files.get(geometryFileKey(geometry, "topology.json"));
  if (object === null) return null;
  // Only the options are read and checked: a large model's topology is megabytes of faces.
  const topology = (await object.json()) as { healing?: { options?: unknown } } | null;
  const options = validateHealingOptions(topology?.healing?.options);
  return options.ok ? options.value : null;
}

/** Why a geometry cannot be prepared now, or null when it can. */
export function notPreparable(geometry: Geometry): string | null {
  if (geometry.status === "importing") return "The file is still being imported. Prepare it when the import has finished.";
  if (geometry.status === "failed") return "The import failed, so there is no geometry to prepare. Upload the file again.";
  if (geometry.status === "cancelled") return "The import was cancelled, so there is no geometry to prepare. Upload the file again.";
  if (geometry.status !== "ready" || geometry.confirmedUnit === null) {
    return "Confirm the geometry's length unit before preparing it: a recipe is applied at that unit.";
  }
  return null;
}

/** Queues a prepare job for the recipe in the request: an applied recipe, or a preview of it. */
function prepare(preview: boolean) {
  return async (c: import("hono").Context<SessionEnv>) => {
    const declared = Number(c.req.header("Content-Length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > MAX_RECIPE_BYTES) {
      return c.json({ error: `A recipe's request may hold at most ${MAX_RECIPE_BYTES / 1024} KiB.` }, 413);
    }
    if (!/^application\/json\s*(;|$)/i.test(c.req.header("Content-Type") ?? "")) {
      return c.json({ error: "Send the PrepareRequest as JSON with the header Content-Type: application/json." }, 400);
    }
    const text = await c.req.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RECIPE_BYTES) {
      return c.json({ error: `A recipe's request may hold at most ${MAX_RECIPE_BYTES / 1024} KiB.` }, 413);
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return c.json({ error: "The request body must be JSON (a PrepareRequest)." }, 400);
    }
    if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).some((key) => key !== "recipe")) {
      return c.json({ error: 'The request body is a PrepareRequest: { "recipe": { "version": 1, "steps": [...] } }.' }, 400);
    }
    const read = readRecipe((body as { recipe?: unknown }).recipe);
    if ("error" in read) return c.json({ error: read.error }, 400);
    const geometry = await getGeometry(c.env.DB, c.var.userId, c.req.param("id") ?? "");
    // Another user's geometry answers exactly like a missing one, so ids reveal nothing.
    if (geometry === null) return c.json({ error: NOT_FOUND }, 404);
    const why = notPreparable(geometry);
    if (why !== null) return c.json({ error: why }, 409);
    const full = await queueRefusal(
      seamOf(c).ext,
      c.env,
      { userId: c.var.userId, type: "prepare", geometrySha256: geometry.sha256 },
      requestMeta(c.req.raw),
    );
    if (full !== null) return refused(c, full);
    const recipe = withImportHealing(read.recipe, await importHealing(c.env.FILES, geometry));
    // An applied recipe maps the preparations the geometry's simulations are on to the new one (M20.3d).
    const sources = preview ? [] : await mappingSources(c.env.DB, c.var.userId, geometry.id);
    const job = await createJob(c.env.DB, c.var.userId, "prepare", geometry.id, {
      confirmedUnit: geometry.confirmedUnit,
      recipe,
      preview,
      // Left out when empty, so a worker from before M20.3d still takes the job.
      ...(sources.length > 0 && { sources }),
    });
    return c.json((await jobAnswer(c.env, c.var.userId, job)) satisfies PrepareJobResponse, 201);
  };
}

preparations.get("/:id/preparations", async (c) => {
  const geometry = await getGeometry(c.env.DB, c.var.userId, c.req.param("id"));
  if (geometry === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json((await listAnswer(c.env.DB, c.var.userId, geometry.id)) satisfies PreparationListResponse);
});

preparations.post("/:id/preparations", launchesMachines, refusesInTrash("geometry"), prepare(false));

preparations.post("/:id/preparations/preview", launchesMachines, refusesInTrash("geometry"), prepare(true));

preparations.get("/:id/prepare-jobs/:jobId", async (c) => {
  const job = await getJob(c.env.DB, c.var.userId, c.req.param("jobId"));
  if (job === null || job.type !== "prepare" || job.targetId !== c.req.param("id")) return c.json({ error: NO_JOB }, 404);
  return c.json((await jobAnswer(c.env, c.var.userId, job)) satisfies PrepareJobResponse);
});

/**
 * Cancels a prepare job (M24.36, ADR-404): a preview, an applied recipe or a Re-detect. One still
 * queued ends at once; one a worker is on stops at the worker's next check-in. It changes nothing
 * and counts no solver time. An applied recipe that finishes first keeps the preparation it made.
 */
preparations.post("/:id/prepare-jobs/:jobId/cancel", async (c) => {
  const job = await getJob(c.env.DB, c.var.userId, c.req.param("jobId"));
  if (job === null || job.type !== "prepare" || job.targetId !== c.req.param("id")) return c.json({ error: NO_JOB }, 404);
  if (job.finishedAt !== null) return c.json({ error: "It has already finished, so there is nothing to cancel." }, 409);
  await cancelPrepareJob(c.env.DB, c.var.userId, c.req.param("id"), job.id);
  const now = await getJob(c.env.DB, c.var.userId, job.id);
  if (now === null) return c.json({ error: NO_JOB }, 404);
  return c.json((await jobAnswer(c.env, c.var.userId, now)) satisfies PrepareJobResponse);
});

preparations.put("/:id/preparations/current", refusesInTrash("geometry"), async (c) => {
  const body = await readBody(c.req.raw, validateMakeCurrentRequest, "MakeCurrentRequest", "prep-recipe.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const { preparationId }: MakeCurrentRequest = body.value;
  const geometry = await getGeometry(c.env.DB, c.var.userId, c.req.param("id"));
  if (geometry === null) return c.json({ error: NOT_FOUND }, 404);
  if (!(await makeCurrent(c.env.DB, c.var.userId, geometry.id, preparationId))) return c.json({ error: NO_PREPARATION }, 404);
  return c.json((await listAnswer(c.env.DB, c.var.userId, geometry.id)) satisfies PreparationListResponse);
});

/**
 * Names a preparation, or with null calls it by its number and last step again (M20.10b, ADR-210
 * reading 2: F2 renames one). Only the name changes, kept beside the preparation (migration 0057).
 */
preparations.put("/:id/preparations/:preparationId/name", refusesInTrash("geometry"), async (c) => {
  const body = await readBody(c.req.raw, validateNamePreparationRequest, "NamePreparationRequest", "prep-recipe.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const { name }: NamePreparationRequest = body.value;
  const trimmed = name === null ? null : name.trim();
  if (trimmed === "") return c.json({ error: "A preparation's name cannot be blank. Send null to call it by its number again." }, 400);
  const geometry = await getGeometry(c.env.DB, c.var.userId, c.req.param("id"));
  if (geometry === null) return c.json({ error: NOT_FOUND }, 404);
  if (!(await namePreparation(c.env.DB, c.var.userId, geometry.id, c.req.param("preparationId"), trimmed))) {
    return c.json({ error: NO_PREPARATION }, 404);
  }
  return c.json((await listAnswer(c.env.DB, c.var.userId, geometry.id)) satisfies PreparationListResponse);
});

/** One of a preparation's files: its own, for one a recipe made, else its geometry's. */
async function preparationFile(
  c: { env: SessionEnv["Bindings"]; var: SessionEnv["Variables"] },
  geometryId: string,
  preparationId: string,
  file: "topology.json" | "display.bin",
  contentType: string,
): Promise<Response> {
  const geometry = await getGeometry(c.env.DB, c.var.userId, geometryId);
  if (geometry === null) return Response.json({ error: NOT_FOUND }, { status: 404 });
  const { preparations: all } = await preparationHistory(c.env.DB, c.var.userId, geometry.id);
  const preparation = all.find((p) => p.id === preparationId);
  if (preparation === undefined) return Response.json({ error: NO_PREPARATION }, { status: 404 });
  const key =
    preparation.folder === null
      ? geometryFileKey(geometry, file)
      : preparationFileKey(geometry, { folder: preparation.folder, filesAt: preparation.filesAt }, file);
  const object = await c.env.FILES.get(key);
  if (object === null) {
    return Response.json({ error: `The ${file} of this preparation is missing from storage. Apply its recipe again.` }, { status: 500 });
  }
  return new Response(object.body, { headers: { "Content-Type": contentType, "Content-Length": String(object.size) } });
}

preparations.get("/:id/preparations/:preparationId/topology", (c) =>
  preparationFile(c, c.req.param("id"), c.req.param("preparationId"), "topology.json", "application/json"),
);

preparations.get("/:id/preparations/:preparationId/display", (c) =>
  preparationFile(c, c.req.param("id"), c.req.param("preparationId"), "display.bin", "application/octet-stream"),
);
