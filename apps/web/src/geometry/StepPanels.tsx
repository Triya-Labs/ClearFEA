// SPDX-License-Identifier: AGPL-3.0-or-later
// The Prepare group's steps (M20.10c; SPEC 3.3, 3.8 rules 2 to 4, 13.3 Geometry / Prepare): Split
// by plane (a body, or since M20.14 the faces picked), Imprint, Share topology (M20.10g), Suppress
// body, Defeature, Merge faces and Collapse edges (M20.10i), Scale (M20.14, opened from the units
// line of the Geometry panel), and a suppressed body's own panel. Each panel builds one
// step on the preparation the open simulation is on (what the viewer draws), previews it with its
// before and after counts and what it would take away, and applies it as a new preparation, which
// opens the mapping report of every simulation it touches (M20.10b) and can be undone by going back.

import { Combine, Eraser, EyeOff, Layers2, Minimize2, Scaling, SquareSplitHorizontal, Stamp, Workflow } from "lucide-react";
import { type PreparationView, type PrepRecipe, type Quantity, type Topology, unitsTable } from "@clearfea/spec";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useMode } from "../commands/modes";
import type { HelpTopic } from "../setup/help";
import { SUPPRESSED_NOTE } from "../setup/spec";
import { Discarding } from "../ui/refusedOnLeaving";
import { Button, FloatingCard, Group, Notice, NumberField, PaneFoot, PLAIN_TICKS, PropertyRow, QuantityField, ReadRow, RowText, SelectField, TickList } from "../ui";
import { fromSi, toSi } from "../units/convert";
import { useSizeUnits } from "../units/sizes";
import { useSystemUnit } from "../units/system";
import type { Target } from "./check";
import { type AppliedStep, MadePreparation, PrepareEnd, PrepareProgress, StepOutcome, stepFailed, usePrepareJob } from "./PrepareJob";
import {
  AXIS_NORMALS,
  canPrepare,
  DEFEATURE_SIZE,
  type DefeatureFeature,
  defeatureProblem,
  defeatureStep,
  type FaceSplitChoice,
  facesBox,
  faceSplitProblem,
  fixInterferencesProblem,
  fixInterferencesStep,
  faceSplitStep,
  IMPRINT_TOLERANCE,
  imprintProblem,
  imprintStep,
  LEAVE_LOOSE_FACES,
  leavesLooseFaces,
  NO_FINGERPRINTS,
  type NewStep,
  planeOf,
  recipeWith,
  recipeWithout,
  type SplitChoice,
  shareProblem,
  shareStep,
  SCALE_LIMIT,
  scaledBy,
  scaleProblem,
  scaleStep,
  sharedGroups,
  type SuppressedBody,
  splitProblem,
  splitStep,
  suppressProblem,
  suppressStep,
  unitFactor,
  type Vector,
  VIRTUAL_LIMIT,
  type VirtualKind,
  virtualProblem,
  virtualStep,
} from "./prepSteps";
import { Lines } from "./parts";
import { preparationName } from "./preparations";

/** What every step panel is given. */
export interface StepPanelProps {
  geometryId: string;
  /** The model the step is added to: the open simulation's preparation, the one the viewer draws. */
  topology: Topology;
  /** That preparation, whose recipe the step is added to; null while the list is read. */
  base: PreparationView | null;
  /** What each body of `topology` is called. */
  labels: ReadonlyMap<number, string>;
  /** The bodies selected in the viewer, or holding a selected face. */
  picked: readonly number[];
  /** The faces selected in the viewer (Defeature's picked faces); empty while `elsewhere` is set. */
  pickedFaces?: readonly number[];
  /**
   * What the viewer shows when it is not the model the step is added to (no simulation open, the
   * current preparation not the first; M20.10g, M20.24): the bodies are then chosen by name, and
   * `picked` is empty.
   */
  elsewhere?: string | null;
  onShow: (target: Target) => void;
  onSignedOut: (problem: string) => void;
  /** An applied step made this preparation: the workbench lists it and opens its mapping reports, the step's outcome on top (M20.28). */
  onMade: (preparationId: string, applied: AppliedStep) => void;
  onCurrentChange: () => void;
}

/** The length units of the units table, in its order. */
const LENGTH_UNITS: readonly string[] = Object.keys(unitsTable.kinds.length?.units ?? {});

const labelOf = (labels: ReadonlyMap<number, string>) => (tag: number) => labels.get(tag) ?? `Body ${tag}`;
const NO_LABELS: ReadonlyMap<number, string> = new Map();

/** A step's icon at the head of its card: the one its ribbon command carries. */
function stepIcon(name: string): ReactNode {
  const icons: Record<string, typeof EyeOff> = {
    "Split by plane": SquareSplitHorizontal,
    Imprint: Stamp,
    "Share topology": Workflow,
    Defeature: Eraser,
    "Merge faces": Combine,
    "Collapse edges": Minimize2,
    Scale: Scaling,
    "Fix interferences": Layers2,
  };
  const Icon = icons[name] ?? EyeOff;
  return <Icon size={16} />;
}

/**
 * A step's panel (SPEC 13.7: a preparation step's panel always has Preview before Apply): its card
 * with what the step does behind the ? mark of its head, its rows, the outcome and the new
 * preparation, and at its foot the job's progress and Preview before Apply. `recipe` is null while
 * `problem` says what is missing.
 */
function StepCard({
  name,
  title = name,
  tag,
  hint,
  help = "prepare",
  props,
  recipe,
  problem,
  doing,
  showRemoved = true,
  children,
}: {
  /** The step's name, which names the panel. */
  name: string;
  /** The card's title where it is not the step's name (a suppressed body's own name). */
  title?: string;
  tag?: string;
  /** What the step does. */
  hint: ReactNode;
  help?: HelpTopic;
  props: Pick<StepPanelProps, "geometryId" | "topology" | "base" | "onShow" | "onSignedOut" | "onMade" | "onCurrentChange"> &
    Partial<Pick<StepPanelProps, "labels">>;
  /** The whole recipe of the new preparation; null while the step has a problem. */
  recipe: PrepRecipe | null;
  problem: string | null;
  /** What the job does, for "Previewing the split…". */
  doing: string;
  /** Whether what the step takes away carries the viewer's tags: only when the step is added last. */
  showRemoved?: boolean;
  children?: ReactNode;
}) {
  const { geometryId, topology, base, labels = NO_LABELS, onShow, onSignedOut, onMade, onCurrentChange } = props;
  const imported = { bodies: topology.bodies.length, faces: topology.faces.length, edges: topology.edges?.length ?? 0 };
  const job = usePrepareJob(geometryId, { onSignedOut, onMade, onCurrentChange, imported, labels });
  const { asked, result, running, busy } = job;
  // A changed choice makes an earlier preview stale.
  const recipeKey = recipe === null ? null : JSON.stringify(recipe);
  const forget = job.forget;
  // biome-ignore lint/correctness/useExhaustiveDependencies: forget the answer when the recipe changes, not when the job's functions do
  useEffect(() => {
    if (job.asked?.preview) forget();
  }, [recipeKey]);
  const blocked = recipe === null || base === null;
  // A preview whose step cannot be applied takes Apply away until a choice is changed (M24.41).
  const refused = stepFailed(result);
  return (
    <FloatingCard
      className="prepare-card"
      title={title}
      label={name}
      icon={stepIcon(name)}
      tag={tag}
      names="wrap"
      hint={hint}
      help={help}
      foot={
        <>
          <Lines>
            {problem !== null && (
              <Notice kind="info" role="note">
                {problem}
              </Notice>
            )}
            {base === null && problem === null && (
              <Notice kind="info" role="note">
                Reading the geometry's preparations…
              </Notice>
            )}
            <PrepareEnd job={job} failed={`${doing[0]?.toUpperCase()}${doing.slice(1)} could not be applied.`} />
          </Lines>
          <PaneFoot above={<PrepareProgress job={job} doing={doing} />}>
            <Button disabled={blocked || busy || running} onClick={() => recipe !== null && void job.ask(recipe, true)}>
              Preview
            </Button>
            <Button kind="main" disabled={blocked || busy || running || refused} onClick={() => recipe !== null && void job.ask(recipe, false)}>
              Apply
            </Button>
          </PaneFoot>
        </>
      }
    >
      {/* Nothing typed here is kept until Apply, so a field that goes has no value to be still at. */}
      <Discarding.Provider value={null}>{children}</Discarding.Provider>
      {result !== null && asked !== null && (
        <StepOutcome
          result={result}
          preview={asked.preview}
          imported={imported}
          // The step's removed entities carry the tags of the model before it: the preparation the
          // viewer draws, since the step is added last to its recipe.
          onShow={showRemoved ? onShow : null}
          bodyLabel={labelOf(labels)}
        />
      )}
      {job.made !== null && (
        <MadePreparation
          preparation={job.made.preparation}
          topology={job.made.topology}
          before={job.before}
          wentBack={job.wentBack}
          busy={busy}
          onGoBack={() => void job.goBack()}
        />
      )}
    </FloatingCard>
  );
}

/** What stands in a step's panel for a geometry imported before bodies could be followed through a step. */
function NoFingerprints() {
  return (
    <Lines>
      <Notice kind="warn" role="note">
        {NO_FINGERPRINTS}
      </Notice>
    </Lines>
  );
}

/** The recipe of the step on the base preparation, or null while there is no step or no base. */
function recipeOf(base: PreparationView | null, step: NewStep | null): PrepRecipe | null {
  return base === null || step === null ? null : recipeWith(base, step);
}

/**
 * Says which preparation the step is added to: the model the viewer shows, or, with no simulation
 * open, the current preparation while the viewer shows another (then `choose` says what is chosen
 * here by name).
 */
function OnPreparation({ base, elsewhere = null, choose }: { base: PreparationView | null; elsewhere?: string | null; choose?: string }) {
  if (base === null) return null;
  return (
    <ReadRow
      name="Added to"
      hint={
        elsewhere === null ? (
          <>Added to {preparationName(base)}, the model the viewer shows.</>
        ) : (
          <>
            Added to {preparationName(base)}, the current preparation, which new simulations are set up on. The viewer shows {elsewhere}
            {choose === undefined ? "." : `, so choose ${choose} here by name.`}
          </>
        )
      }
      state={elsewhere === null ? undefined : "warn"}
      reason={elsewhere === null ? undefined : `The viewer shows ${elsewhere}.`}
    >
      {preparationName(base)}
    </ReadRow>
  );
}

/** Tick boxes for the model's bodies, with a button that takes the bodies selected in the viewer. */
function BodiesChoice({
  topology,
  labels,
  picked,
  value,
  onChange,
  legend,
  hint,
  help = "prepare",
  children,
}: {
  topology: Topology;
  labels: ReadonlyMap<number, string>;
  picked: readonly number[];
  value: readonly number[];
  onChange: (tags: number[]) => void;
  legend: string;
  hint?: string;
  help?: HelpTopic;
  /** More actions beside the selection's. */
  children?: ReactNode;
}) {
  const label = labelOf(labels);
  const usable = picked.filter((tag) => topology.bodies.some((b) => b.tag === tag));
  const same = usable.length === value.length && usable.every((tag) => value.includes(tag));
  const ticks = (
    <TickList
      inRow
      label={legend}
      rows={topology.bodies.map((body) => ({ key: body.tag, label: label(body.tag), checked: value.includes(body.tag) }))}
      onChange={(tags, checked) =>
        onChange(checked ? [...value, ...tags].sort((a, b) => a - b) : value.filter((tag) => !tags.includes(tag)))
      }
    />
  );
  // Few bodies are ticked in the row itself; an assembly's have the panel's width under it.
  const long = topology.bodies.length > PLAIN_TICKS;
  return (
    <PropertyRow
      name={legend}
      help={help}
      hint={hint}
      under={
        <>
          {long && ticks}
          <div className="ui-row-under">
            <Button kind="quiet" disabled={usable.length === 0 || same} onClick={() => onChange([...usable].sort((a, b) => a - b))}>
              {usable.length < 2 ? "Use the selected body" : `Use the ${usable.length} selected bodies`}
            </Button>
            {children}
          </div>
        </>
      }
    >
      {long ? (
        <RowText figures muted={value.length === 0}>
          {value.length} of {topology.bodies.length}
        </RowText>
      ) : (
        ticks
      )}
    </PropertyRow>
  );
}

type NormalChoice = "x" | "y" | "z" | "custom";

/** What Split by plane cuts: a body in two, or the faces picked (M20.14, ADR-306), the body kept whole. */
type SplitWhat = "body" | "faces";

/**
 * Split by plane (SPEC 3.3): a body cut in two along a plane, with one or both sides kept, or the
 * faces picked cut along it (face split, M20.14), for example to put a load on part of a face; the
 * body then stays one body and the pieces are faces of it.
 */
export function SplitPanel({ onPlane, ...props }: StepPanelProps & { onPlane: (plane: { normal: Vector; offset: number } | null) => void }) {
  const { topology, base, labels, picked, elsewhere = null, onShow } = props;
  const pickedFaces = elsewhere === null ? (props.pickedFaces ?? []).filter((tag) => topology.faces.some((f) => f.tag === tag)) : [];
  const unit = useSystemUnit("length");
  const id = useId();
  const label = labelOf(labels);
  const only = topology.bodies.length === 1 ? (topology.bodies[0]?.tag ?? null) : null;
  const first = picked.find((tag) => topology.bodies.some((b) => b.tag === tag)) ?? only;
  // Face split is L2 (SPEC 3.3): Simple mode splits bodies only.
  const advanced = useMode() === "advanced";
  const [chosenWhat, setWhat] = useState<SplitWhat>("body");
  const what: SplitWhat = advanced ? chosenWhat : "body";
  const [body, setBody] = useState<number | null>(first);
  const [faces, setFaces] = useState<number[]>([]);
  // The plane's point in the project's length unit, in metres given.
  const quantities = (centre: readonly number[] | undefined): (Quantity | null)[] =>
    centre === undefined ? [null, null, null] : centre.map((v) => ({ value: Number(fromSi(v, unit, "length").toPrecision(6)), unit }));
  // Through the body's centre, or the middle of the faces' box, to start with.
  const centreOf = (tag: number | null) => quantities(topology.bodies.find((b) => b.tag === tag)?.fingerprint?.centre);
  const middleOf = (tags: readonly number[]) => {
    const box = facesBox(topology, tags);
    return quantities(box === null ? undefined : [0, 1, 2].map((k) => ((box[k] as number) + (box[k + 3] as number)) / 2));
  };
  const [point, setPoint] = useState<(Quantity | null)[]>(() => centreOf(first));
  // The point's fields start again when the body or faces change or the point is put back on their centre.
  const [pointKey, setPointKey] = useState(0);
  const [normalChoice, setNormalChoice] = useState<NormalChoice>("x");
  const [custom, setCustom] = useState<(number | null)[]>([1, 0, 0]);
  const [keep, setKeep] = useState<SplitChoice["keep"]>("both");
  const normal = normalChoice === "custom" ? custom : AXIS_NORMALS[normalChoice];
  const metres = point.map((q) => (q === null ? null : toSi(q.value, q.unit, "length")));
  const byFaces = what === "faces";
  const choice: SplitChoice = { body, point: metres, normal, keep };
  const faceChoice: FaceSplitChoice = { faces, point: metres, normal };
  const problem = byFaces ? faceSplitProblem(faceChoice, topology, label) : splitProblem(choice, topology, label);
  const step = byFaces ? faceSplitStep(faceChoice, topology) : splitStep(choice, topology);
  // The viewer draws the plane while it can be drawn (SPEC 3.8 rule 4).
  const plane = metres.every((v) => v !== null) ? planeOf(metres as number[], normal.map((v) => v ?? Number.NaN)) : null;
  const planeKey = plane === null ? null : JSON.stringify(plane);
  useEffect(() => {
    onPlane(planeKey === null ? null : (JSON.parse(planeKey) as { normal: Vector; offset: number }));
  }, [planeKey, onPlane]);
  useEffect(() => () => onPlane(null), [onPlane]);
  const choose = (tag: number | null) => {
    setBody(tag);
    setPoint(centreOf(tag));
    setPointKey((n) => n + 1);
  };
  const chooseFaces = (tags: number[]) => {
    setFaces(tags);
    if (tags.length > 0) {
      setPoint(middleOf(tags));
      setPointKey((n) => n + 1);
    }
  };
  const chooseWhat = (next: SplitWhat) => {
    setWhat(next);
    if (next === "faces" && faces.length > 0) {
      setPoint(middleOf(faces));
      setPointKey((n) => n + 1);
    } else if (next === "body") {
      choose(body);
    }
  };
  const usable = picked.filter((tag) => topology.bodies.some((b) => b.tag === tag));
  return (
    <StepCard
      name="Split by plane"
      hint={
        byFaces
          ? "Cuts the faces you pick in two along a plane, for example to put a load or a support on part of a face. The body stays one body; each piece is a face of it, and a load on the face is put on both pieces."
          : "Cuts a body in two along a plane, for example at a plane of symmetry, and keeps both sides or one. Each side becomes a body with its own faces; two sides kept touch at the cut and are bonded."
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing={byFaces ? "the face split" : "the split"}
      showRemoved={elsewhere === null}
    >
      {!canPrepare(topology) ? (
        <>
          <Group title="Definition">
            <OnPreparation base={base} elsewhere={elsewhere} choose={byFaces ? undefined : "the body"} />
          </Group>
          <NoFingerprints />
        </>
      ) : (
        <>
          <Group title="Definition">
            <OnPreparation base={base} elsewhere={elsewhere} choose={byFaces ? undefined : "the body"} />
            {advanced && (
              <SelectField
                help="prepare"
                label="Split"
                value={what}
                options={[
                  { value: "body", label: "A body" },
                  { value: "faces", label: "Faces (the body stays whole)" },
                ]}
                onChange={(value) => chooseWhat(value as SplitWhat)}
              />
            )}
            {byFaces ? (
              <FacesChoice
                legend="Faces to split"
                hint="Each face is cut where the plane crosses it. Pick the faces in the viewer, then press Use the selected faces."
                value={faces}
                pickedFaces={pickedFaces}
                elsewhere={elsewhere}
                onChange={chooseFaces}
                onShow={onShow}
                use="Use the selected faces"
                help="prepare"
              />
            ) : (
              <PropertyRow
                name="Body"
                htmlFor={`${id}-body`}
                help="prepare"
                under={
                  <div className="ui-row-under">
                    <Button kind="quiet" disabled={usable.length !== 1 || usable[0] === body} onClick={() => choose(usable[0] ?? null)}>
                      Use the selected body
                    </Button>
                  </div>
                }
              >
                <select
                  id={`${id}-body`}
                  className="ui-select"
                  value={body ?? ""}
                  onChange={(event) => choose(event.target.value === "" ? null : Number(event.target.value))}
                >
                  <option value="">Choose a body</option>
                  {topology.bodies.map((b) => (
                    <option key={b.tag} value={b.tag}>
                      {label(b.tag)}
                    </option>
                  ))}
                </select>
              </PropertyRow>
            )}
            <SelectField
              help="prepare"
              label="Normal"
              value={normalChoice}
              options={[
                { value: "x", label: "Along x (a plane at right angles to x)" },
                { value: "y", label: "Along y" },
                { value: "z", label: "Along z" },
                { value: "custom", label: "Another direction" },
              ]}
              hint="The viewer draws the plane in orange, with a line along its normal."
              onChange={(value) => setNormalChoice(value as NormalChoice)}
            />
            {!byFaces && (
              <SelectField
                help="prepare"
                label="Keep"
                value={keep}
                options={[
                  { value: "both", label: "Both sides" },
                  { value: "positive", label: "The side the normal points to" },
                  { value: "negative", label: "The other side" },
                ]}
                onChange={(value) => setKeep(value as SplitChoice["keep"])}
              />
            )}
          </Group>
          {normalChoice === "custom" && (
            <Group
              title="Normal direction (global components)"
              help="prepare"
              hint="Of any length, for example 1, 1, 0 for a plane at 45° between x and y."
            >
              {(["x", "y", "z"] as const).map((axis, k) => (
                <NumberField
                  key={axis}
                  label={axis}
                  value={custom[k] ?? null}
                  onChange={(v) => setCustom((was) => was.map((c, i) => (i === k ? v : c)))}
                />
              ))}
            </Group>
          )}
          <Group
            key={pointKey}
            title="Position (global coordinates)"
            help="prepare"
            hint={byFaces ? "A point on the plane; it starts at the middle of the faces." : "A point on the plane; it starts at the body's centre."}
            action={
              byFaces ? (
                <Button kind="quiet" disabled={faces.length === 0} onClick={() => chooseFaces(faces)}>
                  Through the middle of the faces
                </Button>
              ) : (
                <Button kind="quiet" disabled={body === null} onClick={() => choose(body)}>
                  Through the body's centre
                </Button>
              )
            }
          >
            {(["x", "y", "z"] as const).map((axis, k) => (
              <QuantityField
                key={axis}
                label={axis}
                kind="length"
                value={point[k] ?? null}
                onChange={(v) => setPoint((was) => was.map((q, i) => (i === k ? v : q)))}
              />
            ))}
          </Group>
        </>
      )}
    </StepCard>
  );
}

/**
 * Imprint between touching bodies (SPEC 3.3): where bodies touch within the tolerance, the faces of
 * each are split so that the touching part is a face of its own on both. Simple mode imprints every
 * body at 0.1 mm (L1 is automatic); Advanced mode chooses the bodies and the tolerance (L2).
 */
export function ImprintPanel(props: StepPanelProps) {
  const { topology, base, labels, picked, elsewhere = null } = props;
  const unit = useSystemUnit("length");
  const units = useSizeUnits();
  const advanced = useMode() === "advanced";
  const [bodies, setBodies] = useState<number[]>([]);
  const [tolerance, setTolerance] = useState<Quantity | null>(() => ({ value: Number(fromSi(IMPRINT_TOLERANCE, unit, "length").toPrecision(6)), unit }));
  // Simple mode always imprints every body at the default tolerance.
  const chosen = advanced ? bodies : [];
  const metres = advanced ? (tolerance === null ? null : toSi(tolerance.value, tolerance.unit, "length")) : IMPRINT_TOLERANCE;
  const problem = imprintProblem(chosen, metres, topology, labelOf(labels));
  const step = imprintStep(chosen, metres, topology);
  return (
    <StepCard
      name="Imprint"
      hint={
        <>
          Where two bodies touch, splits the faces of each so that the part they share is a face of its own on both. Loads and bonds can
          then be put on exactly the shared part. The bodies keep their own faces and stay bonded; the preview says how many interfaces
          it found.
        </>
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing="the imprint"
      showRemoved={elsewhere === null}
    >
      <Group title="Definition">
        <OnPreparation base={base} elsewhere={elsewhere} choose={advanced ? "the bodies" : undefined} />
        {canPrepare(topology) &&
          (advanced ? (
            <>
              <BodiesChoice
                topology={topology}
                labels={labels}
                picked={picked}
                value={bodies}
                onChange={setBodies}
                legend="Bodies"
                hint="With none ticked, every body is imprinted on the bodies it touches."
              />
              <QuantityField
                help="prepare"
                label="Tolerance"
                kind="length"
                positive
                value={tolerance}
                hint={`How far apart two faces may be and still count as touching; ${units.length(IMPRINT_TOLERANCE)} unless set. It never closes a gap.`}
                onChange={setTolerance}
              />
            </>
          ) : (
            <ReadRow name="Bodies" hint={`Every body is imprinted on the bodies it touches, within ${units.length(IMPRINT_TOLERANCE)}.`}>
              Every body, within {units.length(IMPRINT_TOLERANCE)}
            </ReadRow>
          ))}
      </Group>
      {!canPrepare(topology) && <NoFingerprints />}
    </StepCard>
  );
}

/**
 * Share topology (SPEC 3.3, 7.1; M20.10g, ADR-246): groups of bodies made one part. Where two bodies
 * of a group meet exactly they get one face between them, which the mesh meshes once with common
 * nodes, so no bond is written inside the group; bodies in no group stay bonded. Advanced mode only
 * (L2). Refused before a job is queued, as the worker would refuse it: a group of one body, a body
 * in two groups, a body the open simulation's mesh sets to be swept (a body that shares faces is
 * meshed with tetrahedra, ADR-238 item 4), a body that touches no other body of its group.
 */
export function SharePanel({
  swept = new Map(),
  ...props
}: StepPanelProps & {
  /** The bodies the open simulation's mesh sets to be swept, each with that mesh's name. */
  swept?: ReadonlyMap<number, string>;
}) {
  const { topology, base, labels, picked, elsewhere = null } = props;
  const label = labelOf(labels);
  const initial = useMemo(() => [...new Set(picked.filter((tag) => topology.bodies.some((b) => b.tag === tag)))].sort((a, b) => a - b), [picked, topology]);
  const [groups, setGroups] = useState<number[][]>(() => [initial]);
  const already = sharedGroups(topology);
  const problem = shareProblem(groups, topology, label, swept);
  const step = shareStep(groups, topology, swept);
  const names = (tags: readonly number[]) => {
    const words = tags.map(label);
    return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  };
  return (
    <StepCard
      name="Share topology"
      help="share"
      hint={
        <>
          Makes a group of touching bodies one part. Where two bodies of a group meet, they get one face between them, meshed once with
          common nodes, so no bond is needed there. The bodies must meet exactly, face on face; bodies in no group, and bodies of two
          different groups, stay bonded.
        </>
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing="the shared topology"
      showRemoved={elsewhere === null}
    >
      <Group
        title="Definition"
        action={
          canPrepare(topology) ? (
            <Button kind="quiet" onClick={() => setGroups((was) => [...was, []])}>
              Add a group
            </Button>
          ) : undefined
        }
      >
        <OnPreparation base={base} elsewhere={elsewhere} choose="the bodies" />
        {canPrepare(topology) && (
          <>
            {already.length > 0 && (
              <ReadRow
                name="Already sharing"
                hint={`Already sharing faces in this preparation: ${already.map(names).join("; ")}. A group that names one of them joins it.`}
              >
                {already.map(names).join("; ")}
              </ReadRow>
            )}
            {groups.map((group, index) => (
              <BodiesChoice
                // biome-ignore lint/suspicious/noArrayIndexKey: a group is its place in the list; removing one renumbers the rest
                key={index}
                topology={topology}
                labels={labels}
                picked={elsewhere === null ? picked : []}
                value={group}
                onChange={(tags) => setGroups((was) => was.map((g, k) => (k === index ? tags : g)))}
                legend={groups.length === 1 ? "Bodies of the group" : `Group ${index + 1}`}
                hint={index === 0 ? "Two bodies or more that touch. Each group is cut on its own, so two groups never share a face." : undefined}
                help="share"
              >
                {groups.length > 1 && (
                  <Button kind="quiet" onClick={() => setGroups((was) => was.filter((_, k) => k !== index))}>
                    Remove group {index + 1}
                  </Button>
                )}
              </BodiesChoice>
            ))}
          </>
        )}
      </Group>
      {canPrepare(topology) ? (
        <Group title="What changes for a group" defaultOpen={false}>
          <ul className="prepare-list prepare-list-muted prepare-list-marked">
            <li>
              Its bodies are meshed with tetrahedra. Automatic gives them tetrahedra and says why; a body set to be swept with hexahedra is
              refused, since hexahedra and tetrahedra cannot share nodes.
            </li>
            <li>
              A shared face is inside the part: a load, support or thermal condition on it, and a bond between two bodies of the group, are
              refused at the run.
            </li>
            <li>
              Where bodies of two materials meet at a shared face, the stresses drawn there are averaged across both materials; bonded bodies
              keep each side's own.
            </li>
            <li>A split or an imprint of a body that shares faces is refused after this step: put it before.</li>
          </ul>
        </Group>
      ) : (
        <NoFingerprints />
      )}
    </StepCard>
  );
}

/** "Face 3, Face 7 and Face 8". */
function faceNames(tags: readonly number[]): string {
  const words = tags.map((tag) => `Face ${tag}`);
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** A list of faces taken from the viewer's selection, with Show and Clear. */
function FacesChoice({
  legend,
  hint,
  value,
  pickedFaces,
  elsewhere,
  onChange,
  onShow,
  use,
  help = "defeature",
}: {
  legend: string;
  hint: string;
  value: readonly number[];
  pickedFaces: readonly number[];
  elsewhere: string | null;
  onChange: (tags: number[]) => void;
  onShow: (target: Target) => void;
  /** The selection button's words. */
  use: string;
  help?: HelpTopic;
}) {
  const same = pickedFaces.length === value.length && pickedFaces.every((tag) => value.includes(tag));
  return (
    <PropertyRow
      name={legend}
      help={help}
      hint={
        <>
          {hint}
          {elsewhere !== null && ` Faces are picked in the viewer, which shows ${elsewhere}: open a simulation on this preparation to pick them.`}
        </>
      }
      under={
        <div className="ui-row-under">
          <Button kind="quiet" disabled={pickedFaces.length === 0 || same} onClick={() => onChange([...pickedFaces].sort((a, b) => a - b))}>
            {use}
          </Button>
          <Button kind="quiet" disabled={value.length === 0} onClick={() => onChange([])}>
            Clear
          </Button>
        </div>
      }
    >
      <span className={value.length === 0 ? "ui-row-text ui-row-wrap ui-row-muted" : "ui-row-text ui-row-wrap"} data-faces={value.join(",")}>
        {value.length === 0 ? "None." : `${faceNames(value)}.`}
      </span>
      {value.length > 0 && (
        <Button kind="quiet" onClick={() => onShow({ bodies: [], faces: [...value], edges: [] })}>
          Show
        </Button>
      )}
    </PropertyRow>
  );
}

/**
 * Defeature (SPEC 3.3; M20.10i, ADR-294): holes, fillets or chamfers up to a size, in the bodies
 * chosen, or the faces picked in the viewer, removed through the engine's defeaturing. The preview
 * lists each feature found, removed or kept with the reason, and the volume before and after.
 * Advanced mode (L2).
 */
export function DefeaturePanel({
  preset = null,
  ...props
}: StepPanelProps & {
  /** Faces to remove, from the small-feature list's Remove (SPEC 4.5). */
  preset?: readonly number[] | null;
}) {
  const { topology, base, labels, picked, elsewhere = null, onShow } = props;
  const pickedFaces = elsewhere === null ? (props.pickedFaces ?? []).filter((tag) => topology.faces.some((f) => f.tag === tag)) : [];
  const label = labelOf(labels);
  const [feature, setFeature] = useState<DefeatureFeature>(preset === null ? "holes" : "faces");
  const [size, setSize] = useState<Quantity | null>(null);
  const [bodies, setBodies] = useState<number[]>([]);
  const [removed, setRemoved] = useState<number[]>(() => [...(preset ?? [])].sort((a, b) => a - b));
  const [kept, setKept] = useState<number[]>([]);
  const bySize = feature !== "faces";
  const choice = {
    feature,
    maxSize: bySize && size !== null ? toSi(size.value, size.unit, "length") : null,
    bodies: bySize ? bodies : [],
    faces: bySize ? kept : removed,
  };
  const problem = defeatureProblem(choice, topology, label);
  const step = defeatureStep(choice, topology);
  return (
    <StepCard
      name="Defeature"
      help="defeature"
      hint={
        <>
          Removes features that do not matter to the result but would force small elements: holes, fillets or chamfers up to a size, or the
          faces you pick. Each is removed on its own and kept, with the reason, where its body would not stay one closed solid.
        </>
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing="the defeaturing"
      showRemoved={elsewhere === null}
    >
      <Group title="Definition">
        <OnPreparation base={base} elsewhere={elsewhere} choose={bySize ? "the bodies" : undefined} />
        {canPrepare(topology) && (
          <>
            <SelectField
              help="defeature"
              label="Remove"
              value={feature}
              options={[
                { value: "holes", label: "Holes up to a diameter" },
                { value: "fillets", label: "Fillets up to a radius" },
                { value: "chamfers", label: "Chamfers up to a width" },
                { value: "faces", label: "The faces picked" },
              ]}
              onChange={(value) => {
                setFeature(value as DefeatureFeature);
                setSize(null);
              }}
            />
            {bySize ? (
              <QuantityField
                key={feature}
                help="defeature"
                label={DEFEATURE_SIZE[feature]}
                kind="length"
                positive
                value={size}
                hint={
                  feature === "holes"
                    ? "A hole is a ring of cylinder or cone faces about one axis, through the body or with its bottom."
                    : feature === "fillets"
                      ? "A fillet is a round of one radius, tangent to the faces on both sides."
                      : "A chamfer is a flat bevel between two faces."
                }
                onChange={setSize}
              />
            ) : (
              <FacesChoice
                legend="Faces to remove"
                hint="The faces of the feature, for example a hole's wall and its bottom: the faces around them grow over the gap. Faces that touch are removed together."
                value={removed}
                pickedFaces={pickedFaces}
                elsewhere={elsewhere}
                onChange={setRemoved}
                onShow={onShow}
                use="Use the selected faces"
              />
            )}
          </>
        )}
      </Group>
      {canPrepare(topology) && bySize && (
        <Group title="Scope">
          <BodiesChoice
            topology={topology}
            labels={labels}
            picked={picked}
            value={bodies}
            onChange={setBodies}
            legend="Bodies"
            hint="With none ticked, every body."
            help="defeature"
          />
          <FacesChoice
            legend="Faces to keep"
            hint="A feature that holds one of these faces is kept, for example a hole a bolt goes through."
            value={kept}
            pickedFaces={pickedFaces}
            elsewhere={elsewhere}
            onChange={setKept}
            onShow={onShow}
            use="Keep the selected faces"
          />
        </Group>
      )}
      {!canPrepare(topology) && <NoFingerprints />}
    </StepCard>
  );
}

/**
 * Merge faces and Collapse edges (SPEC 3.3, virtual topology; M20.10i, ADR-294): strip faces
 * narrower than a width, or edges shorter than a length, taken out of the model's topology, so the
 * mesh is not forced small there. No surface changes; the deviation that leaves is stated.
 * Offered from the small-feature list with the width or length filled in (4.5). Advanced mode (L2).
 */
function VirtualPanel({ kind, preset = null, ...props }: StepPanelProps & { kind: VirtualKind; preset?: number | null }) {
  const { topology, base, elsewhere = null } = props;
  const unit = useSystemUnit("length");
  const units = useSizeUnits();
  const [limit, setLimit] = useState<Quantity | null>(() =>
    preset === null ? null : { value: Number(fromSi(preset, unit, "length").toPrecision(6)), unit },
  );
  const metres = limit === null ? null : toSi(limit.value, limit.unit, "length");
  const problem = virtualProblem(kind, metres, topology);
  const step = virtualStep(kind, metres, topology);
  const merge = kind === "merge_faces";
  const name = merge ? "Merge faces" : "Collapse edges";
  return (
    <StepCard
      name={name}
      help="defeature"
      hint={
        <>
          {merge
            ? "Takes every strip face narrower than the width out of the model's topology: the faces beside it meet at one of its long edges, so the mesh is not forced small there."
            : "Takes every edge shorter than the length out of the model's topology: its two ends become one point, so the mesh is not forced small there."}{" "}
          No surface changes; the preview states how far the mesh may leave the CAD shape where something was taken out.
        </>
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing={merge ? "the merge" : "the collapse"}
      showRemoved={elsewhere === null}
    >
      <Group title="Definition">
        <OnPreparation base={base} elsewhere={elsewhere} />
        {canPrepare(topology) && (
          <QuantityField
            help="defeature"
            label={merge ? "Largest width" : "Longest edge"}
            kind="length"
            positive
            value={limit}
            hint={`${merge ? "A strip face is one at least four times longer than it is wide." : "An edge where a face closes in a point is never collapsed."} Under ${units.length(VIRTUAL_LIMIT * topology.size)}, 0.1 % of the model's size.`}
            onChange={setLimit}
          />
        )}
      </Group>
      {!canPrepare(topology) && <NoFingerprints />}
    </StepCard>
  );
}

/** Merge faces (SPEC 3.3, virtual topology): strip faces narrower than a width. */
export function MergeFacesPanel(props: StepPanelProps & { preset?: number | null }) {
  return <VirtualPanel kind="merge_faces" {...props} />;
}

/** Collapse edges (SPEC 3.3, virtual topology): edges shorter than a length. */
export function CollapseEdgesPanel(props: StepPanelProps & { preset?: number | null }) {
  return <VirtualPanel kind="collapse_edges" {...props} />;
}

/** A length for display: at most four significant figures, no trailing zeros. */
const shortNumber = (value: number) => String(Number(value.toPrecision(4)));

/**
 * Scale (SPEC 3.3 Transform: scale, with its warning that scaling can invalidate the setup; the
 * units banner's Scale of 3.1; M20.14, ADR-306): the whole model scaled about the origin by a
 * factor, typed or from the unit the file was really drawn in, as a new preparation. Opened from
 * the Geometry panel's units line, never from the ribbon (ADR-210 reading 10).
 */
export function ScalePanel({
  readIn,
  ...props
}: StepPanelProps & {
  /** The unit the file's coordinates were read in, the geometry's confirmed unit; null while unknown. */
  readIn: string | null;
}) {
  const { topology, base, elsewhere = null } = props;
  const shown = useSystemUnit("length");
  const known = readIn !== null && LENGTH_UNITS.includes(readIn);
  const [by, setBy] = useState<"unit" | "factor">(known ? "unit" : "factor");
  const [drawnIn, setDrawnIn] = useState<string>(() => LENGTH_UNITS.find((u) => u !== readIn) ?? "mm");
  const [typed, setTyped] = useState<number | null>(null);
  const fromUnit = by === "unit" && known;
  const factor = fromUnit ? unitFactor(readIn, drawnIn, (u) => toSi(1, u, "length")) : typed;
  const problem = scaleProblem(factor, topology);
  const step = scaleStep(factor, topology);
  const earlier = base === null ? 1 : scaledBy(base);
  const extents = [0, 1, 2].map((k) => (topology.bbox[k + 3] ?? 0) - (topology.bbox[k] ?? 0));
  const size = (f: number) => `${extents.map((e) => shortNumber(fromSi(e * f, shown, "length"))).join(" × ")} ${shown}`;
  return (
    <StepCard
      name="Scale"
      hint={
        <>
          Scales the whole model about the origin, for example when the file was drawn in another unit than it was read in and a
          simulation already locks the unit. Every length is multiplied by the factor, every area by its square and every volume by its
          cube.
        </>
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing="the scale"
      showRemoved={false}
    >
      <Group title="Definition">
        <OnPreparation base={base} elsewhere={elsewhere} />
        {canPrepare(topology) && (
          <>
            <ReadRow
              name="Model units"
              hint={
                <>
                  Model units: {readIn ?? "not confirmed"}
                  {known ? " (as the file was read)" : ""}. The model is {size(1)} now.
                  {earlier !== 1 ? ` Its preparation is already scaled by ${shortNumber(earlier)}; this factor multiplies that.` : ""}
                </>
              }
            >
              {readIn ?? "not confirmed"}
              {known ? " (as the file was read)" : ""}
            </ReadRow>
            <ReadRow name="Size now" figures>
              {size(1)}
              {earlier !== 1 ? `, already scaled by ${shortNumber(earlier)}` : ""}
            </ReadRow>
            <SelectField
              help="prepare"
              label="Scale by"
              value={fromUnit ? "unit" : "factor"}
              options={[...(known ? [{ value: "unit", label: "The unit it was drawn in" }] : []), { value: "factor", label: "A factor" }]}
              onChange={(value) => setBy(value as "unit" | "factor")}
            />
            {fromUnit ? (
              <SelectField
                help="prepare"
                label="Drawn in"
                value={drawnIn}
                options={LENGTH_UNITS.filter((u) => u !== readIn).map((u) => ({ value: u, label: u }))}
                hint={
                  <>
                    From {readIn} to {drawnIn}: every length is multiplied by {factor === null ? "" : shortNumber(factor)}.
                  </>
                }
                onChange={setDrawnIn}
              />
            ) : (
              <NumberField
                help="prepare"
                label="Factor"
                value={typed}
                hint={`Between 1/${SCALE_LIMIT} and ${SCALE_LIMIT}: 2 doubles every length, 0.5 halves it.`}
                onChange={setTyped}
              />
            )}
            {step !== null && factor !== null && (
              <ReadRow name="Size scaled" figures hint={`Scaled, the model is ${size(factor)}.`}>
                {size(factor)}
              </ReadRow>
            )}
          </>
        )}
      </Group>
      {canPrepare(topology) ? (
        <Lines>
          <Notice kind="warn" role="note" label="Scaling can invalidate the setup">
            Scaling can invalidate the setup. Supports, loads and other assignments stay on their faces, as the mapping report lists.
            When you accept the report, the places and sizes you typed on the model are scaled with it (remote points, free surfaces,
            axis points, origins, classification lines, mesh sizes and regions), and displacements and formulas in x, y and z are kept
            as typed, for you to check before a run. The report lists each.
          </Notice>
        </Lines>
      ) : (
        <NoFingerprints />
      )}
    </StepCard>
  );
}

/** Suppress body (SPEC 3.3): bodies taken out of the model, so no mesh, bond or run holds them. */
export function SuppressPanel({
  asked = null,
  ...props
}: StepPanelProps & {
  /** The body Suppress body was asked for on (M22.36): it is ticked beside those ticked already. */
  asked?: { body: number } | null;
}) {
  const { topology, base, labels, picked, elsewhere = null } = props;
  const initial = useMemo(() => picked.filter((tag) => topology.bodies.some((b) => b.tag === tag)).sort((a, b) => a - b), [picked, topology]);
  const [bodies, setBodies] = useState<number[]>(initial);
  useEffect(() => {
    if (asked === null || !topology.bodies.some((b) => b.tag === asked.body)) return;
    setBodies((was) => (was.includes(asked.body) ? was : [...was, asked.body].sort((a, b) => a - b)));
  }, [asked, topology]);
  const problem = suppressProblem(bodies, topology);
  const step = suppressStep(bodies, topology);
  return (
    <StepCard
      name="Suppress body"
      hint={
        <>
          Leaves bodies out of the model, so they are in no mesh and no run, for example a bolt or a cover that carries no load. They stay
          listed under Geometry, struck through, and each can be brought back.
        </>
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing="the suppression"
      showRemoved={elsewhere === null}
    >
      <Group title="Definition">
        <OnPreparation base={base} elsewhere={elsewhere} choose="the bodies" />
        {canPrepare(topology) && (
          <BodiesChoice topology={topology} labels={labels} picked={picked} value={bodies} onChange={setBodies} legend="Bodies to suppress" />
        )}
      </Group>
      {!canPrepare(topology) && <NoFingerprints />}
    </StepCard>
  );
}

/**
 * Leave loose faces out (SPEC 3.2's open sheet; M20.22, ADR-243): the faces of the file that belong
 * to no solid, which the model as imported already lacks, are left out by the user's choice, as a
 * step of a new preparation, so its check no longer blocks a simulation on them. The solids are
 * unchanged; a body whose own shell is open still blocks.
 */
export function LeaveLooseFacesPanel(props: StepPanelProps) {
  const { base } = props;
  const already = base !== null && leavesLooseFaces(base);
  return (
    <StepCard
      name="Leave loose faces out"
      hint={
        <>
          The file has faces that belong to no solid, such as a stray surface beside a part. They are not in the model, and the geometry
          check stops a simulation until they are dealt with. Leaving them out carries on with the solids alone, as a new preparation;
          the solids do not change, and you can go back.
        </>
      }
      props={props}
      recipe={already ? null : recipeOf(base, LEAVE_LOOSE_FACES)}
      problem={already ? "This preparation already leaves the loose faces out." : null}
      doing="leaving the loose faces out"
      showRemoved={false}
    >
      {base !== null && (
        <Group title="Definition">
          <ReadRow name="Added to" hint={`Added to ${preparationName(base)}.`}>
            {preparationName(base)}
          </ReadRow>
        </Group>
      )}
    </StepCard>
  );
}

/**
 * Fix interferences (SPEC 3.2, 3.8; M22.13, ADR-333): where two bodies overlap, the smaller is
 * subtracted from the larger, so each part of the space is filled once; the two then meet face to
 * face, imprinted on each other and bonded as touching bodies are. Simple mode fixes every body;
 * Advanced chooses the bodies, those picked in the viewer to start with (two or more). The preview
 * states each pair's overlap and each body's volume before and after.
 */
export function FixInterferencesPanel(props: StepPanelProps) {
  const { topology, base, labels, picked, elsewhere = null } = props;
  const advanced = useMode() === "advanced";
  const known = useMemo(() => picked.filter((tag) => topology.bodies.some((b) => b.tag === tag)), [picked, topology]);
  const [bodies, setBodies] = useState<number[]>(() => (known.length >= 2 ? known : []));
  const chosen = advanced ? bodies : [];
  const problem = fixInterferencesProblem(chosen, topology, labelOf(labels));
  const step = fixInterferencesStep(chosen, topology);
  return (
    <StepCard
      name="Fix interferences"
      hint={
        <>
          Where two bodies overlap, subtracts the smaller from the larger, so the space they shared is filled once, by the smaller. The two
          then meet face to face and are bonded there, as touching bodies are. The smaller keeps its faces; the larger keeps every face
          the cut does not reach. The preview says how much each pair shared and each body's volume before and after.
        </>
      }
      props={props}
      recipe={recipeOf(base, step)}
      problem={canPrepare(topology) ? problem : null}
      doing="the fix of interferences"
      showRemoved={elsewhere === null}
    >
      <Group title="Definition">
        <OnPreparation base={base} elsewhere={elsewhere} choose={advanced ? "the bodies" : undefined} />
        {canPrepare(topology) &&
          (advanced ? (
            <BodiesChoice
              topology={topology}
              labels={labels}
              picked={picked}
              value={bodies}
              onChange={setBodies}
              legend="Bodies"
              hint="With none ticked, every pair of bodies that overlap is fixed."
            />
          ) : (
            <ReadRow name="Bodies" hint="Every pair of bodies that overlap is fixed.">
              Every pair that overlaps
            </ReadRow>
          ))}
      </Group>
      {!canPrepare(topology) && <NoFingerprints />}
    </StepCard>
  );
}

/** A suppressed body's row (SPEC 13.6's suppressed mark): what it was, and bringing it back as a new preparation. */
export function SuppressedBodyPanel({
  body,
  label,
  preparation,
  ...props
}: Omit<StepPanelProps, "base" | "labels" | "picked"> & {
  body: SuppressedBody;
  label: string;
  /** The preparation that suppressed it: the open simulation's. */
  preparation: PreparationView;
}) {
  const units = useSizeUnits();
  return (
    <StepCard
      name="Suppressed body"
      title={label}
      tag="Suppressed"
      hint={
        <>
          {SUPPRESSED_NOTE} Bringing it back makes a new preparation with the same steps, this body kept. It comes back as a new body with
          no material.
        </>
      }
      props={{ ...props, base: preparation }}
      recipe={recipeWithout(preparation, body.stepId, body.tag)}
      problem={null}
      doing="the preparation with it kept"
      showRemoved={false}
    >
      <Group title="Definition">
        <ReadRow name="Volume" figures>
          {units.volume(body.volume)}
        </ReadRow>
        <ReadRow name="Suppressed by">{preparationName(preparation)}</ReadRow>
      </Group>
    </StepCard>
  );
}
