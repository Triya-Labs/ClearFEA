// SPDX-License-Identifier: AGPL-3.0-or-later
// The run's VTU bundle (SPEC 11.9; M21.11, ADR-307): one ZIP for ParaView and tools like it,
// written in the browser from the run's stored files as the single VTK file is (M3.8, ADR-057):
//
//   case.pvd      the collection ParaView opens, a data set per step
//   step-1.vtu    a static, thermal or thermal stress run's one step: the mesh and every field
//                 at its nodes, as stored
//   mode-N.vtu    a modal run's step per mode instead, its time the mode's number, each with that
//                 mode's shape as the field to warp by
//   surface.vtp   the outer surface as the viewer draws it, with every field at its vertices
//   README.txt    what each file is, the units, and a modal run's frequencies
//
// In SI as stored: positions in metres, fields named with their SI unit. Nothing is computed
// again; a mode's shape is as the run keeps it: CalculiX's, scaled so its largest displacement is
// 1 and signed (results/modal.py, ADR-070), so it has no unit.

import { zipStream } from "@clearfea/spec";
import type { DisplayMesh } from "./displayMesh";
import { vtpParts, vtuParts } from "./resultExport";
import { modeField, type ResultFields } from "./resultFields";
import type { VolumeMesh } from "./section";

/** One step of the bundle: its file, its time in the collection and the fields it holds. */
export type BundleStep = { file: string; time: number; fields: ResultFields; vectors: string };

/** The field a modal run's step warps by: the mode's shape, which has no unit. */
export const MODE_SHAPE = "mode shape";

/**
 * The steps of a run's bundle: a modal run (its frequencies given) a step per mode stored, else
 * one step of every field.
 */
export function bundleSteps(nodes: ResultFields, frequencies: readonly number[] | null): BundleStep[] {
  if (frequencies === null) return [{ file: "step-1.vtu", time: 1, fields: nodes, vectors: "displacement" }];
  const steps: BundleStep[] = [];
  frequencies.forEach((_, k) => {
    const shape = nodes.fields.get(modeField(k + 1));
    if (shape === undefined) return;
    steps.push({
      file: `mode-${k + 1}.vtu`,
      time: k + 1,
      fields: { vertexCount: nodes.vertexCount, fields: new Map([[MODE_SHAPE, { ...shape, kind: "modeShape" }]]) },
      vectors: MODE_SHAPE,
    });
  });
  if (steps.length === 0) {
    throw new Error("This run was solved before ClearFEA kept mode shapes, so it has none to export. Run the simulation again.");
  }
  return steps;
}

/** The collection ParaView opens: a data set per step at its time. */
export function pvdText(steps: readonly BundleStep[]): string {
  return [
    '<?xml version="1.0"?>',
    '<VTKFile type="Collection" version="1.0" byte_order="LittleEndian">',
    "<Collection>",
    ...steps.map((step) => `<DataSet timestep="${step.time}" group="" part="0" file="${step.file}"/>`),
    "</Collection>",
    "</VTKFile>",
    "",
  ].join("\n");
}

/** What the bundle's files are, in plain words. */
export function readmeText(runName: string, steps: readonly BundleStep[], frequencies: readonly number[] | null): string {
  const lines = [
    `Results of ClearFEA run ${runName} for ParaView and similar tools.`,
    "",
    "case.pvd      open this: it lists the steps below",
    ...steps.map((step) => `${step.file.padEnd(13)} the mesh and its values at every node${frequencies === null ? "" : `, mode ${step.time}`}`),
    "surface.vtp   the outer surface as ClearFEA draws it, with its values at every point and each triangle's face",
    "",
    "Everything is in SI units as stored: positions in metres, each value named with its unit (Pa, m/m, K, W/m^2).",
    "Positions are undeformed: warp by displacement (or a mode's shape) to see the deformed shape.",
    "The body of each element and the face of each triangle are the numbers ClearFEA shows.",
  ];
  if (frequencies !== null) {
    lines.push("", "A mode's shape has no unit: it is scaled so that its largest displacement is 1. Frequencies:");
    for (const step of steps) lines.push(`  mode ${step.time}: ${Number((frequencies[step.time - 1] ?? 0).toPrecision(8))} Hz`);
  }
  return `${lines.join("\n")}\n`;
}

/** The bundle as one ZIP, its files stored. */
export async function vtuBundle(
  runName: string,
  mesh: VolumeMesh,
  nodes: ResultFields,
  surface: { mesh: DisplayMesh; fields: ResultFields },
  frequencies: readonly number[] | null,
  modified: Date,
): Promise<Blob> {
  const steps = bundleSteps(nodes, frequencies);
  const bytes = async (parts: BlobPart[]) => new Uint8Array(await new Blob(parts).arrayBuffer());
  const text = (value: string) => new TextEncoder().encode(value);
  const surfaceVectors = frequencies === null ? "displacement" : modeField(1);
  async function* entries() {
    yield { path: "case.pvd", modified, content: text(pvdText(steps)) };
    for (const step of steps) yield { path: step.file, modified, content: await bytes(vtuParts(mesh, step.fields, step.vectors)) };
    yield { path: "surface.vtp", modified, content: await bytes(vtpParts(surface.mesh, surface.fields, surfaceVectors)) };
    yield { path: "README.txt", modified, content: text(readmeText(runName, steps, frequencies)) };
  }
  const reader = zipStream(entries()).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Blob(chunks, { type: "application/zip" });
}
