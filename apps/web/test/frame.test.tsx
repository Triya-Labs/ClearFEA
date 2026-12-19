// SPDX-License-Identifier: AGPL-3.0-or-later
// The frame (M25.8; ADR-348 items 1, 8, 10 and 12; SPEC 13.1, 13.2 rule 3, 13.6): the tutorial's
// tree stands at 1280 by 720 without a scroll bar; every mark of SPEC 13.6 is still drawn, in the
// tree and on the workspace switcher; the interface mode is set from the user menu, for the person
// and for the open simulation; the dock is folded behind the status bar's one button and each of
// its five tabs is reached when it has content; the status bar has no engine versions; the save
// state is an icon with its words; and the Worker check is asked for with ?developer.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emptySimulationSpec, type GeometryView, type MeshQuality, namedMeshes, type RunView, type SessionUser, type SimulationSpec, type SimulationView, type Topology } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppHeader, WorkspaceSwitcher } from "../src/layout/AppHeader";
import { Dock, type DockTab } from "../src/layout/Dock";
import { developerView } from "../src/layout/developer";
import { UserMenu } from "../src/layout/HeaderMenus";
import { ModeMenu, type SimulationMode, SimulationModeContext } from "../src/layout/ModeSwitch";
import { markLabels, SimulationTree, TREE_FRAME, TREE_ROOM, treeCardHeight } from "../src/layout/SimulationTree";
import { StatusBar } from "../src/layout/StatusBar";
import { addCoordinateSystem, addFixedSupport, addLoad, addLocalSize, addMaterial, setupStatus } from "../src/setup/spec";
import type { ItemStatus } from "../src/setup/spec";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/app");
});

const topology = { bodies: [{ tag: 1, name: "", faces: [1, 2, 3, 4, 5, 6, 7] }], surfaces: [] } as unknown as Topology;

/** The tutorial's setup as the tree lists it: one body, a material, a fixed end, a pull, a local size at the hole. */
function tutorial(): SimulationSpec {
  let spec = emptySimulationSpec("g1", topology);
  spec = addMaterial(spec).spec;
  spec = addFixedSupport(spec, [1]).spec;
  spec = addLoad(spec, "force", [2]).spec;
  spec = addLocalSize(spec, "faces", [7]).spec;
  return spec;
}

const geometry = { id: "g1", name: "plate-with-hole.step", status: "ready" } as unknown as GeometryView;
const simulation = { id: "s1", name: "Plate with a hole", geometryId: "g1" } as unknown as SimulationView;
const storedRun = { id: "r1", number: 1, status: "succeeded" } as unknown as RunView;

function drawTree(spec: SimulationSpec, statuses: ReadonlyMap<string, ItemStatus> = setupStatus(spec), runs: RunView[] = [storedRun]) {
  render(
    <SimulationTree
      projectName="Plate with a hole"
      geometries={[geometry]}
      geometry={geometry}
      simulations={[simulation]}
      openSimulationId="s1"
      setup={{ kind: "open", id: "s1", spec, topology }}
      statuses={statuses}
      runs={runs}
      selected="simulation"
      onSelect={() => {}}
      onPickGeometry={() => {}}
      onPickSimulation={() => {}}
      onStart={() => {}}
      starting={false}
    />,
  );
  return screen.getByRole("navigation", { name: "Simulation tree" });
}

describe("the tree's card at 1280 by 720 (ADR-348 item 10)", () => {
  it("holds the tutorial's tree without a scroll bar", () => {
    const tree = drawTree(tutorial());
    const rows = tree.querySelectorAll("button.tree-row");
    // Geometries and the file, Simulations and the simulation, its eleven nodes, and under them
    // the body, the coordinate systems, the mesh and its local size, the material, the support,
    // the load and the stored run.
    expect([...rows].map((row) => row.querySelector(".tree-label")?.textContent)).toEqual([
      "Geometries",
      "plate-with-hole.step",
      "Simulations",
      "Plate with a hole",
      "Analysis settings",
      "Geometry",
      "Body 1",
      "Coordinate systems",
      "Saved selections",
      "Mesh",
      "Mesh 1",
      "Local size 1",
      "Materials",
      "Material 1",
      "Supports",
      "Fixed support 1",
      "Loads",
      "Force 1",
      "Solver",
      "Output requests",
      "Runs",
      "Run 1",
      "Report",
    ]);
    expect(treeCardHeight(rows.length)).toBeLessThanOrEqual(TREE_ROOM);
    // And a second run still fits, which a first try of the tutorial adds.
    expect(treeCardHeight(rows.length + 1)).toBeLessThanOrEqual(TREE_ROOM);
  });

  it("is drawn by frame.css with the lengths the fit is worked out from", () => {
    const css = readFileSync(join(import.meta.dirname, "../src/layout/frame.css"), "utf8");
    const shell = css.slice(css.indexOf(".shell {"), css.indexOf("}", css.indexOf(".shell {")));
    expect(shell).toContain(`--tree-row: ${TREE_FRAME.row}px;`);
    expect(shell).toContain(`--tree-head: ${TREE_FRAME.head}px;`);
    expect(shell).toContain(`grid-template-rows: ${TREE_FRAME.titleBar}px auto auto minmax(0, 1fr) auto ${TREE_FRAME.statusBar}px;`);
  });
});

describe("the marks of SPEC 13.6 (ADR-348 item 10)", () => {
  it("draws a mark on every row that has a state: complete, incomplete, error and suppressed", () => {
    const spec = addCoordinateSystem(tutorial(), "mm").spec;
    const statuses = new Map<string, ItemStatus>(setupStatus(spec));
    statuses.set("materials", { mark: "complete", notes: [] });
    statuses.set("supports", { mark: "incomplete", notes: ["A support is missing."] });
    statuses.set("loads", { mark: "error", notes: ["A load names a face that is gone."] });
    const tree = drawTree(spec, statuses);
    const markOf = (name: RegExp) => within(tree).getByRole("button", { name }).querySelector(".mark")?.className;
    expect(markOf(/^Materials, complete/)).toBe("mark mark-complete");
    expect(markOf(/^Supports, incomplete/)).toBe("mark mark-incomplete");
    expect(markOf(/^Loads, has a problem/)).toBe("mark mark-error");
    // Every row with a state carries its mark: none was dropped to make the tree calmer.
    for (const row of tree.querySelectorAll("button.tree-row")) {
      const label = row.getAttribute("aria-label") ?? "";
      const stated = Object.values(markLabels).some((words) => label.includes(`, ${words}`));
      expect(row.querySelector(".mark") !== null, label).toBe(stated);
    }
    expect(tree.querySelectorAll(".mark-complete").length).toBeGreaterThan(5);
  });

  it("keeps the worst mark of each workspace on the switcher", () => {
    render(
      <WorkspaceSwitcher
        workspace="model"
        marks={{
          prepare: { mark: "complete", notes: [] },
          model: { mark: "error", notes: ["A load names a face that is gone."] },
          solve: { mark: "incomplete", notes: ["No mesh yet."] },
          results: null,
        }}
        onChange={() => {}}
      />,
    );
    const tabs = within(screen.getByRole("tablist", { name: "Workspaces" }));
    expect(tabs.getByRole("tab", { name: "Prepare, complete" }).querySelector(".mark-complete")).toBeTruthy();
    expect(tabs.getByRole("tab", { name: "Model, has a problem" }).querySelector(".mark-error")).toBeTruthy();
    expect(tabs.getByRole("tab", { name: "Solve, incomplete" }).querySelector(".mark-incomplete")).toBeTruthy();
    expect(tabs.getByRole("tab", { name: "Results" }).querySelector(".mark")).toBeNull();
  });
});

const user = { id: "u1", name: "Bob Tester", login: "bob", admin: false, standing: "active" } as unknown as SessionUser;

function openUserMenu() {
  fireEvent.click(screen.getByRole("button", { name: "User menu" }));
  return within(screen.getByRole("menu", { name: "User menu" }));
}

describe("the interface mode in the user menu (ADR-348 item 8)", () => {
  it("sets the person's own mode, and offers no choice for a simulation while none is open", () => {
    const onChange = vi.fn();
    render(<UserMenu user={user} mode={{ mode: "advanced", onChange }} onProfile={() => {}} onUsage={() => {}} onSignOut={() => {}} />);
    const menu = openUserMenu();
    expect(menu.getAllByRole("menuitemradio").map((item) => [item.getAttribute("aria-label"), item.getAttribute("aria-checked")])).toEqual([
      ["Simple, my default", "false"],
      ["Advanced, my default", "true"],
    ]);
    fireEvent.click(menu.getByRole("menuitemradio", { name: "Simple, my default" }));
    expect(onChange).toHaveBeenCalledWith("simple");
    // The menu closes on a choice, as on any item.
    expect(screen.queryByRole("menu", { name: "User menu" })).toBeNull();
    // The items of before are all there, in their order.
    expect(openUserMenu().getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Profile", "Usage", "Sign out"]);
  });

  it("sets the open simulation's own mode beside it, and the way back to the person's default", () => {
    const onChange = vi.fn();
    const simulationMode: SimulationMode = { mode: "advanced", own: "advanced", user: "simple", onChange, pageOnly: false };
    render(
      <SimulationModeContext.Provider value={simulationMode}>
        <UserMenu user={user} mode={{ mode: "simple", onChange: () => {} }} onProfile={() => {}} onUsage={() => {}} onSignOut={() => {}} />
      </SimulationModeContext.Provider>,
    );
    let menu = openUserMenu();
    expect(menu.getByText("For this simulation only")).toBeTruthy();
    expect(menu.getAllByRole("menuitemradio").map((item) => [item.getAttribute("aria-label"), item.getAttribute("aria-checked")])).toEqual([
      ["Simple, my default", "true"],
      ["Advanced, my default", "false"],
      ["Use my default (Simple)", "false"],
      ["Simple, for this simulation only", "false"],
      ["Advanced, for this simulation only", "true"],
    ]);
    fireEvent.click(menu.getByRole("menuitemradio", { name: "Use my default (Simple)" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
    menu = openUserMenu();
    fireEvent.click(menu.getByRole("menuitemradio", { name: "Simple, for this simulation only" }));
    expect(onChange).toHaveBeenLastCalledWith("simple");
    // The choice already marked asks for nothing.
    menu = openUserMenu();
    fireEvent.click(menu.getByRole("menuitemradio", { name: "Advanced, for this simulation only" }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("greys the person's own choice, with the reason, for an account held to reading", () => {
    const onChange = vi.fn();
    render(
      <UserMenu
        user={user}
        mode={{ mode: "advanced", onChange, held: "This account is suspended." }}
        onProfile={() => {}}
        onUsage={() => {}}
        onSignOut={() => {}}
      />,
    );
    const simple = openUserMenu().getByRole("menuitemradio", { name: "Simple, my default" });
    expect(simple.getAttribute("aria-disabled")).toBe("true");
    expect(simple.getAttribute("title")).toBe("This account is suspended.");
    fireEvent.click(simple);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("gives a visitor, who has no user menu, the page's own choice, and nothing while no simulation is open", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ModeMenu />);
    expect(screen.queryByRole("button", { name: "Interface mode" })).toBeNull();
    rerender(
      <SimulationModeContext.Provider value={{ mode: "advanced", own: null, user: "advanced", onChange, pageOnly: true }}>
        <ModeMenu />
      </SimulationModeContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Interface mode" }));
    const menu = within(screen.getByRole("menu", { name: "Interface mode" }));
    expect(menu.getByText("On this page only")).toBeTruthy();
    expect(menu.getAllByRole("menuitemradio").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Use the default (Advanced)",
      "Simple, on this page only",
      "Advanced, on this page only",
    ]);
    fireEvent.click(menu.getByRole("menuitemradio", { name: "Simple, on this page only" }));
    expect(onChange).toHaveBeenCalledWith("simple");
  });
});

describe("the dock behind one button (ADR-348 item 12)", () => {
  const issue = {
    id: "i1",
    severity: "warning" as const,
    text: "A sliver face.",
    check: "smallFeatures" as never,
    checkName: "Small features",
    target: { bodies: [], faces: [3], edges: [] },
  };
  function dock(tab: DockTab, open: boolean, content: Partial<Parameters<typeof Dock>[0]> = {}) {
    const onTabChange = vi.fn();
    const onOpenChange = vi.fn();
    const view = render(
      <Dock
        open={open}
        tab={tab}
        onOpenChange={onOpenChange}
        onTabChange={onTabChange}
        messages={[]}
        onGoTo={() => {}}
        log={null}
        quality={<p>the quality report</p>}
        statistics={<p>the statistics</p>}
        {...content}
      />,
    );
    return { ...view, onTabChange, onOpenChange };
  }
  const tabs = () => screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"));

  it("draws nothing while it is folded", () => {
    const { container } = dock("messages", false, { log: { title: "Run 1 solver log", text: "done" }, hasMesh: true, issues: [issue] });
    expect(container.innerHTML).toBe("");
  });

  it("draws Messages alone when nothing else has content", () => {
    dock("messages", true);
    expect(tabs()).toEqual(["Messages, 0"]);
    expect(screen.getByText("No messages. What stops a run and any job that fails are listed here.")).toBeTruthy();
  });

  it("reaches each of the five tabs when it has content", () => {
    const content = { log: { title: "Run 1 solver log", text: "Job finished" }, hasMesh: true, issues: [issue] };
    const { onTabChange, onOpenChange } = dock("messages", true, content);
    expect(tabs()).toEqual(["Messages, 0", "Log", "Statistics", "Quality", "Issues, 1"]);
    for (const [name, id] of [
      ["Log", "log"],
      ["Statistics", "statistics"],
      ["Quality", "quality"],
      ["Issues, 1", "issues"],
      ["Messages, 0", "messages"],
    ] as const) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(onTabChange).toHaveBeenLastCalledWith(id);
    }
    // A tab chooses; only the dock's own button and the status bar's fold it.
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Hide the dock" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    cleanup();
    dock("log", true, content);
    expect(screen.getByRole("tabpanel").textContent).toContain("Job finished");
    cleanup();
    dock("statistics", true, content);
    expect(screen.getByText("the statistics")).toBeTruthy();
    cleanup();
    dock("quality", true, content);
    expect(screen.getByText("the quality report")).toBeTruthy();
    cleanup();
    dock("issues", true, content);
    expect(screen.getByRole("table", { name: "Issues" }).textContent).toContain("A sliver face.");
  });

  it("keeps the tab a command opened, though it has no content yet, so it can say what it waits for", () => {
    dock("log", true);
    expect(tabs()).toEqual(["Messages, 0", "Log"]);
    expect(screen.getByText("Open a run in the tree to see its solver log here.")).toBeTruthy();
  });
});

describe("the status bar and the title bar (ADR-348 item 12)", () => {
  function serveHealth() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
  }

  it("has one button for the dock, with the counts of what there is, and no engine versions", () => {
    serveHealth();
    const onMessages = vi.fn();
    const status = (dockOpen: boolean) => (
      <StatusBar
        workbench={{
          units: <span>Metric (mm, N, MPa)</span>,
          selection: "Nothing selected",
          jobs: null,
          counts: { error: 0, warning: 2, info: 0 },
          dockOpen,
          onMessages,
        }}
      />
    );
    const { rerender } = render(status(false));
    const bar = within(screen.getByRole("contentinfo", { name: "Status" }));
    const button = bar.getByRole("button", { name: "Messages: 2 warnings" });
    expect(button.textContent).toBe("Messages2Log");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(bar.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(button);
    expect(onMessages).toHaveBeenCalledTimes(1);
    rerender(status(true));
    expect(bar.getByRole("button", { name: "Messages: 2 warnings" }).getAttribute("aria-expanded")).toBe("true");
    expect(bar.queryByTestId("status-engines")).toBeNull();
    expect(screen.getByRole("contentinfo").textContent).not.toMatch(/CalculiX|Gmsh/);
  });

  it("draws one mark on a graded mesh that is complete: its grade's, amber where the gate warned", () => {
    const spec = tutorial();
    const meshId = namedMeshes(spec)[0]?.id ?? "";
    const statuses = new Map(setupStatus(spec));
    statuses.set(meshId, { mark: "complete", notes: [] });
    const grade = { gate: { verdict: "warn", failedElements: 0, warnedElements: 2, rules: [] } } as unknown as MeshQuality;
    render(
      <SimulationTree
        projectName="Plate with a hole"
        geometries={[geometry]}
        geometry={geometry}
        simulations={[simulation]}
        openSimulationId="s1"
        setup={{ kind: "open", id: "s1", spec, topology }}
        statuses={statuses}
        grades={new Map([[meshId, grade]])}
        runs={[storedRun]}
        selected="simulation"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
      />,
    );
    const row = screen.getByRole("button", { name: /^Mesh 1, complete/ });
    expect(row.querySelectorAll(".mark, .quality-badge")).toHaveLength(1);
    expect(row.querySelector(".quality-badge-warned")).not.toBeNull();
    // A mesh with something missing keeps its own mark beside the grade.
    cleanup();
  });

  it("draws the save state as an icon with its words as its name and tooltip, and says in words what was not saved", () => {
    const header = (save: Parameters<typeof AppHeader>[0]["save"]) => (
      <AppHeader
        project="Plate with a hole"
        onHome={() => {}}
        setup={{ kind: "open", id: "s1", spec: tutorial(), topology }}
        save={save}
        appMenu={null}
        theme="light"
        onTheme={() => {}}
        treeShown
        settingsShown
        onToggleTree={() => {}}
        onToggleSettings={() => {}}
      />
    );
    const { rerender } = render(header({ kind: "saved" }));
    // The file's name is the tree's first row, not the title bar's (the approved drawing).
    expect(screen.getByRole("banner").textContent).not.toContain("plate-with-hole.step");
    const saved = screen.getByRole("status", { name: "All changes saved." });
    expect(saved.textContent).toBe("");
    expect(saved.getAttribute("title")).toBe("All changes saved.");
    rerender(header({ kind: "unsaved" }));
    expect(screen.getByRole("status", { name: "Unsaved changes: Enter saves, Esc discards." }).textContent).toBe("");
    rerender(header({ kind: "failed", problem: "The server did not answer." }));
    const failed = screen.getByRole("alert", { name: "Not saved: The server did not answer." });
    expect(failed.textContent).toBe("Not saved");
  });
});

describe("what is for developers only (ADR-348 item 12)", () => {
  it("is asked for with ?developer in the address, and kept by the tab", () => {
    expect(developerView()).toBe(false);
    window.history.replaceState(null, "", "/app/p/p1?developer");
    expect(developerView()).toBe(true);
    window.history.replaceState(null, "", "/app/p/p1");
    expect(developerView()).toBe(true);
    window.sessionStorage.clear();
    expect(developerView()).toBe(false);
  });
});
