// SPDX-License-Identifier: AGPL-3.0-or-later
// The fingerprints a setup stores beside its tags (SPEC 3.4 rule 1; M20.3d, ADR-228).
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import { fingerprintsOf, runSpec, type SimulationSpec, specReferences, withFingerprints } from "../src";

const printed = (x: number, size: number, type = "Plane") => ({ centre: [x, 0, 0], size, type });

const TOPOLOGY = {
  bodies: [{ tag: 1, fingerprint: printed(0.5, 2, "solid") }],
  faces: [
    { tag: 1, fingerprint: printed(0, 1) },
    { tag: 2, fingerprint: printed(1, 1) },
    { tag: 3, fingerprint: printed(2, 1) },
    // A face of an import from before the engine: no fingerprint, its centroid, area and type.
    { tag: 4, gmshType: "Cylinder", area: 0.5, centroid: [3, 0, 0] },
  ],
  edges: [
    { tag: 7, fingerprint: printed(4, 0.1, "Line") },
    { tag: 8, fingerprint: printed(5, 0.1, "Line") },
  ],
};

function spec(): SimulationSpec {
  const base = JSON.parse(JSON.stringify(fixture)) as SimulationSpec;
  return {
    ...base,
    supports: [{ id: "fixed-1", type: "fixed", name: "Fixed support 1", faces: [1] }],
    loads: [{ id: "pressure-1", type: "pressure", name: "Pressure 1", faces: [2, 4], magnitude: { value: 1, unit: "bar" } }],
    bonds: [{ faces: [2, 3], status: "accepted" }],
    mesh: {
      size: { value: 5, unit: "mm" },
      local: [{ id: "local-1", name: "Edge", scope: "edges", tags: [7], size: { value: 1, unit: "mm" } }],
      divisions: [{ id: "divisions-1", name: "Edge", tags: [8], count: 4 }],
      gaps: [{ id: "gap-1", name: "Gap", faces: [3, 9], cellsAcross: 2 }],
    },
  } as SimulationSpec;
}

describe("fingerprints of a setup's tags", () => {
  it("lists every tag an assignment, a bond or a mesh control names, once, sorted", () => {
    expect(specReferences(spec())).toEqual({ bodies: [1], faces: [1, 2, 3, 4, 9], edges: [7, 8] });
  });

  it("takes each from the topology, a pre-engine face from its centroid, and leaves out a tag the topology lacks", () => {
    const found = fingerprintsOf(spec(), TOPOLOGY);
    expect(found.bodies).toEqual([{ tag: 1, centre: [0.5, 0, 0], size: 2, type: "solid" }]);
    expect(found.faces.map((f) => f.tag)).toEqual([1, 2, 3, 4]);
    expect(found.faces[3]).toEqual({ tag: 4, centre: [3, 0, 0], size: 0.5, type: "Cylinder" });
    expect(found.edges.map((e) => [e.tag, e.type])).toEqual([
      [7, "Line"],
      [8, "Line"],
    ]);
  });

  it("replaces the fingerprints a setup had, and a run's frozen setup leaves them out", () => {
    const stale = { ...spec(), fingerprints: { bodies: [], faces: [{ tag: 1, centre: [9, 9, 9], size: 9, type: "Plane" }], edges: [] } } as SimulationSpec;
    const fresh = withFingerprints(stale, TOPOLOGY);
    expect(fresh.fingerprints?.faces[0]).toEqual({ tag: 1, centre: [0, 0, 0], size: 1, type: "Plane" });
    expect("fingerprints" in runSpec(fresh)).toBe(false);
  });
});
