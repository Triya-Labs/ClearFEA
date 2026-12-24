// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings panels for the setup tree's items (M1.5): a material, a support, a load, and the
// three groups; from M5.1 also the analysis type. Each edit produces a whole new spec, the
// panel's draft, which the caller stores on Enter or when another node opens (M19.12b). Fields
// follow SPEC 13.7's order: the name, then the scope, the values, the axes, and what removes the
// item last; each has its help link.

import {
  type AnalysisType,
  analysisKinds,
  type BearingLoad,
  type CentrifugalLoad,
  type CylindricalComponent,
  cylindricalDirections,
  type DisplacementComponent,
  type DisplayMesh,
  displacementAxes,
  type AccelerationLoad,
  type AxisPoint,
  type ForceLoad,
  forceScope,
  type Formula,
  frequencyRangeProblem,
  type GravityLoad,
  type HydrostaticLoad,
  type IsotropicMaterial,
  type LineLoad,
  type Load,
  loadHasFaces,
  loadKinds,
  loadsTaken,
  type OutputRequests,
  type Outputs,
  outputsOf,
  type PressureFormulaLoad,
  type PressureLoad,
  type Quantity,
  type RemoteLoad,
  type SimulationSpec,
  type Support,
  supportKinds,
  type Topology,
} from "@clearfea/spec";
import { Anchor, Check, CircleDot, Layers, Plus, Settings2, Trash2, Zap } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { levelShown, loadLevel, supportLevel, useMode } from "../commands/modes";
import { fromSi, toSi } from "../units/convert";
import { short } from "../units/sizes";
import { type QuantityKind, useSystemUnit } from "../units/system";
import {
  AxesField,
  BodiesField,
  Button,
  FacesField,
  FloatingCard,
  HelpMark,
  FormulaField,
  Group as Fold,
  Notice,
  NumberField,
  PaneFoot,
  PropertyRow,
  QuantityField,
  RowText,
  scopingOf,
  SelectField,
  TagsField,
  TextField,
  Tick,
  TickField,
  UnitField,
} from "../ui";
import { EmptyState } from "../ui/EmptyState";
import { AddToLoadCase } from "./AddToLoadCase";
import type { HelpTopic } from "./help";
import { VerticesField } from "./MeshPanel";
import { notRising } from "./pasteRows";
import { holdsNothing } from "./picks";
import { PropertyTableField } from "./PropertyTableField";
import "./model.css";
import {
  type Components,
  componentChanges,
  otherVector,
  assignMaterial,
  editMaterial,
  type Group,
  type ItemStatus,
  type LoadType,
  removeItem,
  type SupportType,
  setAnalysis,
  setTemperatureSource,
  scopeItem,
  updateLoad,
  updateSupport,
} from "./spec";
import { AxisRow, CentreRow, type FaceGeometry, useTaken } from "./TakeFromFaces";
import type { MaterialAction } from "./useMaterials";
import type { SaveState } from "./useSimulation";
import type { WorksheetRow } from "./worksheet";

const groupTitles: Record<Group, string> = {
  materials: "Materials",
  supports: "Supports",
  loads: "Loads",
};

const supportAdds: { type: SupportType; label: string }[] = [
  { type: "fixed", label: "Add a fixed support" },
  { type: "displacement", label: "Add a prescribed displacement" },
  { type: "frictionless", label: "Add a frictionless support" },
  { type: "symmetry", label: "Add a symmetry plane" },
  { type: "elastic", label: "Add an elastic support" },
  { type: "cylindrical", label: "Add a cylindrical support" },
];

const loadAdds: { type: LoadType; label: string }[] = [
  { type: "pressure", label: "Add a pressure" },
  { type: "force", label: "Add a force" },
  { type: "remote", label: "Add a remote force and moment" },
  { type: "hydrostatic", label: "Add a hydrostatic pressure" },
  { type: "pressure_formula", label: "Add a pressure by formula" },
  { type: "bearing", label: "Add a bearing load" },
  { type: "line", label: "Add a line load" },
  { type: "gravity", label: "Add gravity" },
  { type: "acceleration", label: "Add an acceleration" },
  { type: "centrifugal", label: "Add a rotational velocity" },
  { type: "temperature", label: "Add a temperature change" },
  { type: "fixed_temperature", label: "Add a fixed temperature" },
  { type: "heat_flux", label: "Add a heat flux" },
  { type: "heat_flow", label: "Add a heat flow" },
  { type: "convection", label: "Add convection" },
  { type: "radiation", label: "Add radiation" },
  { type: "heat_generation", label: "Add heat generation" },
  { type: "insulated", label: "Add perfectly insulated faces" },
];

/** What each analysis type does, in one line (M5.1). */
const analysisHints: Record<AnalysisType, string> = {
  linear_static: "Small displacements of linear elastic bodies under supports and loads: displacements, stresses and reactions.",
  steady_thermal:
    "Steady-state heat conduction: temperatures from fixed temperatures, heat fluxes, convection and radiation on faces and heat generated in bodies; faces with none of them are insulated.",
  thermal_stress:
    "Linear static on temperatures solved by a steady-state heat conduction step, or given by a formula: temperatures, and the displacements, stresses and reactions they cause with the supports and structural loads.",
  modal:
    "Natural frequencies of the bodies as the supports hold them, lowest first, with no loads. A body no support holds vibrates freely: its six rigid-body modes come out at or near zero.",
};

/** One text per choice of a list, behind the list's ? mark: the choice's name, then its words. */
function ChoiceTexts({ choices }: { choices: readonly { name: string; text: string }[] }) {
  return (
    <>
      {choices.map(({ name, text }) => (
        <span key={name} className="model-choice-text">
          <strong>{name}.</strong> {text}
        </span>
      ))}
    </>
  );
}

/**
 * The analysis type (M5.1, ADR-064). Changing it changes only the spec's analysis; supports and
 * loads that do not belong to the new type stay and are marked until deleted. What each type
 * does is behind the list's ? mark (M25.5).
 */
export function AnalysisPanel({
  spec,
  status,
  onChange,
}: {
  spec: SimulationSpec;
  status: ItemStatus | undefined;
  onChange: (spec: SimulationSpec) => void;
}) {
  const kinds = Object.keys(analysisKinds) as AnalysisType[];
  return (
    <FloatingCard title="Analysis settings" icon={<Settings2 size={16} />} className="model-panel">
      <Notes status={status} />
      <Fold title="Definition">
        <SelectField
          help="analysis"
          label="Analysis type"
          value={spec.analysis}
          options={kinds.map((analysis) => ({ value: analysis, label: analysisKinds[analysis] }))}
          hint={<ChoiceTexts choices={kinds.map((analysis) => ({ name: analysisKinds[analysis], text: analysisHints[analysis] }))} />}
          onChange={(analysis) => onChange(setAnalysis(spec, analysis as AnalysisType))}
        />
        {spec.analysis === "thermal_stress" && <TemperatureFields spec={spec} onChange={onChange} />}
        {spec.analysis === "thermal_stress" && (
          <QuantityField
            help="thermal"
            label="Stress-free temperature"
            kind="temperature"
            value={spec.stressFreeTemperature ?? null}
            hint="The temperature at which the bodies have no thermal strain, for example the assembly temperature of 20 °C. Thermal strain is the thermal expansion × (temperature − this temperature)."
            onChange={(stressFreeTemperature) => onChange({ ...spec, stressFreeTemperature })}
          />
        )}
        {spec.analysis === "modal" && (
          <NumberField
            help="modal"
            label="Number of modes"
            value={spec.modes ?? null}
            whole
            range={{ above: 0, below: 100, orEqual: true }}
            hint={
              spec.frequencyRange == null
                ? "How many natural frequencies to find, the lowest first: 1 to 100."
                : "How many natural frequencies to find, the lowest first: 1 to 100. The ones inside the range are kept, so ask for at least as many as lie below its upper bound."
            }
            onChange={(modes) => onChange({ ...spec, modes })}
          />
        )}
        {spec.analysis === "modal" && <FrequencyRangeFields spec={spec} onChange={onChange} />}
        {(spec.analysis === "linear_static" || spec.analysis === "thermal_stress") && (
          <PropertyRow
            name="Large deflection"
            help="analysis"
            hint="The analysis is linear: displacements are taken as small, and the bodies keep their undeformed stiffness and shape. Large deflection comes with the nonlinear analyses."
          >
            <RowText>Off</RowText>
          </PropertyRow>
        )}
      </Fold>
    </FloatingCard>
  );
}

/**
 * A modal analysis's frequency range (SPEC 2.2.2, L2; M21.9, ADR-312): off by default, as Ansys's
 * "Limit Search Range = No". On, the solver still finds the lowest number of modes asked for
 * (CalculiX's search does not move to the range) and keeps those inside it, the lowest first; a
 * bound may be left empty.
 */
function FrequencyRangeFields({ spec, onChange }: { spec: SimulationSpec; onChange: (spec: SimulationSpec) => void }) {
  const mode = useMode();
  const range = spec.frequencyRange ?? null;
  if (range === null && !levelShown(mode, 2)) return null;
  const problem = frequencyRangeProblem(spec);
  return (
    <>
      <TickField
        help="modal"
        label="Frequency range"
        checked={range !== null}
        hint={
          range === null
            ? "Limit the search to a frequency range. Off: the run finds the lowest natural frequencies."
            : "Limit the search to a frequency range. The run finds the lowest modes, as many as asked, and keeps those inside the range, so it can find fewer, and none in a range above them. Leave a bound empty for none on that side."
        }
        onChange={(on) => onChange({ ...spec, frequencyRange: on ? { lower: null, upper: null } : undefined })}
      />
      {range !== null && (
        <>
          <QuantityField
            help="modal"
            label="Lower bound"
            kind="frequency"
            value={range.lower}
            hint="The lowest frequency to keep, 0 or more; empty for none."
            onChange={(lower) => onChange({ ...spec, frequencyRange: { ...range, lower } })}
          />
          <QuantityField
            help="modal"
            label="Upper bound"
            kind="frequency"
            value={range.upper}
            hint="The highest frequency to keep, above the lower bound; empty for none."
            onChange={(upper) => onChange({ ...spec, frequencyRange: { ...range, upper } })}
          />
          {problem !== null && <Notice kind="error">{problem}</Notice>}
        </>
      )}
    </>
  );
}

/**
 * Output requests (SPEC 2.2.1, L2; SPEC 2.1's node after Solver; M21.9, ADR-312): which results a
 * static step writes and its run keeps. Every one by default; the displacement always. The error
 * estimate is read beside the stress, so it goes with it. Simple mode shows them read only.
 */
export function OutputRequestsPanel({
  spec,
  status,
  onChange,
}: {
  spec: SimulationSpec;
  status: ItemStatus | undefined;
  onChange: (spec: SimulationSpec) => void;
}) {
  const editable = levelShown(useMode(), 2);
  const asked = outputsOf(spec);
  const set = (key: keyof Outputs, on: boolean) => {
    const next: OutputRequests = { ...asked, [key]: on };
    // Every request on is the default: the setup keeps none.
    const all = next.stress && next.strain && next.reactions && next.errorEstimate;
    onChange({ ...spec, outputRequests: all ? undefined : next });
  };
  const rows: { key: keyof Outputs; label: string; hint: string }[] = [
    { key: "stress", label: "Stress", hint: "Von Mises, Tresca, principal and component stresses, and the safety factor." },
    { key: "strain", label: "Strain", hint: "Total strain components and the equivalent strain; with temperatures, the mechanical and thermal strain." },
    { key: "reactions", label: "Reactions", hint: "Each support's reaction force and moment, and the balance of loads and reactions." },
    {
      key: "errorEstimate",
      label: "Error estimate",
      hint: asked.stress
        ? "CalculiX's stress error estimate at each node, for judging the mesh."
        : "Read beside the stress: tick Stress to keep it.",
    },
  ];
  return (
    <FloatingCard
      title="Output requests"
      className="model-panel"
      help="outputs"
      hint="What the static step writes and the run keeps. The displacement is always kept. Leaving a result out makes the run's files smaller; the result view, the summary and the report then leave it out too."
    >
      <Notes status={status} />
      <Fold title="Results kept">
        {rows.map(({ key, label, hint }) => (
          <TickField
            key={key}
            help="outputs"
            label={label}
            hint={hint}
            checked={asked[key]}
            disabled={!editable || (key === "errorEstimate" && !asked.stress)}
            onChange={(on) => set(key, on)}
          />
        ))}
      </Fold>
      {!editable && <Notice kind="info">Output requests are an Advanced setting: switch to Advanced mode to change them.</Notice>}
    </FloatingCard>
  );
}

/**
 * Where a thermal stress analysis takes its temperatures (SPEC 2.2.4's L2 choice; M21.14,
 * ADR-293): solved by its thermal step from the thermal loads, or given by a formula T(x, y, z)
 * with the unit of x, y and z and the unit of T. Simple mode shows the choice only once a formula
 * is set, so that what the run uses is never hidden. A formula typed, then left for the thermal
 * step, comes back while the panel stays open.
 */
function TemperatureFields({ spec, onChange }: { spec: SimulationSpec; onChange: (spec: SimulationSpec) => void }) {
  const mode = useMode();
  const lengthUnit = useSystemUnit("length");
  const temperatureUnit = useSystemUnit("temperature");
  const formula = spec.temperatureField?.formula ?? null;
  const [last, setLast] = useState<Formula>(formula ?? { expression: "", lengthUnit, unit: temperatureUnit });
  if (formula === null && !levelShown(mode, 2)) return null;
  const set = (next: Formula) => {
    setLast(next);
    onChange(setTemperatureSource(spec, "formula", next));
  };
  return (
    <>
      <SelectField
        help="thermalStress"
        label="Temperatures"
        value={formula === null ? "thermal_step" : "formula"}
        options={[
          { value: "thermal_step", label: "Solved by the thermal step" },
          { value: "formula", label: "Given by a formula" },
        ]}
        hint={
          <ChoiceTexts
            choices={[
              {
                name: "Solved by the thermal step",
                text: "From the thermal loads: fixed temperatures, heat fluxes, convection, radiation and heat generation.",
              },
              {
                name: "Given by a formula",
                text: "T(x, y, z) at every node, in the global axes, with no thermal step: thermal loads have no effect, and no conductivity is needed.",
              },
            ]}
          />
        }
        onChange={(source) => onChange(setTemperatureSource(spec, source as "thermal_step" | "formula", last))}
      />
      {formula !== null && (
        <>
          <FormulaField
            help="thermalStress"
            label="Temperature formula T(x, y, z)"
            value={formula.expression}
            hint="Numbers, x, y, z and pi with + - * / ^ and parentheses, and sqrt, abs, exp, ln, log10, sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, min and max; angles in radians."
            onChange={(expression) => set({ ...formula, expression })}
          />
          <UnitField
            help="thermalStress"
            label="Unit of x, y and z"
            kind="length"
            value={formula.lengthUnit}
            onChange={(unit) => set({ ...formula, lengthUnit: unit })}
          />
          <UnitField
            help="thermalStress"
            label="Unit of T"
            kind="temperature"
            value={formula.unit}
            onChange={(unit) => set({ ...formula, unit })}
          />
        </>
      )}
    </>
  );
}

/**
 * What an item needs before a run: one line for each failed check, and nothing when none fails
 * (ADR-348 item 2).
 */
export function Notes({ status }: { status: ItemStatus | undefined }) {
  if (status === undefined || status.notes.length === 0) return null;
  const kind = status.mark === "error" ? "error" : status.mark === "incomplete" ? "warn" : "info";
  return (
    <ul className="model-notes" data-mark={status.mark} aria-label="What this item needs">
      {status.notes.map((note) => (
        <li key={note}>
          <Notice kind={kind}>{note}</Notice>
        </li>
      ))}
    </ul>
  );
}

/**
 * What an empty group's panel says to do next (SPEC 13.9: empty states in every panel), or null
 * where the group has no use in the analysis and the panel already says so.
 */
export function emptyGroupText(group: Group, analysis: AnalysisType): { title: string; text: string } | null {
  if (group === "materials") {
    return {
      title: "No material yet.",
      text: "Add one from the library below, or an empty one to fill in, then give each body its material under Geometry.",
    };
  }
  if (group === "supports") {
    if (analysis === "steady_thermal") return null;
    return { title: "No support yet.", text: "Select the faces to hold in the viewer, then add the support they need." };
  }
  if (analysis === "modal") return null;
  if (analysis === "steady_thermal") {
    return {
      title: "No thermal condition yet.",
      text: "Select faces in the viewer, then add a fixed temperature or a convection to them, or a heat flux.",
    };
  }
  return { title: "No load yet.", text: "Select the faces the load acts on in the viewer, then add the load." };
}

const EMPTY_ICONS = { materials: Layers, supports: Anchor, loads: Zap } as const;

export function GroupPanel({
  group,
  status,
  analysis = "linear_static",
  byFormula = false,
  empty = false,
  onAdd,
  children,
}: {
  group: Group;
  status: ItemStatus | undefined;
  /** Whether the group holds no item yet: the panel then says what to do next. */
  empty?: boolean;
  /** The setup's analysis type (M5.1): it decides which supports and loads are offered. */
  analysis?: AnalysisType;
  /** Whether a formula gives the temperatures, so no thermal load is offered (M21.14). */
  byFormula?: boolean;
  /** Adds an item; for supports and loads, of the type chosen. */
  onAdd: (type?: SupportType | LoadType) => void;
  /** Shown below the add buttons: the material library for Materials. */
  children?: ReactNode;
}) {
  const thermal = analysis === "steady_thermal";
  const thermalStress = analysis === "thermal_stress";
  const modal = analysis === "modal";
  // Simple mode offers the L1 supports and loads only (SPEC 0.6, 8.1, 9.1; M19.2d).
  const mode = useMode();
  // Supports belong to the analyses with a static step (ADR-064, ADR-067).
  const adds =
    group === "supports"
      ? thermal
        ? []
        : supportAdds.filter(({ type }) => levelShown(mode, supportLevel(type)))
      : group === "loads"
        ? loadAdds.filter(({ type }) => loadsTaken(analysis, byFormula).includes(type) && levelShown(mode, loadLevel(type)))
        : null;
  const emptyText = empty ? emptyGroupText(group, analysis) : null;
  // The panel takes its node's name (SPEC 2.1, M19.15): Loads are thermal conditions in a
  // steady-state thermal analysis.
  const title = group === "loads" && thermal ? "Thermal conditions" : groupTitles[group];
  // What the group has to say about adding to it, behind the ? mark of the panel's head.
  let hint: string | undefined;
  if (group === "supports") {
    hint = thermal
      ? "Supports have no effect in a steady-state thermal analysis. Delete them, or set the analysis type to linear static."
      : modal
        ? "Select faces in the viewer first to give the new item those faces. A body no support holds vibrates freely: its six rigid-body modes come out at or near zero."
        : emptyText === null
          ? "Select faces in the viewer first to give the new item those faces."
          : undefined;
  } else if (group === "loads") {
    hint = modal
      ? "Loads have no effect in a modal analysis, which finds the natural frequencies of the bodies as they are held. Delete them, or set the analysis type to linear static."
      : thermalStress && byFormula
        ? `Select faces in the viewer first to give a new load those faces. The temperatures come from the formula under Analysis settings, so only structural loads apply; they act with the temperatures in the static step. ${
            mode === "simple" ? "Gravity acts on every body." : "Gravity and a rotational velocity act on every body."
          }`
        : thermalStress
          ? `Select faces in the viewer first to give a new load those faces. The thermal loads set the temperatures; the structural loads act with them in the static step. ${
              mode === "simple"
                ? "Gravity acts on every body."
                : "Gravity and a rotational velocity act on every body; heat generation on the bodies you tick."
            }`
          : thermal
            ? mode === "simple"
              ? "Select faces in the viewer first to give a new fixed temperature, heat flux or convection those faces. Every body needs a fixed temperature or convection."
              : "Select faces in the viewer first to give a new fixed temperature, heat flux, convection or radiation those faces. Heat generation acts on the bodies you tick. Every body needs a fixed temperature, convection or radiation."
            : mode === "simple"
              ? "Select faces in the viewer first to give a new pressure or force those faces. Gravity and a temperature change act on every body."
              : "Select faces in the viewer first to give a new pressure, force, remote load, hydrostatic pressure, pressure by formula or bearing load those faces, and edges to give a new line load those edges. Gravity, a rotational velocity and a temperature change act on every body.";
  }
  // A group that takes nothing in this analysis says so in view: that is a check that fails.
  const noUse = (group === "supports" && thermal) || (group === "loads" && modal);
  const Icon = EMPTY_ICONS[group];
  return (
    <FloatingCard
      title={title}
      icon={<Icon size={16} />}
      className="model-panel"
      hint={noUse ? undefined : hint}
      help={group === "materials" ? "material" : group === "supports" ? "support" : "load"}
    >
      {emptyText !== null && (
        <EmptyState icon={EMPTY_ICONS[group]} title={emptyText.title} compact>
          {emptyText.text}
        </EmptyState>
      )}
      <Notes status={status} />
      {noUse && hint !== undefined && <Notice kind="info">{hint}</Notice>}
      {adds === null ? (
        <Fold title="Add">
          <div className="model-adds">
            <Button icon={<Plus size={14} aria-hidden="true" />} onClick={() => onAdd()}>
              Add an empty material
            </Button>
          </div>
        </Fold>
      ) : adds.length === 0 ? null : (
        <Fold title="Add">
          <div className="model-adds">
            {adds.map(({ type, label }) => (
              <Button key={type} icon={<Plus size={14} aria-hidden="true" />} onClick={() => onAdd(type)}>
                {label}
              </Button>
            ))}
          </div>
        </Fold>
      )}
      {children}
    </FloatingCard>
  );
}

/**
 * The Supports or Loads worksheet (SPEC 8.2, 9.2; M21.9, ADR-312): every item of the group in a
 * table, with its kind, what it acts on, its values and whether it is suppressed; a row's name
 * opens its item.
 */
export function Worksheet({
  title,
  rows,
  onOpen,
}: {
  title: string;
  rows: readonly WorksheetRow[];
  onOpen: (id: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <FloatingCard title={title} className="model-panel" help="suppressed">
      <div className="model-worksheet-wrap">
        <table className="ui-table model-worksheet" aria-label={title}>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Kind</th>
              <th scope="col">Acts on</th>
              <th scope="col">Values</th>
              <th scope="col">Solved</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-suppressed={row.suppressed ? "" : undefined}>
                <th scope="row">
                  <Button kind="quiet" onClick={() => onOpen(row.id)}>
                    {row.name}
                  </Button>
                </th>
                <td>{row.kind}</td>
                <td>{row.scope}</td>
                <td>{row.values}</td>
                <td>{row.suppressed ? "Suppressed" : "Yes"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FloatingCard>
  );
}

/** The words of the foot's note for each state of the setup's saving (the drawing of ADR-348). */
function savedNote(save: SaveState): { text: string; title: string; done: boolean } {
  switch (save.kind) {
    case "saved":
      return { text: "Saved", title: "All changes saved.", done: true };
    case "unsaved":
      return { text: "Not saved yet", title: "Unsaved changes: Enter saves, Esc discards.", done: false };
    case "saving":
      return { text: "Saving…", title: "Saving…", done: false };
    case "invalid":
      return { text: "Not saved", title: `Not saved: ${save.problems.join(" ")}`, done: false };
    case "failed":
      return { text: "Not saved", title: `Not saved: ${save.problem}`, done: false };
  }
}

/**
 * The foot of an item's panel: whether the setup is saved on the left, and what removes the item
 * last (SPEC 13.7). The button reads Delete; its name says what it deletes.
 */
function RemoveFoot({ onRemove, what, save, children }: { onRemove: () => void; what: string; save?: SaveState; children?: ReactNode }) {
  const note = save === undefined ? undefined : savedNote(save);
  return (
    <PaneFoot
      note={
        note && (
          // A foot with buttons of its own (a material's) keeps the note to its mark, its words read aloud.
          <span className="model-saved" data-done={note.done ? "" : undefined} title={note.title}>
            {note.done ? <Check size={14} aria-hidden="true" /> : <CircleDot size={14} aria-hidden="true" />}
            <span className={children === undefined ? undefined : "ui-vh"}>{note.text}</span>
          </span>
        )
      }
    >
      {children}
      <Button icon={<Trash2 size={14} aria-hidden="true" />} aria-label={`Delete ${what}`} title={`Delete ${what}`} onClick={onRemove}>
        Delete
      </Button>
    </PaneFoot>
  );
}

/**
 * The Suppressed toggle of a support or load (SPEC 8.2, 9.2; M21.9, ADR-312): a suppressed item
 * stays in the setup with its values and is left out of the solve, its checks and its run. The
 * last row of the panel (SPEC 13.7).
 */
function SuppressedField({ value, what, onChange }: { value: boolean; what: string; onChange: (suppressed: boolean) => void }) {
  return (
    <TickField
      help="suppressed"
      label="Suppressed"
      checked={value}
      hint={
        value
          ? `Left out of the solve. The ${what} keeps its values; untick to solve it again.`
          : `Leaves the ${what} out of the solve, as if it were deleted, keeping its values.`
      }
      onChange={onChange}
    />
  );
}

/** Drops a key whose value is false, so that a setup never stores `suppressed: false`. */
function suppressedChange(suppressed: boolean): { suppressed?: true } {
  return suppressed ? { suppressed: true } : { suppressed: undefined };
}

/** Whether the setup reads a material's thermal values: a thermal step, or a temperature change. */
function thermalValuesUsed(spec: SimulationSpec): boolean {
  return spec.analysis === "steady_thermal" || spec.analysis === "thermal_stress" || spec.loads.some((load) => load.type === "temperature");
}

export function MaterialPanel({
  spec,
  material,
  status,
  onChange,
  onSave,
  bodyLabels,
  save,
}: {
  spec: SimulationSpec;
  material: IsotropicMaterial;
  /** The setup's saving, for the foot's note. */
  save?: SaveState;
  /** What each body is called (M4.1): its part name, or "Body <tag>". */
  bodyLabels?: ReadonlyMap<number, string>;
  status: ItemStatus | undefined;
  onChange: (spec: SimulationSpec) => void;
  /** Keeps a copy among the user's own materials (M2.9). */
  onSave: (material: IsotropicMaterial) => Promise<MaterialAction>;
}) {
  const set = (changes: Partial<IsotropicMaterial>) => onChange(editMaterial(spec, material, changes));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<MaterialAction>();
  const complete = material.youngsModulus !== null && material.poissonsRatio !== null;
  const made = spec.bodies.filter((body) => body.material === material.id).length;
  const tables = [material.youngsModulusTable, material.poissonsRatioTable, material.thermalExpansionTable, material.thermalConductivityTable].filter(
    (table) => table != null,
  );
  // A table whose rows are out of order is a check that fails: its group opens on it.
  const tableProblem = tables.some((table) => notRising(table.rows) !== null);
  const bodyTicks = (className: string | undefined) => (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a frame round ticks that have none.
    <div className={className} role="group" aria-label="Bodies made of this material">
      {spec.bodies.map((body) => {
        const other = body.material !== null && body.material !== material.id;
        const otherName = spec.materials.find((m) => m.id === body.material)?.name;
        return (
          <Tick
            key={body.tag}
            checked={body.material === material.id}
            onChange={(event) => onChange(assignMaterial(spec, body.tag, event.target.checked ? material.id : null))}
          >
            {bodyLabels?.get(body.tag) ?? `Body ${body.tag}`}
            {other && otherName !== undefined && <span className="ui-row-muted"> (now {otherName})</span>}
          </Tick>
        );
      })}
    </div>
  );
  return (
    <FloatingCard
      title={material.name}
      label="Material"
      tag="Material"
      icon={<Layers size={16} />}
      className="model-panel"
      help="material"
      hint={
        material.source ? (
          <>
            Linear elastic, isotropic. <span>Values from {material.source}</span>
          </>
        ) : (
          "Linear elastic, isotropic."
        )
      }
      foot={
        <RemoveFoot what="material" save={save} onRemove={() => onChange(removeItem(spec, material.id))}>
          <HelpMark
            label="Save to my materials"
            text={
              complete
                ? "Keeps a copy you can add to any of your simulations."
                : "Enter Young's modulus and Poisson's ratio to save it to your materials."
            }
          />
          <Button
            disabled={!complete || saving}
            onClick={async () => {
              setSaving(true);
              setSaved(await onSave(material));
              setSaving(false);
            }}
          >
            Save to my materials
          </Button>
        </RemoveFoot>
      }
    >
      <Notes status={status} />
      <Fold title="Definition">
        <TextField help="material" label="Name" rename value={material.name} onChange={(name) => set({ name })} />
        {/* One body: its tick is the row's value. More: how many, and a tick for each under the row. */}
        <PropertyRow name="Bodies" help="bodies" hint="Bodies made of this material" under={spec.bodies.length > 1 ? bodyTicks("ui-row-under ui-row-under-column") : undefined}>
          {spec.bodies.length > 1 ? (
            <RowText figures muted={made === 0}>
              {made} of {spec.bodies.length}
            </RowText>
          ) : (
            bodyTicks(undefined)
          )}
        </PropertyRow>
      </Fold>
      <Fold title="Properties">
        <QuantityField
          help="material"
          label="Young's modulus"
          positive
          kind="pressure"
          value={material.youngsModulus}
          onChange={(youngsModulus) => set({ youngsModulus })}
        />
        <NumberField
          help="material"
          label="Poisson's ratio"
          value={material.poissonsRatio}
          hint="Between -1 and 0.5, for example 0.3."
          range={{ above: -1, below: 0.5 }}
          onChange={(poissonsRatio) => set({ poissonsRatio })}
        />
        <QuantityField
          help="material"
          label="Density"
          positive
          kind="density"
          value={material.density ?? null}
          hint="Needed for gravity, an acceleration, a rotational velocity, a modal analysis and a body's mass."
          onChange={(density) => set({ density })}
        />
        <QuantityField
          help="material"
          label="Yield strength"
          positive
          kind="pressure"
          value={material.yieldStrength ?? null}
          hint="Tensile yield strength. The result shows the safety factor against yield when every material has one."
          onChange={(yieldStrength) => set({ yieldStrength })}
        />
        <QuantityField
          help="material"
          label="Tensile strength"
          positive
          kind="pressure"
          value={material.tensileStrength ?? null}
          hint="Ultimate tensile strength, at least the yield strength. The solver does not use it; it is shown with the material and in the report."
          onChange={(tensileStrength) => set({ tensileStrength })}
        />
      </Fold>
      <Fold title="Thermal" defaultOpen={thermalValuesUsed(spec)}>
        <QuantityField
          help="material"
          label="Thermal expansion"
          kind="thermalExpansion"
          value={material.thermalExpansion ?? null}
          hint="Coefficient of linear thermal expansion, for example 12e-6 1/°C for steel. Needed for a temperature change and a thermal stress analysis."
          onChange={(thermalExpansion) => set({ thermalExpansion })}
        />
        <QuantityField
          help="material"
          label="Thermal conductivity"
          positive
          kind="thermalConductivity"
          value={material.thermalConductivity ?? null}
          hint="For example 45 W/(m·K) for carbon steel. Needed for a steady-state thermal and a thermal stress analysis."
          onChange={(thermalConductivity) => set({ thermalConductivity })}
        />
      </Fold>
      <Fold title="Against temperature" count={tables.length === 0 ? undefined : tables.length} defaultOpen={tableProblem}>
        <PropertyTableField
          label="Young's modulus"
          kind="pressure"
          table={material.youngsModulusTable ?? null}
          unit={material.youngsModulus?.unit}
          onChange={(youngsModulusTable) => set({ youngsModulusTable })}
        />
        <PropertyTableField
          label="Poisson's ratio"
          kind={null}
          table={material.poissonsRatioTable ?? null}
          onChange={(poissonsRatioTable) => set({ poissonsRatioTable })}
        />
        <PropertyTableField
          label="Thermal expansion"
          kind="thermalExpansion"
          expansion
          table={material.thermalExpansionTable ?? null}
          unit={material.thermalExpansion?.unit}
          onChange={(thermalExpansionTable) => set({ thermalExpansionTable })}
        />
        <PropertyTableField
          label="Thermal conductivity"
          kind="thermalConductivity"
          table={material.thermalConductivityTable ?? null}
          unit={material.thermalConductivity?.unit}
          onChange={(thermalConductivityTable) => set({ thermalConductivityTable })}
        />
      </Fold>
      {saved && (
        <Notice kind={saved.kind === "ok" ? "info" : "error"}>
          {saved.kind === "ok" ? saved.message : saved.problem}
        </Notice>
      )}
    </FloatingCard>
  );
}

const supportHints: Record<SupportType, string> = {
  fixed:
    "Holds every displacement component of the faces and edges at zero. On an edge it holds the line of nodes along it; stresses right next to a held edge are not meaningful.",
  displacement:
    "Moves the faces and edges by the given amounts along the x, y and z axes, global or of a coordinate system. 0 holds a direction; a free one is left to the solution. On an edge it holds or moves the line of nodes along it; stresses right next to it are not meaningful.",
  frictionless:
    "Holds each flat face against moving along its normal and lets it slide in its plane, both ways (it does not lift off). Use it on symmetry planes.",
  symmetry:
    "A plane of symmetry of the model: each flat face is held against moving along its normal and slides freely in its plane, as the other half of a symmetric part would hold it. The solver gets the same as a frictionless support. Loads and supports must be symmetric about the plane too.",
  elastic:
    "The faces rest on an elastic foundation that pushes back along their normals with a pressure of stiffness × normal displacement, both ways (it does not lift off). It does not stop the faces sliding, so the part may need other supports too.",
  cylindrical:
    "Holds cylindrical faces, such as a bore on a pin or a shaft in a bearing, in the directions of each face's own cylinder: radial (towards or away from its axis), tangential (round it) and axial (along it), each fixed or free, both ways (it does not lift off). The axis is found from the mesh.",
};

const cylindricalLabels: Record<(typeof cylindricalDirections)[number], string> = {
  radial: "Radial",
  tangential: "Tangential",
  axial: "Axial",
};

/** One direction of a cylindrical support: fixed or free (M21.2). */
function DirectionField({
  direction,
  value,
  onChange,
}: {
  direction: (typeof cylindricalDirections)[number];
  value: CylindricalComponent;
  onChange: (value: CylindricalComponent) => void;
}) {
  return (
    <SelectField
      help="support"
      label={cylindricalLabels[direction]}
      value={value}
      options={[
        { value: "fixed", label: "Fixed" },
        { value: "free", label: "Free" },
      ]}
      onChange={(next) => onChange(next as CylindricalComponent)}
    />
  );
}

/** One global component of a prescribed displacement: free, or a length. */
function ComponentField({
  axis,
  value,
  onChange,
}: {
  axis: string;
  value: DisplacementComponent;
  onChange: (value: DisplacementComponent) => void;
}) {
  const free = value === "free";
  return (
    <>
      <TickField help="support" label={`${axis} free`} checked={free} onChange={(on) => onChange(on ? "free" : null)} />
      {!free && <QuantityField help="support" label={`${axis} displacement`} kind="length" value={value} onChange={(next) => onChange(next)} />}
    </>
  );
}

export function SupportPanel({
  spec,
  support,
  status,
  selection,
  edgeSelection,
  edgesAvailable,
  pickEdges,
  onPickEdgesChange,
  onChange,
  save,
}: {
  spec: SimulationSpec;
  support: Support;
  /** The setup's saving, for the foot's note. */
  save?: SaveState;
  status: ItemStatus | undefined;
  selection: ReadonlySet<number>;
  /** Edges selected in the viewer, for a fixed support or prescribed displacement (ADR-105). */
  edgeSelection: ReadonlySet<number>;
  /** False for a geometry imported before edges could be picked. */
  edgesAvailable: boolean;
  /** Whether a click in the viewer picks edges instead of faces. */
  pickEdges: boolean;
  onPickEdgesChange: (pickEdges: boolean) => void;
  onChange: (spec: SimulationSpec) => void;
}) {
  const set = (changes: Partial<Support>) => onChange(updateSupport(spec, { ...support, ...changes } as Support));
  // Faces or edges from a saved selection (M20.10d, ADR-231).
  const scoping = (entity: "faces" | "edges") =>
    scopingOf(spec, entity, support, (id) => onChange(updateSupport(spec, scopeItem(spec, support, id))));
  const title = supportKinds[support.type];
  const takesEdges = support.type === "fixed" || support.type === "displacement";
  const edgesRow = takesEdges && (!edgesAvailable || pickEdges || (support.edges ?? []).length > 0);
  return (
    <FloatingCard
      title={support.name}
      label={title}
      tag={title}
      icon={<Anchor size={16} />}
      className="model-panel"
      help="support"
      hint={supportHints[support.type]}
      foot={<RemoveFoot what="support" save={save} onRemove={() => onChange(removeItem(spec, support.id))} />}
    >
      <Notes status={status} />
      <Fold title="Definition">
        <TextField help="support" label="Name" rename value={support.name} onChange={(name) => set({ name })} />
      </Fold>
      <Fold title="Scope">
        {takesEdges && (
          <SelectField
            help="scope"
            label="Viewer picks"
            hint="Click in the viewer to select faces or edges."
            value={pickEdges ? "edges" : "faces"}
            options={[
              { value: "faces", label: "Faces" },
              { value: "edges", label: "Edges", disabled: !edgesAvailable },
            ]}
            onChange={(next) => onPickEdgesChange(next === "edges")}
          />
        )}
        {/* One row, Geometry, while the support holds faces alone; Faces and Edges once edges are picked or held. */}
        <FacesField
          faces={support.faces}
          selection={selection}
          onChange={(faces) => set({ faces })}
          name={edgesRow ? undefined : "Geometry"}
          scoping={scoping("faces")}
          live={holdsNothing(support) && !pickEdges}
        />
        {edgesRow &&
          (edgesAvailable ? (
            (
            <TagsField
              tags={support.edges ?? []}
              selection={edgeSelection}
              onChange={(edges) => set({ edges } as Partial<Support>)}
              noun={{ label: "Edges", one: "edge", many: "edges" }}
              scoping={scoping("edges")}
              live={holdsNothing(support) && pickEdges}
            />
            )
          ) : (
            <PropertyRow
              name="Edges"
              help="scope"
              hint="This geometry was imported before edges could be picked. Upload the STEP file again to hold its edges."
            >
              <RowText muted>Not available</RowText>
            </PropertyRow>
          ))}
      </Fold>
      {support.type === "displacement" && (
        <Fold title={support.coordinateSystem ? "Displacement (the system's axes)" : "Displacement (global axes)"}>
          {displacementAxes.map((axis) => (
            <ComponentField key={axis} axis={axis} value={support[axis]} onChange={(value) => set({ [axis]: value } as Partial<Support>)} />
          ))}
          <AxesField spec={spec} value={support.coordinateSystem} onChange={(coordinateSystem) => set({ coordinateSystem } as Partial<Support>)} />
        </Fold>
      )}
      {support.type === "cylindrical" && (
        <Fold title="Directions of each face's cylinder">
          {cylindricalDirections.map((direction) => (
            <DirectionField
              key={direction}
              direction={direction}
              value={support[direction]}
              onChange={(value) => set({ [direction]: value } as Partial<Support>)}
            />
          ))}
        </Fold>
      )}
      {support.type === "elastic" && (
        <Fold title="Magnitude">
          <QuantityField
            help="support"
            label="Foundation stiffness"
            kind="foundationStiffness"
            value={support.stiffness}
            onChange={(stiffness) => set({ stiffness } as Partial<Support>)}
          />
        </Fold>
      )}
      <Fold title="Solve" defaultOpen={support.suppressed === true}>
        <SuppressedField
          what="support"
          value={support.suppressed === true}
          onChange={(suppressed) => set(suppressedChange(suppressed) as Partial<Support>)}
        />
      </Fold>
    </FloatingCard>
  );
}

/** The components of a vector whose field shows a text it refuses, while the panel is open. */
type RefusedAxes = { readonly current: Set<keyof Components> };

/**
 * Three components of one quantity kind under a heading that says what they are and in which
 * axes: a force, an acceleration, a point.
 */
function ComponentsField({
  legend,
  kind,
  values,
  onChange,
  help = "load",
  vector = false,
  refused: shared,
  resultant = false,
  lead,
  drawn = 0,
  children,
}: {
  /** The user guide's topic of each component's help link. */
  help?: HelpTopic;
  /** Whether a row under the components gives the vector's size (a force, a moment, an acceleration). */
  resultant?: boolean;
  legend: string;
  kind: QuantityKind;
  values: Components;
  /** The components changed: the one entered and, of a `vector`, those left empty. */
  onChange: (changes: Partial<Components>) => void;
  /** Whether they make a vector, whose empty components count as 0 once another has a value (M22.21); a point's do not. */
  vector?: boolean;
  /** Where the components of a vector that show a text the field refuses are kept, when another vector's fields ask too. */
  refused?: RefusedAxes;
  /** A row before the components, in the same group (where they can be taken from). */
  lead?: ReactNode;
  /** Changes when `lead` has given the components their values: their fields are then drawn again (`useTaken`). */
  drawn?: number;
  /** Rows after the components, in the same group (the axes they are along). */
  children?: ReactNode;
}) {
  const unit = useSystemUnit(kind);
  const own = useRef(new Set<keyof Components>());
  const refused = shared ?? own;
  const enter = (axis: keyof Components, value: Quantity | null) => {
    refused.current.delete(axis);
    onChange(vector ? componentChanges(values, axis, value, unit, refused.current) : { [axis]: value });
  };
  // A text that is no value is not an empty component: it is no 0, whatever the others are.
  const refuse = (axis: keyof Components) => {
    refused.current.add(axis);
    if (values[axis] !== null) onChange({ [axis]: null });
  };
  return (
    <Fold title={legend}>
      {lead}
      {displacementAxes.map((axis) => (
        <QuantityField
          key={`${axis}-${drawn}`}
          help={help}
          label={axis}
          kind={kind}
          value={values[axis]}
          onChange={(v) => enter(axis, v)}
          onRefused={vector ? () => refuse(axis) : undefined}
        />
      ))}
      {resultant && <ResultantRow kind={kind} values={values} help={help} />}
      {children}
    </Fold>
  );
}

/**
 * The size of the vector three components make, √(x² + y² + z²), read only (the drawing of
 * ADR-348). Each component is taken to SI through the units table and the length is shown in the
 * unit of the first component, so components entered in different units still add up.
 */
function ResultantRow({
  kind,
  values,
  help,
}: {
  kind: QuantityKind;
  values: { x: Quantity | null; y: Quantity | null; z: Quantity | null };
  help: HelpTopic;
}) {
  const components = displacementAxes.map((axis) => values[axis]);
  const given = components.filter((c): c is Quantity => c !== null);
  const unit = given[0]?.unit;
  let text: string;
  if (given.length < 3 || unit === undefined) {
    text = "Needs x, y or z";
  } else {
    const si = Math.hypot(...given.map((c) => toSi(c.value, c.unit, kind)));
    text = `${short(fromSi(si, unit, kind))} ${unit}`;
  }
  return (
    <PropertyRow
      name="Resultant"
      help={help}
      hint="The size of the vector the three components make, √(x² + y² + z²), in the unit of x."
    >
      <RowText figures muted={given.length < 3}>
        {text}
      </RowText>
    </PropertyRow>
  );
}

const loadHints: Record<LoadType, string> = {
  pressure: "Uniform and normal to each face. Positive pushes on the face towards the body; negative pulls (suction).",
  force:
    "A total force along the axes, global or of a coordinate system. On faces it is spread in proportion to their area (a uniform traction), on edges in proportion to their length, and on vertices shared equally between them. On an edge or a vertex the force is on a line or a point, so the stresses right there are not meaningful; read them a little away. A component left empty is 0 once another has a value.",
  remote:
    "A force and a moment acting at a reference point, carried to the faces they are attached to. The faces stay free to deform, and the force also turns them about the point when it is off their centre. A component left empty is 0 once another has a value.",
  hydrostatic:
    "The pressure of a still fluid on the faces: fluid density × gravity × depth below the free surface, and nothing above it. The fluid is outside the body and pushes on the faces towards it. Gravity here acts on the fluid only; add gravity under Loads for the part's own weight.",
  pressure_formula:
    "A pressure that varies over the faces, p(x, y, z) of the position in the global axes on the undeformed faces, normal to each face: positive pushes on the face towards the body, negative pulls. Where it changes sign or falls to zero inside an element face, the face is split so that the change is followed. Water up to z = h in metres, for example, is max(0, 9.81 * (h - z)) in kPa with x, y and z in m.",
  bearing:
    "A force carried by cylindrical faces as a pin or shaft carries it: a pressure p0 cos θ normal to the faces on the half the force pushes on and none on the other half, adding up to the force. On a hole it pushes outwards, on a shaft inwards. The axis is found from the mesh, and the force must be at right angles to it. Select every face of the hole or shaft: a round face is often two halves.",
  line:
    "A force per unit length along edges, the same at every point, along the axes, global or of a coordinate system: the total is the force per length × the edges' length. The stresses right at the edges are not meaningful, since the force is on a line; read them a little away. A component left empty is 0 once another has a value.",
  gravity:
    "The acceleration of gravity along the axes, global or of a coordinate system, acting on every body through its density; the weight points along it. For gravity downwards along z, enter z = -1 g.",
  acceleration:
    "The acceleration of the frame the bodies are in, along the axes, global or of a coordinate system. Each body is loaded by its inertia, density × acceleration, in the opposite direction: an acceleration of +1 g along y loads it as gravity of 1 g along -y. Needs every material's density.",
  centrifugal:
    "Every body spinning steadily about an axis, pushed outwards by density × angular velocity² × distance from the axis. The sense of rotation does not matter. A setup can have one.",
  temperature:
    "Every body warms (positive) or cools (negative) by the same amount from the temperature at which it is free of stress. Each material expands by its thermal expansion × the change, and the supports resist it. A setup can have one.",
  fixed_temperature:
    "Holds every node of the faces at this temperature. Faces with no thermal load are insulated: no heat crosses them.",
  heat_flux:
    "Heat crossing the faces, the same per unit area everywhere: positive into the body, negative out of it. Heat fluxes on the same face add up.",
  heat_flow:
    "A total heat crossing the faces, in W: spread over them as the same heat flux everywhere, the heat flow over their area. Positive into the body, negative out of it. Heat flows and heat fluxes on the same face add up.",
  convection:
    "Heat leaving the faces to a surrounding fluid: coefficient × (surface temperature − ambient temperature) per unit area. One convection per face.",
  radiation:
    "Heat leaving the faces to surroundings at the ambient temperature: emissivity × Stefan–Boltzmann constant × (surface temperature⁴ − ambient temperature⁴) per unit area. Each face sees only the surroundings, not other faces. One radiation per face.",
  heat_generation:
    "Heat produced inside the bodies, the same per unit volume everywhere (for example from an electric current): negative for heat absorbed.",
  insulated:
    "No heat crosses the faces. A face with no thermal condition is insulated already, so the solver gets nothing for it; listing faces here records that they are meant to be, and another thermal condition on one of them is refused.",
};

function PressureFields({ load, set }: { load: PressureLoad; set: (changes: Partial<PressureLoad>) => void }) {
  return (
    <Fold title="Pressure">
      <QuantityField help="load" label="Magnitude" kind="pressure" value={load.magnitude} onChange={(magnitude) => set({ magnitude })} />
    </Fold>
  );
}

/** What the three components of a load on the panel are (M21.3 adds a bearing load's and a line load's). */
const COMPONENT_LEGENDS = {
  force: "Force",
  gravity: "Acceleration of gravity",
  acceleration: "Acceleration of the frame",
  bearing: "Force carried by the faces",
  line: "Force per length",
} as const;

/**
 * A pressure by formula's formula and its two units (M21.3, ADR-296), as the temperature formula
 * of a thermal stress analysis is entered (M21.14).
 */
function PressureFormulaFields({ load, set }: { load: PressureFormulaLoad; set: (changes: Partial<PressureFormulaLoad>) => void }) {
  const formula = load.formula;
  return (
    <Fold title="Magnitude">
      <FormulaField
        help="load"
        label="Pressure formula p(x, y, z)"
        value={formula.expression}
        example="max(0, 9.81 * (2 - z))"
        hint="Numbers, x, y, z and pi with + - * / ^ and parentheses, and sqrt, abs, exp, ln, log10, sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, min and max; angles in radians."
        onChange={(expression) => set({ formula: { ...formula, expression } })}
      />
      <UnitField
        help="load"
        label="Unit of x, y and z"
        kind="length"
        value={formula.lengthUnit}
        onChange={(lengthUnit) => set({ formula: { ...formula, lengthUnit } })}
      />
      <UnitField help="load" label="Unit of p" kind="pressure" value={formula.unit} onChange={(unit) => set({ formula: { ...formula, unit } })} />
    </Fold>
  );
}

/** What a load's point or axis can be taken from: the geometry, the faces picked by hand and all those selected, and what to do once one was taken. */
type FromFaces = { geometry: FaceGeometry | null; picked: ReadonlySet<number>; selection: ReadonlySet<number>; onTaken?: () => void };

function RemoteFields({
  load,
  set,
  axesField,
  from: { geometry, picked, onTaken },
}: {
  load: RemoteLoad;
  set: (changes: Partial<RemoteLoad>) => void;
  axesField: ReactNode;
  from: FromFaces;
}) {
  const { taken, take } = useTaken();
  const axes = load.coordinateSystem ? "the system's axes" : "global axes";
  const [forceUnit, momentUnit] = [useSystemUnit("force"), useSystemUnit("moment")];
  const [forceRefused, momentRefused] = [useRef(new Set<keyof Components>()), useRef(new Set<keyof Components>())];
  return (
    <>
      <ComponentsField
        legend="Reference point (global coordinates)"
        kind="length"
        values={load.point}
        onChange={(changes) => set({ point: { ...load.point, ...changes } })}
        drawn={taken}
        lead={
          geometry !== null && (
            <CentreRow
              geometry={geometry}
              picked={picked}
              faces={load.faces}
              point={load.point}
              onTake={(point) => {
                take(() => set({ point }));
                onTaken?.();
              }}
            />
          )
        }
      />
      <ComponentsField
        legend={`Force at the point (${axes})`}
        kind="force"
        vector
        resultant
        refused={forceRefused}
        values={load.force}
        onChange={(changes) => {
          const force = { ...load.force, ...changes };
          const moment = otherVector(force, load.moment, momentUnit, momentRefused.current);
          set(moment === null ? { force } : { force, moment });
        }}
      />
      <ComponentsField
        legend={`Moment at the point (${axes}, right-hand rule)`}
        kind="moment"
        vector
        resultant
        refused={momentRefused}
        values={load.moment}
        onChange={(changes) => {
          const moment = { ...load.moment, ...changes };
          const force = otherVector(moment, load.force, forceUnit, forceRefused.current);
          set(force === null ? { moment } : { force, moment });
        }}
      >
        {axesField}
      </ComponentsField>
    </>
  );
}

function HydrostaticFields({
  load,
  set,
}: {
  load: HydrostaticLoad;
  set: (changes: Partial<HydrostaticLoad>) => void;
}) {
  return (
    <>
      <Fold title="Magnitude">
        <QuantityField
          help="load"
          label="Fluid density"
          kind="density"
          value={load.fluidDensity}
          onChange={(fluidDensity) => set({ fluidDensity })}
        />
      </Fold>
      <ComponentsField
        legend="Gravity on the fluid (global axes; z = -1 g for downwards along z)"
        kind="acceleration"
        vector
        values={load.gravity}
        onChange={(changes) => set({ gravity: { ...load.gravity, ...changes } })}
      />
      <ComponentsField
        legend="A point on the free surface (global coordinates)"
        kind="length"
        values={load.freeSurface}
        onChange={(changes) => set({ freeSurface: { ...load.freeSurface, ...changes } })}
      />
    </>
  );
}

function CentrifugalFields({
  load,
  set,
  from: { geometry, picked, selection, onTaken },
}: {
  load: CentrifugalLoad;
  set: (changes: Partial<CentrifugalLoad>) => void;
  from: FromFaces;
}) {
  const { taken, take } = useTaken();
  return (
    <>
      <Fold title="Magnitude">
        <QuantityField
          help="load"
          label="Angular velocity"
          kind="angularVelocity"
          value={load.angularVelocity}
          onChange={(angularVelocity) => set({ angularVelocity })}
        />
      </Fold>
      <ComponentsField
        legend="A point on the axis (global coordinates)"
        kind="length"
        values={load.axisPoint}
        onChange={(changes) => set({ axisPoint: { ...load.axisPoint, ...changes } })}
        drawn={taken}
        lead={
          geometry !== null && (
            <AxisRow
              geometry={geometry}
              picked={picked}
              selection={selection}
              point={load.axisPoint}
              direction={load.axisDirection}
              onTake={(axisPoint, axisDirection) => {
                take(() => set({ axisPoint, axisDirection }));
                onTaken?.();
              }}
            />
          )
        }
      />
      <Fold title="Axis direction (global axes)">
        {displacementAxes.map((axis) => (
          <NumberField
            key={`${axis}-${taken}`}
            help="load"
            label={axis}
            value={load.axisDirection[axis]}
            hint={axis === "x" ? "Any length, for example 0, 0, 1 for the z axis." : undefined}
            onChange={(value) => set({ axisDirection: { ...load.axisDirection, [axis]: value } })}
          />
        ))}
      </Fold>
    </>
  );
}

/**
 * What a force acts on (SPEC 9.1; M21.9, ADR-312): faces, edges or vertices. Choosing one empties
 * the others and sets what a click in the viewer picks.
 */
function ForceScopeField({
  spec,
  load,
  edgesAvailable,
  onChange,
  onPickChange,
}: {
  spec: SimulationSpec;
  load: ForceLoad;
  edgesAvailable: boolean;
  onChange: (spec: SimulationSpec) => void;
  onPickChange?: (picking: "faces" | "edges" | "vertices") => void;
}) {
  const scope = forceScope(load);
  const choose = (next: "faces" | "edges" | "vertices") => {
    const { edges: _edges, points: _points, selection: _selection, ...rest } = load;
    const moved: ForceLoad = { ...rest, faces: next === "faces" ? load.faces : [] };
    if (next === "edges") moved.edges = [];
    if (next === "vertices") moved.points = [];
    onChange(updateLoad(spec, moved));
    onPickChange?.(next);
  };
  return (
    <SelectField
      help="load"
      label="Acts on"
      value={scope}
      options={[
        { value: "faces", label: "Faces" },
        { value: "edges", label: "Edges", disabled: !edgesAvailable },
        { value: "vertices", label: "Vertices", disabled: !edgesAvailable },
      ]}
      onChange={(next) => choose(next as "faces" | "edges" | "vertices")}
    />
  );
}

/** The thermal loads, whose manual page is the thermal analysis's. */
const THERMAL_LOADS: ReadonlySet<LoadType> = new Set([
  "temperature",
  "fixed_temperature",
  "heat_flux",
  "heat_flow",
  "convection",
  "radiation",
  "heat_generation",
  "insulated",
]);

export function LoadPanel({
  spec,
  load,
  status,
  selection,
  edgeSelection = new Set(),
  edgesAvailable = true,
  pickedPoints = [],
  onPickChange,
  topology,
  display = null,
  pickedFaces,
  onTaken,
  onChange,
  save,
}: {
  spec: SimulationSpec;
  load: Load;
  /** The setup's saving, for the foot's note. */
  save?: SaveState;
  status: ItemStatus | undefined;
  selection: ReadonlySet<number>;
  /** Edges selected in the viewer, for a line load (M21.3, ADR-296) or a force on edges (M21.9). */
  edgeSelection?: ReadonlySet<number>;
  /** False for a geometry imported before edges could be picked. */
  edgesAvailable?: boolean;
  /** The vertices selected in the viewer, where they are, in the project's length unit (a force on vertices, M21.9). */
  pickedPoints?: readonly AxisPoint[];
  /** Sets what a click in the viewer picks, as a force's choice of faces, edges or vertices does (M21.9). */
  onPickChange?: (picking: "faces" | "edges" | "vertices") => void;
  /** The geometry the setup's faces belong to, which a point and an axis are taken from (M22.35, ADR-419). */
  topology?: Topology;
  /** Its display mesh, null until it is loaded. */
  display?: DisplayMesh | null;
  /** Of the faces selected, those picked by hand that no support or load has taken (`usePicks`); every one without it. */
  pickedFaces?: readonly number[];
  /** A point or an axis was taken from the faces picked: they are not the next item's. */
  onTaken?: () => void;
  onChange: (spec: SimulationSpec) => void;
}) {
  const geometry = useMemo(() => (topology === undefined ? null : { topology, display }), [topology, display]);
  // The list is a new one at each drawing; the set changes only with what it holds.
  const pickedKey = pickedFaces?.join(" ");
  const picked = useMemo(() => (pickedKey === undefined ? selection : new Set(pickedKey.split(" ").filter(Boolean).map(Number))), [pickedKey, selection]);
  const from: FromFaces = { geometry, picked, selection, onTaken };
  const set = (changes: Partial<Load>) => onChange(updateLoad(spec, { ...load, ...changes } as Load));
  // Faces, edges or bodies from a saved selection (M20.10d, ADR-231).
  const scoping = (entity: "faces" | "edges" | "bodies") =>
    scopingOf(spec, entity, "selection" in load ? load : {}, (id) => onChange(updateLoad(spec, scopeItem(spec, load, id))));
  const title = loadKinds[load.type];
  // The axes a load's components are along: the last row of its values (SPEC 13.7).
  const axesField =
    load.type === "force" ||
    load.type === "gravity" ||
    load.type === "acceleration" ||
    load.type === "remote" ||
    load.type === "bearing" ||
    load.type === "line" ? (
      <AxesField spec={spec} value={load.coordinateSystem} onChange={(coordinateSystem) => set({ coordinateSystem } as Partial<Load>)} />
    ) : null;
  // What the load acts on: faces, edges, vertices or bodies. A load on every body has no scope.
  const live = holdsNothing(load);
  const scope: ReactNode[] = [];
  if (load.type === "force") {
    scope.push(<ForceScopeField key="acts" load={load} edgesAvailable={edgesAvailable} onChange={onChange} spec={spec} onPickChange={onPickChange} />);
  }
  if (loadHasFaces(load) && (load.type !== "force" || forceScope(load) === "faces")) {
    scope.push(
      <FacesField key="faces" name="Geometry" faces={load.faces} selection={selection} onChange={(faces) => set({ faces })} scoping={scoping("faces")} live={live} />,
    );
  }
  if (load.type === "force" && forceScope(load) === "edges") {
    scope.push(
      <TagsField
        key="edges"
        tags={load.edges ?? []}
        selection={edgeSelection}
        onChange={(edges) => set({ edges } as Partial<Load>)}
        noun={{ label: "Edges", one: "edge", many: "edges" }}
        name="Geometry"
        scoping={scoping("edges")}
        live={live}
      />,
    );
  }
  if (load.type === "force" && forceScope(load) === "vertices") {
    scope.push(
      <VerticesField key="vertices" help="load" live={live} points={load.points ?? []} picked={pickedPoints} onChange={(points) => set({ points } as Partial<Load>)} />,
    );
  }
  if (load.type === "line") {
    scope.push(
      edgesAvailable ? (
        <TagsField
          key="edges"
          tags={load.edges}
          selection={edgeSelection}
          onChange={(edges) => set({ edges } as Partial<Load>)}
          noun={{ label: "Edges", one: "edge", many: "edges" }}
          name="Geometry"
          scoping={scoping("edges")}
          live={live}
        />
      ) : (
        <PropertyRow
          key="edges"
          name="Edges"
          help="scope"
          hint="This geometry was imported before edges could be picked. Upload the STEP file again to load its edges."
        >
          <RowText muted>Not available</RowText>
        </PropertyRow>
      ),
    );
  }
  if (load.type === "heat_generation") {
    scope.push(<BodiesField key="bodies" bodies={spec.bodies} tags={load.bodies} onChange={(bodies) => set({ bodies })} scoping={scoping("bodies")} />);
  }
  const thermal = THERMAL_LOADS.has(load.type);
  return (
    <FloatingCard
      title={load.name}
      label={title}
      tag={title}
      icon={<Zap size={16} />}
      className="model-panel"
      help={thermal ? "thermal" : "load"}
      hint={loadHints[load.type]}
      foot={<RemoveFoot what={title.toLowerCase()} save={save} onRemove={() => onChange(removeItem(spec, load.id))} />}
    >
      <Notes status={status} />
      <AddToLoadCase spec={spec} load={load.id} onChange={onChange} />
      <Fold title="Definition">
        <TextField help="load" label="Name" rename value={load.name} onChange={(name) => set({ name })} />
      </Fold>
      {scope.length > 0 && <Fold title="Scope">{scope}</Fold>}
      {load.type === "pressure" && <PressureFields load={load} set={set} />}
      {load.type === "pressure_formula" && <PressureFormulaFields load={load} set={set} />}
      {(load.type === "force" ||
        load.type === "gravity" ||
        load.type === "acceleration" ||
        load.type === "bearing" ||
        load.type === "line") && (
        <ComponentsField
          legend={`${COMPONENT_LEGENDS[load.type]} (${load.coordinateSystem ? "the system's axes" : "global axes"})`}
          kind={load.type === "gravity" || load.type === "acceleration" ? "acceleration" : load.type === "line" ? "forcePerLength" : "force"}
          vector
          resultant
          values={load as ForceLoad | GravityLoad | AccelerationLoad | BearingLoad | LineLoad}
          onChange={(changes) => set(changes as Partial<Load>)}
        >
          {axesField}
        </ComponentsField>
      )}
      {load.type === "remote" && <RemoteFields load={load} set={set} axesField={axesField} from={from} />}
      {load.type === "hydrostatic" && <HydrostaticFields load={load} set={set} />}
      {load.type === "centrifugal" && <CentrifugalFields load={load} set={set} from={from} />}
      {thermal && load.type !== "insulated" && (
        <Fold title="Magnitude">
          {load.type === "temperature" && (
            <QuantityField help="thermal" label="Change" kind="temperatureDifference" value={load.change} onChange={(change) => set({ change })} />
          )}
          {load.type === "fixed_temperature" && (
            <QuantityField
              help="thermal"
              label="Temperature"
              kind="temperature"
              value={load.temperature}
              onChange={(temperature) => set({ temperature })}
            />
          )}
          {load.type === "heat_flux" && (
            <QuantityField help="thermal" label="Heat flux" kind="heatFlux" value={load.flux} onChange={(flux) => set({ flux })} />
          )}
          {load.type === "heat_flow" && (
            <QuantityField help="thermal" label="Heat flow" kind="heatFlow" value={load.flow} onChange={(flow) => set({ flow })} />
          )}
          {load.type === "convection" && (
            <QuantityField
              help="thermal"
              label="Convection coefficient"
              positive
              kind="heatTransferCoefficient"
              value={load.coefficient}
              hint="For example 10 W/(m²·K) for still air, 1000 W/(m²·K) for flowing water."
              onChange={(coefficient) => set({ coefficient })}
            />
          )}
          {load.type === "radiation" && (
            <NumberField
              help="thermal"
              label="Emissivity"
              value={load.emissivity}
              hint="Above 0 and at most 1, for example 0.8 for oxidised steel."
              range={{ above: 0, below: 1, orEqual: true }}
              onChange={(emissivity) => set({ emissivity })}
            />
          )}
          {(load.type === "convection" || load.type === "radiation") && (
            <QuantityField
              help="thermal"
              label="Ambient temperature"
              kind="temperature"
              value={load.ambientTemperature}
              onChange={(ambientTemperature) => set({ ambientTemperature })}
            />
          )}
          {load.type === "heat_generation" && (
            <QuantityField help="thermal" label="Heat per volume" kind="heatGeneration" value={load.power} onChange={(power) => set({ power })} />
          )}
        </Fold>
      )}
      <Fold title="Solve" defaultOpen={load.suppressed === true}>
        <SuppressedField
          what={title.toLowerCase()}
          value={load.suppressed === true}
          onChange={(suppressed) => set(suppressedChange(suppressed) as Partial<Load>)}
        />
      </Fold>
    </FloatingCard>
  );
}
