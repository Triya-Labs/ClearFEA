// SPDX-License-Identifier: AGPL-3.0-or-later
// The states the ribbon is drawn in for its record (M19.1): each analysis type with and without
// a setup, a run of each kind in the Results tab with its lists, panels and motion in each of
// their states, and the outline of what is drawn, tab by tab: the groups in order and, in each,
// every command and list with its label, tooltip, icon and state.

import type { CoordinateSystem, RunView, SimulationSpec, SolveResult } from "@clearfea/spec";
import { fireEvent, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { ResultRibbon } from "../src/layout/ResultRibbon";
import { Ribbon, type RibbonProps, type RibbonTab } from "../src/layout/Ribbon";
import type { ResultPanel } from "../src/layout/Viewer";
import type { ResultChoice } from "../src/setup/RunPanel";
import type { ExportUnits } from "../src/viewer/resultExport";

export const TABS: readonly { id: RibbonTab; label: string }[] = [
  { id: "model", label: "Model" },
  { id: "setup", label: "Setup" },
  { id: "mesh", label: "Mesh" },
  { id: "solve", label: "Solve" },
  { id: "results", label: "Results" },
];

export type RibbonState = {
  name: string;
  element: ReactElement;
  /** The tabs whose content is recorded; all five when left out. */
  tabs?: readonly RibbonTab[];
  /** Clicks made in the ribbon before it is read, for a state only a click reaches. */
  act?: (ribbon: HTMLElement) => void;
};

const nothing = () => {};

function ribbon(props: Partial<RibbonProps>): ReactElement {
  return (
    <Ribbon
      selected="geometry"
      open
      analysis="linear_static"
      multiBody={false}
      hasResults={false}
      onOpen={nothing}
      onAddMaterial={nothing}
      onAddSupport={nothing}
      onAddLoad={nothing}
      onAddLocal={nothing}
      generate={{ run: nothing, disabled: null }}
      solve={{ run: nothing, disabled: null }}
      cancel={null}
      {...props}
    />
  );
}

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

/** The ribbon with a finished run's result groups in its Results tab, as the workbench draws it. */
function results(
  of: RunView,
  choice: Partial<ResultChoice> = {},
  panels: readonly ResultPanel[] = [],
  /** A capture whose video never comes, for the state while it records. */
  recording = false,
): ReactElement {
  return ribbon({
    selected: "run",
    analysis: of.spec.analysis,
    hasResults: true,
    results: (
      <ResultRibbon
        run={of}
        choice={{ ...CHOICE, ...choice }}
        onChange={nothing}
        panels={new Set(panels)}
        onPanelsChange={nothing}
        capture={{
          current: recording
            ? { name: "Von Mises stress", screenshot: () => new Promise(nothing), record: () => new Promise(nothing) }
            : null,
        }}
        tools={{ current: null }}
        units={UNITS}
      />
    ),
  });
}

const click = (name: string) => (ribbon: HTMLElement) => fireEvent.click(within(ribbon).getByRole("button", { name }));

const RESULTS: readonly RibbonTab[] = ["results"];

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
  { name: "Modal", element: ribbon({ selected: "control", analysis: "modal" }) },
  { name: "Results of a static run", tabs: RESULTS, element: results(run("linear_static", staticResult)) },
  {
    name: "Results of a static run with a coordinate system: a directed quantity, undeformed, a fixed range, every panel open, no node file",
    tabs: RESULTS,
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
    tabs: RESULTS,
    element: results(run("linear_static", staticResult), { deformation: "true", animate: true, speed: 2, exaggeration: 5 }),
  },
  {
    name: "Results of a static run, the motion held",
    tabs: RESULTS,
    element: results(run("linear_static", staticResult), { animate: true, paused: true }),
  },
  {
    name: "Results of a static run while a video is recorded",
    tabs: RESULTS,
    element: results(run("linear_static", staticResult), {}, [], true),
    act: click("Record video"),
  },
  {
    name: "Results of a static run while a file is prepared",
    tabs: RESULTS,
    element: results(run("linear_static", staticResult)),
    act: click("Nodes CSV"),
  },
  { name: "Results of a run without a result record", tabs: RESULTS, element: results(run("linear_static", null)) },
  {
    name: "Results of a thermal run",
    tabs: RESULTS,
    element: results(run("steady_thermal", thermalResult), { quantity: "temperature", deformation: "undeformed" }),
  },
  {
    name: "Results of a thermal run solved before heat flows were kept",
    tabs: RESULTS,
    element: results(run("steady_thermal", { ...thermalResult, heatFlows: undefined }), {
      quantity: "temperature",
      deformation: "undeformed",
    }),
  },
  {
    name: "Results of a thermal stress run",
    tabs: RESULTS,
    element: results(run("thermal_stress", { ...staticResult, ...thermalResult })),
  },
  {
    name: "Results of a modal run",
    tabs: RESULTS,
    element: results(run("modal", modalResult), { quantity: "modeShape", mode: 3, animate: true }),
  },
];

/** The tree items that mark a ribbon command as the one open. */
export const ITEMS = ["geometry", "analysis", "bodies", "bonds", "materials", "mesh", "control", "run", "report"] as const;

/** The ribbon as `ITEMS` are opened one after another in a setup with two bodies. */
export function marked(item: string): ReactElement {
  return ribbon({ selected: item, multiBody: true });
}

const text = (value: string | null | undefined) => JSON.stringify((value ?? "").replace(/\s+/g, " ").trim());

function button(el: HTMLButtonElement): string {
  const icon = el.querySelector("svg")?.getAttribute("class")?.replace(/^lucide /, "") ?? "none";
  return [
    `command ${text(el.textContent)}`,
    `tooltip ${text(el.title)}`,
    `icon ${icon}`,
    ...(el.classList.contains("ribbon-primary") ? ["primary"] : []),
    ...(el.disabled ? ["disabled"] : []),
    ...(el.getAttribute("aria-pressed") === null ? [] : [`pressed ${el.getAttribute("aria-pressed")}`]),
    ...(el.getAttribute("aria-current") === null ? [] : ["current"]),
  ].join(" | ");
}

function field(el: HTMLLabelElement): string[] {
  const select = el.querySelector("select");
  if (select === null) return [`      other ${el.outerHTML}`];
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
  ].map((line) => `      ${line}`);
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
      ...Array.from(body.children).flatMap((item): string[] =>
        item instanceof HTMLButtonElement && item.classList.contains("ribbon-command")
          ? [`      ${button(item)}`]
          : item instanceof HTMLLabelElement && item.classList.contains("ribbon-field")
            ? field(item)
            : [`      other ${item.outerHTML}`],
      ),
    ];
  });
}

/** The tab strip: every tab in order, and the one shown. */
export function tabStrip(ribbon: HTMLElement): string {
  return Array.from(ribbon.querySelectorAll('.ribbon-tabs [role="tab"]'))
    .map((tab) => `${tab.textContent}${tab.getAttribute("aria-selected") === "true" ? " (shown)" : ""}`)
    .join(", ");
}
