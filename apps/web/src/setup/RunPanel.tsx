// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings panel for the run (M1.8): a button that solves the saved setup on the current mesh,
// the latest run's stage and solver log while it solves, and its result figures when done.
// From M1.9 it also chooses what the viewer draws of a succeeded run: the quantity and shape.
// From M1.10 it shows the run record: when it ran, the mesh and versions it was solved with,
// whether the setup has changed since, and links to view or download the deck and log. Since
// M18.4 (ADR-169) the record shows the slot class and host the run was solved on and the solver
// time it used, in place of M1.11's machine size and cost.
// From M1.12 the button sits above the plain-language list of what stops the setup from being
// run (ADR-034); each line opens the tree item it is about. From M2.1 figures are shown in the
// project's unit system (ADR-038). From M2.12 the panel shows the estimate for the current mesh
// before a run, and the record shows the estimate the run started with (ADR-049); the run goes on
// the recommended machine size, which the interface no longer names (M18.4). From M3.2 the result figures give each support's
// reaction force and moment, each load's total and the balance of loads against reactions
// (ADR-051), named as in the run's own frozen setup. From M3.7 the result can be shown in units
// of its own, picked per kind, instead of the unit system's (ADR-056). From M3.8 a succeeded run
// can be exported as CSV and VTK files (ADR-057). From M4.5 a run whose setup ties bonds shows
// the report's note on stresses near bonded faces under its results (ADR-062). From M5.1 a
// steady-state thermal run shows its highest and lowest temperature instead of displacement,
// stress and reactions, and offers only the temperature to show on the undeformed model.
// Since ADR-063 the panel chooses the equation solver (PaStiX by default), shows about how large a
// model each solver holds (in degrees of freedom since M24.34, ADR-398), warns that the iterative
// solvers are less exact, and the
// record says which solver a run used. From M6.1 a modal run lists its natural frequencies, and
// from M6.2 (ADR-071) they form a table whose rows pick the mode shape drawn, exaggerated or
// undeformed, and swinging when asked. From M6.3 a modal setup's solver list and estimate use
// the modal fit: the solvers that may solve it, the modes asked for.
// From M8.7 (ADR-083) the owner can make a read-only link to a succeeded run, and revoke it; the
// shared run's page shows the same results through RunResults. Since M15.3 (ADR-136) a
// simulation has many runs: the solver, estimate, stop limit and Run button are the
// Solver panel (the simulation control), and each run has its own panel with its progress, results and record.
// Since M22.4 (ADR-327) a refused Run, cancel or Regenerate shows the API's words as they come and,
// where the answer gives one, the time to try again on the person's own clock (`RefusalNote`).
// Since M22.3 (ADR-330) the Solver panel says beside Run how busy the solver is and the wait before
// a new job starts, where the server offers the load indicator (`LoadLine`, SPEC 17.15 `load`).
// Numbers only: no verdict is ever drawn from them (CLAUDE.md).

import {
  analysisKinds,
  atLaneStop,
  atStopCeiling,
  atStopFloor,
  BODIES_NOT_COUNTED_WORDS,
  combinationWords,
  DEFAULT_STOP_MULTIPLIER,
  dofsPerNode,
  type ElementOrder,
  elementWords,
  estimatorTable,
  frozenRunSolver,
  heldBodiesSentence,
  ITERATIVE_ACCURACY_NOTE,
  isIterative,
  limitMemoryText,
  MAX_MODES,
  MAX_STOP_MULTIPLIER,
  largestModel,
  hexahedralNodeWeightText,
  MIN_STOP_MULTIPLIER,
  MIN_STOP_SECONDS,
  meshSizeText,
  type JobWait,
  type FailureEvidence,
  type MeshGateRule,
  type MeshWarningsHeld,
  WARNED_BODY_SHARE_WORDS,
  WARNED_SHARE_WORDS,
  type WarnedBody,
  warnedBodyName,
  warnedBodyPercent,
  warnedSharePercent,
  rigidBodyModes,
  type RunFailure,
  type RunKind,
  type RunFileName,
  type ResultComponents,
  type RunView,
  runElementTypes,
  SOLVER_LABELS,
  SOLVERS,
  solidBlock,
  FREQUENCY_RANGE_NOT_COVERED,
  outputsOf,
  resultOfSet,
  rigidModesWords,
  runReportNotes,
  runSolverProblem,
  specRunKind,
  type SimulationSpec,
  type Solver,
  type SolveResult,
  stopLimitSeconds,
  supportEdges,
  systemUnit,
  temperaturesByFormula,
  type ViewLegend,
} from "@clearfea/spec";
import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { FileText, Play, Settings, Share2 } from "lucide-react";
import type { Refusal } from "../api/request";
import { runFileUrl } from "../api/runs";
import { duration, memory } from "../billing/estimate";
import { levelShown, SOLVER_LEVEL, THREADS_LEVEL, useMode } from "../commands/modes";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { RefusalNote } from "../jobs/RefusalNote";
import { developerView } from "../layout/developer";
import { LoadLine } from "../layout/LoadIndicator";
import type { Deformation } from "../layout/Viewer";
import { fromSi } from "../units/convert";
import { NOT_A_NUMBER, readNumber } from "../units/parse";
import { useUnitSystem } from "../units/system";
import { localTimeExact } from "../units/time";
import {
  type DisplayKind,
  type DisplayUnitChoice,
  type ResultUnits,
  STATIC_KINDS,
  THERMAL_KINDS,
  MODAL_KINDS,
  THERMAL_STRESS_KINDS,
  unitsOf,
} from "./displayUnits";
import {
  componentName,
  isDirected,
  isModalRun,
  isThermalRun,
  isThermalStressRun,
  pointAgreement,
  pointWarning,
  spreadWords,
  QUANTITIES,
  type Quantity,
  type QuantityGroup,
  runQuantities,
  SAFETY_FACTOR_CAP,
  signedPercent,
} from "../viewer/resultFields";
import { Notes } from "./ItemPanels";
import { saveBlob } from "../saveBlob";
import { frequenciesCsv, placeScale } from "../viewer/resultTables";
import { placeWithoutRoundOff, withoutRoundOff } from "../viewer/roundOff";
import type { SafetySettings } from "../viewer/safety";
import { RawOutput, rawOutputShown } from "./RawOutput";
import { BodiesTable, SummaryTable } from "./ResultTables";
import { hasWarnings, noteLines, type RunWarning, warningLines } from "./RunChecks";
import {
  Button,
  Dialog,
  FloatingCard,
  Group,
  HelpMark,
  Notice,
  PaneFoot,
  PropertyRow,
  ReadRow,
  RowText,
  SelectField,
  TickField,
  Tile,
  Tiles,
  ValueTable,
} from "../ui";
import { Lines } from "../geometry/parts";
import "./solve.css";
import "./results.css";
import { exportNote, RunExport, setSuffix } from "./RunExport";
import { Publish } from "./Publish";
import { ShareLink } from "./ShareLink";
import { SetupChanged } from "./SetupChanged";
import type { FrozenContext, ItemStatus } from "./spec";
import { ActualAgainstEstimate, GenerateEstimate, RunEstimateFacts } from "./EstimateCard";
import { LaneRow, LaneRows, laneThreads, noSlotWords, stepsWords, WaitingRows } from "./lanes";
import type { BeforeGenerate, EstimateState } from "./useEstimate";
import { heldProps, useHeld } from "../session/held";

/** What each display kind is called in the Run panel's unit choice. */
const KIND_LABELS: Record<DisplayKind, string> = {
  length: "Length",
  pressure: "Stress",
  force: "Force",
  moment: "Moment",
  strain: "Strain",
  temperature: "Temperature",
  heatFlux: "Heat flux",
  heatFlow: "Heat flow",
  frequency: "Frequency",
};

/**
 * The result view's display units (M3.7, ADR-056): one list per kind, first "as the unit system"
 * (naming its unit), then every unit units.json has for the kind. A change redraws the figures,
 * legend, markers and probes from the stored SI values, without running again. A folded group
 * of the run's panel since M25.7a.
 */
function DisplayUnits({
  kinds,
  choice,
  onChange,
  onReset,
}: {
  /** The kinds the run shows, in order. */
  kinds: readonly DisplayKind[];
  choice: DisplayUnitChoice;
  onChange: (kind: DisplayKind, unit: string | null) => void;
  onReset: () => void;
}) {
  const system = useUnitSystem();
  const picked = kinds.some((kind) => choice[kind] !== undefined);
  return (
    <Group
      title="Units shown"
      defaultOpen={false}
      hint="Changes only how results are shown; nothing is run again."
      action={
        picked ? (
          <Button kind="quiet" onClick={onReset}>
            Show all in the unit system
          </Button>
        ) : undefined
      }
    >
      {kinds.map((kind) => (
        <SelectField
          key={kind}
          label={KIND_LABELS[kind]}
          value={choice[kind] ?? ""}
          onChange={(value) => onChange(kind, value || null)}
          options={[
            { value: "", label: `As the unit system (${systemUnit(system, kind)})` },
            ...unitsOf(kind).map((unit) => ({ value: unit, label: unit })),
          ]}
        />
      ))}
    </Group>
  );
}

/** The headings of the quantity list, in order. */
export const QUANTITY_GROUPS: readonly QuantityGroup[] = [
  "Displacement",
  "Stress",
  "Strain",
  "Mechanical strain",
  "Thermal strain",
  "Safety factor",
  "Error estimate",
  "Temperature",
  "Heat flux",
  "Mode shape",
];

/** One reason the setup cannot be run now, and the tree item that fixes it (null for none). */
export interface RunBlocker {
  message: string;
  item: string | null;
  /** What stopped the mesh, where the mesh's elements fail the quality gate (SPEC 4.5, M20.9d). */
  evidence?: FailureEvidence;
  /** A mesh too large to run: what would fit, and the button that sets it (M24.39, ADR-412). */
  offer?: { words: string; button: string; onUse: () => void };
}

/**
 * The warned rows of a mesh's quality gate before a run (M20.9a), how many of the mesh's elements
 * they count, and, where the run asks for it, why and whether the user has acknowledged them
 * (M20.35, M20.36). Since M25.6 the acknowledgement is given in the dialog at Run.
 */
export interface MeshWarnings {
  rows: readonly MeshGateRule[];
  /** The elements outside a warning limit, and the elements of the mesh (null when not known). */
  warned: number;
  elements: number | null;
  /**
   * Why the run waits for the acknowledgement (meshWarningsHeld: more than the share of SPEC 4.3 of
   * the mesh, or of one body, is warned), or null when it does not.
   */
  held: MeshWarningsHeld | null;
  /** Each body's warned elements where the mesh counts them (warnedBodies), for the words. */
  bodies: readonly WarnedBody[] | null;
  /** The bodies' names (bodyLabels). */
  labels: ReadonlyMap<number, string>;
  acknowledged: boolean;
}

/**
 * Why the run waits, in words ending in what it waits for: "That is more than 0.2 % of the mesh, so
 * Run asks you to accept them.", with the bodies that hold it named (M20.36). Until M25.6 it ended
 * "so the run waits for you to tick this box.".
 */
function heldWords(held: MeshWarningsHeld, labels: ReadonlyMap<number, string>): string {
  const reasons = [
    held.mesh ? `That is more than ${WARNED_SHARE_WORDS} of the mesh.` : null,
    held.bodies.length > 0 ? heldBodiesSentence(held.bodies, labels) : null,
    held.bodiesUnknown && !held.mesh ? BODIES_NOT_COUNTED_WORDS : null,
  ].filter((r) => r !== null);
  return `${reasons.join(" ").replace(/\.$/, "")}, so Run asks you to accept them.`;
}

/**
 * The warnings of the mesh's quality gate before a run (SPEC 4.3, 4.11; M20.9a), behind the ? mark
 * of the Solver panel's Warnings row since M25.6 (they were a box above Run): how many of the
 * mesh's elements are outside a warning limit, each warned row with its count, and why the run
 * waits for them (M20.35, ADR-265; M20.36, ADR-266), or that it does not, naming the body with the
 * largest share where the mesh has several. Where the run waits, the dialog at Run asks for them
 * among the Warnings. They describe the mesh, never the design.
 */
function MeshWarningsText({ warnings }: { warnings: MeshWarnings }) {
  const count = warnings.warned.toLocaleString("en");
  const about =
    warnings.elements === null
      ? `${count} of its elements`
      : `${count} of its ${warnings.elements.toLocaleString("en")} elements (${warnedSharePercent(warnings.warned, warnings.elements)})`;
  const held = warnings.held;
  const many = warnings.bodies !== null && warnings.bodies.length > 1;
  // The body with the largest share of warned elements, said when no body holds the run.
  const most = many
    ? [...(warnings.bodies ?? [])].filter((b) => b.warned > 0).sort((a, b) => b.warned / b.elements - a.warned / a.elements)[0]
    : undefined;
  return (
    <span className="solve-hint-lines" data-testid="mesh-quality-hint">
      <span>The mesh&apos;s quality gate warns about {about}:</span>
      {warnings.rows.map((row) => (
        <span key={row.id} data-gate-row="">
          {row.label}: {row.count.toLocaleString("en")} {row.count === 1 ? row.unit.replace(/s$/, "") : row.unit}
        </span>
      ))}
      {held !== null ? (
        <span>{heldWords(held, warnings.labels)}</span>
      ) : (
        <span>
          That is not more than {WARNED_SHARE_WORDS} of the mesh
          {many
            ? `, and no body has more than ${WARNED_BODY_SHARE_WORDS} of its elements warned${
                most === undefined ? "" : ` (the most, ${warnedBodyName(most.tag, warnings.labels)}: ${most.warned.toLocaleString("en")} of its ${most.elements.toLocaleString("en")}, ${warnedBodyPercent(most)})`
              }`
            : ""}
          , so Run does not ask you to accept them. The run&apos;s report counts these elements, and the Quality tab shows where they are.
        </span>
      )}
    </span>
    );
}

// The Warnings before the run and the dialog at Run that asks for them (M21.8, ADR-310; M25.6): RunChecks.tsx.
export type { RunWarning } from "./RunChecks";

/**
 * What still stops the setup from being run, under the Errors row: each line opens the tree item
 * it is about. The list was beside the Run button until M25.6.
 */
function Blockers({ blockers, onOpen }: { blockers: readonly RunBlocker[]; onOpen: (item: string) => void }) {
  return (
    <section className="solve-contents" aria-label="Before running">
    <ul className="solve-blockers">
      {blockers.map((blocker) => (
        <li key={blocker.message}>
          <Notice
            kind="error"
            role="note"
            actionBelow
            action={
              blocker.offer !== undefined && (
                <Button kind="quiet" onClick={blocker.offer.onUse}>
                  {blocker.offer.button}
                </Button>
              )
            }
          >
            {blocker.item === null ? (
              blocker.message
            ) : (
              <button type="button" className="link-button solve-open" onClick={() => onOpen(blocker.item ?? "")}>
                {blocker.message}
              </button>
            )}
            {blocker.offer !== undefined && ` ${blocker.offer.words}`}
          </Notice>
        </li>
      ))}
    </ul>
    </section>
  );
}

/** What each solver is, in a few words, after its name in the list. */
const SOLVER_KINDS: Record<Solver, string> = {
  pastix: "direct, fastest",
  spooles: "direct",
  iterative_cholesky: "iterative, least memory, less exact",
  iterative_scaling: "iterative, least memory, less exact",
};

/**
 * The equation solver (ADR-063): PaStiX by default, SPOOLES, or one of the iterative solvers,
 * each with about how many degrees of freedom of a solid block it holds in this analysis on the
 * estimator's machine (M24.34, ADR-398): a guide, since a run is judged by its own mesh's. Since
 * M25.6 a row of the panel: the list names each solver and what it is, and the sizes are behind
 * the row's ? mark.
 */
function SolverChoice({
  solver,
  order,
  kind,
  onChange,
}: {
  solver: Solver;
  order: ElementOrder;
  kind: RunKind;
  onChange: (solver: Solver) => void;
}) {
  const count = (n: number) => n.toLocaleString("en-US");
  const words = order === 1 ? "4-node" : "10-node";
  const modal = kind.analysis === "modal";
  const largest = (s: Solver) => largestModel(solidBlock(s, order, kind), s, kind, { memoryBytes: estimatorTable.limitMemoryBytes });
  /** About the largest block a solver holds in this run, or why it has none (M6.3). */
  const limit = (s: Solver) =>
    runSolverProblem(s, kind) === null ? `up to about ${count(largest(s).dofs)} degrees of freedom` : "not for modal analysis";
  return (
    <section className="solve-contents" aria-label="Equation solver">
    <SelectField
      label="Equation solver"
      help="solver"
      value={solver}
      onChange={(next) => onChange(next as Solver)}
      options={SOLVERS.map((s) => ({ value: s, label: `${SOLVER_LABELS[s]} (${isIterative(s) ? "iterative" : "direct"})` }))}
      state={isIterative(solver) ? "warn" : undefined}
      reason={ITERATIVE_ACCURACY_NOTE}
      hint={
        <span className="solve-hint-lines" data-testid="solver-limits">
          {SOLVERS.map((s) => (
            <span key={s} data-solver-limit={s}>
              {SOLVER_LABELS[s]} ({SOLVER_KINDS[s]}), {limit(s)}
            </span>
          ))}
          <span>
            The sizes are for a solid block of {words} elements on a {limitMemoryText()} machine
            {modal && ` with ${kind.modes ?? MAX_MODES} modes`}
            {runSolverProblem(solver, kind) === null &&
              `: with ${SOLVER_LABELS[solver]}, about ${count(largest(solver).elements)} elements`}
            . A run is accepted by the memory and time its own mesh&apos;s degrees of freedom need with the solver and the
            analysis, so a thin-walled part may have more. A node has{" "}
            {dofsPerNode(kind.analysis) === 1 ? "1 degree of freedom, its temperature" : "3 degrees of freedom"}.
            {order === 2 && runSolverProblem(solver, kind) === null && (
              <>
                {" "}
                A node of a 20-node hexahedron needs about {hexahedralNodeWeightText(solver, kind)} times the{" "}
                {SOLVER_LABELS[solver]} memory of a node of a tetrahedron, so a mesh with hexahedra may have fewer.
              </>
            )}
          </span>
        </span>
      }
    />
    </section>
  );
}

/**
 * The solver's thread count before a run (SPEC 2.2.1's L3 thread counts, read-only; M23.5b): the
 * server sets it, so the row says what it will be and why, never a field. `slotThreads` is the
 * server's own figure for PaStiX in the slots the run may go in (`laneThreads`, M24.27, ADR-386);
 * without one the row gives no number. Each run's record says the count it ran on.
 */
export function threadsText(solver: Solver, slotThreads: number | null): { value: string; hint: string } {
  if (solver === "pastix") {
    const why =
      "Measured with every slot busy, 2 threads solved sooner than 1 with the same results; more were not measured. " +
      "The run record says how many threads each run used.";
    if (slotThreads === null) {
      return {
        value: "Set by the server",
        hint:
          "PaStiX runs on the threads its solver slot gives it. The number is shown here once this simulation has a mesh " +
          `and an estimate, where the server knows its slots' threads. ${why}`,
      };
    }
    return {
      value: `${slotThreads}, set by the server`,
      hint:
        `PaStiX runs on the threads its solver slot gives it: ${slotThreads} in the slots a run of this mesh may go in now, ` +
        `the fewest where they differ. ${why}`,
    };
  }
  return {
    value: "1",
    hint: `${SOLVER_LABELS[solver]} always runs on 1 thread: ${
      solver === "spooles"
        ? "on more, its results are not always the same from one run to the next"
        : "it was measured on 1, and is held to it"
    }. PaStiX alone runs on more.`,
  };
}

/** The solver a run used: its frozen spec's, or SPOOLES for runs made before ADR-063. */
function runSolver(run: Pick<RunView, "spec" | "result">): Solver {
  return frozenRunSolver(run.spec, run.result);
}

/**
 * What is typed for the stop limit: the multiplier, with the text to show where it had a decimal
 * comma, or why it is not one (M8.3; a comma by `readNumber`'s rule, M24.38, ADR-411).
 */
export function readStopMultiplier(text: string): { factor: number; plain?: string } | { problem: string } {
  const reading = readNumber(text);
  if (reading.kind === "problem" && reading.problem !== NOT_A_NUMBER) return { problem: reading.problem };
  if (reading.kind !== "value" || reading.value < MIN_STOP_MULTIPLIER || reading.value > MAX_STOP_MULTIPLIER) {
    return { problem: `Enter a multiplier from ${MIN_STOP_MULTIPLIER} to ${MAX_STOP_MULTIPLIER}.` };
  }
  return reading.text === text ? { factor: reading.value } : { factor: reading.value, plain: reading.text };
}

/** The multiplier typed for the stop limit, or null when it is not a number in range (M8.3). */
export function stopMultiplier(text: string): number | null {
  const read = readStopMultiplier(text);
  return "factor" in read ? read.factor : null;
}

/**
 * What the stop limit's row says before a run (M8.3): the time it stops at where the estimate is in,
 * and whether the time used then counts. Where the lane a run would go in brings its own multiple
 * of the estimate down to the lane's stop time, a stop there counts nothing (SPEC 10.6, 10.7;
 * M23.2a, ADR-368).
 */
export function stopLimitHint(seconds: number | null, factor: number | null, laneStop: number | null): string {
  if (factor === null || seconds === null) {
    return `The run is stopped if it is still solving after this many times the estimated time, never sooner than ${limitWords(MIN_STOP_SECONDS)}, and the time it used counts as solver time used.`;
  }
  const own = stopLimitSeconds(seconds, factor);
  const limit = laneStop === null ? own : stopLimitSeconds(seconds, factor, laneStop);
  if (laneStop !== null && limit === laneStop && limit <= own) {
    return `The run is stopped if it is still solving after ${limitTime(limit)}, the stop time of its lane; the time it used then does not count.`;
  }
  return `The run is stopped if it is still solving after ${limitTime(limit)}, and the time it used counts as solver time used.`;
}

/** Whether the lane's stop time, not the run's own multiple of the estimate, is its stop limit. */
export function cappedByLane(seconds: number, factor: number, laneStop: number | null): boolean {
  return laneStop !== null && stopLimitSeconds(seconds, factor, laneStop) === laneStop && laneStop <= stopLimitSeconds(seconds, factor);
}

/**
 * The stop limit (M8.3) as a row: a multiplier of the estimated time, in a field that ends in
 * "× estimate"; what it means, with the time where the estimate gives it, is behind its ? mark.
 */
function StopLimit({
  multiplier,
  seconds,
  laneStop,
  onChange,
}: {
  multiplier: string;
  /** The estimated solving time, when the estimate is in. */
  seconds: number | null;
  /** The stop time of the lane the run would go in, when the estimate gives one (M23.2a). */
  laneStop: number | null;
  onChange: (multiplier: string) => void;
}) {
  const id = useId();
  const read = readStopMultiplier(multiplier);
  const factor = "factor" in read ? read.factor : null;
  const problem = "problem" in read ? read.problem : undefined;
  // While a decimal comma waits to be shown as a point, the row says how it is read.
  const plain = "plain" in read ? read.plain : undefined;
  const reason = problem ?? (plain === undefined ? undefined : `= ${plain}`);
  const showPlain = () => {
    if (plain !== undefined) onChange(plain);
  };
  const hint = <span data-testid="stop-limit-hint">{stopLimitHint(seconds, factor, laneStop)}</span>;
  return (
    <PropertyRow
      name="Stop limit"
      htmlFor={id}
      help="solver"
      hint={hint}
      hintId={`${id}-hint`}
      state={problem === undefined ? undefined : "error"}
      reason={reason}
      reasonId={`${id}-reason`}
    >
      <div className="ui-quantity" data-invalid={problem !== undefined}>
        {/* Not the browser's number box: set to English it drops a comma as it is typed, so 1,5 was 15. */}
        <input
          id={id}
          className="ui-quantity-value ui-figures"
          inputMode="decimal"
          autoComplete="off"
          value={multiplier}
          aria-invalid={problem !== undefined}
          aria-describedby={reason === undefined ? `${id}-hint` : `${id}-reason ${id}-hint`}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") showPlain();
          }}
          onBlur={showPlain}
        />
        <span className="solve-suffix" aria-hidden="true">
          × estimate
        </span>
      </div>
    </PropertyRow>
  );
}

/**
 * The estimate for the current mesh (ADR-049) as rows: degrees of freedom, solver memory, solving
 * time and when the stop limit stops it; where it comes from is behind the group's ? mark.
 */
function Estimate({
  state,
  beforeGenerate,
  multiplier,
}: {
  state: EstimateState;
  /** The estimate card before Generate, shown while the mesh runs use is not made yet (M20.11). */
  beforeGenerate: BeforeGenerate | null;
  /** The stop limit's multiplier as typed. */
  multiplier: string;
}) {
  if (state.kind === "none") return beforeGenerate === null ? null : <GenerateEstimate estimate={beforeGenerate} />;
  if (state.kind !== "loaded") {
    return (
      <Group title="Estimate" help="estimate">
        <ReadRow name="Estimate" muted>
          {state.kind === "loading" ? "Estimating memory and time…" : `No estimate: ${state.problem}`}
        </ReadRow>
      </Group>
    );
  }
  const { estimate } = state;
  const lanes = state.lanes ?? null;
  const factor = stopMultiplier(multiplier);
  return (
    <section className="solve-contents" aria-label="Estimate">
      <Group
        title="Estimate"
        help="estimate"
        hint={
          <>
            Estimated for this mesh&apos;s {estimate.nodes.toLocaleString("en-US")} nodes
            {estimate.analysis === "modal" && estimate.modes !== undefined && ` and ${estimate.modes} modes`} from the
            solver benchmark of a stocky block; slender parts usually need less memory.
            {estimate.extrapolated && " The mesh is larger than any the estimate was measured on, so it is less certain."}
          </>
        }
      >
        <RunEstimateFacts estimate={estimate} />
        <LaneRows lanes={state.lanes ?? null} />
        <ReadRow name="Stops after" figures>
          <span data-testid="stops-after">
            {factor === null ? "–" : limitWords(stopLimitSeconds(estimate.seconds, factor, state.laneStop ?? undefined))}
            {factor !== null && lanes?.lane != null && cappedByLane(estimate.seconds, factor, state.laneStop ?? null) && (
              <span className="ui-row-muted"> · the {lanes.lane} lane&apos;s stop</span>
            )}
          </span>
        </ReadRow>
        {estimate.recommended === null && (
          <Notice kind="warn" role="note">
            By the estimate no solver slot has enough memory for this mesh, so the run may stop for lack of memory, and the
            time it used then counts. A coarser mesh, or linear elements, needs less.
          </Notice>
        )}
      </Group>
    </section>
  );
}

/** A stop limit as minutes and seconds, or hours, minutes and seconds (M8.3). */
/**
 * What gave a run its stop limit, as said beside it: the 12-hour ceiling, its lane's stop time
 * where the lane brought its own multiple of the estimate down (SPEC 10.6; M23.2a, ADR-368), the
 * shortest a run may have (M24.34, ADR-398), or that multiple.
 */
export function stopLimitReason(run: Pick<RunView, "stopLimit" | "estimate" | "slot">, estimated: string): string {
  if (run.stopLimit === null) return "";
  if (atStopCeiling(run.stopLimit.seconds)) return "the 12-hour ceiling";
  const lane = run.slot.slotClass;
  if (lane !== "solve" && run.estimate !== null && atLaneStop(run.stopLimit.seconds, run.estimate.seconds, run.stopLimit.multiplier)) {
    return `the ${lane} lane's stop time`;
  }
  if (atStopFloor(run.stopLimit.seconds)) return "the shortest a run may have";
  return `${run.stopLimit.multiplier} × ${estimated}`;
}

function limitTime(seconds: number): string {
  return seconds < 60 ? `${seconds} s` : clock(seconds * 1000);
}

/** A stop limit in words, as the Solver panel's Stops after row gives it: "1 min 33 s" (M25.6). */
export function limitWords(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return [h > 0 ? `${h} h` : null, m > 0 ? `${m} min` : null, s > 0 || seconds < 60 ? `${s} s` : null].filter((part) => part !== null).join(" ");
}

/** The estimate a run started with. */
function estimateText(run: RunView): string | null {
  const { estimate } = run;
  if (estimate === null) return null;
  return `about ${duration(estimate.seconds)} and ${memory(estimate.memoryBytes)} of solver memory`;
}

/** What the viewer draws of the run's results: for a modal run (M6.2) the mode whose shape is
 * drawn, from 1, and whether it swings. */
export type ResultChoice = {
  quantity: Quantity;
  deformation: Deformation;
  mode: number;
  /** The result set of a run of load cases shown, from 1: a load case, or a combination after
   * them (M21.4, ADR-317); left out for the first, and for a run without sets. */
  set?: number;
  /** Whether the deformed shape moves: a mode shape swings, a static shape grows (M17.2). */
  animate: boolean;
  /** Whether the motion is held at the frame shown (M17.2). */
  paused?: boolean;
  /** How fast it moves, 1 for one cycle in 1.6 s (M17.2). */
  speed?: number;
  /** How many times the chosen deformation is drawn (M17.2); 1 or left out as chosen. */
  exaggeration?: number;
  /** The components a vector or tensor component is shown in (M16.2); null or left out: global. */
  components?: ResultComponents | null;
  /** The legend's bands, colours and range (M17.1); null or left out: nine rainbow bands over
   * the values drawn. */
  legend?: ViewLegend | null;
  /** The safety factor tool's theory, limit and output (M21.11); null or left out: the stored
   * safety factor against yield. */
  safety?: SafetySettings | null;
};

/** The choice of components (M16.2): global axes, or along or about one of the run's systems.
 * In the ribbon (`ribbon`) the label is a span above the menu, as its other fields. */
export function ComponentsField({
  run,
  choice,
  onChange,
  ribbon = false,
}: {
  run: Pick<RunView, "spec">;
  choice: ResultComponents | null;
  onChange: (next: ResultComponents | null) => void;
  ribbon?: boolean;
}) {
  const systems = run.spec.coordinateSystems ?? [];
  const value = choice === null ? "global" : `${choice.kind}:${choice.system}`;
  const pick = (next: string) => {
    const [kind, ...id] = next.split(":");
    onChange(kind === "cartesian" || kind === "cylindrical" ? { kind, system: id.join(":") } : null);
  };
  if (!ribbon) {
    // In a panel, a row of the shared controls (M25.7a).
    return (
      <SelectField
        label="Components"
        value={value}
        onChange={pick}
        options={[
          { value: "global", label: "Global axes" },
          ...systems.flatMap((c) => [
            { value: `cartesian:${c.id}`, label: `Along ${c.name}` },
            { value: `cylindrical:${c.id}`, label: `Cylindrical about ${c.name}'s z axis` },
          ]),
        ]}
      />
    );
  }
  return (
    <label className={ribbon ? "ribbon-field" : undefined}>
      {ribbon ? <span>Component</span> : "Components"}
      <select
        value={value}
        onChange={(event) => {
          const [kind, ...id] = event.target.value.split(":");
          onChange(kind === "cartesian" || kind === "cylindrical" ? { kind, system: id.join(":") } : null);
        }}
      >
        <option value="global">Global axes</option>
        {systems.map((c) => (
          <Fragment key={c.id}>
            <option value={`cartesian:${c.id}`}>Along {c.name}</option>
            <option value={`cylindrical:${c.id}`}>Cylindrical about {c.name}'s z axis</option>
          </Fragment>
        ))}
      </select>
    </label>
  );
}

/** True when a run's result choice can be shown in a system's components (M16.2). */
export function offersComponents(run: Pick<RunView, "spec">, quantity: Quantity): boolean {
  return (run.spec.coordinateSystems ?? []).length > 0 && isDirected(quantity);
}

/**
 * What a result set of a run of load cases is called in the lists that choose it (M21.4, ADR-317):
 * "Load case: Pressure", or "Combination: Ultimate".
 */
export function resultSetLabel(entry: { kind: "loadCase" | "combination"; name: string }): string {
  return `${entry.kind === "loadCase" ? "Load case" : "Combination"}: ${entry.name}`;
}

/**
 * The choice of result set of a run of load cases (M21.4, ADR-317): each load case, then each
 * combination; nothing for a run without sets. In the ribbon (`ribbon`) the label is a span above
 * the menu, as its other fields.
 */
export function ResultSetField({
  result,
  set,
  onChange,
  ribbon = false,
  hint,
}: {
  result: SolveResult;
  set: number | undefined;
  onChange: (set: number) => void;
  ribbon?: boolean;
  /** In a panel, what the set chosen is, behind the row's ? mark. */
  hint?: ReactNode;
}) {
  const sets = result.resultSets ?? [];
  if (sets.length === 0) return null;
  if (!ribbon) {
    // In a panel, a row of the shared controls (M25.7a).
    return (
      <SelectField
        label="Result set"
        hint={hint}
        value={String(set ?? 1)}
        onChange={(next) => onChange(Number(next))}
        options={sets.map((entry) => ({ value: String(entry.set), label: resultSetLabel(entry) }))}
      />
    );
  }
  return (
    <label className={ribbon ? "ribbon-field" : undefined}>
      {ribbon ? <span>Result set</span> : "Result set"}
      <select value={set ?? 1} onChange={(event) => onChange(Number(event.target.value))}>
        {sets.map((entry) => (
          <option key={entry.set} value={entry.set}>
            {resultSetLabel(entry)}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * What the Run panel says of the result set shown (M21.4): a load case's loads, or how a
 * combination is worked out from the load cases; null for a run without sets.
 */
export function resultSetNote(run: Pick<RunView, "spec">, result: SolveResult, set: number | undefined): string | null {
  const entry = (result.resultSets ?? [])[(set ?? 1) - 1];
  if (entry === undefined) return null;
  const cases = run.spec.loadCases ?? [];
  if (entry.kind === "loadCase") {
    const names = (cases.find((c) => c.id === entry.id)?.loads ?? [])
      .map((id) => run.spec.loads.find((l) => l.id === id)?.name)
      .filter((name): name is string => name !== undefined);
    return `Load case "${entry.name}": ${names.length === 0 ? "no load" : names.join(", ")}, solved as a static step of its own on the same supports.`;
  }
  const combination = (run.spec.combinations ?? []).find((c) => c.id === entry.id);
  const words = combination === undefined ? "" : ` = ${combinationWords(combination, cases)}`;
  return `Combination "${entry.name}"${words}: worked out by ClearFEA from the load cases' results after the solve, value by value, so it has no error estimate.`;
}

/** A modal run's mode shape has no true scale (M6.2). */
export const MODE_DEFORMATIONS: readonly Deformation[] = ["auto", "undeformed"];

export const DEFORMATIONS: Record<Deformation, string> = {
  auto: "Deformed, exaggerated to be seen",
  true: "Deformed, true scale",
  undeformed: "Undeformed",
};

/** The same choices in the few words the ribbon's list has room for; its tooltip gives the whole words. */
export const DEFORMATIONS_SHORT: Record<Deformation, string> = {
  auto: "Exaggerated",
  true: "True scale",
  undeformed: "Undeformed",
};

function figure(value: number, unit: string, kind: string): string {
  return `${Number(fromSi(value, unit, kind).toPrecision(4))} ${unit}`;
}

/** A value to four figures, as `figure` writes it, without its unit: the number of a tile. */
function amount(value: number, unit: string, kind: string): string {
  return `${Number(fromSi(value, unit, kind).toPrecision(4))}`;
}

/** A safety factor to three figures; the worker keeps none above SAFETY_FACTOR_CAP (ADR-054). */
function safetyFactorText(value: number): string {
  return value >= SAFETY_FACTOR_CAP ? `${SAFETY_FACTOR_CAP} or more` : `${Number(value.toPrecision(3))}`;
}

/** Where a value is; a coordinate under a millionth of the model's size, `size` (placeScale), is 0. */
function at(position: number[], unit: string, size: number): string {
  return `at (${placeWithoutRoundOff(position, size).map((p) => Number(fromSi(p, unit, "length").toPrecision(4))).join(", ")}) ${unit}`;
}

/** A vector's components to four figures, in brackets, with the unit. */
function components(values: readonly number[], unit: string, kind: string): string {
  return `(${values.map((v) => Number(fromSi(v, unit, kind).toPrecision(4))).join(", ")}) ${unit}`;
}

/** A vector's components to four figures, one to a column of a table (M25.7a). */
function columns(values: readonly number[], unit: string, kind: string): string[] {
  return values.map((v) => `${Number(fromSi(v, unit, kind).toPrecision(4))}`);
}

/** A fraction as a percentage to two figures. */
function percent(ratio: number): string {
  return `${Number((100 * ratio).toPrecision(2))} %`;
}

/**
 * The start of the warning on the largest nodal von Mises stress (ADR-303, ADR-315), which the
 * panel keeps in view: how far the nodal largest is from the largest at the integration points,
 * up to the limit it passes ("…, more than 10 %"). The whole warning is behind its ? mark.
 */
export function pointWarningLead(warning: string): string {
  const limit = warning.indexOf(" %", warning.indexOf("more than"));
  return limit < 0 ? warning : `${warning.slice(0, limit + 2)}.`;
}

/** What the smallest stress is the smallest of, beside a model that shows its surface's (M22.33, ADR-417). */
const WHOLE_PART_NOTE =
  "The smallest in the whole part, inside it as well as on its surface. The model marks the smallest on what is drawn, as Surface min where the two differ.";

/**
 * The answers of a structural run first (ADR-348 item 11; SPEC 11.1): the largest von Mises
 * stress and displacement with where they are, the smallest safety factor against yield, and the
 * error estimate at the peak with the largest von Mises stress at the integration points beside
 * it, as tiles; the tile of the quantity the model shows is marked. Then the smallest von Mises
 * stress, and since M21.7 (ADR-303) the largest Tresca stress and equivalent strain, as rows,
 * each with where it is behind its ? mark. What qualifies a value (the stress at the integration
 * points and how far the nodal largest is from it, the error estimate's largest and where it is)
 * is behind the tile's ? mark, word for word as the panel printed it before M25.7a. Nothing for a
 * quantity the run did not solve.
 */
function StructuralAnswers({ result, units, shown }: { result: SolveResult; units: ResultUnits; shown: Quantity }) {
  const size = placeScale(result);
  const least = result.vonMises?.min;
  const leastShown = least === undefined ? 0 : withoutRoundOff(least.value, result.vonMises?.max.value);
  const points = result.integrationPoints;
  const agreement = pointAgreement(result);
  const atPoints =
    points === undefined
      ? null
      : `${figure(points.vonMises.value, units.pressure, "pressure")} at the integration points, ${at(points.vonMises.position, units.length, size)}; the nodal largest is ${signedPercent(points.difference)} from it${points.spread === undefined ? "" : `, and the elements round it ${spreadWords(points.spread)}`}`;
  const stressHint =
    atPoints === null && agreement === null ? undefined : (
      <span className="run-hint-lines">
        {atPoints !== null && <span>{atPoints}</span>}
        {agreement !== null && (
          <span role="note" aria-label="Integration-point note">
            {agreement}
          </span>
        )}
      </span>
    );
  const error = result.stressError;
  return (
    <>
      <Tiles>
        {result.vonMises && (
          <Tile
            name="Von Mises stress, max"
            value={amount(result.vonMises.max.value, units.pressure, "pressure")}
            unit={units.pressure}
            place={at(result.vonMises.max.position, units.length, size)}
            hint={stressHint}
            shown={shown === "vonMises"}
          />
        )}
        {result.displacement && (
          <Tile
            name="Displacement, max"
            value={amount(result.displacement.max.value, units.length, "length")}
            unit={units.length}
            place={at(result.displacement.max.position, units.length, size)}
            shown={shown === "displacement"}
          />
        )}
        {result.safetyFactor ? (
          <Tile
            name="Safety factor, min"
            value={safetyFactorText(result.safetyFactor.min.value)}
            place={`against yield, ${at(result.safetyFactor.min.position, units.length, size)}`}
            shown={shown === "safetyFactor"}
          />
        ) : result.vonMises === undefined ? null : (
          <Tile
            name="Safety factor, min"
            value="None"
            place="against yield"
            hint="None: it needs a yield strength for every material. Enter them under Materials and run again."
          />
        )}
        {error && (
          <Tile
            name="Error estimate at peak"
            value={amount(error.atPeak, units.fraction, "fraction")}
            unit={units.fraction}
            place={points === undefined ? "at the largest von Mises stress" : `${figure(points.vonMises.value, units.pressure, "pressure")} at the integration points`}
            hint={
              <span className="run-hint-lines">
                <span>{figure(error.atPeak, units.fraction, "fraction")} at the largest von Mises stress</span>
                <span>
                  CalculiX's estimate, from how much the stress changes across the elements there; the largest,{" "}
                  {figure(error.max.value, units.fraction, "fraction")} {at(error.max.position, units.length, size)}, is where the stress is small or
                  changes sign
                </span>
              </span>
            }
            shown={shown === "stressError"}
          />
        )}
      </Tiles>
      {least && (
        <ReadRow
          name="Von Mises stress, min"
          figures
          hint={
            leastShown === least.value
              ? `${at(least.position, units.length, size)}. ${WHOLE_PART_NOTE}`
              : `${at(least.position, units.length, size)}. The run holds ${figure(least.value, units.pressure, "pressure")} there, under a millionth of the largest: round-off, shown as 0. ${WHOLE_PART_NOTE}`
          }
        >
          {figure(leastShown, units.pressure, "pressure")}
        </ReadRow>
      )}
      {result.tresca && (
        <ReadRow name="Tresca, max" figures hint={at(result.tresca.max.position, units.length, size)}>
          {figure(result.tresca.max.value, units.pressure, "pressure")}
        </ReadRow>
      )}
      {result.equivalentStrain && (
        <ReadRow name="Equivalent strain, max" figures hint={at(result.equivalentStrain.max.position, units.length, size)}>
          {figure(result.equivalentStrain.max.value, units.strain, "strain")}
        </ReadRow>
      )}
    </>
  );
}

/**
 * Reactions per support and totals per load as a table of their three force components, and
 * the balance of loads against reactions (ADR-051; ADR-348 item 11). A support's moment about its
 * faces' or edges' centre is behind its row's ? mark, and the applied and reaction totals about
 * the origin behind the Out of balance row's, word for word as the panel printed them before
 * M25.7a. Since M22.26 a row's name stands over its three figures, which leave it no room beside
 * them, and a component under a millionth of the balance's scale is shown as 0, as the report
 * prints it (ADR-079). Numbers only.
 */
function Reactions({ result, spec, units }: { result: SolveResult; spec: SimulationSpec; units: ResultUnits }) {
  const supportName = new Map(spec.supports.map((s) => [s.id, s.name]));
  // A support on edges only takes its moment about its edges' centre (ADR-105).
  const onEdges = new Set(spec.supports.filter((s) => s.faces.length === 0 && supportEdges(s).length > 0).map((s) => s.id));
  const loadName = new Map(spec.loads.map((l) => [l.id, l.name]));
  const size = placeScale(result);
  const balance = result.balance;
  // Without a balance (a run solved before M3.2) there is no scale, and every figure is as stored.
  const clean = (values: readonly number[], scale: number | undefined) => values.map((v) => withoutRoundOff(v, scale));
  const force = (values: readonly number[]) => clean(values, balance?.forceScale);
  const momentOf = (values: readonly number[]) => clean(values, balance?.momentScale);
  const rows = [
    ...(result.reactions ?? []).map((reaction) => {
      const name = supportName.get(reaction.supportId) ?? reaction.supportId;
      const moment =
        reaction.moment && reaction.point
          ? `moment ${components(momentOf(reaction.moment), units.moment, "moment")} about the ${onEdges.has(reaction.supportId) ? "edges'" : "faces'"} centre ${at(reaction.point, units.length, size)}`
          : undefined;
      return {
        name,
        head: (
          <span className="run-row-head">
            {name}
            <HelpMark label={`Reaction, ${name}`} text={moment} />
          </span>
        ),
        values: columns(force(reaction.force), units.force, "force"),
      };
    }),
    ...(result.loads ?? []).map((load) => ({
      name: `Applied, ${loadName.get(load.loadId) ?? load.loadId}`,
      values: columns(force(load.force), units.force, "force"),
    })),
  ];
  return (
    <>
      {rows.length > 0 && (
        <ValueTable
          caption="Reactions and loads"
          captionHidden
          stacked
          columns={[
            { name: "Fx", unit: `(${units.force})` },
            { name: "Fy", unit: `(${units.force})` },
            { name: "Fz", unit: `(${units.force})` },
          ]}
          rows={rows}
        />
      )}
      {!outputsOf(spec).reactions ? (
        <ReadRow name="Load balance" muted>
          The setup's output requests left the reactions out, so this run has no reactions or balance check.
        </ReadRow>
      ) : balance === undefined ? (
        <ReadRow name="Load balance" muted>
          Run again to see reaction moments and the balance of loads and reactions.
        </ReadRow>
      ) : (
        // The value has the row's whole width under its name, and no figure is cut from its unit
        // (a figure such as 2.7e-7 would otherwise break at its minus sign).
        <div className="run-wide-value">
          <ReadRow
            name="Out of balance"
            figures
            hint={
              <span className="run-hint-lines">
                <span>Load balance, about the origin</span>
                <span>
                  applied {components(force(balance.appliedForce), units.force, "force")}, reactions{" "}
                  {components(force(balance.reactionForce), units.force, "force")}
                </span>
                <span>
                  applied moment {components(momentOf(balance.appliedMoment), units.moment, "moment")}, reactions{" "}
                  {components(momentOf(balance.reactionMoment), units.moment, "moment")}
                </span>
                <span>Force and moment components smaller than one millionth of the scales below are shown as 0.</span>
              </span>
            }
          >
            force <span className="run-figure">{percent(balance.forceRatio)}</span> of{" "}
            <span className="run-figure">
              {Number(fromSi(balance.forceScale, units.force, "force").toPrecision(4))} {units.force}
            </span>
            , moment <span className="run-figure">{percent(balance.momentRatio)}</span> of{" "}
            <span className="run-figure">
              {Number(fromSi(balance.momentScale, units.moment, "moment").toPrecision(4))} {units.moment}
            </span>
          </ReadRow>
        </div>
      )}
    </>
  );
}

/** A heat flow into the body, or out of it, as a positive figure with its direction. */
function heatFlowText(heat: number, unit: string): string {
  const size = figure(Math.abs(heat), unit, "heatFlow");
  return heat > 0 ? `${size} in` : heat < 0 ? `${size} out` : size;
}

/**
 * The answers of a steady-state thermal run (M5.1), or of a thermal stress run's thermal step
 * (M5.4): its highest and lowest temperature and, since M5.3, its largest heat flux as tiles, each
 * with where it is, then the heat each thermal load brings in or takes out and the heat balance.
 * Absolute temperatures, converted with their offset. Numbers only.
 */
function ThermalAnswers({ result, spec, units, shown }: { result: SolveResult; spec: SimulationSpec; units: ResultUnits; shown: Quantity }) {
  const { temperature, heatFlux, heatFlows, heatBalance } = result;
  const size = placeScale(result);
  const loadName = new Map(spec.loads.map((l) => [l.id, l.name]));
  const formula = temperaturesByFormula(spec) ? (spec.temperatureField ?? null) : null;
  const flows = formula === null && heatFlux !== undefined && heatFlows !== undefined && heatBalance !== undefined;
  return (
    <>
      {temperature === undefined ? (
        <ReadRow name="Temperature" muted>
          The run reported no temperatures. Run it again.
        </ReadRow>
      ) : null}
      <Tiles>
        {temperature !== undefined && (
          <>
            <Tile
              name="Temperature, max"
              value={amount(temperature.max.value, units.temperature, "temperature")}
              unit={units.temperature}
              place={at(temperature.max.position, units.length, size)}
              shown={shown === "temperature"}
            />
            <Tile
              name="Temperature, min"
              value={amount(temperature.min.value, units.temperature, "temperature")}
              unit={units.temperature}
              place={at(temperature.min.position, units.length, size)}
            />
          </>
        )}
        {flows && heatFlux !== undefined && (
          <Tile
            name="Heat flux, max"
            value={amount(heatFlux.max.value, units.heatFlux, "heatFlux")}
            unit={units.heatFlux}
            place={at(heatFlux.max.position, units.length, size)}
            shown={shown === "heatFlux"}
          />
        )}
      </Tiles>
      {formula !== null ? (
        // No heat is solved where a formula gives the temperatures (M21.14, ADR-293).
        <ReadRow
          name="Temperatures"
          hint={`(${formula.formula.unit}; x, y and z in ${formula.formula.lengthUnit}, global axes); no heat is solved, so there are no heat flows.`}
        >
          Given by the formula <code>T(x, y, z) = {formula.formula.expression}</code>
        </ReadRow>
      ) : !flows || heatFlows === undefined || heatBalance === undefined ? (
        <ReadRow name="Heat flows" muted>
          Run again to see the heat flux, each load's heat flow and the heat balance.
        </ReadRow>
      ) : (
        <>
          {heatFlows.length > 0 && (
            <ValueTable
              caption="Heat flows"
              captionHidden
              columns={[{ name: "Heat flow" }]}
              rows={heatFlows.map((flow) => ({
                name: `Heat flow, ${loadName.get(flow.loadId) ?? flow.loadId}`,
                values: [heatFlowText(flow.heat, units.heatFlow)],
              }))}
            />
          )}
          <ReadRow name="Heat balance" figures>
            in {figure(heatBalance.heatIn, units.heatFlow, "heatFlow")}, out {figure(heatBalance.heatOut, units.heatFlow, "heatFlow")}
          </ReadRow>
          <ReadRow name="Out of balance" figures>
            {percent(heatBalance.ratio)} of {figure(heatBalance.scale, units.heatFlow, "heatFlow")}
          </ReadRow>
        </>
      )}
    </>
  );
}

/**
 * A modal run's natural frequencies, mode 1 first (M6.1, ADR-070), as a table whose rows pick
 * the mode shape the viewer draws (M6.2, ADR-071), and the Warnings of its modes: a frequency
 * range the modes found do not cover, and rigid-body modes the supports did not leave (M21.8). A
 * mode near zero is a rigid-body mode of a body no support holds; rounding can put it a little
 * below zero. Those the run counted say so beside their number, and the first mode after them is
 * the one shown until another is picked (runChoice; M22.33, ADR-417). How the shape is drawn is in the panel's Show on the model.
 */
function ModalAnswers({
  result,
  units,
  choice,
  onChoiceChange,
  fileName,
}: {
  result: SolveResult;
  units: ResultUnits;
  choice: ResultChoice;
  onChoiceChange: (next: ResultChoice) => void;
  /** The start of the CSV's file name (M21.11). */
  fileName: string;
}) {
  const frequencies = result.frequencies ?? [];
  const largest = Math.max(0, ...frequencies.map((f) => Math.abs(f)));
  const rigid = frequencies.some((f) => Math.abs(f) <= RIGID_BODY_FRACTION * largest);
  const rigidCount = rigidBodyModes(result);
  const rigidModes = result.rigidModes === undefined ? null : rigidModesWords(result.rigidModes);
  return (
    <>
      {frequencies.length === 0 ? (
        <ReadRow name="Natural frequencies" muted>
          The run reported no frequencies. Run it again.
        </ReadRow>
      ) : (
        <>
          <table className="ui-table run-frequencies">
            <caption className="ui-vh">Natural frequencies</caption>
            <thead>
              <tr>
                <th scope="col">Mode</th>
                <th scope="col" className="ui-table-number">
                  Frequency <span className="ui-table-unit">({units.frequency})</span>
                </th>
                <th scope="col">Shown</th>
              </tr>
            </thead>
            <tbody>
              {frequencies.map((f, k) => {
                const mode = k + 1;
                const shown = choice.mode === mode;
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the mode number is the position
                  <tr key={k} data-shown={shown ? "true" : undefined} onClick={() => onChoiceChange({ ...choice, mode })}>
                    <th scope="row">
                      {mode}
                      {mode <= rigidCount && <span className="run-mode-rigid"> rigid body</span>}
                    </th>
                    <td className="ui-table-number">{Number(fromSi(f, units.frequency, "frequency").toPrecision(4))}</td>
                    <td>
                      <input
                        type="radio"
                        name="mode-shown"
                        aria-label={`Show mode ${mode}`}
                        checked={shown}
                        onChange={() => onChoiceChange({ ...choice, mode })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="run-buttons">
            <Button
              onClick={() =>
                saveBlob(
                  new Blob([frequenciesCsv(frequencies, units.frequency)], { type: "text/csv;charset=utf-8" }),
                  `${fileName}-frequencies.csv`,
                )
              }
            >
              Natural frequencies (CSV)
            </Button>
          </div>
        </>
      )}
      {result.frequencyRangeCovered === false && (
        <Notice kind="warn" role="note">
          <span data-testid="frequency-range-not-covered">{FREQUENCY_RANGE_NOT_COVERED}</span>
        </Notice>
      )}
      {rigidModes !== null ? (
        rigidModes.differs ? (
          <Notice kind="warn" role="note">
            <span data-testid="rigid-modes">{rigidModes.text}</span>
          </Notice>
        ) : (
          <ReadRow name="Rigid-body modes" muted>
            {/* The row's name says what the sentence's start did. */}
            <span data-testid="rigid-modes">{rigidModes.text.replace(/^Rigid-body modes: /, "")}</span>
          </ReadRow>
        )
      ) : (
        rigid && (
          <ReadRow name="Rigid-body modes" muted>
            Frequencies at or near zero are rigid-body modes: a body no support holds moves in them without deforming.
          </ReadRow>
        )
      )}
    </>
  );
}

/** A mode below this fraction of the largest frequency reads as a rigid-body mode (M6.1). */
const RIGID_BODY_FRACTION = 1e-4;

/**
 * A modal run's mode shape on the model (M6.2): the shape, and whether it swings. The ribbon
 * holds the same choices; on a shared run's page, which has no ribbon, these are the only ones.
 */
function ModeShapeFields({ choice, onChoiceChange }: { choice: ResultChoice; onChoiceChange: (next: ResultChoice) => void }) {
  return (
    <>
      <SelectField
        label="Shape"
        value={choice.deformation}
        onChange={(value) => onChoiceChange({ ...choice, deformation: value as Deformation })}
        options={MODE_DEFORMATIONS.map((d) => ({ value: d, label: DEFORMATIONS[d] }))}
      />
      <TickField
        label="Animate"
        checked={choice.animate && choice.deformation !== "undeformed"}
        disabled={choice.deformation === "undeformed"}
        onChange={(animate) => onChoiceChange({ ...choice, animate })}
      />
    </>
  );
}

function version(value: string | number | null): string {
  return value === null ? "not recorded" : String(value);
}


/**
 * What a run copied from an example says of it (M19.7c): which example, and that no solver ran
 * for the copy; null for a run solved in its own simulation.
 */
export function copiedText(run: Pick<RunView, "copiedFrom">): string | null {
  const from = run.copiedFrom ?? null;
  return from === null
    ? null
    : `Copied from the example “${from.title}”. No solver ran for this copy, so it used no solver time.`;
}

/** The solver time a run used, or why none is shown or counted (M18.4, ADR-169). */
export function solveTimeText(
  run: Pick<RunView, "usage" | "status"> & { failure?: RunView["failure"]; copiedFrom?: RunView["copiedFrom"] },
): string {
  if (run.copiedFrom != null) return "None: the run was copied from an example, not solved.";
  if (run.usage === null) {
    return run.status === "solving" ? "Counted when the run has finished." : "Not measured: the run was made before metering.";
  }
  const time = `${run.usage.seconds.toLocaleString("en-US")} s`;
  if (!run.usage.counted && run.status === "cancelled") return "None: the run was cancelled before the solver started.";
  if (!run.usage.counted && run.failure?.reclassified !== undefined) {
    return `${time}, returned: the administrator reclassified the failure as a fault in ClearFEA.`;
  }
  if (!run.usage.counted) return `${time}, not counted: the run stopped because of a fault in ClearFEA.`;
  return time;
}

/**
 * Where a run was solved: its slot class and the host whose worker took it (M18.4, ADR-169). The
 * host's name is for developers only (ADR-348 item 12, ADR-357 item 8; M25.6): it is said where the
 * page's address asked for the developer's view (`?developer`, layout/developer.ts), and the run's
 * record keeps it either way.
 */
export function slotText(run: Pick<RunView, "slot"> & { copiedFrom?: RunView["copiedFrom"] }, developer = developerView()): string {
  if (run.copiedFrom != null) return "None: the run was copied from an example, not solved.";
  const lane = run.slot.slotClass === "solve" ? "solve lane" : `${run.slot.slotClass} lane`;
  return run.slot.host === null || !developer ? lane : `${lane} on ${run.slot.host}`;
}

/** The failure causes the worker and the API give, in plain words (M8.4); others show their code. */
const FAILURE_CAUSES: Record<string, string> = {
  setup_invalid: "the setup cannot be solved",
  singular_matrix: "part of the model is free to move",
  out_of_memory: "the solver ran out of memory",
  worker_lost: "the machine stopped responding",
  lane_limit: "the run reached its lane's stop time although its estimate was inside the lane",
  container_exited: "the job's container stopped unexpectedly",
  container_start_failed: "the job's container did not start",
  job_timeout: "the job stopped answering and was ended",
  // The compute manager's words for a job that met its slot's cap on disk, and for one it stopped
  // because the solver machine's disk ran short (M24.16, ADR-347).
  scratch_full:
    "the run needed more disk space than this site gives one job. Use a coarser mesh, fewer output requests, or fewer load cases or modes",
  host_disk_low: "the solver machine's disk ran short",
  solver_error: "the solver stopped on its input",
  solver_missing: "the solver is missing",
  results_unreadable: "the results could not be read",
  invalid_result: "the results were incomplete",
  outputs_missing: "the results were incomplete",
  transfer_failed: "a file transfer failed",
  transfer_missing: "a file transfer failed",
  bad_params: "an internal error",
  bad_mesh: "an internal error",
  // The deck generator or the result reader cannot take an element type of the mesh (ADR-212,
  // ADR-216): no setup of the user's causes it.
  unsupported_elements: "this site cannot yet solve or read the mesh's element types",
  internal_error: "an internal error",
};

/**
 * Who is at fault for a failed run and why, with what that means for the time counted (M8.4), and
 * the administrator's reason when they reclassified it (M19.13a, ADR-189).
 */
export function failureText(failure: RunFailure): string {
  const cause = FAILURE_CAUSES[failure.cause] ?? failure.cause;
  if (failure.reclassified !== undefined) {
    return `A fault in ClearFEA: ${cause}. The administrator reclassified it, so the time it used is returned and no solver time is counted. Their reason: ${failure.reclassified.reason}`;
  }
  return failure.category === "user_fault"
    ? `Your setup or choice: ${cause}. The time it used counts.`
    : `A fault in ClearFEA: ${cause}. No solver time is counted.`;
}

/** Time on a running clock: m:ss, or h:mm:ss from an hour. */
export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** Milliseconds since the component last saw `key` change, refreshed every second. */
function useTicking(key: unknown): number {
  const [since, setSince] = useState({ key, at: Date.now() });
  const [now, setNow] = useState(Date.now());
  if (since.key !== key) setSince({ key, at: Date.now() });
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return since.key === key ? Math.max(0, now - since.at) : 0;
}

/**
 * A solving run as it goes (M8.2): its stage, how long the solver has had it against the
 * estimate, and a cancel button. The clock runs on between the API's answers.
 */
function RunningJob({
  run,
  wait,
  requesting,
  onCancel,
}: {
  run: RunView;
  wait: JobWait | null;
  requesting: boolean;
  onCancel: () => void;
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const progress = run.progress;
  const ticked = useTicking(progress);
  const waiting = progress === null || progress.elapsedMs === null;
  const cancelling = progress?.cancelling === true;
  const estimate = run.estimate;
  const steps = stepsWords(progress);
  // No solver slot of the machines taking work holds the queued run (M24.24, ADR-383).
  const noSlot = waiting && !cancelling && wait?.noSlotHolds === true;
  const stage = cancelling
    ? "Cancelling: the solver stops at its next check-in, within a few seconds…"
    : run.stage === "queued" || run.stage === null
      ? "Waiting for the solver…"
      : `Solver: ${run.stage}…`;
  return (
    <section className="run-contents" aria-label="Running job">
    <Group
      title="Running"
      hint={`${
        waiting
          ? "Cancelled before the solver starts, the run counts no solver time."
          : "Cancelled, the time the run has used counts as solver time used."
      } It carries on if you close the browser.`}
      action={
        <Button kind="plain" onClick={onCancel} {...heldProps(held, requesting || cancelling)}>
          Cancel the run
        </Button>
      }
    >
        <Notice kind={noSlot ? "warn" : "info"} role="status" label="Run stage">
          {noSlot ? noSlotWords(estimate?.memoryBytes ?? null) : stage}
        </Notice>
        <MachineStartNote wait={cancelling ? null : wait} />
        {waiting ? (
          <WaitingRows run={run} wait={cancelling ? null : wait} />
        ) : (
          <>
            <LaneRow run={run} />
            {steps !== null && (
              <ReadRow name="Progress" figures hint="The steps of this run the solver has finished: one a load case, or the heat and the stress steps of a thermal stress run.">
                <span data-testid="run-steps">{steps}</span>
              </ReadRow>
            )}
            <ReadRow name="Elapsed" figures>
              <span data-testid="run-elapsed">
                {clock((progress.elapsedMs ?? 0) + ticked)}
                {estimate !== null && <span className="ui-row-muted"> of about {duration(estimate.seconds)} estimated</span>}
              </span>
            </ReadRow>
            {run.stopLimit !== null && (
              <ReadRow name="Stop limit" figures>
                <span data-testid="run-stop-limit">
                  {limitTime(run.stopLimit.seconds)}
                  <span className="ui-row-muted">
                    {" "}
                    ({stopLimitReason(run, "the estimate")})
                  </span>
                </span>
              </ReadRow>
            )}
          </>
        )}
    </Group>
    </section>
  );
}

const FILE_LABELS: Partial<Record<RunFileName, string>> = { "deck.inp": "Solver input", "solver.log": "Solver log" };

/**
 * The record frozen with a run: when, on what mesh, by which versions, and its deck and log. A
 * folded group of the run's panel since M25.7a (ADR-348 item 11), open for a run that has no
 * results to show; where the run was solved and the estimate against what it used are in its
 * details (`RunDetails`), opened from the group's head.
 */
function RunRecord({ run, open }: { run: RunView; open: boolean }) {
  const { mesh, software } = run;
  const finished = run.status !== "solving";
  const count = (n: number | null) => (n === null ? "?" : n.toLocaleString("en-US"));
  const solver = runSolver(run);
  const crashed = run.spec.solver !== undefined && solver !== run.spec.solver;
  const solverNotes = [
    isIterative(solver) ? `(${ITERATIVE_ACCURACY_NOTE})` : null,
    crashed && run.spec.solver !== undefined
      ? `(${SOLVER_LABELS[run.spec.solver]} crashed, so the run was solved again with ${SOLVER_LABELS[solver]}, which gives the same results; the crashed solve was not counted)`
      : null,
  ].filter((n) => n !== null);
  const [details, setDetails] = useState(false);
  const threads = run.usage?.threads;
  const threadsShown = levelShown(useMode(), THREADS_LEVEL) && threads !== undefined;
  return (
    <Group
      title="Run record"
      defaultOpen={open}
      action={
        <Button kind="quiet" onClick={() => setDetails(true)}>
          Details
        </Button>
      }
    >
      <ReadRow name="Started" figures>
        {localTimeExact(run.createdAt)}
      </ReadRow>
      {run.finishedAt !== null && (
        <ReadRow name="Finished" figures>
          {localTimeExact(run.finishedAt)}
        </ReadRow>
      )}
      <ReadRow name="Mesh" figures>
        {meshSizeText(mesh)}, {elementWords(runElementTypes(mesh))}; {count(mesh.elementCount)} elements, {count(mesh.nodeCount)} nodes
      </ReadRow>
      <ReadRow
        name="Solver"
        hint={solverNotes.length === 0 ? undefined : <span className="run-hint-lines">{solverNotes.map((n) => <span key={n}>{n}</span>)}</span>}
      >
        {SOLVER_LABELS[solver]}
      </ReadRow>
      {/* The threads the solver ran on, as its job reported them (L3; M23.5b, ADR-378). */}
      {threadsShown && (
        <ReadRow name="Threads" figures>
          <span data-testid="run-record-threads">{threads}</span>
        </ReadRow>
      )}
      <ReadRow name="ClearFEA" figures>
        {version(software.clearfea)}
      </ReadRow>
      <ReadRow name="CalculiX" figures>
        {version(software.calculix)}
      </ReadRow>
      <ReadRow name="Gmsh" figures hint={software.occt === null ? undefined : `with OpenCASCADE ${software.occt}`}>
        {version(software.gmsh)}
      </ReadRow>
      <ReadRow name="Deck format" figures>
        {version(software.deckFormat)}
      </ReadRow>
      {run.stopLimit !== null && (
        <ReadRow name="Stop limit" figures>
          <span>{limitTime(run.stopLimit.seconds)}</span>{" "}
          <span className="ui-row-muted">
            ({stopLimitReason(run, "the estimated time")})
          </span>
        </ReadRow>
      )}
      {run.failure != null && (
        <ReadRow name="Failure">
          <span data-testid="run-failure">{failureText(run.failure)}</span>
        </ReadRow>
      )}
      <ReadRow name="Solve time" figures>
        <span data-testid="run-solve-time">{solveTimeText(run)}</span>
      </ReadRow>
      {(["deck.inp", "solver.log"] as const).map((name) => (
        <ReadRow key={name} name={FILE_LABELS[name] ?? name} muted={!run.files.includes(name)}>
          {run.files.includes(name) ? (
            <>
              <a href={runFileUrl(run.id, name)} target="_blank" rel="noopener noreferrer">
                View {name}
              </a>{" "}
              ·{" "}
              <a href={runFileUrl(run.id, name, true)} download>
                Download
              </a>
            </>
          ) : finished && run.failure?.cause === "worker_lost" ? (
            "None: the machine stopped responding before it stored the file."
          ) : finished ? (
            "None: the run stopped before the solver started."
          ) : (
            "Stored when the run has finished."
          )}
        </ReadRow>
      ))}
      {/* The deck's unit system (SPEC 9.3, M21.8): every deck is written in SI, as its header says. */}
      <ReadRow name="Deck units">
        <span data-testid="run-deck-units">{deckUnits(run.spec)}</span>
      </ReadRow>
      {run.acknowledgedWarnings !== undefined && (
        <ReadRow name="Warnings acknowledged">
          <ul className="run-hint-lines" data-testid="run-acknowledged">
            {run.acknowledgedWarnings.map((words) => (
              <li key={words}>{words}</li>
            ))}
          </ul>
        </ReadRow>
      )}
      {details && <RunDetails run={run} onClose={() => setDetails(false)} />}
    </Group>
  );
}

/**
 * Where a run was solved and the estimate it started with against what it used (ADR-348 item
 * 11; M25.7a): the run record's details, in a dialog. The slot's host and the estimator's version
 * are said for developers only (ADR-357 item 8, M25.6).
 */
function RunDetails({ run, onClose }: { run: RunView; onClose: () => void }) {
  const estimate = estimateText(run);
  return (
    <Dialog
      title={`${run.number === undefined ? "Run" : `Run ${run.number}`} details`}
      size="wide"
      onClose={onClose}
      foot={
        <Button kind="main" onClick={onClose} data-autofocus>
          Close
        </Button>
      }
    >
      <section className="run-details" aria-label="Run details">
        <ReadRow name="Slot">
          <span data-testid="run-slot">{slotText(run)}</span>
        </ReadRow>
        {estimate !== null && (
          <ReadRow name="Estimate" figures>
            {estimate}
          </ReadRow>
        )}
        {run.status !== "solving" && run.copiedFrom == null && <ActualAgainstEstimate run={run} />}
      </section>
    </Dialog>
  );
}

/** The units the run's deck is written in, as the deck generator's header says them (M21.8). */
export function deckUnits(spec: SimulationSpec): string {
  const thermal = spec.analysis === "steady_thermal" || spec.analysis === "thermal_stress";
  return thermal ? "SI (m, kg, s, N, Pa, K, W)" : "SI (m, kg, s, N, Pa)";
}

const ignoreSignedOut = () => {};

/**
 * A succeeded run's results (M25.7a, ADR-348 item 11): the answers first, as tiles, with the
 * reactions and balance as a table, then in folds the result summary table, the bodies' mass
 * properties, what the model shows and the display units, with the notes the report prints behind
 * the result summary's ? mark. The Run panel and a shared run's page (M8.7) both show them; in
 * the workbench (`ribbon`) the ribbon holds what the model shows, so its fold starts folded.
 */
export function RunResults({
  run,
  result,
  units,
  unitChoice,
  onUnitChange,
  onUnitReset,
  choice,
  onChoiceChange,
  bodyLabels,
  ribbon = false,
  comparison,
}: {
  run: Pick<RunView, "id" | "spec" | "result">;
  result: SolveResult;
  units: ResultUnits;
  unitChoice: DisplayUnitChoice;
  onUnitChange: (kind: DisplayKind, unit: string | null) => void;
  onUnitReset: () => void;
  choice: ResultChoice;
  onChoiceChange: (next: ResultChoice) => void;
  /** The bodies' names (bodyLabels) for the bodies' table; "Body n" where none is given. */
  bodyLabels?: ReadonlyMap<number, string>;
  /** True where a ribbon beside the panel holds what the model shows (the workbench). */
  ribbon?: boolean;
  /** A run of a simulation copied from a verification case: the case's checks compared with the
   * run (SPEC 19.6; M21.6, ADR-320), in a fold after the answers. */
  comparison?: ReactNode;
}) {
  const fileName = `clearfea-run-${run.id.slice(0, 8)}${setSuffix(result, choice.set)}`;
  const nameOf = (body: number) => bodyLabels?.get(body) ?? `Body ${body}`;
  const thermal = isThermalRun(run);
  const thermalStress = isThermalStressRun(run);
  const modal = isModalRun(run);
  // The quantities of the result set shown (M21.4): a combination has no error estimate.
  const quantities = runQuantities({ spec: run.spec, result });
  const setNote = resultSetNote(run, result, choice.set);
  const warning = !thermal && !modal ? pointWarning(result) : null;
  const notes = runReportNotes(run.spec, result);
  const iterative = isIterative(runSolver(run));
  // What qualifies every figure of the run, behind the result summary's ? mark: the iterative
  // solvers' accuracy (ADR-063) and the notes the report prints (ADR-062).
  const summaryHint =
    !iterative && notes.length === 0 ? undefined : (
      <span className="run-hint-lines">
        {iterative && (
          <span role="note">
            Solved with {SOLVER_LABELS[runSolver(run)]}. {ITERATIVE_ACCURACY_NOTE}
          </span>
        )}
        {notes.map((note) => (
          <span key={note.id} role="note" aria-label={note.title}>
            <strong>{note.title}.</strong> {note.text}
          </span>
        ))}
      </span>
    );
  return (
    <>
      {modal ? (
        <Group title="Natural frequencies" hint={summaryHint}>
          <ModalAnswers result={result} units={units} choice={choice} onChoiceChange={onChoiceChange} fileName={fileName} />
        </Group>
      ) : thermal ? (
        <Group title="Result summary" hint={summaryHint}>
          <section className="run-contents" aria-label="Run results">
            <ThermalAnswers result={result} spec={run.spec} units={units} shown={choice.quantity} />
          </section>
        </Group>
      ) : (
        <section className="run-contents" aria-label="Run results">
          <Group title="Result summary" hint={summaryHint}>
            {/* The choice of result set stands above the numbers it changes (M21.4, M25.7a). */}
            <ResultSetField
              result={result}
              set={choice.set}
              onChange={(next) => onChoiceChange({ ...choice, set: next })}
              hint={
                setNote === null ? undefined : (
                  <span role="note" aria-label="Result set">
                    {setNote}
                  </span>
                )
              }
            />
            <StructuralAnswers result={result} units={units} shown={choice.quantity} />
            {warning !== null && (
              <Notice kind="warn" role="note" label="Integration-point warning">
                <strong>Warning.</strong> {pointWarningLead(warning)}{" "}
                <HelpMark label="Integration-point warning" text={warning} />
              </Notice>
            )}
          </Group>
          <Group title="Reactions and balance">
            <Reactions result={result} spec={run.spec} units={units} />
          </Group>
        </section>
      )}
      {thermalStress && (
        <Group title="Thermal results">
          <ThermalAnswers result={result} spec={run.spec} units={units} shown={choice.quantity} />
        </Group>
      )}
      {comparison !== undefined && comparison !== null && (
        <Group title="Compared with the case" defaultOpen={false}>
          {comparison}
        </Group>
      )}
      {!modal && (
        <Group title="Result summary table" defaultOpen={false}>
          <SummaryTable result={result} units={units} fileName={fileName} />
        </Group>
      )}
      <Group title="Mass properties" defaultOpen={false}>
        <BodiesTable result={result} length={units.length} nameOf={nameOf} fileName={fileName} />
      </Group>
      {modal ? (
        <Group
          title="Show on the model"
          defaultOpen={!ribbon}
          hint="A mode shape shows how the model moves in that mode, not how far: the colours give each point's displacement relative to the largest, which is 1."
        >
          <ModeShapeFields choice={choice} onChoiceChange={onChoiceChange} />
        </Group>
      ) : (
        <Group title="Show on the model" defaultOpen={!ribbon}>
          <SelectField
            label="Quantity"
            value={choice.quantity}
            onChange={(value) => onChoiceChange({ ...choice, quantity: value as Quantity })}
            options={[]}
            groups={QUANTITY_GROUPS.filter((group) => quantities.some((q) => QUANTITIES[q].group === group)).map((group) => ({
              label: group,
              options: quantities
                .filter((q) => QUANTITIES[q].group === group)
                .map((q) => ({ value: q, label: componentName(q, choice.components?.kind ?? null) })),
            }))}
          />
          {offersComponents(run, choice.quantity) && (
            <ComponentsField run={run} choice={choice.components ?? null} onChange={(components) => onChoiceChange({ ...choice, components })} />
          )}
          {/* A thermal run has no displacement, so it is drawn undeformed. */}
          {!thermal && (
            <SelectField
              label="Shape"
              value={choice.deformation}
              onChange={(value) => onChoiceChange({ ...choice, deformation: value as Deformation })}
              options={(Object.keys(DEFORMATIONS) as Deformation[]).map((d) => ({ value: d, label: DEFORMATIONS[d] }))}
            />
          )}
        </Group>
      )}
      <DisplayUnits
        kinds={modal ? MODAL_KINDS : thermal ? THERMAL_KINDS : thermalStress ? THERMAL_STRESS_KINDS : STATIC_KINDS}
        choice={unitChoice}
        onChange={onUnitChange}
        onReset={onUnitReset}
      />
    </>
  );
}

/**
 * The simulation control (M15.3, ADR-136): how the next run is solved (the equation solver and
 * the stop limit, with the estimate for the mesh runs use), the Run button, how busy the solver is
 * where the server says (M22.3) and what stops a run now. Each Run makes a new run of the
 * simulation.
 */
export function SimulationControlPanel({
  currentSpec,
  meshName,
  hasRun,
  solving,
  blockers,
  meshWarnings = null,
  warnings = [],
  warningsAcknowledged = false,
  onMessages,
  onOpen,
  estimate,
  beforeGenerate = null,
  meshElements = null,
  solver,
  meshOrder,
  onSolverChange,
  requesting,
  requestProblem,
  onRun,
  lastRun = null,
  showLoad = true,
}: {
  /** The simulation's setup as saved now. */
  currentSpec: SimulationSpec;
  /** The name of the mesh runs use (M15.2). */
  meshName: string;
  /** True once the simulation has a run, so the button says it runs again. */
  hasRun: boolean;
  /** True while a run of the simulation solves. */
  solving: boolean;
  /** What stops the simulation from being run now (its Errors); empty when it can be run. */
  blockers: readonly RunBlocker[];
  /** The warned rows of the mesh's quality gate and whether a run waits for them; null when it does not warn (M20.9a, M20.35). */
  meshWarnings?: MeshWarnings | null;
  /**
   * The Warnings before the run, which Run asks to be accepted, and its notes, which stop nothing
   * (SPEC 1.4, 10.5; M21.8, ADR-310): the supports', the sanity ranges' and the mesh's.
   */
  warnings?: readonly RunWarning[];
  /** True once the Warnings as they are now were accepted at Run. */
  warningsAcknowledged?: boolean;
  /** Opens the Messages list, where each Warning and note is listed (ADR-348 item 6). */
  onMessages?: () => void;
  /** Opens a tree item, from a line of the Errors. */
  onOpen: (item: string) => void;
  /** The estimate for the mesh runs use. */
  estimate: EstimateState;
  /** The estimate card before Generate, for when the mesh runs use is not made yet (M20.11). */
  beforeGenerate?: BeforeGenerate | null;
  /** The elements of the mesh runs use, when it is ready. */
  meshElements?: number | null;
  /** The equation solver the setup asks for (ADR-063). */
  solver: Solver;
  /** The element order the limits are shown for: the mesh's, or the mesh settings'. */
  meshOrder: ElementOrder;
  onSolverChange: (solver: Solver) => void;
  requesting: boolean;
  /** Why the last Run was refused, in the API's words, with the time to try again where it gives one (M22.4). */
  requestProblem?: Refusal;
  /**
   * Run with the stop limit's multiplier (M8.3), on the recommended size (M18.4). With Warnings to
   * accept it opens the dialog that lists them (ADR-348 item 6), which the workbench draws.
   */
  onRun: (stopMultiplier: number) => void;
  /** The solver time the latest run used, for the foot ("Last run 12 s"). */
  lastRun?: string | null;
  /**
   * Whether the load indicator's line is drawn under Run where the server offers it (M22.3): not
   * for a visitor, who cannot run and has no meter beside which the title bar's mark would go.
   */
  showLoad?: boolean;
}) {
  // The stop limit's multiplier as typed; kept for the next run while the panel is open.
  const [multiplier, setMultiplier] = useState(String(DEFAULT_STOP_MULTIPLIER));
  const factor = stopMultiplier(multiplier);
  // The equation solver is chosen automatically at L1 and by hand at L2 (SPEC 10.1, M19.2d):
  // Simple mode shows the choice only when the solver chosen cannot solve this analysis.
  const kind = specRunKind(currentSpec);
  const mode = useMode();
  const solverShown = levelShown(mode, SOLVER_LEVEL) || runSolverProblem(solver, kind) !== null;
  const threadsShown = levelShown(mode, THREADS_LEVEL);
  // The Warnings to accept at Run: the checks' and the mesh gate's own where the run waits for it.
  const warned = warningLines(warnings).length + (meshWarnings?.held != null ? 1 : 0);
  const accepted = warningsAcknowledged || !hasWarnings(warnings);
  const allAccepted = accepted && (meshWarnings?.held == null || meshWarnings.acknowledged);
  const notes = noteLines(warnings).length;
  const messages = onMessages === undefined ? undefined : (
    <Button kind="quiet" onClick={onMessages}>
      Messages
    </Button>
  );
  const seconds = estimate.kind === "loaded" ? estimate.estimate.seconds : null;
  const laneStop = estimate.kind === "loaded" ? (estimate.laneStop ?? null) : null;
  const threads = threadsText(solver, estimate.kind === "loaded" ? laneThreads(estimate.lanes ?? null) : null);
  return (
    <FloatingCard
      className="solve-card"
      title="Solver"
      icon={<Settings size={16} />}
      tag={analysisKinds[currentSpec.analysis]}
      help="solver"
      hint={`A run solves the setup as it is saved now, on ${meshName}, and keeps a frozen copy of it. Change anything and run again to make another run; earlier runs and their results stay under Runs.`}
      foot={
        <>
          <Lines>
            {solving && (
              <Notice kind="info" role="note">
                A run of this simulation is solving. Run again once it has finished.
              </Notice>
            )}
            <RefusalNote refusal={requestProblem} />
            {showLoad && <LoadLine />}
          </Lines>
          <PaneFoot note={lastRun === null ? undefined : `Last run ${lastRun}`}>
            <Button
              kind="main"
              icon={<Play size={14} aria-hidden="true" />}
              onClick={() => factor !== null && onRun(factor)}
              disabled={blockers.length > 0 || requesting || solving || factor === null}
            >
              {hasRun ? "Run again" : "Run"}
            </Button>
          </PaneFoot>
        </>
      }
    >
      {/* Not "Run", the drawing's word: the group's heading would share its name with the Run button. */}
      <Group title="Run settings">
        <PropertyRow name="Mesh">
          <RowText figures wrap>
            <span data-testid="run-mesh">
              {meshName}
              {meshElements !== null && ` · ${meshElements.toLocaleString("en-US")} elements`}
            </span>
          </RowText>
        </PropertyRow>
        {/* The equation solver is an L2 setting (SPEC 10.1). */}
        {solverShown && <SolverChoice solver={solver} order={meshOrder} kind={kind} onChange={onSolverChange} />}
        {/* The thread count is an L3 line, read-only (SPEC 2.2.1, 13.3; M23.5b): the server sets it. */}
        {threadsShown && (
          <ReadRow name="Threads" figures hint={threads.hint}>
            <span data-testid="run-threads">{threads.value}</span>
          </ReadRow>
        )}
        <StopLimit multiplier={multiplier} seconds={seconds} laneStop={laneStop} onChange={setMultiplier} />
      </Group>
      <Estimate state={estimate} beforeGenerate={beforeGenerate} multiplier={multiplier} />
      {/* The way to Messages, where each Error, Warning and note is listed, at the end of the heading:
          the drawing has it at the Warnings row's end, which at 1280 by 720 has no room beside its count. */}
      <Group
        title="Checks before the run"
        action={warned === 0 && notes + blockers.length > 0 ? messages : undefined}
        hint={meshWarnings === null ? undefined : <MeshWarningsText warnings={meshWarnings} />}
      >
        <ReadRow
          name="Errors"
          figures
          hint={blockers.length > 0 ? "Before the simulation can run:" : undefined}
          state={blockers.length > 0 ? "error" : undefined}
        >
          <span data-testid="run-errors">{blockers.length}</span>
        </ReadRow>
        {blockers.length > 0 && <Blockers blockers={blockers} onOpen={onOpen} />}
        <ReadRow
          name="Warnings"
          figures
          state={warned > 0 && !allAccepted ? "warn" : undefined}
          actions={warned > 0 ? messages : undefined}
        >
          <span data-testid="run-warnings">{warned === 0 ? "0" : allAccepted ? `${warned} accepted` : `${warned} to accept at Run`}</span>
        </ReadRow>
        {notes > 0 && (
          <ReadRow
            name="Notes"
            figures
            hint={
              <span className="solve-hint-lines">
                <span>{notes === 1 ? "A note before the run, which stops nothing:" : "Notes before the run, which stop nothing:"}</span>
                {noteLines(warnings).map((line) => (
                  <span key={line.id}>{line.text}</span>
                ))}
              </span>
            }
          >
            <span data-testid="run-notes">{notes}</span>
          </ReadRow>
        )}
      </Group>
    </FloatingCard>
  );
}

/** The answer of the run panel's head: the analysis and the solver time the run used (M25.7a). */
function headTag(run: RunView): string {
  const kind = analysisKinds[run.spec.analysis];
  return run.copiedFrom == null && run.usage !== null && run.status !== "solving"
    ? `${kind} · ${run.usage.seconds.toLocaleString("en-US")} s`
    : kind;
}

/**
 * One run of the simulation (M1.8; one of many since M15.3): its progress, results and record.
 * Since M25.7a (ADR-348 item 11) a card that opens on the answers: the result summary and the
 * reactions and balance, then in folds the comparison with a verification case's reference
 * values, the tables, what the model shows, the units, the run record (with its details in a
 * dialog), the export, the raw solver output and the solver log; Open the report and Share at its
 * foot.
 */
export function RunPanel({
  status,
  run,
  currentSpec,
  frozen,
  log,
  wait = null,
  units,
  unitChoice,
  onUnitChange,
  onUnitReset,
  requesting,
  requestProblem,
  onCancel,
  onRerun,
  onRunChanged,
  choice,
  onChoiceChange,
  onSignedOut = ignoreSignedOut,
  publish = false,
  bodyLabels,
  comparison,
  onReport,
}: {
  status: ItemStatus | undefined;
  run: RunView;
  /** The simulation's setup as saved now, to tell whether the run's frozen setup differs. */
  currentSpec: SimulationSpec;
  /** The setup's topology and preparation, from which a run of it would freeze its bonds (sameSpec). */
  frozen: FrozenContext;
  log: string;
  /** How the run's solve job is getting on while it solves (M11.2). */
  wait?: JobWait | null;
  /** The units figures are shown in. */
  units: ResultUnits;
  /** The units picked for the result view; a kind left out follows the unit system. */
  unitChoice: DisplayUnitChoice;
  onUnitChange: (kind: DisplayKind, unit: string | null) => void;
  onUnitReset: () => void;
  requesting: boolean;
  /** Why the last cancel or Regenerate was refused, in the API's words, with the time to try again where it gives one (M22.4). */
  requestProblem?: Refusal;
  /** Cancels the solving run (M8.2). */
  onCancel: () => void;
  /** Solves a finished run's own setup again, to regenerate its raw output (M8.6). */
  onRerun: (runId: string) => void;
  /** Shows a newer copy of the run, such as after its pin changed (M8.6). */
  onRunChanged: (run: RunView) => void;
  choice: ResultChoice;
  onChoiceChange: (next: ResultChoice) => void;
  /** Called when the API says the user is signed out, from the share link's calls. */
  onSignedOut?: (problem: string) => void;
  /** Whether this site offers Publish (its capabilities' `publish`) and the run is the person's own (M22.5b). */
  publish?: boolean;
  /** The bodies' names, for the bodies' table (M21.11). */
  bodyLabels?: ReadonlyMap<number, string>;
  /** A run of a simulation copied from a verification case: the case's checks compared with the
   * run (SPEC 19.6; M21.6, ADR-320), in a fold after its answers. */
  comparison?: ReactNode;
  /** Opens the simulation's report, where it is made for this run (M25.7a): the foot's Open the report. */
  onReport?: () => void;
}) {
  const solving = run.status === "solving";
  // A run of load cases shows the result set chosen (M21.4, ADR-317).
  const result = run.status === "succeeded" && run.result != null ? resultOfSet(run.result, choice.set) : null;
  // A steady-state thermal run (M5.1) has temperatures only; a thermal stress run (M5.4) has
  // the structural results and the temperatures and heat flows of its thermal step, or the
  // temperatures a formula gave (M21.14).
  const thermal = isThermalRun(run);
  const thermalStress = isThermalStressRun(run);
  const [sharing, setSharing] = useState(false);
  const shareFold = useRef<HTMLDivElement>(null);
  // Whether the foot's Share opened the fold and its buttons are not drawn yet.
  const showShare = useRef(false);
  const shareInView = () => shareFold.current?.scrollIntoView?.({ block: "nearest" });
  const copied = copiedText(run);
  const name = run.number === undefined ? "Run" : `Run ${run.number}`;
  const raw = rawOutputShown(run);
  return (
    <FloatingCard
      className="run-card"
      title={name}
      label="Run"
      icon={<Play size={16} />}
      tag={headTag(run)}
      hint={
        copied === null ? undefined : (
          <span className="run-copied" data-testid="run-copied">
            {copied}
          </span>
        )
      }
      foot={
        result !== null ? (
          <PaneFoot>
            {onReport !== undefined && (
              // It opens the Report panel, whose own button makes the report (M22.33, ADR-417).
              <Button kind="main" icon={<FileText size={14} aria-hidden="true" />} onClick={onReport}>
                Open the report
              </Button>
            )}
            <Button
              icon={<Share2 size={14} aria-hidden="true" />}
              // Its name differs from the Share group's toggle, which it opens.
              aria-label="Share this run"
              aria-expanded={sharing}
              onClick={() => {
                setSharing(true);
                // The fold opens, then comes into view above the foot, and again once it has read
                // whether there is a link: its buttons are drawn only then (M22.33).
                showShare.current = true;
                requestAnimationFrame(shareInView);
              }}
            >
              Share
            </Button>
          </PaneFoot>
        ) : undefined
      }
    >
      <Lines>
        <Notes status={status} />
        <RefusalNote refusal={requestProblem} />
        <SetupChanged run={run} currentSpec={currentSpec} frozen={frozen} />
      </Lines>
      {solving && <RunningJob run={run} wait={wait} requesting={requesting} onCancel={onCancel} />}
      {result && (
        <RunResults
          run={run}
          result={result}
          units={units}
          unitChoice={unitChoice}
          onUnitChange={onUnitChange}
          onUnitReset={onUnitReset}
          choice={choice}
          onChoiceChange={onChoiceChange}
          bodyLabels={bodyLabels}
          ribbon
          comparison={comparison}
        />
      )}
      {/* Drawn again when the run ends, so a run that ended without results opens on its record. */}
      <RunRecord key={solving ? "solving" : "ended"} run={run} open={result === null && !solving} />
      {result && (
        <Group title="Export" defaultOpen={false} hint={exportNote(run, thermal, thermalStress)}>
          <RunExport run={run} result={result} units={units} thermal={thermal} thermalStress={thermalStress} set={choice.set} />
        </Group>
      )}
      {result && (
        <div ref={shareFold} className="run-share-fold">
          <Group title="Share" defaultOpen={false} open={sharing} onOpenChange={setSharing}>
            {/* Sibling keys must differ: two children with the run's id as key left stale copies behind. */}
            <ShareLink
              key={`share-${run.id}`}
              runId={run.id}
              onSignedOut={onSignedOut}
              onRead={() => {
                if (showShare.current) shareInView();
                showShare.current = false;
              }}
            />
            {/* Publish (M22.5b): on a succeeded run only, and only where this site's capabilities say so. */}
            {publish && <Publish key={`publish-${run.id}`} runId={run.id} onSignedOut={onSignedOut} />}
          </Group>
        </div>
      )}
      {raw && (
        <Group title="Raw solver output" defaultOpen={false}>
          <RawOutput
            key={`raw-${run.id}`}
            run={run}
            requesting={requesting}
            onRunChanged={onRunChanged}
            onRerun={onRerun}
            onSignedOut={onSignedOut}
          />
        </Group>
      )}
      <Group title="Solver log" defaultOpen={solving}>
        <div className="run-log">
          <pre>{log === "" ? "No output yet." : log}</pre>
        </div>
      </Group>
    </FloatingCard>
  );
}
