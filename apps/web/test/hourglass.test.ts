// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning for a line load on edges of a body of 20-node hexahedra with reduced integration
// (M21.3, ADR-296): which loads and bodies it names, its words (the deck's), and when it is absent.

import { emptySimulationSpec, type LineLoad, type MeshQuality, type SimulationSpec, type Topology } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { messagesOf } from "../src/layout/messages";
import { hourglassWarnings, lineLoadHourglass } from "../src/setup/hourglass";

// Two bodies: body 1 (faces 1 to 3), body 2 (faces 4 to 6); edge 7 bounds faces 1 and 2, edge 8
// faces 4 and 5, edge 9 face 3 of body 1 and face 4 of body 2 (where they meet).
const TOPOLOGY = {
  version: 1,
  size: 0.2,
  bbox: [0, 0, 0, 0.2, 0.1, 0.1],
  bodies: [
    { tag: 1, volume: 1e-3, faces: [1, 2, 3] },
    { tag: 2, volume: 1e-3, faces: [4, 5, 6] },
  ],
  faces: [1, 2, 3, 4, 5, 6].map((tag) => ({ tag, area: 0.01, bodies: [tag <= 3 ? 1 : 2] })),
  edges: [
    { tag: 7, length: 0.1, faces: [1, 2] },
    { tag: 8, length: 0.1, faces: [4, 5] },
    { tag: 9, length: 0.1, faces: [3, 4] },
  ],
} as unknown as Topology;

const quality = (one: string, two: string) =>
  ({
    bodies: [
      { tag: 1, element: one, elements: 8 },
      { tag: 2, element: two, elements: 900 },
    ],
  }) as unknown as MeshQuality;

const line = (id: string, name: string, edges: number[]): LineLoad => ({
  id,
  type: "line",
  name,
  edges,
  x: { value: 0, unit: "N/mm" },
  y: { value: -1, unit: "N/mm" },
  z: { value: 0, unit: "N/mm" },
});

const spec = (loads: LineLoad[], integration?: "reduced" | "full"): SimulationSpec => {
  const base = emptySimulationSpec("00000000-0000-4000-8000-000000000001", TOPOLOGY);
  return { ...base, mesh: { ...base.mesh, ...(integration === undefined ? {} : { integration }) }, loads };
};

const label = (tag: number) => (tag === 1 ? "Bar" : `Body ${tag}`);

describe("the hourglass Warning of a line load", () => {
  it("has the deck's words: what can go wrong and the three settings that cure it", () => {
    expect(lineLoadHourglass("Edge load", "Bar")).toBe(
      'Line load "Edge load" acts on edges of Bar, which is meshed with 20-node hexahedra with reduced integration (C3D20R). ' +
        "Loaded on a line, they can deform in hourglass patterns that carry no stress, and where the body is one element across " +
        "in two directions the results can be meaningless. Set Elements through the thickness to 2 or more, set Integration of " +
        "hexahedra to Full (C3D20), or mesh that body with tetrahedra.",
    );
  });

  it("names each line load and each hexahedral body its edges bound, in load order", () => {
    const loads = [line("q1", "Top", [7]), line("q2", "Seam", [9, 8])];
    const found = hourglassWarnings(spec(loads), TOPOLOGY, quality("C3D20", "C3D20"), label);
    expect(found.map((w) => [w.load, w.body])).toEqual([
      ["q1", 1],
      ["q2", 1],
      ["q2", 2],
    ]);
    expect(found[0]?.text).toBe(lineLoadHourglass("Top", "Bar"));
    expect(found[2]?.text).toBe(lineLoadHourglass("Seam", "Body 2"));
  });

  it("leaves out tetrahedral bodies, full integration, and meshes without the bodies' record", () => {
    const loads = [line("q1", "Top", [7]), line("q2", "Other", [8])];
    expect(hourglassWarnings(spec(loads), TOPOLOGY, quality("C3D20", "C3D10"), label).map((w) => w.load)).toEqual(["q1"]);
    expect(hourglassWarnings(spec(loads, "full"), TOPOLOGY, quality("C3D20", "C3D20"), label)).toEqual([]);
    expect(hourglassWarnings(spec(loads, "reduced"), TOPOLOGY, quality("C3D20", "C3D20"), label)).toHaveLength(2);
    expect(hourglassWarnings(spec(loads), TOPOLOGY, quality("C3D10", "C3D10"), label)).toEqual([]);
    expect(hourglassWarnings(spec(loads), TOPOLOGY, null, label)).toEqual([]);
  });

  it("in Messages is a Warning that opens the mesh", () => {
    const [w] = hourglassWarnings(spec([line("q1", "Top", [7])]), TOPOLOGY, quality("C3D20", "C3D10"), label);
    const messages = messagesOf({
      blockers: [],
      statuses: new Map(),
      jobs: [],
      objectOf: () => "Mesh 1",
      checks: w === undefined ? [] : [{ id: "m1:hourglass:q1:1", text: w.text, item: "mesh" }],
    });
    expect(messages.map((m) => [m.severity, m.text, m.target])).toEqual([["warning", w?.text, { kind: "item", item: "mesh" }]]);
  });

  it("carries no verdict on the model", () => {
    expect(lineLoadHourglass("Top", "Bar")).not.toMatch(/\b(pass|passes|passed|fail|fails|failed|compliant|unsafe|safe)\b/i);
  });
});

describe("the hourglass Warning of a force on edges or vertices (M21.9)", () => {
  // Edge 7 runs from (0, 0, 0) to (0.1, 0, 0) m; the others from elsewhere.
  const drawn = {
    ...TOPOLOGY,
    edges: [
      { tag: 7, length: 0.1, faces: [1, 2], points: [0, 0, 0, 0.1, 0, 0] },
      { tag: 8, length: 0.1, faces: [4, 5], points: [0.2, 0.1, 0.1, 0.2, 0, 0.1] },
      { tag: 9, length: 0.1, faces: [3, 4], points: [0.1, 0.1, 0, 0.1, 0.1, 0.1] },
    ],
  } as unknown as Topology;
  const n = (value: number) => ({ value, unit: "N" });
  const mm = (value: number) => ({ value, unit: "mm" });
  const force = (id: string, scope: { edges?: number[]; points?: { x: ReturnType<typeof mm>; y: ReturnType<typeof mm>; z: ReturnType<typeof mm> }[] }, suppressed?: true) =>
    ({ id, type: "force", name: id, faces: [], ...scope, x: n(0), y: n(-10), z: n(0), ...(suppressed ? { suppressed } : {}) }) as SimulationSpec["loads"][0];

  it("names a force on edges and a force on a vertex by the edges that end there, in the deck's words", () => {
    const loads = [force("e", { edges: [8] }), force("v", { points: [{ x: mm(100), y: mm(0), z: mm(0) }] })];
    const found = hourglassWarnings({ ...spec([]), loads }, drawn, quality("C3D20", "C3D20"), label);
    expect(found.map((w) => [w.load, w.body])).toEqual([
      ["e", 2],
      ["v", 1],
    ]);
    expect(found[0]?.text).toBe(lineLoadHourglass("e", "Body 2", "Force", "edges"));
    expect(found[1]?.text).toContain('Force "v" acts on vertices of Bar');
    expect(found[1]?.text).toContain("Loaded at a point, they can deform in hourglass patterns");
  });

  it("leaves out a force on faces and a suppressed one", () => {
    const loads = [{ ...force("f", {}), faces: [1] }, force("s", { edges: [7] }, true)];
    expect(hourglassWarnings({ ...spec([]), loads }, drawn, quality("C3D20", "C3D20"), label)).toEqual([]);
  });
});
