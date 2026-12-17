// SPDX-License-Identifier: AGPL-3.0-or-later
// Split by plane, Imprint and Suppress body (M20.10c; SPEC 3.3, 3.8 rules 2 to 4, 13.3, 13.6): the
// step each panel builds on the preparation the viewer draws, the refusals said before a job is
// queued, each panel's preview and apply through M20.3c's routes, the plane the viewer is given,
// and a suppressed body's row with the suppressed mark, which no mesh or run holds.

import { emptySimulationSpec, type PreparationView, type BoundingBox, type PrepRecipe, type RecipeTarget, type Topology, type TopologyBody, type TopologyFace } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeContext } from "../src/commands/modes";
import { placeOf } from "../src/commands/workspaces";
import {
  bodyBox,
  canPrepare,
  IMPRINT_TOLERANCE,
  imprintProblem,
  imprintStep,
  NO_FINGERPRINTS,
  nextStepId,
  planeCrosses,
  planeOf,
  preparationWithSteps,
  recipeWith,
  recipeWithout,
  splitProblem,
  splitStep,
  suppressedBodies,
  suppressedLabel,
  suppressedItem,
  suppressedOf,
  type SuppressedBody,
  suppressProblem,
  suppressStep,
} from "../src/geometry/prepSteps";
import { ImprintPanel, LeaveLooseFacesPanel, SplitPanel, SuppressedBodyPanel, SuppressPanel } from "../src/geometry/StepPanels";
import { SimulationTree } from "../src/layout/SimulationTree";
import { SUPPRESSED_NOTE } from "../src/setup/spec";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Two blocks side by side, touching over x = 100 mm: a 100 × 50 × 10 mm plate (body 1, faces 1 to
// 6) and a 40 × 50 × 10 mm block (body 2, faces 7 to 12). Metres, as topology.json holds them.
const PLATE: BoundingBox = [0, 0, 0, 0.1, 0.05, 0.01];
const BLOCK: BoundingBox = [0.1, 0, 0, 0.14, 0.05, 0.01];
const face = (tag: number, body: number, bbox: BoundingBox): TopologyFace => ({
  tag,
  type: "plane",
  gmshType: "Plane",
  area: 1e-4,
  centroid: [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2],
  bbox,
  bodies: [body],
});
const facesOf = (first: number, body: number, box: BoundingBox) => [0, 1, 2, 3, 4, 5].map((k) => face(first + k, body, box));

function topology(over: Partial<Topology> = {}): Topology {
  return {
    version: 1,
    size: Math.hypot(0.14, 0.05, 0.01),
    bbox: [0, 0, 0, 0.14, 0.05, 0.01],
    unit: { declared: null, detectedUnit: "mm", problem: null, readingFactor: 0.001 },
    scaling: 1,
    software: { gmsh: "4.13.1", occt: "7.8.1" },
    bodies: [
      {
        tag: 1,
        name: "plate",
        volume: 5e-5,
        faces: [1, 2, 3, 4, 5, 6],
        fingerprint: { centre: [0.05, 0.025, 0.005], size: 5e-5, type: "solid", neighbours: [2] },
      },
      {
        tag: 2,
        name: "block",
        volume: 2e-5,
        faces: [7, 8, 9, 10, 11, 12],
        fingerprint: { centre: [0.12, 0.025, 0.005], size: 2e-5, type: "solid", neighbours: [1] },
      },
    ],
    faces: [...facesOf(1, 1, PLATE), ...facesOf(7, 2, BLOCK)],
    edges: [],
    ...over,
  };
}

const PLATE_BODY = topology().bodies[0] as TopologyBody;
const PLATE_TARGET: RecipeTarget = { tag: 1, fingerprint: { centre: [0.05, 0.025, 0.005], size: 5e-5, type: "solid" } };
const BLOCK_TARGET: RecipeTarget = { tag: 2, fingerprint: { centre: [0.12, 0.025, 0.005], size: 2e-5, type: "solid" } };

function preparation(id: string, number: number, recipe: PrepRecipe | null, current = false): PreparationView {
  return {
    id,
    geometryId: "g1",
    number,
    recipe,
    jobId: `j-${id}`,
    current,
    bodyCount: 2,
    faceCount: 12,
    size: 0.15,
    bbox: [0, 0, 0, 0.14, 0.05, 0.01],
    createdAt: "2026-12-12T10:00:00.000Z",
  };
}

const FIRST = preparation("p1", 1, null, true);
const label = (tag: number) => (tag === 1 ? "plate" : `body ${tag}`);

describe("the step a panel adds (SPEC 3.8 rules 2 and 3)", () => {
  it("is added last to the recipe of the preparation it is chosen on, with an id of its own", () => {
    const suppress = { kind: "suppress_body" as const, bodies: [BLOCK_TARGET] as [RecipeTarget] };
    expect(recipeWith(FIRST, suppress)).toEqual({ version: 1, steps: [{ id: "suppress-body-1", ...suppress }] });
    const healed = preparation("p2", 2, { version: 1, steps: [{ id: "import-healing", kind: "heal", fixDegenerated: true, fixSmallEdges: false, fixSmallFaces: false, sewFaces: false, makeSolids: false }, { id: "suppress-body-1", ...suppress }] });
    const next = recipeWith(healed, { kind: "imprint", bodies: [], tolerance: IMPRINT_TOLERANCE });
    expect(next.steps.map((s) => s.id)).toEqual(["import-healing", "suppress-body-1", "imprint-1"]);
    expect(nextStepId(next.steps, "suppress_body")).toBe("suppress-body-2");
  });

  it("names its bodies by fingerprint in metres, with the tag as a hint", () => {
    const step = suppressStep([2], topology());
    expect(step).toEqual({ kind: "suppress_body", bodies: [BLOCK_TARGET] });
  });

  it("is refused on a geometry imported before the engine, which has no fingerprints", () => {
    const old = topology({ bodies: topology().bodies.map(({ fingerprint: _, ...body }) => body) });
    expect(canPrepare(old)).toBe(false);
    expect(suppressProblem([2], old)).toBe(NO_FINGERPRINTS);
    expect(imprintProblem([], IMPRINT_TOLERANCE, old)).toBe(NO_FINGERPRINTS);
    expect(splitProblem({ body: 1, point: [0.05, 0, 0], normal: [1, 0, 0], keep: "both" }, old, label)).toBe(NO_FINGERPRINTS);
    expect(suppressStep([2], old)).toBeNull();
  });
});

describe("Split by plane (SPEC 3.3: position and normal, keep one or both sides)", () => {
  const choice = { body: 1, point: [0.05, 0.025, 0.005], normal: [1, 0, 0], keep: "both" as const };

  it("cuts the body's box only where the plane leaves some of it on each side", () => {
    const box = bodyBox(topology(), PLATE_BODY);
    expect(box).toEqual(PLATE);
    expect(planeCrosses(PLATE, [0.05, 0, 0], [1, 0, 0])).toBe(true);
    // On the plate's end face, and past it: nothing on one side.
    expect(planeCrosses(PLATE, [0.1, 0, 0], [1, 0, 0])).toBe(false);
    expect(planeCrosses(PLATE, [0.12, 0, 0], [1, 0, 0])).toBe(false);
    // A sloping plane through a corner region still cuts: x + y = 0.02 m.
    expect(planeCrosses(PLATE, [0.01, 0.01, 0], [1, 1, 0])).toBe(true);
  });

  it("says what is missing or wrong before anything is queued", () => {
    const t = topology();
    expect(splitProblem({ ...choice, body: null }, t, label)).toBe("Choose the body to split.");
    expect(splitProblem({ ...choice, point: [0.05, null, 0.005] }, t, label)).toBe("Enter the plane's position: x, y and z.");
    expect(splitProblem({ ...choice, normal: [0, 0, 0] }, t, label)).toMatch(/^Enter a normal that is not zero/);
    expect(splitProblem({ ...choice, point: [0.12, 0.025, 0.005] }, t, label)).toBe(
      "The plane does not cut plate: move its position inside the body.",
    );
    expect(splitProblem(choice, t, label)).toBeNull();
  });

  it("makes the split step with the plane in metres and the side kept", () => {
    expect(splitStep({ ...choice, keep: "positive" }, topology())).toEqual({
      kind: "split",
      body: PLATE_TARGET,
      point: [0.05, 0.025, 0.005],
      normal: [1, 0, 0],
      keep: "positive",
    });
    expect(splitStep({ ...choice, normal: [0, 0, 0] }, topology())).toBeNull();
  });

  it("gives the viewer the plane's unit normal and its distance from the origin", () => {
    expect(planeOf([0.05, 0.025, 0.005], [2, 0, 0])).toEqual({ normal: [1, 0, 0], offset: 0.05 });
    const sloped = planeOf([0.01, 0.01, 0], [1, 1, 0]);
    expect(sloped?.normal[0]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(sloped?.offset).toBeCloseTo(0.02 * Math.SQRT1_2, 12);
    expect(planeOf([0, 0, 0], [0, 0, 0])).toBeNull();
  });
});

describe("Imprint (SPEC 3.3: tolerance 0.1 mm unless set, n interfaces found)", () => {
  it("imprints every body when none is chosen, at 0.1 mm", () => {
    expect(IMPRINT_TOLERANCE).toBe(1e-4);
    expect(imprintStep([], IMPRINT_TOLERANCE, topology())).toEqual({ kind: "imprint", bodies: [], tolerance: 1e-4 });
    expect(imprintStep([1, 2], 5e-5, topology())).toEqual({ kind: "imprint", bodies: [PLATE_TARGET, BLOCK_TARGET], tolerance: 5e-5 });
  });

  it("refuses one body, no tolerance, and a tolerance of 1 % of the model's size or more, as the worker does", () => {
    const t = topology();
    expect(imprintProblem([], 1e-4, topology({ bodies: [PLATE_BODY] }))).toBe("Imprint needs two bodies or more that touch; this model has one.");
    expect(imprintProblem([1], 1e-4, t)).toMatch(/^Choose two bodies or more/);
    expect(imprintProblem([], null, t)).toMatch(/^Enter a tolerance greater than 0/);
    // The model is 149.3 mm across: 1.49 mm is 1 % of it.
    expect(imprintProblem([], 0.0015, t)).toMatch(/^The tolerance is too large/);
    expect(imprintProblem([], 0.0014, t)).toBeNull();
  });
});

describe("Suppress body (SPEC 3.3: left out of mesh and solve)", () => {
  it("needs a body, and keeps at least one", () => {
    expect(suppressProblem([], topology())).toBe("Choose the bodies to suppress.");
    expect(suppressProblem([1, 2], topology())).toBe("Keep at least one body: suppressing every body leaves nothing to mesh.");
    expect(suppressProblem([2], topology())).toBeNull();
  });

  it("lists a preparation's suppressed bodies with the preparation each was chosen on", () => {
    const heal = { id: "import-healing", kind: "heal" as const, fixDegenerated: false, fixSmallEdges: true, fixSmallFaces: false, sewFaces: false, makeSolids: false };
    // The server carried the import's healing into the stored recipe: the step was chosen on the first.
    const second = preparation("p2", 2, { version: 1, steps: [heal, { id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] });
    const list = [FIRST, second];
    expect(preparationWithSteps([heal], list)?.id).toBe("p1");
    expect(suppressedBodies(second, list)).toEqual([
      { item: "suppressed:suppress-body-1:2", stepId: "suppress-body-1", tag: 2, volume: 2e-5, from: "p1" },
    ]);
    expect(suppressedBodies(FIRST, list)).toEqual([]);
    expect(suppressedOf(suppressedItem("suppress-body-1", 2))).toEqual({ stepId: "suppress-body-1", tag: 2 });
    expect(suppressedOf("body:2")).toBeNull();
    expect(placeOf("suppressed:suppress-body-1:2", null, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
    for (const item of ["split", "imprint", "suppress"]) expect(placeOf(item, null, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
  });

  it("names a suppressed body with the preparation it was suppressed from, apart from the kept body numbered afresh (M20.28)", () => {
    // E-16: the plate split into bodies 1 and 2 (Preparation 2), body 1 suppressed; the kept half is
    // body 1 of Preparation 3, so the struck row says where its own number is from.
    const split = preparation("p2", 2, { version: 1, steps: [{ id: "split-1", kind: "split", body: PLATE_TARGET, point: [0.02, 0, 0], normal: [1, 0, 0], keep: "both" }] });
    expect(suppressedLabel("Body 1", split)).toBe("Body 1 of Preparation 2");
    expect(suppressedLabel("Lug", { ...split, name: "  Halves " })).toBe("Lug of Halves");
    expect(suppressedLabel("Body 1", { ...split, name: "  " })).toBe("Body 1 of Preparation 2");
    // The preparation is not listed: its name alone.
    expect(suppressedLabel("Body 1", null)).toBe("Body 1");
  });

  it("brings a body back with a recipe that keeps it, dropping a step that suppressed nothing else", () => {
    const both = preparation("p3", 3, {
      version: 1,
      steps: [
        { id: "split-1", kind: "split", body: PLATE_TARGET, point: [0.05, 0, 0], normal: [1, 0, 0], keep: "both" },
        { id: "suppress-body-1", kind: "suppress_body", bodies: [PLATE_TARGET, BLOCK_TARGET] },
      ],
    });
    expect(recipeWithout(both, "suppress-body-1", 1).steps[1]).toEqual({ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] });
    const one = preparation("p2", 2, { version: 1, steps: [{ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] });
    expect(recipeWithout(one, "suppress-body-1", 2)).toEqual({ version: 1, steps: [] });
  });
});

// --- The panels, through the prepare routes of M20.3c ---------------------------------------------

const job = (preview: boolean, result: unknown, preparationId: string | null = null) => ({
  job: {
    id: preview ? "jp" : "ja",
    type: "prepare",
    targetId: "g1",
    status: "succeeded",
    stage: null,
    failureCategory: null,
    failureCause: null,
    failureMessage: null,
    createdAt: "2026-12-12T10:00:00.000Z",
    claimedAt: null,
    finishedAt: null,
  },
  preview,
  result,
  preparationId,
});

const outcome = (preview: boolean, step: Record<string, unknown>, after: { bodies: number; faces: number; edges: number }) => ({
  preview,
  scaling: 1,
  ...after,
  size: 0.15,
  bbox: [0, 0, 0, 0.14, 0.05, 0.01],
  ...(preview ? {} : { displayTriangles: 40 }),
  steps: [
    {
      status: "applied",
      message: "",
      before: { bodies: 2, faces: 12, edges: 24 },
      after,
      volumeBefore: 7e-5,
      volumeAfter: 7e-5,
      ...step,
    },
  ],
});

/** Answers the prepare routes; the preview and apply answers are given per test. */
function stubRoutes(preview: unknown, applied: unknown) {
  const requests: { key: string; body: unknown }[] = [];
  const appliedRecipe = () => {
    const applied = requests.find((r) => r.key === "POST /api/geometries/g1/preparations");
    return (applied?.body as { recipe: PrepRecipe } | undefined)?.recipe ?? null;
  };
  const routes: Record<string, () => unknown> = {
    "POST /api/geometries/g1/preparations/preview": () => preview,
    "POST /api/geometries/g1/preparations": () => applied,
    "GET /api/geometries/g1/preparations": () => ({
      preparations: requests.some((r) => r.key === "POST /api/geometries/g1/preparations")
        ? [{ ...FIRST, current: false }, preparation("p2", 2, appliedRecipe(), true)]
        : [FIRST],
      currentPreparationId: null,
    }),
    "GET /api/geometries/g1/preparations/p2/topology": () => topology(),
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
  return requests;
}

const panelProps = (over: Record<string, unknown> = {}) => ({
  geometryId: "g1",
  topology: topology(),
  base: FIRST,
  labels: new Map([
    [1, "plate"],
    [2, "block"],
  ]),
  picked: [] as number[],
  onShow: vi.fn(),
  onSignedOut: () => {},
  onMade: vi.fn(),
  onCurrentChange: () => {},
  ...over,
});

describe("the step panels (SPEC 3.8 rule 4: preview with before and after counts, then apply)", () => {
  it("Split by plane: draws the plane, previews the counts and what goes, and applies a new preparation", async () => {
    const removed = { bodies: [1], faces: [1, 2, 3, 4, 5, 6], edges: [] };
    const requests = stubRoutes(
      job(true, outcome(true, { id: "split-1", kind: "split", removed }, { bodies: 3, faces: 18, edges: 36 })),
      job(false, outcome(false, { id: "split-1", kind: "split", removed }, { bodies: 3, faces: 18, edges: 36 }), "p2"),
    );
    const props = panelProps({ picked: [1] });
    const onPlane = vi.fn();
    render(<SplitPanel {...props} onPlane={onPlane} />);
    // The selected body is chosen, and the plane goes through its centre along x.
    expect((screen.getByLabelText("Body") as HTMLSelectElement).value).toBe("1");
    expect(onPlane).toHaveBeenLastCalledWith({ normal: [1, 0, 0], offset: expect.closeTo(0.05, 12) });
    fireEvent.change(screen.getByLabelText("Normal"), { target: { value: "y" } });
    expect(onPlane).toHaveBeenLastCalledWith({ normal: [0, 1, 0], offset: expect.closeTo(0.025, 12) });
    fireEvent.change(screen.getByLabelText("Keep"), { target: { value: "negative" } });

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Before2 bodies, 12 faces, 24 edgesAfter3 bodies, 18 faces, 36 edges/);
    expect(preview.textContent).toMatch(/Would take away or replace: 1 body, 6 faces, 0 edges/);
    fireEvent.click(within(preview).getByRole("button", { name: "Show" }));
    expect(props.onShow).toHaveBeenCalledWith(removed);
    const sent = requests.find((r) => r.key.endsWith("/preview"))?.body as { recipe: PrepRecipe };
    expect(sent.recipe.steps).toHaveLength(1);
    expect(sent.recipe.steps[0]).toMatchObject({ id: "split-1", kind: "split", body: PLATE_TARGET, normal: [0, 1, 0], keep: "negative" });
    const point = (sent.recipe.steps[0] as { point: number[] }).point;
    for (const [k, value] of [0.05, 0.025, 0.005].entries()) expect(point[k]).toBeCloseTo(value, 12);

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const made = await screen.findByRole("region", { name: "New preparation" });
    await within(made).findByText("Preparation 2 · Split by plane");
    // What the step did goes with its preparation, for the mapping report that opens in its place (M20.28).
    expect(props.onMade).toHaveBeenCalledWith("p2", {
      preparationId: "p2",
      result: expect.objectContaining({ bodies: 3, faces: 18, edges: 36 }),
      imported: { bodies: 2, faces: 12, edges: 0 },
      before: expect.objectContaining({ id: "p1", number: 1 }),
      // What each body is called, for the volume each changed (M20.53).
      labels: props.labels,
    });
    expect(within(made).getByRole("button", { name: "Go back to Preparation 1 · As imported" })).toBeTruthy();
  });

  it("Split by plane: waits for a body and says when the plane misses it", () => {
    render(<SplitPanel {...panelProps()} onPlane={() => {}} />);
    expect(screen.getByText("Choose the body to split.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Imprint in Simple mode: every body at 0.1 mm, and the interfaces found", async () => {
    const requests = stubRoutes(
      job(true, outcome(true, { id: "imprint-1", kind: "imprint", interfaces: 2, removed: { bodies: [], faces: [2, 7], edges: [] } }, { bodies: 2, faces: 14, edges: 30 })),
      null,
    );
    render(
      <ModeContext.Provider value="simple">
        <ImprintPanel {...panelProps()} />
      </ModeContext.Provider>,
    );
    expect(screen.queryByLabelText("Tolerance")).toBeNull();
    expect(screen.getByText(/Every body is imprinted on the bodies it touches, within 0\.1 mm\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Interfaces found2/);
    expect(requests.find((r) => r.key.endsWith("/preview"))?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "imprint-1", kind: "imprint", bodies: [], tolerance: 1e-4 }] },
    });
  });

  it("Imprint in Advanced mode: chooses the bodies and the tolerance", () => {
    render(<ImprintPanel {...panelProps({ picked: [1] })} />);
    expect(screen.getByLabelText("Tolerance")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "plate" }));
    expect(screen.getByText(/^Choose two bodies or more/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "block" }));
    expect(screen.queryByText(/^Choose two bodies or more/)).toBeNull();
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Suppress body: takes the selected body, refuses all of them, and applies", async () => {
    const removed = { bodies: [2], faces: [7, 8, 9, 10, 11, 12], edges: [] };
    const requests = stubRoutes(null, job(false, outcome(false, { id: "suppress-body-1", kind: "suppress_body", removed, volumeAfter: 5e-5 }, { bodies: 1, faces: 6, edges: 12 }), "p2"));
    const props = panelProps({ picked: [2] });
    render(<SuppressPanel {...props} />);
    expect((screen.getByRole("checkbox", { name: "block" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "plate" }));
    expect(screen.getByText("Keep at least one body: suppressing every body leaves nothing to mesh.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "plate" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    const applied = await screen.findByRole("region", { name: "Applied" });
    // The volume a suppressed body takes away, in the project's units.
    expect(applied.textContent).toMatch(/Volume70000 mm³ before, 50000 mm³ after/);
    await screen.findByText("Preparation 2 · Suppress body");
    expect(requests.find((r) => r.key === "POST /api/geometries/g1/preparations")?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] },
    });
  });

  it("Leave loose faces out: previews the faces it leaves out, the model unchanged, and applies a new preparation (M20.22)", async () => {
    const step = { id: "leave-loose-faces-1", kind: "leave_loose_faces", removed: { bodies: [], faces: [], edges: [] }, leftOut: 3 };
    const after = { bodies: 2, faces: 12, edges: 24 };
    const requests = stubRoutes(job(true, outcome(true, step, after)), job(false, outcome(false, step, after), "p2"));
    const props = panelProps();
    render(<LeaveLooseFacesPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const previewed = await screen.findByRole("region", { name: "Preview" });
    expect(previewed.textContent).toMatch(/Before2 bodies, 12 faces, 24 edgesAfter2 bodies, 12 faces, 24 edges/);
    expect(previewed.textContent).toMatch(/Loose faces left out3 faces of the file in no solid/);
    // Nothing of the model goes, so nothing is offered to show.
    expect(within(previewed).queryByRole("button", { name: "Show" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Preparation 2 · Leave loose faces out");
    expect(requests.find((r) => r.key === "POST /api/geometries/g1/preparations")?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "leave-loose-faces-1", kind: "leave_loose_faces" }] },
    });
    expect(props.onMade).toHaveBeenCalledWith("p2", expect.objectContaining({ preparationId: "p2" }));
    expect(screen.getByText(/New simulations are set up on the current preparation/)).toBeTruthy();
  });

  it("Leave loose faces out: offers nothing more on a preparation that already leaves them out", () => {
    stubRoutes(null, null);
    const base = preparation("p2", 2, { version: 1, steps: [{ id: "leave-loose-faces-1", kind: "leave_loose_faces" }] }, true);
    render(<LeaveLooseFacesPanel {...panelProps({ base })} />);
    expect(screen.getByText("This preparation already leaves the loose faces out.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a suppressed body's panel brings it back as a new preparation without its step", async () => {
    const second = preparation("p2", 2, { version: 1, steps: [{ id: "suppress-body-1", kind: "suppress_body", bodies: [BLOCK_TARGET] }] }, true);
    const requests = stubRoutes(null, job(false, outcome(false, { id: "heal", kind: "heal", removed: { bodies: [], faces: [], edges: [] } }, { bodies: 2, faces: 12, edges: 24 }), "p2"));
    const body = suppressedBodies(second, [FIRST, second])[0] as SuppressedBody;
    render(
      <SuppressedBodyPanel
        {...panelProps({ topology: topology({ bodies: [PLATE_BODY] }) })}
        body={body}
        label="block"
        preparation={second}
      />,
    );
    expect(screen.getByText(SUPPRESSED_NOTE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("region", { name: "New preparation" });
    expect(requests.find((r) => r.key === "POST /api/geometries/g1/preparations")?.body).toEqual({ recipe: { version: 1, steps: [] } });
  });
});

describe("the suppressed mark (SPEC 13.6, M19.12d fed by Suppress body)", () => {
  it("lists a suppressed body after the bodies, struck through, and in no mesh or run of the setup", () => {
    // The setup on the preparation that suppressed the block: its topology holds the plate alone,
    // so the setup, its mesh and its runs name no other body.
    const onPlate = topology({ bodies: [PLATE_BODY], faces: facesOf(1, 1, PLATE) });
    const spec = emptySimulationSpec("g1", onPlate);
    expect(spec.bodies.map((b) => b.tag)).toEqual([1]);
    render(
      <SimulationTree
        projectName="P"
        geometries={[]}
        geometry={null}
        simulations={[{ id: "s1", projectId: "pr", geometryId: "g1", name: "Static", updatedAt: "2026-12-12T10:00:00.000Z", createdAt: "2026-12-12T10:00:00.000Z" } as never]}
        openSimulationId="s1"
        setup={{ kind: "open", id: "s1", spec, topology: onPlate } as never}
        statuses={new Map()}
        selected="bodies"
        onSelect={() => {}}
        onPickGeometry={() => {}}
        onPickSimulation={() => {}}
        onStart={() => {}}
        starting={false}
        bodyLabels={new Map([[1, "plate"]])}
        suppressed={[{ item: "suppressed:suppress-body-1:2", label: "block" }]}
      />,
    );
    const row = screen.getByRole("button", { name: /^block, suppressed/ });
    expect(row.className).toContain("tree-row-suppressed");
    expect(row.getAttribute("title")).toBe(SUPPRESSED_NOTE);
  });
});
