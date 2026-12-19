// SPDX-License-Identifier: AGPL-3.0-or-later
// The states the ribbon is drawn in for its record (M19.1; the four workspaces, M19.2a): each
// analysis type with and without a setup in every workspace, a run of each kind in the Results
// workspace with its lists, parts, panels and motion in each of their states, and the outline of
// what is drawn, tab by tab: the groups in order and, in each, every command and list with its
// label, tooltip, icon and state, and the parts of a command that has several.

import type { CoordinateSystem, RunView, SimulationSpec, SolveResult } from "@clearfea/spec";
import { fireEvent, within } from "@testing-library/react";
import type { ReactElement } from "react";
import type { Workspace } from "../src/commands/types";
import { placeOf, tabsOf, WORKSPACES } from "../src/commands/workspaces";
import { useResultCommands } from "../src/layout/ResultRibbon";
import { Ribbon, type RibbonProps } from "../src/layout/Ribbon";
import type { ResultPanel, ViewerCapture } from "../src/layout/Viewer";
import type { ResultChoice } from "../src/setup/RunPanel";
import type { ExportUnits } from "../src/viewer/resultExport";
import { UNIT_SYSTEMS } from "../src/units/system";

/** Every tab of every workspace's ribbon, in order: its own tabs, then Tools. */
export const TABS: readonly { workspace: Workspace; workspaceName: string; tab: string }[] = WORKSPACES.flatMap((workspace) =>
  tabsOf(workspace.id).map((tab) => ({ workspace: workspace.id, workspaceName: workspace.name, tab: tab.name })),
);

export type RibbonState = {
  name: string;
  /** The ribbon of a workspace in this state. */
  element: (workspace: Workspace) => ReactElement;
  /** The workspaces whose tabs are recorded; all four when left out. */
  workspaces?: readonly Workspace[];
  /** Clicks made in the ribbon before it is read, for a state only a click reaches. */
  act?: (ribbon: HTMLElement) => void;
};

const nothing = () => {};

export type Shown = Partial<Omit<RibbonProps, "workspace" | "place" | "results">>;

/** What the result commands read of a run, as the workbench gives it to them. */
export type Result = { run: RunView; choice: ResultChoice; panels: readonly ResultPanel[]; capture: ViewerCapture | null };

/** The ribbon as the workbench draws it: the workspace, the tree item open and the run shown. */
export function Shell({ workspace, shown, result }: { workspace: Workspace; shown: Shown; result: Result | null }) {
  const results = useResultCommands({
    run: result?.run ?? null,
    choice: result?.choice ?? CHOICE,
    onChange: nothing,
    panels: new Set(result?.panels ?? []),
    onPanelsChange: nothing,
    capture: { current: result?.capture ?? null },
    tools: { current: null },
    units: UNITS,
  });
  const props = {
    selected: "geometry",
    open: true,
    analysis: "linear_static",
    multiBody: false,
    hasResults: result !== null,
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
    onKeyboardMap: nothing,
    onFeedback: nothing,
    onModelInfo: nothing,
    onCheckModel: nothing,
    quality: { unavailable: null, coloured: false, report: nothing, worst: nothing, colour: nothing, section: nothing },
    meshExport: { unavailable: null, open: nothing },
    units: { value: "metric-mm", systems: UNIT_SYSTEMS, onChange: nothing, disabled: false },
    tools: { current: null },
    ...shown,
  } satisfies Omit<RibbonProps, "workspace" | "place" | "results">;
  return <Ribbon {...props} workspace={workspace} place={placeOf(props.selected, null, props.hasResults)} results={results} />;
}

const ribbon = (shown: Shown) => (workspace: Workspace) => <Shell workspace={workspace} shown={shown} result={null} />;

const tube: CoordinateSystem = {
  id: "cs-1",
  type: "cartesian",
  name: "Tube axis",
  origin: { x: { value: 0, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
  xDirection: { x: 1, y: 0, z: 0 },
  xyDirection: { x: 0, y: 1, z: 0 },
};

function spec(analysis: SimulationSpec["analysis"], more: Partial<SimulationSpec> = {}): SimulationSpec {
  return {
    version: 1,
    analysis,
    geometryId: "g1",
    bodies: [{ tag: 1, material: null }],
    materials: [],
    supports: [],
    loads: [],
    mesh: { size: { value: 5, unit: "mm" }, order: 2, local: [] },
    solver: "pastix",
    ...more,
  };
}

function run(analysis: SimulationSpec["analysis"], result: SolveResult | null, more: Partial<RunView> = {}): RunView {
  return {
    id: "r1",
    simulationId: "s1",
    number: 1,
    meshId: "m1",
    spec: spec(analysis),
    mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
    software: { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
    files: ["nodes.bin"],
    slot: { slotClass: "solve", host: null },
    estimate: null,
    stopLimit: null,
    usage: { seconds: 13, counted: true },
    status: "succeeded",
    stage: null,
    progress: { startedAt: null, elapsedMs: null, cancelling: false },
    problem: null,
    failure: null,
    result,
    createdAt: "2026-10-15T12:00:00.000Z",
    finishedAt: "2026-10-15T12:01:00.000Z",
    rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
    ...more,
  };
}

const staticResult: SolveResult = {
  nodes: 7108,
  displacement: { max: { value: 1.2e-4, node: 17, position: [0.1, 0.05, 0.02] } },
  vonMises: {
    min: { value: 1.5e3, node: 3, position: [0, 0.05, 0] },
    max: { value: 2.4e8, node: 40, position: [0, 0, 0] },
  },
  software: { calculix: "2.21" },
};

const thermalResult: SolveResult = {
  nodes: 7108,
  temperature: {
    min: { value: 293.15, node: 3, position: [0.1, 0.05, 0] },
    max: { value: 373.15, node: 40, position: [0, 0, 0] },
  },
  heatFlux: { max: { value: 4000, node: 12, position: [0.05, 0, 0] } },
  heatFlows: [{ loadId: "fixed_temperature-1", heat: 25 }],
  software: { calculix: "2.21" },
};

const modalResult: SolveResult = { nodes: 7108, frequencies: [-0.0021, 0.0008, 64.8335, 129.526], software: { calculix: "2.21" } };

const UNITS: ExportUnits = {
  length: "mm",
  pressure: "MPa",
  force: "N",
  moment: "N·m",
  strain: "",
  temperature: "°C",
  heatFlux: "W/m²",
  heatFlow: "W",
  ratio: "",
};

const CHOICE: ResultChoice = { quantity: "vonMises", deformation: "auto", mode: 1, animate: false };

/** The ribbon with a finished run's result commands, as the workbench draws it. */
function results(
  of: RunView,
  choice: Partial<ResultChoice> = {},
  panels: readonly ResultPanel[] = [],
  /** A capture whose video never comes, for the state while it records. */
  recording = false,
) {
  const result: Result = {
    run: of,
    choice: { ...CHOICE, ...choice },
    panels,
    capture: recording
      ? { name: "Von Mises stress", screenshot: () => new Promise(nothing), record: () => new Promise(nothing), gif: () => new Promise(nothing) }
      : null,
  };
  return (workspace: Workspace) => <Shell workspace={workspace} shown={{ selected: "run", analysis: of.spec.analysis }} result={result} />;
}

/** Presses a command of the tab shown; a tab that does not hold it is left as it is. */
const click = (name: string) => (ribbon: HTMLElement) => {
  const button = within(ribbon).queryByRole("button", { name });
  if (button !== null) fireEvent.click(button);
};

const RESULTS: readonly Workspace[] = ["results"];

export const STATES: readonly RibbonState[] = [
  {
    name: "No setup started",
    element: ribbon({
      open: false,
      analysis: null,
      generate: { run: nothing, disabled: "Upload a STEP file first." },
      solve: { run: nothing, disabled: "Upload a STEP file first." },
    }),
  },
  {
    name: "Linear static, one body, mesh and run not ready",
    element: ribbon({
      selected: "analysis",
      generate: { run: nothing, disabled: "Give the mesh a size first." },
      solve: { run: nothing, disabled: "Body 1 has no material." },
    }),
  },
  {
    name: "Linear static, two bodies, ready, a job solving",
    element: ribbon({ selected: "bonds", multiBody: true, cancel: nothing }),
  },
  { name: "Steady-state thermal", element: ribbon({ selected: "materials", analysis: "steady_thermal" }) },
  { name: "Thermal stress", element: ribbon({ selected: "mesh", analysis: "thermal_stress" }) },
  // M21.14: with its temperatures given by a formula it takes no thermal load.
  {
    name: "Thermal stress, temperatures given by a formula",
    element: ribbon({ selected: "analysis", analysis: "thermal_stress", temperaturesByFormula: true }),
  },
  { name: "Modal", element: ribbon({ selected: "control", analysis: "modal" }) },
  { name: "Results of a static run", workspaces: RESULTS, element: results(run("linear_static", staticResult)) },
  {
    name: "Results of a static run with a coordinate system: a directed quantity, undeformed, a fixed range, every panel open, no node file",
    workspaces: RESULTS,
    element: results(
      run("linear_static", staticResult, { spec: spec("linear_static", { coordinateSystems: [tube] }), files: [] }),
      {
        quantity: "stressXX",
        deformation: "undeformed",
        components: { kind: "cylindrical", system: "cs-1" },
        legend: { bands: 12, colourMap: "viridis", range: { min: 0, max: 2e8 } },
      },
      ["legend", "statistics", "iso", "threshold"],
    ),
  },
  {
    name: "Results of a static run, the shape moving",
    workspaces: RESULTS,
    element: results(run("linear_static", staticResult), { deformation: "true", animate: true, speed: 2, exaggeration: 5 }),
  },
  {
    name: "Results of a static run, the motion held",
    workspaces: RESULTS,
    element: results(run("linear_static", staticResult), { animate: true, paused: true }),
  },
  {
    name: "Results of a static run while a video is recorded",
    workspaces: RESULTS,
    element: results(run("linear_static", staticResult), {}, [], true),
    act: click("Record video"),
  },
  {
    name: "Results of a static run while a file is prepared",
    workspaces: RESULTS,
    element: results(run("linear_static", staticResult)),
    act: click("Nodes CSV"),
  },
  { name: "Results of a run without a result record", workspaces: RESULTS, element: results(run("linear_static", null)) },
  {
    name: "Results of a thermal run",
    workspaces: RESULTS,
    element: results(run("steady_thermal", thermalResult), { quantity: "temperature", deformation: "undeformed" }),
  },
  {
    name: "Results of a thermal run solved before heat flows were kept",
    workspaces: RESULTS,
    element: results(run("steady_thermal", { ...thermalResult, heatFlows: undefined }), {
      quantity: "temperature",
      deformation: "undeformed",
    }),
  },
  {
    name: "Results of a thermal stress run",
    workspaces: RESULTS,
    element: results(run("thermal_stress", { ...staticResult, ...thermalResult })),
  },
  {
    name: "Results of a modal run",
    workspaces: RESULTS,
    element: results(run("modal", modalResult), { quantity: "modeShape", mode: 3, animate: true }),
  },
];

/** The tree items that mark a ribbon command as the one open. */
export const ITEMS = ["geometry", "analysis", "bodies", "bonds", "materials", "mesh", "control", "run", "report"] as const;

/** The ribbon as `ITEMS` are opened one after another in a setup with two bodies, in the workspace each belongs to. */
export function marked(item: string): { workspace: Workspace; element: ReactElement } {
  const workspace = placeOf(item, null, false)?.workspace ?? "prepare";
  return { workspace, element: <Shell workspace={workspace} shown={{ selected: item, multiBody: true }} result={null} /> };
}

const text = (value: string | null | undefined) => JSON.stringify((value ?? "").replace(/\s+/g, " ").trim());

function button(el: HTMLButtonElement): string {
  const icon = el.querySelector("svg")?.getAttribute("class")?.replace(/^lucide /, "") ?? "none";
  const tag = el.querySelector(".ribbon-tag")?.textContent ?? null;
  const label = tag === null ? el.textContent : el.querySelector("span")?.textContent;
  return [
    `command ${text(label)}`,
    `tooltip ${text(el.title)}`,
    `icon ${icon}`,
    ...(el.classList.contains("ribbon-primary") ? ["primary"] : []),
    ...(el.disabled ? ["disabled"] : []),
    ...(el.getAttribute("aria-disabled") === "true" ? ["greyed"] : []),
    ...(tag === null ? [] : [`tag ${text(tag)}`]),
    ...(el.getAttribute("aria-pressed") === null ? [] : [`pressed ${el.getAttribute("aria-pressed")}`]),
    ...(el.getAttribute("aria-current") === null ? [] : ["current"]),
  ].join(" | ");
}

function field(el: HTMLLabelElement): string[] {
  const select = el.querySelector("select");
  if (select === null) return [`other ${el.outerHTML}`];
  const options = (parent: Element) =>
    Array.from(parent.children)
      .map((child): string =>
        child instanceof HTMLOptGroupElement
          ? `[${child.label}: ${options(child)}]`
          : `${text(child.textContent)}${(child as HTMLOptionElement).value === select.value ? " (chosen)" : ""}`,
      )
      .join(", ");
  return [
    [
      `list ${text(el.querySelector("span")?.textContent)}`,
      ...(el.classList.contains("ribbon-field-narrow") ? ["narrow"] : []),
      ...(select.title === "" ? [] : [`tooltip ${text(select.title)}`]),
      ...(select.disabled ? ["disabled"] : []),
    ].join(" | "),
    `  ${options(select)}`,
  ];
}

/** A command or list as drawn, or the parts of a command with several, under its name. */
function item(el: Element, indent = "      "): string[] {
  if (el instanceof HTMLButtonElement && el.classList.contains("ribbon-command")) return [`${indent}${button(el)}`];
  if (el instanceof HTMLLabelElement && el.classList.contains("ribbon-field")) return field(el).map((line) => `${indent}${line}`);
  if (el instanceof HTMLFieldSetElement && el.classList.contains("ribbon-parts")) {
    const [name, ...parts] = Array.from(el.children);
    return [`${indent}parts ${text(name?.textContent)}`, ...parts.flatMap((part) => item(part, `${indent}  `))];
  }
  return [`${indent}other ${el.outerHTML}`];
}

/** The tab shown: its groups in order with their commands and lists, and the notes beside them. */
export function outline(ribbon: HTMLElement): string[] {
  const panel = ribbon.querySelector(".ribbon-panel");
  if (panel === null) return ["  no panel"];
  return Array.from(panel.children).flatMap((child): string[] => {
    if (child.matches("p.ribbon-note")) return [`    note ${text(child.textContent)}`];
    const body = child.querySelector(":scope > .ribbon-group-body");
    if (!child.matches("fieldset.ribbon-group") || body === null) return [`    other ${child.outerHTML}`];
    return [
      `    group ${text(child.querySelector(":scope > .ribbon-group-label")?.textContent)} (named ${text(child.getAttribute("aria-label"))})`,
      ...Array.from(body.children).flatMap((child) => item(child)),
    ];
  });
}

/** The tab strip: every tab in order, and the one shown. */
export function tabStrip(ribbon: HTMLElement): string {
  return Array.from(ribbon.querySelectorAll('.ribbon-tabs [role="tab"]'))
    .map((tab) => `${tab.textContent}${tab.getAttribute("aria-selected") === "true" ? " (shown)" : ""}`)
    .join(", ");
}

/** A finished static run as the workbench shows it, for a test that draws the Results workspace itself. */
export const STATIC_RUN: Result = { run: run("linear_static", staticResult), choice: CHOICE, panels: [], capture: null };
