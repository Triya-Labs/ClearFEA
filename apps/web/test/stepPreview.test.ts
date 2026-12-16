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
    // A named unit whose factor the file does not give is not trusted by its name (M20.48).
    expect(unit("#1=(CONVERSION_BASED_UNIT('INCH',#2)LENGTH_UNIT()NAMED_UNIT(#3));")).toBe("'INCH'");
    expect(unit("#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.KILO.,.METRE.));")).toBe("KILO metre");
    expect(unit("#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));\n#2=(CONVERSION_BASED_UNIT('FOOT',#3)LENGTH_UNIT()NAMED_UNIT(#4));")).toBe(
      "several",
    );
    expect(unit("#1=(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.));")).toBe("none");
  });

  // M20.48, ADR-287: the import job's names and its reading of a file's contexts.
  const MM = "#11=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));";
  const INCH =
    "#16=(CONVERSION_BASED_UNIT('INCH',#17)LENGTH_UNIT()NAMED_UNIT(#18));\n" +
    "#17=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#19);\n#19=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));";
  const context = (id: number, unit: number) =>
    `#${id}=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((#${unit}))REPRESENTATION_CONTEXT('Context #${id}','3D'));`;
  const file = (...lines: string[]) => headerUnit(`DATA;\n${lines.join("\n")}\nENDSEC;`);

  it("knows the millimetre, the centimetre and the metre by their names", () => {
    const named = (name: string, metres: number) =>
      file(
        context(10, 11),
        `#11=(CONVERSION_BASED_UNIT('${name}',#12)LENGTH_UNIT()NAMED_UNIT(#13));`,
        `#12=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(${metres}),#14);`,
        "#14=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT($,.METRE.));",
      );
    expect(named("MILLIMETRE", 0.001)).toBe("mm");
    expect(named("mm", 0.001)).toBe("mm");
    expect(named("Centimeter", 0.01)).toBe("cm");
    expect(named("METRE", 1)).toBe("m");
    expect(named("THOU", 0.0000254)).toBe("'THOU'");
  });

  it("trusts a unit's name only with the factor OpenCASCADE reads", () => {
    // A 'MILLIMETRE' of 25.4 mm: the import asks for a unit, beside an SI millimetre too.
    const lying = [
      context(10, 11),
      "#11=(CONVERSION_BASED_UNIT('MILLIMETRE',#12)LENGTH_UNIT()NAMED_UNIT(#13));",
      "#12=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#14);",
      "#14=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));",
    ];
    expect(file(...lying)).toBe("'MILLIMETRE'");
    const solid = "#40=MANIFOLD_SOLID_BREP('',#41);\n#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40),#10);";
    expect(file(context(5, 6), "#6=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));", ...lying, solid)).toBe("'MILLIMETRE'");
    // An inch defined by a named millimetre, which OpenCASCADE does not read.
    expect(
      file(
        context(15, 16),
        "#16=(CONVERSION_BASED_UNIT('INCH',#17)LENGTH_UNIT()NAMED_UNIT(#18));",
        "#17=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#19);",
        "#19=(CONVERSION_BASED_UNIT('MILLIMETRE',#20)LENGTH_UNIT()NAMED_UNIT(#18));",
        "#20=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.001),#21);",
        "#21=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT($,.METRE.));",
      ),
    ).toBe("'INCH'");
  });

  it("reads an inch defined in millimetres as one unit", () => {
    // Before M20.48 the millimetre the inch is defined by made it "several".
    expect(file(context(15, 16), INCH)).toBe("in");
  });

  it("reads the unit of the contexts the bodies use", () => {
    const solid = "#40=MANIFOLD_SOLID_BREP('',#41);\n#60=AXIS2_PLACEMENT_3D('',#61,$,$);";
    const both = [context(10, 11), MM, context(15, 16), INCH, solid];
    // A context nothing uses, even beside a name that reads like a reference to it.
    expect(file(...both, "#1=PRODUCT('part #15','',$,(#2));", "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#10);")).toBe("mm");
    // A top representation in inches holding a placement, the body's in millimetres.
    expect(
      file(...both, "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#10);", "#70=SHAPE_REPRESENTATION('',(#60),#15);"),
    ).toBe("mm");
    expect(
      file(...both, "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#15);", "#70=SHAPE_REPRESENTATION('',(#60),#10);"),
    ).toBe("in");
    // Bodies in two units: no one unit.
    expect(
      file(
        ...both,
        "#41=BREP_WITH_VOIDS('',#42,(#43));",
        "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#10);",
        "#51=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#41,#60),#15);",
      ),
    ).toBe("several");
    // Two contexts nothing uses: as before, no one unit.
    expect(file(...both)).toBe("several");
    // A body whose context names no length unit, beside a top in inches: the import refuses it
    // (M20.49, ADR-290).
    const unitless = "#30=(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((#12))REPRESENTATION_CONTEXT('none','3D'));";
    expect(
      file(...both, unitless, "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#30);", "#70=SHAPE_REPRESENTATION('',(#60),#15);"),
    ).toBe("unitless");
  });

  it("does not read a body in a context of no length unit in another context's unit", () => {
    // M20.49, ADR-290: both kernels read such a body in a unit of their own (the engine's
    // millimetre, Gmsh's metre), so the import refuses it; before, it was read as inches.
    const solid = "#40=MANIFOLD_SOLID_BREP('',#41);\n#60=AXIS2_PLACEMENT_3D('',#61,$,$);";
    const bare = "#30=(GEOMETRIC_REPRESENTATION_CONTEXT(3)REPRESENTATION_CONTEXT('none','3D'));";
    const top = "#70=SHAPE_REPRESENTATION('',(#60),#15);";
    expect(file(context(15, 16), INCH, solid, bare, "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#30);", top)).toBe(
      "unitless",
    );
    // The body in the inch context, the placement alone in the bare one: read in inches.
    expect(
      file(context(15, 16), INCH, solid, bare, "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#15);", "#70=SHAPE_REPRESENTATION('',(#60),#30);"),
    ).toBe("in");
    // No context names a length unit: the import asks for one, as before.
    expect(file(solid, bare, "#50=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#40,#60),#30);")).toBe("none");
  });
});
