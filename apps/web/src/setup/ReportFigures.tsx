// SPDX-License-Identifier: AGPL-3.0-or-later
// The Figures and Word and PDF report parts of the Report panel. Figures (M7.2, ADR-011): draws the
// report's figures for the latest solved run (one per support and load, one per view picked, one of the
// classification lines on the model) from the saved report options, stores them on the run, and shows what is stored. Word and PDF report
// (M7.3, ADR-077; M7.4, ADR-078): draws the figures again, so they follow the saved options, then
// asks the worker to make the report and offers its Word file and PDF for download once made.
// With the linearisation section on (M21.1, ADR-286), the simulation's classification lines are
// read on the run in the browser and sent with the request, and their graphs stored as figures.
// Since M25.9 (ADR-348 items 2 and 7) the parts are handed to the Report panel, which sets them
// in its groups and puts Make the report, the panel's one main button, in its foot; where the
// options pick no saved view the figures include a plot of each main quantity of the run.
// Since M22.26 (ADR-408) the report's state opens the panel: the run it is made of, whether the
// setup has changed since that run, each step while it is made, and the two files once it is,
// brought into view when Make the report is pressed and when the report is ready.

import type {
  ClassificationLine,
  CoordinateSystem,
  JobWait,
  ReportFigure,
  ReportOptions,
  ReportRequest,
  RunReport,
  RunView,
  SavedView,
} from "@clearfea/spec";
import { Download } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { clearFigures, figurePath, listFigures } from "../api/figures";
import { fetchRunReport, followRunReport, makeRunReport, reportFilePath } from "../api/reports";
import { MachineStartNote } from "../jobs/MachineStartNote";
import { usePolling, waitChanged } from "../jobs/usePolling";
import { captureFigures, planFigures } from "../report/figures";
import { reportLines } from "../report/lines";
import { resultUnits } from "./displayUnits";
import { runName } from "./RunsPanel";
import { Button, Notice, PropertyRow, ReadRow, RowText } from "../ui";
import { localTime, localTimeExact } from "../units/time";
import { Loading } from "../ui/Loading";

type Stored = { kind: "loading" } | { kind: "failed"; problem: string } | { kind: "ok"; figures: ReportFigure[] };

type Capture =
  | { kind: "idle" }
  | { kind: "drawing"; done: number; total: number }
  | { kind: "done"; count: number; problems: string[] }
  | { kind: "failed"; problem: string };

/** Reading the classification lines for the report. */
type Linearising = { kind: "idle" } | { kind: "reading"; count: number } | { kind: "done"; count: number; problems: string[] };

/** The setup's classification lines and the coordinate systems their frames may name. */
export type ReportSetupLines = { lines: readonly ClassificationLine[]; systems: readonly CoordinateSystem[] };

const NO_LINES: ReportSetupLines = { lines: [], systems: [] };

type Report = { kind: "loading" } | { kind: "failed"; problem: string } | { kind: "ok"; report: RunReport | null };

function megabytes(bytes: number): string {
  return bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} kB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

const FIGURES_HINT =
  "One figure for each support and load, and one for each view picked above or, with none picked, one for each main result, drawn from the run the report is made of as the viewer shows it. With classification lines, one more shows where they are.";

/** Why a run that is shown has no report to make, and what to do about it. */
function unsolvedWords(run: RunView): string {
  const name = runName(run);
  if (run.status === "solving") return `${name} is still solving. Its report can be made once it has finished.`;
  return `${name} ended without results, and a report is made of a solved run. Open one from Runs in the tree, or run the simulation again.`;
}

/** Whether the person is typing, when a scroll would take the field from under them. */
const typing = () => document.activeElement?.matches("input:not([type=checkbox]), textarea, select") === true;

/** The parts of the Report panel that draw the figures and make the report. */
export type ReportMaking = {
  /** The Figures group: what is drawn, the button to draw it again, and what is stored. */
  figures: ReactNode;
  /** The run the report is made of, and where the report is: being made, failed, or made, with its
   * Word file and PDF. */
  report: ReactNode;
  /** Make the report, the panel's main button. */
  make: ReactNode;
  /** Makes the report from the options as they are saved when it is called; null while no report can
   * be made. */
  start: (() => void) | null;
};

export function useReportMaking({
  run,
  geometryId,
  options,
  views,
  unsaved,
  lines = NO_LINES,
  place,
  changed,
  onSignedOut,
}: {
  /** The simulation's run that is shown, its latest unless another was opened; the report is made
   * of it once it has succeeded. */
  run: RunView | null;
  geometryId: string | null;
  /** The saved report options, which decide the figures; null while they load. */
  options: ReportOptions | null;
  /** The simulation's saved views, or null while they load. */
  views: SavedView[] | null;
  /** Whether the options shown differ from the saved ones. */
  unsaved: boolean;
  /** The saved setup's classification lines, read on the run when the report prints them. */
  lines?: ReportSetupLines;
  /** Where the panel draws the report's state, brought into view as it changes (M22.26). */
  place: RefObject<HTMLElement | null>;
  /** The note that the setup has changed since the run, where it has. */
  changed?: ReactNode;
  onSignedOut: (problem: string) => void;
}): ReportMaking {
  const solved = run?.status === "succeeded" ? run : null;
  const runId = solved?.id ?? null;
  const [stored, setStored] = useState<Stored>({ kind: "loading" });
  const [capture, setCapture] = useState<Capture>({ kind: "idle" });
  const [report, setReport] = useState<Report>({ kind: "loading" });
  const [asking, setAsking] = useState(false);
  /** Whether the figures were last drawn for the report, or by the Figures group's own button. */
  const [forReport, setForReport] = useState(false);
  const [wait, setWait] = useState<JobWait | null>(null);
  const [linearising, setLinearising] = useState<Linearising>({ kind: "idle" });
  // The run whose report was asked for here and is not made yet: when it is, its files come into view.
  const awaited = useRef<string | null>(null);
  const show = () => place.current?.scrollIntoView?.({ block: "nearest" });

  useEffect(() => {
    if (runId === null) return;
    let current = true;
    setStored({ kind: "loading" });
    setCapture({ kind: "idle" });
    setReport({ kind: "loading" });
    setLinearising({ kind: "idle" });
    listFigures(runId).then((result) => {
      if (!current) return;
      if (result.kind === "ok") return setStored({ kind: "ok", figures: result.value });
      if (result.kind === "signedOut") onSignedOut(result.problem);
      setStored({ kind: "failed", problem: `The figures could not be loaded: ${result.problem}` });
    });
    fetchRunReport(runId).then((result) => {
      if (!current) return;
      if (result.kind === "ok") return setReport({ kind: "ok", report: result.value });
      if (result.kind === "signedOut") onSignedOut(result.problem);
      setReport({ kind: "failed", problem: `The report could not be loaded: ${result.problem}` });
    });
    return () => {
      current = false;
    };
  }, [runId, onSignedOut]);

  // While a report is queued or being made, check on it until it is made or has failed, through
  // the shared polling hook (M11.2, ADR-112).
  const pendingReport =
    report.kind === "ok" && report.report !== null && ["queued", "making"].includes(report.report.status)
      ? report.report
      : null;
  const pending = pendingReport?.id ?? null;
  usePolling(pending === null || runId === null ? null : `${runId}/${pending}`, async (current) => {
    if (runId === null) return { changed: false };
    const result = await followRunReport(runId);
    if (!current()) return { changed: false };
    if (result.kind !== "ok") {
      if (result.kind === "signedOut") onSignedOut(result.problem);
      return { changed: false };
    }
    const { value: next, wait: nextWait } = result.value;
    const changed = next?.id !== pendingReport?.id || next?.status !== pendingReport?.status || waitChanged(wait, nextWait);
    setWait(nextWait);
    setReport({ kind: "ok", report: next });
    return { changed, retryAfter: nextWait?.retryAfter };
  });

  // Runs after the links or the failure are drawn, so that they are what comes into view.
  const ended = report.kind === "ok" && report.report !== null && pending === null ? report.report.id : null;
  useEffect(() => {
    if (ended === null || awaited.current !== ended) return;
    awaited.current = null;
    if (!typing()) place.current?.scrollIntoView?.({ block: "nearest" });
  }, [ended, place]);

  if (solved === null || geometryId === null || options === null) {
    return {
      figures: (
        <PropertyRow name="Figures" help="report" hint={FIGURES_HINT}>
          <RowText muted>None yet</RowText>
        </PropertyRow>
      ),
      report: (
        <p className="report-note">
          {run === null || solved !== null ? "Run the simulation to make the report. It is made from the latest solved run." : unsolvedWords(run)}
        </p>
      ),
      make: (
        <Button kind="main" disabled>
          Make the report
        </Button>
      ),
      start: null,
    };
  }
  const saved = options;

  const planned = views === null ? null : planFigures(solved, saved, views, lines.lines);
  const drawing = capture.kind === "drawing";

  /** Draws and stores the figures, for the report or by their own button; true when it got as far
   * as storing them. */
  async function draw(report: boolean): Promise<boolean> {
    if (solved === null || geometryId === null || planned === null) return false;
    setForReport(report);
    setCapture({ kind: "drawing", done: 0, total: planned.length });
    const outcome = await captureFigures({
      run: solved,
      geometryId,
      planned,
      // Legends in the report's own unit system (ADR-076), not the units the viewer shows.
      units: resultUnits(saved.unitSystem, {}),
      onProgress: (done, total) => setCapture({ kind: "drawing", done, total }),
    }).catch((error: unknown) => ({ kind: "error" as const, problem: error instanceof Error ? error.message : String(error) }));
    if (outcome.kind === "signedOut") {
      onSignedOut(outcome.problem);
      return false;
    }
    if (outcome.kind === "error") {
      setCapture({ kind: "failed", problem: `The figures were not drawn: ${outcome.problem}` });
      // Capturing starts by clearing the stored figures, so show what is left.
      const now = await listFigures(solved.id);
      if (now.kind === "ok") setStored({ kind: "ok", figures: now.value });
      return false;
    }
    setStored({ kind: "ok", figures: outcome.figures });
    setCapture({ kind: "done", count: outcome.figures.length, problems: outcome.problems });
    return true;
  }

  /** Reads the classification lines on the run and stores their graphs, for a report that prints
   * the linearisation section; null when it stopped (signed out), else the request's body. */
  async function linearise(position: number): Promise<ReportRequest | undefined | null> {
    if (solved === null || geometryId === null) return null;
    if (!saved.sections.includes("linearisation") || lines.lines.length === 0) return undefined;
    setLinearising({ kind: "reading", count: lines.lines.length });
    const outcome = await reportLines({
      run: solved,
      geometryId,
      lines: lines.lines,
      systems: lines.systems,
      units: resultUnits(saved.unitSystem, {}),
      position,
    });
    if (outcome.kind === "signedOut") {
      setLinearising({ kind: "idle" });
      onSignedOut(outcome.problem);
      return null;
    }
    setLinearising({ kind: "done", count: outcome.lines.length, problems: outcome.problems });
    if (outcome.figures.length > 0) {
      const ids = new Set(outcome.figures.map((f) => `${f.kind}/${f.item}`));
      setStored((now) =>
        now.kind === "ok" ? { kind: "ok", figures: [...now.figures.filter((f) => !ids.has(`${f.kind}/${f.item}`)), ...outcome.figures] } : now,
      );
    }
    return { lines: outcome.lines };
  }

  /** Draws the figures again, so they follow the saved options, reads the classification lines,
   * then asks for the report. */
  async function make() {
    if (solved === null) return;
    setAsking(true);
    // The steps are said where the files will be offered, which may be scrolled out of the panel.
    show();
    const plannedCount = planned?.length ?? 0;
    const drawn = plannedCount === 0 ? true : await draw(true);
    if (!drawn) return setAsking(false);
    // Drawing starts by clearing the stored figures; without figures to draw, the line graphs of
    // an earlier report are cleared here, so that a line not read now prints no old graph.
    if (plannedCount === 0 && saved.sections.includes("linearisation") && lines.lines.length > 0) {
      const cleared = await clearFigures(solved.id);
      if (cleared.kind === "signedOut") return onSignedOut(cleared.problem);
      if (cleared.kind === "ok") setStored({ kind: "ok", figures: cleared.value });
    }
    const request = await linearise(plannedCount);
    if (request === null) return setAsking(false);
    const result = await makeRunReport(solved.id, request);
    setAsking(false);
    if (result.kind === "ok") {
      awaited.current = result.value?.id ?? null;
      return setReport({ kind: "ok", report: result.value });
    }
    if (result.kind === "signedOut") return onSignedOut(result.problem);
    setReport({ kind: "failed", problem: `The report was not made: ${result.problem}` });
  }

  const latest = report.kind === "ok" ? report.report : null;
  const busy = asking || drawing || pending !== null;
  const drawnCount = stored.kind === "ok" ? stored.figures.length : 0;
  const drawingWords =
    capture.kind === "drawing" ? `Drawing figure ${Math.min(capture.done + 1, capture.total)} of ${capture.total}…` : "";
  // What went wrong with the figures is said where they were asked for: the Figures group is folded
  // when Make the report draws them (M22.26).
  const drawingProblems = (
    <>
      {capture.kind === "done" && capture.problems.length > 0 && (
        <div className="form-problem" role="alert">
          {capture.problems.length === 1 ? "One figure could not be drawn:" : "Some figures could not be drawn:"}
          <ul>
            {capture.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      {capture.kind === "failed" && (
        <p className="form-problem" role="alert">
          {capture.problem}
        </p>
      )}
    </>
  );
  const figures = (
    <>
      <PropertyRow name="Figures" help="report" hint={FIGURES_HINT}>
        <RowText figures muted={drawnCount === 0}>
          {stored.kind === "loading" ? "…" : drawnCount === 0 ? "None drawn" : `${drawnCount} drawn`}
        </RowText>
        <Button onClick={() => void draw(false)} disabled={drawing || unsaved || planned === null || planned.length === 0}>
          {drawnCount > 0 ? "Draw the figures again" : "Draw the figures"}
        </Button>
      </PropertyRow>
      {unsaved && <p className="report-note">Save the report options first: the figures follow the saved ones.</p>}
      {planned !== null && planned.length === 0 && (
        <p className="report-note">The options ask for no figures. Turn on Loads and supports, the model in brief or Result plots.</p>
      )}
      {capture.kind === "drawing" && !forReport && (
        <p className="report-note" role="status">
          {drawingWords}
        </p>
      )}
      {capture.kind === "done" && (
        <p className="report-note" role="status">
          {capture.count === 1 ? "Drew 1 figure." : `Drew ${capture.count} figures.`}
        </p>
      )}
      {!forReport && drawingProblems}
      {stored.kind === "loading" && <Loading label="Loading the figures…" lines={2} compact />}
      {stored.kind === "failed" && (
        <p className="form-problem" role="alert">
          {stored.problem}
        </p>
      )}
      {stored.kind === "ok" && stored.figures.length > 0 && (
        <ol className="report-figures" aria-label="Figures">
          {stored.figures.map((figure) => (
            <li key={`${figure.kind}/${figure.item}`}>
              <a href={figurePath(solved.id, figure)} target="_blank" rel="noreferrer">
                <img src={figurePath(solved.id, figure)} alt={figure.caption} width={figure.width} height={figure.height} />
              </a>
              <span>{figure.caption}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
  /** The step the report is at while it is made, one at a time; null once it is made or has failed. */
  const step = drawing && forReport
    ? drawingWords
    : linearising.kind === "reading"
      ? linearising.count === 1
        ? "Linearising the classification line…"
        : `Linearising the ${linearising.count} classification lines…`
      : asking
        ? "Asking for the report…"
        : latest?.status === "queued"
          ? "The report is waiting for the worker…"
          : latest?.status === "making"
            ? "Making the report…"
            : null;
  const made = (
    <>
      <ReadRow
        name="Run"
        help="report"
        hint="The run the report is made of: the latest, unless another was opened from Runs in the tree. The report prints the setup as this run solved it."
      >
        {runName(solved)}
        {solved.finishedAt !== null && `, solved ${localTime(solved.finishedAt)}`}
      </ReadRow>
      {changed}
      {linearising.kind === "done" && (
        <p className="report-note" role="status">
          {linearising.count === 1
            ? "Read the classification line on the run for the report's linearisation tables."
            : `Read the ${linearising.count} classification lines on the run for the report's linearisation tables.`}
        </p>
      )}
      {linearising.kind === "done" && linearising.problems.length > 0 && (
        <div className="form-problem" role="alert">
          {linearising.problems.length === 1 ? "One line's graph is not in the report:" : "Some lines' graphs are not in the report:"}
          <ul>
            {linearising.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      {step !== null && (
        <Notice kind="info" role="status">
          {step}
        </Notice>
      )}
      <MachineStartNote wait={latest?.status === "queued" ? wait : null} />
      {forReport && drawingProblems}
      {latest?.status === "failed" && !asking && (
        <p className="form-problem" role="alert">
          {latest.problem}
        </p>
      )}
      {report.kind === "failed" && !asking && (
        <p className="form-problem" role="alert">
          {report.problem}
        </p>
      )}
      {report.kind === "ok" && latest === null && !asking && <p className="report-note">No report made of this run yet.</p>}
      {latest?.status === "succeeded" && !asking && (
        <div className="report-made" role="status">
          {/* To the second: a report made again within the minute shows that its files are new. */}
          <p>Made {localTimeExact(latest.finishedAt ?? latest.createdAt)}:</p>
          <ul>
            <li>
              <a className="ui-button ui-button-plain" href={reportFilePath(solved.id, latest, "docx")} download>
                <Download size={14} aria-hidden="true" />
                Download the Word report
              </a>
              {latest.sizeBytes !== null && <span>({megabytes(latest.sizeBytes)})</span>}
            </li>
            <li>
              {latest.pdfSizeBytes !== null ? (
                <>
                  <a className="ui-button ui-button-plain" href={reportFilePath(solved.id, latest, "pdf")} download>
                    <Download size={14} aria-hidden="true" />
                    Download the PDF report
                  </a>
                  <span>({megabytes(latest.pdfSizeBytes)})</span>
                </>
              ) : (
                "This report was made before reports had a PDF. Make the report again to get one."
              )}
            </li>
          </ul>
        </div>
      )}
    </>
  );
  return {
    figures,
    report: made,
    make: (
      <Button
        kind="main"
        onClick={() => void make()}
        disabled={busy || unsaved || planned === null}
        title="Draws the figures again from the saved options, then makes the report of the run named above as a Word file and a PDF printed from it, page for page."
      >
        Make the report
      </Button>
    ),
    start: busy || planned === null ? null : () => void make(),
  };
}
