// SPDX-License-Identifier: AGPL-3.0-or-later
// Share topology (M20.10g, ADR-246; SPEC 3.3, 7.1, 13.3 Geometry / Prepare): the groups the panel
// builds on the preparation it is added to, the refusals said before a job is queued as the worker
// would refuse them (one body, a body in two groups, a body that touches no other of its group, a
// body the open simulation's mesh sets to be swept), the panel's preview, apply and shared faces,
// and the split and imprint refused after a share step.

import {
  type BoundingBox,
  emptySimulationSpec,
  type MeshSettings,
  type PreparationView,
  type PrepRecipe,
  type RecipeTarget,
  type SimulationSpec,
  type Topology,
  type TopologyFace,
} from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { placeOf } from "../src/commands/workspaces";
import {
  IMPRINT_TOLERANCE,
  imprintProblem,
  NO_FINGERPRINTS,
  recipeWith,
  sharedGroups,
  shareProblem,
  shareStep,
  sharesFace,
  sharingBodies,
  splitProblem,
  sweptBodies,
} from "../src/geometry/prepSteps";
import { SharePanel } from "../src/geometry/StepPanels";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// A 100 × 50 × 10 mm plate (body 1, faces 1 to 6) and a 40 × 50 × 10 mm block (body 2, faces 7 to
// 12) touching over x = 100 mm, and a pin (body 3, faces 13 to 18) standing apart. Metres.
const PLATE: BoundingBox = [0, 0, 0, 0.1, 0.05, 0.01];
const BLOCK: BoundingBox = [0.1, 0, 0, 0.14, 0.05, 0.01];
const PIN: BoundingBox = [0.2, 0, 0, 0.21, 0.01, 0.01];
const face = (tag: number, bodies: number[], bbox: BoundingBox): TopologyFace => ({
  tag,
  type: "plane",
  gmshType: "Plane",
  area: 1e-4,
  centroid: [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2],
  bbox,
  bodies,
});
const facesOf = (first: number, body: number, box: BoundingBox) => [0, 1, 2, 3, 4, 5].map((k) => face(first + k, [body], box));
const centreOf = (b: BoundingBox): [number, number, number] => [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];

const TARGETS: Record<number, RecipeTarget> = {
  1: { tag: 1, fingerprint: { centre: centreOf(PLATE), size: 5e-5, type: "solid" } },
  2: { tag: 2, fingerprint: { centre: centreOf(BLOCK), size: 2e-5, type: "solid" } },
  3: { tag: 3, fingerprint: { centre: centreOf(PIN), size: 1e-6, type: "solid" } },
};

function topology(over: Partial<Topology> = {}): Topology {
  return {
    version: 1,
    size: Math.hypot(0.21, 0.05, 0.01),
    bbox: [0, 0, 0, 0.21, 0.05, 0.01],
    unit: { declared: null, detectedUnit: "mm", problem: null, readingFactor: 0.001 },
    scaling: 1,
    software: { gmsh: "4.13.1", occt: "7.8.1" },
    bodies: [1, 2, 3].map((tag) => ({
      tag,
      volume: (TARGETS[tag] as RecipeTarget).fingerprint.size,
      faces: [1, 2, 3, 4, 5, 6].map((k) => (tag - 1) * 6 + k),
      fingerprint: { ...(TARGETS[tag] as RecipeTarget).fingerprint, neighbours: [] },
    })),
    faces: [...facesOf(1, 1, PLATE), ...facesOf(7, 2, BLOCK), ...facesOf(13, 3, PIN)],
    edges: [],
    bondTolerance: 1e-5,
    // The plate's face 2 and the block's face 7 touch: one candidate bond.
    bonds: [{ faces: [2, 7], bodies: [1, 2], area: 5e-4, gap: 0 }],
    ...over,
  };
}

/** The model after a share step of plate and block: face 2 is a face of both, the block's face 7 gone. */
function sharedTopology(): Topology {
  const plain = topology();
  return topology({
    bodies: plain.bodies.map((b) => (b.tag === 2 ? { ...b, faces: [2, 8, 9, 10, 11, 12] } : b)),
    faces: plain.faces.filter((f) => f.tag !== 7).map((f) => (f.tag === 2 ? { ...f, bodies: [1, 2] } : f)),
    bonds: [],
  });
}

const label = (tag: number) => ({ 1: "plate", 2: "block", 3: "pin" })[tag] ?? `Body ${tag}`;

function preparation(id: string, number: number, recipe: PrepRecipe | null, current = false): PreparationView {
  return {
    id,
    geometryId: "g1",
    number,
    recipe,
    jobId: `j-${id}`,
    current,
    bodyCount: 3,
    faceCount: 18,
    size: 0.22,
    bbox: [0, 0, 0, 0.21, 0.05, 0.01],
    createdAt: "2026-12-13T10:00:00.000Z",
  };
}

const FIRST = preparation("p1", 1, null, true);

/** A setup whose one mesh has these body methods, quadratic unless `order` says otherwise. */
function specWith(methods: MeshSettings["bodyMethods"], over: Partial<MeshSettings> = {}): SimulationSpec {
  const spec = emptySimulationSpec("g1", topology());
  return { ...spec, mesh: { ...spec.mesh, method: "automatic", bodyMethods: methods, ...over } };
}

describe("the share-topology step (SPEC 3.3: per group, opt-in)", () => {
  it("names each group's bodies by fingerprint, in order, and is added last to the recipe", () => {
    const step = shareStep([[2, 1]], topology());
    expect(step).toEqual({ kind: "share_topology", groups: [[TARGETS[1], TARGETS[2]]] });
    expect(recipeWith(FIRST, step as NonNullable<typeof step>)).toEqual({
      version: 1,
      steps: [{ id: "share-topology-1", kind: "share_topology", groups: [[TARGETS[1], TARGETS[2]]] }],
    });
  });

  it("refuses what the worker refuses, before anything is queued", () => {
    const model = topology();
    expect(shareProblem([[]], model, label)).toBe("Choose two bodies or more that touch.");
    expect(shareProblem([[1]], model, label)).toBe("Choose two bodies or more that touch.");
    expect(shareProblem([[1, 2], [3]], model, label)).toBe("Choose two bodies or more for group 2.");
    expect(shareProblem([[1, 2], [2, 3]], model, label)).toBe(
      "block is in groups 1 and 2: a body shares faces with one group only. Untick it in one of them.",
    );
    // The pin touches neither: no candidate bond and no face shared.
    expect(shareProblem([[1, 2, 3]], model, label)).toBe(
      "pin touches no other body of the group, so there is no face for it to share. Leave it out of the group, or put it in a group with a body it touches.",
    );
    expect(shareProblem([[1, 2]], model, label)).toBeNull();
    // A model of one body, and one imported before the engine.
    expect(shareProblem([[1, 2]], topology({ bodies: topology().bodies.slice(0, 1) }), label)).toMatch(/^Share topology needs two bodies or more/);
    const old = topology({ bodies: topology().bodies.map(({ fingerprint: _, ...b }) => b) });
    expect(shareProblem([[1, 2]], old, label)).toBe(NO_FINGERPRINTS);
    expect(shareStep([[1, 2]], old)).toBeNull();
  });

  it("leaves touching to the worker when the model lists no candidate bonds", () => {
    expect(shareProblem([[1, 2, 3]], topology({ bonds: undefined }), label)).toBeNull();
  });

  it("joins bodies through faces an earlier share step made, as well as through bonds", () => {
    const model = sharedTopology();
    expect(sharingBodies(model)).toEqual(
      new Map([
        [1, [2]],
        [2, [1]],
      ]),
    );
    expect(sharedGroups(model)).toEqual([[1, 2]]);
    expect(sharesFace(model, [3, 2])).toEqual({ body: 2, other: 1 });
    expect(sharesFace(model, [3])).toBeNull();
    // Plate and block share a face and list no bond: they still touch.
    expect(shareProblem([[2, 1]], model, label)).toBeNull();
  });
});

describe("a group with a swept body (SPEC 7.1, ADR-238 item 4: hexahedra and tetrahedra cannot share nodes)", () => {
  const swept = (tags: number[]) => ({ id: "method-1", name: "Method 1", tags, method: "swept" as const });
  const tets = (tags: number[]) => ({ id: "method-2", name: "Method 2", tags, method: "tetrahedra" as const });

  it("reads the bodies each mesh of the setup sets to be swept, a later item over an earlier one", () => {
    expect(sweptBodies(specWith([swept([1, 3])]))).toEqual(
      new Map([
        [1, "Mesh 1"],
        [3, "Mesh 1"],
      ]),
    );
    expect(sweptBodies(specWith([swept([1, 3]), tets([1])]))).toEqual(new Map([[3, "Mesh 1"]]));
    // Automatic alone asks no body to be swept: a body that shares faces gets tetrahedra and says why.
    expect(sweptBodies(specWith(undefined))).toEqual(new Map());
    // Linear elements give every body tetrahedra, so nothing is swept.
    expect(sweptBodies(specWith([swept([1])], { order: 1 }))).toEqual(new Map());
  });

  it("refuses a group that holds a body set to be swept, and only that group", () => {
    const methods = sweptBodies(specWith([swept([2])]));
    expect(shareProblem([[1, 2]], topology(), label, methods)).toBe(
      "block is set to be swept with hexahedra in Mesh 1, but a body that shares faces is meshed with tetrahedra: hexahedra and tetrahedra cannot share nodes. Set its method to Automatic or Tetrahedra on the Mesh tab, or leave it out of the group.",
    );
    expect(shareStep([[1, 2]], topology(), methods)).toBeNull();
    // A swept body in no group stays as it is.
    expect(shareProblem([[1, 2]], topology(), label, sweptBodies(specWith([swept([3])])))).toBeNull();
  });
});

describe("a split or an imprint after a share step (ADR-238 item 1)", () => {
  it("is refused for a body that shares faces, with what to do", () => {
    const model = sharedTopology();
    const refusal = /^block shares a face with plate \(share topology, an earlier step\)\. A split would give it faces of its own again/;
    expect(splitProblem({ body: 2, point: [0.12, 0.025, 0.005], normal: [1, 0, 0], keep: "both" }, model, label)).toMatch(refusal);
    expect(imprintProblem([], IMPRINT_TOLERANCE, model, label)).toMatch(/^plate shares a face with block .* An imprint would give it faces/);
    expect(imprintProblem([1, 3], IMPRINT_TOLERANCE, model, label)).toMatch(/^plate shares a face with block/);
    // A body outside the group is split as before.
    expect(splitProblem({ body: 3, point: [0.205, 0.005, 0.005], normal: [1, 0, 0], keep: "both" }, model, label)).toBeNull();
  });
});

// --- The panel, through the prepare routes of M20.3c -------------------------------------------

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
    createdAt: "2026-12-13T10:00:00.000Z",
    claimedAt: null,
    finishedAt: null,
  },
  preview,
  result,
  preparationId,
});

const outcome = (preview: boolean) => ({
  preview,
  scaling: 1,
  bodies: 3,
  faces: 17,
  edges: 34,
  size: 0.22,
  bbox: [0, 0, 0, 0.21, 0.05, 0.01],
  ...(preview ? {} : { displayTriangles: 40 }),
  steps: [
    {
      id: "share-topology-1",
      kind: "share_topology",
      status: "applied",
      message: "",
      before: { bodies: 3, faces: 18, edges: 36 },
      after: { bodies: 3, faces: 17, edges: 34 },
      removed: { bodies: [], faces: [2, 7], edges: [] },
      volumeBefore: 7.1e-5,
      volumeAfter: 7.1e-5,
      interfaces: 1,
    },
  ],
});

function stubRoutes() {
  const requests: { key: string; body: unknown }[] = [];
  const appliedRecipe = () => {
    const applied = requests.find((r) => r.key === "POST /api/geometries/g1/preparations");
    return (applied?.body as { recipe: PrepRecipe } | undefined)?.recipe ?? null;
  };
  const routes: Record<string, () => unknown> = {
    "POST /api/geometries/g1/preparations/preview": () => job(true, outcome(true)),
    "POST /api/geometries/g1/preparations": () => job(false, outcome(false), "p2"),
    "GET /api/geometries/g1/preparations": () => ({
      preparations: requests.some((r) => r.key === "POST /api/geometries/g1/preparations")
        ? [{ ...FIRST, current: false }, preparation("p2", 2, appliedRecipe(), true)]
        : [FIRST],
      currentPreparationId: null,
    }),
    "GET /api/geometries/g1/preparations/p2/topology": () => sharedTopology(),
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
    [3, "pin"],
  ]),
  picked: [] as number[],
  onShow: vi.fn(),
  onSignedOut: () => {},
  onMade: vi.fn(),
  onCurrentChange: () => {},
  ...over,
});

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("the Share topology panel (SPEC 3.8 rule 4: preview with before and after counts, then apply)", () => {
  it("takes the selected bodies as the group, previews the shared faces and applies a new preparation", async () => {
    const requests = stubRoutes();
    const props = panelProps({ picked: [1, 2] });
    render(<SharePanel {...props} />);
    expect(screen.getByText("Added to Preparation 1 · As imported, the model the viewer shows.")).toBeTruthy();
    const group = screen.getByRole("group", { name: "Bodies of the group" });
    expect((within(group).getByRole("checkbox", { name: "plate" }) as HTMLInputElement).checked).toBe(true);
    expect((within(group).getByRole("checkbox", { name: "block" }) as HTMLInputElement).checked).toBe(true);
    expect((within(group).getByRole("checkbox", { name: "pin" }) as HTMLInputElement).checked).toBe(false);

    fireEvent.click(button("Preview"));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Before3 bodies, 18 faces, 36 edgesAfter3 bodies, 17 faces, 34 edgesShared faces1/);
    expect(requests.find((r) => r.key.endsWith("/preview"))?.body).toEqual({
      recipe: { version: 1, steps: [{ id: "share-topology-1", kind: "share_topology", groups: [[TARGETS[1], TARGETS[2]]] }] },
    });

    fireEvent.click(button("Apply"));
    const made = await screen.findByRole("region", { name: "New preparation" });
    await within(made).findByText("Preparation 2 · Share topology");
    expect(props.onMade).toHaveBeenCalledWith("p2", expect.objectContaining({ preparationId: "p2" }));
    expect(within(made).getByRole("button", { name: "Go back to Preparation 1 · As imported" })).toBeTruthy();
  });

  it("refuses a group with a body the open simulation sets to be swept, and lets it go once that body is left out", () => {
    stubRoutes();
    const swept = new Map([[2, "Mesh 1"]]);
    render(<SharePanel {...panelProps({ picked: [1, 2] })} swept={swept} />);
    expect(screen.getByText(/^block is set to be swept with hexahedra in Mesh 1/)).toBeTruthy();
    expect(button("Preview").disabled).toBe(true);
    expect(button("Apply").disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "block" }));
    expect(screen.getByText("Choose two bodies or more that touch.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "pin" }));
    expect(screen.getByText(/^pin touches no other body of the group/)).toBeTruthy();
    expect(button("Preview").disabled).toBe(true);
  });

  it("builds two groups, refuses a body in both, and removes a group", async () => {
    const requests = stubRoutes();
    render(<SharePanel {...panelProps({ picked: [1, 2] })} />);
    fireEvent.click(button("Add a group"));
    const second = screen.getByRole("group", { name: "Group 2" });
    expect(screen.getByRole("group", { name: "Group 1" })).toBeTruthy();
    expect(screen.getByText("Choose two bodies or more for group 2.")).toBeTruthy();
    fireEvent.click(within(second).getByRole("checkbox", { name: "block" }));
    fireEvent.click(within(second).getByRole("checkbox", { name: "pin" }));
    expect(screen.getByText("block is in groups 1 and 2: a body shares faces with one group only. Untick it in one of them.")).toBeTruthy();
    fireEvent.click(button("Remove group 2"));
    expect(screen.queryByRole("group", { name: "Group 2" })).toBeNull();
    expect(screen.getByRole("group", { name: "Bodies of the group" })).toBeTruthy();
    fireEvent.click(button("Preview"));
    await screen.findByRole("region", { name: "Preview" });
    const sent = requests.find((r) => r.key.endsWith("/preview"))?.body as { recipe: PrepRecipe } | undefined;
    expect(sent?.recipe.steps[0]).toMatchObject({ groups: [[TARGETS[1], TARGETS[2]]] });
  });

  it("names the groups already sharing faces in the preparation", () => {
    stubRoutes();
    const base = preparation("p2", 2, { version: 1, steps: [{ id: "share-topology-1", kind: "share_topology", groups: [[TARGETS[1] as RecipeTarget, TARGETS[2] as RecipeTarget]] }] }, true);
    render(<SharePanel {...panelProps({ topology: sharedTopology(), base })} />);
    expect(screen.getByText("Already sharing faces in this preparation: plate and block. A group that names one of them joins it.")).toBeTruthy();
    expect(screen.getByText("Added to Preparation 2 · Share topology, the model the viewer shows.")).toBeTruthy();
  });

  it("with no simulation open, is added to the current preparation and its bodies are chosen by name, not picked", () => {
    stubRoutes();
    const current = preparation("p3", 3, { version: 1, steps: [{ id: "suppress-body-1", kind: "suppress_body", bodies: [TARGETS[3] as RecipeTarget] }] }, true);
    render(<SharePanel {...panelProps({ base: current, picked: [] })} elsewhere="the model as imported" />);
    expect(
      screen.getByText(
        "Added to Preparation 3 · Suppress body, the current preparation, which new simulations are set up on. The viewer shows the model as imported, so choose the bodies here by name.",
      ),
    ).toBeTruthy();
    expect(button("Use the selected body").disabled).toBe(true);
  });

  it("opens in Prepare's Geometry tab", () => {
    expect(placeOf("share", null, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
  });
});
