// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/simulation-v1.json";
import {
  chosenMeshId,
  namedMeshes,
  runSpec,
  type SimulationSpec,
  simulationSpecProblems,
  validateSimulationSpec,
  withMeshes,
} from "../src";

const spec = fixture as SimulationSpec;
const coarse = { id: "mesh-1", name: "Coarse", size: { value: 5, unit: "mm" } };
const fine = { id: "mesh-2", name: "Fine", size: { value: 2, unit: "mm" } };

describe("named meshes (M15.2)", () => {
  it("reads a spec without a list as one mesh called Mesh 1", () => {
    const plain = { ...spec, meshes: undefined };
    expect(namedMeshes(plain).map((m) => [m.id, m.name])).toEqual([["mesh-1", "Mesh 1"]]);
    expect(chosenMeshId(plain)).toBe("mesh-1");
  });

  it("keeps spec.mesh a copy of the chosen mesh, and collapses one plain mesh to no list", () => {
    const two = withMeshes(spec, [coarse, fine], "mesh-2");
    expect(two.mesh).toEqual(fine);
    expect(two.meshes).toEqual([coarse, fine]);
    expect(validateSimulationSpec(two).ok).toBe(true);
    expect(simulationSpecProblems(two)).toEqual([]);
    const one = withMeshes(two, [{ ...fine, id: "mesh-1", name: "Mesh 1" }], "mesh-1");
    expect(one.meshes).toBeUndefined();
    expect(one.mesh).toEqual({ size: { value: 2, unit: "mm" } });
  });

  it("freezes a run's spec without the list", () => {
    const frozen = runSpec(withMeshes(spec, [coarse, fine], "mesh-1"));
    expect(frozen.meshes).toBeUndefined();
    expect(frozen.mesh).toEqual(coarse);
  });

  it("refuses a chosen mesh that is not one of the list, and an unsized mesh by its id", () => {
    const two = withMeshes(spec, [coarse, fine], "mesh-1");
    const drifted = { ...two, mesh: { ...coarse, size: { value: 4, unit: "mm" } } };
    expect(simulationSpecProblems(drifted).map((p) => p.message)).toContain(
      "The mesh a run uses must be one of the simulation's meshes, with the same settings.",
    );
    const unsized = withMeshes(spec, [coarse, { ...fine, size: { value: -1, unit: "mm" } }], "mesh-1");
    expect(simulationSpecProblems(unsized).some((p) => p.item === "mesh-2")).toBe(true);
    const twice = withMeshes(spec, [coarse, { ...fine, id: "mesh-1" }], "mesh-1");
    expect(simulationSpecProblems(twice).length).toBeGreaterThan(0);
  });
});
