// SPDX-License-Identifier: AGPL-3.0-or-later
// Preparations in the tree, their history and the mapping report (M20.10b; SPEC 3.8 rules 6 and
// 8, 3.4 rules 3 and 6, 13.1, 13.3, 13.6; ADR-210 reading 2, ADR-233): what a preparation is
// called, the history's rows, the report's three groups and the choice an ambiguous item needs,
// and the "outdated" mark on the simulation's Geometry node and on a mesh of another preparation.

import {
  emptySimulationSpec,
  type GeometryView,
  type MappingItem,
  type MappingReportView,
  type PreparationView,
  type PrepRecipe,
  type SimulationSpec,
  type SimulationView,
  type Topology,
} from "@clearfea/spec";
import { rowValue } from "./rows";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { placeOf } from "../src/commands/workspaces";
import { MappingReportPanel, PreparationPanel, PreparationsPanel } from "../src/geometry/PreparationPanels";
import {
  acceptChoices,
  historyRows,
  itemTarget,
  MESH_OF_ANOTHER_PREPARATION,
  numberedName,
  onAnotherPreparation,
  openReports,
  outdatedNote,
  preparationItem,
  preparationName,
  preparationOf,
  reportGroups,
  showsPreparations,
  stepLines,
  unanswered,
} from "../src/geometry/preparations";
import { OUTDATED_DESCRIPTION, SimulationTree } from "../src/layout/SimulationTree";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const T0 = "2026-12-12T08:00:00.000Z";

/** A recipe of steps by kind; the steps' own fields do not matter to the names. */
const recipe = (...kinds: string[]): PrepRecipe =>
  ({ version: 1, steps: kinds.map((kind, i) => ({ id: kind === "import-heal" ? "import-healing" : `s${i}`, kind: kind === "import-heal" ? "heal" : kind })) }) as unknown as PrepRecipe;

const preparation = (over: Partial<PreparationView> = {}): PreparationView => ({
  id: "p1",
  geometryId: "g1",
  number: 1,
  recipe: null,
  jobId: null,
  current: false,
  bodyCount: 2,
  faceCount: 12,
  size: 0.1,
  bbox: null,
  createdAt: T0,
  ...over,
});

const first = preparation({ current: false });
const second = preparation({ id: "p2", number: 2, recipe: recipe("split"), jobId: "j2", current: true, bodyCount: 3, faceCount: 14 });

const topology = (): Topology =>
  ({
    version: 1,
    size: 0.1,
    bbox: [0, 0, 0, 0.1, 0.1, 0.1],
    bodies: [
      { tag: 1, name: "left", volume: 1e-6, faces: [1, 2] },
      { tag: 2, name: "right", volume: 1e-6, faces: [3, 4] },
    ],
    faces: [1, 2, 3, 4].map((tag) => ({ tag, body: tag <= 2 ? 1 : 2, type: "plane", area: 1e-4, bbox: [0, 0, 0, 0.01, 0.01, 0.01] })),
  }) as unknown as Topology;

const spec = emptySimulationSpec("g1", topology());

const simulation = (over: Partial<SimulationView> = {}): SimulationView => ({
  id: "s1",
  name: "Bracket",
  geometryId: "g1",
  spec,
  createdAt: T0,
  updatedAt: T0,
  preparationId: "p1",
  ...over,
});

const item = (over: Partial<MappingItem>): MappingItem => ({
  key: "load:l1:faces:3",
  kind: "load",
  itemId: "l1",
  name: "Pressure 1",
  meshId: null,
  entity: "face",
  tag: 3,
  status: "matched",
  by: "tag",
  tags: [3],
  candidates: [],
  ...over,
});

const ambiguous = item({ key: "support:f1:faces:2", kind: "support", itemId: "f1", name: "Fixed 1", tag: 2, status: "ambiguous", by: null, tags: [], candidates: [2, 5] });
const unmatched = item({ key: "load:l2:faces:4", itemId: "l2", name: "Force 1", tag: 4, status: "unmatched", by: null, tags: [] });
const matched = item({});

const report = (over: Partial<MappingReportView> = {}): MappingReportView => ({
  id: "r1",
  simulationId: "s1",
  geometryId: "g1",
  fromPreparationId: "p1",
  toPreparationId: "p2",
  status: "open",
  basis: T0,
  counts: { matched: 1, ambiguous: 1, unmatched: 1 },
  items: [matched, ambiguous, unmatched],
  createdAt: T0,
  decidedAt: null,
  ...over,
});

describe("a preparation's name (ADR-210 reading 2)", () => {
  it("is its number with its last step beside it, and the first reads As imported", () => {
    expect(numberedName(first)).toBe("Preparation 1 · As imported");
    expect(numberedName(second)).toBe("Preparation 2 · Split by plane");
    expect(numberedName(preparation({ number: 3, recipe: recipe("split", "imprint", "suppress_body") }))).toBe("Preparation 3 · Suppress body");
    // A first preparation whose import took healing options has the import's heal as its one step.
    expect(numberedName(preparation({ recipe: recipe("import-heal") }))).toBe("Preparation 1 · Heal");
  });

  it("is the name F2 gave it, and its number again when the name is taken away", () => {
    expect(preparationName({ ...second, name: "Halved" })).toBe("Halved");
    expect(preparationName({ ...second, name: "  " })).toBe("Preparation 2 · Split by plane");
    expect(preparationName({ ...second, name: null })).toBe("Preparation 2 · Split by plane");
  });

  it("lists its steps, the import's own healing said as such", () => {
    expect(stepLines(first)).toEqual(["As imported: the model as the import read it"]);
    expect(stepLines(preparation({ recipe: recipe("import-heal", "split", "share_topology") }))).toEqual([
      "1. Heal, with the import's healing options",
      "2. Split by plane",
      "3. Share topology",
    ]);
  });

  it("names the tree's row of a preparation apart from every spec id, and the row opens in Prepare", () => {
    expect(preparationItem("p2")).toBe("preparation:p2");
    expect(preparationOf("preparation:p2")).toBe("p2");
    expect(preparationOf("load-1")).toBeNull();
    expect(placeOf(preparationItem("p2"), spec, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
    expect(placeOf("preparations", spec, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
    expect(placeOf("mapping", spec, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
  });
});

describe("the history (SPEC 3.8 rule 8)", () => {
  it("lists each preparation first to last with its steps, its counts and the simulations on it", () => {
    const rows = historyRows(
      [second, { ...first, name: "Raw" }],
      [simulation(), simulation({ id: "s2", name: "Old", preparationId: null }), simulation({ id: "s3", name: "Cut", preparationId: "p2" }), simulation({ id: "s4", name: "Other", geometryId: "g2", preparationId: "x" })],
    );
    expect(rows.map((r) => [r.number, r.name, r.numbered, r.renamed, r.current, r.simulations])).toEqual([
      // A simulation from before preparations names none: it is on the first.
      [1, "Raw", "Preparation 1 · As imported", true, false, ["Bracket", "Old"]],
      [2, "Preparation 2 · Split by plane", "Preparation 2 · Split by plane", false, true, ["Cut"]],
    ]);
  });

  it("is in the tree once there is more than the first (SPEC 3.8 rule 1)", () => {
    expect(showsPreparations([first])).toBe(false);
    expect(showsPreparations([first, second])).toBe(true);
  });

  it("opens a preparation and goes back to one that is not current", () => {
    const onOpen = vi.fn();
    const onMakeCurrent = vi.fn();
    render(
      <PreparationsPanel
        geometryName="bracket.step"
        rows={historyRows([first, second], [simulation()])}
        busy={false}
        onOpen={onOpen}
        onMakeCurrent={onMakeCurrent}
      />,
    );
    const rows = document.querySelectorAll<HTMLElement>("[data-preparation]");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toMatch(/As imported: the model as the import read it.*2 bodies, 12 faces; set up on it: Bracket/);
    expect(rows[1]?.textContent).toMatch(/Preparation 2 · Split by planecurrent1\. Split by plane3 bodies, 14 faces; no simulation set up on it/);
    // The current one has no way back to itself.
    expect(within(rows[1] as HTMLElement).queryByRole("button", { name: /Go back/ })).toBeNull();
    fireEvent.click(within(rows[0] as HTMLElement).getByRole("button", { name: "Go back to Preparation 1 · As imported" }));
    expect(onMakeCurrent).toHaveBeenCalledWith("p1");
    fireEvent.click(screen.getByRole("button", { name: "Preparation 2 · Split by plane" }));
    expect(onOpen).toHaveBeenCalledWith("p2");
  });

  it("renames a preparation with Enter, and an empty name calls it by its number again", () => {
    const onRename = vi.fn();
    const [row] = historyRows([second], []);
    const { rerender } = render(
      <PreparationPanel row={row as NonNullable<typeof row>} busy={false} review={null} onRename={onRename} onMakeCurrent={() => {}} onHistory={() => {}} />,
    );
    const field = screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    expect(field.dataset.rename).toBe("");
    expect(field.placeholder).toBe("Preparation 2 · Split by plane");
    fireEvent.change(field, { target: { value: "  Halved " } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect(onRename).toHaveBeenLastCalledWith("Halved");

    const [named] = historyRows([{ ...second, name: "Halved" }], []);
    rerender(
      <PreparationPanel row={named as NonNullable<typeof named>} busy={false} review={null} onRename={onRename} onMakeCurrent={() => {}} onHistory={() => {}} />,
    );
    expect(screen.getByRole("heading", { name: "Halved" })).toBeTruthy();
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect(onRename).toHaveBeenLastCalledWith(null);
  });

  it("offers the open simulation's report to the preparation", () => {
    const onOpen = vi.fn();
    const [row] = historyRows([second], []);
    render(
      <PreparationPanel
        row={row as NonNullable<typeof row>}
        busy={false}
        review={{ simulation: "Bracket", onOpen }}
        onRename={() => {}}
        onMakeCurrent={() => {}}
        onHistory={() => {}}
      />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/Bracket is set up on an older preparation/);
    fireEvent.click(screen.getByRole("button", { name: "Open the mapping report" }));
    expect(onOpen).toHaveBeenCalled();
  });
});

describe("the mapping report (SPEC 3.4 rule 3, 3.8 rule 6)", () => {
  it("puts the items in three groups, what needs a click first", () => {
    const groups = reportGroups([matched, ambiguous, unmatched]);
    expect(Object.keys(groups)).toEqual(["ambiguous", "unmatched", "matched"]);
    expect(groups.ambiguous).toEqual([ambiguous]);
    expect(groups.unmatched).toEqual([unmatched]);
    expect(groups.matched).toEqual([matched]);
  });

  it("waits for a choice on every ambiguous item, and sends one for each and none for any other", () => {
    expect(unanswered([matched, ambiguous], new Map())).toEqual([ambiguous]);
    expect(unanswered([matched, ambiguous], new Map([[ambiguous.key, null]]))).toEqual([]);
    expect(acceptChoices([matched, ambiguous, unmatched], new Map([[ambiguous.key, 5]]))).toEqual([{ key: ambiguous.key, tag: 5 }]);
    expect(acceptChoices([ambiguous], new Map([[ambiguous.key, null]]))).toEqual([{ key: ambiguous.key, tag: null }]);
  });

  it("shows where an item is or may go on the new preparation, a body by its faces", () => {
    expect(itemTarget(matched, null)).toEqual({ faces: [3], edges: [] });
    expect(itemTarget(ambiguous, null)).toEqual({ faces: [2, 5], edges: [] });
    expect(itemTarget(ambiguous, null, 5)).toEqual({ faces: [5], edges: [] });
    expect(itemTarget(item({ entity: "edge", tags: [7] }), null)).toEqual({ faces: [], edges: [7] });
    expect(itemTarget(item({ kind: "body", entity: "body", tag: 2, tags: [2] }), topology())).toEqual({ faces: [3, 4], edges: [] });
  });

  function stubReport(answer = report()) {
    const requests: { key: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${String(input)}`;
        requests.push({ key, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
        const routes: Record<string, () => unknown> = {
          "GET /api/simulations/s1/mappings/r1": () => ({ report: answer }),
          "GET /api/geometries/g1/preparations/p2/topology": topology,
          "POST /api/simulations/s1/mappings/r1/accept": () => ({
            report: { ...answer, status: "accepted", decidedAt: T0 },
            simulation: simulation({ preparationId: "p2" }),
          }),
          "POST /api/simulations/s1/mappings/r1/keep": () => ({ report: { ...answer, status: "kept", decidedAt: T0 } }),
        };
        const route = routes[key];
        if (route === undefined) throw new Error(`Unexpected request ${key}`);
        return new Response(JSON.stringify(route()), { status: 200 });
      }),
    );
    return requests;
  }

  function dialog(over: Partial<Parameters<typeof MappingReportPanel>[0]> = {}) {
    return render(
      <MappingReportPanel
        simulationId="s1"
        simulationName="Bracket"
        spec={spec}
        geometryId="g1"
        summary={report({ items: [] })}
        fromName="Preparation 1 · As imported"
        toName="Preparation 2 · Split by plane"
        onHighlight={() => {}}
        onAccepted={() => {}}
        onKept={() => {}}
        onLater={() => {}}
        onSignedOut={() => {}}
        {...over}
      />,
    );
  }

  it("names a body as the tree does, its number of before beside it, and by its number where it has no name (M22.36)", async () => {
    const body = (tag: number, over: Partial<MappingItem> = {}) =>
      item({ key: `body:${tag}`, kind: "body", itemId: String(tag), name: `Body ${tag}`, entity: "body", tag, tags: [tag], ...over });
    stubReport(report({ items: [body(1, { status: "unmatched", by: null, tags: [] }), body(2), body(9)] }));
    dialog({ labels: new Map([[1, "Ball 001"], [2, "Inner ring"]]) });
    await screen.findByText("Ball 001");
    const lines = [...document.querySelectorAll("[data-item]")].map((li) => li.querySelector("strong")?.parentElement?.textContent);
    expect(lines).toEqual(["Ball 001 · was body 1", "Inner ring · was body 2", "Body 9 · was body 9"]);
  });

  it("lists the places and sizes a scale moves, as they were and become, and what it keeps; nothing when the model is not scaled (M20.55)", async () => {
    stubReport();
    const remote = {
      ...spec,
      supports: [...spec.supports, { id: "moved-1", type: "displacement", name: "Pulled end", faces: [2], x: { value: 0.1, unit: "mm" }, y: "free", z: "free" }],
      loads: [
        {
          id: "remote-1",
          type: "remote",
          name: "Arm",
          faces: [3],
          point: { x: { value: 254, unit: "mm" }, y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } },
          force: { x: null, y: null, z: null },
          moment: { x: null, y: null, z: null },
        },
      ],
      mesh: { ...spec.mesh, size: { value: 25.4, unit: "mm" } },
    } as unknown as SimulationSpec;
    dialog({ spec: remote, scale: 1 / 25.4 });
    const box = await screen.findByRole("dialog", { name: "Mapping report" });
    const note = within(box).getByRole("note", { name: "The model is scaled" });
    expect(note.textContent).toMatch(/Preparation 2 · Split by plane scales the model by 0.0393701 against Preparation 1 · As imported\./);
    expect(note.textContent).toMatch(/Accepting scales what this setup gives on the model with it:/);
    const lines = (name: string) => [...within(note).getByRole("region", { name }).querySelectorAll("li")].map((li) => li.textContent);
    expect(lines("Places scaled")).toEqual(["Arm: its point, (254, 0, 0) mm becomes (10, 0, 0) mm"]);
    expect(lines("Sizes scaled")).toEqual(["Mesh 1: its element size, 25.4 mm becomes 1 mm"]);
    expect(lines("Kept as typed")).toEqual(["Pulled end: its displacement, x 0.1 mm, y free, z free"]);
    expect(note.textContent).toMatch(/Pressures, forces, moments, loads per length, accelerations, temperatures and materials keep their values/);
    cleanup();
    stubReport();
    dialog({ spec: remote });
    await screen.findByRole("dialog", { name: "Mapping report" });
    expect(screen.queryByRole("note", { name: "The model is scaled" })).toBeNull();
  });

  it("says when a scaled setup gives nothing in lengths, and that bonds found again become the new preparation's", async () => {
    stubReport();
    const plain = { ...spec, mesh: { ...spec.mesh, size: null, local: [] }, bondDetection: { tolerance: { value: 0.1, unit: "mm" }, preparationId: "p1", redetected: true } } as unknown as SimulationSpec;
    dialog({ spec: plain, scale: 25.4 });
    const note = await screen.findByRole("note", { name: "The model is scaled" });
    expect(note.textContent).toMatch(/This setup gives no place or size on the model in lengths\./);
    expect(within(note).queryByRole("region", { name: "Kept as typed" })).toBeNull();
    expect(note.textContent).toMatch(/The bonds you found with Re-detect become Preparation 2 · Split by plane's own candidates/);
  });

  it("shows the three groups, needs a click on the ambiguous item, then accepts with its choice", async () => {
    const requests = stubReport();
    const onHighlight = vi.fn();
    const onAccepted = vi.fn();
    dialog({ onHighlight, onAccepted });
    const box = await screen.findByRole("dialog", { name: "Mapping report" });
    expect((await within(box).findByText("1 ambiguous, 1 unmatched, 1 matched")).getAttribute("role")).toBe("status");
    expect([...box.querySelectorAll<HTMLElement>("[data-group]")].map((g) => g.dataset.group)).toEqual(["ambiguous", "unmatched", "matched"]);
    const groupOf = (name: string) => box.querySelector(`[data-group="${name}"]`) as HTMLElement;
    expect(groupOf("ambiguous").textContent).toMatch(/Support Fixed 1 · was face 2/);
    expect(groupOf("unmatched").textContent).toMatch(/Load Force 1 · was face 4.*Left out: not found in the new preparation\./);
    expect(groupOf("matched").textContent).toMatch(/Load Pressure 1 · was face 3.*now face 3, unchanged\./);

    const accept = within(box).getByRole("button", { name: "Accept and move the simulation" }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    expect(within(box).getByText("One ambiguous item needs a choice before you can accept.")).toBeTruthy();

    // A matched item is shown on the new preparation; choosing a candidate shows that one.
    fireEvent.click(within(groupOf("matched")).getByRole("button", { name: "Show" }));
    expect(onHighlight).toHaveBeenLastCalledWith({ faces: [3], edges: [] });
    fireEvent.click(within(groupOf("ambiguous")).getByRole("radio", { name: "face 5" }));
    expect(onHighlight).toHaveBeenLastCalledWith({ faces: [5], edges: [] });
    expect(accept.disabled).toBe(false);
    fireEvent.click(accept);
    await vi.waitFor(() => expect(onAccepted).toHaveBeenCalled());
    expect(onAccepted.mock.calls[0]?.[0].simulation.preparationId).toBe("p2");
    expect(requests.find((r) => r.key.endsWith("/accept"))?.body).toEqual({ basis: T0, choices: [{ key: ambiguous.key, tag: 5 }] });
  });

  it("keeps the simulation where it is, and decides later without a request", async () => {
    const requests = stubReport();
    const onKept = vi.fn();
    const onLater = vi.fn();
    dialog({ onKept, onLater });
    const box = await screen.findByRole("dialog", { name: "Mapping report" });
    await within(box).findByText("1 ambiguous, 1 unmatched, 1 matched");
    fireEvent.click(within(box).getByRole("button", { name: "Decide later" }));
    expect(onLater).toHaveBeenCalled();
    expect(requests.some((r) => r.key.startsWith("POST"))).toBe(false);
    fireEvent.click(within(box).getByRole("button", { name: "Keep it where it is" }));
    await vi.waitFor(() => expect(onKept).toHaveBeenCalled());
    expect(requests.find((r) => r.key.endsWith("/keep"))?.body).toEqual({});
  });

  it("shows the step whose apply opened it on top, and goes back to the preparation before (M20.28)", async () => {
    const requests = stubReport();
    const onGoBack = vi.fn(async () => ({ kind: "ok", value: {} }) as const);
    const onWentBack = vi.fn();
    const onKept = vi.fn();
    const step = {
      id: "split-1",
      kind: "split" as const,
      status: "applied" as const,
      before: { bodies: 1, faces: 6, edges: 12 },
      after: { bodies: 2, faces: 11, edges: 20 },
      removed: { bodies: [1], faces: [1, 2], edges: [] },
    };
    const result = { preview: false, bodies: 2, faces: 11, edges: 20, size: 0.05, bbox: [0, 0, 0, 0.04, 0.02, 0.01], scaling: 1, displayTriangles: 40, steps: [step] };
    dialog({
      onKept,
      applied: { result: result as never, imported: { bodies: 1, faces: 6, edges: 12 }, before: "Preparation 1 · As imported", onGoBack, onWentBack },
    });
    const box = await screen.findByRole("dialog", { name: "Mapping report" });
    await within(box).findByText("1 ambiguous, 1 unmatched, 1 matched");
    // The step's own counts, before the report's items; what it took away has no Show, since its
    // tags are the model's before it and the viewer shows the new preparation.
    const outcome = within(box).getByRole("region", { name: "Applied" });
    expect(outcome.textContent).toMatch(/Before1 body, 6 faces, 12 edgesAfter2 bodies, 11 faces, 20 edges/);
    expect(rowValue("Took away or replaced", outcome)).toBe("1 body, 2 faces, 0 edges");
    expect(within(outcome).queryByRole("button", { name: "Show" })).toBeNull();
    expect(box.textContent).toMatch(/Go back makes Preparation 1 · As imported current again and keeps Bracket on Preparation 1 · As imported\./);

    fireEvent.click(within(box).getByRole("button", { name: "Go back to Preparation 1 · As imported" }));
    await vi.waitFor(() => expect(onWentBack).toHaveBeenCalled());
    // Made current first, then the report kept: the simulation stays where it is.
    expect(onGoBack).toHaveBeenCalledTimes(1);
    expect(requests.find((r) => r.key.endsWith("/keep"))?.body).toEqual({});
    expect(onKept).not.toHaveBeenCalled();
  });

  it("keeps the report open when the preparation before cannot be made current again (M20.28)", async () => {
    const requests = stubReport();
    const onWentBack = vi.fn();
    dialog({
      applied: {
        result: null,
        imported: { bodies: 1, faces: 6, edges: 12 },
        before: "Preparation 1 · As imported",
        onGoBack: async () => ({ kind: "error", problem: "That preparation is not of this geometry." }) as const,
        onWentBack,
      },
    });
    const box = await screen.findByRole("dialog", { name: "Mapping report" });
    await within(box).findByText("1 ambiguous, 1 unmatched, 1 matched");
    expect(within(box).queryByRole("region", { name: "Applied" })).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: "Go back to Preparation 1 · As imported" }));
    expect((await within(box).findByRole("alert")).textContent).toBe("That preparation is not of this geometry.");
    expect(onWentBack).not.toHaveBeenCalled();
    expect(requests.some((r) => r.key.startsWith("POST"))).toBe(false);
  });

  it("shows no step and no way back when no step opened it", async () => {
    stubReport();
    dialog();
    const box = await screen.findByRole("dialog", { name: "Mapping report" });
    await within(box).findByText("1 ambiguous, 1 unmatched, 1 matched");
    expect(within(box).queryByRole("region", { name: "Applied" })).toBeNull();
    expect(within(box).queryByRole("button", { name: /^Go back/ })).toBeNull();
  });

  it("says what a saved selection scopes, which follows it", async () => {
    const scoped = {
      ...spec,
      selections: [{ id: "selection-1", name: "Bolt faces", entity: "faces" as const, tags: [3], origin: "manual" as const }],
      loads: [{ id: "load-1", type: "pressure", name: "Bolt pressure", faces: [3], selection: "selection-1", value: 1e5 }],
    } as unknown as typeof spec;
    stubReport(report({ items: [item({ key: "selection:selection-1:faces:3", kind: "selection", itemId: "selection-1", name: "Bolt faces" })], counts: { matched: 1, ambiguous: 0, unmatched: 0 } }));
    dialog({ spec: scoped });
    const box = await screen.findByRole("dialog", { name: "Mapping report" });
    expect((await within(box).findByText(/Scopes/)).textContent).toBe("Scopes Bolt pressure, which follow it.");
  });
});

describe("the outdated mark (SPEC 3.4 rule 6, 13.6)", () => {
  it("is on while a newer preparation's report from the simulation's preparation is open", () => {
    const reports = [report({ id: "r2", toPreparationId: "p3" }), report({ status: "kept" }), report({ id: "r0", fromPreparationId: "p0" })];
    const open = openReports(reports, { preparationId: "p1" });
    expect(open.map((r) => r.id)).toEqual(["r2"]);
    expect(openReports(reports, null)).toEqual([]);
    expect(outdatedNote(open, [first, second, preparation({ id: "p3", number: 3, recipe: recipe("imprint") })])).toBe(
      "Outdated: Preparation 3 · Imprint is newer than the preparation this simulation is set up on. Open its mapping report to move the simulation there, or keep it where it is.",
    );
    expect(outdatedNote([], [first])).toBeNull();
  });

  it("marks a mesh made on another preparation, either side naming none being the first", () => {
    expect(onAnotherPreparation("p1", "p2", "p1")).toBe(true);
    expect(onAnotherPreparation(null, "p2", "p1")).toBe(true);
    expect(onAnotherPreparation(null, "p1", "p1")).toBe(false);
    expect(onAnotherPreparation("p1", null, "p1")).toBe(false);
    expect(onAnotherPreparation("p2", "p2", null)).toBe(false);
    // A server that names no mesh's preparation: nothing can be told.
    expect(onAnotherPreparation(undefined, "p2", "p1")).toBe(false);
    expect(MESH_OF_ANOTHER_PREPARATION).toMatch(/Generate the mesh again\.$/);
  });

  const geometry: GeometryView = {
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
    createdAt: T0,
  } as unknown as GeometryView;

  it("lists the preparations under their geometry and marks the simulation and its Geometry node outdated", () => {
    const onSelect = vi.fn();
    const why = outdatedNote([report()], [first, second]) ?? "";
    render(
      <SimulationTree
        projectName="P"
        geometries={[geometry]}
        geometry={geometry}
        simulations={[simulation()]}
        openSimulationId="s1"
        setup={{ kind: "open", id: "s1", spec, topology: topology(), preparationId: "p1" }}
        statuses={new Map()}
        selected="geometry"
        onSelect={onSelect}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
        preparations={[
          { item: preparationItem("p1"), label: "Preparation 1 · As imported", current: false },
          { item: preparationItem("p2"), label: "Preparation 2 · Split by plane", current: true },
        ]}
        outdated={new Map([["bodies", why]])}
      />,
    );
    const current = screen.getByRole("button", { name: "Preparation 2 · Split by plane (current)" });
    fireEvent.click(current);
    expect(onSelect).toHaveBeenCalledWith("preparation:p2");
    expect(screen.getByRole("button", { name: "Preparation 1 · As imported" })).toBeTruthy();
    const marked = [...document.querySelectorAll<HTMLElement>("[data-outdated]")];
    // The simulation's row and its Geometry node.
    expect(marked.map((row) => row.getAttribute("aria-label")?.split(",")[0])).toEqual(["Bracket", "Geometry"]);
    for (const row of marked) {
      expect(row.getAttribute("aria-description")).toBe(OUTDATED_DESCRIPTION);
      expect(row.title.startsWith(why)).toBe(true);
    }
  });

  it("says a mesh's outdated note once, though its mark says the same", () => {
    render(
      <SimulationTree
        projectName="P"
        geometries={[geometry]}
        geometry={geometry}
        simulations={[simulation()]}
        openSimulationId="s1"
        setup={{ kind: "open", id: "s1", spec, topology: topology(), preparationId: "p2" }}
        statuses={new Map([["mesh-1", { mark: "incomplete", notes: [MESH_OF_ANOTHER_PREPARATION] }]])}
        selected="geometry"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
        outdated={new Map([["mesh-1", MESH_OF_ANOTHER_PREPARATION]])}
      />,
    );
    const row = document.querySelector<HTMLElement>("[data-outdated]");
    expect(row?.title).toBe(MESH_OF_ANOTHER_PREPARATION);
  });
});
