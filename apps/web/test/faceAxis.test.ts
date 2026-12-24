// SPDX-License-Identifier: AGPL-3.0-or-later
// The centre and the axis taken from picked faces (M22.35, ADR-419), held to values worked by hand
// on a real import: worker/tests/test_shaft_and_pulley.py draws the model, says its dimensions and
// holds the file to a fresh import. The hand values are in the comments, in millimetres.

import { parseDisplayMesh, type Topology } from "@clearfea/spec";
import { describe, expect, it } from "vitest";
import { axisOf, centreOf, type FaceModel, simplest } from "../src/viewer/faceAxis";
import type { Point3 } from "../src/viewer/measure";
import { readFixture } from "./fixtures";
import { cylinderPatches, meshOfPatches } from "./massModels";

const imported = JSON.parse(new TextDecoder().decode(readFixture("shaft-and-pulley.json"))) as { topology: Topology; display: string };
const topology = imported.topology;
const display = parseDisplayMesh(Uint8Array.from(atob(imported.display), (c) => c.charCodeAt(0)).buffer);
const MODEL: FaceModel = { topology, display };

/** The one face of the model whose centroid is there, in millimetres. */
function faceAt(x: number, y: number, z: number): number {
  const found = topology.faces.filter((f) => Math.hypot(...f.centroid.map((c, i) => c * 1000 - ([x, y, z][i] ?? 0))) < 0.01);
  if (found.length !== 1) throw new Error(`${found.length} faces at ${x}, ${y}, ${z}`);
  return (found[0] as Topology["faces"][number]).tag;
}

// The shaft: radius 12 and length 80 from (25, -40, 10) along (0.6, 0, 0.8), its far end chamfered
// 2 x 45 degrees: the round face is 78 long, its middle 39 from the start; the end is a disc.
const SHAFT = faceAt(25 + 0.6 * 39, -40, 10 + 0.8 * 39);
const END = faceAt(73, -40, 74);
const CHAMFER = topology.faces.find((f) => f.gmshType === "Cone")?.tag as number;
// The pulley: about the line through (200, 0, 60) along y, from y = -50 to y = -30, bore radius 8
// with a keyway 5 wide towards +z. The bore's face covers the turn but for 2 asin(2.5 / 8), so its
// centroid lies 8 sin(b) / b under the axis' far side, b being half the turn it covers.
const HALF_KEYWAY = Math.asin(2.5 / 8);
const BELOW = (8 * Math.sin(Math.PI - HALF_KEYWAY)) / (Math.PI - HALF_KEYWAY);
const BORE = faceAt(200, -40, 60 - BELOW);
const RIM = topology.faces.find((f) => f.type === "cylinder" && Math.abs((f.radius ?? 0) - 0.03) < 1e-9)?.tag as number;

const mm = (p: Point3 | undefined) => p?.map((v) => v * 1000) as number[];
/** The farthest a coordinate is from the hand value, in millimetres. */
const miss = (p: Point3 | undefined, hand: readonly number[]) => Math.max(...mm(p).map((v, i) => Math.abs(v - (hand[i] ?? 0))));

/** The largest coordinate is 230 mm, so single precision and seven digits leave about 0.0001 mm. */
const WITHIN = 2e-4;

function axis(...tags: number[]) {
  const taken = axisOf(tags, MODEL);
  if (taken?.kind !== "axis") throw new Error(taken === null ? "no face" : taken.why);
  return taken;
}

const why = (...tags: number[]) => {
  const taken = axisOf(tags, MODEL);
  return taken?.kind === "none" ? taken.why : null;
};

describe("the centre of picked faces", () => {
  it("is the middle of a shaft's end: (25 + 0.6 x 80, -40, 10 + 0.8 x 80) = (73, -40, 74)", () => {
    const centre = centreOf([END], MODEL);
    expect(centre?.on).toBe("area");
    expect(miss(centre?.point, [73, -40, 74])).toBeLessThan(1e-9);
  });

  it("is on the axis of a bore with a keyway, whose centroid lies 0.885 mm off it: (200, -40, 60)", () => {
    expect(BELOW).toBeCloseTo(0.8853, 4);
    const centre = centreOf([BORE], MODEL);
    expect(centre?.on).toBe("axis");
    expect(miss(centre?.point, [200, -40, 60])).toBeLessThan(WITHIN);
  });

  it("is on the shaft's line at the middle of the area for a round face and its chamfer together", () => {
    // Areas: 2 pi 12 78 at 39 along, and the chamfer's pi (12 + 10) sqrt(8) at 78 + 2 (12 + 2 x 10) / (3 x 22).
    const [side, cone] = [2 * Math.PI * 12 * 78, Math.PI * 22 * Math.sqrt(8)];
    const at = (side * 39 + cone * (78 + (2 * 32) / 66)) / (side + cone);
    const centre = centreOf([SHAFT, CHAMFER], MODEL);
    expect(centre?.on).toBe("axis");
    expect(miss(centre?.point, [25 + 0.6 * at, -40, 10 + 0.8 * at])).toBeLessThan(WITHIN);
  });

  it("is the faces' middle by area where they share no axis", () => {
    // The end's disc, pi 10^2, and the start's, pi 12^2.
    const start = faceAt(25, -40, 10);
    const [a, b] = [100, 144];
    const centre = centreOf([END, start], MODEL);
    expect(centre?.on).toBe("area");
    expect(miss(centre?.point, [(a * 73 + b * 25) / (a + b), -40, (a * 74 + b * 10) / (a + b)])).toBeLessThan(1e-9);
    expect(centreOf([SHAFT, BORE], MODEL)?.on).toBe("area");
  });

  it("is nothing without a face of the model", () => {
    expect(centreOf([], MODEL)).toBeNull();
    expect(centreOf([999], MODEL)).toBeNull();
  });
});

describe("the axis of picked faces", () => {
  it("is a tilted shaft's: through (48.4, -40, 41.2) along (0.6, 0, 0.8)", () => {
    const taken = axis(SHAFT);
    expect(taken.direction).toEqual([0.6, 0, 0.8]);
    expect(miss(taken.point, [48.4, -40, 41.2])).toBeLessThan(WITHIN);
  });

  it("is a pulley's from its bore, its rim or both: through (200, -40, 60) along y", () => {
    for (const tags of [[BORE], [RIM], [BORE, RIM]]) {
      const taken = axis(...tags);
      expect(taken.direction).toEqual([0, 1, 0]);
      expect(miss(taken.point, [200, -40, 60])).toBeLessThan(WITHIN);
    }
  });

  it("is a cone's, from its circular edges, with and without the display mesh", () => {
    // The chamfer from 78 to 80 along the shaft; its area's middle at 78 + 2 x 32 / 66.
    const at = 78 + 64 / 66;
    for (const model of [MODEL, { topology, display: null }]) {
      const taken = axisOf([CHAMFER], model);
      if (taken?.kind !== "axis") throw new Error("no axis");
      expect(taken.direction).toEqual([0.6, 0, 0.8]);
      expect(miss(taken.point, [25 + 0.6 * at, -40, 10 + 0.8 * at])).toBeLessThan(WITHIN);
    }
  });

  it("is one axis for a shaft and its chamfer, and none for a shaft and a pulley", () => {
    expect(axis(SHAFT, CHAMFER).direction).toEqual([0.6, 0, 0.8]);
    expect(why(SHAFT, BORE)).toBe("The faces do not share one axis: select faces about the same axis.");
  });

  it("says which faces have none", () => {
    expect(why(END)).toBe(`Face ${END} is neither cylindrical nor conical.`);
    expect(why(END, SHAFT, faceAt(25, -40, 10))).toBe(`Faces ${[END, faceAt(25, -40, 10)].sort((a, b) => a - b).join(" and ")} are neither cylindrical nor conical.`);
    const flat = topology.faces.filter((f) => f.type === "plane").map((f) => f.tag);
    expect(why(...flat)).toBe(`${flat.length} of the faces are neither cylindrical nor conical.`);
    expect(axisOf([], MODEL)).toBeNull();
  });

  it("cannot be read where neither the display mesh nor an edge tells it", () => {
    const bare = { topology: { ...topology, edges: undefined } as unknown as Topology, display: null };
    expect(axisOf([BORE], bare)).toEqual({ kind: "none", why: `The axis of face ${BORE} cannot be read from the geometry: type it.` });
  });

  it("tells two parallel shafts 0.02 mm apart from one", () => {
    // Two cylinders of radius 10 on the z axis, the second moved along x.
    const moved = (tag: number, dx: number) => {
      const side = cylinderPatches(10, 40, 48).find((p) => p.tag === 3) as ReturnType<typeof cylinderPatches>[number];
      return { ...side, tag, positions: side.positions.map((v, k) => (k % 3 === 0 ? v + dx * 1e-3 : v)) };
    };
    const face = (tag: number, dx: number) =>
      ({ tag, type: "cylinder", gmshType: "Cylinder", area: 2 * Math.PI * 0.01 * 0.04, radius: 0.01, centroid: [dx * 1e-3, 0, 0.02], bodies: [tag] }) as unknown as Topology["faces"][number];
    const pair = (dx: number): FaceModel => ({
      display: meshOfPatches([moved(1, 0), moved(2, dx)]),
      topology: { faces: [face(1, 0), face(2, dx)], bbox: [-0.01, -0.01, 0, 0.01, 0.01, 0.04] } as unknown as Topology,
    });
    expect(axisOf([1, 2], pair(0))?.kind).toBe("axis");
    expect(axisOf([1, 2], pair(0.02))?.kind).toBe("none");
  });
});

describe("the simplest number", () => {
  it("has the fewest decimals within what the value can be off", () => {
    expect(simplest(39.9999992, 2e-6)).toBe(40);
    expect(simplest(72.381818181, 2.3e-5)).toBe(72.3818);
    expect(simplest(0.57735026919, 1e-6)).toBe(0.57735);
    expect(simplest(0.25, 0)).toBe(0.25);
    expect(Object.is(simplest(-1e-9, 1e-6), 0)).toBe(true);
  });
});
