// SPDX-License-Identifier: AGPL-3.0-or-later
// The setup's changes that the server has not said it holds (M24.37, ADR-407): kept in the tab's
// session storage under the person and the simulation, and put back into the draft when that
// simulation is next opened by the same person in the same tab. A sign-in that ran out while a
// value was being typed so loses nothing, whether the person signs in again on the page or by way
// of a provider's site. `useSimulation` keeps a change when it leaves the setup and takes it back
// when it opens one; it is gone with the tab, and each tab has its own.

import { type SimulationSpec, type SimulationView, setupVersion } from "@clearfea/spec";

export interface Unsaved {
  /** The draft as it was left. */
  spec: SimulationSpec;
  /** The version it has once it is stored (`setupVersion`), by which a save whose answer nobody read is told. */
  version: string;
  /** The versions of the stored setup it was made on, or that this tab sent: with any other stored, it is not put back. */
  from: string[];
}

function key(userId: string, simulationId: string): string {
  return `clearfea.unsaved.${userId}.${simulationId}`;
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    // A browser that refuses storage keeps nothing: a change is then lost with the page, as before.
    return null;
  }
}

/** Keeps a draft in the tab; false where the browser would not store it. */
export function keepUnsaved(userId: string, simulationId: string, unsaved: Unsaved): boolean {
  try {
    const to = storage();
    to?.setItem(key(userId, simulationId), JSON.stringify(unsaved));
    return to !== null;
  } catch {
    // The tab's storage is full.
    return false;
  }
}

/** What was kept of the simulation's setup, or null; anything stored that is not such a record reads as none. */
export function readUnsaved(userId: string, simulationId: string): Unsaved | null {
  try {
    const value = JSON.parse(storage()?.getItem(key(userId, simulationId)) ?? "null") as Partial<Unsaved> | null;
    if (typeof value?.spec !== "object" || value.spec === null || typeof value.version !== "string" || !Array.isArray(value.from)) return null;
    return { spec: value.spec, version: value.version, from: value.from.filter((v) => typeof v === "string") };
  } catch {
    return null;
  }
}

/** Forgets what was kept; with `versions`, only while it is one of those setups. */
export function forgetUnsaved(userId: string, simulationId: string, versions?: readonly string[]): void {
  if (versions !== undefined && !versions.includes(readUnsaved(userId, simulationId)?.version ?? "")) return;
  storage()?.removeItem(key(userId, simulationId));
}

/** Whether changes of this simulation are kept that its stored setup does not hold. */
export function hasUnsaved(userId: string, simulation: SimulationView): boolean {
  const kept = readUnsaved(userId, simulation.id);
  return kept !== null && kept.version !== setupVersion(simulation.spec, simulation.preparationId);
}

/** The setup open in the workbench, as signing out sees it. */
export interface OpenSetup {
  /** Stores its changes. */
  store: () => Promise<unknown>;
  /** Keeps in the tab the changes the server does not hold; false when there are none. */
  keep: () => boolean;
}

let open: OpenSetup | null = null;

/** Names the setup that is open; returns how to take it back. */
export function setupIsOpen(setup: OpenSetup): () => void {
  open = setup;
  return () => {
    if (open === setup) open = null;
  };
}

/** Stores the open setup's changes before the person signs out, after which the server takes none. */
export async function storeUnsaved(): Promise<void> {
  await open?.store();
}

/** What the sign-in screen says when a setup was left with changes that are not saved. */
export const KEPT_TEXT = "Your last changes to the setup were not saved. They are kept in this tab: sign in here and open the project to have them back.";

/** Keeps the open setup's changes as the person is signed out, and gives the sign-in screen's notice with that said in it. */
export function keptNotice(notice: string | undefined): string | undefined {
  if (open === null || !open.keep()) return notice;
  return notice === undefined ? KEPT_TEXT : `${notice} ${KEPT_TEXT}`;
}
