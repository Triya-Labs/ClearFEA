// SPDX-License-Identifier: AGPL-3.0-or-later
// The Prepare workspace's Inspect and Heal panels (M20.10a): Check geometry (SPEC 3.2, a row per
// check and a row per body, a click shows what a finding names, the actions of 3.2's table),
// Small features (4.5), Healing options (3.1: what the import took, and the options of the next
// upload) and Re-import with options (a heal step applied as a new preparation, previewed first,
// with before and after counts, and undone by going back to the preparation before; 3.8).
//
// What they read is the shown geometry's `topology.json`, the model as imported, which is what
// the viewer draws and what a new simulation is set up on (ADR-224 item 8).

import { Bandage, RefreshCw, ScanSearch, ZoomIn } from "lucide-react";
import type { HealingOptions, Topology } from "@clearfea/spec";
import { useEffect, useState } from "react";
import { useMode } from "../commands/modes";
import { type AppliedStep, countsText, MadePreparation, PrepareEnd, PrepareProgress, StepOutcome, usePrepareJob } from "./PrepareJob";
import { featureActions, type StepPreset } from "./prepSteps";
import { SeverityIcon } from "../layout/Dock";
import { Button, FloatingCard, Group, HelpMark, Notice, PaneFoot, ReadRow, TickField } from "../ui";
import { short, type SizeUnits, useSizeUnits } from "../units/sizes";
import { Lines, roomy } from "./parts";
import {
  allOf,
  ASKS_FIRST,
  type BodyRowView,
  bodyRows,
  CHECK_NAMES,
  type CheckAction,
  type CheckQuantity,
  type CheckRowView,
  checkRows,
  FEATURE_QUANTITY,
  HEALING_OPTIONS,
  healingOn,
  healingText,
  healRecipe,
  leftOutNote,
  NO_HEALING,
  type Severity,
  showable,
  simulationAsk,
  simulationBlock,
  smallFeatures,
  surfacesOnly,
  type Target,
  withPreset,
} from "./check";

const SEVERITY_NAMES: Record<Severity, string> = { error: "Error", warning: "Warning", info: "Information" };

/** A threshold or measured value in the project's units. */
function quantityText(value: number | null, quantity: CheckQuantity | "volume" | "ratio", units: SizeUnits): string {
  if (value === null || quantity === null) return "";
  if (quantity === "length") return units.length(value);
  if (quantity === "area") return units.area(value);
  if (quantity === "volume") return units.volume(value);
  if (quantity === "fraction") return `${short(value * 100)} %`;
  return short(value);
}

/** How many findings a row has, or why it has no number. */
function findingsText(row: CheckRowView): string {
  if (row.status === "not_applicable") return "Not applicable";
  if (row.kind === "tolerance") return "";
  // Faces in no solid the model leaves out, with nothing to block on (M20.38, M20.22).
  if (row.kind === "open_sheet" && row.count === 0 && row.note !== null) return "Left out";
  return row.count === 0 ? "None" : String(row.count);
}

export function GeometryCheckPanel({
  topology,
  labels,
  current = null,
  onShow,
  onAction,
}: {
  topology: Topology;
  /**
   * The preparation new simulations are set up on, when it is not the model shown here (the
   * geometry's current one, M20.22), with why its own check stops a simulation, whether it asks
   * before one (M22.38) and whether it leaves the file's loose faces out, or null.
   */
  current?: { name: string; shown: string; block: string | null; asks?: boolean; leavesLoose: boolean } | null;
  /** What each body is called. */
  labels: ReadonlyMap<number, string>;
  /** Shows a finding's bodies, faces and edges in the viewer. */
  onShow: (target: Target) => void;
  /** Takes one of a row's actions: a heal opens Re-import with options, Upload again the upload. */
  onAction: (action: CheckAction) => void;
}) {
  const units = useSizeUnits();
  const advanced = useMode() === "advanced";
  const rows = checkRows(topology, current?.leavesLoose ? current.name : null);
  if (rows === null) {
    return (
      <FloatingCard className="prepare-card" title="Check geometry">
        <Lines>
          <Notice kind="info">This geometry was imported before the workbench checked geometry. Upload the file again to check it.</Notice>
        </Lines>
      </FloatingCard>
    );
  }
  const block = simulationBlock(topology, true);
  const asks = simulationAsk(topology) !== null;
  const counts = { error: 0, warning: 0, info: 0 };
  for (const row of rows) counts[row.severity] += row.kind === "tolerance" ? 0 : row.count;
  const bodies = bodyRows(topology, rows);
  const leftOut = leftOutNote(rows);
  const clear = current === null && block === null && !asks;
  return (
    <FloatingCard
      className="prepare-card"
      title="Check geometry"
      icon={<ScanSearch size={16} />}
      hint={
        clear ? (
          <>
            No error: a simulation can be set up on this geometry.{" "}
            {leftOut !== null && "Faces of the file in no solid are left out of the model, as the open sheet's row says. "}
            {counts.warning + counts.info === 0
              ? "Nothing else was found."
              : `${plural(counts.warning, "warning")} and ${plural(counts.info, "note")} below are worth a look before meshing.`}
          </>
        ) : undefined
      }
      foot={
        <>
          <Lines>
            {current !== null && (
              <div className="prepare-contents" data-current-check="">
                <Notice kind={current.block !== null ? "error" : current.asks === true ? "warn" : "info"} role="status">
                  {current.block !== null
                    ? `New simulations are set up on ${current.name}, the current preparation. ${current.block} The rows below check ${current.shown}.`
                    : current.asks === true
                      ? `New simulations are set up on ${current.name}, the current preparation. Its check found that a body intersects itself: a new simulation asks you to accept that first. The rows below check ${current.shown}.`
                      : `New simulations are set up on ${current.name}, the current preparation, whose check finds no error: a simulation can be set up on it. The rows below check ${current.shown}.`}
                </Notice>
              </div>
            )}
            {current === null && block !== null && <Notice kind="error">{block}</Notice>}
            {current === null && asks && <Notice kind="warn">{ASKS_FIRST}</Notice>}
          </Lines>
          {clear && (
            <PaneFoot
              note={`No error${counts.warning > 0 ? `, ${plural(counts.warning, "warning")}` : ""}${counts.info > 0 ? `, ${plural(counts.info, "note")}` : ""}`}
            />
          )}
        </>
      }
    >
      <Group title="Checks">
        <div className="prepare-table">
          <table className="ui-table" aria-label="Checks">
            <thead>
              <tr>
                <th scope="col">
                  <span className="ui-vh">Severity</span>
                </th>
                <th scope="col">Check</th>
                <th scope="col">Found</th>
                {advanced && <th scope="col">Threshold</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <CheckRowLine key={row.kind} row={row} units={units} advanced={advanced} onShow={onShow} onAction={onAction} />
              ))}
            </tbody>
          </table>
        </div>
      </Group>
      <Group title="By body" count={bodies.length} defaultOpen={bodies.length > 1}>
        <div className="prepare-table">
          <table className="ui-table" aria-label="Bodies checked">
            <thead>
              <tr>
                <th scope="col">
                  <span className="ui-vh">Severity</span>
                </th>
                <th scope="col">Body</th>
                <th scope="col">Found</th>
              </tr>
            </thead>
            <tbody>
              {bodies.map((body) => (
                <BodyLine key={body.tag} body={body} label={labels.get(body.tag) ?? `Body ${body.tag}`} onShow={onShow} />
              ))}
            </tbody>
          </table>
        </div>
      </Group>
    </FloatingCard>
  );
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

function CheckRowLine({
  row,
  units,
  advanced,
  onShow,
  onAction,
}: {
  row: CheckRowView;
  units: SizeUnits;
  advanced: boolean;
  onShow: (target: Target) => void;
  onAction: (action: CheckAction) => void;
}) {
  const found = row.count > 0 && row.kind !== "tolerance";
  const value = row.kind === "tolerance" ? quantityText(row.value, "length", units) : null;
  const state = !found ? undefined : row.severity === "error" ? "error" : row.severity === "warning" ? "warn" : undefined;
  const poles = advanced && row.poles > 0;
  // The open sheet's note is a finding (faces of the file left out of the model), said in its row
  // in both modes; any other row's note says how the check works, behind its ? mark.
  const finding = row.kind === "open_sheet" && row.note !== null;
  const note = advanced && row.kind !== "open_sheet" && row.note !== null;
  // What the row has to say beside its findings, behind its ? mark.
  const text =
    poles || note ? (
      <>
        {poles &&
          `${plural(row.poles, "edge")} of no length where a round face closes in a point ${row.poles === 1 ? "is" : "are"} left out: there is nothing to fix there.`}
        {poles && note && " "}
        {note && row.note}
      </>
    ) : undefined;
  return (
    <>
      <tr data-state={state} data-check={row.kind}>
        <td>
          {found ? (
            <>
              <SeverityIcon severity={row.severity} />
              <span className="ui-vh">{SEVERITY_NAMES[row.severity]}</span>
            </>
          ) : null}
        </td>
        <th scope="row">
          {row.name}
          {row.blocks && <span className="prepare-list-muted"> blocks a simulation</span>}
          {row.asks && <span className="prepare-list-muted"> to accept before a simulation</span>}
        </th>
        <td>
          {value ?? findingsText(row)}
          {!advanced && <HelpMark label={row.name} text={text} />}
        </td>
        {advanced && (
          <td>
            {quantityText(row.threshold, row.quantity, units)}
            <HelpMark label={row.name} text={text} />
          </td>
        )}
      </tr>
      {(found || row.actions.length > 0 || finding) && (
        <tr className="prepare-detail" data-check-detail={row.kind}>
          <td />
          <td colSpan={advanced ? 3 : 2}>
            {found && <Findings row={row} units={units} onShow={onShow} />}
            {finding && <span>{row.note}</span>}
            {row.actions.length > 0 && (
              <div className="prepare-actions">
                {row.actions.map((action) => (
                  <Button
                    key={action.label}
                    kind="quiet"
                    disabled={action.kind === "unavailable"}
                    title={action.kind === "unavailable" ? action.reason : undefined}
                    onClick={() => onAction(action)}
                  >
                    {action.label}
                  </Button>
                ))}
                {row.actions
                  .filter((action): action is Extract<CheckAction, { kind: "unavailable" }> => action.kind === "unavailable")
                  .map((action) => (
                    <HelpMark key={action.label} label={action.label} text={action.reason} />
                  ))}
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/** The most findings a row lists by itself; a longer list opens folded (M22.38). */
const LISTED = 5;
/** What a folded list still shows of findings that each say something of their own. */
const FIRST = 3;

/** What a long row of findings that all say the same says once for all of them, or null. */
function togetherText(row: CheckRowView): string | null {
  if (row.kind === "small_edges") return `${row.count} edges are shorter than the small-edge length: each forces tiny elements nearby.`;
  if (row.kind === "small_faces") return `${row.count} faces are smaller than the small-face area, or slivers: each forces tiny elements nearby.`;
  return null;
}

/**
 * A row's findings, each with Show. A long list opens folded (M22.38), so that the checks after it
 * are in sight: small edges and faces as one line for all of them, which Show marks together, and
 * other findings by their first few. Unfolded it scrolls in a box of its own, and a small edge or
 * face is one short line with its size.
 */
function Findings({ row, units, onShow }: { row: CheckRowView; units: SizeUnits; onShow: (target: Target) => void }) {
  const [open, setOpen] = useState(false);
  const long = row.count > LISTED;
  const together = long ? togetherText(row) : null;
  const listed = !long || open ? row.items : together === null ? row.items.slice(0, FIRST) : [];
  const text = (item: CheckRowView["items"][number]): string => {
    if (together === null) return item.text;
    const [name, tag] = item.edges.length > 0 ? ["Edge", item.edges[0]] : ["Face", item.faces[0]];
    // A sliver's number is a ratio, which its own words give.
    return row.kind === "small_faces" && item.text.includes("sliver") ? item.text : `${name} ${tag}: ${quantityText(item.value, row.quantity, units)}`;
  };
  return (
    <div className="prepare-findings">
      {together !== null && (
        <div className="prepare-finding">
          <span>{together}</span>
          <Button kind="quiet" onClick={() => onShow(allOf(row.items.map((item) => item.target)))}>
            Show all
          </Button>
        </div>
      )}
      {listed.length > 0 && (
        <ul className="prepare-list prepare-list-plain" data-long={long && open ? "" : undefined}>
          {listed.map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; their order is the report's.
            <li key={i}>
              <span>{text(item)}</span>
              {item.target.point !== undefined && <span className="prepare-list-muted">at {units.point(item.target.point)}</span>}
              {showable(item.target) && (
                <Button kind="quiet" onClick={() => onShow(item.target)}>
                  Show
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {long && (
        <Button kind="quiet" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
          {open ? "Fold the list" : `List all ${row.count}`}
        </Button>
      )}
    </div>
  );
}

function BodyLine({ body, label, onShow }: { body: BodyRowView; label: string; onShow: (target: Target) => void }) {
  const state = body.worst === "error" ? "error" : body.worst === "warning" ? "warn" : undefined;
  return (
    <tr data-state={state} data-body={body.tag}>
      <td>
        {body.worst !== null && (
          <>
            <SeverityIcon severity={body.worst} />
            <span className="ui-vh">{SEVERITY_NAMES[body.worst]}</span>
          </>
        )}
      </td>
      <th scope="row">
        <Button kind="quiet" title={`Show ${label}`} onClick={() => onShow({ bodies: [body.tag], faces: [], edges: [] })}>
          {label}
        </Button>
      </th>
      <td>{body.checks.length === 0 ? "Nothing found" : body.checks.map((kind) => CHECK_NAMES[kind]).join(", ")}</td>
    </tr>
  );
}

/**
 * The small-feature list of SPEC 4.5, each with its hint and, in Advanced mode, the steps that deal
 * with it in one click (M20.10i): Merge faces or Defeature for a small or sliver face, Collapse edges
 * for a short edge, each opened with its width, length or face filled in.
 */
export function SmallFeaturesPanel({
  topology,
  onShow,
  onAction,
}: {
  topology: Topology;
  onShow: (target: Target) => void;
  /** Opens the step a row's action names, filled in. */
  onAction?: (preset: StepPreset) => void;
}) {
  const units = useSizeUnits();
  const advanced = useMode() === "advanced";
  const list = smallFeatures(topology);
  const acts = advanced && onAction !== undefined;
  const polesText =
    list !== null && list.poles > 0
      ? `${plural(list.poles, "edge")} of no length, where a round face closes in a point, ${list.poles === 1 ? "is" : "are"} left out: there is nothing to fix there.`
      : undefined;
  return (
    <FloatingCard
      className="prepare-card"
      title="Small features"
      icon={<ZoomIn size={16} />}
      hint={
        list !== null && list.features.length > 0 ? (
          <>
            Each forces small elements around it. Merge or remove what does not matter to the result, or accept it: a small feature
            does not stop a simulation. Press a row to see it in the viewer.
            {acts
              ? " Merge, Collapse and Remove open the step with its width, length or face filled in, to preview before it is applied."
              : " In Advanced mode each row offers Merge faces, Collapse edges or Defeature."}
          </>
        ) : undefined
      }
    >
      {list === null ? (
        <Lines>
          <Notice kind="info">This geometry was imported before the workbench listed small features. Upload the file again to list them.</Notice>
        </Lines>
      ) : (
        <Group title="Features" count={list.features.length} hint={polesText}>
          {list.features.length === 0 ? (
            <ReadRow name="Small features" hint="No small feature: no edge, face or body is small enough to force tiny elements.">
              None
            </ReadRow>
          ) : (
            <div className="prepare-table">
              <table className="ui-table" aria-label="Small features">
                <thead>
                  <tr>
                    <th scope="col">Feature</th>
                    <th scope="col">Size</th>
                    <th scope="col">Threshold</th>
                    <th scope="col">What to try</th>
                  </tr>
                </thead>
                <tbody>
                  {list.features.map((feature, row) => (
                    <tr key={`${feature.kind}-${feature.tag}`} data-feature={`${feature.kind}-${feature.tag}`}>
                      <th scope="row">
                        <Button kind="quiet" onClick={() => onShow(feature.target)}>
                          {feature.name} {feature.tag}
                        </Button>
                      </th>
                      <td>{quantityText(feature.value, FEATURE_QUANTITY[feature.kind], units)}</td>
                      <td>{quantityText(feature.threshold, FEATURE_QUANTITY[feature.kind], units)}</td>
                      <td>
                        <span className="prepare-actions">
                        <HelpMark label={`what to try, row ${row + 1}`} text={feature.hint} />
                        {acts &&
                          featureActions(feature, topology).map((action) => (
                            <Button
                              key={action.name}
                              kind="quiet"
                              onClick={() => onAction(action.preset)}
                              aria-label={`${action.name} ${feature.name.toLowerCase()} ${feature.tag}`}
                            >
                              {action.name}
                            </Button>
                          ))}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Group>
      )}
    </FloatingCard>
  );
}

/** The healing options as checkboxes; sewing and making solids are greyed where they cannot act. */
function HealingFields({
  options,
  onChange,
  surfaces,
  legend,
}: {
  options: HealingOptions;
  onChange: (next: HealingOptions) => void;
  /** Whether the file is made only of surfaces; null for a file not chosen yet. */
  surfaces: boolean | null;
  legend: string;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset draws a box of its own; the group's heading is drawn by Group.
    <div className="prepare-contents" role="group" aria-label={legend}>
      {HEALING_OPTIONS.map(({ key, name, hint }) => {
        const sewing = key === "sewFaces" || key === "makeSolids";
        return (
          <TickField
            key={key}
            label={name}
            checked={options[key]}
            hint={
              <>
                {hint}
                {sewing && surfaces === false && " (acts only on a file made only of surfaces)"}
              </>
            }
            onChange={(checked) => onChange({ ...options, [key]: checked })}
          />
        );
      })}
    </div>
  );
}

export function HealingOptionsPanel({
  topology,
  next,
  onNextChange,
  onUpload,
  onReimport,
}: {
  /** The shown geometry's model as imported; null when there is none yet. */
  topology: Topology | null;
  /** The options the next upload takes (SPEC 3.1: chosen per import, all off by default). */
  next: HealingOptions;
  onNextChange: (next: HealingOptions) => void;
  /** Opens the upload, which takes `next`. */
  onUpload: () => void;
  /** Opens Re-import with options for the shown geometry; null when it cannot be re-imported. */
  onReimport: (() => void) | null;
}) {
  const healing = topology?.healing;
  return (
    <FloatingCard
      className="prepare-card"
      title="Healing options"
      icon={<Bandage size={16} />}
      names="wrap"
      hint={
        <>
          OpenCASCADE's healing as Gmsh names it, chosen for each import and all off unless chosen. Sewing and making solids act only
          on a file made only of surfaces, so touching solid bodies are never merged.
        </>
      }
      foot={
        <PaneFoot>
          <Button kind="main" onClick={onUpload}>
            {healingOn(next) ? "Upload a STEP file with these options" : "Upload a STEP file"}
          </Button>
        </PaneFoot>
      }
    >
      {topology !== null && (
        <section className="prepare-contents" aria-label="This geometry's import">
          <Group
            title="This geometry's import"
            defaultOpen={roomy()}
            action={
              onReimport !== null ? (
                <Button kind="quiet" onClick={onReimport}>
                  Re-import with options
                </Button>
              ) : undefined
            }
          >
            {healing === undefined ? (
              <ReadRow name="Options" muted hint="This geometry was imported before healing options were recorded.">
                Not recorded
              </ReadRow>
            ) : (
              <>
                <ReadRow name="Options">{healingText(healing.options)}</ReadRow>
                <ReadRow name="Read from the file" figures>
                  {countsText(healing.before)}
                </ReadRow>
                <ReadRow name="As imported" figures>
                  {countsText(healing.after)}
                </ReadRow>
              </>
            )}
          </Group>
        </section>
      )}
      <Group title="The next upload">
        <HealingFields options={next} onChange={onNextChange} surfaces={null} legend="Healing options of the next upload" />
      </Group>
    </FloatingCard>
  );
}

export function ReimportPanel({
  geometryId,
  topology,
  preset,
  onShow,
  onSignedOut,
  onMade,
  onCurrentChange,
}: {
  geometryId: string;
  topology: Topology;
  /** Options a check row's action turns on (Heal, Drop small edges, …), over the import's own. */
  preset: Partial<HealingOptions>;
  onShow: (target: Target) => void;
  onSignedOut: (problem: string) => void;
  /** An applied heal made this preparation (M20.10b): the workbench lists it and opens its mapping reports. */
  onMade?: (preparationId: string, applied: AppliedStep) => void;
  /** Going back made another preparation current (M20.10b): the tree and the history read it again. */
  onCurrentChange?: () => void;
}) {
  const imported = topology.healing?.options ?? NO_HEALING;
  const [options, setOptions] = useState(() => withPreset(imported, preset));
  const presetKey = JSON.stringify(preset);
  const importedKey = JSON.stringify(imported);
  // A new preset (another row's action) starts from the import's options again.
  useEffect(() => {
    setOptions(withPreset(JSON.parse(importedKey) as HealingOptions, JSON.parse(presetKey) as Partial<HealingOptions>));
  }, [presetKey, importedKey]);
  const counted = { bodies: topology.bodies.length, faces: topology.faces.length, edges: topology.edges?.length ?? 0 };
  const job = usePrepareJob(geometryId, { onSignedOut, onMade, onCurrentChange, imported: counted });
  const { asked, result, running, busy } = job;
  const surfaces = surfacesOnly(topology);
  return (
    <FloatingCard
      className="prepare-card"
      title="Re-import with options"
      icon={<RefreshCw size={16} />}
      names="wrap"
      hint={
        <>
          Reads this geometry's file again with the healing options below and keeps the result as a new preparation; the model as
          imported is kept, and you can go back to it. Preview first to see what the options would change.
        </>
      }
      foot={
        <>
          <Lines>
            <PrepareEnd job={job} failed="The healing options could not be applied." />
          </Lines>
          <PaneFoot above={<PrepareProgress job={job} doing="the healing options" />}>
            <Button disabled={busy || running} onClick={() => void job.ask(healRecipe(options), true)}>
              Preview
            </Button>
            <Button kind="main" disabled={busy || running} onClick={() => void job.ask(healRecipe(options), false)}>
              Apply
            </Button>
          </PaneFoot>
        </>
      }
    >
      <Group title="Healing options">
        <HealingFields options={options} onChange={setOptions} surfaces={topology.healing === undefined ? null : surfaces} legend="Healing options" />
        <ReadRow name="The import used" muted={!healingOn(imported)}>
          {healingOn(imported) ? `${healingText(imported)}.` : "no healing options."}
        </ReadRow>
      </Group>
      {result !== null && asked !== null && (
        <StepOutcome
          result={result}
          preview={asked.preview}
          imported={counted}
          // A step's removed entities carry the tags of the file as read; they are the viewer's
          // only when the import itself took no healing.
          onShow={healingOn(imported) ? null : onShow}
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
