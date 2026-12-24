// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's geometries: STEP upload with its healing options (M20.2b), the import's
// outputs, unit confirmation (M1.2) and cancelling an import (M24.36, ADR-404). Shapes:
// packages/spec/schemas/geometry.schema.json.

import {
  type GeometryListResponse,
  type GeometryResponse,
  type GeometryStatus,
  type GeometryView,
  type HealingOptions,
  unitsTable,
  validateConfirmUnitRequest,
} from "@clearfea/spec";
import { Hono } from "hono";
import { readBody } from "../body";
import {
  cancelImport,
  confirmUnit,
  UNIT_SETTABLE,
  unitNeedsImport,
  createGeometry,
  type Geometry,
  type GeometryFile,
  geometryKey,
  getGeometry,
  listGeometries,
} from "../db/geometries";
import { scope } from "../db/policy";
import { geometryFileKey } from "../db/storedFiles";
import { getJob } from "../db/jobs";
import { getProject, userProject } from "../db/projects";
import { earlierImportKept } from "../jobs/files";
import { launchesMachines, limitRefusal, queueRefusal, refused, seamRefusal, storageRefusal } from "../jobs/limits";
import { jobWait } from "../jobs/wait";
import { requestMeta, seamOf } from "../seam";
import { requireUser, type SessionEnv } from "../session";
import { preparations } from "./preparations";
import { refusesInTrash } from "./trash";

export const geometries = new Hono<SessionEnv>();

geometries.use("*", requireUser);

/**
 * Largest STEP file accepted: Cloudflare refuses request bodies above 100 MB on the site's plan
 * (ADR-095 item 4). The file is streamed to storage, so the Worker's memory is no limit.
 */
export const MAX_STEP_BYTES = 100 * 1000 * 1000;

const NOT_FOUND = "There is no geometry with that id in your account.";

/** Statuses in which topology.json and the display mesh exist and are current. */
const READ: readonly GeometryStatus[] = ["needs_unit", "unconfirmed", "ready"];

export function view(geometry: Geometry): GeometryView {
  return {
    id: geometry.id,
    name: geometry.name,
    sizeBytes: geometry.sizeBytes,
    status: geometry.status,
    problem: geometry.problem,
    declaredUnit: geometry.declaredUnit,
    detectedUnit: geometry.detectedUnit,
    unitProblem: geometry.unitProblem,
    readingFactor: geometry.readingFactor,
    scaling: geometry.scaling,
    confirmedUnit: geometry.confirmedUnit,
    unitLocked: geometry.unitLocked,
    bodyCount: geometry.bodyCount,
    faceCount: geometry.faceCount,
    size: geometry.size,
    bbox: geometry.bbox,
    createdAt: geometry.createdAt,
  };
}

/** The answer about one geometry: while its import has not finished, with how its job is getting on. */
async function answer(env: SessionEnv["Bindings"], userId: string, geometry: Geometry): Promise<GeometryResponse> {
  const wait = await jobWait(env, userId, geometry.status === "importing" ? geometry.importJobId : null);
  return { geometry: view(geometry), ...(wait && { wait }) };
}

/** The file's own name without any folder part, or null if nothing usable is left. */
function fileName(raw: string | undefined): string | null {
  const name = (raw ?? "").split(/[\\/]/).pop()?.trim() ?? "";
  return name.length > 0 && name.length <= 255 ? name : null;
}

/** The first chunks of a body, at least ``bytes`` long unless the body is shorter. */
async function readStart(reader: ReadableStreamDefaultReader<Uint8Array>, bytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (length < bytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.byteLength;
  }
  const start = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    start.set(chunk, at);
    at += chunk.byteLength;
  }
  return start;
}

/** The whole body again: the chunks already read, then the rest from the reader. */
function rejoined(start: Uint8Array, reader: ReadableStreamDefaultReader<Uint8Array>): ReadableStream<Uint8Array> {
  let first = true;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (first) {
        first = false;
        if (start.byteLength > 0) {
          controller.enqueue(start);
          return;
        }
      }
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

/**
 * Passes a stream on unchanged while taking its SHA-256, so an upload is hashed as it is stored
 * and never held in memory (M18.2, SPEC 17.6). The hash, in hexadecimal, is ready once the whole
 * stream has gone through; it never settles for one that ended early.
 */
function hashed(stream: ReadableStream<Uint8Array>): { stream: ReadableStream<Uint8Array>; sha256: Promise<string> } {
  const digest = new crypto.DigestStream("SHA-256");
  const writer = digest.getWriter();
  const through = new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      await writer.write(chunk);
      controller.enqueue(chunk);
    },
    async flush() {
      await writer.close();
    },
  });
  const sha256 = digest.digest.then((bytes) =>
    [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
  );
  // An upload that fails is answered where it fails; its hash is never asked for.
  sha256.catch(() => undefined);
  return { stream: stream.pipeThrough(through), sha256 };
}

/** The healing options of SPEC 3.1, by the names the upload's ?healing= takes (M20.2b). */
export const HEALING_OPTIONS: readonly (keyof HealingOptions)[] = [
  "fixDegenerated",
  "fixSmallEdges",
  "fixSmallFaces",
  "sewFaces",
  "makeSolids",
];

/**
 * The healing options an upload asks for: ?healing= names those to switch on, separated by
 * commas; every other one is off, as is every one without the parameter (SPEC 3.1).
 */
export function healingOptions(query: string | undefined): HealingOptions | { error: string } {
  const names = (query ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const unknown = names.filter((name) => !(HEALING_OPTIONS as readonly string[]).includes(name));
  if (unknown.length > 0) {
    return {
      error: `${unknown.join(", ")} ${unknown.length === 1 ? "is not a healing option" : "are not healing options"}. Name the options to switch on in ?healing=, separated by commas, from: ${HEALING_OPTIONS.join(", ")}.`,
    };
  }
  return Object.fromEntries(HEALING_OPTIONS.map((name) => [name, names.includes(name)])) as unknown as HealingOptions;
}

function looksLikeStep(head: Uint8Array): boolean {
  const text = new TextDecoder().decode(head).replace(/^[﻿\s]+/, "");
  return text.startsWith("ISO-10303-21");
}

geometries.post("/", launchesMachines, async (c) => {
  // A cross-site HTML form cannot send this type without the browser asking first, which
  // the API never allows (the same reason JSON bodies must say application/json).
  if ((c.req.header("Content-Type") ?? "").split(";")[0]?.trim() !== "application/octet-stream") {
    return c.json(
      { error: "Send the STEP file as the request body with Content-Type: application/octet-stream." },
      415,
    );
  }
  const name = fileName(c.req.query("name"));
  if (name === null) {
    return c.json({ error: "Give the file's name in ?name=, for example ?name=bracket.step." }, 400);
  }
  const healing = healingOptions(c.req.query("healing"));
  if ("error" in healing) return c.json({ error: healing.error }, 400);
  const declared = Number(c.req.header("Content-Length") ?? Number.NaN);
  if (!(Number.isInteger(declared) && declared >= 0)) {
    return c.json({ error: "Send the file's size in bytes as Content-Length." }, 411);
  }
  if (declared > MAX_STEP_BYTES) {
    return c.json({ error: `The file is larger than ${MAX_STEP_BYTES / 1e6} MB, the most ClearFEA accepts.` }, 413);
  }
  // Into the project the user names (?projectId=, M14.2), else their oldest project outside the
  // trash, until the home page always names one (M14.3).
  const projectId = c.req.query("projectId");
  const project =
    projectId === undefined ? await userProject(c.env.DB, c.var.userId) : await getProject(c.env.DB, c.var.userId, projectId);
  if (project === null || project.deletedAt !== null) {
    return c.json({ error: "There is no project with that id in your account outside the trash. Open a project and upload there." }, 404);
  }
  // Refused before the file is stored, so a full queue costs no upload (M11.3, ADR-112), and nor
  // does a user over the storage limit (SPEC 15.6, M23.5, ADR-322). A server's own rules are asked
  // once the file is stored, since they are told its hash.
  const full = (await limitRefusal(c.env, c.var.userId, "import")) ?? (await storageRefusal(c.env, c.var.userId));
  if (full !== null) return refused(c, full);
  // Streamed to storage, not read into memory: a Worker has 128 MB (ADR-095 item 4). Only the
  // first bytes are read here, to check that this is a STEP file before anything is stored.
  const reader = (c.req.raw.body ?? new ReadableStream<Uint8Array>()).getReader();
  const start = await readStart(reader, 64);
  if (!looksLikeStep(start.subarray(0, 64))) {
    await reader.cancel();
    return c.json(
      {
        error:
          "This is not a STEP file: it does not start with ISO-10303-21. Export the part from your CAD system as STEP (.step or .stp).",
      },
      400,
    );
  }
  const id = crypto.randomUUID();
  // A new geometry is stored in the space its maker acts in, as the policy gives it.
  const key = geometryKey(scope(c.var.userId, "write"), id, "model.step");
  const upload = hashed(rejoined(start, reader));
  try {
    await c.env.FILES.put(key, upload.stream.pipeThrough(new FixedLengthStream(declared)));
  } catch {
    await c.env.FILES.delete(key);
    return c.json(
      { error: "The upload ended before the whole file arrived, or was longer than its Content-Length. Upload it again." },
      400,
    );
  }
  const sha256 = await upload.sha256;
  const held = await seamRefusal(
    seamOf(c).ext,
    c.env,
    { userId: c.var.userId, type: "import", geometrySha256: sha256 },
    requestMeta(c.req.raw),
  );
  if (held !== null) {
    await c.env.FILES.delete(key);
    return refused(c, held);
  }
  const { geometry } = await createGeometry(
    c.env.DB,
    c.var.userId,
    { id, projectId: project.id, name, sizeBytes: declared, sha256 },
    healing,
  );
  // The server already held this file, which the geometry now names: the copy just stored goes
  // (M20.3e, SPEC 17.6). No record names it, since the geometry names the other.
  // Removed after the answer where the runtime allows, so the answer takes as long either way and
  // says nothing of whether the server held the file (ADR-210 reading 12).
  if (geometry.stepKey !== null) {
    // A removal that fails leaves an object no record names, which nothing reads or counts.
    const removal = c.env.FILES.delete(key).catch((error) => console.error(`The upload's own copy ${key} was not removed.`, error));
    const later = seamOf(c).waitUntil;
    if (later === null) await removal;
    else later(removal);
  }
  return c.json(await answer(c.env, c.var.userId, geometry), 201);
});

geometries.get("/", async (c) => {
  const list = await listGeometries(c.env.DB, c.var.userId, { projectId: c.req.query("projectId") });
  return c.json({ geometries: list.map(view) } satisfies GeometryListResponse);
});

geometries.get("/:id", async (c) => {
  const geometry = await getGeometry(c.env.DB, c.var.userId, c.req.param("id"));
  // Another user's geometry answers exactly like a missing one, so ids reveal nothing.
  if (geometry === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json(await answer(c.env, c.var.userId, geometry));
});

/**
 * Cancels the import a geometry waits for (M24.36, ADR-404), as a run is cancelled: one still
 * queued ends at once, one a worker is on stops at the worker's next check-in; neither counts
 * solver time. A cancelled change of unit leaves the geometry as its import before had it, with
 * its unit to confirm. Answers the geometry as it is now; cancelling twice changes nothing.
 */
geometries.post("/:id/cancel", async (c) => {
  const geometry = await getGeometry(c.env.DB, c.var.userId, c.req.param("id"));
  if (geometry === null) return c.json({ error: NOT_FOUND }, 404);
  const job = geometry.status === "importing" && geometry.importJobId !== null ? await getJob(c.env.DB, c.var.userId, geometry.importJobId) : null;
  if (job === null) return c.json({ error: "The file is no longer being imported, so there is nothing to cancel." }, 409);
  await cancelImport(c.env.DB, c.var.userId, geometry, await earlierImportKept(c.env, job));
  const now = await getGeometry(c.env.DB, c.var.userId, geometry.id);
  if (now === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json(await answer(c.env, c.var.userId, now));
});

async function output(
  c: { env: SessionEnv["Bindings"]; var: SessionEnv["Variables"] },
  geometryId: string,
  file: GeometryFile,
  contentType: string,
): Promise<Response> {
  const geometry = await getGeometry(c.env.DB, c.var.userId, geometryId);
  if (geometry === null) return Response.json({ error: NOT_FOUND }, { status: 404 });
  if (!READ.includes(geometry.status)) {
    const why =
      geometry.status === "importing"
        ? "The file is still being imported. Try again when the import has finished."
        : `The import ${geometry.status === "cancelled" ? "was cancelled" : "failed"}, so there is nothing to show. Upload the file again.`;
    return Response.json({ error: why }, { status: 409 });
  }
  const object = await c.env.FILES.get(geometryFileKey(geometry, file));
  if (object === null) {
    return Response.json(
      { error: `The ${file} of this geometry is missing from storage. Upload the file again.` },
      { status: 500 },
    );
  }
  return new Response(object.body, {
    headers: { "Content-Type": contentType, "Content-Length": String(object.size) },
  });
}

geometries.get("/:id/topology", (c) => output(c, c.req.param("id"), "topology.json", "application/json"));

geometries.get("/:id/display", (c) =>
  output(c, c.req.param("id"), "display.bin", "application/octet-stream"),
);

geometries.post("/:id/unit", launchesMachines, refusesInTrash("geometry"), async (c) => {
  const body = await readBody(
    c.req.raw,
    validateConfirmUnitRequest,
    "ConfirmUnitRequest",
    "geometry.schema.json",
  );
  if ("error" in body) return c.json({ error: body.error }, 400);
  const lengths = unitsTable.kinds.length?.units ?? {};
  const { unit } = body.value;
  if (!Object.hasOwn(lengths, unit)) {
    return c.json(
      { error: `${unit} is not a length unit. Use one of: ${Object.keys(lengths).join(", ")}.` },
      400,
    );
  }
  const geometry = await getGeometry(c.env.DB, c.var.userId, c.req.param("id"));
  if (geometry === null) return c.json({ error: NOT_FOUND }, 404);
  if (UNIT_SETTABLE.includes(geometry.status) && !geometry.unitLocked && unitNeedsImport(geometry, unit)) {
    const full = await queueRefusal(
      seamOf(c).ext,
      c.env,
      { userId: c.var.userId, type: "import", geometrySha256: geometry.sha256 },
      requestMeta(c.req.raw),
    );
    if (full !== null) return refused(c, full);
  }
  const change = await confirmUnit(c.env.DB, c.var.userId, geometry, unit);
  if (change.kind === "notAllowed") {
    const why =
      geometry.status === "importing"
        ? "The file is still being imported. Choose the unit when the import has finished."
        : `The import ${geometry.status === "cancelled" ? "was cancelled" : "failed"}, so there is no geometry to set a unit on. Upload the file again.`;
    return c.json({ error: why }, 409);
  }
  if (change.kind === "locked") {
    return c.json(
      {
        error: `This geometry is used by a simulation or has been prepared, so its unit stays ${geometry.confirmedUnit}: changing it would move every face the simulation or the preparation refers to. Upload the file again to use it in a different unit.`,
      },
      409,
    );
  }
  return c.json(await answer(c.env, c.var.userId, change.geometry));
});

// A geometry's preparations (M20.3c, ADR-224), behind the one sign-in check above.
geometries.route("/", preparations);
