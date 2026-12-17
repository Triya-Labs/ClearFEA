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
  type Quantity,
} from "@clearfea/spec";
import { useId } from "react";
import { ALGORITHM_NAMES } from "../commands/modes";
import { useSizeUnits } from "../units/sizes";
import { NumberField, QuantityField } from "./fields";
import { WithHelp } from "./help";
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
  const id = useId();
  const units = useSizeUnits();
  const share = (100 * finenessShare(sizing.fineness)).toPrecision(2);
  const largest = modelSize === null ? "" : `: about ${units.length(finenessMaximum(sizing.fineness, { size: modelSize }))} on this model`;
  const hint =
    size !== null
      ? `The global size entered under Advanced (${size.value} ${size.unit}) sets the largest element instead. Clear it to size the mesh by fineness.`
      : `1 is very coarse, 10 very fine. At ${sizing.fineness} the largest element is about ${share} % of the model's diagonal${largest}; curvature and the minimum size follow.`;
  return (
    <>
      <WithHelp topic="meshSettings" label="Fineness">
        <div className="field">
          <label htmlFor={`${id}-fineness`}>Fineness</label>
          <div className="field-slider">
            <span className="field-hint" aria-hidden="true">
              Coarse
            </span>
            <input
              id={`${id}-fineness`}
              type="range"
              min={1}
              max={10}
              step={1}
              value={sizing.fineness}
              aria-valuetext={`${sizing.fineness} of 10`}
              aria-describedby={`${id}-fineness-hint`}
              onChange={(event) => onChange({ ...sizing, fineness: Number(event.target.value) })}
            />
            <span className="field-hint" aria-hidden="true">
              Fine
            </span>
            <output htmlFor={`${id}-fineness`} className="field-value">
              {sizing.fineness}
            </output>
          </div>
          <span id={`${id}-fineness-hint`} className="field-hint">
            {hint}
          </span>
        </div>
      </WithHelp>
      <WithHelp topic="meshSettings" label="Preset">
        <div className="field">
          <label htmlFor={`${id}-preset`}>Preset</label>
          <select
            id={`${id}-preset`}
            value={sizing.preset}
            onChange={(event) => onChange(withPreset(sizing, event.target.value as MeshSizing["preset"]))}
          >
            {(Object.keys(PRESET_NAMES) as MeshSizing["preset"][]).map((preset) => (
              <option key={preset} value={preset}>
                {PRESET_NAMES[preset]}
              </option>
            ))}
          </select>
          <span className="field-hint">{PRESET_HINTS[sizing.preset]}</span>
        </div>
      </WithHelp>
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
  onShowSweepable,
}: {
  method: MeshMethod;
  /** Whether the method can be chosen here (Advanced mode). */
  chosen: boolean;
  order: ElementOrder;
  onChange: (method: MeshMethod) => void;
  onShowSweepable?: () => void;
}) {
  const id = useId();
  const hint =
    method === "tetrahedra"
      ? "Every body gets tetrahedra, unless a method per body asks for swept hexahedra."
      : order === 1
        ? "With first-order elements every body gets tetrahedra: hexahedra are second order only."
        : "Every body that can be swept (from one end face to the other, through the levels of a stack, round an axis, or in blocks cut at its inside corners) is swept with 20-node hexahedra where its sweep holds; every other body gets tetrahedra, with the reason in the mesh's summary.";
  return (
    <WithHelp topic="meshMethod" label="Method">
      <div className="field">
        {chosen ? (
          <>
            <label htmlFor={`${id}-method`}>Method</label>
            <select id={`${id}-method`} value={method} onChange={(event) => onChange(event.target.value as MeshMethod)}>
              {(Object.keys(METHOD_NAMES) as MeshMethod[]).map((m) => (
                <option key={m} value={m}>
                  {METHOD_NAMES[m]}
                </option>
              ))}
            </select>
          </>
        ) : (
          <>
            <span>Method</span>
            <span className="field-value">{METHOD_NAMES[method]}</span>
          </>
        )}
        <span className="field-hint">{hint}</span>
        {onShowSweepable !== undefined && (
          <div className="field-actions">
            <button type="button" onClick={onShowSweepable}>
              Show sweepable bodies
            </button>
          </div>
        )}
      </div>
    </WithHelp>
  );
}

const GROWTH_OF: Record<MeshSizing["preset"], string> = { mechanical: "1.5", nonlinear: "1.2", custom: "1.5" };

/** The sizing set's L2 and L3 settings (SPEC 4.2), under the panel's Advanced. */
export function AdvancedSizing({
  mesh,
  sizing,
  onChange,
}: {
  mesh: MeshSettings;
  sizing: MeshSizing;
  onChange: (changes: Partial<MeshSettings>) => void;
}) {
  const id = useId();
  const set = (next: MeshSizing) => onChange({ sizing: next });
  const curvature = sizing.curvature ?? true;
  const proximity = sizing.proximity ?? true;
  // A preset chosen again clears its own values: the fields start again from the preset's.
  const fresh = `${sizing.preset}`;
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
        onChange={(value) => set(withPresetSetting(sizing, "minSize", value))}
      />
      <WithHelp topic="meshSettings" label="Curvature capture">
        <div className="field">
          <label className="checkbox">
            <input type="checkbox" checked={curvature} onChange={(event) => set({ ...sizing, curvature: event.target.checked })} />
            Curvature capture
          </label>
          <span className="field-hint">Smaller elements on curved faces and edges, so the mesh follows them.</span>
        </div>
      </WithHelp>
      {curvature && (
        <NumberField
          key={`angle-${fresh}`}
          help="meshSettings"
          label="Curvature angle (°)"
          value={sizing.curvatureAngle ?? null}
          within={{ min: 3, max: 90 }}
          placeholder="automatic"
          hint="Degrees of arc one element may span. Empty: 36° for second-order elements at fineness 5, finer with the slider. Setting it makes the preset Custom."
          onChange={(value) => set(withPresetSetting(sizing, "curvatureAngle", value))}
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
        onChange={(value) => set(withPresetSetting(sizing, "growth", value))}
      />
      <WithHelp topic="meshSettings" label="Proximity capture">
        <div className="field">
          <label className="checkbox">
            <input type="checkbox" checked={proximity} onChange={(event) => set({ ...sizing, proximity: event.target.checked })} />
            Proximity capture
          </label>
          <span className="field-hint">
            Elements across every narrow gap between faces of a body. On thin parts it can triple the number of elements;
            turn it off, or use Gap refinement on the gaps that matter.
          </span>
        </div>
      </WithHelp>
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
      <WithHelp topic="meshSettings" label="Volume algorithm">
        <div className="field">
          <label htmlFor={`${id}-algorithm`}>Volume algorithm</label>
          <select
            id={`${id}-algorithm`}
            value={sizing.algorithm ?? "automatic"}
            onChange={(event) => set({ ...sizing, algorithm: event.target.value as MeshAlgorithm })}
          >
            {(Object.keys(ALGORITHM_NAMES) as MeshAlgorithm[]).map((a) => (
              <option key={a} value={a}>
                {ALGORITHM_NAMES[a]}
              </option>
            ))}
          </select>
          <span className="field-hint">
            {(sizing.algorithm ?? "automatic") === "hxt"
              ? "HXT is fast on large models, but two meshes made with the same settings may differ."
              : "Program controlled is Delaunay, which gives the same mesh for the same settings."}
          </span>
        </div>
      </WithHelp>
    </>
  );
}

const INTEGRATION_NAMES: Record<HexIntegration, string> = {
  reduced: "Reduced (C3D20R)",
  full: "Full (C3D20)",
};

/** The method's L2 and L3 settings (SPEC 4.2, 4.10), under the panel's Advanced. */
export function AdvancedMethod({ mesh, onChange }: { mesh: MeshSettings; onChange: (changes: Partial<MeshSettings>) => void }) {
  const id = useId();
  const blocks = mesh.blocks !== false;
  return (
    <>
      <WithHelp topic="meshMethod" label="Blocks">
        <div className="field" data-testid="mesh-blocks">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={blocks}
              // Absent means on (M20.8c, ADR-309), so turning it back on leaves the settings as before.
              onChange={(event) => onChange({ blocks: event.target.checked ? undefined : false })}
            />
            Blocks
          </label>
          <span className="field-hint">
            {blocks
              ? "A body with no sweep direction, such as an L-bracket, is cut at its inside corners into blocks that are each swept with hexahedra and share their nodes where they meet. The model itself is not cut."
              : "Bodies with no sweep direction get tetrahedra, with that reason in the mesh's summary."}
          </span>
        </div>
      </WithHelp>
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
      <WithHelp topic="meshMethod" label="Integration of hexahedra">
        <div className="field">
          <label htmlFor={`${id}-integration`}>Integration of hexahedra</label>
          <select
            id={`${id}-integration`}
            value={mesh.integration ?? "reduced"}
            onChange={(event) => onChange({ integration: event.target.value as HexIntegration })}
          >
            {(Object.keys(INTEGRATION_NAMES) as HexIntegration[]).map((k) => (
              <option key={k} value={k}>
                {INTEGRATION_NAMES[k]}
              </option>
            ))}
          </select>
          <span className="field-hint">
            Reduced is the default for 20-node hexahedra. It changes only the solver input, so the mesh is not made again.
          </span>
        </div>
      </WithHelp>
    </>
  );
}
