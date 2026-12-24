// SPDX-License-Identifier: AGPL-3.0-or-later
// A mesh's elements in words (M22.26, ADR-408): from the types it holds, not its order alone.
import { describe, expect, it } from "vitest";
import { elementWords, type MeshQuality, meshElementTypes, orderWords, runElementTypes } from "../src";

const bodies = (...elements: ("C3D4" | "C3D10" | "C3D20")[]) =>
  ({ bodies: elements.map((element, k) => ({ tag: k + 1, element, elements: 10 })) }) as unknown as MeshQuality;

describe("a mesh's elements in words", () => {
  it("names the elements each body got", () => {
    const swept = meshElementTypes({ order: 2, quality: bodies("C3D20", "C3D20") });
    expect(elementWords(swept)).toBe("quadratic hexahedra (20 nodes)");
    expect(orderWords(2, swept)).toBe("Second (20-node hexahedra)");
    const mixed = meshElementTypes({ order: 2, quality: bodies("C3D10", "C3D20", "C3D10") });
    expect(elementWords(mixed)).toBe("quadratic hexahedra (20 nodes) and tetrahedra (10 nodes)");
    expect(orderWords(2, mixed)).toBe("Second (20-node hexahedra, 10-node tetrahedra)");
  });

  it("reads a mesh recorded without bodies as tetrahedra of its order, as every one before M20.8a was", () => {
    expect(elementWords(meshElementTypes({ order: 2, quality: null }))).toBe("quadratic tetrahedra (10 nodes)");
    expect(elementWords(runElementTypes({ order: 1 }))).toBe("linear tetrahedra (4 nodes)");
    expect(orderWords(1, runElementTypes({ order: 1 }))).toBe("First (4-node tetrahedra)");
  });

  it("reads a run's from the types its view names", () => {
    expect(elementWords(runElementTypes({ order: 2, elementTypes: ["C3D10", "C3D20"] }))).toBe(
      "quadratic hexahedra (20 nodes) and tetrahedra (10 nodes)",
    );
  });
});
