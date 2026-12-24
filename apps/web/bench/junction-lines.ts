// SPDX-License-Identifier: AGPL-3.0-or-later
// SPEC 19.5's acceptance row (M22.19, ADR-399): the classification lines of acceptance case A at
// its nozzle junction, read on the tet10 mesh and on the swept shell's, exactly as the Linearize
// panel and the report read them (`lineReader`), beside the hand values: Lamé's closed form with
// closed ends far from the nozzle, and the piping load's stresses at the pad's edge by Bijlaard's
// method (wrc_style.py), whose membrane ± bending is what a line's linearisation gives.
//
//   node --import ./bench/ts-paths.mjs --experimental-strip-types bench/junction-lines.ts \
//     TET10_DIR SWEPT_DIR WRC_JSON
//
// Each folder holds one run of the case with two load cases, the pressure with its end thrusts and
// the piping load, and their sum as a combination: mesh.bin (GET /api/runs/<id>/mesh), stress-1.bin
// to stress-3.bin (GET /api/runs/<id>/nodes?field=stress&set=<k>), surface.bin (GET
// /api/runs/<id>/surface) and run.json (GET /api/runs/<id>). WRC_JSON is what
// `python3 wrc_style.py --json` writes. Prints Markdown tables, in MPa.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ClassificationLine } from "@clearfea/spec";
import { type LineOutcome, lineReader } from "../src/viewer/classificationLines";
import { parseDisplayMesh } from "../src/viewer/displayMesh";
import type { LineRowKey } from "../src/viewer/linearisation";
import { parseResultFields } from "../src/viewer/resultFields";
import { parseVolumeMesh } from "../src/viewer/section";

const CASE = join(import.meta.dirname, "../../../verification/acceptance/A-nozzle-on-shell");
const LOADS = ["Pressure", "Piping load", "All loads"] as const;
const [tet10, swept, wrcFile] = process.argv.slice(2);
if (tet10 === undefined || swept === undefined || wrcFile === undefined) throw new Error("Give TET10_DIR SWEPT_DIR WRC_JSON.");

const bytes = (path: string): ArrayBuffer => {
  const file = readFileSync(path);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
};
const lines = (JSON.parse(readFileSync(join(CASE, "spec.json"), "utf8")) as { classificationLines: ClassificationLine[] }).classificationLines;

/** Lines through the shell all the way round it, 450 mm past the nozzle: the pressure's stress at one
 * place holds the shell's ovalisation about its opening, whose mean round the shell is none. */
const ROUND = 36;
const round = Array.from({ length: ROUND }, (_, k): ClassificationLine => {
  const angle = (2 * Math.PI * k) / ROUND;
  const at = (r: number) => {
    const mm = (value: number) => ({ value, unit: "mm" });
    return { x: mm(450), y: mm(r * Math.sin(angle)), z: mm(-r * Math.cos(angle)) };
  };
  return { ...(lines[0] as ClassificationLine), id: `round-${k}`, name: `Round ${k}`, start: at(300), end: at(310) };
});

/** Every line, the case's and then those round the shell, read on every load of one run:
 * outcome[load][line]. */
function read(dir: string): LineOutcome[][] {
  const mesh = parseVolumeMesh(bytes(join(dir, "mesh.bin")));
  const surface = parseDisplayMesh(bytes(join(dir, "surface.bin")));
  const run = (JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as { run: { mesh: { elementCount: number; nodeCount: number } } }).run;
  console.log(`${dir.split("/").at(-1)}: ${run.mesh.elementCount} elements, ${run.mesh.nodeCount} nodes`);
  const readers = [...lines, ...round].map((line) => {
    const reader = lineReader(line, [], mesh, surface, (tag) => `Body ${tag}`);
    if (typeof reader === "string") throw new Error(`${dir}, ${line.name}: ${reader}`);
    return reader;
  });
  return LOADS.map((_, k) => {
    const stress = parseResultFields(bytes(join(dir, `stress-${k + 1}.bin`))).fields.get("stress");
    if (stress === undefined) throw new Error(`${dir}: no stress in stress-${k + 1}.bin`);
    return readers.map((reader, l) => {
      const outcome = reader(stress.values);
      if (typeof outcome === "string") throw new Error(`${dir}, line ${l + 1}: ${outcome}`);
      return outcome;
    });
  });
}

const MPa = (v: number) => (v / 1e6).toFixed(1);
const table = (head: string[], rows: string[][]) =>
  console.log(["", ...[head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`)].join("\n"));

const runs = [read(tet10), read(swept)] as const;
const of = (mesh: 0 | 1, load: number, id: string): LineOutcome => {
  const outcome = runs[mesh][load]?.[lines.findIndex((l) => l.id === id)];
  if (outcome === undefined) throw new Error(`No line ${id}`);
  return outcome;
};

for (const [k, load] of LOADS.entries()) {
  console.log(`\n${load}: von Mises stress of the linearised tensor`);
  const rows = lines.map((line) => {
    const cells = (["membrane", "membraneBendingStart", "membraneBendingEnd"] as LineRowKey[]).map((key) => {
      const [a, b] = ([0, 1] as const).map((mesh) => of(mesh, k, line.id).linearisation.rows[key].vonMises) as [number, number];
      return `${MPa(a)} / ${MPa(b)} (${((100 * (b - a)) / a).toFixed(1)} %)`;
    });
    return [line.name, ...cells];
  });
  table(["Line", "Membrane, tet10 / swept", "Membrane + bending, start", "Membrane + bending, end"], rows);
}

console.log("\nWarnings, all loads");
for (const line of lines) {
  for (const mesh of [0, 1] as const) {
    for (const w of of(mesh, 2, line.id).warnings) console.log(`- ${line.name}, ${mesh === 0 ? "tet10" : "swept"}: ${w.text}`);
  }
}

// Far from the nozzle: Lamé with closed ends, r from 300 to 310 mm, 2 MPa, averaged in closed form.
const [ri, ro, p] = [0.3, 0.31, 2e6];
const t = ro - ri;
const A = (p * ri * ri) / (ro * ro - ri * ri);
const B = A * ro * ro;
const mean = (B * (1 / ri - 1 / ro)) / t;
const moment = ((6 * B) / (t * t)) * (Math.log(ro / ri) - (ri + t / 2) * (1 / ri - 1 / ro));
/** The shell's own direction at a line through it: along its axis (x), through its wall or round it. */
const shellAxis = (outcome: LineOutcome, axis: "hoop" | "axial" | "through"): readonly number[] => {
  const through = outcome.linearisation.frame.axes[0];
  return axis === "axial" ? [1, 0, 0] : axis === "through" ? through : [0, -through[2], through[1]];
};
/** A row's normal stress along `axis`, which must be one of the line's frame axes. */
const component = (outcome: LineOutcome, key: LineRowKey, axis: readonly number[]) => {
  const { axes } = outcome.linearisation.frame;
  const s = outcome.linearisation.rows[key].tensor;
  const i = axes.findIndex((a) => Math.abs(a[0] * (axis[0] ?? 0) + a[1] * (axis[1] ?? 0) + a[2] * (axis[2] ?? 0)) > 0.999);
  if (i < 0) throw new Error("The frame does not lie along the shell.");
  return s[i] ?? Number.NaN;
};
/** A component on each line round the shell, in the line's own directions, and the mean of them. */
const roundTheShell = (mesh: 0 | 1, key: LineRowKey, axis: "hoop" | "axial" | "through", load = 0) =>
  (runs[mesh][load]?.slice(lines.length) ?? []).map((outcome) => component(outcome, key, shellAxis(outcome, axis)));
const meanRound = (mesh: 0 | 1, key: LineRowKey, axis: "hoop" | "axial" | "through") =>
  roundTheShell(mesh, key, axis).reduce((sum, value) => sum + value, 0) / ROUND;
console.log(`\n450 mm past the nozzle, pressure alone, mean of ${ROUND} lines round the shell, against Lamé with closed ends`);
const far = (name: string, hand: number, key: LineRowKey, axis: "hoop" | "axial" | "through") => {
  const got = ([0, 1] as const).map((mesh) => meanRound(mesh, key, axis));
  return [name, (hand / 1e6).toFixed(2), ...got.map((v) => `${(v / 1e6).toFixed(2)} (${((v - hand) / 1e6).toFixed(2)})`)];
};
table(
  ["Stress", "Lamé", "Tet10 (difference)", "Swept (difference)"],
  [
    far("Membrane, hoop", A + mean, "membrane", "hoop"),
    far("Membrane, axial", A, "membrane", "axial"),
    far("Membrane, through the wall", A - mean, "membrane", "through"),
    far("Bending at the outside, hoop", moment, "bendingEnd", "hoop"),
  ],
);
for (const [mesh, name] of [[0, "Tet10"], [1, "Swept"]] as const) {
  const values = roundTheShell(mesh, "bendingEnd", "hoop").map((value) => value / 1e6);
  console.log(
    `\n${name}: the hoop bending at the outside, line by line round the shell: ${Math.min(...values).toFixed(2)} to ${Math.max(...values).toFixed(2)}`,
  );
}

// The hoop stress on the case's own line there, load by load: the shell goes out of round under
// both, the piping load the more, while the mean round the shell stays Lamé's.
console.log("\nHoop stress on the line under the axis, and the mean of the lines round the shell, tet10 / swept");
table(
  ["Load", "Inside", "Outside", "Mean membrane", "Mean bending at the outside", "Bending from line to line"],
  LOADS.map((load, k) => {
    const both = (read: (mesh: 0 | 1) => number) => ([0, 1] as const).map((mesh) => (read(mesh) / 1e6).toFixed(2)).join(" / ");
    const own = (key: LineRowKey) => both((mesh) => component(of(mesh, k, "far-field"), key, shellAxis(of(mesh, k, "far-field"), "hoop")));
    const mean = (key: LineRowKey) => both((mesh) => roundTheShell(mesh, key, "hoop", k).reduce((sum, value) => sum + value, 0) / ROUND);
    const bending = roundTheShell(0, "bendingEnd", "hoop", k).map((value) => value / 1e6);
    return [load, own("totalStart"), own("totalEnd"), mean("membrane"), mean("bendingEnd"), `${Math.min(...bending).toFixed(1)} to ${Math.max(...bending).toFixed(1)}`];
  }),
);

// The pad's edge, 8 mm out: the piping load alone against Bijlaard's method, membrane and bending.
type Point = { total: { x_out: number; theta_out: number; x_in: number; theta_in: number } };
type Attachment = { attachment: string; points: Record<string, Record<string, Point>> };
const padEdge = (JSON.parse(readFileSync(wrcFile, "utf8")) as Attachment[]).find((a) => a.attachment === "Pad edge");
console.log("\nThe pad's edge, 8 mm out, piping load alone, against Bijlaard's method");
const rows: string[][] = [];
for (const [id, point] of [["pad-edge-along", "A"], ["pad-edge-around", "C"]] as const) {
  const hand = padEdge?.points["8"]?.[point]?.total;
  if (hand === undefined) throw new Error(`No point ${point} in ${wrcFile}`);
  for (const [name, axis, key] of [["along the shell", "axial", "x"], ["round the shell", "hoop", "theta"]] as const) {
    for (const [part, row, value] of [
      ["Membrane", "membrane", (hand[`${key}_out`] + hand[`${key}_in`]) / 2],
      ["Bending, outside", "bendingEnd", (hand[`${key}_out`] - hand[`${key}_in`]) / 2],
    ] as const) {
      const got = ([0, 1] as const).map((mesh) => MPa(component(of(mesh, 1, id), row, shellAxis(of(mesh, 1, id), axis))));
      rows.push([`${point}, ${name}`, part, value.toFixed(1), ...got]);
    }
  }
}
table(["Point", "Part", "Bijlaard", "Tet10", "Swept"], rows);
