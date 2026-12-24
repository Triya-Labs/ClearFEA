// SPDX-License-Identifier: AGPL-3.0-or-later
// The simulation's runs (M15.3, ADR-136): each run with its state, the mesh it was solved on, what
// it changed from the run before it and its largest values. Selecting one opens its panel. A card
// drawn from the shared controls since M22.20, its text behind the ? mark and Solver at its foot.
// Numbers only: no verdict is drawn from them (CLAUDE.md).

import type { RunView } from "@clearfea/spec";
import { Play } from "lucide-react";
import { Button, FloatingCard, PaneFoot, ReadRow } from "../ui";
import { EmptyState } from "../ui/EmptyState";
import { localTime } from "../units/time";
import type { ResultUnits } from "./displayUnits";
import { meshName, runChanges, runMaxima } from "./runChanges";
import { runStatus } from "./spec";
import "./results.css";

const STATES: Record<RunView["status"], string> = {
  solving: "solving",
  succeeded: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
  stopped: "stopped at its limit",
};

/** As many runs as the API lists (`listRuns` of `apps/api/src/db/runs.ts`): a full list may leave earlier ones out. */
const LISTED_AT_MOST = 20;

/** A run's name in the tree and the list: "Run n". */
export function runName(run: RunView): string {
  return run.number === undefined ? "Run" : `Run ${run.number}`;
}

export function RunsPanel({
  runs,
  units,
  preparation,
  onOpen,
  onControl,
}: {
  /** The simulation's listed runs, newest first. */
  runs: readonly RunView[];
  units: ResultUnits;
  /** What the workbench calls a preparation of the geometry, by its id; undefined for one it does not hold. */
  preparation: (id: string) => string | undefined;
  onOpen: (runId: string) => void;
  /** Opens the simulation control, to run again. */
  onControl: () => void;
}) {
  const oldest = runs.at(-1);
  return (
    <FloatingCard
      className="runs-card"
      title="Runs"
      icon={<Play size={16} />}
      names="wrap"
      hint={runs.length === 0 ? undefined : "Each run keeps the setup it solved. Change anything and run again from Solver to compare."}
      foot={
        <PaneFoot>
          <Button kind="main" onClick={onControl}>
            Solver
          </Button>
        </PaneFoot>
      }
    >
      {runs.length === 0 ? (
        <EmptyState icon={Play} title="No run yet." compact>
          Press Run under Solver in the tree to solve the simulation. Each run is listed here with the setup it solved.
        </EmptyState>
      ) : (
        <ol className="runs-list">
          {runs.map((run, k) => {
            const previous = runs[k + 1];
            const changes = previous === undefined ? null : runChanges(previous, run, preparation);
            const maxima = runMaxima(run, units);
            return (
              <li key={run.id} className="runs-item">
                <div className="runs-item-head">
                  <Button kind="quiet" onClick={() => onOpen(run.id)}>
                    {runName(run)}
                  </Button>
                  <span className="runs-item-state">
                    <span className={`mark mark-${runStatus(run).mark}`} aria-hidden="true" />
                    {STATES[run.status]}
                  </span>
                </div>
                <p className="runs-item-text">
                  {localTime(run.createdAt)}; {meshName(run.spec)}, {(run.mesh.elementCount ?? 0).toLocaleString("en-US")} elements
                </p>
                {maxima.length > 0 && (
                  // biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a frame; the values are named so that a reader, and a test, finds a run's.
                  <div role="group" aria-label={`${runName(run)} largest values`}>
                    {maxima.map((m) => (
                      <ReadRow key={m.label} name={m.label} figures>
                        {m.value}
                      </ReadRow>
                    ))}
                  </div>
                )}
                {changes !== null && (
                  <ul className="runs-item-text runs-changes" aria-label={`${runName(run)} changes`}>
                    {changes.length === 0 ? (
                      <li>Same setup as {runName(previous as RunView)}.</li>
                    ) : (
                      changes.map((line) => <li key={line}>{line}</li>)
                    )}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {runs.length >= LISTED_AT_MOST && oldest?.number !== undefined && oldest.number > 1 && (
        <p className="runs-note">The {runs.length} latest runs are listed.</p>
      )}
    </FloatingCard>
  );
}
