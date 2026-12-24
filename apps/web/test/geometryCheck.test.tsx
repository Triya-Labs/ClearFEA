// SPDX-License-Identifier: AGPL-3.0-or-later
// The geometry check, small features and healing options as the workbench shows them (M20.10a,
// SPEC 3.1, 3.2, 4.5): each row's severity and actions, the rows by body, the block on a new
// simulation, pole edges set aside, the dock's Issues, and Re-import with options as a new
// preparation that can be undone.

import { rowLines, rowValue } from "./rows";
import type { CheckKind, CheckRow, GeometryView, Topology, TopologyEdge } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadGeometry } from "../src/api/geometries";
import { ModeContext } from "../src/commands/modes";
import { placeOf } from "../src/commands/workspaces";
import { AcceptFindingDialog } from "../src/geometry/AcceptFinding";
import { GeometryCheckPanel, HealingOptionsPanel, ReimportPanel, SmallFeaturesPanel } from "../src/geometry/CheckPanels";
import {
  actionsOf,
  bodyRows,
  CHECK_NAMES,
  checkRows,
  facesOf,
  healRecipe,
  issuesOf,
  leftOutNote,
  NO_HEALING,
  poleEdges,
  simulationAsk,
  simulationBlock,
  smallFeatures,
} from "../src/geometry/check";
import { Dock } from "../src/layout/Dock";
import { geometryStatusOf, SimulationTree } from "../src/layout/SimulationTree";
import { SimulationsPanel } from "../src/workbench/SimulationPanels";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const KINDS: CheckKind[] = [
  "invalid_shape",
  "open_sheet",
  "small_edges",
  "small_faces",
  "tolerance",
  "interferences",
  "gaps",
  "validation_properties",
];
const SEVERITY: Record<CheckKind, CheckRow["severity"]> = {
  invalid_shape: "error",
  open_sheet: "error",
  small_edges: "warning",
  small_faces: "warning",
  tolerance: "warning",
  interferences: "warning",
  gaps: "info",
  validation_properties: "warning",
};

const item = (
  text: string,
  over: Partial<{ bodies: number[]; faces: number[]; edges: number[]; value: number | null; point: [number, number, number] }> = {},
) => ({
  bodies: [],
  faces: [],
  edges: [],
  value: null,
  text,
  ...over,
});

/** The eight rows of SPEC 3.2, empty unless given, as the import writes them (M20.2b). */
function report(found: Partial<Record<CheckKind, ReturnType<typeof item>[]>> = {}): NonNullable<Topology["check"]> {
  const checks: CheckRow[] = KINDS.map((check) => {
    const items = found[check] ?? [];
    return {
      check,
      severity: SEVERITY[check],
      status: check === "validation_properties" ? "not_applicable" : "checked",
      threshold: check === "small_edges" ? 0.0004 : check === "small_faces" ? 1.6e-7 : check === "gaps" ? 0.0001 : null,
      count: items.length,
      blocks: SEVERITY[check] === "error" && items.length > 0,
      value: check === "tolerance" ? 1e-7 : null,
      note: check === "small_edges" ? "The engine's threshold: an edge shorter than 0.4 % of the model's diagonal." : null,
      items,
    };
  });
  return { blocked: checks.some((row) => row.blocks), checks: checks as NonNullable<Topology["check"]>["checks"] };
}

const box: [number, number, number, number, number, number] = [0, 0, 0, 0.1, 0.05, 0.02];
const face = (tag: number, body: number) => ({
  tag,
  type: "plane" as const,
  gmshType: "Plane",
  area: 0.001,
  centroid: [0, 0, 0] as [number, number, number],
  bbox: box,
  bodies: [body],
});
const edge = (tag: number, faces: number[], length: number): TopologyEdge => ({
  tag,
  length,
  bbox: box,
  faces,
  points: [0, 0, 0, length, 0, 0] as TopologyEdge["points"],
});

/** Two bodies, faces 1 to 3 on body 1 and 4 to 6 on body 2; edge 9 has no length (a pole). */
function topology(over: Partial<Topology> = {}): Topology {
  return {
    version: 1,
    size: 0.1136,
    bbox: box,
    unit: { declared: null, detectedUnit: "mm", problem: null, readingFactor: 0.001 },
    scaling: 1,
    software: { gmsh: "4.13.1", occt: "7.8.1" },
    bodies: [
      { tag: 1, name: "plate", volume: 1e-5, faces: [1, 2, 3] },
      { tag: 2, name: "rib", volume: 2e-6, faces: [4, 5, 6] },
    ],
    faces: [face(1, 1), face(2, 1), face(3, 1), face(4, 2), face(5, 2), face(6, 2)],
    edges: [edge(7, [1, 2], 0.05), edge(8, [4, 5], 0.0001), edge(9, [6], 0)],
    healing: { options: NO_HEALING, before: { bodies: 2, faces: 6, edges: 3 }, after: { bodies: 2, faces: 6, edges: 3 } },
    check: report(),
    smallFeatures: [],
    ...over,
  };
}

const geometry = (over: Partial<GeometryView> = {}): GeometryView => ({
  id: "g1",
  name: "bracket.step",
  sizeBytes: 1000,
  status: "ready",
  problem: null,
  declaredUnit: null,
  detectedUnit: "mm",
  unitProblem: null,
  readingFactor: 0.001,
  scaling: 1,
  confirmedUnit: "mm",
  unitLocked: false,
  bodyCount: 2,
  faceCount: 6,
  size: 0.1136,
  bbox: box,
  createdAt: "2026-12-11T12:00:00.000Z",
  ...over,
});

describe("the check's rows (SPEC 3.2)", () => {
  it("keeps the eight checks in the table's order, each with its severity", () => {
    const rows = checkRows(topology());
    expect(rows?.map((row) => row.kind)).toEqual(KINDS);
    expect(rows?.map((row) => row.name)).toEqual(KINDS.map((kind) => CHECK_NAMES[kind]));
    expect(Object.fromEntries((rows ?? []).map((row) => [row.kind, row.severity]))).toEqual(SEVERITY);
    expect(rows?.every((row) => row.count === 0 && row.actions.length === 0)).toBe(true);
  });

  it("gives the model's tolerance, scaled with a model a preparation scales (M22.12, ADR-329)", () => {
    const tolerance = (t: Topology) => checkRows(t)?.find((row) => row.kind === "tolerance")?.value;
    expect(tolerance(topology())).toBe(1e-7);
    // The row stores the file's, read as the import read it; the model was scaled by 25.4, then by 2.
    const scaled = topology({ changes: [{ step: "scale-1", factor: 25.4 }, { step: "scale-2", factor: 2 }] });
    expect(tolerance(scaled)).toBeCloseTo(5.08e-6, 18);
  });

  it("offers each row's actions from the table, only where it found something", () => {
    const solids = topology();
    expect(actionsOf("invalid_shape", solids).map((a) => [a.kind, a.label])).toEqual([
      ["heal", "Heal"],
      ["reupload", "Upload again"],
    ]);
    expect(actionsOf("small_edges", solids)).toEqual([{ kind: "heal", label: "Drop small edges", options: { fixSmallEdges: true } }]);
    expect(actionsOf("small_faces", solids)).toEqual([
      { kind: "heal", label: "Remove spot and strip faces", options: { fixSmallFaces: true } },
    ]);
    // Fix interferences, a step of a new preparation (M22.13, ADR-333).
    expect(actionsOf("interferences", solids)).toEqual([{ kind: "fixInterferences", label: "Fix interferences" }]);
    // Of a body in the model twice in the same place the copies are suppressed first (M22.14, ADR-341).
    expect(actionsOf("interferences", solids, false, [2]).map((a) => [a.kind, a.label])).toEqual([
      ["suppressCopies", "Suppress the copy"],
      ["fixInterferences", "Fix interferences"],
    ]);
    expect(actionsOf("interferences", solids, false, [2, 3])[0]).toEqual({ kind: "suppressCopies", label: "Suppress the copies", bodies: [2, 3] });
    for (const kind of ["tolerance", "gaps", "validation_properties"] as const) expect(actionsOf(kind, solids)).toEqual([]);
  });

  it("offers Sew and close only for a file made only of surfaces (SPEC 3.1)", () => {
    const beside = actionsOf("open_sheet", topology());
    expect(beside[0]).toMatchObject({ kind: "unavailable", label: "Sew and close" });
    expect(beside[1]).toMatchObject({ kind: "reupload" });
    const sheets = topology({
      healing: {
        options: { ...NO_HEALING, sewFaces: true, makeSolids: true },
        before: { bodies: 0, faces: 8, edges: 12 },
        after: { bodies: 1, faces: 6, edges: 12 },
      },
    });
    expect(actionsOf("open_sheet", sheets)[0]).toEqual({ kind: "heal", label: "Sew and close", options: { sewFaces: true, makeSolids: true } });
  });

  it("offers to leave loose faces out where the open sheet found faces in no solid, not for an open shell (M20.22)", () => {
    const loose = topology({ check: report({ open_sheet: [item("2 faces of the file belong to no solid.")] }) });
    const actions = checkRows(loose)?.find((row) => row.kind === "open_sheet")?.actions ?? [];
    expect(actions.map((a) => [a.kind, a.label])).toEqual([
      ["leaveLoose", "Leave the loose faces out"],
      ["unavailable", "Sew and close"],
      ["reupload", "Upload again"],
    ]);
    const shell = topology({ check: report({ open_sheet: [item("Body 1 has free edges.", { bodies: [1] })] }) });
    expect(checkRows(shell)?.find((row) => row.kind === "open_sheet")?.actions.map((a) => a.kind)).toEqual(["unavailable", "reupload"]);
    expect(actionsOf("open_sheet", topology(), true)[0]).toEqual({ kind: "leaveLoose", label: "Leave the loose faces out" });
  });

  it("sets pole edges aside: an edge of no length is not a small edge to fix", () => {
    const t = topology({
      check: report({
        small_edges: [item("Edge 8 is short.", { edges: [8], value: 0.0001 }), item("Edge 9 is short.", { edges: [9], value: 0 })],
      }),
    });
    expect([...poleEdges(t)]).toEqual([9]);
    const row = checkRows(t)?.find((r) => r.kind === "small_edges");
    expect(row?.count).toBe(1);
    expect(row?.poles).toBe(1);
    expect(row?.items.map((i) => i.text)).toEqual(["Edge 8 is short."]);
  });

  it("names nothing for a geometry imported before the check", () => {
    const { check: _check, smallFeatures: _small, ...old } = topology();
    expect(checkRows(old)).toBeNull();
    expect(smallFeatures(old)).toBeNull();
    expect(simulationBlock(old as Topology)).toBeNull();
    expect(issuesOf(old)).toEqual([]);
  });
});

describe("the block on a new simulation (SPEC 3.2)", () => {
  it("is lifted while only warnings and notes are found", () => {
    const t = topology({ check: report({ small_edges: [item("Edge 8.", { edges: [8] })], gaps: [item("A gap.", { bodies: [1, 2] })] }) });
    expect(simulationBlock(t)).toBeNull();
    expect(simulationBlock(null)).toBeNull();
  });

  it("stops a simulation on an invalid shape or an open sheet, and names them", () => {
    const one = topology({ check: report({ invalid_shape: [item("Body 2 fails the validity check.", { bodies: [2] })] }) });
    expect(simulationBlock(one)).toMatch(/^The geometry check found an error \(invalid shape\), which stops a simulation/);
    const two = topology({ check: report({ invalid_shape: [item("Body 2.", { bodies: [2] })], open_sheet: [item("2 faces belong to no solid.")] }) });
    expect(simulationBlock(two)).toMatch(/found errors \(invalid shape, open sheet or free edges\), which stop a simulation/);
    expect(simulationBlock(one)).toMatch(/Open Check geometry to see it and what can be done\.$/);
    expect(simulationBlock(one, true)).toMatch(/The row below shows where and what can be done\.$/);
    expect(simulationBlock(two, true)).toMatch(/The rows below show where and what can be done\.$/);
  });

  it("marks the geometry with an error in the tree, and only a ready one", () => {
    expect(geometryStatusOf(geometry(), "blocked")).toEqual({ mark: "error", notes: ["blocked"] });
    expect(geometryStatusOf(geometry(), null)).toEqual({ mark: "complete", notes: [] });
    expect(geometryStatusOf(geometry({ status: "importing" }), "blocked").mark).toBe("incomplete");
  });
});

/** A body that only intersects itself, as the import has written it since M22.38: two places. */
const PLACES = [
  item("Body 2 intersects itself at edges 7 and 8, which touch or cross where they should not.", { bodies: [2], edges: [7, 8], point: [0.01, 0.02, 0.03] }),
  item("Body 2 intersects itself at one place: parts of it cross where they should not.", { bodies: [2], point: [0.04, 0.05, 0.06] }),
];
function asking(items = PLACES, more: Parameters<typeof report>[0] = {}): Topology {
  const written = report({ invalid_shape: items, ...more });
  const checks = written.checks.map((row) => (row.check === "invalid_shape" ? { ...row, severity: "warning" as const, blocks: false, asks: true } : row));
  return topology({ check: { ...written, blocked: false, checks: checks as typeof written.checks } });
}

describe("a body that intersects itself (SPEC 3.2, M22.38, ADR-423)", () => {
  it("asks before a simulation in place of stopping it, a warning that names the place", () => {
    const t = asking();
    expect(simulationBlock(t)).toBeNull();
    expect(simulationAsk(t)).toEqual([
      { text: PLACES[0]?.text, target: { bodies: [], faces: [], edges: [7, 8], point: [0.01, 0.02, 0.03] } },
      { text: PLACES[1]?.text, target: { bodies: [], faces: [], edges: [], point: [0.04, 0.05, 0.06] } },
    ]);
    const row = checkRows(t)?.find((r) => r.kind === "invalid_shape");
    expect([row?.severity, row?.blocks, row?.asks, row?.count]).toEqual(["warning", false, true, 2]);
    // The body is found by its own tag, though its findings' edges are shared with the other body.
    expect(bodyRows(t, checkRows(t) ?? [])).toEqual([
      { tag: 1, checks: [], findings: 0, worst: null, blocks: false },
      { tag: 2, checks: ["invalid_shape"], findings: 2, worst: "warning", blocks: false },
    ]);
    expect(issuesOf(t).map((i) => [i.severity, i.target.edges])).toEqual([["warning", [7, 8]], ["warning", []]]);
    expect(simulationAsk(topology())).toBeNull();
    expect(simulationAsk(null)).toBeNull();
  });

  it("reads a geometry imported before M22.38, whose row says error, by its words", () => {
    const words = "Body 2 intersects itself. Meshing it may fail or give a wrong volume; heal it, or repair it in your CAD system and upload it again.";
    const before = topology({ check: report({ invalid_shape: [item(words, { bodies: [2] })] }) });
    expect(before.check?.blocked).toBe(true);
    expect(simulationBlock(before)).toBeNull();
    // It names no place, so its body is shown.
    expect(simulationAsk(before)).toEqual([{ text: words, target: { bodies: [2], faces: [], edges: [] } }]);
    expect(checkRows(before)?.[0]?.severity).toBe("warning");
    const healed = topology({ check: report({ invalid_shape: [item(words.replace("Body 2", "Body 2 of the file"))] }) });
    expect(simulationAsk(healed)).toHaveLength(1);
  });

  it("still stops a simulation where the shape has another fault, before M22.38 and since", () => {
    const fails = item("Body 2 fails OpenCASCADE's validity check (BRepCheck: invalid 1 face) and intersects itself. Meshing it may fail.", { bodies: [2] });
    const folds = item("Body 2 folds back on itself: faces 4 and 5 lie on each other.", { bodies: [2] });
    for (const items of [[fails], [folds], [...PLACES, fails], [...PLACES, folds]]) {
      const t = topology({ check: report({ invalid_shape: items }) });
      expect(simulationBlock(t)).toMatch(/found an error \(invalid shape\)/);
      expect(simulationAsk(t)).toBeNull();
    }
    // An open sheet beside a self-intersection: the error first, with nothing yet to accept.
    const both = asking(PLACES, { open_sheet: [item("2 faces belong to no solid.")] });
    expect(simulationBlock(both)).toMatch(/\(open sheet or free edges\)/);
    expect(simulationAsk(both)).toBeNull();
  });

  it("shows each place in Check geometry, with its point in the project's units and the edges alone", () => {
    const onShow = vi.fn();
    render(<GeometryCheckPanel topology={asking()} labels={new Map()} onShow={onShow} onAction={() => {}} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/found that the part intersects itself\. A simulation can be set up on it once you have read/);
    const row = document.querySelector('[data-check="invalid_shape"]') as HTMLElement;
    expect(within(row).getByRole("rowheader").textContent).toBe("Invalid shape to accept before a simulation");
    const detail = document.querySelector('[data-check-detail="invalid_shape"]') as HTMLElement;
    expect(detail.textContent).toContain("at 10, 20, 30 mm");
    const shows = within(detail).getAllByRole("button", { name: "Show" });
    expect(shows).toHaveLength(2);
    fireEvent.click(shows[0] as HTMLElement);
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [], edges: [7, 8], point: [0.01, 0.02, 0.03] });
  });

  it("is said of a current preparation shown nowhere else", () => {
    const current = { name: "Preparation 2 · Split", shown: "Preparation 1 · As imported", block: null, asks: true, leavesLoose: false };
    render(<GeometryCheckPanel topology={topology()} labels={new Map()} current={current} onShow={() => {}} onAction={() => {}} />);
    expect(screen.getByRole("status").textContent).toMatch(/Preparation 2 · Split, the current preparation\. Its check found that a body intersects itself: a new simulation asks/);
  });

  it("is a question before Start setup: read, ticked, and only then on", () => {
    const [onAccept, onCancel, onShow] = [vi.fn(), vi.fn(), vi.fn()];
    const many = Array.from({ length: 6 }, (_, i) => ({ text: `Place ${i + 1}.`, target: { bodies: [], faces: [i + 1], edges: [] } }));
    render(<AcceptFindingDialog findings={[...(simulationAsk(asking()) ?? []), ...many]} onShow={onShow} onCancel={onCancel} onAccept={onAccept} />);
    const dialog = screen.getByRole("dialog", { name: "This part intersects itself" });
    expect(dialog.textContent).toMatch(/at your own risk/);
    expect(dialog.textContent).toMatch(/the stresses at such a place and close to it can be wrong/);
    // What the mesh does there, which neither its quality nor its volume shows.
    expect(dialog.textContent).toMatch(/edges that touch there are not joined in the mesh and carry no load across/);
    expect(dialog.textContent).toMatch(/displacements and stresses can be wrong everywhere, and neither the mesh's quality nor its volume shows it/);
    expect(dialog.textContent).toContain("At 10, 20, 30 mm");
    // Four are listed and the others counted; the keys start on the list.
    expect(dialog.textContent).toContain("And 4 more, which Check geometry lists.");
    expect(document.activeElement).toBe(within(dialog).getByRole("list"));
    const go = within(dialog).getByRole("button", { name: "Go on with this part" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(go);
    expect(onAccept).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(go);
    expect(onAccept).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Show" })[1] as HTMLElement);
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [], edges: [], point: [0.04, 0.05, 0.06] });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("a long list of findings (M22.38)", () => {
  const edges = Array.from({ length: 194 }, (_, i) => item(`Edge ${i + 10} is shorter than the small-edge length: it forces tiny elements nearby.`, { edges: [i + 10], value: 0.0001 * (i + 1) }));
  const gaps = Array.from({ length: 7 }, (_, i) => item(`Gap ${i + 1}.`, { bodies: [1, 2] }));
  const detail = (kind: CheckKind) => document.querySelector(`[data-check-detail="${kind}"]`) as HTMLElement;

  it("opens folded: small edges as one line for all of them, other findings by their first three", () => {
    const onShow = vi.fn();
    render(<GeometryCheckPanel topology={topology({ check: report({ small_edges: edges, gaps }) })} labels={new Map()} onShow={onShow} onAction={() => {}} />);
    const small = detail("small_edges");
    expect(within(small).queryAllByRole("listitem")).toHaveLength(0);
    expect(small.textContent).toContain("194 edges are shorter than the small-edge length: each forces tiny elements nearby.");
    fireEvent.click(within(small).getByRole("button", { name: "Show all" }));
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [], edges: edges.map((e) => e.edges[0]) });
    expect(within(detail("gaps")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Gap 1.Show", "Gap 2.Show", "Gap 3.Show"]);
    // What the row offers to do stays in sight.
    expect(within(small).getByRole("button", { name: "Drop small edges" })).toBeTruthy();
  });

  it("unfolds into short lines, one to an edge, and folds again", () => {
    render(<GeometryCheckPanel topology={topology({ check: report({ small_edges: edges, gaps }) })} labels={new Map()} onShow={() => {}} onAction={() => {}} />);
    const list = within(detail("small_edges")).getByRole("button", { name: "List all 194" });
    expect(list.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(list);
    const rows = within(detail("small_edges")).getAllByRole("listitem");
    expect(rows).toHaveLength(194);
    expect(rows[1]?.textContent).toBe("Edge 11: 0.2 mmShow");
    fireEvent.click(within(detail("small_edges")).getByRole("button", { name: "Fold the list" }));
    expect(within(detail("small_edges")).queryAllByRole("listitem")).toHaveLength(0);
    fireEvent.click(within(detail("gaps")).getByRole("button", { name: "List all 7" }));
    expect(within(detail("gaps")).getAllByRole("listitem")).toHaveLength(7);
  });

  it("lists five or fewer as they are", () => {
    render(<GeometryCheckPanel topology={topology({ check: report({ small_edges: edges.slice(0, 5) }) })} labels={new Map()} onShow={() => {}} onAction={() => {}} />);
    const small = detail("small_edges");
    expect(within(small).getAllByRole("listitem")).toHaveLength(5);
    expect(small.textContent).toContain("Edge 10 is shorter than the small-edge length");
    expect(within(small).queryByRole("button", { name: /List all/ })).toBeNull();
  });
});

describe("the rows by body", () => {
  it("gives each body its worst finding, found through its faces and edges too", () => {
    const t = topology({
      check: report({
        invalid_shape: [item("Body 2 fails the validity check.", { bodies: [2] })],
        small_faces: [item("Face 3 is a sliver.", { faces: [3] })],
        small_edges: [item("Edge 8 is short.", { edges: [8] })],
        open_sheet: [item("A loose face.")],
      }),
    });
    const rows = bodyRows(t, checkRows(t) ?? []);
    expect(rows).toEqual([
      { tag: 1, checks: ["small_faces"], findings: 1, worst: "warning", blocks: false },
      { tag: 2, checks: ["invalid_shape", "small_edges"], findings: 2, worst: "error", blocks: true },
    ]);
  });

  it("shows a body's faces in the viewer for a finding that names the body", () => {
    expect(facesOf({ bodies: [2], faces: [1], edges: [] }, topology())).toEqual([1, 4, 5, 6]);
  });
});

describe("small features (SPEC 4.5)", () => {
  it("lists tiny bodies, then small faces, slivers and short edges, smallest first, poles left out", () => {
    const t = topology({
      smallFeatures: [
        { kind: "short_edge", tag: 8, value: 0.0001, threshold: 0.0004, hint: "Collapse it." },
        { kind: "short_edge", tag: 9, value: 0, threshold: 0.0004, hint: "Collapse it." },
        { kind: "sliver_face", tag: 3, value: 0.002, threshold: 0.006, hint: "Merge it." },
        { kind: "small_face", tag: 5, value: 1e-8, threshold: 1.6e-7, hint: "Defeature it." },
        { kind: "small_face", tag: 4, value: 1e-9, threshold: 1.6e-7, hint: "Defeature it." },
        { kind: "tiny_body", tag: 2, value: 1e-12, threshold: 1e-10, hint: "Suppress it." },
      ],
    });
    const list = smallFeatures(t);
    expect(list?.features.map((f) => `${f.kind} ${f.tag}`)).toEqual([
      "tiny_body 2",
      "small_face 4",
      "small_face 5",
      "sliver_face 3",
      "short_edge 8",
    ]);
    expect(list?.poles).toBe(1);
    expect(list?.features[0]?.target).toEqual({ bodies: [2], faces: [], edges: [] });
    expect(list?.features.at(-1)?.target).toEqual({ bodies: [], faces: [], edges: [8] });
  });

  it("shows a feature in the viewer from its row", () => {
    const onShow = vi.fn();
    const t = topology({ smallFeatures: [{ kind: "sliver_face", tag: 3, value: 0.002, threshold: 0.006, hint: "Merge it." }] });
    render(<SmallFeaturesPanel topology={t} onShow={onShow} />);
    fireEvent.click(screen.getByRole("button", { name: "Sliver face 3" }));
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [3], edges: [] });
    expect(screen.getByText("Merge it.")).toBeTruthy();
  });

  it("says when there is none", () => {
    render(<SmallFeaturesPanel topology={topology()} onShow={() => {}} />);
    expect(screen.getByText(/No small feature/)).toBeTruthy();
  });
});

describe("faces in no solid left out at import (M20.38, ADR-268)", () => {
  const NOTE =
    "2 faces of the file belong to no solid: open surfaces beside the solids, left out of the model at import. ClearFEA analyses solids only; if they should be part of a solid, close them into one in your CAD system and upload the file again.";
  /** The open sheet's row as the import now writes it: no finding, a note. */
  const leftOut = () => {
    const check = report();
    const checks = check.checks.map((row) => (row.check === "open_sheet" ? { ...row, note: NOTE } : row)) as typeof check.checks;
    return topology({ check: { ...check, checks } });
  };

  it("is a note that blocks nothing and offers nothing to do", () => {
    const t = leftOut();
    const rows = checkRows(t);
    const sheet = rows?.find((row) => row.kind === "open_sheet");
    expect(sheet).toMatchObject({ count: 0, blocks: false, note: NOTE, actions: [] });
    expect(leftOutNote(rows)).toBe(NOTE);
    expect(simulationBlock(t)).toBeNull();
    expect(issuesOf(t)).toEqual([]);
  });

  it("is no note where the row still finds faces to block on, or finds none at all", () => {
    expect(leftOutNote(checkRows(topology({ check: report({ open_sheet: [item("2 faces of the file belong to no solid.")] }) })))).toBeNull();
    expect(leftOutNote(checkRows(topology()))).toBeNull();
    expect(leftOutNote(null)).toBeNull();
  });

  it("shows in Check geometry, in Simple mode too, as faces left out", () => {
    for (const mode of ["advanced", "simple"] as const) {
      const { unmount } = render(
        <ModeContext.Provider value={mode}>
          <GeometryCheckPanel topology={leftOut()} labels={new Map()} onShow={() => {}} onAction={() => {}} />
        </ModeContext.Provider>,
      );
      expect(screen.queryByRole("alert")).toBeNull();
      const row = document.querySelector('[data-check="open_sheet"]');
      expect(row?.textContent).toMatch(/^Open sheet or free edgesLeft out/);
      expect(document.querySelector('[data-check-detail="open_sheet"]')?.textContent).toBe(NOTE);
      expect(screen.getByText(/^No error: a simulation can be set up on this geometry\./).textContent).toMatch(
        /Faces of the file in no solid are left out of the model, as the open sheet's row says\. Nothing else was found\./,
      );
      expect(screen.queryByRole("button", { name: "Leave the loose faces out" })).toBeNull();
      unmount();
    }
  });
});

describe("the check panel", () => {
  const found = () =>
    topology({
      check: report({
        invalid_shape: [item("Body 2 fails the validity check.", { bodies: [2], faces: [5] })],
        small_edges: [item("Edge 8 is short.", { edges: [8], value: 0.0001 })],
        interferences: [item("Bodies 1 and 2 overlap.", { bodies: [1, 2] })],
      }),
    });

  it("says what blocks a simulation, a row per check and a row per body", () => {
    render(<GeometryCheckPanel topology={found()} labels={new Map([[1, "plate"], [2, "rib"]])} onShow={() => {}} onAction={() => {}} />);
    expect(screen.getByRole("alert").textContent).toMatch(/invalid shape/);
    const checks = screen.getByRole("table", { name: "Checks" });
    expect(within(checks).getAllByRole("rowheader").map((h) => h.textContent)).toEqual([
      "Invalid shape blocks a simulation",
      "Open sheet or free edges",
      "Small edges",
      "Small or sliver faces",
      "Model tolerance",
      "Interferences between bodies",
      "Gaps between bodies",
      "Validation properties",
    ]);
    const bodies = screen.getByRole("table", { name: "Bodies checked" });
    expect(within(bodies).getByRole("button", { name: "rib" }).closest("tr")?.textContent).toMatch(/Invalid shape, Small edges, Interferences/);
  });

  it("shows a finding in the viewer and takes a row's action", () => {
    const onShow = vi.fn();
    const onAction = vi.fn();
    render(<GeometryCheckPanel topology={found()} labels={new Map()} onShow={onShow} onAction={onAction} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Show" })[0] as HTMLElement);
    // The face it names, not its whole body (M22.38).
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [5], edges: [] });
    fireEvent.click(screen.getByRole("button", { name: "Heal" }));
    expect(onAction).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "heal", options: { fixDegenerated: true, fixSmallEdges: true, fixSmallFaces: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Drop small edges" }));
    expect(onAction).toHaveBeenLastCalledWith(expect.objectContaining({ options: { fixSmallEdges: true } }));
    fireEvent.click(screen.getByRole("button", { name: "Fix interferences" }));
    expect(onAction).toHaveBeenLastCalledWith({ kind: "fixInterferences", label: "Fix interferences" });
    fireEvent.click(screen.getByRole("button", { name: "Body 1" }));
    expect(onShow).toHaveBeenLastCalledWith({ bodies: [1], faces: [], edges: [] });
  });

  it("shows thresholds and notes in Advanced mode only (L2 details)", () => {
    const { unmount } = render(<GeometryCheckPanel topology={found()} labels={new Map()} onShow={() => {}} onAction={() => {}} />);
    expect(screen.getByRole("columnheader", { name: "Threshold" })).toBeTruthy();
    expect(screen.getByText(/0.4 % of the model's diagonal/)).toBeTruthy();
    unmount();
    render(
      <ModeContext.Provider value="simple">
        <GeometryCheckPanel topology={found()} labels={new Map()} onShow={() => {}} onAction={() => {}} />
      </ModeContext.Provider>,
    );
    expect(screen.queryByRole("columnheader", { name: "Threshold" })).toBeNull();
    expect(screen.queryByText(/0.4 % of the model's diagonal/)).toBeNull();
  });

  it("says when new simulations go on a current preparation whose check lets them, and notes faces left out in Simple mode too (M20.22)", () => {
    const onAction = vi.fn();
    const blocked = topology({ check: report({ open_sheet: [item("1 face of the file belongs to no solid.")] }) });
    const { unmount } = render(
      <GeometryCheckPanel topology={blocked} labels={new Map()} current={{ name: "Preparation 2 · Split", shown: "Preparation 1 · As imported", block: null, leavesLoose: false }} onShow={() => {}} onAction={onAction} />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/New simulations are set up on Preparation 2 · Split, the current preparation, whose check finds no error/);
    fireEvent.click(screen.getByRole("button", { name: "Leave the loose faces out" }));
    expect(onAction).toHaveBeenCalledWith({ kind: "leaveLoose", label: "Leave the loose faces out" });
    unmount();
    const clean = report({});
    const checks = clean.checks.map((row) => (row.check === "open_sheet" ? { ...row, note: "1 face of the file belongs to no solid and is left out of the model, as the step Leave loose faces out chose." } : row));
    const left = topology({ check: { ...clean, checks: checks as typeof clean.checks } });
    render(<GeometryCheckPanel topology={left} labels={new Map()} onShow={() => {}} onAction={() => {}} />);
    expect(screen.getByText(/is left out of the model, as the step Leave loose faces out chose/)).toBeTruthy();
  });

  it("turns the loose faces of the model as imported into a note once the current preparation leaves them out (M20.22)", () => {
    const current = { name: "Preparation 2 · Leave loose faces out", shown: "Preparation 1 · As imported", block: null, leavesLoose: true };
    const loose = topology({ check: report({ open_sheet: [item("1 face of the file belongs to no solid.")] }) });
    const { unmount } = render(<GeometryCheckPanel topology={loose} labels={new Map()} current={current} onShow={() => {}} onAction={() => {}} />);
    const row = document.querySelector('[data-check="open_sheet"]') as HTMLElement;
    expect(row.textContent).not.toMatch(/blocks a simulation/);
    expect(screen.queryByRole("button", { name: "Leave the loose faces out" })).toBeNull();
    expect(screen.getByText("The file's loose face is left out by Preparation 2 · Leave loose faces out, the current preparation.")).toBeTruthy();
    unmount();
    // A body's own open shell is not a loose face: it still stops a simulation, with its own actions.
    const both = topology({
      check: report({ open_sheet: [item("1 face of the file belongs to no solid."), item("Body 1's shell is open.", { bodies: [1] })] }),
    });
    render(<GeometryCheckPanel topology={both} labels={new Map()} current={current} onShow={() => {}} onAction={() => {}} />);
    const still = document.querySelector('[data-check="open_sheet"]') as HTMLElement;
    expect(still.textContent).toMatch(/blocks a simulation/);
    expect(screen.getByText("Body 1's shell is open.")).toBeTruthy();
    expect(screen.queryByText("1 face of the file belongs to no solid.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Leave the loose faces out" })).toBeNull();
  });

  it("says a clean model can take a simulation", () => {
    render(<GeometryCheckPanel topology={topology()} labels={new Map()} onShow={() => {}} onAction={() => {}} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/No error: a simulation can be set up/)).toBeTruthy();
  });
});

describe("the block where a simulation is started", () => {
  it("greys Start setup with the reason", () => {
    render(
      <SimulationTree
        projectName="P"
        geometries={[geometry()]}
        geometry={geometry()}
        simulations={[]}
        openSimulationId={null}
        setup={{ kind: "absent", topology: topology() }}
        statuses={new Map()}
        selected="geometry"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        startBlock="The geometry check found an error."
        starting={false}
      />,
    );
    expect((screen.getByRole("button", { name: "Start setup" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("The geometry check found an error.");
  });

  it("greys Create simulation for a geometry whose check stops it", async () => {
    const newOn = vi.fn(async (id: string) => ({ block: id === "g2" ? "The geometry check found an error." : null }));
    render(
      <SimulationsPanel
        simulations={[]}
        geometries={[geometry(), geometry({ id: "g2", name: "broken.step" })]}
        shownGeometryId="g2"
        newOn={newOn}
        onOpen={() => {}}
        onCreated={() => {}}
        onSignedOut={() => {}}
      />,
    );
    expect((await screen.findByRole("alert")).textContent).toBe("The geometry check found an error.");
    const create = screen.getByRole("button", { name: "Create simulation" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "g1" } });
    await vi.waitFor(() => expect(create.disabled).toBe(false));
    expect(newOn).toHaveBeenCalledWith("g1");
  });
});

describe("the question where a simulation is started (M22.38)", () => {
  it("leaves Start setup on, with a word that it asks", () => {
    const onStart = vi.fn();
    render(
      <SimulationTree
        projectName="P"
        geometries={[geometry()]}
        geometry={geometry()}
        simulations={[]}
        openSimulationId={null}
        setup={{ kind: "absent", topology: asking() }}
        statuses={new Map()}
        selected="geometry"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={onStart}
        startAsks
        starting={false}
      />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/found that the part intersects itself/);
    fireEvent.click(screen.getByRole("button", { name: "Start setup" }));
    expect(onStart).toHaveBeenCalled();
  });

  it("asks at Create simulation, and creates nothing until the finding is accepted", async () => {
    const fetching = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ error: "Not here." }), { status: 500 }));
    vi.stubGlobal("fetch", fetching);
    const onShow = vi.fn();
    render(
      <SimulationsPanel
        simulations={[]}
        geometries={[geometry()]}
        shownGeometryId="g1"
        newOn={async () => ({ block: null, ask: simulationAsk(asking()), shown: true })}
        onShowFinding={onShow}
        onOpen={() => {}}
        onCreated={() => {}}
        onSignedOut={() => {}}
      />,
    );
    expect((await screen.findByRole("status")).textContent).toMatch(/found that the part intersects itself/);
    const create = screen.getByRole("button", { name: "Create simulation" });
    fireEvent.click(create);
    const dialog = await screen.findByRole("dialog", { name: "This part intersects itself" });
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Show" })[0] as HTMLElement);
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [], edges: [7, 8], point: [0.01, 0.02, 0.03] });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetching).not.toHaveBeenCalled();
    fireEvent.click(create);
    const again = await screen.findByRole("dialog");
    fireEvent.click(within(again).getByRole("checkbox"));
    fireEvent.click(within(again).getByRole("button", { name: "Go on with this part" }));
    await vi.waitFor(() => expect(fetching).toHaveBeenCalledTimes(1));
    expect(fetching.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the dock's Issues (SPEC 13.1)", () => {
  it("lists every finding, errors first, and shows one", () => {
    const t = topology({
      check: report({
        gaps: [item("A gap of 0.05 mm.", { bodies: [1, 2] })],
        small_edges: [item("Edge 8 is short.", { edges: [8] })],
        open_sheet: [item("2 faces belong to no solid.")],
      }),
    });
    const issues = issuesOf(t);
    expect(issues.map((i) => i.severity)).toEqual(["error", "warning", "info"]);
    const onShow = vi.fn();
    const onOpenCheck = vi.fn();
    render(
      <Dock
        open
        tab="issues"
        onOpenChange={() => {}}
        onTabChange={() => {}}
        messages={[]}
        onGoTo={() => {}}
        log={null}
        issues={issues}
        onShowIssue={onShow}
        onOpenCheck={onOpenCheck}
      />,
    );
    expect(screen.getByRole("tab", { name: "Issues, 3" })).toBeTruthy();
    const table = screen.getByRole("table", { name: "Issues" });
    // The loose face names nothing in the model, so it has no Show.
    expect(within(table).getAllByRole("button", { name: "Show" })).toHaveLength(2);
    fireEvent.click(within(table).getAllByRole("button", { name: "Show" })[0] as HTMLElement);
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [], edges: [8] });
    fireEvent.click(within(table).getAllByRole("button", { name: "Check geometry" })[0] as HTMLElement);
    expect(onOpenCheck).toHaveBeenCalled();
  });
});

describe("healing options (SPEC 3.1)", () => {
  it("are sent with an upload by name, and left out when all are off", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ error: "stop" }), { status: 400 });
      }),
    );
    const file = new File(["ISO-10303-21;"], "a.step");
    await uploadGeometry(file, "p1", { ...NO_HEALING, sewFaces: true, makeSolids: true });
    await uploadGeometry(file, "p1", NO_HEALING);
    expect(calls).toEqual(["/api/geometries?name=a.step&projectId=p1&healing=sewFaces,makeSolids", "/api/geometries?name=a.step&projectId=p1"]);
  });

  it("shows what the import took, with its counts, and chooses those of the next upload", () => {
    const onNext = vi.fn();
    const t = topology({
      healing: { options: { ...NO_HEALING, fixSmallEdges: true }, before: { bodies: 2, faces: 7, edges: 4 }, after: { bodies: 2, faces: 6, edges: 3 } },
    });
    render(<HealingOptionsPanel topology={t} next={NO_HEALING} onNextChange={onNext} onUpload={() => {}} onReimport={() => {}} />);
    const facts = screen.getByRole("region", { name: "This geometry's import", hidden: true });
    expect(rowLines(facts)).toEqual(["Options: Fix small edges", "Read from the file: 2 bodies, 7 faces, 4 edges", "As imported: 2 bodies, 6 faces, 3 edges"]);
    fireEvent.click(screen.getAllByRole("checkbox", { name: /Sew faces/ })[0] as HTMLElement);
    expect(onNext).toHaveBeenCalledWith({ ...NO_HEALING, sewFaces: true });
  });

  it("make a recipe of one heal step", () => {
    expect(healRecipe({ ...NO_HEALING, fixSmallFaces: true })).toEqual({
      version: 1,
      steps: [{ id: "heal", kind: "heal", ...NO_HEALING, fixSmallFaces: true }],
    });
  });

  it("belong to the Geometry tab", () => {
    for (const item of ["check", "small", "healing", "reimport"]) expect(placeOf(item, null, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
  });
});

describe("Re-import with options (SPEC 3.8: a new preparation)", () => {
  const job = (status: "succeeded" | "queued", over: Record<string, unknown> = {}) => ({
    job: {
      id: "j1",
      type: "prepare",
      targetId: "g1",
      status,
      stage: null,
      failureCategory: null,
      failureCause: null,
      failureMessage: null,
      createdAt: "2026-12-11T12:00:00.000Z",
      claimedAt: null,
      finishedAt: null,
    },
    preview: true,
    result: null,
    preparationId: null,
    ...over,
  });
  const result = (preview: boolean) => ({
    preview,
    scaling: 1,
    bodies: 2,
    faces: 5,
    edges: 2,
    size: 0.1136,
    bbox: box,
    ...(preview ? {} : { displayTriangles: 40 }),
    steps: [
      {
        id: "heal",
        kind: "heal",
        status: "applied",
        message: "",
        before: { bodies: 2, faces: 6, edges: 3 },
        after: { bodies: 2, faces: 5, edges: 2 },
        removed: { bodies: [], faces: [6], edges: [9] },
        volumeBefore: 1.2e-5,
        volumeAfter: 1.2e-5,
      },
    ],
  });
  const prep = (id: string, number: number, current: boolean) => ({
    id,
    geometryId: "g1",
    number,
    recipe: number === 1 ? null : healRecipe({ ...NO_HEALING, fixSmallEdges: true }),
    jobId: id === "p1" ? "import" : "j2",
    current,
    bodyCount: 2,
    faceCount: number === 1 ? 6 : 5,
    size: 0.1136,
    bbox: box,
    createdAt: "2026-12-11T12:00:00.000Z",
  });

  it("previews, applies, reads the new preparation's check and goes back to the one before", async () => {
    const requests: { key: string; body: unknown }[] = [];
    const routes: Record<string, () => unknown> = {
      "POST /api/geometries/g1/preparations/preview": () => job("succeeded", { result: result(true) }),
      "POST /api/geometries/g1/preparations": () => job("succeeded", { preview: false, result: result(false), preparationId: "p2" }),
      "GET /api/geometries/g1/preparations": () => ({
        preparations: requests.some((r) => r.key === "POST /api/geometries/g1/preparations")
          ? [prep("p1", 1, false), prep("p2", 2, true)]
          : [prep("p1", 1, true)],
        currentPreparationId: null,
      }),
      "GET /api/geometries/g1/preparations/p2/topology": () => topology({ check: report() }),
      "PUT /api/geometries/g1/preparations/current": () => ({ preparations: [prep("p1", 1, true), prep("p2", 2, false)], currentPreparationId: "p1" }),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${String(input)}`;
        requests.push({ key, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
        const route = routes[key];
        if (route === undefined) throw new Error(`Unexpected request ${key}`);
        return new Response(JSON.stringify(route()), { status: key.startsWith("POST") ? 201 : 200 });
      }),
    );
    const onShow = vi.fn();
    render(<ReimportPanel geometryId="g1" topology={topology()} preset={{ fixSmallEdges: true }} onShow={onShow} onSignedOut={() => {}} />);
    // The action's preset is on, over the import's own options.
    expect((screen.getByRole("checkbox", { name: /Fix small edges/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Fix small faces/ }) as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Before2 bodies, 6 faces, 3 edgesAfter2 bodies, 5 faces, 2 edges/);
    expect(rowValue("Would take away or replace", preview)).toBe("0 bodies, 1 face, 1 edgeShow");
    fireEvent.click(within(preview).getByRole("button", { name: "Show" }));
    expect(onShow).toHaveBeenCalledWith({ bodies: [], faces: [6], edges: [9] });
    expect(requests.find((r) => r.key.endsWith("/preview"))?.body).toEqual({ recipe: healRecipe({ ...NO_HEALING, fixSmallEdges: true }) });

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const made = await screen.findByRole("region", { name: "New preparation" });
    await within(made).findByText("Preparation 2 · Heal");
    expect(rowValue("Its check", made)).toBe("nothing found.");
    fireEvent.click(within(made).getByRole("button", { name: "Go back to Preparation 1 · As imported" }));
    expect(await within(made).findByText("Preparation 1 · As imported is current again.")).toBeTruthy();
    expect(requests.find((r) => r.key.startsWith("PUT"))?.body).toEqual({ preparationId: "p1" });
  });

  it("says why a prepare job failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ...job("succeeded"),
            job: { ...job("succeeded").job, status: "failed", failureMessage: "The healing options could not close the model." },
          }),
          { status: 201 },
        ),
      ),
    );
    render(<ReimportPanel geometryId="g1" topology={topology()} preset={{}} onShow={() => {}} onSignedOut={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The healing options could not close the model.");
  });
});
