// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-or-later
// The STEP preview (M16.3, ADR-140), with the pinned occt-import-js itself on the tutorial plate
// (docs/tutorial/plate_with_hole.py: 300 × 100 × 5 mm with a 10 mm hole through its centre).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import occtimportjs from "occt-import-js";
import { describe, expect, it } from "vitest";
import { headerUnit, looksLikeStep, type OcctResult, previewOf } from "../src/geometry/stepPreview";

const PLATE = resolve(__dirname, "../public/tutorial/plate-with-hole.step");

type Occt = { ReadStepFile: (content: Uint8Array, params: Record<string, unknown> | null) => OcctResult };

describe("the STEP preview", () => {
  it("reads the tutorial plate's bodies, faces, size and volume in metres", async () => {
    const bytes = new Uint8Array(readFileSync(PLATE));
    const text = new TextDecoder("latin1").decode(bytes);
    expect(looksLikeStep(text)).toBe(true);
    expect(headerUnit(text)).toBe("mm");
    const occt = (await occtimportjs()) as Occt;
    const preview = previewOf(occt.ReadStepFile(bytes, { linearUnit: "meter" }), headerUnit(text));
    if (typeof preview === "string") throw new Error(preview);
    expect(preview.bodies).toBe(1);
    expect(preview.faces).toBeGreaterThanOrEqual(7);
    preview.bbox.forEach((v, i) => {
      expect(v).toBeCloseTo([0, 0, 0, 0.3, 0.1, 0.005][i] ?? Number.NaN, 9);
    });
    // 300 × 100 × 5 mm less the hole, π (5 mm)² 5 mm; the facets of the hole make it a little more.
    expect(preview.volume).toBeCloseTo(0.3 * 0.1 * 0.005 - Math.PI * 0.005 ** 2 * 0.005, 8);
    // Every face's triangles use its own run of vertices, which the faces fill without overlap.
    const { faces, indices, positions } = preview.mesh;
    let next = 0;
    for (const face of faces) {
      expect(face.firstVertex).toBe(next);
      next += face.vertexCount;
      for (let k = 3 * face.firstTriangle; k < 3 * (face.firstTriangle + face.triangleCount); k++) {
        expect(indices[k]).toBeGreaterThanOrEqual(face.firstVertex);
        expect(indices[k]).toBeLessThan(face.firstVertex + face.vertexCount);
      }
    }
    expect(next).toBe(positions.length / 3);
  }, 60_000);

  it("refuses what OpenCASCADE cannot read and a file without a solid", () => {
    expect(previewOf({ success: false }, "mm")).toContain("could not be read");
    expect(previewOf({ success: true, meshes: [] }, "mm")).toContain("holds no solid");
    expect(looksLikeStep("﻿\n ISO-10303-21;")).toBe(true);
    expect(looksLikeStep("solid cube\nfacet normal")).toBe(false);
  });

  it("names the header's length unit as the import job reads it", () => {
    const unit = (entity: string) => headerUnit(`DATA;\n${entity}\nENDSEC;`);
    expect(unit("#1 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.) );")).toBe("m");
    expect(unit("#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.CENTI.,.METRE.));")).toBe("cm");
    expect(unit("#1=(CONVERSION_BASED_UNIT('INCH',#2)LENGTH_UNIT()NAMED_UNIT(#3));")).toBe("in");
    expect(unit("#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.KILO.,.METRE.));")).toBe("KILO metre");
    expect(unit("#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));\n#2=(CONVERSION_BASED_UNIT('FOOT',#3)LENGTH_UNIT()NAMED_UNIT(#4));")).toBe(
      "several",
    );
    expect(unit("#1=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));")).toBe("none");
  });
});
