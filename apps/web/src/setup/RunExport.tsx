// SPDX-License-Identifier: AGPL-3.0-or-later
// The Run panel's export of a succeeded run (M3.8, ADR-057): the results at every node and the
// reactions as CSV in the units the result is shown in, and the mesh with every field as a VTK
// file in SI for ParaView and similar tools, and since M21.11 (ADR-307) the bundle of a VTU per
// step, its collection and the surface (src/viewer/vtu.ts). Built in the browser from the run's
// stored files (src/viewer/resultExport.ts), so every run solved since M3.4 can be exported
// without a rerun.

import { type RunView, type SolveResult, temperaturesByFormula } from "@clearfea/spec";
import { useState } from "react";
import { fetchRunFields, fetchRunMesh, fetchRunNodes, fetchRunSurface } from "../api/runs";
import { parseDisplayMesh } from "../viewer/displayMesh";
import { type ExportUnits, heatFlowsCsv, nodeCsvChunks, reactionsCsv, vtuParts } from "../viewer/resultExport";
import { parseResultFields } from "../viewer/resultFields";
import { parseVolumeMesh } from "../viewer/section";
import { vtuBundle } from "../viewer/vtu";
import { saveBlob } from "../saveBlob";
import { Button, Notice } from "../ui";

export type ExportKind = "nodes" | "reactions" | "heatFlows" | "vtk" | "bundle";
type Kind = ExportKind;

/** Saves Blob parts as a file through a temporary link. */
function save(parts: BlobPart[], type: string, name: string): void {
  saveBlob(new Blob(parts, { type }), name);
}

/** The run's mesh and its values at every node (of result set `set`, M21.4), or the problem in plain words. */
async function meshAndNodes(runId: string, set: number | undefined) {
  const [mesh, nodes] = await Promise.all([fetchRunMesh(runId), fetchRunNodes(runId, set)]);
  if (mesh.kind !== "ok") throw new Error(mesh.problem);
  if (nodes.kind !== "ok") throw new Error(nodes.problem);
  return { mesh: parseVolumeMesh(mesh.value), nodes: parseResultFields(nodes.value) };
}

/** The files a run offers, with their labels, and whether each can be made. A thermal stress run
 * whose temperatures a formula gave solved no heat, so it offers no heat flows (M21.14); a modal
 * run offers only the ParaView bundle, a step per mode (M21.11). */
export function exportsOf(
  run: Pick<RunView, "files" | "spec">,
  result: SolveResult,
  thermal: boolean,
  thermalStress: boolean,
): { kind: ExportKind; label: string; disabled: boolean }[] {
  const hasNodes = run.files.includes("nodes.bin");
  const bundle = { kind: "bundle" as const, label: "Steps and surface for ParaView (ZIP)", disabled: !hasNodes };
  if (run.spec.analysis === "modal") return [bundle];
  const heat = thermal || (thermalStress && !temperaturesByFormula(run.spec));
  return [
    { kind: "nodes" as const, label: "Results at every node (CSV)", disabled: !hasNodes },
    ...(thermal ? [] : [{ kind: "reactions" as const, label: "Reactions and loads (CSV)", disabled: false }]),
    ...(heat ? [{ kind: "heatFlows" as const, label: "Heat flows (CSV)", disabled: result.heatFlows === undefined }] : []),
    { kind: "vtk" as const, label: "Mesh and results (VTK)", disabled: !hasNodes },
    bundle,
  ];
}

/**
 * The end of an export file's name for result set `set` of a run of load cases (M21.4): the set's
 * name, lower case, words joined by hyphens; nothing for a run without sets.
 */
export function setSuffix(result: SolveResult, set: number | undefined): string {
  const sets = result.resultSets ?? [];
  if (sets.length === 0) return "";
  const name = sets[(set ?? 1) - 1]?.name ?? sets[0]?.name ?? "";
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `-${slug === "" ? `set-${set ?? 1}` : slug}`;
}

/**
 * Makes one export file of the run and saves it; gives the file's name, or throws the problem. A
 * run of load cases exports the result set `set` shown, `result` being its summary (M21.4).
 */
export async function exportRun(kind: ExportKind, run: RunView, result: SolveResult, units: ExportUnits, set?: number): Promise<string> {
  const base = `clearfea-run-${run.id.slice(0, 8)}${setSuffix(result, set)}`;
  if (kind === "heatFlows") {
    save([heatFlowsCsv(result, run.spec, units)], "text/csv;charset=utf-8", `${base}-heat-flows.csv`);
    return `${base}-heat-flows.csv`;
  }
  if (kind === "reactions") {
    save([reactionsCsv(result, run.spec, units)], "text/csv;charset=utf-8", `${base}-reactions.csv`);
    return `${base}-reactions.csv`;
  }
  const { mesh, nodes } = await meshAndNodes(run.id, set);
  if (kind === "bundle") {
    const [surface, fields] = await Promise.all([fetchRunSurface(run.id), fetchRunFields(run.id, set)]);
    if (surface.kind !== "ok") throw new Error(surface.problem);
    if (fields.kind !== "ok") throw new Error(fields.problem);
    const frequencies = run.spec.analysis === "modal" ? (result.frequencies ?? []) : null;
    const surfaceFiles = { mesh: parseDisplayMesh(surface.value), fields: parseResultFields(fields.value) };
    const modified = new Date(run.finishedAt ?? run.createdAt);
    saveBlob(await vtuBundle(run.id.slice(0, 8), mesh, nodes, surfaceFiles, frequencies, modified), `${base}-paraview.zip`);
    return `${base}-paraview.zip`;
  }
  if (kind === "vtk") {
    save(vtuParts(mesh, nodes), "application/octet-stream", `${base}.vtu`);
    return `${base}.vtu`;
  }
  // A large model takes many seconds to write as text: let the page redraw between chunks.
  const chunks: string[] = [];
  for (const chunk of nodeCsvChunks(mesh, nodes, units)) {
    chunks.push(chunk);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  save(chunks, "text/csv;charset=utf-8", `${base}-nodes.csv`);
  return `${base}-nodes.csv`;
}

/**
 * What the export's files hold and in which units (M3.8, M21.11): the text behind the Export
 * fold's ? mark in the run's panel since M25.7a, word for word as it stood under the buttons.
 */
export function exportNote(run: Pick<RunView, "files" | "spec">, thermal: boolean, thermalStress: boolean): string {
  const hasNodes = run.files.includes("nodes.bin");
  const text =
    run.spec.analysis === "modal"
      ? hasNodes
        ? "The ZIP holds a ParaView collection (case.pvd) with the mesh and each mode's shape in a VTK file of its own, the mode's number as its time, the outer surface (surface.vtp) and the frequencies, in SI units."
        : "This run was solved before node values were kept, so its mode shapes cannot be exported. Run again to export them."
      : thermal
        ? "CSV files are in the units shown above, the results one row per mesh node numbered as in the solver input. The VTK file (.vtu) holds the mesh and the temperature and heat flux at its nodes in SI units (m, K, W/m²)."
        : thermalStress && hasNodes && temperaturesByFormula(run.spec)
          ? "CSV files are in the units shown above, one row per mesh node numbered as in the solver input. The VTK file (.vtu) holds the undeformed mesh and every result at its nodes, the temperatures the formula gave too, in SI units (m, Pa, m/m, K); warp by displacement to see the deformed shape."
          : thermalStress && hasNodes
            ? "CSV files are in the units shown above, one row per mesh node numbered as in the solver input. The VTK file (.vtu) holds the undeformed mesh and every result at its nodes, temperatures and heat fluxes too, in SI units (m, Pa, m/m, K, W/m²); warp by displacement to see the deformed shape."
            : hasNodes
              ? "CSV files are in the units shown above, one row per mesh node numbered as in the solver input. The VTK file (.vtu) holds the undeformed mesh and every result at its nodes in SI units (m, Pa, m/m); warp by displacement to see the deformed shape."
              : "This run was solved before node values were kept, so only the reactions can be exported. Run again to export the results at every node.";
  return run.spec.analysis !== "modal" && hasNodes
    ? `${text} The ZIP for ParaView holds the same as a collection (case.pvd) and the outer surface (surface.vtp).`
    : text;
}

export function RunExport({
  run,
  result,
  units,
  thermal = false,
  thermalStress = false,
  set,
}: {
  run: RunView;
  /** The summary of the result set shown (resultOfSet). */
  result: SolveResult;
  units: ExportUnits;
  /** The result set of a run of load cases exported (M21.4), the first when left out. */
  set?: number;
  /** A steady-state thermal run (M5.1): temperatures and heat fluxes at the nodes, and heat
   * flows instead of reactions and loads (M5.3). */
  thermal?: boolean;
  /** A thermal stress run (M5.4): the structural results and the thermal ones, the reactions
   * and loads and the heat flows. */
  thermalStress?: boolean;
}) {
  const [busy, setBusy] = useState<Kind | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const start = (kind: Kind) => {
    setBusy(kind);
    setProblem(null);
    exportRun(kind, run, result, units, set)
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(null));
  };

  return (
    <section aria-label="Export">
      <div className="run-buttons run-buttons-column">
        {exportsOf(run, result, thermal, thermalStress).map(({ kind, label, disabled }) => (
          <Button key={kind} onClick={() => start(kind)} disabled={busy !== null || disabled}>
            {busy === kind ? "Preparing…" : label}
          </Button>
        ))}
      </div>
      {problem !== null && (
        <Notice kind="error" role="alert">
          {problem}
        </Notice>
      )}
    </section>
  );
}
