// SPDX-License-Identifier: AGPL-3.0-or-later
// What a run changed from the run before it, and its largest values, for the run list (M15.3,
// ADR-136). Both are read from the runs' frozen records, so they say what was solved, whatever
// the setup is now. Numbers only: no verdict is drawn from them (CLAUDE.md).

import {
  analysisKinds,
  type Formula,
  frozenRunSolver,
  type LocalMeshSize,
  type Quantity,
  type RunView,
  SOLVER_LABELS,
  type SolveResult,
} from "@clearfea/spec";
import { fromSi } from "../units/convert";
import type { ResultUnits } from "./displayUnits";
import { sameValue } from "./spec";

const ORDER_WORDS = { 1: "first order", 2: "second order" } as const;

function quantity(q: Quantity | null): string {
  return q === null ? "none" : `${q.value} ${q.unit}`;
}

/** Where a thermal stress setup took its temperatures (M21.14): the thermal step, or its formula. */
function temperatures(formula: Formula | null): string {
  return formula === null ? "the thermal step" : `T = ${formula.expression} (${formula.unit}; x, y, z in ${formula.lengthUnit})`;
}

/** The sizes of the complete local sizes a frozen setup meshed with, without names or ids. */
function frozenLocals(local: readonly LocalMeshSize[] | undefined): { size: Quantity }[] {
  return (local ?? []).flatMap((l) => (l.size === null || l.tags.length === 0 ? [] : [{ size: l.size }]));
}

function localSizes(local: readonly { size: Quantity }[]): string {
  return local.length === 0 ? "no local sizes" : local.map((l) => quantity(l.size)).join(", ");
}

/** Lines for the items of one kind that were added, removed or changed, matched by id. */
function itemChanges<T extends { id: string; name: string }>(
  kind: string,
  before: readonly T[],
  after: readonly T[],
): string[] {
  const lines: string[] = [];
  const old = new Map(before.map((item) => [item.id, item]));
  const now = new Set(after.map((item) => item.id));
  for (const item of after) {
    const was = old.get(item.id);
    if (was === undefined) lines.push(`Added ${kind} "${item.name}"`);
    else if (!sameValue(was, item)) {
      lines.push(was.name === item.name ? `Changed ${kind} "${item.name}"` : `Changed ${kind} "${was.name}", now "${item.name}"`);
    }
  }
  for (const item of before) if (!now.has(item.id)) lines.push(`Removed ${kind} "${item.name}"`);
  return lines;
}

/**
 * What the run changed from the one before it, one plain line each: the analysis type, the mesh
 * it was solved on, materials, coordinate systems (M16.1), supports, loads, bodies, bonds, and the solver.
 * Empty when it solved the same setup.
 */
export function runChanges(previous: RunView, run: RunView): string[] {
  const before = previous.spec;
  const after = run.spec;
  const lines: string[] = [];
  if (before.analysis !== after.analysis) {
    lines.push(`Analysis type: ${analysisKinds[before.analysis]}, now ${analysisKinds[after.analysis]}`);
  }
  if (before.modes !== after.modes && after.modes !== undefined) lines.push(`Modes: ${before.modes ?? "none"}, now ${after.modes}`);
  // Where a thermal stress run took its temperatures (M21.14, ADR-293), between two such runs.
  const [formulaBefore, formulaAfter] = [before.temperatureField?.formula ?? null, after.temperatureField?.formula ?? null];
  if (before.analysis === "thermal_stress" && after.analysis === "thermal_stress" && !sameValue(formulaBefore, formulaAfter)) {
    lines.push(`Temperatures: ${temperatures(formulaBefore)}, now ${temperatures(formulaAfter)}`);
  }
  if (!sameValue(before.stressFreeTemperature ?? null, after.stressFreeTemperature ?? null)) {
    lines.push(`Stress-free temperature: ${quantity(before.stressFreeTemperature ?? null)}, now ${quantity(after.stressFreeTemperature ?? null)}`);
  }
  // The mesh solved on: its name when the simulation has named meshes (M15.2), then its settings.
  const [was, now] = [previous.mesh, run.mesh];
  if (previous.meshId !== run.meshId) {
    const names = before.mesh.name !== after.mesh.name && after.mesh.name !== undefined ? `${before.mesh.name ?? "Mesh 1"}, now ${after.mesh.name}; ` : "";
    const parts: string[] = [];
    if (!sameValue(was.size, now.size)) parts.push(`size ${quantity(was.size)}, now ${quantity(now.size)}`);
    if (was.order !== now.order) parts.push(`${ORDER_WORDS[was.order]}, now ${ORDER_WORDS[now.order]}`);
    const [localBefore, localAfter] = [frozenLocals(before.mesh.local), frozenLocals(after.mesh.local)];
    if (!sameValue(localBefore, localAfter)) parts.push(`${localSizes(localBefore)}, now ${localSizes(localAfter)}`);
    if (was.elementCount !== null && now.elementCount !== null && was.elementCount !== now.elementCount) {
      parts.push(`${was.elementCount.toLocaleString("en-US")} elements, now ${now.elementCount.toLocaleString("en-US")}`);
    }
    lines.push(`Mesh: ${names}${parts.length > 0 ? parts.join("; ") : "made again with the same settings"}`);
  }
  lines.push(...itemChanges("material", before.materials, after.materials));
  if (!sameValue(before.bodies, after.bodies)) lines.push("Changed which material each body has");
  if (!sameValue(before.bonds ?? [], after.bonds ?? [])) lines.push("Changed the bonds between bodies");
  lines.push(...itemChanges("coordinate system", before.coordinateSystems ?? [], after.coordinateSystems ?? []));
  lines.push(...itemChanges("support", before.supports, after.supports));
  lines.push(...itemChanges("load", before.loads, after.loads));
  const [solverBefore, solverAfter] = [frozenRunSolver(before, previous.result), frozenRunSolver(after, run.result)];
  if (solverBefore !== solverAfter) lines.push(`Solver: ${SOLVER_LABELS[solverBefore]}, now ${SOLVER_LABELS[solverAfter]}`);
  return lines;
}

function figure(value: number, unit: string, kind: string): string {
  return `${Number(fromSi(value, unit, kind).toPrecision(4))} ${unit}`;
}

/** A succeeded run's largest values, in the display units, for the run list. */
export function runMaxima(run: RunView, units: ResultUnits): { label: string; value: string }[] {
  const result = run.status === "succeeded" ? run.result : null;
  if (result === null) return [];
  const rows: { label: string; value: string }[] = [];
  if (result.frequencies !== undefined && result.frequencies.length > 0) {
    rows.push({ label: "First frequency", value: `${Number(result.frequencies[0]?.toPrecision(4))} Hz` });
    return rows;
  }
  // A run of load cases (M21.4, ADR-317) keeps its first load case's summary as its own: its
  // largest values are the largest over every result set, with the set that holds each named.
  const sets: { name: string | null; result: SolveResult }[] =
    result.resultSets !== undefined && result.resultSets.length > 1
      ? result.resultSets.map((s) => ({ name: `${s.kind === "combination" ? "combination" : "load case"} "${s.name}"`, result: s.result }))
      : [{ name: null, result }];
  const largest = (label: string, read: (r: SolveResult) => number | undefined, unit: string, kind: string) => {
    let best: { value: number; name: string | null } | null = null;
    for (const s of sets) {
      const value = read(s.result);
      if (value !== undefined && (best === null || value > best.value)) best = { value, name: s.name };
    }
    if (best !== null) rows.push({ label: best.name === null ? label : `${label}, ${best.name}`, value: figure(best.value, unit, kind) });
  };
  largest("Largest displacement", (r) => r.displacement?.max.value, units.length, "length");
  largest("Largest von Mises stress", (r) => r.vonMises?.max.value, units.pressure, "pressure");
  if (result.temperature !== undefined) {
    rows.push({ label: "Highest temperature", value: figure(result.temperature.max.value, units.temperature, "temperature") });
  }
  return rows;
}
