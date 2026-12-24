// SPDX-License-Identifier: AGPL-3.0-or-later
// A run's classification lines as the report's request carries them (ReportRequest), made with no
// page open (M22.27, ADR-409): the examples loader (verification/harness/examples.py) runs this on
// the files of a stored run and sends what it prints with the report it asks for. Every number is
// the Linearize card's and the Report tab's, since the same functions work it out (`lineReader`,
// `linesOnRun`); a line's graph needs a browser's canvas and is not made here.
//
//   node --import ./bench/ts-paths.mjs --experimental-strip-types scripts/report-lines.ts DIR
//
// from apps/web, in Node 22.6 or later; the workspace need not be installed (bench/ts-paths.mjs).
// DIR holds what the API gives of the run: simulation.json (GET /api/simulations/<id>), run.json
// (GET /api/runs/<id>), topology.json (of the model the run's mesh was made from), mesh.bin
// (/mesh), surface.bin (/surface) and stress.bin (/nodes?field=stress), or for a run of load
// cases stress-<k>.bin of each result set (&set=<k>). Prints the request as JSON.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bodyLabels, type RunView, type SimulationView, type Topology } from "@clearfea/spec";
import { linesOnRun, stressIn } from "../src/report/lineTables";
import { extentOf, lineReader, MODAL_NO_STRESS } from "../src/viewer/classificationLines";
import { parseDisplayMesh } from "../src/viewer/displayMesh";
import { isModalRun } from "../src/viewer/resultFields";
import { parseVolumeMesh } from "../src/viewer/section";

const dir = process.argv[2];
if (dir === undefined) throw new Error("Give the folder that holds the run's files.");

const json = <T>(name: string): T => JSON.parse(readFileSync(join(dir, name), "utf8")) as T;
const bytes = (name: string): ArrayBuffer => {
  const file = readFileSync(join(dir, name));
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
};

const { spec } = json<{ simulation: SimulationView }>("simulation.json").simulation;
const { run } = json<{ run: RunView }>("run.json");
const lines = spec.classificationLines ?? [];
const systems = spec.coordinateSystems ?? [];

const readers = () => {
  if (isModalRun(run)) return lines.map(() => MODAL_NO_STRESS);
  const mesh = parseVolumeMesh(bytes("mesh.bin"));
  const surface = parseDisplayMesh(bytes("surface.bin"));
  const names = bodyLabels(json<Topology>("topology.json"));
  const extent = extentOf(mesh);
  return lines.map((line) => lineReader(line, systems, mesh, surface, (tag) => names.get(tag) ?? `Body ${tag}`, extent));
};

const read = await linesOnRun<never>({
  lines,
  systems,
  readers: readers(),
  sets: run.result?.resultSets ?? [],
  stressOf: async (set) => stressIn(bytes(set === undefined ? "stress.bin" : `stress-${set}.bin`)),
});
process.stdout.write(JSON.stringify({ lines: read.map((r) => r.line) }));
