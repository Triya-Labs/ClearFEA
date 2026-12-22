// SPDX-License-Identifier: AGPL-3.0-or-later
// The supports' checks before a run (M21.8, ADR-310) on display meshes drawn here: blocks and a
// shaft, each face its own run of points as display.bin stores them.
import { describe, expect, it } from "vitest";
import {
  type DisplayMesh,
  emptySimulationSpec,
  fitCylinder,
  type HeldTopology,
  heldCheck,
  motionCount,
  type SimulationSpec,
  type Vector3,
} from "../src";

type DrawnFace = { tag: number; points: Vector3[]; triangles: [number, number, number][] };

/** A display mesh of the faces, in tag order, as parseDisplayMesh gives one. */
function displayOf(faces: readonly DrawnFace[]): DisplayMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const runs: DisplayMesh["faces"] = [];
  for (const face of [...faces].sort((a, b) => a.tag - b.tag)) {
    const firstVertex = positions.length / 3;
    const firstTriangle = indices.length / 3;
    for (const p of face.points) positions.push(...p);
    for (const t of face.triangles) indices.push(...t.map((k) => k + firstVertex));
    runs.push({ tag: face.tag, firstVertex, vertexCount: face.points.length, firstTriangle, triangleCount: face.triangles.length });
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), faces: runs } as DisplayMesh;
}

/** A flat face over a grid: corner o, sides u and v, n × n cells, two triangles each. */
function grid(tag: number, o: Vector3, u: Vector3, v: Vector3, n = 4): DrawnFace {
  const points: Vector3[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) points.push([0, 1, 2].map((k) => o[k as 0] + (u[k as 0] * i) / n + (v[k as 0] * j) / n) as unknown as Vector3);
  }
  const triangles: [number, number, number][] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      triangles.push([a, a + 1, a + n + 2], [a, a + n + 2, a + n + 1]);
    }
  }
  return { tag, points, triangles };
}

/** A block's six faces from corner o with sides a, b, c (m), tags first..first+5: x low, x high, y low, y high, z low, z high. */
function block(first: number, o: Vector3, [a, b, c]: Vector3): DrawnFace[] {
  const [x, y, z] = o;
  return [
    grid(first, [x, y, z], [0, 0, c], [0, b, 0]),
    grid(first + 1, [x + a, y, z], [0, b, 0], [0, 0, c]),
    grid(first + 2, [x, y, z], [a, 0, 0], [0, 0, c]),
    grid(first + 3, [x, y + b, z], [0, 0, c], [a, 0, 0]),
    grid(first + 4, [x, y, z], [0, b, 0], [a, 0, 0]),
    grid(first + 5, [x, y, z + c], [a, 0, 0], [0, b, 0]),
  ];
}

/** The six faces of a block's body, typed plane. */
function blockFaces(first: number, body: number): HeldTopology["faces"] {
  return [0, 1, 2, 3, 4, 5].map((k) => ({ tag: first + k, type: "plane", bodies: [body] }));
}

/** A shaft along z: its round face (tag 1, radius r about the axis through ``centre``), its two ends (2, 3). */
function shaft(r: number, length: number, centre: Vector3 = [0, 0, 0], around = 24, along = 6): DrawnFace[] {
  const points: Vector3[] = [];
  for (let j = 0; j <= along; j++) {
    for (let i = 0; i < around; i++) {
      const t = (2 * Math.PI * i) / around;
      points.push([centre[0] + r * Math.cos(t), centre[1] + r * Math.sin(t), centre[2] + (length * j) / along]);
    }
  }
  const triangles: [number, number, number][] = [];
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < around; i++) {
      const [a, b] = [j * around + i, j * around + ((i + 1) % around)];
      triangles.push([a, b, b + around], [a, b + around, a + around]);
    }
  }
  const end = (tag: number, z: number, flip: boolean): DrawnFace => {
    const pts: Vector3[] = [[centre[0], centre[1], centre[2] + z]];
    for (let i = 0; i < around; i++) {
      const t = (2 * Math.PI * i) / around;
      pts.push([centre[0] + r * Math.cos(t), centre[1] + r * Math.sin(t), centre[2] + z]);
    }
    const tris: [number, number, number][] = [];
    for (let i = 0; i < around; i++) {
      const [a, b] = [1 + i, 1 + ((i + 1) % around)];
      tris.push(flip ? [0, b, a] : [0, a, b]);
    }
    return { tag, points: pts, triangles: tris };
  };
  return [{ tag: 1, points, triangles }, end(2, 0, true), end(3, length, false)];
}

const BOX: Vector3 = [0.1, 0.04, 0.02];
const oneBlock: HeldTopology = { bodies: [{ tag: 1 }], faces: blockFaces(1, 1) };
const oneBlockMesh = displayOf(block(1, [0, 0, 0], BOX));

function setup(analysis: SimulationSpec["analysis"], supports: SimulationSpec["supports"], topology: HeldTopology = oneBlock): SimulationSpec {
  return { ...emptySimulationSpec("g", topology as Parameters<typeof emptySimulationSpec>[1]), analysis, supports };
}

const fixed = (id: string, faces: number[], edges?: number[]) => ({ id, type: "fixed", name: id, faces, ...(edges === undefined ? {} : { edges }) }) as SimulationSpec["supports"][0];
const plane = (id: string, faces: number[]) => ({ id, type: "frictionless", name: id, faces }) as SimulationSpec["supports"][0];
const soil = (id: string, faces: number[]) => ({ id, type: "elastic", name: id, faces, stiffness: { value: 50, unit: "MN/m³" } }) as SimulationSpec["supports"][0];
const pull = (id: string, faces: number[], x: number) =>
  ({ id, type: "displacement", name: id, faces, x: { value: x, unit: "mm" }, y: "free", z: "free" }) as SimulationSpec["supports"][0];
const ring = (id: string, faces: number[], radial: string, tangential: string, axial: string) =>
  ({ id, type: "cylindrical", name: id, faces, radial, tangential, axial }) as SimulationSpec["supports"][0];

const errors = (s: SimulationSpec, t: HeldTopology = oneBlock, d: DisplayMesh = oneBlockMesh) =>
  heldCheck(s, t, d).messages.filter((m) => m.severity === "error");

describe("the supports' rigid-body check before a run (M21.8)", () => {
  it("finds a fixed face, or three frictionless faces at right angles, enough", () => {
    expect(heldCheck(setup("linear_static", [fixed("fix", [1])]), oneBlock, oneBlockMesh)).toEqual({ messages: [], rigidModes: null });
    expect(heldCheck(setup("linear_static", [plane("a", [1]), plane("b", [3]), plane("c", [5])]), oneBlock, oneBlockMesh).messages).toEqual([]);
  });

  it("refuses a frictionless face alone with the motions it leaves free, in the deck generator's words", () => {
    const found = errors(setup("linear_static", [plane("sym", [1])]));
    expect(found).toHaveLength(1);
    expect(found[0]?.id).toBe("supports:free:1");
    expect(found[0]?.message).toBe(
      "The supports do not hold the part in place: it can still slide along y, slide along z and turn about the x axis. " +
        "CalculiX would solve this without a warning and give meaningless displacements. Add supports that stop these motions, " +
        "for example a fixed support or frictionless supports on faces facing other directions (an elastic support only resists motion along its faces' normals).",
    );
  });

  it("reads an elastic support as resisting motion along its faces' normals only", () => {
    const found = errors(setup("linear_static", [soil("soil", [5])]));
    expect(found[0]?.message).toContain("it can still slide along x, slide along y and turn about the z axis.");
    expect(errors(setup("linear_static", [soil("soil", [1, 3, 5])]))).toEqual([]);
  });

  it("finds the turn a fixed edge leaves free", () => {
    const topology: HeldTopology = { ...oneBlock, edges: [{ tag: 9, faces: [3, 5], points: [0, 0, 0, 0.05, 0, 0, 0.1, 0, 0] }] };
    const found = errors(setup("linear_static", [fixed("hinge", [], [9])]), topology);
    // A turn about the edge itself, which is no turn about the box's centre: the generator names it so.
    expect(found[0]?.message).toContain("it can still move in 1 other way.");
  });

  it("refuses two supports that ask the points they share to move in different ways", () => {
    const found = errors(setup("linear_static", [fixed("fix", [1]), pull("pull", [3], 1)]));
    expect(found.map((m) => m.id)).toEqual(["supports:conflict:fix:pull"]);
    expect(found[0]?.message).toMatch(
      /^The fixed support "fix" and the prescribed displacement "pull" meet at the point \(0, 0, [0-9.e-]+\) m and ask it to move in different ways\. Change them so that they agree where their faces touch\.$/,
    );
    // Agreeing supports are no conflict: a zero displacement, or a plane at right angles.
    expect(errors(setup("linear_static", [fixed("fix", [1]), pull("pull", [3], 0)]))).toEqual([]);
    expect(errors(setup("linear_static", [fixed("fix", [1]), plane("sym", [3])]))).toEqual([]);
    // An elastic support's springs give way to a displacement where they meet it: no conflict.
    const lift = { ...pull("lift", [1], 0), x: "free", z: { value: 1, unit: "mm" } } as SimulationSpec["supports"][0];
    expect(errors(setup("linear_static", [soil("soil", [5]), lift])).filter((m) => m.id.startsWith("supports:conflict"))).toEqual([]);
  });

  it("tells a modal analysis how many rigid-body modes to expect, without refusing it", () => {
    const free = heldCheck(setup("modal", []), oneBlock, oneBlockMesh);
    expect(free.rigidModes).toBe(6);
    expect(free.messages.map((m) => [m.severity, m.id])).toEqual([["info", "modal:free-free"]]);
    const fewModes = heldCheck({ ...setup("modal", []), modes: 6 }, oneBlock, oneBlockMesh);
    expect(fewModes.messages.map((m) => [m.severity, m.id])).toEqual([
      ["info", "modal:free-free"],
      ["warning", "modal:modes:6"],
    ]);
    const sliding = heldCheck({ ...setup("modal", [plane("sym", [1])]), modes: 10 }, oneBlock, oneBlockMesh);
    expect(sliding.rigidModes).toBe(3);
    expect(sliding.messages.map((m) => [m.severity, m.id])).toEqual([["warning", "modal:free:1"]]);
    expect(sliding.messages[0]?.message).toContain("3 modes are rigid-body modes");
    expect(heldCheck(setup("modal", [fixed("fix", [1])]), oneBlock, oneBlockMesh)).toEqual({ messages: [], rigidModes: 0 });
  });

  it("checks nothing in a steady thermal analysis or without a display mesh", () => {
    expect(heldCheck(setup("steady_thermal", [plane("sym", [1])]), oneBlock, oneBlockMesh)).toEqual({ messages: [], rigidModes: null });
    expect(heldCheck(setup("linear_static", [plane("sym", [1])]), oneBlock, null)).toEqual({ messages: [], rigidModes: null });
  });

  it("leaves to the generator what it cannot read: a face missing, a curved face held frictionless, a value not entered", () => {
    const none = { messages: [], rigidModes: null };
    expect(heldCheck(setup("linear_static", [plane("sym", [7])]), oneBlock, oneBlockMesh)).toEqual(none);
    const curved: HeldTopology = { ...oneBlock, faces: oneBlock.faces.map((f) => (f.tag === 1 ? { ...f, type: "cylinder" } : f)) };
    expect(heldCheck(setup("linear_static", [plane("sym", [1])]), curved, oneBlockMesh)).toEqual(none);
    const unset = { ...pull("pull", [1], 0), x: null } as SimulationSpec["supports"][0];
    expect(heldCheck(setup("linear_static", [unset]), oneBlock, oneBlockMesh)).toEqual(none);
  });
});

describe("cylindrical supports (M21.8 on M21.2's support)", () => {
  const topology: HeldTopology = {
    bodies: [{ tag: 1 }],
    faces: [
      { tag: 1, type: "cylinder", bodies: [1] },
      { tag: 2, type: "plane", bodies: [1] },
      { tag: 3, type: "plane", bodies: [1] },
    ],
  };
  const mesh = displayOf(shaft(0.01, 0.08));

  it("fits the shaft's axis and radius from its display mesh", () => {
    const drawn = shaft(0.025, 0.1, [0.2, -0.1, 0.05])[0] as DrawnFace;
    const n = ([ax, ay, az]: Vector3, [bx, by, bz]: Vector3, [cx, cy, cz]: Vector3): Vector3 => {
      const [u0, u1, u2, v0, v1, v2] = [bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az];
      return [u1 * v2 - u2 * v1, u2 * v0 - u0 * v2, u0 * v1 - u1 * v0];
    };
    const at = (k: number): Vector3 => drawn.points[k] ?? [0, 0, 0];
    const fitted = fitCylinder({
      points: drawn.points,
      triangles: drawn.triangles.map(([a, b, c]) => ({ a, b, c, n: n(at(a), at(b), at(c)) })),
    });
    expect(fitted).not.toBeNull();
    expect(Math.abs(fitted?.axis[2] ?? 0)).toBeCloseTo(1, 9);
    expect(fitted?.radius).toBeCloseTo(0.025, 9);
    expect(fitted?.point[0]).toBeCloseTo(0.2, 9);
    expect(fitted?.point[1]).toBeCloseTo(-0.1, 9);
  });

  it("names the slide along and the turn about the axis a radial-only support leaves free", () => {
    const found = errors(setup("linear_static", [ring("bearing", [1], "fixed", "free", "free")], topology), topology, mesh);
    expect(found[0]?.message).toContain("it can still slide along z and turn about the z axis.");
    expect(found[0]?.message).toContain("Tangential stops a turn about its axis, Axial a slide along it");
    expect(errors(setup("linear_static", [ring("bearing", [1], "fixed", "fixed", "fixed")], topology), topology, mesh)).toEqual([]);
    expect(errors(setup("linear_static", [ring("bearing", [1], "fixed", "free", "free"), plane("end", [2])], topology), topology, mesh)[0]?.message).toContain(
      "it can still turn about the z axis.",
    );
  });

  it("finds a tilted shaft's axis from its facets as the generator does, and names motions along it", () => {
    // Turned 25° about x and moved: the facets' normals lean off the axis, which refining takes out.
    const [c, s] = [Math.cos((25 * Math.PI) / 180), Math.sin((25 * Math.PI) / 180)];
    const turn = (p: Vector3): Vector3 => [p[0] + 0.1, c * p[1] - s * p[2] + 0.03, s * p[1] + c * p[2] + 0.06];
    const tilted = displayOf(shaft(0.01, 0.08, [0, 0, 0], 16, 3).map((f) => ({ ...f, points: f.points.map(turn) })));
    const found = errors(setup("linear_static", [ring("bearing", [1], "fixed", "free", "free")], topology), topology, tilted);
    expect(found[0]?.message).toContain("it can still slide along the axis of face 1 and turn about the axis of face 1.");
    expect(errors(setup("linear_static", [ring("bearing", [1], "fixed", "fixed", "fixed")], topology), topology, tilted)).toEqual([]);
  });

  // The fit goes over every point some dozens of times: a second or two of work, more on a busy runner.
  it("fits a face of more points than a call takes arguments", { timeout: 20_000 }, () => {
    // 1,000 × 141 points: Math.max(...points) throws past about 65,000 in Safari and 120,000 in V8.
    const dense = displayOf(shaft(0.01, 0.08, [0, 0, 0], 1000, 140));
    expect(errors(setup("linear_static", [ring("bearing", [1], "fixed", "fixed", "fixed")], topology), topology, dense)).toEqual([]);
  });

  it("leaves a cylindrical support on a face it cannot fit to the generator", () => {
    expect(heldCheck(setup("linear_static", [ring("flat", [2], "fixed", "free", "free")], topology), topology, mesh)).toEqual({ messages: [], rigidModes: null });
  });
});

describe("bodies bonded together, and apart (M21.8)", () => {
  const two: HeldTopology = {
    bodies: [{ tag: 1 }, { tag: 2 }],
    faces: [...blockFaces(1, 1), ...blockFaces(7, 2)],
    edges: [{ tag: 1, faces: [2, 3], points: [0.1, 0, 0, 0.1, 0, 0.02] }],
    bonds: [{ faces: [2, 7], bodies: [1, 2] }],
  };
  const mesh = displayOf([...block(1, [0, 0, 0], BOX), ...block(7, [0.1, 0, 0], BOX)]);
  const bonded = (supports: SimulationSpec["supports"]) => setup("linear_static", supports, two);
  const apart = (supports: SimulationSpec["supports"]) => ({ ...bonded(supports), bonds: [{ faces: [2, 7] as [number, number], status: "removed" as const }] });

  it("holds both through a tied bond, and says where a support holds nodes of a bonded face", () => {
    expect(errors(bonded([fixed("fix", [1])]), two, mesh)).toEqual([]);
    expect(heldCheck(bonded([fixed("fix", [1])]), two, mesh).messages).toEqual([]);
    const side = heldCheck(bonded([fixed("side", [3])]), two, mesh).messages;
    expect(side.map((m) => [m.severity, m.id])).toEqual([["info", "supports:tied:side"]]);
    expect(side[0]?.message).toBe(
      'Fixed support "side" holds nodes of the bonded pair faces 2 and 7. Where it does, a node of the face that follows is held in the directions the support holds and tied in the others only: the support comes first.',
    );
  });

  it("checks each piece on its own once the bond is removed", () => {
    // Body 2 held by nothing is unheldBodyMessages' to say, not this check's.
    expect(errors(apart([fixed("fix", [1])]), two, mesh)).toEqual([]);
    const found = errors(apart([fixed("fix", [1]), plane("sym", [8])]), two, mesh);
    expect(found.map((m) => m.id)).toEqual(["supports:free:2"]);
    expect(found[0]?.message).toBe(
      "The supports do not hold body 2 in place: it can still slide along y, slide along z and turn about the x axis. Bodies are joined only by the bonds listed under Bonds. " +
        "CalculiX would solve this without a warning and give meaningless displacements. Add supports on each free body, or keep a bond that joins it to a held body.",
    );
  });

  it("finds no conflict where two bodies meshed apart only touch, and one where they share a face", () => {
    // Faces 3 and 9 (each block's y low) meet along x = 0.1 at points of the same coordinates; the
    // two bodies are meshed apart (ADR-058), so those are two nodes, and the generator holds each
    // as its own support asks.
    const twoSupports = [fixed("fix", [3]), pull("pull", [9], 1)];
    expect(errors(bonded(twoSupports), two, mesh)).toEqual([]);
    expect(errors(apart([fixed("fix", [3]), { ...pull("pull", [9], 1), y: { value: 0, unit: "mm" }, z: { value: 0, unit: "mm" } } as SimulationSpec["supports"][0]]), two, mesh)).toEqual([]);
    // Shared topology (M20.6b): face 2 is a face of both bodies and the mesh shares its nodes, so
    // the points where faces 3 and 9 meet are one node each, held two ways.
    const shared: HeldTopology = {
      bodies: [{ tag: 1 }, { tag: 2 }],
      faces: [...blockFaces(1, 1).map((f) => (f.tag === 2 ? { ...f, bodies: [1, 2] } : f)), ...blockFaces(7, 2).filter((f) => f.tag !== 7)],
    };
    const sharedMesh = displayOf([...block(1, [0, 0, 0], BOX), ...block(7, [0.1, 0, 0], BOX).filter((f) => f.tag !== 7)]);
    const found = errors(setup("linear_static", twoSupports, shared), shared, sharedMesh);
    expect(found.map((m) => m.id)).toEqual(["supports:conflict:fix:pull"]);
  });

  it("counts six rigid-body modes for each free piece of a modal analysis", () => {
    const free = heldCheck({ ...apart([fixed("fix", [1])]), analysis: "modal", modes: 10 }, two, mesh);
    expect(free.rigidModes).toBe(6);
    expect(free.messages.map((m) => [m.severity, m.id])).toEqual([["warning", "modal:free:2"]]);
    expect(free.messages[0]?.message).toContain("no support holds body 2 and no bond joins it to a held body, so 6 modes are rigid-body modes");
    expect(heldCheck({ ...apart([]), analysis: "modal" }, two, mesh).rigidModes).toBe(12);
  });
});

describe("motionCount", () => {
  it("counts a motion each, and N for 'move in N other ways'", () => {
    expect(motionCount(["slide along x", "move in 2 other ways"])).toBe(3);
    expect(motionCount([])).toBe(0);
  });
});

describe("symmetry and suppressed supports (M21.9 on M21.8's check)", () => {
  const symmetry = (id: string, faces: number[]) => ({ id, type: "symmetry", name: id, faces }) as SimulationSpec["supports"][0];

  it("reads a symmetry support as a frictionless one", () => {
    expect(heldCheck(setup("linear_static", [symmetry("a", [1]), symmetry("b", [3]), symmetry("c", [5])]), oneBlock, oneBlockMesh).messages).toEqual([]);
    expect(errors(setup("linear_static", [symmetry("sym", [1])])).map((m) => m.id)).toEqual(["supports:free:1"]);
  });

  it("leaves a suppressed support out, as the solve does", () => {
    const held = setup("linear_static", [{ ...fixed("fix", [1]), suppressed: true }, plane("sym", [3])]);
    expect(errors(held).map((m) => m.id)).toEqual(["supports:free:1"]);
    expect(errors(setup("linear_static", [fixed("fix", [1]), { ...pull("move", [1], 1), suppressed: true }]))).toEqual([]);
  });
});
