// SPDX-License-Identifier: AGPL-3.0-or-later
// The examples' manifest (M19.6a, SPEC 13.4, ADR-181): it matches its schema, each example's view
// is a ViewSettings of view.schema.json, and each example's setup is a SimulationSpec once its
// face names are tags. The STEP files and the faces on them are checked by
// verification/harness/tests/test_examples.py, which reads the geometry.
import { describe, expect, it } from "vitest";
import raw from "../samples/manifest.json";
import bimetalStrip from "../samples/bimetal-strip/spec.json";
import bondedAssembly from "../samples/bonded-assembly/spec.json";
import bracket from "../samples/bracket/spec.json";
import cantileverFrequencies from "../samples/cantilever-frequencies/spec.json";
import flangedPipe from "../samples/flanged-pipe/spec.json";
import heatSink from "../samples/heat-sink/spec.json";
import liftingLug from "../samples/lifting-lug/spec.json";
import nozzleOnShell from "../samples/nozzle-on-shell/spec.json";
import plateWithHole from "../samples/plate-with-hole/spec.json";
import rotatingDisc from "../samples/rotating-disc/spec.json";
import saddleVessel from "../samples/saddle-vessel/spec.json";
import steppedShaft from "../samples/stepped-shaft/spec.json";
import { checkSimulationSpec, materialLibrary, validateExampleManifest, validateSimulationSpec, validateViewSettings } from "../src";

// Each example's spec.json by its folder; an example added to the manifest adds its import here.
const SPECS: Record<string, unknown> = {
  "plate-with-hole": plateWithHole,
  "nozzle-on-shell": nozzleOnShell,
  "flanged-pipe": flangedPipe,
  "lifting-lug": liftingLug,
  "saddle-vessel": saddleVessel,
  "bracket": bracket,
  "stepped-shaft": steppedShaft,
  "cantilever-frequencies": cantileverFrequencies,
  "heat-sink": heatSink,
  "bimetal-strip": bimetalStrip,
  "bonded-assembly": bondedAssembly,
  "rotating-disc": rotatingDisc,
};

type Setup = { supports: { id: string; faces?: string[] }[]; loads: { faces?: string[] }[]; materials: Record<string, unknown>[] };
const setupOf = (folder: string): Setup => JSON.parse(JSON.stringify(SPECS[folder] ?? null));

describe("the examples' manifest", () => {
  const checked = validateExampleManifest(raw);
  if (!checked.ok) throw new Error(`manifest.json: ${checked.errors.join("; ")}`);
  const examples = checked.value.examples;

  it("holds the tutorial plate and the eleven other examples of SPEC 13.4, and no id twice", () => {
    expect(examples.map((example) => example.id)).toEqual(Object.keys(SPECS));
    expect(examples).toHaveLength(12);
    expect(new Set(examples.map((example) => example.id)).size).toBe(examples.length);
  });

  for (const example of examples) {
    describe(example.id, () => {
      const spec = setupOf(example.folder);

      it("has its setup imported here and a view of its result", () => {
        expect(SPECS[example.folder], `${example.folder}/spec.json is imported in this test`).toBeDefined();
        const view = validateViewSettings(example.view);
        if (!view.ok) throw new Error(view.errors.join("; "));
        expect(view.value.result).not.toBeNull();
      });

      it("has a setup that is a SimulationSpec once its faces are tags", () => {
        const names = Object.keys(example.faces);
        const tagged = JSON.parse(JSON.stringify(spec), (key: string, value: unknown) =>
          // A local size on bodies already names them by tag.
          (key === "faces" || key === "tags") && Array.isArray(value)
            ? value.map((name: string | number) => (typeof name === "string" ? names.indexOf(name) + 1 : name))
            : value,
        );
        tagged.geometryId = "geometry";
        const valid = validateSimulationSpec(tagged);
        if (!valid.ok) throw new Error(valid.errors.join("; "));
        expect(() => checkSimulationSpec(tagged)).not.toThrow();
        const used = [...spec.supports, ...spec.loads].flatMap((item) => item.faces ?? []);
        for (const name of used) expect(names, `${name} is named in spec.json`).toContain(name);
      });

      it("names in its checks only faces and supports it has", () => {
        const supports = new Set(spec.supports.map((support) => support.id));
        for (const check of example.checks) {
          if (check.face !== undefined) expect(Object.keys(example.faces)).toContain(check.face);
          if (check.support !== undefined) expect(supports.has(check.support)).toBe(true);
          expect(check.face !== undefined || check.support !== undefined || check.load !== undefined || check.mode !== undefined).toBe(true);
        }
      });
    });
  }

  it("gives the tutorial plate the library's AISI 1025 steel, as the user guide does", () => {
    const spec = setupOf("plate-with-hole");
    const library = materialLibrary.materials.find((material) => material.id === "lib-steel-1025");
    const { id: _ours, ...material } = spec.materials[0] ?? {};
    const { id: _theirs, ...expected } = library ?? {};
    expect(material).toEqual(expected);
  });
});
