// SPDX-License-Identifier: AGPL-3.0-or-later
// The report's lines with no page open (M22.27, ADR-409): scripts/report-lines.ts, which the
// examples loader runs in Node, gives the lines the browser sends for the same run, and runs in a
// checkout where nothing was installed, as the loader's machine may be.

import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type ClassificationLine, validateReportRequest } from "@clearfea/spec";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reportLineOf, reportLineOfSets } from "../src/report/lineTables";
import { lineOutcome, MODAL_NO_STRESS } from "../src/viewer/classificationLines";
import { parseDisplayMesh } from "../src/viewer/displayMesh";
import { parseVolumeMesh } from "../src/viewer/section";
import { encodeFields } from "./resultFiles";
import { boxMesh } from "./volumeBox";

const WEB = join(import.meta.dirname, "..");
const SPEC = join(WEB, "../../packages/spec");

const at = (x: number, y: number, z: number) => ({
  x: { value: x, unit: "mm" },
  y: { value: y, unit: "mm" },
  z: { value: z, unit: "mm" },
});
const line = (id: string, end = at(1000, 500, 500)): ClassificationLine => ({
  id,
  name: `Line ${id}`,
  start: at(0, 500, 500),
  end,
  samples: 47,
  method: "asme",
  coordinateSystem: null,
  membrane: "PL",
  bending: "Q",
  peak: "F",
  allowable: { value: 100, unit: "MPa" },
  yieldStrength: null,
});
// The second ends outside the model, so it cannot be read on it.
const lines = [line("across"), line("outside", at(3000, 500, 500))];

const mesh = boxMesh(2);
const surface = readFileSync(join(SPEC, "fixtures/display-quad-sides.bin"));
const nodes = new DataView(mesh).getUint32(12, true);
/** σyy = scale · (100 + 200 (x − 0.5)²) MPa: membrane and peak, of the unit cube of boxMesh. */
const stress = (scale: number) =>
  Array.from({ length: nodes }, (_, n) => {
    const x = new DataView(mesh).getFloat64(32 + n * 24, true) - 0.5;
    return [0, scale * (100e6 + 200e6 * x * x), 0, 0, 0, 0];
  }).flat();
const field = (scale: number) => encodeFields(nodes, [{ name: "stress", kind: "pressure", components: 6, values: stress(scale) }]);

let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "clearfea-report-lines-"));
  // The sources alone, as a checkout holds them, with no node_modules above them.
  for (const part of ["src", "scripts", "bench"]) cpSync(join(WEB, part), join(root, "apps/web", part), { recursive: true });
  cpSync(SPEC, join(root, "packages/spec"), { recursive: true, filter: (from) => !from.includes("node_modules") });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function made(name: string, run: object, files: Record<string, ArrayBuffer | Buffer>, web = WEB): Promise<unknown> {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, "simulation.json"), JSON.stringify({ simulation: { spec: { classificationLines: lines } } }));
  writeFileSync(join(dir, "run.json"), JSON.stringify({ run }));
  writeFileSync(join(dir, "topology.json"), JSON.stringify({ bodies: [{ tag: 1, name: "Cube" }] }));
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content instanceof ArrayBuffer ? new Uint8Array(content) : content);
  const args = ["--import", "./bench/ts-paths.mjs", "--experimental-strip-types", "scripts/report-lines.ts", dir];
  const { stdout } = await promisify(execFile)(process.execPath, args, { cwd: web, maxBuffer: 1 << 26 });
  return JSON.parse(stdout);
}

const outcome = (l: ClassificationLine, scale: number) =>
  lineOutcome(l, [], parseVolumeMesh(mesh), stress(scale), parseDisplayMesh(surface.buffer.slice(surface.byteOffset, surface.byteOffset + surface.byteLength) as ArrayBuffer), () => "Cube");

describe("scripts/report-lines.ts", () => {
  it("gives the lines the browser sends, where nothing is installed too", async () => {
    const run = { spec: { analysis: "linear_static" }, result: {} };
    const files = { "mesh.bin": mesh, "surface.bin": surface, "stress.bin": field(1) };
    const sent = lines.map((l) => reportLineOf(l, [], outcome(l, 1)));
    expect(sent[0]?.rows).toHaveLength(10);
    expect(sent[1]?.problem).not.toBeNull();
    expect(validateReportRequest({ lines: sent }).ok).toBe(true);
    const [here, bare] = await Promise.all([made("here", run, files), made("bare", run, files, join(root, "apps/web"))]);
    expect(here).toEqual({ lines: sent });
    expect(bare).toEqual(here);
  });

  it("reads every load case and combination of a run that has them", async () => {
    const sets = [1, 2].map((set) => ({ set, kind: "loadCase" as const, name: `Case ${set}` }));
    const files = { "mesh.bin": mesh, "surface.bin": surface, "stress-1.bin": field(1), "stress-2.bin": field(3) };
    const sent = lines.map((l) => reportLineOfSets(l, [], sets.map((s) => ({ ...s, outcome: outcome(l, s.set === 1 ? 1 : 3) }))));
    expect(sent[0]?.set).toBe(2);
    expect(await made("sets", { spec: { analysis: "linear_static" }, result: { resultSets: sets } }, files)).toEqual({ lines: sent });
  });

  it("says of a modal run that it has no stress, without its files", async () => {
    const got = await made("modal", { spec: { analysis: "modal" }, result: {} }, {});
    expect(got).toEqual({ lines: lines.map((l) => reportLineOf(l, [], MODAL_NO_STRESS)) });
  });
});
