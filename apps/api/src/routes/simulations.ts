// SPDX-License-Identifier: AGPL-3.0-or-later
// The signed-in user's simulations and their SimulationSpec (M1.4, ADR-026).
// Shapes: packages/spec/schemas/simulation.schema.json.

import {
  type DisplayMesh,
  type ErrorResponse,
  DisplayMeshError,
  bearingChecks,
  heldCheck,
  parseDisplayMesh,
  runChecks,
  unacknowledged,
  chosenMeshId,
  type CreateMeshRequest,
  type CreateRunRequest,
  type CreateSimulationRequest,
  checkSimulationSpec,
  DEFAULT_STOP_MULTIPLIER,
  fallbackSolver,
  type EstimateResponse,
  type MeshCounts,
  meshCounts,
  meshNodes,
  localScopes,
  localSizeParams,
  meshMadeWith,
  type MeshResponse,
  namedMeshes,
  runSpec,
  bodyLabels,
  meshGateProblem,
  meshWarningsNeedAcknowledgement,
  preRunProblems,
  type RunListResponse,
  AnalysisTypeValues,
  type AnalysisType,
  MAX_MODES,
  type RunEstimate,
  type RunKind,
  runSolverProblem,
  type RunResponse,
  type SimulationMeshResponse,
  type SimulationMeshesResponse,
  emptySimulationSpec,
  type SimulationListResponse,
  type SimulationResponse,
  type SimulationSpec,
  type SimulationView,
  type Solver,
  solverLimitProblem,
  SolverValues,
  specRunKind,
  specSolver,
  stopLimitSeconds,
  type ViewListResponse,
  defaultReportOptions,
  defaultReportTitle,
  isUnitSystem,
  unitsTable,
  storedReportOptions,
  authorTextOf,
  type ReportOptionsResponse,
  validateReportOptions,
  type ViewResponse,
  holdsEdges,
  sameMeshSettings,
  setupVersion,
  sizingSetMissing,
  frozenBonds,
  type Topology,
  validateCreateMeshRequest,
  validateCreateRunRequest,
  validateCreateSimulationRequest,
  validateSaveViewRequest,
  validateSimulationChange,
  validateSimulationModeChange,
  validateSimulationSpec,
  validateTopology,
  withFingerprints,
  withSelections,
  firstOrderProblem,
  lengthMetres,
  lengthQuantity,
  type PrepareJobResponse,
  type PrepRecipe,
  redetectedBonds,
  validateApplyBondDetectionRequest,
  validateDetectBondsRequest,
  validatePrepareResult,
} from "@clearfea/spec";
import { Hono } from "hono";
import { estimateRun, runSize, simulatedMachine } from "../billing/estimate";
import { readBody } from "../body";
import { type Geometry, getGeometry } from "../db/geometries";
import { geometryFileKey, preparationFileKey } from "../db/storedFiles";
import {
  createMesh,
  findReusableMesh,
  linkMesh,
  type Mesh,
  type MeshMaking,
  meshSettingsHash,
  simulationMesh,
  simulationMeshes,
} from "../db/meshes";
import { machineRefusal } from "../launcher";
import { listMachineSizes, machineSizeExists, switchedSizesOnly } from "../db/machines";
import { createRun, listRuns } from "../db/runs";
import { getPreparation } from "../db/preparations";
import { createJob, getJob } from "../db/jobs";
import { VERIFICATION_USER_ID } from "../session/verification";
import { importHealing, jobAnswer, notPreparable } from "./preparations";
import { withImportHealing } from "../jobs/recipe";
import {
  createSimulation,
  getSimulation,
  listSimulations,
  renameSimulation,
  type Simulation,
  saveSpec,
  setSimulationMode,
} from "../db/simulations";
import { titleBlockNames } from "../db/profile";
import { getProject, inTrash } from "../db/projects";
import { getReportOptions, saveReportOptions } from "../db/report";
import { deleteGeneratedMesh } from "../db/deletions";
import { deleteView, listViews, saveView } from "../db/views";
import type { Env } from "../env";
import { jobWait } from "../jobs/wait";
import { runLanes, sortRun } from "../jobs/lanes";
import { launchesMachines, queueRefusal, refused } from "../jobs/limits";
import { requestMeta, seamOf } from "../seam";
import { requireUser, type SessionEnv } from "../session";
import { mappings } from "./mappings";
import { meshEstimateRefusal, meshView } from "./meshes";
import { projectUnitSystem } from "./projects";
import { runView } from "./runs";
import { IN_TRASH, refusesInTrash } from "./trash";

export const simulations = new Hono<SessionEnv>();

simulations.use("*", requireUser);

const NOT_FOUND = "There is no simulation with that id in your account.";
/** A run that names its solver threads, from any account but the verification account (M23.4a, ADR-324). */
export const THREADS_REFUSED =
  "A run's solver threads are set by the server, not by the run. Leave threads out of the request and run again.";

/** A save from a setup that is no longer the stored one (HTTP 412; M24.37, ADR-407). */
export const SETUP_CHANGED =
  "This setup was changed in another tab or window after you opened it here, so your last change was not saved. Reload the setup, then make your change again.";

export function view(simulation: Simulation): SimulationView {
  return {
    id: simulation.id,
    name: simulation.name,
    geometryId: simulation.geometryId,
    // The preparation of the geometry it is set up on (SPEC 3.8, M20.3d).
    preparationId: simulation.preparationId,
    spec: simulation.spec,
    createdAt: simulation.createdAt,
    updatedAt: simulation.updatedAt,
    // Simple or Advanced for this simulation, or null to follow the owner's (M19.2d, ADR-183).
    mode: simulation.mode,
  };
}

/** Where a preparation's own files are: its folder (null for a first preparation) and, for a copy's, the files it names. */
type PreparationFiles = { folder: string | null; filesAt: string | null };

/**
 * The topology.json of a preparation of the geometry, or a plain-language reason it cannot be read:
 * the geometry's own for its first preparation (no folder), else the preparation's (M20.3d),
 * wherever it is stored when the geometry is a copy's (M20.3e).
 */
async function topologyOf(
  env: Env,
  geometry: Geometry,
  preparation: PreparationFiles | null = null,
): Promise<{ topology: Topology } | { error: string }> {
  const object = await env.FILES.get(
    preparation === null || preparation.folder === null
      ? geometryFileKey(geometry, "topology.json")
      : preparationFileKey(geometry, { folder: preparation.folder, filesAt: preparation.filesAt }, "topology.json"),
  );
  const checked = object === null ? null : validateTopology(await object.json());
  if (checked === null || !checked.ok) {
    return {
      error: "The topology of this geometry is missing or unreadable. Upload the file again.",
    };
  }
  return { topology: checked.value };
}

/**
 * The preparation a simulation is set up on (M20.3c): null for a simulation earlier code made
 * without one, whose files are its geometry's.
 */
async function preparationOf(db: D1Database, userId: string, simulation: Simulation): Promise<PreparationFiles | null> {
  if (simulation.preparationId === null) return null;
  const preparation = await getPreparation(db, userId, simulation.preparationId);
  if (preparation?.geometryId !== simulation.geometryId) throw new Error("A simulation's preparation is not of its geometry.");
  return { folder: preparation.folder, filesAt: preparation.filesAt };
}

/**
 * The display mesh of a preparation of the geometry (the geometry's own for its first), which the
 * supports' check before a run reads (M21.8, ADR-310); null when it is missing or unreadable, which
 * leaves that check to the deck generator.
 */
async function displayOf(env: Env, geometry: Geometry, preparation: PreparationFiles | null): Promise<DisplayMesh | null> {
  const object = await env.FILES.get(
    preparation === null || preparation.folder === null
      ? geometryFileKey(geometry, "display.bin")
      : preparationFileKey(geometry, { folder: preparation.folder, filesAt: preparation.filesAt }, "display.bin"),
  );
  if (object === null) return null;
  try {
    return parseDisplayMesh(await object.arrayBuffer());
  } catch (error) {
    if (error instanceof DisplayMeshError) return null;
    throw error;
  }
}

/** The topology of the preparation the simulation is set up on, whose tags its setup names. */
async function simulationTopology(env: Env, userId: string, simulation: Simulation, geometry: Geometry) {
  return topologyOf(env, geometry, await preparationOf(env.DB, userId, simulation));
}

/**
 * True when ``spec`` holds the stored setup's Re-detect result unchanged (M20.13a): the same
 * bondDetection and the same pairs in the same order with the same area, gap and overlap; only
 * each pair's review may differ.
 */
function sameDetection(spec: SimulationSpec, stored: SimulationSpec): boolean {
  const [asked, kept] = [spec.bondDetection, stored.bondDetection];
  if (asked === undefined || kept === undefined) return false;
  if (
    asked.tolerance.value !== kept.tolerance.value ||
    asked.tolerance.unit !== kept.tolerance.unit ||
    asked.preparationId !== kept.preparationId ||
    asked.redetected !== kept.redetected
  ) {
    return false;
  }
  const [mine, theirs] = [spec.bonds ?? [], stored.bonds ?? []];
  return (
    mine.length === theirs.length &&
    mine.every((b, i) => {
      const s = theirs[i];
      return (
        s !== undefined &&
        b.faces[0] === s.faces[0] &&
        b.faces[1] === s.faces[1] &&
        b.area === s.area &&
        b.gap === s.gap &&
        b.overlap === s.overlap
      );
    })
  );
}

/** Problems with a spec for this geometry, joined into one message; null when there are none. */
function specProblem(spec: SimulationSpec, topology: Topology): string | null {
  const problems = checkSimulationSpec(spec, topology);
  return problems.length === 0 ? null : `The setup cannot be saved: ${problems.join(" ")}`;
}

simulations.post("/", async (c) => {
  const body = await readBody(
    c.req.raw,
    validateCreateSimulationRequest,
    "CreateSimulationRequest",
    "simulation.schema.json",
  );
  if ("error" in body) return c.json({ error: body.error }, 400);
  const request: CreateSimulationRequest = body.value;
  const geometry = await getGeometry(c.env.DB, c.var.userId, request.geometryId);
  if (geometry === null) {
    return c.json({ error: "There is no geometry with that id in your account." }, 404);
  }
  if (await inTrash(c.env.DB, c.var.userId, "project", geometry.projectId)) return c.json({ error: IN_TRASH }, 409);
  if (geometry.status !== "ready") {
    const why =
      geometry.status === "failed" || geometry.status === "cancelled"
        ? `The geometry's import ${geometry.status === "failed" ? "failed" : "was cancelled"}, so it cannot be simulated. Upload the file again.`
        : "Confirm the geometry's length unit before creating a simulation on it.";
    return c.json({ error: why }, 409);
  }
  if (request.spec !== undefined && request.spec.geometryId !== geometry.id) {
    return c.json({ error: "The spec's geometryId must be the geometry the simulation is created on." }, 400);
  }
  // The preparation asked for (M20.22, ADR-243): one of this geometry's, as the user may read it;
  // absent, the first preparation, whose topology is the geometry's own.
  let preparation: (PreparationFiles & { id: string }) | null = null;
  if (request.preparationId !== undefined) {
    const asked = await getPreparation(c.env.DB, c.var.userId, request.preparationId);
    if (asked === null || asked.geometryId !== geometry.id) {
      return c.json({ error: "The geometry has no preparation with that id. Choose one of its preparations and try again." }, 400);
    }
    preparation = { id: asked.id, folder: asked.folder, filesAt: asked.filesAt };
  }
  const read = await topologyOf(c.env, geometry, preparation);
  if ("error" in read) return c.json({ error: read.error }, 500);
  // Items scoped by a saved selection hold its tags (M20.10d, ADR-231).
  const spec = withSelections(request.spec ?? emptySimulationSpec(geometry.id, read.topology));
  const problem = specProblem(spec, read.topology);
  if (problem !== null) return c.json({ error: problem }, 400);
  // Only Re-detect writes found bonds (M20.13a): a new setup takes its preparation's own.
  if (spec.bondDetection !== undefined) {
    return c.json({ error: "A new setup takes its preparation's bonds: leave bondDetection out, and Re-detect the bonds once it is made." }, 400);
  }
  const created = await createSimulation(c.env.DB, c.var.userId, {
    id: crypto.randomUUID(),
    name: request.name,
    // Set up on the preparation asked for, else the first, whose topology is the geometry's
    // (SPEC 3.4 rule 1, M20.3d; M20.22).
    spec: withFingerprints(spec, read.topology),
    preparationId: preparation?.id,
  });
  if (created === null) {
    return c.json({ error: "The geometry's unit was changed meanwhile. Confirm it and try again." }, 409);
  }
  return c.json({ simulation: view(created) } satisfies SimulationResponse, 201);
});

simulations.get("/", async (c) => {
  const list = await listSimulations(c.env.DB, c.var.userId, {
    geometryId: c.req.query("geometryId"),
    projectId: c.req.query("projectId"),
  });
  return c.json({ simulations: list.map(view) } satisfies SimulationListResponse);
});

simulations.get("/:id", async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  // Another user's simulation answers exactly like a missing one, so ids reveal nothing.
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ simulation: view(simulation) } satisfies SimulationResponse);
});

/** Renames the simulation (M15.1); the name is what the workbench tree and the report show. */
simulations.patch("/:id", refusesInTrash("simulation"), async (c) => {
  const body = await readBody(c.req.raw, validateSimulationChange, "SimulationChange", "simulation.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const name = body.value.name.trim();
  if (name === "") return c.json({ error: "A simulation needs a name. Type one and save it again." }, 400);
  const renamed = await renameSimulation(c.env.DB, c.var.userId, c.req.param("id"), name);
  if (renamed === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ simulation: view(renamed) } satisfies SimulationResponse);
});

/** The versions an If-Match header names (RFC 9110, 13.1.1), or null without one, or with "*", which any setup meets. */
function namedVersions(header: string | undefined): string[] | null {
  if (header === undefined || header.trim() === "*") return null;
  return header.split(",").map((tag) => tag.trim().replace(/^(?:W\/)?"(.*)"$/, "$1"));
}

/** How often a save is judged again because another was written while it was being read and checked. */
const SAVE_TRIES = 4;

/**
 * Replaces the simulation's whole setup. `If-Match` names the versions of it the edit started from
 * (`setupVersion`; several where the browser has had no answer to an earlier save of its own): with
 * any other setup stored by now, the save is refused (412) and nothing changes, so that two tabs do
 * not write over each other (M24.37, ADR-407). A setup stored already is taken again, whatever it
 * is said to start from. Without the header, as scripts send it, the setup is replaced whatever is
 * stored.
 */
simulations.put("/:id/spec", refusesInTrash("simulation"), async (c) => {
  const body = await readBody(c.req.raw, validateSimulationSpec, "SimulationSpec", "simulation.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  // Items scoped by a saved selection hold its tags, written again from it on every save (M20.10d, ADR-231).
  const spec = withSelections(body.value);
  const from = namedVersions(c.req.header("If-Match"));
  // A setup stored between the reading and the writing here is judged as any other is: another
  // tab's refuses the save, and this tab's own earlier save, which the header names, does not.
  for (let tries = 0; tries < SAVE_TRIES; tries++) {
    const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
    if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
    if (spec.geometryId !== simulation.geometryId) {
      return c.json(
        { error: "A simulation stays on the geometry it was created on; the spec's geometryId cannot change." },
        400,
      );
    }
    const geometry = await getGeometry(c.env.DB, c.var.userId, simulation.geometryId);
    if (geometry === null) throw new Error("A simulation's geometry disappeared.");
    const read = await simulationTopology(c.env, c.var.userId, simulation, geometry);
    if ("error" in read) return c.json({ error: read.error }, 500);
    // Every assignment is stored with its tag and its fingerprint (SPEC 3.4 rule 1, M20.3d).
    const setup = withFingerprints(spec, read.topology);
    // Before the setup itself is judged: one from another preparation has tags this one may lack.
    if (from !== null) {
      const now = setupVersion(simulation.spec, simulation.preparationId);
      if (!from.includes(now) && setupVersion(setup, simulation.preparationId) !== now) return c.json({ error: SETUP_CHANGED }, 412);
    }
    const problem = specProblem(spec, read.topology);
    if (problem !== null) return c.json({ error: problem }, 400);
    // Bonds found by Re-detect (M20.13a): only Re-detect writes them and their tolerance. A saved
    // setup keeps them exactly as stored, the review of each pair excepted, so no tolerance and no
    // pair reaches a run that Re-detect did not find (second read of M20.13a).
    const detection = spec.bondDetection;
    if (detection !== undefined && !sameDetection(spec, simulation.spec)) {
      return c.json(
        {
          error:
            "The setup's bonds and their detection tolerance are written by Re-detect only. Re-detect the bonds under Bonds, or leave bondDetection out to use the preparation's own.",
        },
        400,
      );
    }
    const saved = await saveSpec(c.env.DB, c.var.userId, simulation.id, setup, from === null ? undefined : simulation);
    if (saved === null) return c.json({ error: NOT_FOUND }, 404);
    if (saved !== "changed") return c.json({ simulation: view(saved) } satisfies SimulationResponse);
  }
  return c.json({ error: SETUP_CHANGED }, 412);
});

/**
 * The recipe of the preparation a simulation is on, as a prepare job is given it: a recipe's own,
 * or for a first preparation the import's (its healing options, SPEC 3.8 rule 1).
 */
async function preparationRecipe(env: Env, userId: string, simulation: Simulation, geometry: Geometry): Promise<PrepRecipe> {
  const preparation = simulation.preparationId === null ? null : await getPreparation(env.DB, userId, simulation.preparationId);
  const recipe = (preparation?.recipe ?? null) as PrepRecipe | null;
  return recipe ?? withImportHealing({ version: 1, steps: [] }, await importHealing(env.FILES, geometry));
}

/**
 * Re-detect (SPEC 7.1 item 2, M20.13a, ADR-249): finds the bonds of the simulation's preparation
 * again at the detection tolerance asked, by a preview of the preparation's recipe (a prepare job
 * in the light lane, which draws no solver time and stores nothing). The tolerance is a length
 * greater than zero and under 1 % of the model's size, as the worker checks it too. Answered with
 * the job (PrepareJobResponse, 201), followed at /api/geometries/:id/prepare-jobs/:jobId; PUT
 * /bonds/detection with its id writes the bonds it found into the setup.
 */
simulations.post("/:id/bonds/detect", launchesMachines, refusesInTrash("simulation"), async (c) => {
  const body = await readBody(c.req.raw, validateDetectBondsRequest, "DetectBondsRequest", "simulation.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const geometry = await getGeometry(c.env.DB, c.var.userId, simulation.geometryId);
  if (geometry === null) throw new Error("A simulation's geometry disappeared.");
  const why = notPreparable(geometry);
  if (why !== null) return c.json({ error: why }, 409);
  if (simulation.preparationId === null) {
    return c.json({ error: "The simulation is not on a preparation yet. Try again in a minute." }, 409);
  }
  const read = await simulationTopology(c.env, c.var.userId, simulation, geometry);
  if ("error" in read) return c.json({ error: read.error }, 500);
  const asked = body.value.tolerance;
  const metres = lengthMetres(asked);
  if (metres === null) {
    return c.json({ error: `The detection tolerance is given in "${asked.unit}", which is not a length unit. Use mm, for example.` }, 400);
  }
  if (!(metres > 0)) return c.json({ error: "The detection tolerance must be greater than zero." }, 400);
  if (metres >= 0.01 * read.topology.size) {
    return c.json(
      {
        error:
          "The detection tolerance is too large for this model: it must be under 1% of the model's size (the diagonal of its box), or faces of the bodies' own features would be taken for bonds. Lower it.",
      },
      400,
    );
  }
  const full = await queueRefusal(
    seamOf(c).ext,
    c.env,
    { userId: c.var.userId, type: "prepare", geometrySha256: geometry.sha256 },
    requestMeta(c.req.raw),
  );
  if (full !== null) return refused(c, full);
  const job = await createJob(c.env.DB, c.var.userId, "prepare", geometry.id, {
    confirmedUnit: geometry.confirmedUnit,
    recipe: await preparationRecipe(c.env, c.var.userId, simulation, geometry),
    preview: true,
    bondTolerance: metres,
  });
  return c.json((await jobAnswer(c.env, c.var.userId, job)) satisfies PrepareJobResponse, 201);
});

/**
 * Writes the bonds a succeeded Re-detect job found into the setup (M20.13a): exactly the pairs
 * found, a pair found again keeping its review (redetectedBonds), with the tolerance and the
 * preparation they were found on. Refused when the job is not a Re-detect of this simulation's
 * preparation as it is now: another geometry's, not finished, or a recipe or counts that differ.
 */
simulations.put("/:id/bonds/detection", refusesInTrash("simulation"), async (c) => {
  const body = await readBody(
    c.req.raw,
    validateApplyBondDetectionRequest,
    "ApplyBondDetectionRequest",
    "simulation.schema.json",
  );
  if ("error" in body) return c.json({ error: body.error }, 400);
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const job = await getJob(c.env.DB, c.var.userId, body.value.jobId);
  const tolerance = job?.params?.bondTolerance;
  if (job === null || job.type !== "prepare" || job.targetId !== simulation.geometryId) {
    return c.json({ error: "This simulation's geometry has no Re-detect job with that id." }, 404);
  }
  // A preparation's own job of the same geometry: the user's, but it found no bonds to take.
  if (typeof tolerance !== "number") {
    return c.json({ error: "That job prepared the geometry and did not re-detect its bonds. Use Re-detect's own job." }, 409);
  }
  if (job.status !== "succeeded") {
    return c.json({ error: "The Re-detect job has not succeeded. Wait for it to finish, or re-detect again." }, 409);
  }
  const result = validatePrepareResult(job.result);
  if (!result.ok) throw new Error("A succeeded Re-detect job's result does not read.");
  // A worker from before M20.13a runs a Re-detect as a plain preview and answers no bonds.
  if (result.value.bonds === undefined) {
    return c.json({ error: "The Re-detect job found no bonds: the solver host ran it on an older worker. Re-detect again." }, 409);
  }
  const geometry = await getGeometry(c.env.DB, c.var.userId, simulation.geometryId);
  if (geometry === null) throw new Error("A simulation's geometry disappeared.");
  const read = await simulationTopology(c.env, c.var.userId, simulation, geometry);
  if ("error" in read) return c.json({ error: read.error }, 500);
  const recipe = await preparationRecipe(c.env, c.var.userId, simulation, geometry);
  const counts = result.value.bodies === read.topology.bodies.length && result.value.faces === read.topology.faces.length;
  // Each pair's faces on the bodies the preparation's topology puts them on: a cheap guard against
  // faces numbered otherwise with the same counts (second read of M20.13a).
  const bodyOf = new Map(read.topology.faces.map((f) => [f.tag, f.bodies?.[0]]));
  const sameFaces = result.value.bonds.every((b) => b.faces.every((face, i) => bodyOf.get(face) === b.bodies[i]));
  if (simulation.preparationId === null || !counts || !sameFaces || JSON.stringify(recipe) !== JSON.stringify(job.params?.recipe)) {
    return c.json(
      { error: "The simulation has moved to another preparation since the bonds were found. Re-detect them again." },
      409,
    );
  }
  const found = redetectedBonds(simulation.spec, read.topology, result.value.bonds, {
    tolerance: lengthQuantity(tolerance),
    preparationId: simulation.preparationId,
  });
  const spec = { ...simulation.spec, ...found };
  const problem = specProblem(spec, read.topology);
  if (problem !== null) return c.json({ error: problem }, 400);
  const saved = await saveSpec(c.env.DB, c.var.userId, simulation.id, withFingerprints(spec, read.topology), simulation);
  if (saved === null) return c.json({ error: NOT_FOUND }, 404);
  if (saved === "changed") return c.json({ error: "The setup was changed while the bonds were being written into it. Re-detect them again." }, 409);
  return c.json({ simulation: view(saved) } satisfies SimulationResponse);
});

/** The latest mesh of the mesh a run of the saved setup uses (M15.2: the chosen named mesh). */
simulations.get("/:id/mesh", async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const mesh = await simulationMesh(c.env.DB, c.var.userId, simulation.id, chosenMeshId(simulation.spec));
  const wait = await jobWait(c.env, c.var.userId, mesh?.status === "meshing" ? mesh.jobId : null);
  return c.json({ mesh: mesh === null ? null : meshView(mesh), ...(wait && { wait }) } satisfies SimulationMeshResponse);
});

/** Each named mesh of the saved setup with its latest mesh (M15.2, ADR-135). */
simulations.get("/:id/meshes", async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const made = await simulationMeshes(c.env.DB, c.var.userId, simulation.id);
  const meshes = await Promise.all(
    namedMeshes(simulation.spec).map(async (named) => {
      const mesh = made.get(named.id) ?? null;
      const wait = await jobWait(c.env, c.var.userId, mesh?.status === "meshing" ? mesh.jobId : null);
      return { meshId: named.id, mesh: mesh === null ? null : meshView(mesh), ...(wait && { wait }) };
    }),
  );
  return c.json({ meshes } satisfies SimulationMeshesResponse);
});

/**
 * Deletes the mesh generated for one named mesh of the simulation (M22.18, ADR-397), by the named
 * mesh's id; its settings are the setup's and stay. It cannot be undone, but the mesh can be
 * generated again. A run solved on the mesh keeps it, so its results still open.
 */
simulations.delete("/:id/meshes/:meshId", refusesInTrash("simulation"), async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const deletion = deleteGeneratedMesh(c.env.DB, c.env.FILES, c.var.userId, simulation.id, c.req.param("meshId"));
  // Seen through when the page that asked is closed before the answer, as a run's deletion is.
  seamOf(c).waitUntil?.(deletion.catch(() => undefined));
  const outcome = await deletion;
  if (outcome === "missing") return c.json({ error: "No mesh has been generated here, so there is nothing to delete." }, 404);
  if (outcome === "busy") return c.json({ error: "The mesh is still being made. Wait for it to finish or cancel it, then delete it." }, 409);
  return c.body(null, 204);
});

/**
 * Meshes the simulation's geometry with the settings of one named mesh of its saved spec (M15.2;
 * without a body, the mesh a run uses): global size (M1.6, ADR-028), element order and local
 * sizes (M2.8, ADR-045). When the user already has a ready or still-meshing mesh of the same
 * geometry, scaling and settings, that mesh becomes the named mesh's mesh instead (M2.10,
 * ADR-047). One mesh of a simulation is made at a time.
 */
simulations.post("/:id/mesh", launchesMachines, refusesInTrash("simulation"), async (c) => {
  let request: CreateMeshRequest = {};
  if ((await c.req.raw.clone().text()) !== "") {
    const body = await readBody(c.req.raw, validateCreateMeshRequest, "CreateMeshRequest", "simulation.schema.json");
    if ("error" in body) return c.json({ error: body.error }, 400);
    request = body.value;
  }
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const key = request.meshId ?? chosenMeshId(simulation.spec);
  const named = namedMeshes(simulation.spec).find((m) => m.id === key);
  if (named === undefined) {
    return c.json({ error: `This simulation has no mesh with the id "${key}". Reload the setup and pick a mesh from the tree.` }, 404);
  }
  // The named mesh's settings, read the way a spec's own are.
  const settings = { ...simulation.spec, mesh: named };
  const size = named.size;
  // With the sizing set (M20.4c), no size means the maximum that fineness gives.
  if (size === null && named.sizing === undefined) {
    return c.json({ error: `Enter a global mesh size for ${named.name}, then generate the mesh.` }, 409);
  }
  // An unfinished local size would be left out of the mesh without the user knowing.
  const unfinished = (named.local ?? []).find((l) => localSizeParams({ mesh: { ...named, local: [l] } }).length === 0);
  if (unfinished !== undefined) {
    const { many } = localScopes[unfinished.scope];
    return c.json(
      {
        error: `Local mesh size "${unfinished.name}" is not finished. Give it ${many} and a size, or delete it, then generate the mesh.`,
      },
      409,
    );
  }
  // So would an unfinished edge division, region or gap (M20.4c).
  const missing = sizingSetMissing(named)[0];
  if (missing !== undefined) {
    return c.json({ error: `${missing.message} Then generate the mesh.` }, 409);
  }
  const made = await simulationMeshes(c.env.DB, c.var.userId, simulation.id);
  const making = [...made.values()].find((m) => m.status === "meshing");
  if (making !== undefined) {
    const error =
      (await jobWait(c.env, c.var.userId, making.jobId))?.cancelling === true
        ? "The mesh you cancelled is still being stopped, which takes a few seconds. Try again then."
        : "A mesh of this simulation is already being made. Wait for it to finish or cancel it, then try again.";
    return c.json({ error }, 409);
  }
  const current = made.get(key);
  const geometry = await getGeometry(c.env.DB, c.var.userId, simulation.geometryId);
  if (geometry === null) throw new Error("A simulation's geometry disappeared.");
  if (geometry.status !== "ready" || geometry.scaling === null) {
    return c.json({ error: "Confirm the geometry's length unit before meshing it." }, 409);
  }
  const preparation = await preparationOf(c.env.DB, c.var.userId, simulation);
  // The preparation's own files when a recipe made it (M20.3c), else the geometry's (ADR-223).
  const meshRequest: MeshMaking = {
    geometryId: geometry.id,
    preparationId: simulation.preparationId,
    preparationFolder: preparation?.folder ?? null,
    scaling: geometry.scaling,
    ...meshMadeWith(settings),
  };
  const hash = await meshSettingsHash(meshRequest);
  // A mesh of the same preparation with the same settings is reused: no job is queued and no solver
  // time is counted (ADR-047, ADR-223).
  const existing = await findReusableMesh(c.env.DB, c.var.userId, simulation.preparationId, hash);
  const reuse =
    existing !== null &&
    (existing.id === current?.id || (await linkMesh(c.env.DB, c.var.userId, simulation.id, existing.id, key)));
  if (reuse) {
    const wait = await jobWait(c.env, c.var.userId, existing.status === "meshing" ? existing.jobId : null);
    return c.json({ mesh: meshView(existing), reused: true, ...(wait && { wait }) } satisfies MeshResponse, 200);
  }
  // A mesh whose range's low end needs more memory than a Light slot holds is not queued (SPEC
  // 10.4, ADR-321 reading 9). A topology that does not read leaves it to the job, which says so.
  const read = await topologyOf(c.env, geometry, preparation);
  if ("topology" in read) {
    const tooLarge = await meshEstimateRefusal(c.env.DB, named, read.topology);
    if (tooLarge !== null) return c.json({ error: tooLarge }, 409);
  }
  // On the live site, no machine may be startable or the month's machine hours used up (M10.7).
  const noMachine = await machineRefusal(c.env);
  if (noMachine !== null) return c.json({ error: noMachine }, 409);
  // The seam is told no time for a mesh (ADR-166): its estimate above refuses by memory alone.
  const full = await queueRefusal(
    seamOf(c).ext,
    c.env,
    { userId: c.var.userId, type: "mesh", geometrySha256: geometry.sha256 },
    requestMeta(c.req.raw),
  );
  if (full !== null) return refused(c, full);
  const { mesh } = await createMesh(c.env.DB, c.var.userId, { ...meshRequest, simulationId: simulation.id, hash, key });
  // How its job is getting on from the first answer, so the screen never says it is being meshed
  // while it waits in the queue (M24.36, ADR-404).
  const wait = await jobWait(c.env, c.var.userId, mesh.jobId);
  return c.json({ mesh: meshView(mesh), reused: false, ...(wait && { wait }) } satisfies MeshResponse, 201);
});

simulations.get("/:id/runs", async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const list = await listRuns(c.env.DB, c.var.userId, simulation.id);
  return c.json({ runs: list.map(runView) } satisfies RunListResponse);
});

/**
 * Whether a mesh's preparation is the simulation's. Either may name none (made before
 * preparations, or the row since removed): that is read as the model as imported, the same as a
 * first preparation, and never as a recipe's, whose tags are others (ADR-228).
 */
async function samePreparation(db: D1Database, userId: string, mesh: string | null, simulation: string | null): Promise<boolean> {
  if (mesh === simulation) return true;
  if (mesh !== null && simulation !== null) return false;
  const named = await getPreparation(db, userId, mesh ?? simulation ?? "");
  return named !== null && named.folder === null;
}

/**
 * The simulation's current mesh when a run can be solved on it: ready, and made with the saved
 * spec's mesh settings. Otherwise what to do first, in plain language.
 */
async function runnableMesh(
  db: D1Database,
  userId: string,
  simulation: Simulation,
): Promise<{ mesh: Mesh } | { error: string }> {
  const mesh = await simulationMesh(db, userId, simulation.id, chosenMeshId(simulation.spec));
  if (mesh === null || mesh.status === "failed" || mesh.status === "cancelled") {
    return { error: "Generate the mesh in the Mesh settings, then run the simulation." };
  }
  if (mesh.status === "meshing") {
    return { error: "The mesh is still being made. Run the simulation when it has finished." };
  }
  // The database's mesh keeps its sizing set under `set` (M20.4c, ADR-226); the comparison reads it beside the size.
  if (!sameMeshSettings(simulation.spec, { ...mesh, ...mesh.set })) {
    return { error: "The mesh settings changed after the mesh was made. Generate the mesh again, then run." };
  }
  if (!(await samePreparation(db, userId, mesh.preparationId, simulation.preparationId))) {
    // A mesh belongs to the preparation it was made from (M20.4b, ADR-223).
    return { error: "The model was prepared again after the mesh was made. Generate the mesh again, then run." };
  }
  if (mesh.edgeCount === null && holdsEdges(simulation.spec)) {
    // A mesh made before supports on edges has no edges in mesh.bin (ADR-105).
    return { error: "A support holds an edge, and this mesh was made before ClearFEA kept edges. Generate the mesh again, then run." };
  }
  return { mesh };
}

/**
 * The estimate for a ready mesh with a solver on every machine size (M2.12, ADR-049, ADR-063),
 * for a run of `kind` (M6.3); the solver must be one that solves such a run.
 */
async function meshEstimate(env: Env, mesh: Mesh, solver: Solver, kind: RunKind): Promise<RunEstimate> {
  return estimateRun(meshNodes(readyCounts(mesh)), mesh.order, await listMachineSizes(env.DB, switchedSizesOnly(env)), solver, kind);
}

/** A ready mesh as the lanes count it: its order and elements, with the solver and the run's kind (M23.2a). */
function laneModel(mesh: Mesh, solver: Solver, kind: RunKind) {
  if (mesh.elementCount === null) throw new Error("A ready mesh has no element count.");
  return { nodes: meshNodes(readyCounts(mesh)), order: mesh.order, elements: mesh.elementCount, solver, kind };
}

/**
 * A ready mesh's counts as the limits and the estimate take them: a mesh with hexahedra by the
 * nodes of its hexahedral bodies (M20.50, ADR-292).
 */
function readyCounts(mesh: Mesh): MeshCounts {
  if (mesh.nodeCount === null || mesh.elementCount === null) throw new Error("A ready mesh has no node or element count.");
  return meshCounts({ ...mesh, nodeCount: mesh.nodeCount, elementCount: mesh.elementCount });
}

/**
 * Memory and time estimated for solving the simulation on its current mesh, per machine
 * size, with the size recommended (M2.12, ADR-049). `?solver=` asks for another solver than
 * the saved spec's, so the setup can show the estimate of a choice before it is saved (ADR-063);
 * `?analysis=` and `?modes=` do the same for the analysis and a modal run's modes (M6.3).
 */
simulations.get("/:id/estimate", async (c) => {
  const asked = c.req.query("solver");
  if (asked !== undefined && !(SolverValues as readonly string[]).includes(asked)) {
    return c.json({ error: `There is no solver called ${asked}. Choose one of: ${SolverValues.join(", ")}.` }, 400);
  }
  const askedAnalysis = c.req.query("analysis");
  if (askedAnalysis !== undefined && !(AnalysisTypeValues as readonly string[]).includes(askedAnalysis)) {
    return c.json(
      { error: `There is no analysis called ${askedAnalysis}. Choose one of: ${AnalysisTypeValues.join(", ")}.` },
      400,
    );
  }
  const askedModes = c.req.query("modes");
  const modes = askedModes === undefined ? undefined : Number(askedModes);
  if (modes !== undefined && !(Number.isInteger(modes) && modes >= 1 && modes <= MAX_MODES)) {
    return c.json({ error: `The number of modes must be a whole number from 1 to ${MAX_MODES}, not ${askedModes}.` }, 400);
  }
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const found = await runnableMesh(c.env.DB, c.var.userId, simulation);
  if ("error" in found) return c.json({ error: found.error }, 409);
  const kind = specRunKind({
    analysis: (askedAnalysis as AnalysisType | undefined) ?? simulation.spec.analysis,
    modes: modes ?? simulation.spec.modes,
    loadCases: simulation.spec.loadCases,
  });
  // A setup that names no solver is solved with its analysis's own: the one asked about here.
  const solver = (asked as Solver | undefined) ?? specSolver({ ...kind, solver: simulation.spec.solver });
  const cannot = runSolverProblem(solver, kind);
  if (cannot !== null) return c.json({ error: cannot }, 409);
  const estimated = await meshEstimate(c.env, found.mesh, solver, kind);
  // Where a run of it would go: its lane, the lanes' limits and the expected start (M23.2a), and
  // the time a run of it is held to there, which a run stores as its estimate's (M23.3a).
  const { lanes, seconds } = await runLanes(c.env.DB, estimated, laneModel(found.mesh, solver, kind));
  const estimate = { ...estimated, seconds };
  return c.json({ estimate, lanes } satisfies EstimateResponse);
});

/**
 * Solves the simulation's saved spec on its current mesh (M1.8, ADR-030). The run keeps a copy
 * of the spec as it is now; later edits to the simulation never change it. A setup that pre-run
 * validation (M1.12, ADR-034) finds incomplete is refused here, so no job is queued or counted;
 * the deck generator still refuses anything that slips past. The run goes on the machine size
 * the body names, or on the recommended one, and keeps the estimate made now (M2.12, ADR-049).
 * The run's copy lists every bond of the geometry, so a spec saved before M4.2 is tied the way
 * the setup shows it (every candidate detected, ADR-059); the deck ties what the list says (M4.3).
 * A model whose degrees of freedom need more memory or time, with its solver and analysis, than the
 * standard lane takes is refused before anything is queued, and one over the solver's own ceiling
 * whatever the lane (M23.2a, ADR-368; M24.34, ADR-398). Nothing is refused for solver time used:
 * only a server's own rule, through `entitlements.checkRun`, can refuse a run for that (SPEC 15.7
 * item 4, ADR-169). The run is stopped if it is still solving at its stop limit, a multiple of the
 * estimated time that the body may set (M8.3, ADR-087).
 */
simulations.post("/:id/runs", launchesMachines, refusesInTrash("simulation"), async (c) => {
  let request: CreateRunRequest = {};
  // An empty body asks for the recommended size.
  if ((await c.req.raw.clone().text()) !== "") {
    const body = await readBody(c.req.raw, validateCreateRunRequest, "CreateRunRequest", "simulation.schema.json");
    if ("error" in body) return c.json({ error: body.error }, 400);
    request = body.value;
  }
  // The solver's thread count is the server's to give (SPEC 10.2, 10.4): only the verification
  // account names one, for the host benchmark that measures PaStiX on one and two threads (M23.4a,
  // ADR-321 reading 8, ADR-324), as it alone still runs V-26 on first-order elements.
  if (request.threads !== undefined && c.var.userId !== VERIFICATION_USER_ID) {
    return c.json({ error: THREADS_REFUSED }, 403);
  }
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const geometry = await getGeometry(c.env.DB, c.var.userId, simulation.geometryId);
  if (geometry === null) throw new Error("A simulation's geometry disappeared.");
  const preparation = await preparationOf(c.env.DB, c.var.userId, simulation);
  const read = await topologyOf(c.env, geometry, preparation);
  if ("error" in read) return c.json({ error: read.error }, 500);
  // First-order elements are blocked for a structural run (SPEC 4.1, 5, 10.5 row 10; M20.13a);
  // the verification account alone still solves V-26 on them through the harness (ADR-172).
  const harness = c.var.userId === VERIFICATION_USER_ID;
  const firstOrder = harness ? firstOrderProblem(simulation.spec) : null;
  const problems = preRunProblems(simulation.spec, read.topology).filter((p) => firstOrder === null || p.message !== firstOrder);
  // What the supports hold (SPEC 8.3, 10.5 rows 5 and 6; M21.8, ADR-310), on a setup the list
  // finds complete: a part they leave free to move, or two of them asking one point for different
  // motions, refuses the run here as the deck generator would refuse its job.
  // A steady thermal analysis holds no motions: its display mesh is not read.
  const motions = problems.length === 0 && simulation.spec.analysis !== "steady_thermal";
  const bearings = simulation.spec.loads.some((load) => load.type === "bearing");
  const display = motions || bearings ? await displayOf(c.env, geometry, preparation) : null;
  const held = motions ? heldCheck(simulation.spec, read.topology, display) : null;
  for (const m of held?.messages ?? []) if (m.severity === "error") problems.push({ item: m.item, message: m.message });
  // A bearing load its faces cannot carry (M22.34, ADR-418) is refused in the same way, whatever
  // else the setup still needs: each is read by itself.
  for (const m of bearingChecks(simulation.spec, read.topology, display)) problems.push({ item: m.item, message: m.message });
  if (problems.length > 0) {
    const list = problems.map((p) => p.message).join(" ");
    return c.json({ error: `The setup is not ready to run. ${list}` }, 409);
  }
  const found = await runnableMesh(c.env.DB, c.var.userId, simulation);
  if ("error" in found) return c.json({ error: found.error }, 409);
  const { mesh } = found;
  // SPEC 10.5 row 11: a mesh that fails its quality gate is never solved (M20.9a). One that warns
  // about more than a small share of its elements is solved only once its user has acknowledged
  // the warnings, which the run records; at or below the share it is solved without (SPEC 4.3;
  // M20.35, ADR-265).
  // More than a share of one body's elements warned holds the run too (M20.36, ADR-266), and the
  // refusal names the body.
  const acknowledged = request.acknowledgeMeshWarnings === true;
  const labels = bodyLabels(read.topology, simulation.spec.bodies);
  const gateProblem = meshGateProblem(mesh.quality, mesh.elementCount, acknowledged, labels);
  if (gateProblem !== null) return c.json({ error: gateProblem }, 409);
  // Every Warning before a run is run with only once its user has acknowledged it (SPEC 1.4, 10.5;
  // M21.8, ADR-310): the supports' modal Warnings, the sanity ranges and unit pitfall guards, and
  // the mesh's. The refusal lists each one's id and words; the run records those it had.
  const checks = runChecks({ spec: simulation.spec, topology: read.topology, held, mesh: { id: mesh.id, quality: mesh.quality } });
  const open = unacknowledged(checks, request.acknowledgeWarnings);
  if (open.length > 0) {
    return c.json(
      {
        error: `Read the ${open.length === 1 ? "Warning" : `${open.length} Warnings`} before this run and acknowledge ${open.length === 1 ? "it" : "them"} to run: ${open.map((w) => w.message).join(" ")}`,
        warnings: open.map((w) => ({ id: w.id, message: w.message })),
      } satisfies ErrorResponse,
      409,
    );
  }
  // The mesh's own order, should it differ from the setup's (a backstop to the pre-run check).
  const linear = harness ? null : firstOrderProblem({ analysis: simulation.spec.analysis, mesh: { ...simulation.spec.mesh, order: mesh.order } });
  if (linear !== null) return c.json({ error: linear }, 409);
  const solver = specSolver(simulation.spec);
  if (mesh.elementCount === null) throw new Error("A ready mesh has no element count.");
  const kind = specRunKind(simulation.spec);
  // Pre-run validation refuses a solver that cannot solve the analysis; this is a backstop.
  const cannot = runSolverProblem(solver, kind);
  if (cannot !== null) return c.json({ error: cannot }, 409);
  const estimated = await meshEstimate(c.env, mesh, solver, kind);
  const size = runSize(estimated, request.machineSize);
  if (size === undefined) {
    const names = estimated.sizes.map((s) => s.size).join(", ");
    const off = request.machineSize !== undefined && (await machineSizeExists(c.env.DB, request.machineSize));
    const which = off
      ? `The ${request.machineSize} machine size is switched off on this site.`
      : `There is no machine size called ${request.machineSize}.`;
    return c.json({ error: `${which} Choose one of: ${names}.` }, 400);
  }
  // The run's lane from its estimate, or the refusal of a run over the standard lane (SPEC 10.4,
  // 10.5 row 12; M23.2a, ADR-368), before anything is queued.
  const sorted = await sortRun(c.env.DB, estimated, laneModel(mesh, solver, kind));
  if ("error" in sorted) return c.json({ error: sorted.error }, 409);
  // What the solver takes whatever the machine holds (M24.34, ADR-398), after the lane: the size the
  // lane's words give is the one a run on this server is held to, never more than the solver's.
  const tooLarge = solverLimitProblem(solver, readyCounts(mesh), kind);
  if (tooLarge !== null) return c.json({ error: tooLarge }, 409);
  // The run's estimate is the time it is held to in its lane: a quick run's on one thread where a
  // Quick slot may take it (M23.3a, ADR-379), so its stop limit fits either slot.
  const estimate = { ...estimated, seconds: sorted.seconds };
  if (request.threads !== undefined && request.threads > size.cores) {
    return c.json(
      { error: `The ${size.size} machine size has ${size.cores} cores, so a run on it may have at most ${size.cores} solver threads.` },
      400,
    );
  }
  const [latest] = await listRuns(c.env.DB, c.var.userId, simulation.id, 1);
  if (latest?.status === "solving") {
    return c.json({ error: "The simulation is already being solved. Wait for that run to finish." }, 409);
  }
  // On the live site, no machine may be startable or the month's machine hours used up (M10.7).
  const noMachine = await machineRefusal(c.env);
  if (noMachine !== null) return c.json({ error: noMachine }, 409);
  const full = await queueRefusal(
    seamOf(c).ext,
    c.env,
    {
      userId: c.var.userId,
      type: "solve",
      geometrySha256: geometry.sha256,
      estimateSeconds: estimate.seconds,
      memoryBytes: estimate.memoryBytes,
      lane: sorted.lane,
    },
    requestMeta(c.req.raw),
  );
  if (full !== null) return refused(c, full);
  const multiplier = request.stopMultiplier ?? DEFAULT_STOP_MULTIPLIER;
  const created = await createRun(c.env.DB, c.var.userId, {
    simulationId: simulation.id,
    meshId: mesh.id,
    // The run's frozen spec always names its solver, so a later default cannot change what a
    // run says it was solved with (ADR-063).
    // It keeps the mesh it used and leaves the other named meshes out (M15.2).
    // It names how its bonds were found (M20.13a): Re-detect's tolerance, or the preparation's.
    spec: {
      ...runSpec(simulation.spec),
      solver,
      ...frozenBonds(simulation.spec, read.topology, simulation.preparationId),
    },
    machine: simulatedMachine(size),
    estimate,
    // Capped by its lane's stop time (SPEC 10.6; M23.2a).
    stopLimit: { multiplier, seconds: stopLimitSeconds(estimate.seconds, multiplier, sorted.stopSeconds) },
    lane: sorted.lane,
    fallbackSolver: fallbackSolver(solver, readyCounts(mesh), kind),
    // The verification account's own count, which the worker gives PaStiX alone (ADR-324).
    ...(request.threads !== undefined && { threads: request.threads }),
    // Recorded only where the gate asked for it, whatever the request sent (ADR-265 item 4).
    warningsAcknowledged: acknowledged && meshWarningsNeedAcknowledgement(mesh.quality, mesh.elementCount),
    acknowledgedWarnings: checks.filter((w) => w.severity === "warning").map((w) => ({ id: w.id, message: w.message })),
  });
  if (created === null) {
    return c.json({ error: "The mesh or the machine sizes changed meanwhile. Check the mesh, then run again." }, 409);
  }
  return c.json({ run: runView(created.run) } satisfies RunResponse, 201);
});

// Saved views (M3.6, ADR-055). Hidden bodies must be bodies of the simulation's geometry, which
// its spec lists, and at least one body stays shown.
simulations.get("/:id/views", async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const views = await listViews(c.env.DB, c.var.userId, simulation.id);
  return c.json({ views } satisfies ViewListResponse);
});

simulations.post("/:id/views", refusesInTrash("simulation"), async (c) => {
  const body = await readBody(c.req.raw, validateSaveViewRequest, "SaveViewRequest", "view.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  const { name, settings } = body.value;
  const bodies = new Set(simulation.spec.bodies.map((b) => b.tag));
  const unknown = settings.hiddenBodies.filter((tag) => !bodies.has(tag));
  if (unknown.length > 0) {
    return c.json({ error: `The geometry of this simulation has no body ${unknown.join(", ")}, so it cannot be hidden.` }, 400);
  }
  if (settings.hiddenBodies.length >= bodies.size) {
    return c.json({ error: "A view hides every body, so it would show nothing. Show at least one body and save it again." }, 400);
  }
  const saved = await saveView(c.env.DB, c.var.userId, simulation.id, name.trim(), settings);
  if (saved === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ view: saved.view } satisfies ViewResponse, saved.created ? 201 : 200);
});

simulations.delete("/:id/views/:viewId", refusesInTrash("simulation"), async (c) => {
  if (!(await deleteView(c.env.DB, c.var.userId, c.req.param("id"), c.req.param("viewId")))) {
    return c.json({ error: "There is no saved view with that id in this simulation." }, 404);
  }
  return c.body(null, 204);
});

// Report options (M7.1, ADR-074). Views must be saved views of the simulation; a view deleted
// later is left out of the answer, and the report draws only the views still there. The report's
// unit system (M7.6, ADR-076) starts as that of the simulation's project (ADR-114); options saved before M7.6 have none, and a
// system units.json no longer lists is answered as the project's too. Sections print in the order
// saved (M21.12, ADR-305), and options saved before M21.12 are answered with no author text.
export async function reportOptionsView(
  db: D1Database,
  userId: string,
  simulation: Simulation,
): Promise<ReportOptionsResponse> {
  const [saved, views, project, names] = await Promise.all([
    getReportOptions(db, userId, simulation.id),
    listViews(db, userId, simulation.id),
    getProject(db, userId, simulation.projectId),
    titleBlockNames(db, userId),
  ]);
  const projectSystem = projectUnitSystem(project);
  if (saved === null) {
    const title = defaultReportTitle(project?.name ?? "", simulation.name);
    return { options: defaultReportOptions(title, projectSystem, names), saved: false, updatedAt: null };
  }
  const known = new Set(views.map((v) => v.id));
  const stored = saved.options.unitSystem as string | undefined;
  const options = {
    ...saved.options,
    views: saved.options.views.filter((id) => known.has(id)),
    unitSystem: stored !== undefined && isUnitSystem(stored) ? stored : projectSystem,
    authorText: authorTextOf(saved.options),
  };
  return { options, saved: true, updatedAt: saved.updatedAt };
}

simulations.get("/:id/report-options", async (c) => {
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json(await reportOptionsView(c.env.DB, c.var.userId, simulation));
});

simulations.put("/:id/report-options", refusesInTrash("simulation"), async (c) => {
  const body = await readBody(c.req.raw, validateReportOptions, "ReportOptions", "report.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const simulation = await getSimulation(c.env.DB, c.var.userId, c.req.param("id"));
  if (simulation === null) return c.json({ error: NOT_FOUND }, 404);
  if (!isUnitSystem(body.value.unitSystem)) {
    const systems = Object.keys(unitsTable.systems).join(", ");
    return c.json({ error: `'${body.value.unitSystem}' is not a unit system. Use one of: ${systems}.` }, 400);
  }
  const known = new Set((await listViews(c.env.DB, c.var.userId, simulation.id)).map((v) => v.id));
  const missing = body.value.views.filter((id) => !known.has(id));
  if (missing.length > 0) {
    return c.json(
      { error: "A view picked for the report is not a saved view of this simulation. Reload the views and pick again." },
      400,
    );
  }
  const saved = await saveReportOptions(c.env.DB, c.var.userId, simulation.id, storedReportOptions(body.value));
  if (saved === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json(await reportOptionsView(c.env.DB, c.var.userId, simulation));
});

// The interface mode the simulation opens in (M19.2d, SPEC 0.6, ADR-183): simple, advanced, or
// null to follow the user's own. It is the simulation's record, not its setup: the spec, the time
// of its last change and every run stay as they are.
simulations.put("/:id/mode", refusesInTrash("simulation"), async (c) => {
  const body = await readBody(c.req.raw, validateSimulationModeChange, "SimulationModeChange", "simulation.schema.json");
  if ("error" in body) return c.json({ error: body.error }, 400);
  const changed = await setSimulationMode(c.env.DB, c.var.userId, c.req.param("id"), body.value.mode);
  if (changed === null) return c.json({ error: NOT_FOUND }, 404);
  return c.json({ simulation: view(changed) } satisfies SimulationResponse);
});

// A simulation's mapping reports (M20.3d, ADR-228), behind the one sign-in check above.
simulations.route("/", mappings);
