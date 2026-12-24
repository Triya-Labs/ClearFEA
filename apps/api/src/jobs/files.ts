// SPDX-License-Identifier: AGPL-3.0-or-later
// The files each job type reads and writes (ADR-005). The worker sees only names and the
// transfer URLs built from them; which storage key a name maps to is decided here. Every file a
// job writes is under its own space (M19.4b, ADR-174 item 6). The files it reads are those of the
// records its parameters name in its own space, wherever they are stored: a copy's records name
// their original's files, in another space, which is how a copy's job reads them (M20.3e,
// db/storedFiles.ts). A job reaches no file but through a record of its own space.

import { type PrepareSource, type ReportJobParams, type RunView, resultSetNames, type SimulationSpec, type Transfer } from "@clearfea/spec";
import { type GeometryFile, geometryKey } from "../db/geometries";
import type { Job } from "../db/jobs";
import { mappingFile, runPreparationFiles } from "../db/mappings";
import { type MeshFile, meshKey } from "../db/meshes";
import { type PreparationFile, preparationFolder, preparationKey } from "../db/preparations";
import { figureKey, logoKey } from "../db/report";
import { reportKey } from "../db/reports";
import { type RunFile, runKey } from "../db/runs";
import { filesOfJobRecords, geometryFileKey, meshFileKey, preparationFileKey, runFileKey } from "../db/storedFiles";
import type { Env } from "../env";
import { presignUrl, type R2Signer } from "./presign";

export interface JobFile {
  name: string;
  direction: Transfer["direction"];
  key: string;
  /**
   * An upload a job may leave out and still succeed: a worker from before the file was offered
   * does not write it (quality.bin, M20.9c, ADR-245).
   */
  optional?: true;
}

/** The name a prepare job reads its geometry's import topology under (the worker's `IMPORTED_TOPOLOGY`). */
export const IMPORTED_TOPOLOGY = "import.json";

/**
 * Whether the files of the import that this import job replaces are still as that import stored
 * them (M24.36, ADR-404): each was stored before this job was queued. A geometry goes back to an
 * earlier import only then, so its files and what its record says of them are always of one
 * import. False for a file's first import, which has nothing to go back to.
 */
export async function earlierImportKept(env: Env, job: Job): Promise<boolean> {
  const written = (await jobFiles(env.DB, job)).filter((file) => file.direction === "upload");
  const stored = await Promise.all(written.map((file) => env.FILES.head(file.key)));
  const queued = Date.parse(job.createdAt);
  return stored.length > 0 && stored.every((object) => object !== null && object.uploaded.getTime() <= queued);
}

/** A record of the job's space read as if its files were its own, for one the space no longer holds. */
function own(spaceId: string, id: string) {
  return { id, spaceId, stepKey: null, filesAt: null };
}

export async function jobFiles(db: D1Database, job: Job): Promise<JobFile[]> {
  const target = job.targetId;
  if (job.type === "import" && target !== null) {
    const { geometry } = await filesOfJobRecords(db, job.spaceId, { geometryId: target });
    const key = (name: GeometryFile) => geometryKey(job.spaceId, target, name);
    return [
      { name: "model.step", direction: "download", key: geometryFileKey(geometry ?? own(job.spaceId, target), "model.step") },
      { name: "topology.json", direction: "upload", key: key("topology.json") },
      { name: "display.bin", direction: "upload", key: key("display.bin") },
    ];
  }
  if (job.type === "prepare" && target !== null) {
    // The geometry's file as uploaded; an applied recipe's preparation is written to a folder of
    // its own below the geometry's (M20.3c, ADR-224), a preview's nowhere.
    const { geometry: geometryRecord } = await filesOfJobRecords(db, job.spaceId, { geometryId: target });
    const step = { name: "model.step", direction: "download", key: geometryFileKey(geometryRecord ?? own(job.spaceId, target), "model.step") } as const;
    // The import's own topology.json (M20.26, ADR-253): it says whether the import imprinted the
    // bodies that touch, so that the job reads the file the same way before it applies its steps.
    const imported = {
      name: IMPORTED_TOPOLOGY,
      direction: "download",
      key: geometryFileKey(geometryRecord ?? own(job.spaceId, target), "topology.json"),
    } as const;
    if (job.params?.preview !== false) return [step, imported];
    const folder = preparationFolder(job.id);
    const files: PreparationFile[] = ["topology.json", "display.bin", "model.brep"];
    // The preparations it maps from (M20.3d, ADR-228): each one's topology in, its mapping out.
    // A source's topology is read wherever it is stored: a copied preparation names its original's
    // files (M20.3e), and a first preparation's are its geometry's.
    const sources = Array.isArray(job.params?.sources) ? (job.params.sources as PrepareSource[]) : [];
    const geometry = geometryRecord ?? own(job.spaceId, target);
    const stored = await Promise.all(
      sources.map(async (source) =>
        source.folder === null ? null : (await filesOfJobRecords(db, job.spaceId, { preparationId: source.preparationId })).preparation,
      ),
    );
    const mapping = sources.flatMap((source, index) => [
      {
        name: `source-${index}.json`,
        direction: "download",
        key:
          source.folder === null
            ? geometryFileKey(geometry, "topology.json")
            : preparationFileKey(
                geometry,
                { folder: source.folder, filesAt: stored[index]?.folder === source.folder ? (stored[index]?.filesAt ?? null) : null },
                "topology.json",
              ),
      } as const,
      { name: mappingFile(index), direction: "upload", key: preparationKey(job.spaceId, target, folder, mappingFile(index)) } as const,
    ]);
    return [
      step,
      imported,
      ...mapping.filter((file) => file.direction === "download"),
      ...files.map((name) => ({ name, direction: "upload", key: preparationKey(job.spaceId, target, folder, name) }) as const),
      ...mapping.filter((file) => file.direction === "upload"),
    ];
  }
  const geometryId = job.params?.geometryId;
  if (job.type === "mesh" && target !== null && typeof geometryId === "string") {
    const preparationId = job.params?.preparationId;
    const records = await filesOfJobRecords(db, job.spaceId, {
      geometryId,
      preparationId: typeof preparationId === "string" ? preparationId : null,
    });
    const geometry = records.geometry ?? own(job.spaceId, geometryId);
    const mesh = (name: MeshFile) => meshKey(job.spaceId, target, name);
    // A preparation a recipe made is meshed from its own model.brep and topology.json (M20.4b,
    // ADR-223), wherever they are stored when it is a copy's; a first preparation from its
    // geometry's STEP file and topology.json.
    const folder = job.params?.preparationFolder;
    const named = records.preparation?.folder === folder ? (records.preparation?.filesAt ?? null) : null;
    const model: JobFile[] =
      typeof folder === "string"
        ? (["model.brep", "topology.json"] as const).map((name) => ({
            name,
            direction: "download",
            key: preparationFileKey(geometry, { folder, filesAt: named }, name),
          }))
        : [
            { name: "model.step", direction: "download", key: geometryFileKey(geometry, "model.step") },
            { name: "topology.json", direction: "download", key: geometryFileKey(geometry, "topology.json") },
          ];
    return [
      ...model,
      { name: "mesh.bin", direction: "upload", key: mesh("mesh.bin") },
      { name: "display.bin", direction: "upload", key: mesh("display.bin") },
      // Each element's quality (M20.9c, ADR-245); a worker from before uploads none.
      { name: "quality.bin", direction: "upload", key: mesh("quality.bin"), optional: true },
    ];
  }
  const meshId = job.params?.meshId;
  if (job.type === "solve" && target !== null && typeof meshId === "string") {
    const records = await filesOfJobRecords(db, job.spaceId, { meshId });
    const run = (name: RunFile) => runKey(job.spaceId, target, name);
    return [
      { name: "mesh.bin", direction: "download", key: meshFileKey(records.mesh ?? { id: meshId, spaceId: job.spaceId, filesAt: null }, "mesh.bin") },
      { name: "deck.inp", direction: "upload", key: run("deck.inp") },
      { name: "solver.log", direction: "upload", key: run("solver.log") },
      { name: "results.frd", direction: "upload", key: run("results.frd") },
      { name: "results.dat", direction: "upload", key: run("results.dat") },
      { name: "surface.bin", direction: "upload", key: run("surface.bin") },
      { name: "fields.bin", direction: "upload", key: run("fields.bin") },
      { name: "nodes.bin", direction: "upload", key: run("nodes.bin") },
      // Each result set after the first of a run of load cases (M21.4, ADR-317): its own fields
      // on the surface and at every node, beside the one surface.bin.
      ...resultSetNames((job.params?.spec ?? { analysis: "linear_static" }) as Pick<SimulationSpec, "analysis" | "loadCases" | "combinations">)
        .slice(1)
        .flatMap((s) =>
          (["fields", "nodes"] as const).map((kind) => ({ name: `${kind}-${s.set}.bin`, direction: "upload", key: run(`${kind}-${s.set}.bin`) }) as const),
        ),
    ];
  }
  if (job.type === "report" && target !== null && job.params !== null) {
    // The API built these params itself when the report was asked for (routes/reports.ts).
    const params = job.params as unknown as ReportJobParams;
    const run = params.run as unknown as RunView;
    // The topology of the run's preparation, whose tags the run's setup names (M20.3d), wherever
    // it is stored when the run is a copy's (M20.3e).
    const records = await filesOfJobRecords(db, job.spaceId, { geometryId: run.spec.geometryId, runId: target, meshId: run.meshId });
    const geometry = records.geometry ?? own(job.spaceId, run.spec.geometryId);
    const solved = records.run ?? { id: target, spaceId: job.spaceId, filesAt: null };
    const preparation = await runPreparationFiles(db, job.spaceId, target);
    // The run's stored files, which the report reads for its analysis settings and hashes for its
    // appendix and every page's footer (M21.12, ADR-305): the solver input, the raw solver output
    // while it is kept, and the mesh it was solved on, wherever a copy's are stored (M20.3e).
    const removed = run.rawOutput?.removedAt != null;
    const stored = (["deck.inp", "results.dat", "results.frd"] as const).filter(
      (name) => run.files.includes(name) && !(removed && name !== "deck.inp"),
    );
    const mesh = records.mesh ?? { id: run.meshId, spaceId: job.spaceId, filesAt: null };
    return [
      {
        name: "topology.json",
        direction: "download",
        key:
          preparation?.folder == null
            ? geometryFileKey(geometry, "topology.json")
            : preparationFileKey(geometry, { folder: preparation.folder, filesAt: preparation.filesAt }, "topology.json"),
      },
      ...(run.files.includes("solver.log")
        ? [{ name: "solver.log", direction: "download", key: runFileKey(solved, "solver.log") } as const]
        : []),
      ...stored.map((name) => ({ name, direction: "download", key: runFileKey(solved, name) }) as const),
      { name: "mesh.bin", direction: "download", key: meshFileKey(mesh, "mesh.bin") },
      ...params.figures.map(
        (f) => ({ name: f.file, direction: "download", key: figureKey(job.spaceId, target, f.kind, f.item) }) as const,
      ),
      ...(params.logo === null ? [] : [{ name: "logo", direction: "download", key: logoKey(job.spaceId) } as const]),
      { name: "report.docx", direction: "upload", key: reportKey(job.spaceId, target, job.id, "docx") },
      { name: "report.pdf", direction: "upload", key: reportKey(job.spaceId, target, job.id, "pdf") },
    ];
  }
  return [];
}

/** How long a presigned URL stays valid past the job's stop limit: uploads come after the solve. */
export const PRESIGN_MARGIN_SECONDS = 60 * 60;

/** Validity for a job with no stop limit (import, prepare, mesh, report): longer than any of them runs. */
export const PRESIGN_DEFAULT_SECONDS = 24 * 60 * 60;

/** The signer for presigned R2 URLs, or null when the API is not configured for them (`make dev`). */
export function r2Signer(env: Env): R2Signer | null {
  const { R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_BUCKET } = env;
  if (!R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_ACCOUNT_ID || !R2_BUCKET) return null;
  return {
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    bucket: R2_BUCKET,
    region: "auto",
  };
}

/** Seconds a claimed job's presigned URLs stay valid: its stop limit plus the margin (ADR-098). */
export function presignSeconds(job: Job): number {
  return job.stopAfterSeconds === null ? PRESIGN_DEFAULT_SECONDS : job.stopAfterSeconds + PRESIGN_MARGIN_SECONDS;
}

/**
 * Transfer URLs for a claimed job. In production they are presigned R2 URLs, so files of up
 * to 5 GiB go straight between the worker and R2, past Cloudflare's 100 MB request limit
 * (ADR-095 item 4). Without R2 credentials, as under `make dev`, they point at the API's own
 * pass-through routes, which check the worker token and that this worker holds the job. The
 * worker only follows the URLs, so it works with either.
 */
export async function transfers(job: Job, workerId: string, origin: string, env: Env): Promise<Transfer[]> {
  const signer = r2Signer(env);
  return Promise.all(
    (await jobFiles(env.DB, job)).map(async (file) => ({
      name: file.name,
      direction: file.direction,
      url:
        signer === null
          ? `${origin}/internal/jobs/${encodeURIComponent(job.id)}/files/${encodeURIComponent(
              file.name,
            )}?worker=${encodeURIComponent(workerId)}`
          : await presignUrl(signer, file.direction === "upload" ? "PUT" : "GET", file.key, presignSeconds(job)),
    })),
  );
}
