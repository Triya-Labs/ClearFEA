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
  type InterfaceMode,
  namedMeshes,
  runSolvers,
  SOLVER_LABELS,
  type SimulationSpec,
  type Solver,
  specRunKind,
  specSolver,
} from "@clearfea/spec";
import { createContext, useContext } from "react";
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

/** The level of a load: its command's in the registry (SPEC 13.3, 9.1). */
export function loadLevel(type: LoadType): Level {
  return command(`loads.${type}`).level;
}

/**
 * The equation solver a setup gets without asking (SPEC 10.1, as built): the first the run's
 * kind may use, PaStiX for a static or thermal run and SPOOLES for a modal one.
 */
export function defaultSolver(spec: Pick<SimulationSpec, "analysis" | "modes">): Solver {
  return runSolvers(specRunKind(spec))[0] ?? "pastix";
}

/** The level of the equation solver's field (SPEC 10.1, 2.3). */
export const SOLVER_LEVEL: Level = 2;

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
    const entry = command(`loads.${load.type}`);
    if (entry.level > 1) add(load.id, `${entry.name} is an Advanced load.`);
  }
  for (const mesh of namedMeshes(spec)) {
    if ((mesh.order ?? 2) !== 2) add(mesh.id, "Element order: Linear.");
  }
  const solver = specSolver(spec);
  if (solver !== defaultSolver(spec)) add("control", `Equation solver: ${SOLVER_LABELS[solver]}.`);
  return changes;
}

/** How the badge reads, out loud and on hover. */
export const ADVANCED_CHANGED = "advanced settings changed";
