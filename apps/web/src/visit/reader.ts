// SPDX-License-Identifier: AGPL-3.0-or-later
// What the read-only workbench reads (SPEC 13.4, visitor mode, M19.7b, ADR-190). An example
// opens in the same workbench a project opens in, whose hooks and panels ask the owner's routes
// for each record. While the page shows an example (/app/s/<id>), every request goes through
// `visitorFetch` instead of `fetch`:
//
// - an owner's read of a record the example has is sent to its read-only route under
//   `/api/visit/<id>/` (M19.7a), and its answer given in the owner's shape (a list of one, say);
// - an owner's read of something an example has none of (the project's jobs, report figures, a
//   share link, the user's own materials and report branding, a run's log in chunks) is answered
//   here, without a request, with what an owner who had none would get;
// - sign-in and the server's own state (session, capabilities, health) are sent as they are;
// - the copy of the example shown into the signed-in user's projects (Copy to my projects,
//   M19.7c) is sent as it is: the one write the page makes, and only for its own example;
// - any other write is never sent: it is answered here with the prompt's words, and the
//   workbench is told, so it opens the prompt (13.4 item 2).
//
// The visitor routes carry no record id: they follow the catalogue's stored run, so the ids in an
// owner's path are not read.

import { chosenMeshId, materialLibrary, namedMeshes, type SimulationSpec } from "@clearfea/spec";
import { type Access, readAccess, visitorPrompt } from "../session/access";
import { exampleCopyPath, visitedExample } from "./address";

/**
 * The problem a refused write answers with, as a panel shows it, worded by who may get an account
 * on this server as the prompt is (SPEC 17.15 `access`, M22.1a): "This example is read-only. Sign
 * in to copy and run this model." on the open default.
 */
export function readOnlyProblem(access: Access): string {
  return `This example is read-only. ${visitorPrompt(access)}.`;
}

type Listener = () => void;
const listeners = new Set<Listener>();

/**
 * Calls `listener` whenever the read-only workbench refuses a write: the workbench opens the
 * prompt then. Answers the function that stops it.
 */
export function onRefusedWrite(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Paths sent as they are with any method: signing in and out, and what the server offers. */
const OPEN = [/^\/api\/session(\/|$|\?)/, /^\/api\/auth\//, /^\/api\/capabilities$/, /^\/api\/health$/];

const ID = "[^/?]+";

type Read =
  /** Sent to the visitor's route `path`; `shape` turns its JSON answer into the owner's. */
  | { kind: "route"; path: string; shape?: (json: unknown, example: string) => Promise<unknown> | unknown }
  /** Answered here: the example has none of it. */
  | { kind: "answer"; json: unknown }
  /** A run's solver log, which the visitor's routes serve whole rather than in chunks. */
  | { kind: "log"; after: number };

/** Each owner's read the workbench makes and how an example answers it, first match wins. */
const READS: readonly [RegExp, (match: RegExpExecArray) => Read][] = [
  [new RegExp(`^/api/projects/${ID}$`), () => ({ kind: "route", path: "project" })],
  [new RegExp(`^/api/projects/${ID}/jobs$`), () => ({ kind: "answer", json: { jobs: [] } })],
  [/^\/api\/geometries(\?projectId=[^&]*)?$/, () => ({ kind: "route", path: "geometry", shape: (json) => ({ geometries: [field(json, "geometry")] }) })],
  [new RegExp(`^/api/geometries/${ID}$`), () => ({ kind: "route", path: "geometry" })],
  [new RegExp(`^/api/geometries/${ID}/(topology|display)$`), (m) => ({ kind: "route", path: `geometry/${m[1]}` })],
  // An example is set up on its geometry's first preparation, whose files are the geometry's (M20.10b).
  [new RegExp(`^/api/geometries/${ID}/preparations/${ID}/(topology|display)$`), (m) => ({ kind: "route", path: `geometry/${m[1]}` })],
  [new RegExp(`^/api/geometries/${ID}/preparations$`), () => ({ kind: "answer", json: { preparations: [], currentPreparationId: null } })],
  [
    /^\/api\/simulations\?(projectId|geometryId)=[^&]*$/,
    () => ({ kind: "route", path: "simulation", shape: (json) => ({ simulations: [field(json, "simulation")] }) }),
  ],
  [new RegExp(`^/api/simulations/${ID}$`), () => ({ kind: "route", path: "simulation" })],
  [new RegExp(`^/api/simulations/${ID}/(views|report-options)$`), (m) => ({ kind: "route", path: `simulation/${m[1]}` })],
  [new RegExp(`^/api/simulations/${ID}/mesh$`), () => ({ kind: "route", path: "mesh", shape: (json) => ({ mesh: field(json, "mesh") }) })],
  [new RegExp(`^/api/simulations/${ID}/mappings$`), () => ({ kind: "answer", json: { reports: [] } })],
  [new RegExp(`^/api/simulations/${ID}/meshes$`), () => ({ kind: "route", path: "mesh", shape: namedMeshList })],
  [new RegExp(`^/api/simulations/${ID}/runs$`), () => ({ kind: "route", path: "run", shape: (json) => ({ runs: [field(json, "run")] }) })],
  [new RegExp(`^/api/simulations/${ID}/estimate(\\?.*)?$`), () => ({ kind: "route", path: "run", shape: storedEstimate })],
  [new RegExp(`^/api/meshes/${ID}/display$`), () => ({ kind: "route", path: "mesh/display" })],
  // The stored run's mesh, the only one an example has, with the preparation its surface is of.
  [new RegExp(`^/api/meshes/${ID}$`), () => ({ kind: "route", path: "mesh" })],
  [new RegExp(`^/api/runs/${ID}$`), () => ({ kind: "route", path: "run" })],
  [new RegExp(`^/api/runs/${ID}/(surface|fields|mesh|nodes)(\\?.*)?$`), (m) => ({ kind: "route", path: `run/${m[1]}${m[2] ?? ""}` })],
  [new RegExp(`^/api/runs/${ID}/files/(${ID})(\\?download=1)?$`), (m) => ({ kind: "route", path: `run/files/${m[1]}${m[2] ?? ""}` })],
  [new RegExp(`^/api/runs/${ID}/log\\?after=(\\d+)$`), (m) => ({ kind: "log", after: Number(m[1]) })],
  [new RegExp(`^/api/runs/${ID}/report$`), () => ({ kind: "route", path: "run/report" })],
  [new RegExp(`^/api/runs/${ID}/report/(docx|pdf)(\\?.*)?$`), (m) => ({ kind: "route", path: `run/report/${m[1]}` })],
  [new RegExp(`^/api/runs/${ID}/figures$`), () => ({ kind: "answer", json: { figures: [] } })],
  [new RegExp(`^/api/runs/${ID}/share$`), () => ({ kind: "answer", json: { share: null } })],
  [/^\/api\/materials$/, () => ({ kind: "answer", json: { library: materialLibrary.materials, custom: [] } })],
  [/^\/api\/report-branding$/, () => ({ kind: "answer", json: { branding: { companyName: "", logo: null } } })],
];

function field(json: unknown, name: string): unknown {
  return typeof json === "object" && json !== null ? (json as Record<string, unknown>)[name] : undefined;
}

function visitPath(example: string, path: string): string {
  return `/api/visit/${encodeURIComponent(example)}/${path}`;
}

/** The read an owner's GET of `path` is, or null when it is no record of the workbench's. */
function readOf(path: string): Read | null {
  for (const [pattern, read] of READS) {
    const match = pattern.exec(path);
    if (match !== null) return read(match);
  }
  return null;
}

/**
 * Each named mesh of the example's setup with its mesh: the stored run's mesh for the named mesh
 * runs use, none for the others (the visitor's routes serve the stored run's mesh alone).
 */
async function namedMeshList(json: unknown, example: string): Promise<unknown> {
  const mesh = field(json, "mesh");
  const response = await fetch(visitPath(example, "simulation"), { credentials: "same-origin", redirect: "manual" });
  const simulation = field(await response.json().catch(() => undefined), "simulation");
  const spec = field(simulation, "spec") as SimulationSpec | undefined;
  if (!response.ok || spec === undefined) return { meshes: [{ meshId: "mesh-1", mesh }] };
  const chosen = chosenMeshId(spec);
  return { meshes: namedMeshes(spec).map((named) => ({ meshId: named.id, mesh: named.id === chosen ? mesh : null })) };
}

/** The estimate the stored run was made with, which is the example's estimate on its mesh. */
function storedEstimate(json: unknown): unknown {
  const estimate = field(field(json, "run"), "estimate");
  if (estimate === null || estimate === undefined) throw new Missing("This example's run has no estimate.");
  return { estimate };
}

class Missing extends Error {}

function jsonResponse(json: unknown, status = 200): Response {
  return new Response(JSON.stringify(json), { status, headers: { "Content-Type": "application/json" } });
}

function isRead(method: string): boolean {
  return method === "GET" || method === "HEAD";
}

/**
 * Whether a request of the read-only workbench is sent as it is: the open paths with any method,
 * and a GET the workbench makes of nothing a record (the profile of a user who is signed in).
 */
function sentAsIs(method: string, path: string): boolean {
  return OPEN.some((open) => open.test(path)) || (isRead(method) && readOf(path) === null);
}

/** The visitor's route a link of the owner's would open (a run's file, a report), or the link itself. */
export function visitorUrl(path: string): string {
  const example = visitedExample();
  if (example === null) return path;
  const read = readOf(path);
  return read?.kind === "route" && read.shape === undefined ? visitPath(example, read.path) : path;
}

/**
 * Sends a request of the page: as `fetch` on every page but an example's, and on an example's as
 * the comment at the top of this file says.
 */
export async function visitorFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const example = visitedExample();
  if (example === null) return fetch(path, init);
  const method = (init.method ?? "GET").toUpperCase();
  if (!isRead(method)) {
    if (OPEN.some((open) => open.test(path))) return fetch(path, init);
    if (method === "POST" && path === exampleCopyPath(example)) return fetch(path, init);
    for (const listener of listeners) listener();
    return jsonResponse({ error: readOnlyProblem(await readAccess()) }, 403);
  }
  if (sentAsIs(method, path)) return fetch(path, init);
  const read = readOf(path) as Read;
  if (read.kind === "answer") return jsonResponse(read.json);
  const get: RequestInit = { ...init, method, body: undefined };
  if (read.kind === "log") {
    if (read.after > 0) return jsonResponse({ text: "", next: read.after, more: false });
    const log = await fetch(visitPath(example, "run/files/solver.log"), get);
    const text = log.ok ? await log.text() : "";
    return jsonResponse({ text, next: 1, more: false });
  }
  const response = await fetch(visitPath(example, read.path), get);
  if (read.shape === undefined || !response.ok) return response;
  const json: unknown = await response.json().catch(() => undefined);
  try {
    return jsonResponse(await read.shape(json, example));
  } catch (problem) {
    if (problem instanceof Missing) return jsonResponse({ error: problem.message }, 404);
    throw problem;
  }
}
