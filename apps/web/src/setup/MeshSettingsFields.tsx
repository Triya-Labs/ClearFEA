// SPDX-License-Identifier: AGPL-3.0-or-later
// The fields of the Mesh panel's Settings beside the global size and order (SPEC 4.1, 4.2, 13.3
// Mesh / Mesh: Settings; M20.10f, ADR-237): fineness and the preset (L1), the method (Automatic
// shown at L1, chosen at L2), and under Advanced the global maximum and minimum, curvature and
// proximity capture, growth, elements through the thickness (L2) and the volume algorithm and the
// hexahedra's integration (L3). Setting a preset's own value by hand makes the preset Custom.

import {
  DEFAULT_CELLS_ACROSS,
  DEFAULT_THROUGH_THICKNESS,
  type ElementOrder,
  type HexIntegration,
  type MeshAlgorithm,
  type MeshMethod,
  type MeshSettings,
  type MeshSizing,
  PRESET_NAMES,
  PRESET_SETTINGS,
  type Quantity,
} from "@clearfea/spec";
import { useRef } from "react";
import { ALGORITHM_NAMES } from "../commands/modes";
import { useSizeUnits } from "../units/sizes";
import { NumberField, QuantityField, ReadRow, SelectField, SliderField, TickField } from "../ui";
import { finenessMaximum, finenessShare, withPreset, withPresetSetting } from "./meshControls";

const PRESET_HINTS: Record<MeshSizing["preset"], string> = {
  mechanical: "For static, thermal and modal runs: element sizes grow by up to 1.5 times from one element to the next.",
  nonlinear: "Finer and more even than Mechanical: a growth of 1.2, half its curvature angle and half its minimum size.",
  custom: "Mechanical's values, with the minimum size, curvature angle or growth set by hand under Advanced.",
};

/** Fineness and the preset (SPEC 4.1, L1): what a Phase 0 linear static needs. */
export function SizingFields({
  sizing,
  size,
  modelSize,
  onChange,
}: {
  sizing: MeshSizing;
  /** The global size entered under Advanced, which then sets the largest element. */
  size: Quantity | null;
  /** The model's diagonal in metres, when known. */
  modelSize: number | null;
  onChange: (sizing: MeshSizing) => void;
}) {
  const units = useSizeUnits();
  const share = (100 * finenessShare(sizing.fineness)).toPrecision(2);
  const largest = modelSize === null ? "" : `: about ${units.length(finenessMaximum(sizing.fineness, { size: modelSize }))} on this model`;
  const hint =
    size !== null
      ? `The global size entered under Advanced (${size.value} ${size.unit}) sets the largest element instead. Clear it to size the mesh by fineness.`
      : `1 is very coarse, 10 very fine. At ${sizing.fineness} the largest element is about ${share} % of the model's diagonal${largest}; curvature and the minimum size follow.`;
  return (
    <>
      <SliderField
        help="meshSettings"
        label="Fineness"
        min={1}
        max={10}
        value={sizing.fineness}
        valueText={`${sizing.fineness} of 10`}
        hint={hint}
        onChange={(fineness) => onChange({ ...sizing, fineness })}
      />
      <SelectField
        help="meshSettings"
        label="Preset"
        value={sizing.preset}
        options={(Object.keys(PRESET_NAMES) as MeshSizing["preset"][]).map((preset) => ({ value: preset, label: PRESET_NAMES[preset] }))}
        hint={PRESET_HINTS[sizing.preset]}
        onChange={(preset) => onChange(withPreset(sizing, preset as MeshSizing["preset"]))}
      />
    </>
  );
}

const METHOD_NAMES: Record<MeshMethod, string> = {
  automatic: "Automatic",
  tetrahedra: "Tetrahedra only",
};

/** The mesh's method (SPEC 4.1: Automatic at L1; the choice at L2, 4.2). */
export function MethodField({
  method,
  chosen,
  order,
  onChange,
}: {
  method: MeshMethod;
  /** Whether the method can be chosen here (Advanced mode). */
  chosen: boolean;
  order: ElementOrder;
  onChange: (method: MeshMethod) => void;
}) {
  const hint =
    method === "tetrahedra"
      ? "Every body gets tetrahedra, unless a method per body asks for swept hexahedra."
      : order === 1
        ? "With first-order elements every body gets tetrahedra: hexahedra are second order only."
        : "Every body that can be swept (from one end face to the other, through the levels of a stack, round an axis, or in blocks cut at its inside corners) is swept with 20-node hexahedra where its sweep holds; every other body gets tetrahedra, with the reason in the mesh's summary.";
  return chosen ? (
    <SelectField
      help="meshMethod"
      label="Method"
      value={method}
      options={(Object.keys(METHOD_NAMES) as MeshMethod[]).map((m) => ({ value: m, label: METHOD_NAMES[m] }))}
      hint={hint}
      onChange={(value) => onChange(value as MeshMethod)}
    />
  ) : (
    <ReadRow name="Method" help="meshMethod" hint={hint}>
      {METHOD_NAMES[method]}
    </ReadRow>
  );
}

const GROWTH_OF: Record<MeshSizing["preset"], string> = { mechanical: "1.5", nonlinear: "1.2", custom: "1.5" };

/** The sizing set's L2 and L3 settings (SPEC 4.2), under the panel's Advanced. */
export function AdvancedSizing({
  mesh,
  sizing,
  chosen,
  onChange,
}: {
  mesh: MeshSettings;
  sizing: MeshSizing;
  /** How many times a preset has been chosen in the list. */
  chosen: number;
  onChange: (changes: Partial<MeshSettings>) => void;
}) {
  const set = (next: MeshSizing) => onChange({ sizing: next });
  const curvature = sizing.curvature ?? true;
  const proximity = sizing.proximity ?? true;
  // A preset chosen in the list clears its own values, and the fields start again from the preset's.
  // Not when a value typed here makes the preset Custom: a field drawn again at its first digit
  // loses the keyboard, and 25 would set 2.
  const fresh = `${chosen}`;
  // The preset a value was typed over. With none of the three set again (a refused text gives back
  // the empty field of before), it is the preset again.
  const over = useRef<{ preset: MeshSizing["preset"]; chosen: number } | null>(null);
  const setOwn = (key: (typeof PRESET_SETTINGS)[number], value: Quantity | number | null) => {
    if (sizing.preset !== "custom") over.current = { preset: sizing.preset, chosen };
    const next = withPresetSetting(sizing, key, value);
    const none = PRESET_SETTINGS.every((setting) => next[setting] == null);
    set(none && over.current?.chosen === chosen ? withPreset(next, over.current.preset) : next);
  };
  return (
    <>
      <QuantityField
        help="meshSettings"
        label="Global size"
        kind="length"
        positive
        value={mesh.size}
        hint="The largest element edge length. Leave it empty for the size fineness gives."
        onChange={(size) => onChange({ size })}
      />
      <QuantityField
        key={`min-${fresh}`}
        help="meshSettings"
        label="Minimum size"
        kind="length"
        positive
        value={sizing.minSize ?? null}
        hint="Empty: the preset's, a twentieth of the largest element. A local size smaller than it is still kept. Setting it makes the preset Custom."
        onChange={(value) => setOwn("minSize", value)}
      />
      <TickField
        help="meshSettings"
        label="Curvature capture"
        checked={curvature}
        hint="Smaller elements on curved faces and edges, so the mesh follows them."
        onChange={(checked) => set({ ...sizing, curvature: checked })}
      />
      {curvature && (
        <NumberField
          key={`angle-${fresh}`}
          help="meshSettings"
          label="Curvature angle (°)"
          value={sizing.curvatureAngle ?? null}
          within={{ min: 3, max: 90 }}
          placeholder="automatic"
          hint="Degrees of arc one element may span. Empty: 36° for second-order elements at fineness 5, finer with the slider. Setting it makes the preset Custom."
          onChange={(value) => setOwn("curvatureAngle", value)}
        />
      )}
      <NumberField
        key={`growth-${fresh}`}
        help="meshSettings"
        label="Growth"
        value={sizing.growth ?? null}
        within={{ min: 1.05, max: 3 }}
        placeholder={GROWTH_OF[sizing.preset]}
        hint="How much larger an element may be than the one beside it. Above 2 the elements in between can come out as slivers. Setting it makes the preset Custom."
        onChange={(value) => setOwn("growth", value)}
      />
      <TickField
        help="meshSettings"
        label="Proximity capture"
        checked={proximity}
        hint="Elements across every narrow gap between faces of a body. On thin parts it can triple the number of elements; turn it off, or use Gap refinement on the gaps that matter."
        onChange={(checked) => set({ ...sizing, proximity: checked })}
      />
      {proximity && (
        <NumberField
          help="meshSettings"
          label="Elements across a gap"
          whole
          value={sizing.cellsAcross ?? DEFAULT_CELLS_ACROSS}
          within={{ min: 1, max: 10 }}
          onChange={(value) => set({ ...sizing, cellsAcross: value ?? DEFAULT_CELLS_ACROSS })}
        />
      )}
      <SelectField
        help="meshSettings"
        label="Volume algorithm"
        value={sizing.algorithm ?? "automatic"}
        options={(Object.keys(ALGORITHM_NAMES) as MeshAlgorithm[]).map((a) => ({ value: a, label: ALGORITHM_NAMES[a] }))}
        hint={
          (sizing.algorithm ?? "automatic") === "hxt"
            ? "HXT is fast on large models, but two meshes made with the same settings may differ."
            : "Program controlled is Delaunay, which gives the same mesh for the same settings."
        }
        onChange={(value) => set({ ...sizing, algorithm: value as MeshAlgorithm })}
      />
    </>
  );
}

const INTEGRATION_NAMES: Record<HexIntegration, string> = {
  reduced: "Reduced (C3D20R)",
  full: "Full (C3D20)",
};

/** The method's L2 and L3 settings (SPEC 4.2, 4.10), under the panel's Advanced. */
export function AdvancedMethod({ mesh, onChange }: { mesh: MeshSettings; onChange: (changes: Partial<MeshSettings>) => void }) {
  const blocks = mesh.blocks !== false;
  return (
    <>
      <div className="prepare-contents" data-testid="mesh-blocks">
        <TickField
          help="meshMethod"
          label="Blocks"
          checked={blocks}
          hint={
            blocks
              ? "A body with no sweep direction, such as an L-bracket, is cut at its inside corners into blocks that are each swept with hexahedra and share their nodes where they meet. The model itself is not cut."
              : "Bodies with no sweep direction get tetrahedra, with that reason in the mesh's summary."
          }
          // Absent means on (M20.8c, ADR-309), so turning it back on leaves the settings as before.
          onChange={(checked) => onChange({ blocks: checked ? undefined : false })}
        />
      </div>
      <NumberField
        help="meshMethod"
        label="Elements through the thickness"
        whole
        value={mesh.throughThickness ?? null}
        within={{ min: 1, max: 20 }}
        placeholder={String(DEFAULT_THROUGH_THICKNESS)}
        hint={`At least this many layers of hexahedra through a thin swept body; ${DEFAULT_THROUGH_THICKNESS} when empty. The thickness is read across the widest part of the body's end face, so a thin flange of a thicker section can get fewer.`}
        onChange={(value) => onChange({ throughThickness: value ?? undefined })}
      />
      <SelectField
        help="meshMethod"
        label="Integration of hexahedra"
        value={mesh.integration ?? "reduced"}
        options={(Object.keys(INTEGRATION_NAMES) as HexIntegration[]).map((k) => ({ value: k, label: INTEGRATION_NAMES[k] }))}
        hint="Reduced is the default for 20-node hexahedra. It changes only the solver input, so the mesh is not made again."
        onChange={(value) => onChange({ integration: value as HexIntegration })}
      />
    </>
  );
}
