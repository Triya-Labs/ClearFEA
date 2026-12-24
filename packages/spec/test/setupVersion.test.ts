// SPDX-License-Identifier: AGPL-3.0-or-later
// The version of a stored setup (M24.37, ADR-407), which a save names as what its edit started
// from: the same for the same setup however it was written, another for any change of it.
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import { type SimulationSpec, setupVersion, storedSetup, withFingerprints } from "../src";

const spec = fixture as unknown as SimulationSpec;
const face = (tag: number) => ({ tag, type: "plane" as const, area: 0.001, centroid: [0, 0, 0] as [number, number, number], bbox: [0, 0, 0, 1, 1, 1] as [number, number, number, number, number, number], bodies: [1] });
const topology = { size: 1, bodies: [{ tag: 1, volume: 1e-4, faces: [1, 2, 3] }], faces: [face(1), face(2), face(3)] } as unknown as Parameters<typeof storedSetup>[1];

/** The value with every object's keys in the other order, as another writer may store it. */
function reversed(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reversed);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)]));
}

describe("setupVersion", () => {
  it("is the same for the same setup, whatever the order of its keys and after a round trip through JSON", () => {
    const version = setupVersion(spec, "p1");
    expect(version).toMatch(/^[0-9a-f]{8}-\d+$/);
    expect(setupVersion(reversed(spec) as SimulationSpec, "p1")).toBe(version);
    expect(setupVersion(JSON.parse(JSON.stringify(spec)) as SimulationSpec, "p1")).toBe(version);
    // A field left undefined is one that is not stored.
    expect(setupVersion({ ...spec, selections: undefined }, "p1")).toBe(setupVersion(spec, "p1"));
  });

  it("is worked out as pages opened before a release do", () => {
    // Another value here refuses the next save of every page open as the release is deployed.
    expect(setupVersion({ b: [1, 0.5, null], a: "é" } as unknown as SimulationSpec, "p1")).toBe("8a032b52-34");
  });

  it("is another for any change of the setup, of the order of its items or of the preparation", () => {
    const load = spec.loads[0];
    if (load === undefined) throw new Error("The fixture has no load.");
    const versions = [
      setupVersion(spec, "p1"),
      setupVersion(spec, "p2"),
      setupVersion(spec, null),
      setupVersion({ ...spec, loads: [] }, "p1"),
      setupVersion({ ...spec, loads: [{ ...load, name: "Pull 2" }, ...spec.loads.slice(1)] }, "p1"),
      setupVersion({ ...spec, loads: [{ ...load, name: "Tiré à 2 °" }, ...spec.loads.slice(1)] }, "p1"),
      setupVersion({ ...spec, bodies: [...spec.bodies, { tag: 2, material: null }] }, "p1"),
      setupVersion({ ...spec, bodies: [{ tag: 2, material: null }, ...spec.bodies] }, "p1"),
    ];
    expect(new Set(versions).size).toBe(versions.length);
    // A simulation from before preparations names none, stored as null or left out.
    expect(setupVersion(spec, undefined)).toBe(setupVersion(spec, null));
  });
});

describe("storedSetup", () => {
  it("is the setup with the fingerprints of its tags and with its saved selections' tags on what they scope", () => {
    const [load, ...others] = spec.loads;
    const scoped = {
      ...spec,
      selections: [{ id: "selection-1", name: "Ends", entity: "faces", tags: [3, 2], origin: "manual" }],
      loads: [{ ...load, selection: "selection-1", faces: [1] }, ...others],
    } as unknown as SimulationSpec;
    const stored = storedSetup(scoped, topology);
    expect(stored.loads[0]).toMatchObject({ faces: [2, 3] });
    expect(stored.fingerprints).toEqual(withFingerprints(stored, topology).fingerprints);
    // What is stored is stored as it is.
    expect(setupVersion(storedSetup(stored, topology), "p1")).toBe(setupVersion(stored, "p1"));
  });
});
