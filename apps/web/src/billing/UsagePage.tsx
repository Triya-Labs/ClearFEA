// SPDX-License-Identifier: AGPL-3.0-or-later
// The Usage page (M18.4, SPEC 15.4, ADR-169; the wallet page of M8.1 before it): the solver time
// the user's work used, in whole seconds, and every mesh and solve job with its lane, its seconds
// and, when nothing was counted, why. The table downloads as CSV. Drawn over the workbench, which
// stays as it was; storage (M8.6, ADR-086) is shown under it. The profile page (M15.4) shows the
// same body.

import type { UsageJob, UsageLane, UsageView } from "@clearfea/spec";
import { useCallback, useEffect, useState } from "react";
import { fetchUsage } from "../api/usage";
import { useTabTitle } from "../layout/tabTitle";
import { saveBlob } from "../saveBlob";
import { StorageSection } from "./StorageSection";
import { Loading } from "../ui/Loading";
import { EmptyState } from "../ui/EmptyState";
import { Button, HelpMark } from "../ui";
import "../home/screens.css";
import { Timer } from "lucide-react";

type UsageState = { kind: "loading" } | { kind: "loaded"; usage: UsageView } | { kind: "problem"; problem: string };

export function UsagePage({ onClose, onSignedOut }: { onClose: () => void; onSignedOut: (notice?: string) => void }) {
  const [refreshed, setRefreshed] = useState(0);
  useTabTitle("Usage", "sheet");
  return (
    <section className="pane sheet-page screen-sheet usage-page" aria-label="Usage">
      <header className="sheet-header">
        <h2 className="sheet-title">Usage</h2>
        <Button onClick={() => setRefreshed((n) => n + 1)}>Refresh</Button>
        <Button onClick={onClose}>Close</Button>
      </header>
      <UsageBody refresh={refreshed} onSignedOut={onSignedOut} />
    </section>
  );
}

/** The solver time used, every mesh and solve job, and storage; the profile page shows them too. */
export function UsageBody({ refresh, onSignedOut }: { refresh: number; onSignedOut: (notice?: string) => void }) {
  const [state, setState] = useState<UsageState>({ kind: "loading" });

  const load = useCallback(async () => {
    setState((was) => (was.kind === "loaded" ? was : { kind: "loading" }));
    const result = await fetchUsage();
    if (result.kind === "signedOut") onSignedOut(result.problem);
    else if (result.kind === "error") setState({ kind: "problem", problem: result.problem });
    else setState({ kind: "loaded", usage: result.value });
  }, [onSignedOut]);

  useEffect(() => {
    void refresh;
    void load();
  }, [load, refresh]);

  return (
    <>
      {state.kind === "loading" && <Loading label="Loading usage…" />}
      {state.kind === "problem" && (
        <p className="form-problem" role="alert">
          {state.problem}
        </p>
      )}
      {state.kind === "loaded" && <UsageContent usage={state.usage} />}
      <StorageSection refresh={refresh} onSignedOut={onSignedOut} />
    </>
  );
}

function UsageContent({ usage }: { usage: UsageView }) {
  const runs = usage.jobs.filter((job) => job.type === "solve").length;
  const meshes = usage.jobs.length - runs;
  return (
    <section className="screen-card sheet-card" aria-labelledby="usage-solver-time">
      <h3 className="screen-card-title" id="usage-solver-time">
        <Timer size={16} aria-hidden="true" />
        Solver time
        <HelpMark
          label="Solver time"
          text={
            <span data-testid="usage-note">
              Solver time is counted in whole seconds, per started second, while a mesh or solve job holds its slot on the
              solver. Importing a STEP file and reusing a mesh count nothing, and a job that stops because of a fault in
              ClearFEA is not counted. ClearFEA itself never refuses work for the time it has used.
            </span>
          }
        />
      </h3>
      <dl className="sheet-totals screen-figures">
        <div>
          <dt>Solver time used</dt>
          <dd className="sheet-figure" data-testid="usage-used">
            {seconds(usage.usedSeconds)}
          </dd>
        </div>
        <div>
          <dt>Runs</dt>
          <dd>{runs.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Meshes</dt>
          <dd>{meshes.toLocaleString("en-US")}</dd>
        </div>
      </dl>
      {usage.jobs.length === 0 ? (
        <EmptyState icon={Timer} title="No runs or meshes yet." compact>
          Each mesh you generate and each run you solve is listed here with the solver time it used.
        </EmptyState>
      ) : (
        <>
          <div className="sheet-actions">
            <Button onClick={() => saveBlob(usageCsv(usage), "clearfea-usage.csv")}>Download CSV</Button>
          </div>
          <table className="screen-table" aria-label="Runs and meshes">
            <thead>
              <tr>
                <th>Queued (UTC)</th>
                <th>What</th>
                <th>Lane</th>
                <th className="sheet-number">Solver time</th>
                <th>Not counted because</th>
              </tr>
            </thead>
            <tbody>
              {usage.jobs.map((job) => (
                <tr key={job.id}>
                  <td>{utc(job.queuedAt)}</td>
                  <td>{what(job)}</td>
                  <td>{LANES[job.lane]}</td>
                  <td className="sheet-number">{seconds(job.seconds)}</td>
                  <td>{job.notCounted === null ? "" : NOT_COUNTED[job.notCounted]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

const LANES: Record<UsageLane, string> = { quick: "Quick", standard: "Standard", light: "Light" };

/** Why a job counted nothing, in a few words (ADR-169). */
export const NOT_COUNTED: Record<NonNullable<UsageJob["notCounted"]>, string> = {
  in_progress: "still waiting or running",
  platform_fault: "a fault in ClearFEA stopped it",
  cancelled_before_start: "cancelled before the solver started",
  returned: "the time was given back",
  zero: "it used less than a second",
  not_measured: "made before metering",
};

const STATUS: Record<UsageJob["status"], string> = {
  queued: "waiting",
  claimed: "starting",
  running: "running",
  succeeded: "done",
  failed: "failed",
  cancelled: "cancelled",
  stopped_at_limit: "stopped at its limit",
};

/** What a job did, in a few words. */
function what(job: UsageJob): string {
  if (job.run !== null) return `Run of “${job.run.simulationName}” (${STATUS[job.status]})`;
  if (job.mesh !== null) {
    const elements = job.mesh.elements === null ? "" : `, ${job.mesh.elements.toLocaleString("en-US")} elements`;
    return `Mesh of ${job.mesh.geometryName} (${STATUS[job.status]}${elements})`;
  }
  return `${job.type === "solve" ? "Run" : "Mesh"} (${STATUS[job.status]})`;
}

function seconds(value: number): string {
  return `${value.toLocaleString("en-US")} s`;
}

/** An API timestamp as a fixed, unambiguous UTC time, as the run record writes it. */
function utc(timestamp: string): string {
  return timestamp.slice(0, 19).replace("T", " ");
}

/** One CSV field, quoted when it holds a comma, quote or line break (RFC 4180). */
function field(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The Usage page's table as CSV: one row per job, seconds as whole numbers. */
export function usageCsv(usage: UsageView): Blob {
  const header = [
    "queued_at",
    "finished_at",
    "type",
    "lane",
    "status",
    "what",
    "measured_seconds",
    "counted_seconds",
    "not_counted",
  ];
  const rows = usage.jobs.map((job) =>
    [
      job.queuedAt,
      job.finishedAt,
      job.type,
      job.lane,
      job.status,
      job.run?.simulationName ?? job.mesh?.geometryName ?? null,
      job.measuredSeconds,
      job.seconds,
      job.notCounted,
    ]
      .map(field)
      .join(","),
  );
  return new Blob([`${[header.join(","), ...rows].join("\r\n")}\r\n`], { type: "text/csv" });
}
