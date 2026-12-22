// SPDX-License-Identifier: AGPL-3.0-or-later
// The simulation's runs (M15.3, ADR-136): each run with its state, the mesh it was solved on, what
// it changed from the run before it and its largest values. Selecting one opens its panel.
// Numbers only: no verdict is drawn from them (CLAUDE.md).

import type { RunView } from "@clearfea/spec";
import { Fragment } from "react";
import type { ResultUnits } from "./displayUnits";
import { meshName, runChanges, runMaxima } from "./runChanges";
import { utc } from "./RunPanel";
import { EmptyState } from "../ui/EmptyState";
import { Play } from "lucide-react";

const STATES: Record<RunView["status"], string> = {
  solving: "solving",
  succeeded: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
  stopped: "stopped at its limit",
};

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
    <section className="setup-panel" aria-label="Runs">
      <h2 className="pane-title">Runs</h2>
      {runs.length === 0 ? (
        <EmptyState icon={Play} title="No run yet." compact>
          Press Run under Solver in the tree to solve the simulation. Each run is listed here with the setup it solved.
        </EmptyState>
      ) : (
        <p className="field-hint">
          Each run keeps the setup it solved. Change anything and run again from Solver to compare.
        </p>
      )}
      <button type="button" onClick={onControl}>
        Solver
      </button>
      <ol className="run-list">
        {runs.map((run, k) => {
          const previous = runs[k + 1];
          const changes = previous === undefined ? null : runChanges(previous, run, preparation);
          const maxima = runMaxima(run, units);
          return (
            <li key={run.id} className="run-list-item">
              <button type="button" className="link-button" onClick={() => onOpen(run.id)}>
                {runName(run)}
              </button>{" "}
              <span className="field-hint">
                {STATES[run.status]}, {utc(run.createdAt)}; {meshName(run.spec)},{" "}
                {(run.mesh.elementCount ?? 0).toLocaleString("en-US")} elements
              </span>
              {maxima.length > 0 && (
                <dl className="geometry-facts" aria-label={`${runName(run)} largest values`}>
                  {maxima.map((m) => (
                    <Fragment key={m.label}>
                      <dt>{m.label}</dt>
                      <dd>{m.value}</dd>
                    </Fragment>
                  ))}
                </dl>
              )}
              {changes !== null && (
                <ul className="run-changes" aria-label={`${runName(run)} changes`}>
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
      {oldest !== undefined && oldest.number !== undefined && oldest.number > 1 && (
        <p className="field-hint">The {runs.length} latest runs are listed.</p>
      )}
    </section>
  );
}
