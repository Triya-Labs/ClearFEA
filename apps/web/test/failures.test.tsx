// SPDX-License-Identifier: AGPL-3.0-or-later
// What a stopped mesh's message names and offers (SPEC 4.5, M20.9d, ADR-304): the words under it,
// its actions and why one is greyed, the evidence of a mesh that fails the quality gate and of the
// bodies that kept tetrahedra, the saved selection made of what stopped a job, and the Messages
// pane's row with its buttons.

import type { FailureEvidence, MeshQuality, ProjectJob, SimulationSpec, Topology } from "@clearfea/spec";
import fixture from "@clearfea/spec/fixtures/simulation-v1.json";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Dock, MessagePop } from "../src/layout/Dock";
import {
  crossingBodies,
  crossingPairs,
  crossingWarning,
  ELSEWHERE,
  failureActions,
  fallbackWords,
  JACOBIAN_FAIL,
  listed,
  qualityFailure,
  READ_ONLY,
  reportText,
  STOPPED_NAME,
  stepPresetOf,
  sweepFallback,
  whereWords,
  withStoppedSelection,
} from "../src/layout/failures";
import { messagesOf } from "../src/layout/messages";

afterEach(cleanup);

const MM = 1e-3;
const label = (tag: number) => `Body ${tag} (Bracket)`;

/** A block 40 by 20 by 10 mm (body 1) with a strip 10 by 0.01 mm on its top (face 8) and a short edge (3). */
function topology(): Pick<Topology, "bodies" | "faces" | "edges" | "size" | "smallFeatures"> {
  const face = (tag: number, area: number) => ({ tag, bodies: [1], area, bbox: [0, 0, 0, 0.04, 0.02, 0.01] as [number, number, number, number, number, number] });
  const edge = (tag: number, length: number, faces: number[]) => ({ tag, length, faces, bbox: [0, 0, 0, 0.01, 0.01, 0.01] as [number, number, number, number, number, number] });
  return {
    size: Math.hypot(0.04, 0.02, 0.01),
    bodies: [{ tag: 1, name: "block", volume: 8e-6, faces: [1, 2, 3, 4, 5, 6, 7, 8] }],
    faces: [face(1, 8e-4), face(2, 8e-4), face(3, 4e-4), face(4, 4e-4), face(5, 2e-4), face(6, 2e-4), face(7, 1e-4), face(8, 10 * MM * 0.01 * MM)],
    edges: [edge(1, 0.01, [8, 2]), edge(2, 1e-5, [8, 5]), edge(4, 0.01, [8, 4]), edge(5, 1e-5, [8, 6]), edge(3, 5e-6, [1, 3])],
    smallFeatures: [
      { kind: "sliver_face", tag: 8, value: 0.0098, threshold: 0.05, hint: "A long thin face." },
      { kind: "short_edge", tag: 3, value: 5e-6, threshold: 2e-4, hint: "Shorter than a tenth of the mesh size." },
    ],
  } as Pick<Topology, "bodies" | "faces" | "edges" | "size" | "smallFeatures">;
}

const SIZE: FailureEvidence = { situation: "size", bodies: [1], faces: [5, 6], edges: [], actions: ["local_size", "mesh_size"] };

function job(over: Partial<ProjectJob> = {}): ProjectJob {
  return {
    id: "j1",
    type: "mesh",
    status: "failed",
    stage: null,
    label: "bracket.step",
    geometryId: "g1",
    simulationId: "s1",
    runId: null,
    failureMessage: "Body 1 would get about 3,300 elements.",
    createdAt: "2026-12-17T10:00:00.000Z",
    finishedAt: "2026-12-17T10:01:00.000Z",
    meshId: "m1",
    failureEvidence: SIZE,
    ...over,
  };
}

describe("the words under a stopped mesh's message (SPEC 4.5)", () => {
  it("names the situation, the bodies, faces and edges, and the step a crash was in", () => {
    expect(whereWords(SIZE, label)).toBe("Cannot be meshed at the size asked: Body 1 (Bracket), faces 5 and 6");
    expect(whereWords({ situation: "crash", bodies: [2], faces: [12], edges: [], actions: ["retry", "report"], step: "meshing the faces" }, label)).toBe(
      "The mesher stopped: Body 2 (Bracket), face 12, while meshing the faces",
    );
    expect(whereWords({ situation: "volume", bodies: [1, 2, 3, 4, 5], faces: [], edges: [3], actions: [] }, (t) => `Body ${t}`)).toBe(
      "The mesh does not hold the body: Body 1, Body 2, Body 3, Body 4 and 1 more, edge 3",
    );
    expect(whereWords({ situation: "folded", bodies: [1], faces: [3, 4], edges: [5], actions: ["suppress"] }, label)).toBe(
      "Faces lie on each other: Body 1 (Bracket), faces 3 and 4, edge 5",
    );
    // Nothing named and no step: nothing to say under the words.
    expect(whereWords({ situation: "settings", bodies: [], faces: [], edges: [], actions: ["mesh_size"] }, label)).toBeNull();
    expect(listed([1, 2, 3, 4, 5, 6])).toBe("1, 2, 3, 4 and 2 more");
  });
});

describe("a stopped mesh's actions (SPEC 4.5)", () => {
  const open = { topology: topology(), readOnly: false };

  it("offers Show first, then the worker's actions in its order, each open", () => {
    const actions = failureActions(SIZE, open);
    expect(actions.map((a) => [a.id, a.label, a.unavailable])).toEqual([
      ["show", "Show", null],
      ["local_size", "Local size", null],
      ["mesh_size", "Mesh size", null],
    ]);
  });

  it("takes Fix interferences on the two bodies named (M22.13), and greys every action on tags when the mesh is not the open setup's", () => {
    const crossing: FailureEvidence = { situation: "crossing", bodies: [1, 2], faces: [], edges: [], actions: ["suppress", "fix_interferences"] };
    expect(failureActions(crossing, open).map((a) => [a.id, a.unavailable])).toEqual([
      ["show", null],
      ["suppress", null],
      ["fix_interferences", null],
    ]);
    // It makes a preparation: greyed in an example, on another model, and with one body named.
    expect(failureActions(crossing, { ...open, readOnly: true }).map((a) => [a.id, a.unavailable])).toEqual([
      ["show", null],
      ["suppress", READ_ONLY],
      ["fix_interferences", READ_ONLY],
    ]);
    expect(failureActions(crossing, { topology: null, readOnly: false }).find((a) => a.id === "fix_interferences")?.unavailable).toBe(ELSEWHERE);
    expect(failureActions({ ...crossing, bodies: [1] }, open).find((a) => a.id === "fix_interferences")?.unavailable).toBe("No two bodies are named.");
    const elsewhere = failureActions(SIZE, { topology: null, readOnly: false });
    expect(elsewhere.map((a) => [a.id, a.unavailable])).toEqual([
      ["show", ELSEWHERE],
      ["local_size", ELSEWHERE],
      ["mesh_size", null],
    ]);
  });

  it("greys what changes the setup in a read-only workbench, but not a report", () => {
    const crash: FailureEvidence = { situation: "crash", bodies: [], faces: [], edges: [], actions: ["retry", "report"] };
    expect(failureActions(crash, { topology: topology(), readOnly: true }).map((a) => [a.id, a.unavailable])).toEqual([
      ["retry", READ_ONLY],
      ["report", null],
    ]);
  });

  it("opens Merge faces with a width above the strip's, Collapse edges above the edge's, Defeature with the faces", () => {
    const small: FailureEvidence = { situation: "small_features", bodies: [1], faces: [8], edges: [3], actions: ["merge_faces", "collapse_edges", "defeature", "mesh_size"] };
    const t = topology();
    expect(stepPresetOf("merge_faces", small, t)).toEqual({ preset: { item: "merge", maxWidth: 0.00002 } });
    expect(stepPresetOf("collapse_edges", small, t)).toEqual({ preset: { item: "collapse", maxLength: 0.00001 } });
    expect(stepPresetOf("defeature", small, t)).toEqual({ preset: { item: "defeature", faces: [8] } });
    expect(failureActions(small, open).every((a) => a.unavailable === null)).toBe(true);
    // A face that is no narrow strip cannot be merged: greyed with why; Defeature still takes it.
    const wide: FailureEvidence = { ...small, faces: [1], edges: [] };
    const actions = failureActions({ ...wide, bodies: [] }, open);
    expect(actions.find((a) => a.id === "merge_faces")?.unavailable).toContain("not narrow strips");
    expect(actions.find((a) => a.id === "defeature")?.unavailable).toBeNull();
    // Named on the body alone: its small features are the ones taken.
    expect(stepPresetOf("defeature", { bodies: [1], faces: [], edges: [] }, t)).toEqual({ preset: { item: "defeature", faces: [8] } });
  });

  it("greys a sphere of influence when the mesher did not say where it stopped", () => {
    const flat: FailureEvidence = { situation: "size", bodies: [1], faces: [], edges: [], actions: ["region", "mesh_size"] };
    expect(failureActions(flat, open).find((a) => a.id === "region")?.unavailable).toBe("The mesher did not say where it stopped.");
    expect(failureActions({ ...flat, point: [0.01, 0.02, 0.005] }, open).find((a) => a.id === "region")?.unavailable).toBeNull();
  });

  it("copies a report of the job, its words and what it named", () => {
    expect(reportText(job(), SIZE)).toBe(
      [
        'Mesh job j1 of "bracket.step" failed at 2026-12-17T10:01:00.000Z.',
        "Body 1 would get about 3,300 elements.",
        "Situation: size.",
        "Bodies 1; faces 5, 6; edges -.",
      ].join("\n"),
    );
  });
});

describe("a mesh whose elements fail the quality gate (SPEC 4.5's sixth row)", () => {
  const metric = (name: "jacobian" | "volume" | "aspect", worst: { element: number; body: number; value: number }[]) => ({
    metric: name,
    shape: "tetrahedron" as const,
    count: 100,
    min: 0,
    max: 1,
    mean: 0.5,
    std: 0.1,
    tail: 0.1,
    range: [0, 1] as [number, number],
    histogram: [0, 0, 0, 0, 0, 0, 0, 0, 0, 100] as MeshQuality["shapeHistogram"],
    worst,
  });
  const gate = (verdict: "pass" | "warn" | "fail", failedElements: number) => ({ verdict, failedElements, warnedElements: 0, rules: [] });

  it("counts the failed elements and names the bodies holding them among the worst, never offering acceptance", () => {
    const quality = {
      gate: gate("fail", 3),
      metrics: [
        metric("jacobian", [
          { element: 7, body: 2, value: -0.4 },
          { element: 8, body: 3, value: JACOBIAN_FAIL / 2 },
          { element: 9, body: 1, value: JACOBIAN_FAIL },
        ]),
        metric("volume", [{ element: 10, body: 4, value: 0 }]),
        // A warn row's worst never fails.
        metric("aspect", [{ element: 11, body: 5, value: 1000 }]),
      ],
      bodies: [{ tag: 3, element: "C3D20" as const, elements: 10 }],
    };
    expect(qualityFailure(quality)).toEqual({
      failed: 3,
      evidence: { situation: "quality", bodies: [2, 3, 4], faces: [], edges: [], actions: ["local_size", "mesh_size", "algorithm", "tetrahedra"] },
    });
    const actions = failureActions(qualityFailure(quality)?.evidence as FailureEvidence, { topology: topology(), readOnly: false });
    expect(actions[0]).toMatchObject({ id: "show", label: "Isolate failed elements", unavailable: null });
    expect(actions.map((a) => a.id)).not.toContain("report");
  });

  it("says nothing for a mesh that fails nothing, or that was not graded", () => {
    expect(qualityFailure({ gate: gate("warn", 0) })).toBeNull();
    expect(qualityFailure({})).toBeNull();
    expect(qualityFailure(null)).toBeNull();
    // Duplicate or free nodes alone: the count, nothing named, no local size.
    expect(qualityFailure({ gate: gate("fail", 0), metrics: [] })?.evidence.actions).toEqual(["mesh_size", "algorithm"]);
  });
});

describe("the bodies that asked for hexahedra and kept tetrahedra (SPEC 4.5's second row)", () => {
  it("lists them with their reason and offers tetrahedra, a split and another source face", () => {
    const bodies: MeshQuality["bodies"] = [
      { tag: 1, element: "C3D20", elements: 100 },
      { tag: 2, element: "C3D10", elements: 300, reason: { code: "ends_differ", text: "Its two ends are not alike." } },
      { tag: 3, element: "C3D10", elements: 300, reason: { code: "chosen", text: "Tetrahedra were chosen." }, chosen: true },
    ];
    expect(sweepFallback({ bodies })).toEqual({
      bodies: [{ tag: 2, reason: "Its two ends are not alike." }],
      evidence: { situation: "sweep", bodies: [2], faces: [], edges: [], actions: ["tetrahedra", "split", "source"] },
    });
    expect(sweepFallback({ bodies: bodies.slice(0, 1) })).toBeNull();
    expect(sweepFallback(undefined)).toBeNull();
  });

  it("says a body asked for hexahedra only where its own method is Swept, and names Automatic elsewhere (M22.34)", () => {
    const [two, three] = [
      { tag: 2, reason: "Its two ends are not alike." },
      { tag: 3, reason: "It has no two ends." },
    ];
    const says = (bodies: { tag: number; reason: string }[], ...swept: number[]) =>
      fallbackWords(bodies, swept.length === 0 ? undefined : [{ id: "method-1", name: "Swept", tags: swept, method: "swept" }], (tag) => `Body ${tag}`);
    expect(says([two])).toBe("Automatic meshed Body 2 with tetrahedra: Its two ends are not alike.");
    expect(says([two], 3)).toBe("Automatic meshed Body 2 with tetrahedra: Its two ends are not alike.");
    expect(says([two], 2)).toBe("Body 2 asked for hexahedra and was meshed with tetrahedra: Its two ends are not alike.");
    expect(says([two, three])).toBe("Automatic meshed 2 bodies with tetrahedra. The mesh's Bodies list says why for each.");
    expect(says([two, three], 2, 3)).toBe("2 bodies asked for hexahedra and were meshed with tetrahedra. The mesh's Bodies list says why for each.");
    expect(says([two, three], 3)).toBe("2 bodies were meshed with tetrahedra, 1 of which asked for hexahedra. The mesh's Bodies list says why for each.");
  });
});

describe("bodies that cross each other (SPEC 4.5's fourth row, as ADR-304 reads it)", () => {
  type Crossing = Pick<Topology, "bodies" | "bonds" | "check" | "bondTolerance">;
  const item = (bodies: number[]) => ({ bodies, faces: [], edges: [], value: 1e-9, text: "They overlap." });
  const bond = (bodies: [number, number], overlap: number) => ({ id: `b${bodies.join("")}`, bodies, faces: [1, 2], area: 1e-4, gap: 0, overlap });
  /** Bodies 1 to 4: 1 and 2 cross 1 mm deep, 1 and 3 by a fit of 0.05 mm, and 2 with 9, which the preparation no longer holds. */
  function crossing(rows = [item([1, 2]), item([1, 3]), item([2, 9])]): Crossing {
    return {
      bodies: [1, 2, 3, 4].map((tag) => ({ tag, faces: [] })),
      bonds: [bond([3, 1], 0.05 * MM), bond([1, 2], 0)],
      bondTolerance: 0.1 * MM,
      check: { blocked: false, checks: [{ check: "interferences", level: "warning", result: "warn", value: null, note: null, items: rows }] },
    } as unknown as Crossing;
  }
  const mm = (metres: number) => `${metres / MM} mm`;

  it("names the pairs the check found overlapping, but not an interference fit or a body left out", () => {
    expect(crossingBodies(crossing())).toEqual([[1, 2]]);
    expect(crossingBodies(crossing([item([2, 1]), item([1, 2]), item([4, 3])]))).toEqual([[1, 2], [3, 4]]);
    expect(crossingBodies({ ...crossing(), check: undefined })).toEqual([]);
  });

  it("warns that each is meshed whole, names them, and offers Suppress body; Fix interferences greyed", () => {
    const warning = crossingWarning(crossing(), label, mm);
    expect(warning?.text).toBe(
      "Body 1 (Bracket) and Body 2 (Bracket) cross each other deeper than the bond tolerance of 0.1 mm. Each is meshed whole and they are bonded only where their faces touch, not across the space they share, which is counted twice in the mass. Fix interferences subtracts the smaller from the larger; or remove the overlap in your CAD system, or suppress one of the two.",
    );
    // Crossing 1 mm deep, as E-17's blocks and the pilot heat sink's fins do, the import finds no
    // bond between them at all: nothing passes between the two, which the warning says.
    expect(crossingWarning({ ...crossing(), bonds: [bond([3, 1], 0.05 * MM)] } as unknown as Crossing, label, mm)?.text).toBe(
      "Body 1 (Bracket) and Body 2 (Bracket) cross each other deeper than the bond tolerance of 0.1 mm. Each is meshed whole and no bond joins them, so no load or heat passes from one to the other, and the space they share is counted twice in the mass. Fix interferences subtracts the smaller from the larger; or remove the overlap in your CAD system, or suppress one of the two.",
    );
    expect(warning?.evidence).toEqual({ situation: "crossing", bodies: [1, 2], faces: [], edges: [], actions: ["suppress", "fix_interferences"] });
    const actions = failureActions(warning?.evidence as FailureEvidence, { topology: topology(), readOnly: false });
    expect(actions.map((a) => [a.label, a.unavailable])).toEqual([
      ["Show", null],
      ["Suppress body", null],
      ["Fix interferences", null],
    ]);
    // Pairs with a body the preparation no longer holds name nothing.
    expect(crossingWarning(crossing([item([4, 5]), item([2, 9])]), label, mm)).toBeNull();
    const heatsink = { ...crossing([2, 3, 4].map((n) => item([1, n]))), bonds: [] } as Crossing;
    const fins = crossingWarning({ ...heatsink, bodies: [1, 2, 3, 4, 5].map((tag) => ({ tag, faces: [] })) } as unknown as Crossing, (t) => `Body ${t}`, mm);
    expect(fins?.text).toBe(
      "3 pairs of bodies cross each other deeper than the bond tolerance of 0.1 mm: Body 1 and Body 2; Body 1 and Body 3; Body 1 and Body 4. Each body is meshed whole and no bond joins the two of a pair, so no load or heat passes between them, and the space two share is counted twice in the mass. Fix interferences subtracts the smaller of each pair from the larger; or remove the overlaps in your CAD system, or suppress one body of each pair.",
    );
    const someJoined = { ...heatsink, bodies: [1, 2, 3, 4, 5].map((tag) => ({ tag, faces: [] })), bonds: [bond([1, 2], 0)] } as unknown as Crossing;
    expect(crossingWarning(someJoined, (t) => `Body ${t}`, mm)?.text).toContain(
      "Each body is meshed whole: no bond joins the two bodies of 2 of the pairs, so no load or heat passes between them, the others are bonded only where their faces touch, and the space two share is counted twice in the mass.",
    );
    const allJoined = { ...someJoined, bonds: [bond([1, 2], 0), bond([1, 3], 0), bond([4, 1], 0)] } as unknown as Crossing;
    expect(crossingWarning(allJoined, (t) => `Body ${t}`, mm)?.text).toContain(
      "Each body is meshed whole and bonded to the other of its pair only where their faces touch, not across the space they share, which is counted twice in the mass.",
    );
    expect(fins?.evidence.bodies).toEqual([1, 2, 3, 4]);
    expect(crossingWarning(crossing([item([1, 3])]), label, mm)).toBeNull();
  });

  describe("a body that is in the model twice in the same place (M22.14, ADR-341)", () => {
    const CUBE = 8000 * MM ** 3;
    const solid = (tag: number, volume = CUBE, centre = [10 * MM, 10 * MM, 10 * MM]) => ({ tag, faces: [], volume, fingerprint: { centre, size: volume, type: "solid", neighbours: [] } });
    const found = (bodies: number[], value = CUBE) => ({ ...item(bodies), value });
    /** Two 20 mm cubes in one place, bonded on their six faces, and what the check found. */
    function copied(rows: unknown[], bodies = [solid(1), solid(2)]): Crossing & { size: number } {
      return { ...crossing(rows as never), bodies, bonds: [bond([1, 2], 0)], size: 34.64 * MM } as unknown as Crossing & { size: number };
    }
    const plain = (tag: number) => `Body ${tag}`;

    it("warns of the copy in words of its own, and offers Suppress body with both named", () => {
      const warning = crossingWarning(copied([found([1, 2])]), plain, mm);
      expect(warning?.text).toBe(
        "Body 1 and Body 2 are the same body in the same place, as a body copied onto itself. Both are meshed, so the part is twice as heavy and, bonded face to face, twice as stiff. Suppress one of the two, or delete the copy in your CAD system.",
      );
      expect(warning?.evidence).toEqual({ situation: "crossing", bodies: [1, 2], faces: [], edges: [], actions: ["suppress", "fix_interferences"] });
    });

    it("reads an item of one body, as an import from before wrote of a copy, as the body and its copy", () => {
      // "Bodies 1 and 1 overlap": no Warning came of it, and the part ran twice as stiff.
      const before = copied([found([1, 1])]);
      expect(crossingBodies(before)).toEqual([[1, 2]]);
      expect(crossingPairs(before)).toEqual([{ bodies: [1, 2], copy: true }]);
      expect(crossingWarning(before, plain, mm)?.text).toContain("Body 1 and Body 2 are the same body in the same place");
      // Three in one place: every pair, each once.
      const three = copied([found([1, 1]), found([1, 1]), found([1, 1])], [solid(1), solid(2), solid(3)]);
      expect(crossingBodies(three)).toEqual([[1, 2], [1, 3], [2, 3]]);
      expect(crossingWarning(three, plain, mm)?.text).toBe(
        "3 pairs of bodies are the same body in the same place, as a body copied onto itself: Body 1 and Body 2; Body 1 and Body 3; Body 2 and Body 3. Each copy is meshed too, so its mass is counted again and, bonded face to face, its stiffness. Suppress all but one body of each, or delete the copies in your CAD system.",
      );
      // A body of the same size elsewhere, or of another size in the same place, is not its copy.
      expect(crossingBodies(copied([found([1, 1])], [solid(1), solid(2, CUBE, [40 * MM, 10 * MM, 10 * MM])]))).toEqual([]);
      expect(crossingBodies(copied([found([1, 1])], [solid(1), solid(2, CUBE / 2)]))).toEqual([]);
    });

    it("says a copy and a crossing pair each in its words", () => {
      const both = copied([found([1, 2]), found([1, 3], 200 * MM ** 3), found([2, 3], 200 * MM ** 3)], [solid(1), solid(2), solid(3, 1000 * MM ** 3)]);
      expect(crossingPairs(both)).toEqual([
        { bodies: [1, 2], copy: true },
        { bodies: [1, 3], copy: false },
        { bodies: [2, 3], copy: false },
      ]);
      const text = crossingWarning(both, plain, mm)?.text ?? "";
      expect(text.startsWith("Body 1 and Body 2 are the same body in the same place")).toBe(true);
      expect(text).toContain("2 pairs of bodies cross each other deeper than the bond tolerance of 0.1 mm: Body 1 and Body 3; Body 2 and Body 3.");
    });

    it("does not take a copy moved by less than the bond tolerance for an interference fit", () => {
      // The copy moved 0.05 mm along x: the import bonds the two x faces with that overlap, and
      // the two share 19.95 x 400 mm^3, 99.75 % of each. No Warning came of it.
      const moved = { ...copied([found([1, 2], 7980 * MM ** 3)]), bonds: [bond([1, 2], 0.05 * MM), bond([1, 2], 0)] } as unknown as Crossing;
      expect(crossingPairs(moved)).toEqual([{ bodies: [1, 2], copy: true }]);
      expect(crossingWarning(moved, plain, mm)?.text).toContain("are the same body in the same place");
      // A 3 mm plate and its copy moved 0.05 mm through the thickness share 98.3 %: not said to
      // be one body twice, and no fit either.
      const plate = 4800 * MM ** 3;
      const plates = { ...copied([found([1, 2], 4720 * MM ** 3)], [solid(1, plate), solid(2, plate)]), bonds: [bond([1, 2], 0.05 * MM)] } as unknown as Crossing;
      expect(crossingPairs(plates)).toEqual([{ bodies: [1, 2], copy: false }]);
      // A pin pressed into a hole shares a thin layer of itself, and stays a fit.
      const fit = { ...copied([found([1, 2], 20 * MM ** 3)]), bonds: [bond([1, 2], 0.05 * MM)] } as unknown as Crossing;
      expect(crossingPairs(fit)).toEqual([]);
    });

    it("does not call two different bodies of one volume and centre copies", () => {
      // A Z section and its mirror image: 5000 mm^3 each, sharing the 3000 mm^3 web.
      const zed = 5000 * MM ** 3;
      const zeds = copied([found([1, 2], 3000 * MM ** 3)], [solid(1, zed), solid(2, zed)]);
      expect(crossingPairs(zeds)).toEqual([{ bodies: [1, 2], copy: false }]);
      expect(crossingPairs(copied([found([1, 1], 3000 * MM ** 3)], [solid(1, zed), solid(2, zed)]))).toEqual([{ bodies: [1, 2], copy: false }]);
    });
  });

  it("is a warning in Messages, beside an info note", () => {
    const evidence: FailureEvidence = { situation: "crossing", bodies: [1, 2], faces: [], edges: [], actions: ["suppress", "fix_interferences"] };
    const notes = messagesOf({
      blockers: [],
      statuses: new Map(),
      jobs: [],
      objectOf: (item) => item,
      meshNotes: [
        { id: "m1:fallback", text: "Body 2 asked for hexahedra.", item: "mesh" },
        { id: "m1:crossing", severity: "warning", text: "Body 1 and Body 2 cross each other.", item: "mesh", evidence },
      ],
    });
    expect(notes.map((m) => [m.severity, m.evidence?.situation])).toEqual([
      ["warning", "crossing"],
      ["info", undefined],
    ]);
  });
});

describe("the saved selection made of what stopped a mesh (SPEC 4.5: an auto-created saved selection)", () => {
  const spec = JSON.parse(JSON.stringify(fixture)) as SimulationSpec;

  it("saves the faces in the way, else the bodies, once for the same failure", () => {
    const made = withStoppedSelection(spec, SIZE);
    expect(made?.added).toBe(true);
    const saved = made?.spec.selections?.find((s) => s.id === made.id);
    expect(saved).toMatchObject({ name: STOPPED_NAME, entity: "faces", tags: [5, 6], origin: "manual" });
    // Met again: the same selection, nothing added.
    const again = withStoppedSelection(made?.spec as SimulationSpec, { ...SIZE, faces: [6, 5] });
    expect(again).toEqual({ spec: made?.spec, id: made?.id, added: false });
    // Another failure: another, numbered.
    const bodies = withStoppedSelection(made?.spec as SimulationSpec, { ...SIZE, faces: [] });
    expect(bodies?.spec.selections?.find((s) => s.id === bodies.id)).toMatchObject({ name: `${STOPPED_NAME} 2`, entity: "bodies", tags: [1] });
    expect(withStoppedSelection(spec, { bodies: [], faces: [], edges: [] })).toBeNull();
  });
});

describe("the Messages pane's entry of a stopped mesh (SPEC 4.5, 13.1)", () => {
  const messages = messagesOf({ blockers: [], statuses: new Map(), jobs: [job()], objectOf: (item) => item });

  it("carries the job's evidence, and a pre-run message its own", () => {
    expect(messages[0]?.evidence).toEqual(SIZE);
    const checks = messagesOf({
      blockers: [{ message: "3 elements outside the limits that block a run.", item: "mesh", evidence: { ...SIZE, situation: "quality" } }],
      statuses: new Map(),
      jobs: [job({ failureEvidence: undefined })],
      objectOf: (item) => item,
    });
    expect(checks.map((m) => m.evidence?.situation)).toEqual([undefined, "quality"]);
  });

  it("says what it names under the words and takes each action open, never a greyed one", () => {
    const onAction = vi.fn();
    const failureOf = () => ({ where: whereWords(SIZE, label), actions: failureActions({ ...SIZE, actions: ["local_size", "fix_interferences"] }, { topology: topology(), readOnly: false }) });
    render(<Dock open tab="messages" onOpenChange={vi.fn()} onTabChange={vi.fn()} messages={messages} onGoTo={vi.fn()} failures={{ failureOf, onAction }} log={null} />);
    const row = screen.getByRole("row", { name: /failed/ });
    expect(within(row).getByText("Cannot be meshed at the size asked: Body 1 (Bracket), faces 5 and 6")).toBeTruthy();
    const group = within(row).getByRole("group", { name: "What to try" });
    fireEvent.click(within(group).getByRole("button", { name: "Show" }));
    fireEvent.click(within(group).getByRole("button", { name: "Local size" }));
    const greyed = within(group).getByRole("button", { name: "Fix interferences" });
    expect(greyed.getAttribute("aria-disabled")).toBe("true");
    expect(greyed.getAttribute("title")).toBe("No two bodies are named.");
    fireEvent.click(greyed);
    expect(onAction.mock.calls.map(([, id]) => id)).toEqual(["show", "local_size"]);
  });

  it("says what it names in the pop too", () => {
    render(<MessagePop messages={messages} onGoTo={vi.fn()} onShowAll={vi.fn()} onClose={vi.fn()} failureOf={() => ({ where: "Cannot be meshed at the size asked: Body 1", actions: [] })} />);
    expect(screen.getByText("Cannot be meshed at the size asked: Body 1")).toBeTruthy();
  });
});
