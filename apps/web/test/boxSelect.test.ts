// SPDX-License-Identifier: AGPL-3.0-or-later
// Box select, invert and select other (M19.11b, ADR-200) on models whose faces are known: a unit
// cube, and the cube with a plate hidden behind it. The camera is a real three.js camera.
import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import {
  bodiesUnder,
  boxBodies,
  boxEdges,
  boxFaces,
  boxOf,
  boxVertices,
  changed,
  changeOf,
  clickAdds,
  edgesUnder,
  facesInBox,
  facesUnder,
  inverted,
  type Project,
  projectorOf,
  type Rect,
  type Surface,
  verticesUnder,
} from "../src/viewer/boxSelect";
import type { DisplayFace } from "../src/viewer/displayMesh";

type V3 = [number, number, number];

/** A surface of flat quadrilaterals, each one face of two triangles, corners counter-clockwise seen from outside. */
function quads(list: { tag: number; corners: V3[] }[]): Surface {
  const positions: number[] = [];
  const indices: number[] = [];
  const faces: DisplayFace[] = [];
  for (const { tag, corners } of [...list].sort((a, b) => a.tag - b.tag)) {
    const first = positions.length / 3;
    for (const c of corners) positions.push(...c);
    faces.push({ tag, firstVertex: first, vertexCount: 4, firstTriangle: indices.length / 3, triangleCount: 2 });
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), faces };
}

/** The unit cube's faces: 1 +z, 2 −z, 3 +x, 4 −x, 5 +y, 6 −y. */
const CUBE: { tag: number; corners: V3[] }[] = [
  { tag: 1, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { tag: 2, corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
  { tag: 3, corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { tag: 4, corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { tag: 5, corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { tag: 6, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
];
/** A plate of body 2 behind the cube, facing the camera on +z: face 7. */
const PLATE = { tag: 7, corners: [[0.2, 0.2, -1], [0.8, 0.2, -1], [0.8, 0.8, -1], [0.2, 0.8, -1]] as V3[] };
const BODY_OF_FACE = new Map([...CUBE.map((f) => [f.tag, 1] as [number, number]), [7, 2]]);

/** The cube's twelve edges, tags 1 to 12, as two-point polylines. */
const CORNERS: V3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const EDGE_ENDS = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
const EDGES = EDGE_ENDS.map(([a = 0, b = 0], k) => ({ tag: k + 1, points: [...(CORNERS[a] ?? []), ...(CORNERS[b] ?? [])] }));
const VERTICES = CORNERS.map((position, k) => ({ tag: k + 1, position }));

const WIDTH = 800;
const HEIGHT = 600;
const CENTRE: V3 = [0.5, 0.5, 0.5];

function cameraAt(from: V3, at: V3 = CENTRE): PerspectiveCamera {
  const camera = new PerspectiveCamera(35, WIDTH / HEIGHT, 0.01, 100);
  camera.position.set(...from);
  camera.lookAt(...at);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

/** Looking from the iso direction: faces +x, +y and +z are seen, the other three are not. */
const iso = cameraAt([0.5 + 4 * 1, 0.5 + 4 * 0.8, 0.5 + 4 * 1.2]);
const isoProject = projectorOf(iso, WIDTH, HEIGHT);
/** Looking straight down −z from in front of face 1. */
const front = cameraAt([0.5, 0.5, 4], [0.5, 0.5, 0]);
const frontProject = projectorOf(front, WIDTH, HEIGHT);
/** Looking down −z from far away, so what lies behind falls a few pixels from what is in front. */
const farProject = projectorOf(cameraAt([0.5, 0.5, 40], [0.5, 0.5, 0]), WIDTH, HEIGHT);

const TOLERANCE = 0.01;

/** A box around world points on screen, with a margin in pixels (negative to shrink it). */
function around(project: Project, points: readonly V3[], margin = 4): Rect {
  const at = points.map((p) => {
    const s = project(p);
    if (s === null) throw new Error("behind the camera");
    return s;
  });
  return {
    left: Math.min(...at.map((s) => s.x)) - margin,
    top: Math.min(...at.map((s) => s.y)) - margin,
    right: Math.max(...at.map((s) => s.x)) + margin,
    bottom: Math.max(...at.map((s) => s.y)) + margin,
  };
}

const sorted = (tags: number[]) => [...tags].sort((a, b) => a - b);

describe("which way a box is drawn", () => {
  it("left to right takes what is enclosed, right to left what is touched, upwards or down", () => {
    expect(boxOf([10, 20], [110, 80])).toEqual({ rect: { left: 10, top: 20, right: 110, bottom: 80 }, kind: "enclosed" });
    expect(boxOf([10, 80], [110, 20]).kind).toBe("enclosed");
    expect(boxOf([110, 20], [10, 80])).toEqual({ rect: { left: 10, top: 20, right: 110, bottom: 80 }, kind: "touched" });
    expect(boxOf([110, 80], [10, 20]).kind).toBe("touched");
  });

  it("Shift adds, Ctrl or Command removes, and a plain box replaces", () => {
    expect(changeOf({ shiftKey: false, ctrlKey: false, metaKey: false })).toBe("replace");
    expect(changeOf({ shiftKey: true, ctrlKey: false, metaKey: false })).toBe("add");
    expect(changeOf({ shiftKey: false, ctrlKey: true, metaKey: false })).toBe("remove");
    expect(changeOf({ shiftKey: false, ctrlKey: false, metaKey: true })).toBe("remove");
  });

  it("a click with Shift only adds; with Ctrl or Command it toggles, as a plain one does (M22.37)", () => {
    expect(clickAdds({ shiftKey: true, ctrlKey: false, metaKey: false })).toBe(true);
    expect(clickAdds({ shiftKey: false, ctrlKey: false, metaKey: false })).toBe(false);
    expect(clickAdds({ shiftKey: false, ctrlKey: true, metaKey: false })).toBe(false);
    expect(clickAdds({ shiftKey: false, ctrlKey: false, metaKey: true })).toBe(false);
    expect(clickAdds({ shiftKey: true, ctrlKey: true, metaKey: false })).toBe(false);
  });
});

describe("box select on a cube", () => {
  const cube = quads(CUBE);

  it("left to right around the whole cube takes the three faces seen and none of the three behind", () => {
    const rect = around(isoProject, CORNERS);
    const states = facesInBox(cube, isoProject, rect, TOLERANCE);
    expect(sorted(boxFaces(states, "enclosed"))).toEqual([1, 3, 5]);
    // Touching takes the same: the far faces are not seen anywhere.
    expect(sorted(boxFaces(states, "touched"))).toEqual([1, 3, 5]);
  });

  it("a small box inside face 1 touches it alone and encloses nothing", () => {
    const rect = around(isoProject, [[0.4, 0.4, 1], [0.6, 0.6, 1]], -2);
    const states = facesInBox(cube, isoProject, rect, TOLERANCE);
    expect(boxFaces(states, "touched")).toEqual([1]);
    expect(boxFaces(states, "enclosed")).toEqual([]);
  });

  it("a box across the edge between faces 1 and 3 touches both; enclosed takes neither until one is wholly inside", () => {
    const across = around(isoProject, [[0.8, 0.4, 1], [1, 0.6, 0.8]]);
    const states = facesInBox(cube, isoProject, across, TOLERANCE);
    expect(sorted(boxFaces(states, "touched"))).toEqual([1, 3]);
    expect(boxFaces(states, "enclosed")).toEqual([]);
    // Wholly around face 1, and across part of the faces beside it.
    const aroundOne = around(isoProject, CUBE[0]?.corners ?? []);
    const one = facesInBox(cube, isoProject, aroundOne, TOLERANCE);
    expect(boxFaces(one, "enclosed")).toEqual([1]);
    expect(sorted(boxFaces(one, "touched"))).toEqual([1, 3, 5]);
  });

  it("a box beside the cube takes nothing", () => {
    const states = facesInBox(cube, isoProject, { left: 0, top: 0, right: 40, bottom: 40 }, TOLERANCE);
    expect(boxFaces(states, "touched")).toEqual([]);
    expect(boxFaces(states, "enclosed")).toEqual([]);
  });

  it("a hidden face is not taken, and the face it hid is", () => {
    const rect = around(isoProject, CORNERS);
    const states = facesInBox(cube, isoProject, rect, TOLERANCE, { hiddenFaces: new Set([1]) });
    // With face 1 gone the inside of face 2 (−z) is seen through the opening, but turned away.
    expect(sorted(boxFaces(states, "touched"))).toEqual([3, 5]);
  });

  it("the cut plane takes away what lies beyond it", () => {
    const rect = around(isoProject, CORNERS);
    // Cut away z > 0.5: face 1 goes, faces 3 and 5 keep their lower halves and stay inside.
    const states = facesInBox(cube, isoProject, rect, TOLERANCE, { cutAway: (_x, _y, z) => z > 0.5 });
    expect(sorted(boxFaces(states, "enclosed"))).toEqual([3, 5]);
    expect(states.has(1)).toBe(false);
  });

  it("edges: left to right takes the visible edges wholly inside; right to left those it touches", () => {
    const all = around(isoProject, CORNERS);
    // The nine edges seen from the iso direction: all but the three meeting at corner (0,0,0).
    expect(sorted(boxEdges(EDGES, cube, isoProject, all, "enclosed", TOLERANCE))).toEqual([2, 3, 5, 6, 7, 8, 10, 11, 12]);
    // A box over the middle of edge 6 ((1,0,1) to (1,1,1)) alone.
    const middle = around(isoProject, [[1, 0.45, 1], [1, 0.55, 1]], 3);
    expect(boxEdges(EDGES, cube, isoProject, middle, "touched", TOLERANCE)).toEqual([6]);
    expect(boxEdges(EDGES, cube, isoProject, middle, "enclosed", TOLERANCE)).toEqual([]);
  });

  it("vertices: those inside the box and in view, either way", () => {
    const all = around(isoProject, CORNERS);
    // Corner (0,0,0), vertex 1, is behind the cube.
    expect(sorted(boxVertices(VERTICES, cube, isoProject, all, TOLERANCE))).toEqual([2, 3, 4, 5, 6, 7, 8]);
    const corner = around(isoProject, [[1, 1, 1]], 5);
    expect(boxVertices(VERTICES, cube, isoProject, corner, TOLERANCE)).toEqual([7]);
  });
});

describe("an occluded face", () => {
  const model = quads([...CUBE, PLATE]);

  it("a box over everything does not take the plate the cube hides", () => {
    const rect = { left: 0, top: 0, right: WIDTH, bottom: HEIGHT };
    const states = facesInBox(model, frontProject, rect, TOLERANCE);
    expect(boxFaces(states, "touched")).toEqual([1]);
    expect(boxFaces(states, "enclosed")).toEqual([1]);
    expect(boxBodies(states, BODY_OF_FACE, "touched")).toEqual([1]);
    // With the cube's body hidden, the plate is seen and taken.
    const hidden = new Set(CUBE.map((f) => f.tag));
    expect(boxFaces(facesInBox(model, frontProject, rect, TOLERANCE, { hiddenFaces: hidden }), "touched")).toEqual([7]);
  });

  it("select other lists the face seen and the plate behind it, front first", () => {
    const from = front.position.toArray();
    expect(facesUnder(model, from, [0, 0, -1])).toEqual([1, 7]);
    expect(bodiesUnder(facesUnder(model, from, [0, 0, -1]), BODY_OF_FACE)).toEqual([1, 2]);
    // Hidden faces are left out; beside the plate only the cube is met.
    expect(facesUnder(model, from, [0, 0, -1], { hiddenFaces: new Set([1]) })).toEqual([7]);
    expect(facesUnder(model, [0.9, 0.9, 4], [0, 0, -1])).toEqual([1]);
  });

  it("select other for edges and vertices lists those under the pointer, nearest first", () => {
    // Looking down −z, edge 7 ((1,1,1) to (0,1,1)) lies over edge 3 ((1,1,0) to (0,1,0)).
    const pointer = farProject([0.5, 1, 1]);
    if (pointer === null) throw new Error("behind the camera");
    expect(edgesUnder(EDGES, [pointer.x, pointer.y], 10, farProject)).toEqual([7, 3]);
    const corner = farProject([1, 1, 1]);
    if (corner === null) throw new Error("behind the camera");
    // Vertex 7 at (1,1,1) and vertex 3 behind it at (1,1,0); edge 11 joins them.
    expect(verticesUnder(VERTICES, [corner.x, corner.y], 10, farProject)).toEqual([7, 3]);
  });
});

describe("bodies", () => {
  const model = quads([...CUBE, PLATE]);

  it("left to right takes a body when all of it is inside and some of it is seen", () => {
    const states = facesInBox(model, isoProject, around(isoProject, [...CORNERS, ...PLATE.corners]), TOLERANCE);
    expect(sorted(boxBodies(states, BODY_OF_FACE, "enclosed"))).toEqual([1, 2]);
    const cubeOnly = facesInBox(model, isoProject, around(isoProject, CORNERS, -20), TOLERANCE);
    expect(boxBodies(cubeOnly, BODY_OF_FACE, "enclosed")).toEqual([]);
    expect(boxBodies(cubeOnly, BODY_OF_FACE, "touched")).toContain(1);
  });
});

describe("changing the selection", () => {
  it("replaces, adds and removes", () => {
    const was = new Set([1, 2]);
    expect(sorted([...changed(was, [3, 4], "replace")])).toEqual([3, 4]);
    expect(sorted([...changed(was, [2, 3], "add")])).toEqual([1, 2, 3]);
    expect(sorted([...changed(was, [2, 3], "remove")])).toEqual([1]);
    expect(sorted([...was])).toEqual([1, 2]);
  });

  it("inverts among what is shown, and leaves what is hidden as it was", () => {
    expect(sorted([...inverted(new Set([1, 3]), [1, 2, 3, 4, 5])])).toEqual([2, 4, 5]);
    expect(sorted([...inverted(new Set(), [1, 2])])).toEqual([1, 2]);
    // Face 6 is hidden and selected: it stays selected; hidden face 7 is not taken.
    expect(sorted([...inverted(new Set([1, 6]), [1, 2, 3])])).toEqual([2, 3, 6]);
  });
});
