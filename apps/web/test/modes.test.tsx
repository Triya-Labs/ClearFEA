// SPDX-License-Identifier: AGPL-3.0-or-later
// Simple and Advanced modes (M19.2d, SPEC 0.6, 2.3, 13.2 rules 5 and 6, ADR-183): every
// workspace's ribbon drawn in both modes, in every state the ribbon's record draws it in, shows
// in Simple exactly the L1 commands the workbench does of what it shows in Advanced; the help
// menu leaves out the same; and the items whose L2 or L3 settings differ from their defaults.
import { defaultSolver, type InterfaceMode, type SimulationSpec } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { advancedChanges, entryShown, ModeContext, modeOf } from "../src/commands/modes";
import { COMMANDS, command } from "../src/commands/registry";
import type { WorkbenchContext } from "../src/commands/types";
import { tabsOf, WORKSPACES } from "../src/commands/workspaces";
import { LIMITATIONS_PATH } from "../src/docs/address";
import { ROADMAP_URL } from "../src/landing/content";
import { HelpMenu } from "../src/layout/HeaderMenus";
import { UNIT_SYSTEMS } from "../src/units/system";
import { STATES } from "./ribbonStates";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The ids of the entries drawn, tab by tab, in one state, workspace and mode. */
function drawn(state: (typeof STATES)[number], workspace: (typeof WORKSPACES)[number]["id"], mode: InterfaceMode): Map<string, string[]> {
  const view = render(<ModeContext.Provider value={mode}>{state.element(workspace)}</ModeContext.Provider>);
  const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
  const tabs = new Map<string, string[]>();
  for (const tab of tabsOf(workspace)) {
    fireEvent.click(within(ribbon).getByRole("tab", { name: tab.name }));
    tabs.set(
      tab.name,
      Array.from(ribbon.querySelectorAll(".ribbon-panel fieldset.ribbon-group")).flatMap((group) =>
        (group.getAttribute("data-commands") ?? "").split(" ").filter((id) => id !== ""),
      ),
    );
  }
  view.unmount();
  return tabs;
}

describe("the ribbon in Simple and Advanced modes", () => {
  it("draws every workspace in both modes, Simple showing exactly the L1 commands that are built", () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    let simpleSeen = 0;
    for (const state of STATES) {
      for (const workspace of WORKSPACES.filter(({ id }) => state.workspaces?.includes(id) ?? true)) {
        const advanced = drawn(state, workspace.id, "advanced");
        const simple = drawn(state, workspace.id, "simple");
        // With no mode given the ribbon is Advanced, as it was before the modes.
        expect(drawn(state, workspace.id, modeOf(null, "advanced"))).toEqual(advanced);
        for (const [tab, ids] of advanced) {
          const where = `${state.name}, ${workspace.name} / ${tab}`;
          const expected = ids.filter((id) => {
            const entry = command(id);
            return entry.level === 1 && entry.kind !== "greyed";
          });
          expect(simple.get(tab), where).toEqual(expected);
          for (const id of simple.get(tab) ?? []) {
            expect(command(id).level, `${where}: ${id}`).toBe(1);
            expect(command(id).kind, `${where}: ${id}`).not.toBe("greyed");
          }
          simpleSeen += expected.length;
        }
      }
    }
    expect(simpleSeen).toBeGreaterThan(0);
  });

  it("hides every L2 and L3 command and every greyed one in Simple mode, and none in Advanced", () => {
    const hidden = COMMANDS.filter((entry) => !entryShown("simple", entry));
    expect(hidden.every((entry) => entry.level > 1 || entry.kind === "greyed")).toBe(true);
    expect(COMMANDS.filter((entry) => entry.level > 1 || entry.kind === "greyed").every((entry) => hidden.includes(entry))).toBe(true);
    expect(COMMANDS.every((entry) => entryShown("advanced", entry))).toBe(true);
    // Planned items are never shown in Simple mode (SPEC 13.2 rule 6).
    expect(COMMANDS.filter((entry) => entry.planned !== null).every((entry) => !entryShown("simple", entry))).toBe(true);
  });
});

describe("the help menu in Simple and Advanced modes", () => {
  const nothing = () => {};
  const context: WorkbenchContext = {
    selected: "geometry",
    open: true,
    analysis: "linear_static",
    multiBody: false,
    hasResults: false,
    geometryShown: true,
    onOpen: nothing,
    onAddMaterial: nothing,
    onAddSupport: nothing,
    onAddLoad: nothing,
    onAddLocal: nothing,
    onAddMeshControl: nothing,
    onSaveSelection: nothing,
    onCadSelections: nothing,
    generate: { run: nothing, disabled: null },
    solve: { run: nothing, disabled: null },
    cancel: null,
    onHome: nothing,
    onNewProject: nothing,
    onExamples: nothing,
    duplicate: { run: nothing, unavailable: null },
    onKeyboardMap: nothing,
    onFeedback: nothing,
    onModelInfo: nothing,
    onCheckModel: nothing,
    quality: { unavailable: null, coloured: false, report: nothing, worst: nothing, colour: nothing, section: nothing },
    meshExport: { unavailable: null, open: nothing },
    units: { value: "metric-mm", systems: UNIT_SYSTEMS, onChange: nothing, disabled: false },
    tools: { current: null },
  };
  const items = (mode: InterfaceMode) => {
    render(
      <ModeContext.Provider value={mode}>
        <HelpMenu context={context} onAbout={nothing} />
      </ModeContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    const names = within(screen.getByRole("menu", { name: "Help" }))
      .getAllByRole("menuitem")
      .map((item) => item.textContent);
    cleanup();
    return names;
  };

  it("offers every help command in both modes, now that Feedback is built (M22.6a), then the known limitations and About (M24.5) and the roadmap (M24.11)", () => {
    expect(items("advanced")).toEqual(["User guide", "Keyboard map", "Feedback", "Known limitations", "Roadmap", "About ClearFEA"]);
    expect(items("simple")).toEqual(["User guide", "Keyboard map", "Feedback", "Known limitations", "Roadmap", "About ClearFEA"]);
  });

  it("opens the known limitations and the roadmap in a new tab, and the About box (M24.5, M24.11, M24.29)", () => {
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    const about = vi.fn();
    render(<HelpMenu context={context} onAbout={about} />);
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Help" })).getByRole("menuitem", { name: "Known limitations" }));
    expect(opened).toHaveBeenCalledWith(LIMITATIONS_PATH, "_blank", "noopener,noreferrer");
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Help" })).getByRole("menuitem", { name: "Roadmap" }));
    expect(opened).toHaveBeenLastCalledWith(ROADMAP_URL, "_blank", "noopener,noreferrer");
    expect(ROADMAP_URL).toBe("https://github.com/Triya-Labs/ClearFEA/blob/main/docs/ROADMAP.md");
    fireEvent.click(screen.getByRole("button", { name: "Help" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Help" })).getByRole("menuitem", { name: "About ClearFEA" }));
    expect(about).toHaveBeenCalledTimes(1);
    opened.mockRestore();
    cleanup();
  });
});

describe("advanced settings changed", () => {
  const base: SimulationSpec = {
    version: 1,
    analysis: "linear_static",
    geometryId: "g1",
    bodies: [{ tag: 1, material: null }],
    materials: [],
    supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [1] }],
    loads: [{ id: "force-1", type: "force", name: "Pull", faces: [2], x: null, y: null, z: null }],
    mesh: { size: null, order: 2, local: [] },
    solver: "pastix",
  };

  it("finds nothing in a setup of L1 settings and defaults", () => {
    expect(advancedChanges(base).size).toBe(0);
    // A spec saved before the solver was a setting means PaStiX, the default.
    const { solver: _solver, ...old } = base;
    expect(advancedChanges(old).size).toBe(0);
  });

  it("names each item whose L2 setting differs, and nothing once it is set back", () => {
    const changed: SimulationSpec = {
      ...base,
      supports: [...base.supports, { id: "elastic-1", type: "elastic", name: "Ground", faces: [3], stiffness: null }],
      loads: [...base.loads, { id: "remote-1", type: "remote", name: "Arm", faces: [4], point: { x: null, y: null, z: null }, force: { x: null, y: null, z: null }, moment: { x: null, y: null, z: null } }],
      mesh: { ...base.mesh, order: 1 },
      solver: "spooles",
    };
    expect(Object.fromEntries(advancedChanges(changed))).toEqual({
      "elastic-1": ["Elastic support is an Advanced support."],
      "remote-1": ["Remote force and moment is an Advanced load."],
      "mesh-1": ["Element order: Linear."],
      control: ["Equation solver: SPOOLES."],
    });
    expect(advancedChanges({ ...changed, supports: base.supports, loads: base.loads, mesh: base.mesh, solver: "pastix" }).size).toBe(0);
  });

  it("takes perfectly insulated faces, which no command adds, as L1, heat flow as L2, and names output requests and a frequency range (M21.9)", () => {
    const thermal: SimulationSpec = {
      ...base,
      analysis: "steady_thermal",
      supports: [],
      loads: [
        { id: "heater", type: "heat_flow", name: "Heater", faces: [1], flow: { value: 25, unit: "W" } },
        { id: "sides", type: "insulated", name: "Sides", faces: [2, 3] },
      ],
    };
    // Heat flow is L2 (SPEC 13.3); perfectly insulated is L1 and has no command.
    expect(Object.fromEntries(advancedChanges(thermal))).toEqual({ heater: ["Heat flow is an Advanced load."] });
    expect(Object.fromEntries(advancedChanges({ ...base, outputRequests: { strain: false, errorEstimate: false } }))).toEqual({
      outputs: ["Left out of the results: strain, error estimate."],
    });
    const range = { lower: { value: 10, unit: "Hz" }, upper: null };
    expect(Object.fromEntries(advancedChanges({ ...base, analysis: "modal", modes: 6, loads: [], solver: "spooles", frequencyRange: range }))).toEqual({
      analysis: ["Frequency range: on."],
    });
  });

  it("takes the solver a modal setup gets without asking as its default", () => {
    const modal: SimulationSpec = { ...base, analysis: "modal", modes: 6, loads: [], solver: "spooles" };
    expect(defaultSolver(modal)).toBe("spooles");
    expect(advancedChanges(modal).size).toBe(0);
    expect(Object.fromEntries(advancedChanges({ ...modal, solver: "pastix" }))).toEqual({ control: ["Equation solver: PaStiX."] });
  });
});
