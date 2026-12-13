// SPDX-License-Identifier: AGPL-3.0-or-later
// The bonds of the setup (M4.2, ADR-059; the review list of SPEC 7.1, M20.13b, ADR-250): faces of
// different bodies that the import, or the setup's Re-detect, found touching, each tied unless the
// user removes it. One row per pair with its bodies, faces, area, gap or penetration and review
// mark; each pair accepted, removed (disabled) or restored, one at a time or the ticked ones
// together; showing a pair selects its two faces in the viewer, the face that follows drawn pink
// beside the blue one. After a run the list says which face followed, how many nodes were tied and
// warns of unmatched nodes and of a face that followed in two bonds. Re-detect finds the pairs
// again at a tolerance of the user's (Advanced mode) or at the one they were found at.
// Since M20.27 (ADR-255) Swap sides (Advanced mode; one pair or the ticked ones) names the face
// that follows, where the finer-side rule decides otherwise, and Automatic gives a pair back to
// the rule; a face set to follow in two bonds is an Error on both rows, which stops the run.

import { type BondStatus, lengthQuantity, type Quantity, type SimulationSpec, specBonds, type Topology } from "@clearfea/spec";
import { Check, CircleDot, CircleX, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { useMode } from "../commands/modes";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { toSi } from "../units/convert";
import { useSizeUnits } from "../units/sizes";
import { useSystemUnit } from "../units/system";
import {
  type BondRow,
  bondRows,
  bondSide,
  bondSummary,
  detectionTolerance,
  coarserWarning,
  followingTwice,
  pinkFace,
  type RunBonds,
  rowsFollowingTwice,
  separationText,
  swappedFace,
  toleranceProblem,
  unmatchedWarning,
} from "./bonds";
import { QuantityField } from "./fields";
import { WithHelp } from "./help";
import { Notes } from "./ItemPanels";
import { type ItemStatus, setBondSides, setBondStatus } from "./spec";
import type { Redetect } from "./useRedetect";
import { runName } from "./RunsPanel";

const statusLabels: Record<BondStatus, string> = {
  detected: "Detected, tied",
  accepted: "Accepted, tied",
  removed: "Removed, not tied",
};

const statusMarks: Record<BondStatus, typeof Check> = {
  detected: CircleDot,
  accepted: Check,
  removed: X,
};

/** "Face 7 of Lug", to start a sentence with a face's name. */
function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Base to Lug", from the pair's bodies. */
function pairName(row: BondRow, label: (body: number | undefined) => string): string {
  return `${label(row.bodies?.[0])} to ${label(row.bodies?.[1])}`;
}

export function BondsPanel({
  spec,
  topology,
  labels,
  status,
  selection,
  lastRun = null,
  redetect = null,
  onChange,
  onShow,
}: {
  spec: SimulationSpec;
  topology: Topology;
  labels: ReadonlyMap<number, string>;
  status: ItemStatus | undefined;
  /** The faces selected in the viewer: the bond whose two faces they are is marked as shown. */
  selection: ReadonlySet<number>;
  /** What the last finished run on this preparation tied of each bond; null before one. */
  lastRun?: RunBonds | null;
  /** Re-detect; null where the setup cannot be changed (a visitor's example). */
  redetect?: Redetect | null;
  onChange: (spec: SimulationSpec) => void;
  /** Selects faces in the viewer. */
  onShow: (faces: readonly number[]) => void;
}) {
  const units = useSizeUnits();
  const advanced = useMode() === "advanced";
  const rows = bondRows(spec, topology);
  const label = (body: number | undefined) => (body === undefined ? "?" : (labels.get(body) ?? `Body ${body}`));
  const bodyOfFace = new Map(topology.faces.map((f) => [f.tag, f.bodies?.[0]]));
  const faceName = (tag: number) => `face ${tag} of ${label(bodyOfFace.get(tag))}`;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const keys = new Set(rows.map((r) => r.key));
  const chosen = [...ticked].filter((k) => keys.has(k));
  const detected = rows.filter((r) => r.status === "detected").map((r) => r.key);
  const tied = rows.filter((r) => r.status !== "removed").flatMap((r) => r.faces);
  const review = (which: readonly string[], next: BondStatus) => onChange(setBondStatus(spec, topology, which, next));
  // Swap sides (M20.27): the other face than the pink one follows, by the user's choice; null gives the pair back to the rule.
  const swap = (which: readonly BondRow[]) => onChange(setBondSides(spec, topology, new Map(which.map((r) => [r.key, swappedFace(r, lastRun)]))));
  const automatic = (row: BondRow) => onChange(setBondSides(spec, topology, new Map([[row.key, null]])));
  const twiceChosen = rowsFollowingTwice(spec, topology);
  const chosenTied = rows.filter((r) => ticked.has(r.key) && r.status !== "removed");
  const tolerance = detectionTolerance(spec, topology);
  const redetected = spec.bondDetection?.redetected === true;
  const twice = lastRun === null ? new Map<number, string[]>() : followingTwice(lastRun.nodes);
  const nameOfKey = new Map(rows.map((r) => [r.key, pairName(r, label)]));

  let intro: string;
  if (topology.bonds === undefined && !redetected) {
    intro =
      "This geometry was imported before bonds were detected. Upload the STEP file again, or Re-detect below, to find the faces where its bodies touch.";
  } else if (topology.bodies.length < 2) {
    intro = "The geometry has one body, so there is nothing to bond.";
  } else if (rows.length === 0) {
    intro =
      "No faces of different bodies touch within the tolerance, so no bonds were found. Bodies that should be joined must touch in the CAD model, or be found again below with a wider tolerance.";
  } else {
    intro =
      "Faces of different bodies that touch are bonded: the solver ties the nodes of one face to the other. Accept each bond, or remove it where the parts should not be joined. Show a bond to select its faces in the viewer. Bodies that should be joined but are not listed may be farther apart than the tolerance: Re-detect them with a wider one.";
    if (advanced) {
      intro +=
        " The face with the finer mesh follows the other, which is the more accurate way round; Swap sides makes the other face follow instead, for example the face of the more flexible body.";
    }
  }

  return (
    <section className="setup-panel" aria-label="Connections">
      <h2 className="pane-title">Connections</h2>
      <Notes status={status} />
      <WithHelp topic="bonds" label="Connections">
        <p className="field-hint">{intro}</p>
      </WithHelp>
      {topology.bodies.length > 1 && (topology.bonds !== undefined || redetected) && (
        <p className="bond-summary" role="status" aria-label="Interfaces">
          {bondSummary(rows, tolerance, redetected, units.length)}
        </p>
      )}
      {rows.length > 0 && (
        <ul className="bond-list" aria-label="Bonds found">
          {rows.map((row) => {
            const name = pairName(row, label);
            const isShown = selection.size === 2 && row.faces.every((f) => selection.has(f));
            const facts = [
              `Faces ${row.faces.join(" and ")}`,
              ...(row.area === null ? [] : [units.area(row.area)]),
              ...(separationText(row, units.length) === "" ? [] : [separationText(row, units.length)]),
            ].join(", ");
            const nodes = lastRun?.nodes.get(row.key);
            const warning = nodes === undefined ? null : unmatchedWarning(nodes, faceName);
            // The coarser face followed in the last run because the setup still says so (M20.27).
            const coarser = nodes === undefined ? null : coarserWarning(nodes, row, faceName);
            // A face the user set to follow here and in another tied bond: the run's Error (SPEC 7.1 UX item 3).
            const twiceFace = twiceChosen.get(row.key);
            const others = [...twiceChosen].filter(([key, face]) => face === twiceFace && key !== row.key).map(([key]) => nameOfKey.get(key) ?? key);
            const Mark = twiceFace !== undefined ? CircleX : warning !== null || coarser !== null ? TriangleAlert : statusMarks[row.status];
            const pink = pinkFace(row, lastRun);
            const blue = row.faces[0] === pink ? row.faces[1] : row.faces[0];
            const side = bondSide(row, lastRun);
            const isTied = row.status !== "removed";
            const classes = [
              "bond",
              `bond-${row.status}`,
              ...(warning !== null || coarser !== null ? ["bond-warned"] : []),
              ...(twiceFace !== undefined ? ["bond-failed"] : []),
            ].join(" ");
            return (
              <li key={row.key} className={classes} aria-label={name} aria-current={isShown ? "true" : undefined}>
                <span className="bond-head">
                  <input
                    type="checkbox"
                    aria-label={`Select the bond ${name}`}
                    checked={ticked.has(row.key)}
                    onChange={(event) => {
                      const next = new Set(ticked);
                      if (event.target.checked) next.add(row.key);
                      else next.delete(row.key);
                      setTicked(next);
                    }}
                  />
                  <Mark size={14} aria-hidden="true" className="bond-mark" />
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`Show the bond ${name}, faces ${row.faces.join(" and ")}`}
                    onClick={() => onShow(row.faces)}
                  >
                    {name}
                  </button>
                </span>
                <span className="field-hint bond-facts">
                  {facts}. {statusLabels[row.status]}.
                </span>
                {isShown && (
                  <span className="field-hint bond-colours">
                    <span className="bond-swatch bond-swatch-blue" aria-hidden="true" />
                    Blue: {faceName(blue)}.{" "}
                    <span className="bond-swatch bond-swatch-pink" aria-hidden="true" />
                    Pink: {faceName(pink)}
                    {side?.by === "choice"
                      ? ", whose nodes follow the blue face by your choice."
                      : side?.by === "run"
                        ? ", whose nodes followed the blue face in the last run."
                        : "."}{" "}
                    The two faces lie on each other: hide one of the bodies to see the other's face.
                  </span>
                )}
                {isTied && (side?.by === "choice" || advanced) && (
                  <span className="field-hint bond-side" role="note" aria-label={`Side of the bond ${name}`}>
                    {side?.by === "choice"
                      ? `${capital(faceName(side.face))} follows ${faceName(side.face === row.faces[0] ? row.faces[1] : row.faces[0])}, by your choice.`
                      : side?.by === "run" && lastRun !== null
                        ? `Automatic: the face with the finer mesh follows. In ${runName(lastRun.run)} that was ${faceName(side.face)}.`
                        : "Automatic: the face with the finer mesh follows, which the run decides on its mesh."}
                  </span>
                )}
                {nodes !== undefined && lastRun !== null && (
                  <span className="field-hint bond-run">
                    {runName(lastRun.run)}: {faceName(nodes.slave)} followed; {nodes.tied} of {nodes.nodes}{" "}
                    {nodes.nodes === 1 ? "node" : "nodes"} tied
                    {nodes.held > 0 ? `, ${nodes.held} held by supports` : ""}
                    {nodes.shared > 0 ? `, ${nodes.shared} tied by another bond` : ""}
                    {nodes.unmatched > 0 ? `, ${nodes.unmatched} unmatched` : ""}.
                  </span>
                )}
                {warning !== null && (
                  <p className="bond-warning" role="note" aria-label={`Warning for the bond ${name}`}>
                    <strong>Warning:</strong> {warning}
                  </p>
                )}
                {coarser !== null && lastRun !== null && (
                  <p className="bond-warning" role="note" aria-label={`Warning for the side of the bond ${name}`}>
                    <strong>Warning:</strong> In {runName(lastRun.run)}, {coarser}
                  </p>
                )}
                {twiceFace !== undefined && (
                  <p className="bond-error" role="note" aria-label={`Error for the bond ${name}`}>
                    <strong>Error:</strong> {capital(faceName(twiceFace))} is set to follow here and in {others.join(", ")}. A face
                    may follow one face only, since each of its nodes can be tied once, so the run will not start. Swap the sides
                    of one of these bonds, set it back to Automatic, or remove it.
                  </p>
                )}
                <span className="bond-actions">
                  {row.status === "detected" && (
                    <button type="button" aria-label={`Accept the bond ${name}`} onClick={() => review([row.key], "accepted")}>
                      Accept
                    </button>
                  )}
                  {row.status !== "removed" ? (
                    <button type="button" aria-label={`Remove the bond ${name}`} onClick={() => review([row.key], "removed")}>
                      Remove
                    </button>
                  ) : (
                    <button type="button" aria-label={`Restore the bond ${name}`} onClick={() => review([row.key], "accepted")}>
                      Restore
                    </button>
                  )}
                  {isTied && advanced && (
                    <button type="button" aria-label={`Swap the sides of the bond ${name}`} onClick={() => swap([row])}>
                      Swap sides
                    </button>
                  )}
                  {isTied && row.slave !== null && (
                    <button
                      type="button"
                      aria-label={`Let the finer mesh choose the side of the bond ${name}`}
                      onClick={() => automatic(row)}
                    >
                      Automatic
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {[...twice].map(([face, pairs]) => (
        <p key={face} className="bond-warning" role="note" aria-label={`Warning for ${faceName(face)}`}>
          <strong>Warning:</strong> In {lastRun === null ? "the last run" : runName(lastRun.run)}, {faceName(face)} followed the
          other face in {pairs.length} bonds ({pairs.map((k) => nameOfKey.get(k) ?? k).join(", ")}). A node can follow one face
          only, so where those faces meet its nodes were tied by the first bond alone. Check the counts above; remove one of the
          bonds if the bodies should not all be joined there.
        </p>
      ))}
      {rows.length > 0 && (
        <fieldset className="field-actions bond-bulk" aria-label="Bulk edit">
          <label className="bond-select-all">
            <input
              type="checkbox"
              checked={chosen.length === rows.length}
              ref={(input) => {
                if (input !== null) input.indeterminate = chosen.length > 0 && chosen.length < rows.length;
              }}
              onChange={(event) => setTicked(event.target.checked ? new Set(keys) : new Set())}
            />{" "}
            Select all
          </label>
          {chosen.length > 0 && (
            <>
              <button type="button" onClick={() => review(chosen, "accepted")}>
                Accept {chosen.length} selected
              </button>
              <button type="button" onClick={() => review(chosen, "removed")}>
                Remove {chosen.length} selected
              </button>
              {advanced && (
                <button type="button" disabled={chosenTied.length === 0} onClick={() => swap(chosenTied)}>
                  Swap sides of {chosenTied.length} selected
                </button>
              )}
            </>
          )}
          {chosen.length === 0 && detected.length > 1 && (
            <button type="button" onClick={() => review(detected, "accepted")}>
              Accept all {detected.length} detected bonds
            </button>
          )}
          <button type="button" onClick={() => onShow(tied)} disabled={tied.length === 0}>
            Show every tied bond
          </button>
        </fieldset>
      )}
      {redetect !== null && topology.bodies.length > 1 && (
        <RedetectGroup
          key={`${tolerance}`}
          spec={spec}
          topology={topology}
          tolerance={tolerance}
          advanced={advanced}
          redetect={redetect}
        />
      )}
    </section>
  );
}

/**
 * Re-detect (SPEC 7.1 UX items 1 and 2): Advanced mode gives the tolerance (the L2 slider of 7.1,
 * a length field here); Simple mode finds the bonds again at the tolerance they were found at.
 */
function RedetectGroup({
  spec,
  topology,
  tolerance,
  advanced,
  redetect,
}: {
  spec: SimulationSpec;
  topology: Topology;
  tolerance: number | null;
  advanced: boolean;
  redetect: Redetect;
}) {
  const unit = useSystemUnit("length");
  const units = useSizeUnits();
  const start = tolerance ?? 0.0001;
  const [asked, setAsked] = useState<Quantity | null>(() => lengthQuantity(start, unit));
  const metres = advanced ? (asked === null ? null : toSi(asked.value, asked.unit, "length")) : start;
  const problem = toleranceProblem(metres, topology, units.length);
  const quantity = advanced ? asked : lengthQuantity(start, unit);
  const words = metres === null ? "" : units.length(metres);
  return (
    <fieldset className="bond-redetect" aria-label="Re-detect">
      <legend>Re-detect</legend>
      {advanced ? (
        <QuantityField
          help="bonds"
          label="Detection tolerance"
          kind="length"
          positive
          value={asked}
          hint={`How far apart two faces of different bodies may be and still be bonded; under ${units.length(0.01 * topology.size)}, 1% of the model's size. The deck ties each pair within it.`}
          onChange={setAsked}
        />
      ) : (
        <p className="field-hint">
          Finds the bonds again within {units.length(start)}. Advanced mode chooses the tolerance.
        </p>
      )}
      <p className="field-hint">
        A pair found again keeps its review, a new pair is detected and a pair no longer found leaves the list. The preparation
        and its faces do not change.
      </p>
      {advanced && asked !== null && problem !== null && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="field-actions">
        <button
          type="button"
          disabled={problem !== null || quantity === null || redetect.busy}
          onClick={() => {
            if (quantity !== null) void redetect.ask(quantity, words, specBonds(spec, topology));
          }}
        >
          {redetect.running ? "Re-detecting…" : "Re-detect"}
        </button>
      </div>
      <MachineStartNote wait={redetect.running ? (redetect.answer?.wait ?? null) : null} />
      {redetect.running && (
        <p className="field-hint" role="status">
          Finding the bonds within {words}
          {redetect.answer?.wait?.status === "queued" ? ": waiting for the solver host." : "…"}
        </p>
      )}
      {redetect.problem !== undefined && (
        <p className="form-problem" role="alert">
          {redetect.problem}
        </p>
      )}
      {redetect.outcome !== undefined && (
        <p className="field-hint" role="status" aria-label="Re-detect found">
          {redetect.outcome}
        </p>
      )}
    </fieldset>
  );
}
