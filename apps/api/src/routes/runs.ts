// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's runs, their solver logs (M1.8, ADR-030), the viewer's result files
// (M1.9, ADR-031), the solver input and log to view or download (M1.10, ADR-032), the raw
// solver output with its pin and a rerun that regenerates it (M8.6, ADR-086), and all of a run's
// solver files in one ZIP (M21.11, ADR-307), and a run's deletion (M22.18, ADR-397). Runs are started
// through POST /api/simulations/:id/runs; a solving run's progress is in its view and
// POST /api/runs/:id/cancel cancels it (M8.2, ADR-085). Shapes: simulation.schema.json.

import {
  DEFAULT_STOP_MULTIPLIER,
  meshGateProblem,
  meshWarningsHeld,
  firstOrderProblem,
  fallbackSolver,
  meshCounts,
  meshNodes,
  type RunLogResponse,
  type RunProgress,
  type RunResponse,
  type RunView,
  runSolverProblem,
  solverLimitProblem,
  specRunKind,
  specSolver,
  stopLimitSeconds,
  validatePinRunRequest,
  type ZipEntry,
  zipStream,
} from "@clearfea/spec";
import { type Context, Hono } from "hono";
import { VERIFICATION_USER_ID } from "../session/verification";
import { estimateRun, runSize, simulatedMachine } from "../billing/estimate";
import { readBody } from "../body";
import { readJobLog } from "../db/jobs";
import { machineRefusal } from "../launcher";
import { listMachineSizes, switchedSizesOnly } from "../db/machines";
import { getMesh } from "../db/meshes";
import {
  cancelRun,
  createRun,
  getRun,
  listRuns,
  RAW_OUTPUT,
  type Run,
  type RunFile,
  setRunPinned,
} from "../db/runs";
import { deleteRun } from "../db/deletions";
import { meshFileKey, runFileKey } from "../db/storedFiles";
import { jobWait } from "../jobs/wait";
import { simulationGeometrySha256 } from "../db/geometries";
import { sortRun } from "../jobs/lanes";
import { launchesMachines, queueRefusal, refused } from "../jobs/limits";
import { requestMeta, seamOf } from "../seam";
import { requireUser, type SessionEnv } from "../session";
import { refusesInTrash } from "./trash";

export const runs = new Hono<SessionEnv>();

runs.use("*", requireUser);

const NOT_FOUND = "There is no run with that id in your account.";

/**
 * A solving run's progress: the time since the worker took it, and for a run of several steps
 * the steps its solver has finished. The time counts from the claim, a little before the worker's
 * measured phase starts, so it is at most a second or so above the solver time the run will count
 * for that time.
 */
function progressOf(run: Run): RunProgress | null {
  if (run.status !== "solving") return null;
  const elapsed = run.jobClaimedAt === null ? null : run.jobElapsedMs;
  // Steps finished of steps for a run of several, while its solve job runs (M23.2c, ADR-374).
  const steps = run.jobStatus === "claimed" || run.jobStatus === "running" ? run.jobProgress : null;
  return {
    startedAt: run.jobClaimedAt,
    elapsedMs: elapsed,
    cancelling: run.stopRequested,
    stepsDone: steps?.stepsDone ?? null,
    steps: steps?.steps ?? null,
  };
}

/** The words of the Warnings acknowledged when the run started (M21.8), absent when it had none. */
function acknowledgedOf(run: Run): Pick<RunView, "acknowledgedWarnings"> {
  const [first, ...rest] = run.acknowledgedWarnings.map((w) => w.message);
  return first === undefined ? {} : { acknowledgedWarnings: [first, ...rest] };
}

/**
 * What the run's solve job used, with the threads the solver ran on as the job reported them with
 * its result (SPEC 2.2.1's L3 thread count; M23.5b, ADR-378): absent for a run that ended without
 * a result and for one solved before M23.5b.
 */
function usageOf(run: Run): RunView["usage"] {
  const threads = run.result?.threads;
  return run.usage === null || threads === undefined ? run.usage : { ...run.usage, threads };
}

export function runView(run: Run): RunView {
  return {
    id: run.id,
    simulationId: run.simulationId,
    number: run.number,
    meshId: run.meshId,
    spec: run.spec,
    mesh: run.mesh,
    software: run.software,
    files: run.files,
    slot: run.slot,
    estimate: run.estimate,
    stopLimit: run.stopLimit,
    usage: usageOf(run),
    status: run.status,
    stage: run.status !== "solving" ? null : run.jobStatus === "queued" ? "queued" : run.jobStage,
    progress: progressOf(run),
    problem: run.problem,
    failure: run.failure,
    result: run.result,
    createdAt: run.createdAt,
    finishedAt: run.finishedAt,
    rawOutput: { pinned: run.pinned, keptUntil: run.keptUntil, removedAt: run.rawRemovedAt, rerunOf: run.rerunOf },
    copiedFrom: run.copiedFrom,
    ...acknowledgedOf(run),
  };
}

runs.get("/:id", async (c) => {
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  // Another user's run answers exactly like a missing one, so ids reveal nothing.
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  const wait = await jobWait(c.env, c.var.userId, run.status === "solving" ? run.jobId : null);
  return c.json({ run: runView(run), ...(wait && { wait }) } satisfies RunResponse);
});

/**
 * Cancels a solving run (M8.2, ADR-085). One still waiting for the worker ends at once and counts
 * nothing; one the worker is on is stopped at its next heartbeat, and the time it used counts
 * when the worker reports it. Answers the run as it is now; cancelling twice changes nothing.
 */
runs.post("/:id/cancel", async (c) => {
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  if (run.status !== "solving") {
    return c.json({ error: "The run has already finished, so there is nothing to cancel." }, 409);
  }
  await cancelRun(c.env.DB, c.var.userId, run.id);
  const now = await getRun(c.env.DB, c.var.userId, run.id);
  if (now === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ run: runView(now) } satisfies RunResponse);
});

/**
 * Deletes a run that has ended, with its results, files, reports and shared link (M22.18,
 * ADR-397). It cannot be undone. The solver time it used stays on the usage ledger, the other runs
 * keep their numbers, and its mesh stays while a named mesh or another run uses it. A run that is
 * still solving is cancelled first; one whose report is being made waits for it.
 */
runs.delete("/:id", refusesInTrash("run"), async (c) => {
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  const deletion = deleteRun(c.env.DB, c.env.FILES, c.var.userId, run);
  // Seen through when the page that asked is closed before the answer: the rows go first, and
  // nothing comes back for the files.
  seamOf(c).waitUntil?.(deletion.catch(() => undefined));
  const outcome = await deletion;
  if (outcome === "missing") return c.json({ error: NOT_FOUND }, 404);
  if (outcome === "busy") {
    const error =
      run.status === "solving"
        ? "The run is still solving. Cancel it and wait until it has stopped, then delete it."
        : "A report of this run is being made. Wait for it to finish, then delete the run.";
    return c.json({ error }, 409);
  }
  return c.body(null, 204);
});

/** The solver log written after chunk ?after= (0 for the whole log), for polling while it runs. */
runs.get("/:id/log", async (c) => {
  const raw = c.req.query("after") ?? "0";
  const after = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(after)) {
    return c.json({ error: "?after= must be a whole number of log chunks, 0 or more." }, 400);
  }
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  const log = await readJobLog(c.env.DB, c.var.userId, run.jobId, after);
  return c.json(log satisfies RunLogResponse);
});

/** The signed-in user's run if it has succeeded, or the response that says why not. */
async function succeededRun(c: Context<SessionEnv>): Promise<Run | Response> {
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id") ?? "");
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  if (run.status !== "succeeded") {
    const why =
      run.status === "solving"
        ? "The run is still solving. Results appear when it has finished."
        : run.status === "cancelled"
          ? "The run was cancelled, so it has no results to show. Run it again for results."
          : "The run failed, so it has no results to show. Fix what its message says and run again.";
    return c.json({ error: why }, 409);
  }
  return run;
}

const missing = (file: string) =>
  Response.json(
    { error: `The result file ${file} of this run is missing from storage. Run the simulation again.` },
    { status: 500 },
  );

const binary = (body: ReadableStream, size: number) =>
  new Response(body, {
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(size) },
  });

const RESULT_HEADER = 16;
const RESULT_FIELD = 36;

/**
 * A result set's viewer file (M21.4, ADR-317): with no set, or set 1, the run's fields.bin or
 * nodes.bin, which every run has; a later set of a run of load cases has fields-<set>.bin and
 * nodes-<set>.bin, which the run stored. A 404 for a set the run does not have.
 */
function setFile(run: Run, kind: "fields" | "nodes", set: string | undefined): RunFile | Response {
  if (set === undefined || set === "1") return `${kind}.bin`;
  const name = `${kind}-${set}.bin`;
  if (!/^[1-9][0-9]?$/.test(set) || !run.files.includes(name)) {
    return Response.json({ error: `This run has no result set ${set}.` }, { status: 404 });
  }
  return name;
}

/**
 * The viewer's files of a succeeded run, read from its owner's storage. The owner's routes below
 * and the share link's (routes/shareLinks.ts, M8.7) serve the same files through these.
 */
export const resultFiles = {
  /** One of the run's viewer files: surface.bin or fields.bin. */
  async file(files: R2Bucket, run: Run, file: RunFile): Promise<Response> {
    const object = await files.get(runFileKey(run, file));
    if (object === null) return missing(file);
    return binary(object.body, object.size);
  },

  /** A result set's values at each surface vertex: ``set`` from ?set=, absent for the first (M21.4). */
  async fields(files: R2Bucket, run: Run, set: string | undefined): Promise<Response> {
    const file = setFile(run, "fields", set);
    return file instanceof Response ? file : resultFiles.file(files, run, file);
  },

  /**
   * The run's volume mesh (packages/spec/volume-mesh.md): the mesh it was solved on, which runs
   * share and never change (ADR-047), for cut planes (M3.4, ADR-053).
   */
  async mesh(files: R2Bucket, run: Run): Promise<Response> {
    const object = await files.get(meshFileKey({ id: run.meshId, spaceId: run.spaceId, filesAt: run.meshFilesAt }, "mesh.bin"));
    if (object === null) return missing("mesh.bin");
    return binary(object.body, object.size);
  },

  /**
   * Result values at every node of the run's mesh (packages/spec/result-fields.md, vertex v is
   * node v of mesh.bin), for cut planes (M3.4, ADR-053). With a field name the reply is a
   * result-fields file holding that one field, read from storage by range, so the viewer fetches
   * only what it draws: on the largest models the whole file is hundreds of megabytes.
   */
  async nodes(files: R2Bucket, run: Run, name: string | undefined, set?: string): Promise<Response> {
    const file = setFile(run, "nodes", set);
    if (file instanceof Response) return file;
    if (!run.files.includes("nodes.bin")) {
      return Response.json(
        {
          error:
            "This run was solved before ClearFEA kept results inside the body, so it cannot be cut. Run the simulation again to use a cut plane.",
        },
        { status: 404 },
      );
    }
    const key = runFileKey(run, file);
    if (name === undefined) {
      const object = await files.get(key);
      if (object === null) return missing(file);
      return binary(object.body, object.size);
    }
    const head = await files.get(key, { range: { offset: 0, length: RESULT_HEADER } });
    if (head === null) return missing(file);
    const header = new DataView(await head.arrayBuffer());
    const nodes = header.getUint32(8, true);
    const count = header.getUint32(12, true);
    const tableBytes = count * RESULT_FIELD;
    const table = await files.get(key, { range: { offset: RESULT_HEADER, length: tableBytes } });
    if (table === null) return missing(file);
    const rows = new Uint8Array(await table.arrayBuffer());
    let offset = RESULT_HEADER + tableBytes;
    for (let k = 0; k < count; k++) {
      const row = rows.subarray(k * RESULT_FIELD, (k + 1) * RESULT_FIELD);
      const components = new DataView(row.buffer, row.byteOffset + 32, 4).getUint32(0, true);
      const length = nodes * components * 4;
      const rowName = new TextDecoder().decode(row.subarray(0, 16)).replace(/\0+$/, "");
      if (rowName !== name) {
        offset += length;
        continue;
      }
      const values = await files.get(key, { range: { offset, length } });
      if (values === null) return missing(file);
      // The same layout with a one-row table: header, this field's row, its values.
      const prefix = new Uint8Array(RESULT_HEADER + RESULT_FIELD);
      prefix.set(new Uint8Array(header.buffer));
      new DataView(prefix.buffer).setUint32(12, 1, true);
      prefix.set(row, RESULT_HEADER);
      const reader = values.body.getReader();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(prefix);
        },
        async pull(controller) {
          const chunk = await reader.read();
          if (chunk.done) controller.close();
          else controller.enqueue(chunk.value);
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      return binary(body, prefix.length + length);
    }
    return Response.json({ error: `This run has no result field named ${name}.` }, { status: 404 });
  },
};

/** Serves one of a finished run's viewer files; a run that has not succeeded has none. */
async function viewerFile(c: Context<SessionEnv>, file: RunFile): Promise<Response> {
  const run = await succeededRun(c);
  return run instanceof Response ? run : resultFiles.file(c.env.FILES, run, file);
}

/** The mesh's outer surface, in the display mesh format (packages/spec/display-mesh.md). */
runs.get("/:id/surface", (c) => viewerFile(c, "surface.bin"));

/** Result values at each surface vertex (packages/spec/result-fields.md); ?set=<k> a result set's (M21.4). */
runs.get("/:id/fields", async (c) => {
  const run = await succeededRun(c);
  return run instanceof Response ? run : resultFiles.fields(c.env.FILES, run, c.req.query("set"));
});

/** The volume mesh the run was solved on, for cut planes (M3.4, ADR-053). */
runs.get("/:id/mesh", async (c) => {
  const run = await succeededRun(c);
  return run instanceof Response ? run : resultFiles.mesh(c.env.FILES, run);
});

/** Result values at every node of the run's mesh, whole or with ?field=<name> one field; ?set=<k> a result set's (M21.4). */
runs.get("/:id/nodes", async (c) => {
  const run = await succeededRun(c);
  return run instanceof Response ? run : resultFiles.nodes(c.env.FILES, run, c.req.query("field"), c.req.query("set"));
});

/** The run's files the owner may read as text. */
export const TEXT_FILES: readonly string[] = ["deck.inp", "solver.log"] satisfies RunFile[];

/**
 * The run's solver input or solver log as plain text, shown in the browser, or with ?download=1
 * saved as a file. Both exist for a failed run too once the solver has started. The raw solver
 * output, results.frd and results.dat, is only downloaded, and only while it is kept (M8.6).
 */
runs.get("/:id/files/:name", async (c) => {
  const name = c.req.param("name") as RunFile;
  const raw = RAW_OUTPUT.includes(name);
  if (!TEXT_FILES.includes(name) && !raw) {
    return c.json(
      { error: "Only deck.inp, solver.log, results.frd and results.dat of a run can be viewed or downloaded." },
      404,
    );
  }
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  if (run.status === "solving") {
    return c.json({ error: "The run is still solving. Its input and log are stored when it has finished." }, 409);
  }
  if (!run.files.includes(name)) {
    return c.json(
      { error: `This run has no ${name}: it stopped before the solver started. Its message says what to fix.` },
      404,
    );
  }
  if (raw && run.rawRemovedAt !== null) {
    return c.json({ error: RAW_REMOVED(run) }, 410);
  }
  const object = await c.env.FILES.get(runFileKey(run, name));
  if (object === null) {
    return c.json({ error: `The file ${name} of this run is missing from storage. Run the simulation again.` }, 500);
  }
  const filename = `clearfea-run-${run.id.slice(0, 8)}-${name}`;
  if (raw) {
    return c.body(object.body, 200, {
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(object.size),
    });
  }
  const disposition = c.req.query("download") === "1" ? "attachment" : "inline";
  return c.body(object.body, 200, {
    // Plain text that is never sniffed as HTML: the deck carries names the user typed.
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    "Content-Disposition": `${disposition}; filename="${filename}"`,
    "Content-Length": String(object.size),
  });
});

/** The files a run's bundle gathers (M21.11), in this order: its solver input and log, and its
 * raw solver output. CalculiX's status and convergence files (.sta, .cvg) are not stored. */
export const BUNDLE_FILES: readonly RunFile[] = ["deck.inp", "solver.log", "results.frd", "results.dat"];

/**
 * A finished run's solver files in one ZIP (SPEC 11.9; M21.11, ADR-307), in a folder named for
 * the run: deck.inp, solver.log, results.frd and results.dat, those of them the run has, read
 * from storage as the archive is written (packages/spec/src/zip.ts). The owner's alone, as each
 * file is. A run whose raw output the daily sweep removed answers 410, as its raw files do (its
 * deck and log are still downloaded one by one), and a run the solver never started has none.
 */
runs.get("/:id/bundle", async (c) => {
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  if (run.status === "solving") {
    return c.json({ error: "The run is still solving. Its solver files are stored when it has finished." }, 409);
  }
  if (run.rawRemovedAt !== null) return c.json({ error: RAW_REMOVED(run) }, 410);
  const names = BUNDLE_FILES.filter((name) => run.files.includes(name));
  if (names.length === 0) {
    return c.json({ error: "This run has no solver files: it stopped before the solver started. Its message says what to fix." }, 404);
  }
  // Every file's size first, so that a missing one fails before the archive starts.
  const sized: { name: RunFile; size: number }[] = [];
  for (const name of names) {
    const head = await c.env.FILES.head(runFileKey(run, name));
    if (head === null) {
      return c.json({ error: `The file ${name} of this run is missing from storage. Run the simulation again.` }, 500);
    }
    sized.push({ name, size: head.size });
  }
  const folder = `clearfea-run-${run.id.slice(0, 8)}`;
  const modified = new Date(run.finishedAt ?? run.createdAt);
  const files = c.env.FILES;
  async function* entries(): AsyncGenerator<ZipEntry> {
    for (const { name, size } of sized) {
      const object = await files.get(runFileKey(run as Run, name));
      if (object === null) throw new Error(`The file ${name} of this run went missing from storage while it was sent.`);
      yield { path: `${folder}/${name}`, modified, content: { stream: object.body, size } };
    }
  }
  return new Response(zipStream(entries()), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${folder}-solver-files.zip"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

const RAW_REMOVED = (run: Run) =>
  `The raw solver output of this run was removed on ${run.rawRemovedAt?.slice(0, 10)}, ` +
  "after the retention period, because the run was not pinned. Run it again to regenerate it.";

/**
 * Pins the run, so its raw solver output is kept past the retention period, or unpins it
 * (M8.6, ADR-086). A run whose raw output was already removed cannot be pinned.
 */
runs.put("/:id/pin", async (c) => {
  const body = await readBody(c.req.raw, validatePinRunRequest, "PinRunRequest", "simulation.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  if (body.value.pinned && !(await setRunPinned(c.env.DB, c.var.userId, run.id, true))) {
    return c.json({ error: RAW_REMOVED(run) }, 409);
  }
  if (!body.value.pinned) await setRunPinned(c.env.DB, c.var.userId, run.id, false);
  const updated = await getRun(c.env.DB, c.var.userId, run.id);
  if (updated === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ run: runView(updated) } satisfies RunResponse);
});

/**
 * Solves a finished run's frozen spec again on the same mesh, as a new run of the same
 * simulation, to regenerate raw solver output the sweep removed (M8.6, ADR-086). The setup is
 * the run's, not the simulation's current one, so the new raw output belongs to the same
 * results. The new run is estimated and counted like any other, on the run's machine size while
 * that size exists, else the recommended one. It
 * keeps the run's stop-limit multiplier, or takes the default for a run from before M8.3.
 */
runs.post("/:id/rerun", launchesMachines, refusesInTrash("run"), async (c) => {
  const run = await getRun(c.env.DB, c.var.userId, c.req.param("id"));
  if (run === null) return c.json({ error: NOT_FOUND }, 404);
  if (run.status === "solving") {
    return c.json({ error: "The run is still solving. Run it again when it has finished." }, 409);
  }
  const [latest] = await listRuns(c.env.DB, c.var.userId, run.simulationId, 1);
  if (latest?.status === "solving") {
    return c.json({ error: "The simulation is already being solved. Wait for that run to finish." }, 409);
  }
  const mesh = await getMesh(c.env.DB, c.var.userId, run.meshId);
  if (mesh === null || mesh.status !== "ready" || mesh.nodeCount === null || mesh.elementCount === null) {
    return c.json({ error: "The mesh this run was solved on is no longer available, so it cannot be run again." }, 409);
  }
  // The mesh's quality gate holds a rerun as it would hold a run today (M20.9a): the warnings the
  // run's user acknowledged for that mesh stay acknowledged, since the mesh has not changed. One
  // exception (M20.36, ADR-266 item 6): a run that started without being asked, on a mesh held now
  // only because its record does not count each body's warned elements (a mesh of several bodies
  // made before M20.36), is solved again as it ran, since the rule of its time did not ask and a
  // rerun has no box to tick.
  const acknowledged = run.mesh.warningsAcknowledged === true;
  const held = meshWarningsHeld(mesh.quality, mesh.elementCount);
  const asItRan = held !== null && !held.mesh && held.bodies.length === 0 && held.bodiesUnknown;
  const gateProblem = meshGateProblem(mesh.quality, mesh.elementCount, acknowledged || asItRan);
  if (gateProblem !== null) return c.json({ error: gateProblem }, 409);
  // First-order elements stay blocked for a structural rerun (SPEC 4.1, 10.5 row 10; M20.13a),
  // a run from before M20.13a included; the verification account's harness alone runs them.
  const linear =
    c.var.userId === VERIFICATION_USER_ID ? null : firstOrderProblem({ analysis: run.spec.analysis, mesh: { ...run.spec.mesh, order: mesh.order } });
  if (linear !== null) return c.json({ error: linear }, 409);
  const solver = specSolver(run.spec);
  const kind = specRunKind(run.spec);
  // Its size is judged by its degrees of freedom with this solver and analysis (M24.34, ADR-398),
  // a mesh with hexahedra by what its hexahedral nodes need (M20.50, ADR-292).
  const counts = meshCounts({ ...mesh, elementCount: mesh.elementCount, nodeCount: mesh.nodeCount });
  const cannot = runSolverProblem(solver, kind);
  if (cannot !== null) return c.json({ error: cannot }, 409);
  const estimated = estimateRun(meshNodes(counts), mesh.order, await listMachineSizes(c.env.DB, switchedSizesOnly(c.env)), solver, kind);
  const size = (run.machineSize === null ? undefined : runSize(estimated, run.machineSize)) ?? runSize(estimated);
  if (size === undefined) throw new Error("No machine sizes are configured.");
  // Sorted into a lane as a new run is, by its estimate now (SPEC 10.4; M23.2a, ADR-368), and held
  // to its lane's time as a new run is (M23.3a, ADR-379).
  const sorted = await sortRun(c.env.DB, estimated, { nodes: meshNodes(counts), order: mesh.order, elements: mesh.elementCount, solver, kind });
  if ("error" in sorted) return c.json({ error: sorted.error }, 409);
  // The solver's own ceiling after the lane, whose words give the size this server takes.
  const tooLarge = solverLimitProblem(solver, counts, kind);
  if (tooLarge !== null) return c.json({ error: tooLarge }, 409);
  const estimate = { ...estimated, seconds: sorted.seconds };
  // On the live site, no machine may be startable or the month's machine hours used up (M10.7).
  const noMachine = await machineRefusal(c.env);
  if (noMachine !== null) return c.json({ error: noMachine }, 409);
  const full = await queueRefusal(
    seamOf(c).ext,
    c.env,
    {
      userId: c.var.userId,
      type: "solve",
      geometrySha256: await simulationGeometrySha256(c.env.DB, c.var.userId, run.simulationId),
      estimateSeconds: estimate.seconds,
      memoryBytes: estimate.memoryBytes,
      lane: sorted.lane,
    },
    requestMeta(c.req.raw),
  );
  if (full !== null) return refused(c, full);
  const multiplier = run.stopLimit?.multiplier ?? DEFAULT_STOP_MULTIPLIER;
  const created = await createRun(c.env.DB, c.var.userId, {
    simulationId: run.simulationId,
    meshId: mesh.id,
    spec: run.spec,
    machine: simulatedMachine(size),
    estimate,
    stopLimit: { multiplier, seconds: stopLimitSeconds(estimate.seconds, multiplier, sorted.stopSeconds) },
    lane: sorted.lane,
    rerunOf: run.id,
    fallbackSolver: fallbackSolver(solver, counts, kind),
    // Kept only where the gate asks for it today (ADR-265 item 4).
    warningsAcknowledged: acknowledged && held !== null,
    // A re-run runs as its run ran (M20.13b): it carries the Warnings that run's user acknowledged
    // and is not asked again (M21.8, ADR-310).
    acknowledgedWarnings: run.acknowledgedWarnings,
  });
  if (created === null) {
    return c.json({ error: "The mesh or the machine sizes changed meanwhile. Try running it again." }, 409);
  }
  return c.json({ run: runView(created.run) } satisfies RunResponse, 201);
});
