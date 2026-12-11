// SPDX-License-Identifier: AGPL-3.0-or-later
// Mass properties (SPEC 3.3; M20.10e, ADR-222) against bodies whose values are worked by hand.

import { describe, expect, it } from "vitest";
import { bodyMass, boxOfFaces, integrateSurface, momentShortfall, totalMass } from "../src/viewer/massProperties";
import { FILLETED_BLOCK_FACES, filletedBlockMesh } from "./filletedBlock";
import { boxesOf, boxPatches, cylinderPatches, meshOfPatches } from "./massModels";

const MM = 1e-3;
const STEEL = 7850;
const ALUMINIUM = 2700;

// The plate: 100 x 60 x 10 mm from the origin, faces 1 to 6.
//   V = 100 x 60 x 10 = 60 000 mm³ = 6e-5 m³
//   m = 7850 x 6e-5 = 0.471 kg
//   centre (50, 30, 5) mm
//   Ixx = m (60² + 10²) / 12 = 0.471 x 3700 / 12 = 145.225 kg·mm² = 1.45225e-4 kg·m²
//   Iyy = m (100² + 10²) / 12 = 0.471 x 10 100 / 12 = 396.425 kg·mm²
//   Izz = m (100² + 60²) / 12 = 0.471 x 13 600 / 12 = 533.8 kg·mm²
//   products 0 (symmetric about its centre)
const plate = boxPatches([0, 0, 0], [100, 60, 10], 1);
// The block on it: 20 x 20 x 20 mm at x 0..20, y 0..20, z 10..30, faces 7 to 12, aluminium.
//   V = 8000 mm³, m = 2700 x 8e-6 = 0.0216 kg, centre (10, 10, 20) mm
//   I about its centre = m (20² + 20²) / 12 = 0.0216 x 800 / 12 = 1.44 kg·mm² about every axis
const block = boxPatches([0, 0, 10], [20, 20, 30], 7);
const PLATE = { tag: 1, volume: 6e-5, faces: [1, 2, 3, 4, 5, 6], centre: null };
const BLOCK = { tag: 2, volume: 8e-6, faces: [7, 8, 9, 10, 11, 12], centre: null };

const kgmm2 = (kgm2: number) => kgm2 / (MM * MM);

describe("one body", () => {
  it("gives a box's volume, mass, centre, box and moments of inertia", () => {
    const mesh = meshOfPatches(plate);
    const result = bodyMass(PLATE, boxesOf(plate), mesh, STEEL);
    expect(result.volume).toBe(6e-5);
    expect(result.mass).toBeCloseTo(0.471, 12);
    // The display mesh holds float32 positions: about 1e-7 of the size, so 1e-5 mm here.
    expect(result.centre.map((v) => v / MM)).toEqual([
      expect.closeTo(50, 4),
      expect.closeTo(30, 4),
      expect.closeTo(5, 4),
    ]);
    expect(result.centreFrom).toBe("surface");
    expect(result.box?.lo.map((v) => v / MM)).toEqual([0, 0, 0].map((v) => expect.closeTo(v, 6)));
    expect(result.box?.hi.map((v) => v / MM)).toEqual([100, 60, 10].map((v) => expect.closeTo(v, 4)));
    const inertia = result.inertia;
    expect(inertia).not.toBeNull();
    if (inertia === null) return;
    expect(kgmm2(inertia.ixx)).toBeCloseTo(145.225, 3);
    expect(kgmm2(inertia.iyy)).toBeCloseTo(396.425, 3);
    expect(kgmm2(inertia.izz)).toBeCloseTo(533.8, 3);
    for (const product of [inertia.pxy, inertia.pyz, inertia.pzx]) expect(kgmm2(product)).toBeCloseTo(0, 4);
  });

  it("turns faces wound the wrong way to agree with the rest", () => {
    const mesh = meshOfPatches(plate, [2, 3, 6]);
    const result = bodyMass(PLATE, boxesOf(plate), mesh, STEEL);
    expect(result.problem).toBeNull();
    expect(kgmm2(result.inertia?.izz ?? 0)).toBeCloseTo(533.8, 3);
  });

  it("takes the kernel's centre where the import gives one", () => {
    const result = bodyMass({ ...PLATE, centre: [0.05, 0.03, 0.005] }, boxesOf(plate), meshOfPatches(plate), STEEL);
    expect(result.centre).toEqual([0.05, 0.03, 0.005]);
    expect(result.centreFrom).toBe("kernel");
  });

  it("gives no mass or moments without a density, and still the volume, centre and box", () => {
    const result = bodyMass(PLATE, boxesOf(plate), meshOfPatches(plate), null);
    expect(result.mass).toBeNull();
    expect(result.inertia).toBeNull();
    expect(result.second?.zz).toBeGreaterThan(0);
    expect(result.centre[0] / MM).toBeCloseTo(50, 4);
  });

  it("gives no moments when the surface is not closed", () => {
    const open = plate.filter((patch) => patch.tag !== 6);
    const result = bodyMass(PLATE, boxesOf(plate), meshOfPatches(open), STEEL);
    expect(result.problem).toBe("open");
    expect(result.inertia).toBeNull();
    expect(result.mass).toBeCloseTo(0.471, 12);
  });

  it("gives no moments when the surface's volume is far from the kernel's", () => {
    const result = bodyMass({ ...PLATE, volume: 7e-5 }, boxesOf(plate), meshOfPatches(plate), STEEL);
    expect(result.problem).toBe("volume");
    expect(result.inertia).toBeNull();
  });

  it("takes a hollow body's cavity away", () => {
    // A 30 mm cube with a 10 mm cube cavity in its middle:
    //   V = 27 000 - 1000 = 26 000 mm³; centre (15, 15, 15) mm
    //   per unit density, Izz = (30⁵ - 10⁵) / 6 mm⁵ = (24 300 000 - 100 000) / 6 = 4 033 333.3 mm⁵
    //   (a cube of side a has ∫(x² + y²) dV = a⁵ / 6 about its centre)
    const outer = boxPatches([0, 0, 0], [30, 30, 30], 1);
    // The cavity's walls wound into the cavity on purpose: the sign comes from the kernel's volume.
    const inner = boxPatches([10, 10, 10], [20, 20, 20], 7);
    const patches = [...outer, ...inner];
    const surface = integrateSurface(meshOfPatches(patches), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 26000 * MM ** 3);
    expect("volume" in surface).toBe(true);
    if (!("volume" in surface)) return;
    expect(surface.volume / MM ** 3).toBeCloseTo(26000, 1);
    expect(surface.centre.map((v) => v / MM)).toEqual([15, 15, 15].map((v) => expect.closeTo(v, 4)));
    expect((surface.second.xx + surface.second.yy) / MM ** 5).toBeCloseTo(4_033_333.333, 0);
  });

  it("scales a faceted cylinder's moments to the kernel's volume", () => {
    // A cylinder r 10 mm, h 40 mm: V = π 100 x 40 = 12 566.37 mm³. Its moments per unit mass:
    //   Izz / m = r² / 2 = 50 mm²; Ixx / m = (3 r² + h²) / 12 = (300 + 1600) / 12 = 158.33 mm².
    // On 64 facets the surface holds 0.16 % less volume, and scaled to the kernel's volume the
    // moment about the axis is the polygon's: r² (2 + cos(2π/64)) / 6 = 100 x 2.995185 / 6
    // = 49.9198 mm², 0.16 % under the circle's.
    const patches = cylinderPatches(10, 40, 64);
    const volume = Math.PI * 100 * 40 * MM ** 3;
    const result = bodyMass({ tag: 1, volume, faces: [1, 2, 3], centre: null }, boxesOf(patches), meshOfPatches(patches), STEEL);
    const mass = STEEL * volume;
    expect(result.problem).toBeNull();
    expect(kgmm2(result.inertia?.izz ?? 0) / mass).toBeCloseTo((100 * (2 + Math.cos((2 * Math.PI) / 64))) / 6, 3);
    expect(Math.abs(kgmm2(result.inertia?.izz ?? 0) / mass - 50) / 50).toBeLessThan(2e-3);
    expect(Math.abs(kgmm2(result.inertia?.ixx ?? 0) / mass - 158.333) / 158.333).toBeLessThan(1e-3);
    expect(result.centre[2] / MM).toBeCloseTo(20, 4);
  });

  it("says how low a cylinder's moments come out at the import's usual facets", () => {
    // The import draws a full turn in about 18 facets (16 at the least): θ = 20°. Scaled to the
    // kernel's volume, the moment about the axis is the polygon's, r² (2 + cos 20°) / 6 per unit
    // mass = 100 x 2.93969 / 6 = 48.995 mm² against the circle's 50: 2.01% low, which is
    // momentShortfall(20°) = (1 - cos 20°) / 3. The corpus's curved bodies measured up to 2.0%.
    const patches = cylinderPatches(10, 40, 18);
    const volume = Math.PI * 100 * 40 * MM ** 3;
    const result = bodyMass({ tag: 1, volume, faces: [1, 2, 3], centre: null }, boxesOf(patches), meshOfPatches(patches), STEEL);
    const mass = STEEL * volume;
    const turn = (2 * Math.PI) / 18;
    expect(result.facetTurn).toBeCloseTo(turn, 5);
    expect(momentShortfall(turn)).toBeCloseTo(0.0201025, 6);
    expect(kgmm2(result.inertia?.izz ?? 0) / mass).toBeCloseTo((100 * (2 + Math.cos(turn))) / 6, 3);
    expect(1 - kgmm2(result.inertia?.izz ?? 0) / mass / 50).toBeCloseTo(momentShortfall(turn), 5);
    // About an axis across, (3 r² + h²) / 12 = 158.33 mm²: the radius's share is short by as
    // much, so the error stays within the shortfall.
    expect(1 - kgmm2(result.inertia?.ixx ?? 0) / mass / 158.333).toBeLessThan(momentShortfall(turn));
    // A box has no facets that turn.
    const plate = boxPatches([0, 0, 0], [100, 60, 10], 1);
    expect(bodyMass({ tag: 1, volume: 6e-5, faces: [1, 2, 3, 4, 5, 6], centre: null }, boxesOf(plate), meshOfPatches(plate), STEEL).facetTurn).toBe(0);
  });

  it("integrates a body with curved faces as the import draws them", () => {
    // The filleted block of the expand tests: 40 x 30 x 20 mm, corners rounded (r 5, 5, 5, 8),
    // 16 facets to a full turn. Cap area 1200 - (1 - π/4)(3 x 25 + 64) = 1170.17 mm², so the
    // kernel's volume is 23 403.5 mm³.
    const volume = (1200 - (1 - Math.PI / 4) * (3 * 25 + 64)) * 20 * MM ** 3;
    const mesh = filletedBlockMesh([1, 4, 8]);
    const surface = integrateSurface(mesh, [...FILLETED_BLOCK_FACES.keys()], volume);
    expect("volume" in surface).toBe(true);
    if (!("volume" in surface)) return;
    // Facets cut a little off each fillet: a quarter turn in four chords from its centre covers
    // 4 x r² sin(22.5°) / 2 = 0.76537 r² of the quarter disc's (π/4) r² = 0.78540 r², so the
    // block loses (0.78540 - 0.76537) x (3 x 25 + 64) x 20 = 55.69 mm³ of its 23 403.5 (0.24 %).
    // The caps' fans step along the same outline, so the surface is exactly that prism.
    const lost = (Math.PI / 4 - 2 * Math.sin(Math.PI / 8)) * (3 * 25 + 64) * 20 * MM ** 3;
    expect(surface.volume / MM ** 3).toBeCloseTo((volume - lost) / MM ** 3, 1);
    // Symmetric in z about its middle.
    expect(surface.centre[2] / MM).toBeCloseTo(10, 4);
  });
});

describe("all bodies together", () => {
  const boxes = new Map([...boxesOf(plate), ...boxesOf(block)]);
  const mesh = meshOfPatches([...plate, ...block]);
  const bodies = [bodyMass(PLATE, boxes, mesh, STEEL), bodyMass(BLOCK, boxes, mesh, ALUMINIUM)];

  it("adds the masses and weights the centre by mass", () => {
    // m = 0.471 + 0.0216 = 0.4926 kg
    // x = (0.471 x 50 + 0.0216 x 10) / 0.4926 = (23.55 + 0.216) / 0.4926 = 48.2460 mm
    // y = (0.471 x 30 + 0.0216 x 10) / 0.4926 = (14.13 + 0.216) / 0.4926 = 29.1230 mm
    // z = (0.471 x 5 + 0.0216 x 20) / 0.4926 = (2.355 + 0.432) / 0.4926 = 5.6577 mm
    const total = totalMass(bodies);
    expect(total.volume / MM ** 3).toBeCloseTo(68000, 6);
    expect(total.mass).toBeCloseTo(0.4926, 12);
    expect(total.centreOf).toBe("mass");
    expect(total.centre.map((v) => v / MM)).toEqual([
      expect.closeTo(48.246, 3),
      expect.closeTo(29.123, 3),
      expect.closeTo(5.6577, 3),
    ]);
    expect(total.box?.hi.map((v) => v / MM)).toEqual([100, 60, 30].map((v) => expect.closeTo(v, 4)));
  });

  it("moves each body's moments to the common centre", () => {
    // Izz = Σ (own Izz + m (dx² + dy²)), from the centre (48.2460, 29.1230):
    //   plate: 533.8 + 0.471 ((1.7540)² + (0.8770)²) = 533.8 + 0.471 x 3.84565 = 535.6113
    //   block: 1.44 + 0.0216 ((-38.2460)² + (-19.1230)²) = 1.44 + 0.0216 x 1828.43 = 40.9341
    //   Izz = 576.5454 kg·mm²
    // Pxy = Σ (own Pxy + m dx dy):
    //   0.471 x 1.7540 x 0.8770 + 0.0216 x (-38.2460) x (-19.1230) = 0.72452 + 15.7974 = 16.5219
    const total = totalMass(bodies);
    expect(kgmm2(total.inertia?.izz ?? 0)).toBeCloseTo(576.545, 1);
    expect(kgmm2(total.inertia?.pxy ?? 0)).toBeCloseTo(16.522, 1);
  });

  it("gives the centre of the volume and no mass when a body has no density", () => {
    // x = (60 000 x 50 + 8000 x 10) / 68 000 = 45.2941 mm
    const total = totalMass([bodies[0], bodyMass(BLOCK, boxes, mesh, null)].flatMap((b) => (b ? [b] : [])));
    expect(total.mass).toBeNull();
    expect(total.inertia).toBeNull();
    expect(total.centreOf).toBe("volume");
    expect(total.centre[0] / MM).toBeCloseTo(45.2941, 3);
  });
});

describe("the box", () => {
  it("is the union of the faces' boxes", () => {
    const box = boxOfFaces([1, 2], new Map([[1, [0, 0, 0, 1, 2, 3]], [2, [-1, 1, 0, 0.5, 4, 1]]]));
    expect(box).toEqual({ lo: [-1, 0, 0], hi: [1, 4, 3] });
    expect(boxOfFaces([9], new Map())).toBeNull();
  });
});
