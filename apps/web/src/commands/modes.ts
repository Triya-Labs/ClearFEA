// SPDX-License-Identifier: AGPL-3.0-or-later
// Simple and Advanced modes (SPEC 0.6, 2.3, 13.2 rules 5 and 6; M19.2d, ADR-183). Simple shows
// the L1 commands and fields; Advanced shows every level. The mode is the user's own (their
// profile) unless the open simulation names its own, which is kept on the simulation's record and
// never in its spec, so changing the mode never reads as a changed setup.
//
// Simple mode hides controls, never evidence (SPEC 1.3 principle 7): a node whose L2 or L3
// setting is not its default carries an "advanced settings changed" badge in Simple mode, and
// what a run, a report or a download shows is the same in both.
//
// What is L2 or L3 here, and why:
// - A command takes the level its row of SPEC 13.3 gives (its registry entry). Greyed commands,
//   planned or not built yet, are never shown in Simple mode (13.2 rule 6, ADR-173 reading 1).
// - A field takes the level its row of SPEC sections 2 to 12 gives. Of the fields the workbench
//   has today three are not L1: the equation solver (10.1: automatic at L1, an override at L2 and
//   L3; 2.3: solver type L2), the choice of linear elements (5, linear tetrahedra: an L2 toggle;
//   L1 sees "Quadratic"), and the supports and loads 8.1 and 9.1 mark L2, which are the same ones
//   13.3 marks L2.

import {
  DEFAULT_CELLS_ACROSS,
  DEFAULT_THROUGH_THICKNESS,
  type InterfaceMode,
  type MeshSettings,
  namedMeshes,
  type Outputs,
  outputsOf,
  runSolvers,
  SOLVER_LABELS,
  type SimulationSpec,
  type Solver,
  specRunKind,
  specSolver,
} from "@clearfea/spec";
import { createContext, useContext } from "react";
import { controlsOf, type MeshControl } from "../setup/meshControls";
import type { LoadType, SupportType } from "../setup/spec";
import { command } from "./registry";
import type { Level } from "./types";

export type { InterfaceMode };

/** The mode until the user chooses one: everything the workbench showed before M19.2d. */
export const DEFAULT_MODE: InterfaceMode = "advanced";

/** The mode the workbench is drawn in now; Advanced outside a workbench. */
export const ModeContext = createContext<InterfaceMode>(DEFAULT_MODE);

/** The mode the workbench is drawn in now. */
export function useMode(): InterfaceMode {
  return useContext(ModeContext);
}

/** The mode a simulation opens in: its own, or the user's when it names none. */
export function modeOf(own: InterfaceMode | null | undefined, user: InterfaceMode): InterfaceMode {
  return own ?? user;
}

/** Whether a field or command of this level is shown in this mode. */
export function levelShown(mode: InterfaceMode, level: Level): boolean {
  return mode === "advanced" || level === 1;
}

/**
 * Whether a registry entry is shown in this mode: in Simple, only an L1 command that the
 * workbench does (a greyed one, planned or not built yet, is left out).
 */
export function entryShown(mode: InterfaceMode, entry: { level: Level; kind: string }): boolean {
  return mode === "advanced" || (entry.level === 1 && entry.kind !== "greyed");
}

/** The level of a support: its command's in the registry (SPEC 13.3, 8.1). */
export function supportLevel(type: SupportType): Level {
  return command(`supports.${type}`).level;
}

/**
 * The level of a load: its command's in the registry (SPEC 13.3, 9.1). Perfectly insulated has no
 * command (13.3 does not name it); SPEC 8.1 marks it L1 (M21.9, ADR-312).
 */
export function loadLevel(type: LoadType): Level {
  return type === "insulated" ? 1 : command(`loads.${type}`).level;
}

/**
 * The equation solver a setup gets without asking (SPEC 10.1, as built): the first the run's
 * kind may use, PaStiX for a static or thermal run and SPOOLES for a modal one.
 */
export function defaultSolver(spec: Pick<SimulationSpec, "analysis" | "modes">): Solver {
  return runSolvers(specRunKind(spec))[0] ?? "pastix";
}

/** The output requests in words, for Simple mode's "advanced settings changed" and the run list (M21.9). */
export const OUTPUT_WORDS: Readonly<Record<keyof Outputs, string>> = {
  stress: "stress",
  strain: "strain",
  reactions: "reactions",
  errorEstimate: "error estimate",
};

/** The level of the equation solver's field (SPEC 10.1, 2.3). */
export const SOLVER_LEVEL: Level = 2;

/** The level of the solver's thread count, read-only (SPEC 2.2.1, 13.3's Threads (L3); M23.5b). */
export const THREADS_LEVEL: Level = 3;

/** The level of the element order's field, where Linear is chosen (SPEC 5, linear tetrahedra). */
export const ORDER_LEVEL: Level = 2;

/**
 * The tree items whose L2 or L3 settings are not their defaults, each with what differs in
 * plain words: what Simple mode shows as "advanced settings changed" (SPEC 0.6). The same in
 * both modes; only Simple mode draws it.
 */
export function advancedChanges(spec: SimulationSpec): ReadonlyMap<string, readonly string[]> {
  const changes = new Map<string, string[]>();
  const add = (item: string, text: string) => changes.set(item, [...(changes.get(item) ?? []), text]);
  for (const support of spec.supports) {
    const entry = command(`supports.${support.type}`);
    if (entry.level > 1) add(support.id, `${entry.name} is an Advanced support.`);
  }
  for (const load of spec.loads) {
    // Perfectly insulated has no command and is L1 (loadLevel).
    if (loadLevel(load.type) > 1) add(load.id, `${command(`loads.${load.type}`).name} is an Advanced load.`);
  }
  for (const mesh of namedMeshes(spec)) {
    if ((mesh.order ?? 2) !== 2) add(mesh.id, "Element order: Linear.");
    for (const text of meshAdvancedChanges(mesh)) add(mesh.id, text);
    // The Size and Method groups' L2 items (SPEC 4.2, 13.3; M20.10f).
    for (const control of controlsOf(mesh)) {
      const text = controlAdvanced(control);
      if (text !== null) add(control.item.id, text);
    }
  }
  const solver = specSolver(spec);
  if (solver !== defaultSolver(spec)) add("control", `Equation solver: ${SOLVER_LABELS[solver]}.`);
  // Output requests and the frequency range are L2 settings (SPEC 2.2.1, 2.2.2; M21.9).
  const asked = outputsOf(spec);
  const left = (Object.keys(OUTPUT_WORDS) as (keyof Outputs)[]).filter((key) => !asked[key]);
  if (spec.outputRequests != null && left.length > 0) add("outputs", `Left out of the results: ${left.map((key) => OUTPUT_WORDS[key]).join(", ")}.`);
  if (spec.analysis === "modal" && spec.frequencyRange != null) add("analysis", "Frequency range: on.");
  // Load cases and combinations are an L2 setting (SPEC 9.1, 13.3; M21.4).
  const cases = spec.loadCases?.length ?? 0;
  const combinations = spec.combinations?.length ?? 0;
  if (spec.analysis === "linear_static" && cases + combinations > 0) {
    add("loadCases", `${cases === 1 ? "1 load case" : `${cases} load cases`} and ${combinations === 1 ? "1 combination" : `${combinations} combinations`}.`);
  }
  return changes;
}

/**
 * A mesh's L2 and L3 settings that are not their defaults (SPEC 4.1, 4.2; M20.10f), in words. The
 * fineness, the preset and the method's Automatic are L1; everything else of the Settings panel is not.
 */
export function meshAdvancedChanges(mesh: MeshSettings): string[] {
  const out: string[] = [];
  const sizing = mesh.sizing;
  if (sizing !== undefined && mesh.size !== null) out.push(`Global size: ${mesh.size.value} ${mesh.size.unit}.`);
  if (sizing !== undefined) {
    if (sizing.minSize != null) out.push(`Minimum size: ${sizing.minSize.value} ${sizing.minSize.unit}.`);
    if (sizing.curvature === false) out.push("Curvature capture: off.");
    if (sizing.curvatureAngle != null) out.push(`Curvature angle: ${sizing.curvatureAngle}°.`);
    if (sizing.growth != null) out.push(`Growth: ${sizing.growth}.`);
    if (sizing.proximity === false) out.push("Proximity capture: off.");
    if (sizing.cellsAcross != null && sizing.cellsAcross !== DEFAULT_CELLS_ACROSS) out.push(`Elements across a gap: ${sizing.cellsAcross}.`);
    if ((sizing.algorithm ?? "automatic") !== "automatic") out.push(`Volume algorithm: ${ALGORITHM_NAMES[sizing.algorithm ?? "automatic"]}.`);
  }
  if (mesh.method === "tetrahedra") out.push("Method: tetrahedra only.");
  if (mesh.throughThickness != null && mesh.throughThickness !== DEFAULT_THROUGH_THICKNESS) {
    out.push(`Elements through the thickness: ${mesh.throughThickness}.`);
  }
  if (mesh.blocks === false) out.push("Blocks: off.");
  if (mesh.integration === "full") out.push("Integration of hexahedra: full (C3D20).");
  return out;
}

/** Why an item of a mesh's Size or Method group is Advanced, or null for an L1 one (SPEC 13.3). */
function controlAdvanced(control: MeshControl): string | null {
  switch (control.kind) {
    case "local":
      if (control.item.scope === "vertices") return "Vertex size is an Advanced mesh size.";
      return control.item.behaviour === "hard" ? "A hard size." : null;
    case "divisions":
      return "Edge divisions are an Advanced mesh size.";
    case "region":
      return `${control.item.shape === "sphere" ? "Sphere" : "Box"} of influence is an Advanced mesh size.`;
    case "gap":
      return "Gap refinement is an Advanced mesh size.";
    case "method":
      return "Method per body is an Advanced mesh setting.";
  }
}

/** The volume algorithms by their names (SPEC 4.2, L3). */
export const ALGORITHM_NAMES = {
  automatic: "Program controlled",
  delaunay: "Delaunay",
  frontal: "Frontal",
  hxt: "HXT",
} as const;

/** How the badge reads, out loud and on hover. */
export const ADVANCED_CHANGED = "advanced settings changed";
