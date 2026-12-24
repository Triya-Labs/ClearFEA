// SPDX-License-Identifier: AGPL-3.0-or-later
// Command search (SPEC 13.5, 13.1, 13.10; M19.10, ADR-209): every entry of the registry is found
// by its name and by the words of its tooltip; choosing one moves to its workspace and tab and
// starts it with the context its ribbon button has, or says why it cannot start; a planned entry
// is listed with its tag; Simple mode searches only what its ribbon shows. The dialog is tried
// alone here, and in the whole workbench in Setup.test.tsx ("command search (M19.10)").
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { entryShown, type InterfaceMode, ModeContext } from "../src/commands/modes";
import { COMMANDS, command } from "../src/commands/registry";
import { choiceOf, greyedTag, placeName, searchCommands, wordsOf } from "../src/commands/search";
import type { RegistryEntry, ResultContext, WorkbenchContext } from "../src/commands/types";
import { ROADMAP_PLANNED_URL } from "../src/landing/content";
import { CommandSearch, CommandSearchButton } from "../src/layout/CommandSearch";

afterEach(cleanup);

const ids = (query: string, mode: InterfaceMode = "advanced") => searchCommands(query, mode).map(({ entry }) => entry.id);

/** A workbench with a static setup open on one body, every call recorded. */
function workbench(over: Partial<WorkbenchContext> = {}): WorkbenchContext {
  return {
    selected: "geometry",
    open: true,
    analysis: "linear_static",
    multiBody: false,
    hasResults: false,
    geometryShown: true,
    onOpen: vi.fn(),
    onAddMaterial: vi.fn(),
    onAddSupport: vi.fn(),
    onAddLoad: vi.fn(),
    onAddLocal: vi.fn(),
    onAddMeshControl: vi.fn(),
    onSaveSelection: vi.fn(),
    onCadSelections: vi.fn(),
    generate: { run: vi.fn(), disabled: null },
    solve: { run: vi.fn(), disabled: null },
    cancel: null,
    onHome: vi.fn(),
    onNewProject: vi.fn(),
    onExamples: vi.fn(),
    duplicate: { run: vi.fn(), unavailable: null },
    units: { value: "metric-mm", systems: [{ id: "metric-mm", name: "Metric (mm)" }], onChange: vi.fn(), disabled: false },
    tools: { current: null },
    onKeyboardMap: vi.fn(),
    onFeedback: vi.fn(),
    onModelInfo: vi.fn(),
    onCheckModel: vi.fn(),
    quality: { unavailable: null, coloured: false, report: vi.fn(), worst: vi.fn(), colour: vi.fn(), section: vi.fn() },
    meshExport: { unavailable: null, open: vi.fn() },
    ...over,
  };
}

/** The context of a static run with results, enough for the commands that do not draw it. */
function results(): ResultContext {
  return {
    run: { id: "r1", status: "succeeded", spec: { analysis: "linear_static" }, result: null } as unknown as ResultContext["run"],
    choice: { quantity: "vonMises", deformation: "auto", mode: 1, animate: false } as ResultContext["choice"],
    onChange: vi.fn(),
    panels: new Set(),
    toggle: vi.fn(),
    tools: { current: null },
    exporting: null,
    recording: false,
    screenshot: vi.fn(),
    record: vi.fn(),
    gif: vi.fn(),
    save: vi.fn(),
  };
}

describe("searching the registry", () => {
  it("finds every entry of the registry by its own name, in Advanced mode", () => {
    for (const entry of COMMANDS) expect(ids(entry.name), entry.id).toContain(entry.id);
  });

  it("finds every entry that has a tooltip by the words of its tooltip alone", () => {
    for (const entry of COMMANDS) {
      if (entry.tooltip === null) continue;
      expect(ids(entry.tooltip), entry.id).toContain(entry.id);
    }
  });

  it("puts a name that begins with what is typed first, and keeps the registry's order among equals", () => {
    expect(ids("generate")).toEqual(["mesh.generate", "report.open"]);
    expect(ids("fixed")[0]).toBe("supports.fixed");
    // "Pressure by formula" begins with the word typed; "Hydrostatic pressure" only holds it.
    expect(ids("pressure").slice(0, 3)).toEqual(["loads.pressure", "loads.pressure_formula", "loads.hydrostatic"]);
  });

  it("finds a command by words of its tooltip that its name does not hold", () => {
    // "Fixed" is the support's name; "support" is in its tooltip.
    expect(ids("fixed support")[0]).toBe("supports.fixed");
    // Its tooltip names ParaView; its name is VTK.
    expect(ids("paraview")).toEqual(["results.export.vtk"]);
    expect(ids("number of modes")).toEqual(["analysis.settings"]);
  });

  it("needs every word typed, in any case, with or without accents and punctuation", () => {
    expect(ids("FIXED faces")).toContain("supports.fixed");
    expect(ids("fixed nothing")).toEqual([]);
    expect(ids("re-import")).toEqual(["geometry.reimport"]);
    expect(ids("reimport")).toEqual(["geometry.reimport"]);
    expect(ids("cōnvection")).toEqual(["loads.convection"]);
    expect(wordsOf("Mesh file (MSH, VTK)")).toEqual(["mesh", "file", "msh", "vtk"]);
  });

  it("lists every entry the mode shows, in the registry's order, before anything is typed", () => {
    expect(ids("")).toEqual(COMMANDS.map((entry) => entry.id));
    expect(ids("  ", "simple")).toEqual(COMMANDS.filter((entry) => entryShown("simple", entry)).map((entry) => entry.id));
  });

  it("lists a planned command with its tag and its block, and one not built yet with its own", () => {
    const iges = command("geometry.iges");
    expect(ids("iges")).toEqual(["geometry.iges"]);
    expect(greyedTag(iges)).toBe("planned");
    expect(iges.planned).toBe("Phase 1");
    expect(greyedTag(command("tools.undo"))).toBe("not available yet");
    expect(greyedTag(command("mesh.generate"))).toBeNull();
    // Every planned entry is found by the word "planned".
    const planned = COMMANDS.filter((entry) => entry.planned !== null).map((entry) => entry.id);
    expect(planned.length).toBeGreaterThan(0);
    for (const id of planned) expect(ids("planned"), id).toContain(id);
  });

  it("says where an entry stands, as the switcher and the ribbon name it", () => {
    expect(placeName(command("supports.fixed"))).toBe("Model › Supports › Structural");
    expect(placeName(command("results.quantity"))).toBe("Results › Results › Display");
    expect(placeName(command("tools.info"))).toBe("Tools › Model");
  });
});

describe("Simple and Advanced modes", () => {
  it("searches in Simple mode only the L1 commands the workbench does, as its ribbon shows them", () => {
    for (const entry of COMMANDS) {
      const found = ids(entry.name, "simple").includes(entry.id);
      expect(found, entry.id).toBe(entry.level === 1 && entry.kind !== "greyed");
    }
  });

  it("leaves out the L2 and L3 commands and the greyed ones in Simple mode, and finds them in Advanced", () => {
    for (const [query, id] of [
      ["elastic", "supports.elastic"],
      ["hydrostatic", "loads.hydrostatic"],
      ["deck", "solve.deck"],
      ["iges", "geometry.iges"],
      ["share topology", "geometry.share"],
      ["re-import with options", "geometry.reimport"],
    ] as const) {
      expect(ids(query, "simple"), id).not.toContain(id);
      expect(ids(query, "advanced"), id).toContain(id);
    }
    expect(ids("fixed", "simple")[0]).toBe("supports.fixed");
  });
});

describe("choosing a command", () => {
  it("moves to the command's workspace and tab and starts it with the ribbon's context", () => {
    const context = workbench();
    const choice = choiceOf(command("supports.fixed"), "results", context, null);
    expect(choice).toMatchObject({ workspace: "model", tab: "Supports", reason: null });
    choice.start?.();
    expect(context.onAddSupport).toHaveBeenCalledWith("fixed");

    const generate = choiceOf(command("mesh.generate"), "solve", context, null);
    expect(generate).toMatchObject({ workspace: "prepare", tab: "Mesh", reason: null });
    generate.start?.();
    expect(context.generate.run).toHaveBeenCalledOnce();
  });

  it("says that Measure and Mass properties need a geometry while the project shows none (M22.24)", () => {
    const measure = vi.fn();
    const tools = { current: { measure } } as unknown as WorkbenchContext["tools"];
    for (const id of ["geometry.measure", "geometry.mass"]) {
      const choice = choiceOf(command(id), "prepare", workbench({ geometryShown: false, tools }), null);
      expect(choice, id).toMatchObject({ workspace: "prepare", tab: "Geometry", reason: "Upload a STEP file first." });
      expect(choice.start, id).toBeNull();
    }
    choiceOf(command("geometry.measure"), "prepare", workbench({ tools }), null).start?.();
    expect(measure).toHaveBeenCalledOnce();
  });

  it("starts a command of the Tools tab in the workspace shown, since every workspace has it", () => {
    const context = workbench();
    const choice = choiceOf(command("tools.info"), "solve", context, null);
    expect(choice).toMatchObject({ workspace: "solve", tab: "Tools", reason: null });
    choice.start?.();
    expect(context.onModelInfo).toHaveBeenCalledOnce();
  });

  it("starts a command of the run shown with the run's context, while a run with results is shown", () => {
    const run = results();
    const choice = choiceOf(command("results.statistics"), "prepare", workbench({ hasResults: true }), run);
    expect(choice).toMatchObject({ workspace: "results", tab: "Results", reason: null });
    choice.start?.();
    expect(run.toggle).toHaveBeenCalledWith("statistics");
  });

  it("gives a list nothing to start: it moves there, and the ribbon gives it the keys", () => {
    const choice = choiceOf(command("results.quantity"), "model", workbench({ hasResults: true }), results());
    expect(choice).toMatchObject({ workspace: "results", tab: "Results", start: null, reason: null });
    const units = choiceOf(command("tools.units"), "model", workbench(), null);
    expect(units).toMatchObject({ workspace: "model", tab: "Tools", start: null, reason: null });
  });

  it("moves but starts nothing, and says why, when the command cannot be used now", () => {
    const context = workbench({ generate: { run: vi.fn(), disabled: "Add a material first." } });
    const generate = choiceOf(command("mesh.generate"), "model", context, null);
    expect(generate).toMatchObject({ workspace: "prepare", tab: "Mesh", start: null, reason: "Add a material first." });
    expect(context.generate.run).not.toHaveBeenCalled();

    const notOpen = choiceOf(command("supports.fixed"), "prepare", workbench({ open: false }), null);
    expect(notOpen).toMatchObject({ workspace: "model", start: null });
    expect(notOpen.reason).toMatch(/start the setup/);

    // A steady-state thermal analysis takes no supports: the ribbon does not draw them.
    const modal = choiceOf(command("supports.fixed"), "prepare", workbench({ analysis: "steady_thermal" }), null);
    expect(modal).toMatchObject({ start: null, reason: "Fixed is not offered for this analysis type." });

    // A command of a run's results waits for one.
    const noRun = choiceOf(command("results.statistics"), "prepare", workbench(), null);
    expect(noRun).toMatchObject({ workspace: "results", tab: "Results", start: null });
    expect(noRun.reason).toMatch(/solve the simulation/);
  });

  it("opens the roadmap's planned commands for a planned command, and says a launch command is not available yet", () => {
    expect(choiceOf(command("geometry.iges"), "results", workbench(), null)).toMatchObject({
      start: null,
      reason: null,
      opens: ROADMAP_PLANNED_URL,
    });
    expect(ROADMAP_PLANNED_URL).toBe("https://github.com/Triya-Labs/ClearFEA/blob/main/docs/ROADMAP.md#planned-commands");
    // Every planned entry opens it, and nothing else does (M24.11).
    for (const entry of COMMANDS) {
      expect(choiceOf(entry, "prepare", workbench(), null).opens, entry.id).toBe(entry.planned === null ? null : ROADMAP_PLANNED_URL);
    }
    expect(choiceOf(command("tools.undo"), "results", workbench(), null)).toMatchObject({
      workspace: "results",
      start: null,
      reason: "Undo and redo is not available yet.",
      opens: null,
    });
  });

  it("starts every built command of every workspace that its context offers, as its ribbon button does", () => {
    const context = workbench({ hasResults: true, multiBody: true });
    const run = results();
    for (const entry of COMMANDS) {
      if (entry.kind !== "action") continue;
      const choice = choiceOf(entry, "prepare", context, run);
      const state = entry.needs === "workbench" ? (entry.state?.(context) ?? {}) : (entry.state?.(run) ?? {});
      const offered = !(state.hidden ?? false) && !(state.disabled ?? false);
      expect(choice.start !== null, entry.id).toBe(offered);
      expect(choice.workspace, entry.id).toBe(entry.workspace === "every" ? "prepare" : entry.workspace);
      expect(choice.tab, entry.id).toBe(entry.tab);
    }
  });
});

describe("the dialog", () => {
  function open(mode: InterfaceMode = "advanced", over: Partial<WorkbenchContext> = {}) {
    const onChoose = vi.fn<(entry: RegistryEntry) => void>();
    const onClose = vi.fn();
    render(
      <ModeContext.Provider value={mode}>
        <CommandSearch shown="results" workbench={workbench(over)} results={null} onChoose={onChoose} onClose={onClose} />
      </ModeContext.Provider>,
    );
    const dialog = screen.getByRole("dialog", { name: "Search commands" });
    const field = within(dialog).getByRole("combobox", { name: "Search commands" });
    const type = (text: string) => fireEvent.change(field, { target: { value: text } });
    const options = () => within(dialog).queryAllByRole("option");
    return { dialog, field, type, options, onChoose, onClose };
  }

  it("takes the keys at once, lists what is typed best first with its place and key, and starts the first on Enter", () => {
    const { field, type, options, onChoose, onClose } = open();
    expect(document.activeElement).toBe(field);
    type("generate");
    expect(options().map((option) => option.getAttribute("data-command"))).toEqual(["mesh.generate", "report.open"]);
    expect(options()[0]?.textContent).toContain("Prepare › Mesh › Mesh");
    expect(options()[0]?.textContent).toContain("G");
    expect(options()[0]?.getAttribute("aria-selected")).toBe("true");
    expect(field?.getAttribute("aria-activedescendant")).toBe(options()[0]?.id);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(onChoose).toHaveBeenCalledWith(command("mesh.generate"));
  });

  it("moves through the list with the arrow keys, round from the last to the first", () => {
    const { field, type, options, onChoose } = open();
    type("generate");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(options()[1]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(options()[0]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(field, { key: "ArrowUp" });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onChoose).toHaveBeenCalledWith(command("report.open"));
  });

  it("chooses a row by a click, and closes on Esc or a press outside without choosing", () => {
    const first = open();
    first.type("fixed support");
    fireEvent.click(first.options()[0] as HTMLElement);
    expect(first.onChoose).toHaveBeenCalledWith(command("supports.fixed"));
    cleanup();

    const second = open();
    fireEvent.keyDown(second.field, { key: "Escape" });
    expect(second.onClose).toHaveBeenCalledOnce();
    fireEvent.mouseDown(document.body);
    expect(second.onClose).toHaveBeenCalledTimes(2);
    expect(second.onChoose).not.toHaveBeenCalled();
  });

  it("lists a planned command with its tag and block, and says why a command cannot start now", () => {
    const { type, options } = open("advanced", { open: false });
    type("iges");
    expect(options()[0]?.textContent).toContain("IGES");
    expect(options()[0]?.textContent).toContain("planned");
    expect(options()[0]?.textContent).toContain("Planned: Phase 1. Choosing it opens the roadmap in a new tab.");
    type("fixed support");
    expect(options()[0]?.textContent).toMatch(/needs the setup/);
  });

  it("says when nothing matches, and in Simple mode that it leaves the Advanced commands out", () => {
    const simple = open("simple");
    simple.type("elastic");
    expect(simple.options()).toHaveLength(0);
    expect(simple.dialog?.textContent).toContain("No command matches “elastic”.");
    expect(simple.dialog?.textContent).toContain("Simple mode leaves out the Advanced commands");
    cleanup();
    const advanced = open("advanced");
    advanced.type("elastic");
    expect(advanced.options().map((option) => option.getAttribute("data-command"))).toEqual(["supports.elastic"]);
  });

  it("is opened from the title bar's search, which names its key", () => {
    const onOpen = vi.fn();
    render(<CommandSearchButton onOpen={onOpen} />);
    const button = screen.getByRole("button", { name: /Search commands/ });
    expect(button?.getAttribute("aria-keyshortcuts")).toBe("Control+K");
    expect(button.getAttribute("title")).toMatch(/\(Ctrl\+K\)$/);
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
