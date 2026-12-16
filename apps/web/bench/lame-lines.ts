// SPDX-License-Identifier: AGPL-3.0-or-later
// SPEC 19.5's Lamé SCL check (M21.1, ADR-286): classification lines through the wall of V-01's
// tube (tet10) and V-33's (swept hex20), inner radius 40 mm, outer 60 mm, 10 MPa inside, open end,
// read on a solved run exactly as the Linearize panel and the report read them (`lineOutcome`), in
// both modes, held to the Lamé solution's membrane and membrane plus bending, worked out in closed
// form. Each line runs from the bore to the outside at z = 225 mm, at angles round the axis.
//
//   node --import ./bench/ts-paths.mjs --experimental-strip-types bench/lame-lines.ts RUN_DIR...
//
// RUN_DIR holds a run's mesh.bin (GET /api/runs/<id>/mesh) and stress.bin (GET
// /api/runs/<id>/nodes?field=stress), and a run.json (GET /api/runs/<id>) for its element count
// (docs/VERIFICATION.md, "Stress linearisation"). Prints a Markdown table per run, and the same
// arithmetic on the exact Lamé stresses, which separates the sampling rule from the mesh.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ClassificationLine, LinearisationMethod } from "@clearfea/spec";
import { lineOutcome } from "../src/viewer/classificationLines";
import {
  type Linearisation,
  type LineRowKey,
  type Tensor6,
  membraneAndBending,
  trescaOf,
  vonMisesOf,
} from "../src/viewer/linearisation";
import { parseResultFields } from "../src/viewer/resultFields";
import { parseVolumeMesh } from "../src/viewer/section";

const A = 0.04;
const B = 0.06;
const P = 10e6;
const T = B - A;
const LAME_A = (P * A * A) / (B * B - A * A);
const LAME_B = (P * A * A * B * B) / (B * B - A * A);

/** Lamé's stress at radius r in the line's frame: x radial, y hoop, z axial (open end). */
const lame = (r: number): Tensor6 => [LAME_A - LAME_B / (r * r), LAME_A + LAME_B / (r * r), 0, 0, 0, 0];

/** The closed-form linearisation: σm = (1/t)∫σ dr, σb = (6/t²)∫σ (r − a − t/2) dr, bending at x = t. */
function exact(method: LinearisationMethod): { membrane: Tensor6; bending: Tensor6 } {
  const mean = LAME_B * (1 / A - 1 / B) / T; // (1/t)∫ B/r² dr
  const moment = ((6 * LAME_B) / (T * T)) * (Math.log(B / A) - (A + T / 2) * (1 / A - 1 / B)); // (6/t²)∫ B/r² (x − t/2) dr
  const membrane: Tensor6 = [LAME_A - mean, LAME_A + mean, 0, 0, 0, 0];
  const bending: Tensor6 = [method === "asme" ? 0 : -moment, moment, 0, 0, 0, 0];
  return { membrane, bending };
}

const plus = (a: Tensor6, b: Tensor6, k: number): Tensor6 => a.map((v, i) => v + k * (b[i] ?? 0)) as unknown as Tensor6;

/** The rows the check compares: membrane and membrane plus bending at both ends, hoop and equivalents. */
function rows(membrane: Tensor6, bending: Tensor6): Record<string, number> {
  const start = plus(membrane, bending, -1);
  const end = plus(membrane, bending, 1);
  return {
    "M hoop": membrane[1],
    "M radial": membrane[0],
    "M+B hoop, start": start[1],
    "M+B hoop, end": end[1],
    "M von Mises": vonMisesOf(membrane),
    "M+B von Mises, start": vonMisesOf(start),
    "M+B von Mises, end": vonMisesOf(end),
    "M Tresca": trescaOf(membrane),
    "M+B Tresca, start": trescaOf(start),
    "M+B Tresca, end": trescaOf(end),
  };
}

const mm = (v: number) => ({ value: v, unit: "mm" });

function line(angle: number, samples: number, method: LinearisationMethod): ClassificationLine {
  const c = Math.cos((angle * Math.PI) / 180);
  const s = Math.sin((angle * Math.PI) / 180);
  return {
    id: "line-1",
    name: `${angle}°`,
    start: { x: mm(40 * c), y: mm(40 * s), z: mm(225) },
    end: { x: mm(60 * c), y: mm(60 * s), z: mm(225) },
    samples,
    method,
    coordinateSystem: null,
    membrane: null,
    bending: null,
    peak: null,
    allowable: null,
    yieldStrength: null,
  };
}

const MPa = (v: number) => (v / 1e6).toFixed(3);
const percent = (v: number, ref: number) => `${((100 * (v - ref)) / Math.abs(ref)).toFixed(2)} %`;

function compare(title: string, got: Record<string, number>, ref: Record<string, number>, worst: { value: number }): string[] {
  const out = [`| ${title} | ${Object.keys(ref).map((k) => `${MPa(got[k] ?? Number.NaN)} (${percent(got[k] ?? Number.NaN, ref[k] ?? 1)})`).join(" | ")} |`];
  for (const key of Object.keys(ref)) {
    if (key === "M radial") continue; // a small value: compared in MPa, not as a share
    worst.value = Math.max(worst.value, Math.abs((got[key] ?? 0) - (ref[key] ?? 0)) / Math.abs(ref[key] ?? 1));
  }
  return out;
}

const keys = Object.keys(rows(exact("asme").membrane, exact("asme").bending));
const header = [`| Line | ${keys.join(" | ")} |`, `|${" --- |".repeat(keys.length + 1)}`];

for (const method of ["asme", "en"] as const) {
  const ref = exact(method);
  console.log(`\nLamé, ${method}: ${keys.map((k) => `${k} ${MPa(rows(ref.membrane, ref.bending)[k] ?? 0)}`).join(", ")} MPa`);
  // The sampling rule alone: the exact stresses at n evenly spaced points, half weights at the ends.
  const table = [...header];
  const worst = { value: 0 };
  for (const n of [11, 47, 101]) {
    const total = new Float64Array(6 * n);
    for (let k = 0; k < n; k++) total.set(lame(A + (T * k) / (n - 1)), 6 * k);
    const sampled = membraneAndBending(total, n, T, method);
    table.push(...compare(`exact stresses, ${n} points`, rows(sampled.membrane, sampled.bending), rows(ref.membrane, ref.bending), worst));
  }
  console.log(table.join("\n"));
}

const summary = ["| Run | Mode | 47 points, 8 angles | 11 points | 101 points |", "| --- | --- | --- | --- | --- |"];

for (const dir of process.argv.slice(2)) {
  const mesh = parseVolumeMesh(readFileSync(join(dir, "mesh.bin")).buffer as ArrayBuffer);
  const stress = parseResultFields(readFileSync(join(dir, "stress.bin")).buffer as ArrayBuffer).fields.get("stress");
  if (stress === undefined) throw new Error(`${dir}: no stress field`);
  let elements = "";
  try {
    const run = JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as { mesh: { elementCount: number; nodeCount: number } };
    elements = `, ${run.mesh.elementCount} elements, ${run.mesh.nodeCount} nodes`;
  } catch {
    elements = "";
  }
  console.log(`\n## ${dir}${elements}`);
  for (const method of ["asme", "en"] as const) {
    const ref = rows(exact(method).membrane, exact(method).bending);
    const worst = { value: 0 };
    const bySamples = new Map<number, { value: number }>();
    const table = [...header];
    for (const samples of [47, 11, 101]) {
      const ofThese = { value: 0 };
      bySamples.set(samples, ofThese);
      for (const angle of samples === 47 ? [0, 22.5, 45, 67.5, 90, 135, 180, 270] : [45]) {
        const outcome = lineOutcome(line(angle, samples, method), [], mesh, stress.values, null, (tag) => `Body ${tag}`);
        if (typeof outcome === "string") throw new Error(`${dir} ${angle}°: ${outcome}`);
        const lin: Linearisation = outcome.linearisation;
        const row = (key: LineRowKey) => lin.rows[key].tensor;
        // The automatic frame must be radial, hoop and axial here.
        const radial = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180), 0];
        const along = lin.frame.axes[0].reduce((s, v, i) => s + v * (radial[i] ?? 0), 0);
        const axial = Math.abs(lin.frame.axes[2][2]);
        if (along < 0.9999 || axial < 0.9999) throw new Error(`${dir} ${angle}°: frame ${JSON.stringify(lin.frame.axes)}`);
        const got = rows(row("membrane"), row("bendingEnd"));
        table.push(...compare(`${angle}°, ${samples} points${outcome.moved.some((m) => m > 0) ? " (end moved onto the mesh)" : ""}`, got, ref, ofThese));
        worst.value = Math.max(worst.value, ofThese.value);
      }
    }
    console.log(`\n### ${method}: largest difference ${(100 * worst.value).toFixed(2)} % (membrane radial left out)\n`);
    console.log(table.join("\n"));
    const share = (n: number) => `${(100 * (bySamples.get(n)?.value ?? 0)).toFixed(2)} %`;
    summary.push(`| ${dir.split("/").at(-1)}${elements} | ${method} | ${share(47)} | ${share(11)} | ${share(101)} |`);
  }
}

console.log("\n## Largest difference from Lamé, membrane and membrane plus bending (hoop, von Mises, Tresca)\n");
console.log(summary.join("\n"));
