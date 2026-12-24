// SPDX-License-Identifier: AGPL-3.0-or-later
// The estimate card of SPEC 4.6 (M20.11, ADR-242; ADR-210 reading 11). Before Generate: the
// element and node range from the mesh settings and the preparation's bodies, the degrees of
// freedom, the memory band, the time band and the solver time expected; the mesh job's own time
// from the estimator's mesh job laws (M23.3b, ADR-381), and whether a run on the mesh would be too
// large for this server, with the coarser mesh that fits (M24.39, ADR-412). Before Run: the same from
// the mesh's own counts, as the API estimates them. After a run: the estimate against what the
// run used (SPEC 15.3). The lane line, and the refusal over the standard lane, arrive with M23.2.

import { actualRatio, type CoarserMesh, type CountRange, dofsPerNode, type ElementOrder, type RunEstimate, type RunView } from "@clearfea/spec";
import { duration, memory } from "../billing/estimate";
import { Lines } from "../geometry/parts";
import { developerView } from "../layout/developer";
import { Button, Group, Notice, ReadRow } from "../ui";
import { coarserName, type RoomJudgement } from "./meshRoom";
import type { BeforeGenerate } from "./useEstimate";

const count = (n: number) => n.toLocaleString("en-US");

/** A count range in words: "21,000 to 38,000", or one figure when both ends round alike. */
export function countRange(range: CountRange): string {
  return range.low === range.high ? `about ${count(range.low)}` : `${count(range.low)} to ${count(range.high)}`;
}

/** A band written with `write`: "about 4 s to 9 s", or "about 4 s" when both ends read alike. */
export function band(range: CountRange, write: (n: number) => string): string {
  const low = write(range.low);
  const high = write(range.high);
  return low === high ? `about ${low}` : `about ${low} to ${high}`;
}

const ORDER_WORDS: Record<ElementOrder, string> = { 1: "4-node", 2: "second-order" };

/** Where the range before Generate comes from, in one line. */
function rangeSource(estimate: BeforeGenerate): string {
  const swept =
    estimate.swept === 0
      ? ""
      : ` ${estimate.swept === 1 ? "One body is" : `${estimate.swept} bodies are`} counted as swept into hexahedra, whose range is wider and holds about 9 in 10; a body that gets tetrahedra instead has more elements, often many times more.`;
  const older = estimate.gapsKnown
    ? ""
    : " The narrow gaps of this geometry are not known, so the range is less certain; if it was imported before ClearFEA looked for them, upload the file again for a closer one.";
  return (
    "Estimated from the bodies' volumes, their faces' areas and curvature, the thin walls and narrow slots beside them and the sizes of the settings, " +
    `by a formula fitted on meshes of ClearFEA's test parts and of public models of machined parts; about 95 in 100 of the first are inside the range, and about 8 in 10 of the second.${older}${swept}`
  );
}

/** That a run on a mesh is, or may be, too large for this server, and a button for the coarser mesh that fits (M24.39). */
export function RoomNotice({ judgement, onUse }: { judgement: RoomJudgement; onUse?: (coarser: CoarserMesh) => void }) {
  const { coarser } = judgement;
  return (
    <Notice
      kind="warn"
      role="note"
      label="Size for a run"
      actionBelow
      action={
        coarser !== null &&
        onUse !== undefined && (
          <Button kind="quiet" onClick={() => onUse(coarser)}>
            Use {coarserName(coarser)}
          </Button>
        )
      }
    >
      {judgement.words}
    </Notice>
  );
}

/**
 * The card before Generate. `mesh` is the mesh made with these settings, when there is one, so
 * the range can be read against it. `roomElsewhere`: the caller shows whether a run would fit where
 * it is likely not to, beside its own button.
 */
export function GenerateEstimate({
  estimate,
  mesh = null,
  roomElsewhere = false,
}: {
  estimate: BeforeGenerate;
  mesh?: { elements: number; nodes: number } | null;
  roomElsewhere?: boolean;
}) {
  const { size, bands, problem } = estimate;
  // Once the mesh is made its own count says whether the solver takes it.
  const room = mesh === null && (!roomElsewhere || estimate.room?.level === "may") ? estimate.room : null;
  return (
    <section className="prepare-contents" aria-label="Estimate before the mesh is made" data-testid="estimate-before-generate">
      <Group
        title="Estimate"
        defaultOpen={false}
        help="estimate"
        hint={
          <>
            {rangeSource(estimate)}
            {estimate.notCounted.length > 0 && <> Not counted: {estimate.notCounted.join(" and ")}; they add elements.</>}
            {(size.extrapolated || bands?.extrapolated || estimate.meshing.extrapolated) && (
              <> The mesh is larger than any the estimate was measured on, so the range is less certain.</>
            )}
          </>
        }
      >
        <ReadRow name="Elements" figures>
          <span data-testid="estimate-elements">
            {countRange(size.elements)} {ORDER_WORDS[estimate.order]}
            {mesh !== null && <span className="ui-row-muted"> · this mesh: {count(mesh.elements)}</span>}
          </span>
        </ReadRow>
        <ReadRow name="Nodes" figures>
          <span data-testid="estimate-nodes">
            {countRange(size.nodes)}
            {mesh !== null && <span className="ui-row-muted"> · this mesh: {count(mesh.nodes)}</span>}
          </span>
        </ReadRow>
        <ReadRow name="Degrees of freedom" figures>
          {countRange(estimate.dofs)}
        </ReadRow>
        {bands !== null && (
          <ReadRow name="Solver memory" figures>
            {band(bands.memoryBytes, memory)} at its peak
          </ReadRow>
        )}
        <ReadRow name="Time" figures>
          <span data-testid="estimate-time">
            meshing {band(estimate.meshing.seconds, duration)}
            {bands !== null && <>; solving {band(bands.seconds, duration)}</>}
          </span>
        </ReadRow>
        {bands !== null && (
          <ReadRow name="Solver time" figures>
            <span data-testid="estimate-solver-time">{band(bands.seconds, duration)}</span>
          </ReadRow>
        )}
      </Group>
      {/* What the estimate warns of stays in view while the figures are folded. */}
      {(problem !== null || room !== null) && (
        <Lines>
          {problem !== null && (
            <Notice kind="warn" role="note">
              {problem}
            </Notice>
          )}
          {room !== null && <RoomNotice judgement={room} />}
        </Lines>
      )}
    </section>
  );
}

/**
 * The figures before Run, from the mesh's own counts (ADR-049): the API's estimate, with the
 * degrees of freedom beside it, as rows of the Solver panel since M25.6 (ADR-348 item 2). The
 * mesh's elements are on its Mesh row and its nodes in the estimate's own text; "at its peak" and
 * the solving time are behind the rows' ? marks.
 */
export function RunEstimateFacts({ estimate }: { estimate: RunEstimate }) {
  const dofs = estimate.nodes * dofsPerNode(estimate.analysis ?? "linear_static");
  return (
    <div className="solve-contents" data-testid="estimate-before-run">
      <ReadRow name="Degrees of freedom" figures>
        {count(dofs)}
      </ReadRow>
      <ReadRow name="Solver memory" figures hint={`About ${memory(estimate.memoryBytes)} at its peak.`}>
        about {memory(estimate.memoryBytes)}
      </ReadRow>
      <ReadRow name="Solve time" figures hint={`About ${duration(estimate.seconds)} solving, which counts as solver time used.`}>
        <span data-testid="estimate-solver-time">about {duration(estimate.seconds)}</span>
      </ReadRow>
    </div>
  );
}

/** A ratio of actual to estimate as people read it: "1.3 ×". */
function ratioText(ratio: number | null): string {
  return ratio === null ? "–" : `${ratio} ×`;
}

/**
 * Estimate against actual on a finished run (SPEC 4.6, 15.3): the solver time and peak memory
 * estimated when it started beside what it used, and the ratio of the two. Both are stored for
 * the estimator's telemetry (17.8): the estimate on the run, what it used on its job.
 */
export function ActualAgainstEstimate({
  run,
  developer = developerView(),
}: {
  run: Pick<RunView, "estimate" | "usage" | "status">;
  /** Whether the estimator's version is said: for developers only (ADR-348 item 12; M25.6). */
  developer?: boolean;
}) {
  const { estimate, usage } = run;
  if (estimate === null || usage === null) return null;
  const peak = usage.peakMemoryBytes ?? null;
  // A run that did not finish (failed, cancelled, stopped at its stop limit) used only part of
  // what the estimate was for: its ratio would read as an error of the estimator.
  const finished = run.status === "succeeded";
  const timeRatio = finished ? actualRatio(usage.seconds, estimate.seconds) : null;
  const memoryRatio = finished ? actualRatio(peak, estimate.memoryBytes) : null;
  return (
    <section aria-label="Estimate against actual" data-testid="estimate-against-actual">
      <h3 className="pane-subtitle">Estimate against actual</h3>
      <table className="estimate-actual">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">Estimated</th>
            <th scope="col">Used</th>
            <th scope="col">Actual ÷ estimate</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Solver time</th>
            <td>{duration(estimate.seconds)}</td>
            <td>{`${count(usage.seconds)} s`}</td>
            <td data-testid="time-ratio">{ratioText(timeRatio)}</td>
          </tr>
          <tr>
            <th scope="row">Peak memory</th>
            <td>{memory(estimate.memoryBytes)}</td>
            <td>{peak === null ? "not measured" : memory(peak)}</td>
            <td data-testid="memory-ratio">{ratioText(memoryRatio)}</td>
          </tr>
        </tbody>
      </table>
      <p className="field-hint">
        Estimated for the mesh's {count(estimate.nodes)} nodes
        {developer ? ` by estimator version ${estimate.estimator}` : ""}. Both figures are kept with the run for refitting
        the estimator.
      </p>
      {!finished && (
        <p className="field-hint" data-testid="estimate-not-finished">
          The run ended before the solver finished, so what it used is not set against the estimate.
        </p>
      )}
    </section>
  );
}
