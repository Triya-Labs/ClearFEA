// SPDX-License-Identifier: AGPL-3.0-or-later
// Simple and Advanced, chosen in the title bar's user menu (SPEC 13.1, 0.6; M19.2d, ADR-183; moved
// from the head of the settings panel by M25.8, ADR-348 item 8). Two choices, which are the two
// things stored: the person's own mode (the profile's), and, while a simulation is open, that
// simulation's own mode, which overrides the person's; "As my default" clears it so the simulation
// follows the person's mode again. Either way nothing of the setup changes: a simulation's mode is
// kept on its record, outside its spec. In an example opened read-only (M19.7b) the choice is kept
// in the page alone, and the menu says so; a visitor, who has no user menu, has the same choice
// behind a menu of its own beside Sign in.

import type { InterfaceMode } from "@clearfea/spec";
import { SlidersHorizontal } from "lucide-react";
import { createContext, useContext } from "react";
import { Menu, type MenuEntry } from "./Menu";

const LABELS: Record<InterfaceMode, string> = { simple: "Simple", advanced: "Advanced" };
const MODES = ["simple", "advanced"] as const;

/** The person's own mode, from the profile, and how it is changed. */
export type PersonMode = {
  mode: InterfaceMode;
  onChange: (next: InterfaceMode) => void;
  /** Why it cannot be changed now (an account held to reading), or null. */
  held?: string | null;
};

/** The open simulation's mode, as the workbench that has it open tells the title bar's menus. */
export type SimulationMode = {
  /** The mode the workbench is drawn in now. */
  mode: InterfaceMode;
  /** The simulation's own mode, or null when it follows the person's. */
  own: InterfaceMode | null;
  /** The person's own mode, which the simulation follows without one of its own. */
  user: InterfaceMode;
  /** Sets the simulation's own mode, or clears it with null. */
  onChange: (own: InterfaceMode | null) => void;
  /** Whether the choice is kept in the page alone, as in an example opened read-only. */
  pageOnly: boolean;
};

/** Given by the workbench while a simulation is open; null everywhere else. */
export const SimulationModeContext = createContext<SimulationMode | null>(null);

const TITLES: Record<InterfaceMode, string> = {
  simple: "Show the essential commands and settings",
  advanced: "Show every command and setting",
};

/** The user menu's entries for the interface mode: the person's, then the open simulation's. */
export function modeEntries(person: PersonMode | null, simulation: SimulationMode | null): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (person !== null) {
    entries.push({ kind: "heading", label: "Interface mode" });
    for (const option of MODES) {
      entries.push({
        kind: "choice",
        label: LABELS[option],
        name: `${LABELS[option]}, my default`,
        title: person.held ?? `${TITLES[option]}, in every simulation that has no mode of its own. Also on your profile.`,
        checked: person.mode === option,
        unavailable: (person.held ?? null) !== null,
        onSelect: () => person.onChange(option),
      });
    }
  }
  if (simulation !== null) {
    const { own, user, pageOnly, onChange } = simulation;
    entries.push({ kind: "heading", label: pageOnly ? "On this page only" : "For this simulation only" });
    entries.push({
      kind: "choice",
      label: pageOnly ? `The default (${LABELS[user]})` : `As my default (${LABELS[user]})`,
      name: pageOnly ? `Use the default (${LABELS[user]})` : `Use my default (${LABELS[user]})`,
      title: pageOnly ? "The default. A choice here is kept on this page only." : "Your default, from your profile.",
      checked: own === null,
      onSelect: () => onChange(null),
    });
    for (const option of MODES) {
      entries.push({
        kind: "choice",
        label: LABELS[option],
        name: `${LABELS[option]}, ${pageOnly ? "on this page only" : "for this simulation only"}`,
        title: `${TITLES[option]} for this simulation`,
        checked: own === option,
        onSelect: () => onChange(option),
      });
    }
  }
  return entries;
}

/** Reads the open simulation's mode, where a workbench gives one. */
export function useSimulationMode(): SimulationMode | null {
  return useContext(SimulationModeContext);
}

/**
 * The interface mode for someone without a user menu: a visitor reading an example, whose choice
 * is kept in the page. Drawn only while a simulation is open.
 */
export function ModeMenu() {
  const simulation = useSimulationMode();
  if (simulation === null) return null;
  return (
    <Menu
      label="Interface mode"
      title={`Interface mode: ${LABELS[simulation.mode]}`}
      className="header-menu"
      align="end"
      entries={modeEntries(null, simulation)}
      button={<SlidersHorizontal size={17} aria-hidden="true" />}
    />
  );
}
