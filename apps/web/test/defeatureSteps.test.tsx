// SPDX-License-Identifier: AGPL-3.0-or-later
// Defeature, Merge faces and Collapse edges (M20.10i, ADR-294; SPEC 3.3, 4.5, 13.3): the steps the
// panels build, the refusals said before a job is queued, each panel's preview with what it found
// (each feature removed or kept with its reason, the deviation of merged faces), and the
// small-feature list's actions, which open a step with its width, length or face filled in.

import type { BoundingBox, PreparationView, PrepRecipe, RecipeTarget, Topology, TopologyEdge, TopologyFace } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeContext } from "../src/commands/modes";
import { placeOf } from "../src/commands/workspaces";
import { SmallFeaturesPanel } from "../src/geometry/CheckPanels";
import {
  defeatureProblem,
  defeatureStep,
  faceTarget,
  featureActions,
  limitAbove,
  NO_FINGERPRINTS,
  stripWidth,
  VIRTUAL_LIMIT,
  virtualProblem,
  virtualStep,
} from "../src/geometry/prepSteps";
import { CollapseEdgesPanel, DefeaturePanel, MergeFacesPanel } from "../src/geometry/StepPanels";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const MM = 1e-3;

// A 40 × 20 × 10 mm block (body 1) with a hole of 4 mm through it (face 7, its wall), a strip face
// 0.01 mm wide and 10 mm long along one top edge (face 8) and a short edge of 0.005 mm (edge 3).
// Metres, as topology.json holds them.
const BLOCK: BoundingBox = [0, 0, 0, 0.04, 0.02, 0.01];
const face = (tag: number, area: number, bbox: BoundingBox, gmshType = "Plane", body = 1): TopologyFace => ({
  tag,
  type: gmshType === "Plane" ? "plane" : "cylinder",
  gmshType,
  area,
  centroid: [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2],
  bbox,
  bodies: [body],
  fingerprint: { centre: [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2], size: area, type: gmshType, neighbours: [] },
});
const edge = (tag: number, length: number, faces: number[]): TopologyEdge => ({
  tag,
  length,
  bbox: [0, 0, 0, length, 0, 0],
  faces,
  points: [0, 0, 0, length, 0, 0],
});

function topology(over: Partial<Topology> = {}): Topology {
  return {
    version: 1,
    size: Math.hypot(0.04, 0.02, 0.01),
    bbox: BLOCK,
    unit: { declared: null, detectedUnit: "mm", problem: null, readingFactor: 0.001 },
    scaling: 1,
    software: { gmsh: "4.13.1", occt: "7.8.1" },
    bodies: [
      {
        tag: 1,
        name: "block",
        volume: 8e-6 - Math.PI * 4e-6 * 0.01,
        faces: [1, 2, 3, 4, 5, 6, 7, 8],
        fingerprint: { centre: [0.02, 0.01, 0.005], size: 7.87e-6, type: "solid", neighbours: [] },
      },
    ],
    faces: [
      face(1, 8e-4, [0, 0, 0, 0.04, 0.02, 0]),
      face(2, 8e-4, [0, 0, 0.01, 0.04, 0.02, 0.01]),
      face(3, 4e-4, [0, 0, 0, 0.04, 0, 0.01]),
      face(4, 4e-4, [0, 0.02, 0, 0.04, 0.02, 0.01]),
      face(5, 2e-4, [0, 0, 0, 0, 0.02, 0.01]),
      face(6, 2e-4, [0.04, 0, 0, 0.04, 0.02, 0.01]),
      face(7, Math.PI * 4 * MM * 10 * MM, [0.028, 0.008, 0, 0.032, 0.012, 0.01], "Cylinder"),
      face(8, 10 * MM * 0.01 * MM, [0, 0.01999, 0.01, 0.01, 0.02, 0.01]),
    ],
    // Face 8's four edges: 10 mm, 0.01 mm, 10 mm and 0.01 mm; edge 3 of 0.005 mm on face 1.
    edges: [edge(1, 0.01, [8, 2]), edge(2, 1e-5, [8, 5]), edge(4, 0.01, [8, 4]), edge(5, 1e-5, [8, 6]), edge(3, 5e-6, [1, 3])],
    smallFeatures: [
      { kind: "sliver_face", tag: 8, value: 0.0098, threshold: 0.05, hint: "A long thin face." },
      { kind: "short_edge", tag: 3, value: 5e-6, threshold: 2e-4, hint: "Shorter than a tenth of the mesh size." },
      { kind: "tiny_body", tag: 1, value: 1e-9, threshold: 1e-8, hint: "A body far smaller than the model." },
    ],
    ...over,
  };
}

const BLOCK_TARGET: RecipeTarget = { tag: 1, fingerprint: { centre: [0.02, 0.01, 0.005], size: 7.87e-6, type: "solid" } };
const target = (t: Topology, tag: number) => faceTarget(t.faces.find((f) => f.tag === tag) as TopologyFace) as RecipeTarget;

const FIRST: PreparationView = {
  id: "p1",
  geometryId: "g1",
  number: 1,
  recipe: null,
  jobId: "j-p1",
  current: true,
  bodyCount: 1,
  faceCount: 8,
  size: 0.046,
  bbox: BLOCK,
  createdAt: "2026-12-16T10:00:00.000Z",
};
const label = (tag: number) => `Body ${tag}`;

describe("Defeature (SPEC 3.3: by picked faces or by size)", () => {
  it("names a face by its fingerprint with the tag as a hint, and none without a fingerprint", () => {
    const t = topology();
    expect(target(t, 7)).toEqual({ tag: 7, fingerprint: { centre: [0.03, 0.01, 0.005], size: t.faces[6]?.area, type: "Cylinder" } });
    expect(faceTarget({ tag: 7 })).toBeNull();
  });

  it("removes holes up to a diameter in the bodies chosen, keeping a feature with a face listed", () => {
    const t = topology();
    const choice = { feature: "holes" as const, maxSize: 5 * MM, bodies: [1], faces: [7] };
    expect(defeatureProblem(choice, t, label)).toBeNull();
    expect(defeatureStep(choice, t)).toEqual({ kind: "defeature", feature: "holes", maxSize: 5 * MM, bodies: [BLOCK_TARGET], faces: [target(t, 7)] });
    // No body chosen: every body, named by none.
    expect(defeatureStep({ ...choice, bodies: [], faces: [] }, t)).toMatchObject({ bodies: [], faces: [] });
  });

  it("removes exactly the faces picked, with no size and no bodies", () => {
    const t = topology();
    const choice = { feature: "faces" as const, maxSize: 5 * MM, bodies: [1], faces: [7] };
    expect(defeatureStep(choice, t)).toEqual({ kind: "defeature", feature: "faces", maxSize: null, bodies: [], faces: [target(t, 7)] });
  });

  it("says what is missing before anything is queued, as the worker would refuse it", () => {
    const t = topology();
    expect(defeatureProblem({ feature: "fillets", maxSize: null, bodies: [], faces: [] }, t, label)).toBe(
      "Enter the largest fillet radius, greater than 0: every fillet up to that size is removed.",
    );
    expect(defeatureProblem({ feature: "chamfers", maxSize: 0, bodies: [], faces: [] }, t, label)).toMatch(/^Enter the largest chamfer width/);
    expect(defeatureProblem({ feature: "faces", maxSize: null, bodies: [], faces: [] }, t, label)).toMatch(/^Select the faces of the feature/);
    // A face the step cannot name, imported before fingerprints.
    const old = topology({ faces: topology().faces.map((f) => (f.tag === 7 ? { ...f, fingerprint: undefined } : f)) });
    expect(defeatureProblem({ feature: "faces", maxSize: null, bodies: [], faces: [7] }, old, label)).toBe(NO_FINGERPRINTS);
    expect(defeatureStep({ feature: "faces", maxSize: null, bodies: [], faces: [7] }, old)).toBeNull();
  });

  it("refuses a body that shares a face with another (share topology, an earlier step)", () => {
    const t = topology();
    const shared = topology({
      bodies: [...t.bodies, { tag: 2, name: "lid", volume: 1e-6, faces: [2], fingerprint: { centre: [0.02, 0.01, 0.011], size: 1e-6, type: "solid", neighbours: [1] } }],
      faces: t.faces.map((f) => (f.tag === 2 ? { ...f, bodies: [1, 2] } : f)),
    });
    expect(defeatureProblem({ feature: "holes", maxSize: 5 * MM, bodies: [], faces: [] }, shared, label)).toMatch(
      /^Body 1 shares a face with Body 2 \(share topology, an earlier step\)\. Defeaturing would give it faces of its own again/,
    );
    // Picked faces act on the body they are of: the lid shares a face too.
    expect(defeatureProblem({ feature: "faces", maxSize: null, bodies: [], faces: [7] }, shared, label)).toMatch(/^Body 1 shares a face/);
  });
});

describe("Merge faces and Collapse edges (SPEC 3.3: virtual topology, the deviation stated)", () => {
  it("takes a width or a length under 0.1 % of the model's size, as the worker does", () => {
    const t = topology();
    expect(virtualStep("merge_faces", 0.02 * MM, t)).toEqual({ kind: "merge_faces", maxWidth: 0.02 * MM });
    expect(virtualStep("collapse_edges", 0.01 * MM, t)).toEqual({ kind: "collapse_edges", maxLength: 0.01 * MM });
    expect(virtualProblem("merge_faces", null, t)).toBe("Enter the largest width of a strip face to merge, greater than 0.");
    expect(virtualProblem("collapse_edges", -1, t)).toBe("Enter the length of the longest edge to collapse, greater than 0.");
    const tooLarge = virtualProblem("merge_faces", VIRTUAL_LIMIT * t.size, t);
    expect(tooLarge).toMatch(/^The width is too large for this model: it must be under 0\.1 % of the model's size/);
    expect(tooLarge).toMatch(/remove a larger feature with Defeature\.$/);
    expect(virtualStep("collapse_edges", VIRTUAL_LIMIT * t.size, t)).toBeNull();
  });

  it("measures a strip as twice its area over its perimeter, and rounds a limit above it", () => {
    const t = topology();
    expect(stripWidth(t, 8)).toBeCloseTo((2 * 1e-7) / 0.02002, 15);
    expect(stripWidth(t, 7)).toBeNull();
    // Twice 0.00999 mm is 0.01998 mm: 0.02 mm, under 0.1 % of 44.7 mm.
    expect(limitAbove(stripWidth(t, 8) as number, t)).toBe(0.02 * MM);
    expect(limitAbove(5e-6, t, 1.5)).toBe(0.01 * MM);
    expect(limitAbove(0.03 * MM, t)).toBeNull();
  });

  it("offers each small feature the step that deals with it (SPEC 4.5)", () => {
    const t = topology();
    const [sliver, short, tiny] = t.smallFeatures ?? [];
    expect(featureActions(sliver as never, t)).toEqual([
      { name: "Merge", preset: { item: "merge", maxWidth: 0.02 * MM } },
      { name: "Remove", preset: { item: "defeature", faces: [8] } },
    ]);
    expect(featureActions(short as never, t)).toEqual([{ name: "Collapse", preset: { item: "collapse", maxLength: 0.01 * MM } }]);
    expect(featureActions(tiny as never, t)).toEqual([]);
    // A face too wide for Merge faces can still be removed.
    expect(featureActions({ kind: "small_face", tag: 6, value: 2e-4 }, t)).toEqual([{ name: "Remove", preset: { item: "defeature", faces: [6] } }]);
  });

  it("opens on the Geometry tab of the Prepare workspace", () => {
    for (const item of ["defeature", "merge", "collapse"]) expect(placeOf(item, null, false)).toEqual({ workspace: "prepare", tab: "Geometry" });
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
    createdAt: "2026-12-16T10:00:00.000Z",
    claimedAt: null,
    finishedAt: null,
  },
  preview,
  result,
  preparationId,
});

const outcome = (preview: boolean, step: Record<string, unknown>, after: { bodies: number; faces: number; edges: number }, volumeAfter = 7.87e-6) => ({
  preview,
  scaling: 1,
  ...after,
  size: 0.046,
  bbox: BLOCK,
  ...(preview ? {} : { displayTriangles: 40 }),
  steps: [
    {
      status: "applied",
      message: "",
      before: { bodies: 1, faces: 8, edges: 18 },
      after,
      volumeBefore: 7.87e-6,
      volumeAfter,
      ...step,
    },
  ],
});

/** Answers the prepare routes; the preview and apply answers are given per test. */
function stubRoutes(preview: unknown, applied: unknown) {
  const requests: { key: string; body: unknown }[] = [];
  const routes: Record<string, () => unknown> = {
    "POST /api/geometries/g1/preparations/preview": () => preview,
    "POST /api/geometries/g1/preparations": () => applied,
    "GET /api/geometries/g1/preparations": () => ({ preparations: [FIRST], currentPreparationId: null }),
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
  labels: new Map([[1, "block"]]),
  picked: [] as number[],
  pickedFaces: [] as number[],
  onShow: vi.fn(),
  onSignedOut: () => {},
  onMade: vi.fn(),
  onCurrentChange: () => {},
  ...over,
});

function recipeSent(requests: { key: string; body: unknown }[]): PrepRecipe {
  const sent = requests.find((r) => r.key.endsWith("/preview"));
  if (sent === undefined) throw new Error("No preview was asked.");
  return (sent.body as { recipe: PrepRecipe }).recipe;
}

describe("the panels (SPEC 3.8 rule 4: preview with what goes, then apply)", () => {
  it("Defeature by size: previews each hole found, removed or kept with its reason, and the volume", async () => {
    const step = {
      id: "defeature-1",
      kind: "defeature",
      removed: { bodies: [1], faces: [1, 2, 7], edges: [] },
      features: [
        { kind: "hole", size: 4 * MM, faces: [9], edges: [], status: "kept", reason: "a face of it is listed to keep" },
        { kind: "hole", size: 4 * MM, faces: [7], edges: [], status: "removed", reason: "" },
        { kind: "hole", size: 2 * MM, faces: [10], edges: [], status: "removed", reason: "" },
      ],
      removedFeatures: 2,
      keptFeatures: 1,
    };
    const requests = stubRoutes(job(true, outcome(true, step, { bodies: 1, faces: 6, edges: 12 }, 8e-6)), null);
    const props = panelProps({ pickedFaces: [7] });
    render(<DefeaturePanel {...props} />);
    expect(screen.getByText(/^Enter the largest hole diameter, greater than 0/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Largest hole diameter"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Keep the selected faces" }));
    expect(screen.getByText(/^Face 7\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Would remove2 holes; 1 kept, each with its reason below/);
    expect(preview.textContent).toMatch(/Volume7870 mm³ before, 8000 mm³ after/);
    const rows = within(within(preview).getByRole("table", { name: "Features found" })).getAllByRole("row");
    expect(rows.map((row) => row.textContent)).toEqual([
      "FeatureSizeWould be",
      "Hole 1diameter 4 mmkept: a face of it is listed to keep",
      "Hole 2diameter 4 mmremoved",
      "Hole 3diameter 2 mmremoved",
    ]);
    fireEvent.click(within(preview).getByRole("button", { name: "Hole 2" }));
    expect(props.onShow).toHaveBeenCalledWith({ bodies: [], faces: [7], edges: [] });
    expect(recipeSent(requests).steps).toEqual([
      { id: "defeature-1", kind: "defeature", feature: "holes", maxSize: 5 * MM, bodies: [], faces: [target(topology(), 7)] },
    ]);
  });

  it("Defeature of picked faces: opens with the small-feature list's face, and takes the viewer's selection", () => {
    stubRoutes(null, null);
    render(<DefeaturePanel {...panelProps({ pickedFaces: [7, 8] })} preset={[8]} />);
    expect((screen.getByLabelText("Remove") as HTMLSelectElement).value).toBe("faces");
    expect(screen.getByText(/^Face 8\./)).toBeTruthy();
    expect(screen.queryByLabelText("Largest hole diameter")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use the selected faces" }));
    expect(screen.getByText(/^Face 7 and Face 8\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText(/^Select the faces of the feature/)).toBeTruthy();
  });

  it("Merge faces: opens with the width filled in, and states the deviation of what it merged", async () => {
    const step = {
      id: "merge-faces-1",
      kind: "merge_faces",
      removed: { bodies: [1], faces: [8], edges: [] },
      features: [{ kind: "strip", size: 0.01 * MM, faces: [8], edges: [], status: "removed", reason: "" }],
      removedFeatures: 1,
      keptFeatures: 0,
      deviation: 0.01 * MM,
    };
    const requests = stubRoutes(job(true, outcome(true, step, { bodies: 1, faces: 7, edges: 15 })), null);
    render(<MergeFacesPanel {...panelProps()} preset={0.02 * MM} />);
    expect((screen.getByLabelText("Largest width") as HTMLInputElement).value).toBe("0.02");
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const preview = await screen.findByRole("region", { name: "Preview" });
    expect(preview.textContent).toMatch(/Would remove1 strip face/);
    expect(preview.textContent).toMatch(/DeviationAt most 0\.01 mm, where faces were merged: the mesh may leave the CAD shape by this much there\./);
    // The volume does not change, so no volume line.
    expect(preview.textContent).not.toMatch(/Volume/);
    expect(recipeSent(requests).steps).toEqual([{ id: "merge-faces-1", kind: "merge_faces", maxWidth: 0.02 * MM }]);
  });

  it("Collapse edges: refuses a length of 0.1 % of the model's size or more before anything is queued", () => {
    stubRoutes(null, null);
    render(<CollapseEdgesPanel {...panelProps()} />);
    expect(screen.getByText("Enter the length of the longest edge to collapse, greater than 0.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Longest edge"), { target: { value: "1" } });
    expect(screen.getByText(/^The length is too large for this model/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Longest edge"), { target: { value: "0.01" } });
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("the small-feature list's actions (SPEC 4.5: merge faces, collapse edges, defeature, or accept)", () => {
  it("offers each row's steps in Advanced mode, filled in", () => {
    const onAction = vi.fn();
    render(<SmallFeaturesPanel topology={topology()} onShow={() => {}} onAction={onAction} />);
    fireEvent.click(screen.getByRole("button", { name: "Merge sliver face 8" }));
    expect(onAction).toHaveBeenLastCalledWith({ item: "merge", maxWidth: 0.02 * MM });
    fireEvent.click(screen.getByRole("button", { name: "Remove sliver face 8" }));
    expect(onAction).toHaveBeenLastCalledWith({ item: "defeature", faces: [8] });
    fireEvent.click(screen.getByRole("button", { name: "Collapse short edge 3" }));
    expect(onAction).toHaveBeenLastCalledWith({ item: "collapse", maxLength: 0.01 * MM });
    expect(screen.queryByRole("button", { name: /tiny body/ })).toBeNull();
  });

  it("offers none in Simple mode, and says where they are", () => {
    render(
      <ModeContext.Provider value="simple">
        <SmallFeaturesPanel topology={topology()} onShow={() => {}} onAction={() => {}} />
      </ModeContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: /^Merge/ })).toBeNull();
    expect(screen.getByText(/In Advanced mode each row offers Merge faces, Collapse edges or Defeature\./)).toBeTruthy();
  });
});
