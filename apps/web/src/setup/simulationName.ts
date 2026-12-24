// SPDX-License-Identifier: AGPL-3.0-or-later
// The name of a simulation nobody has named (M22.28, ADR-410). "Start setup" calls it "Static
// structural", the analysis every setup starts with; once another type is stored, that name would
// say what the simulation is not, in the tree, the list of jobs and the report. So a name that is
// still its analysis type's own follows the type, and one the user typed is never touched. A
// simulation stored before this keeps its name until its type changes.

import { type AnalysisType, analysisKinds, type SimulationView } from "@clearfea/spec";
import { useEffect, useRef } from "react";
import { getSimulation, renameSimulation } from "../api/simulations";
import { NEW_SIMULATION_NAME, type useSimulation } from "./useSimulation";

/** What a simulation of this type is called until its user names it. */
export function ownName(analysis: AnalysisType): string {
  return analysis === "linear_static" ? NEW_SIMULATION_NAME : analysisKinds[analysis];
}

/** The simulation's name after its type changed: the new type's own where it had the old one's. */
export function nameAfter(name: string, before: AnalysisType, after: AnalysisType): string {
  return name === ownName(before) ? ownName(after) : name;
}

/**
 * Keeps the project's list in step with the open simulation's analysis type once a change of it is
 * stored: the list's own copy of the setup, and the name where it follows. The new name shows at
 * once; it is stored only where the server still holds the old one, so a name given in another tab
 * meanwhile stands, and it goes back where it could not be stored. `open` is null where nothing is
 * stored (an example).
 */
export function useSimulationName(
  open: Pick<ReturnType<typeof useSimulation>, "setup" | "save"> | null,
  listed: readonly SimulationView[],
  change: (id: string, changes: Partial<Pick<SimulationView, "name" | "spec">>) => void,
): void {
  const stored = open?.setup.kind === "open" && open.save.kind === "saved" ? open.setup : null;
  const entry = stored === null ? undefined : listed.find((s) => s.id === stored.id);
  const latest = useRef({ stored, entry });
  latest.current = { stored, entry };
  // One name at a time: two changes in quick succession are read and stored in their order.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const changed = stored !== null && entry !== undefined && entry.spec.analysis !== stored.spec.analysis;
  useEffect(() => {
    const { stored, entry } = latest.current;
    if (!changed || stored === null || entry === undefined) return;
    const { id, name } = entry;
    const follow = (called: string) => nameAfter(called, entry.spec.analysis, stored.spec.analysis);
    change(id, { spec: stored.spec, name: follow(name) });
    if (follow(name) === name) return;
    queue.current = queue.current.then(async () => change(id, { name: (await storeName(id, follow)) ?? name }));
  }, [changed, change]);
}

/** Stores the name `follow` gives the simulation's stored one; answers what it is then called, or null where it could not be read. */
async function storeName(id: string, follow: (name: string) => string): Promise<string | null> {
  const read = await getSimulation(id);
  if (read.kind !== "ok") return null;
  const { name } = read.value;
  if (follow(name) === name) return name;
  const renamed = await renameSimulation(id, follow(name));
  return renamed.kind === "ok" ? renamed.value.name : name;
}
