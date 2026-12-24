// SPDX-License-Identifier: AGPL-3.0-or-later
// The project page at /app/p/<id>/page (SPEC 13.8, M19.5b, ADR-198; ADR-173 reading 7): a
// project's geometries and simulations, a runs table (name, state, lane, duration, solver time
// used), the latest report of each run, the runs shared by a link, and an activity log read from
// what the server already records. It is reached from the start page and the app menu; opening a
// project still lands in its workbench. The page only reads: every change is made in the
// workbench or on the start page.

import type {
  ProjectActivity,
  ProjectPageReport,
  ProjectPageResponse,
  ProjectPageRun,
  ProjectPageShareLink,
  SessionUser,
} from "@clearfea/spec";
import { unitsTable } from "@clearfea/spec";
import { Box, FileText, FolderOpen, History, House, Link2, Moon, Play, RefreshCw, Shapes, Sun } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { fetchProjectPage } from "../api/projects";
import { reportFilePath } from "../api/reports";
import { analysisName } from "../home/Library";
import { Logo } from "../layout/AppHeader";
import { useTabTitle } from "../layout/tabTitle";
import type { Theme } from "../layout/theme";
import { useWideFrame } from "../layout/wideFrame";
import { clock } from "../setup/RunPanel";
import { EmptyState } from "../ui/EmptyState";
import { Loading } from "../ui/Loading";
import { Button } from "../ui";
import "../home/screens.css";
import "./project.css";

type Loaded = { kind: "loading" } | { kind: "ok"; page: ProjectPageResponse } | { kind: "error"; problem: string };

/** A date and time in the browser's own way of writing them, as the start page writes them. */
export function when(iso: string | null): string {
  if (iso === null) return "";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** A run's state in words. */
export const RUN_STATES: Record<ProjectPageRun["status"], string> = {
  solving: "Solving",
  succeeded: "Finished",
  failed: "Failed",
  cancelled: "Cancelled",
  stopped: "Stopped at its limit",
};

const LANES: Record<ProjectPageRun["lane"], string> = { quick: "Quick", standard: "Standard" };

const GEOMETRY_STATES: Record<ProjectPageResponse["geometries"][number]["status"], string> = {
  importing: "Importing",
  needs_unit: "Needs a unit",
  unconfirmed: "Unit to confirm",
  ready: "Ready",
  failed: "Import failed",
  cancelled: "Import cancelled",
};

const REPORT_STATES: Record<ProjectPageReport["status"], string> = {
  queued: "Queued",
  making: "Being made",
  succeeded: "Made",
  failed: "Failed",
};

/** How a job ended, in the activity log's words. */
const ENDED: Record<NonNullable<ProjectActivity["status"]>, string> = {
  succeeded: "finished",
  failed: "failed",
  cancelled: "was cancelled",
  stopped: "was stopped at its limit",
};

/** One line of the activity log in words. */
export function activityText(line: ProjectActivity): string {
  const ended = line.status === null ? "" : ENDED[line.status];
  switch (line.kind) {
    case "project_created":
      return `Project ${line.label} made`;
    case "geometry_uploaded":
      return `Geometry ${line.label} uploaded`;
    case "simulation_created":
      return `Simulation ${line.label} made`;
    case "mesh_started":
      return `Mesh of ${line.label} started`;
    case "mesh_finished":
      return `Mesh of ${line.label} ${line.status === "succeeded" ? "made" : ended}`;
    case "run_started":
      return `${line.label} queued`;
    case "run_finished":
      return `${line.label} ${ended}`;
    case "run_copied":
      return `${line.label} copied from an example, not solved`;
    case "report_asked":
      return `Report of ${line.label} asked for`;
    case "report_finished":
      return `Report of ${line.label} ${line.status === "succeeded" ? "made" : ended}`;
    case "share_link_made":
      return `Share link made for ${line.label}`;
  }
}

/** The solver time a run used, as the Usage page writes it. */
export function solverTimeText(run: ProjectPageRun): string {
  if (run.copiedFrom !== null) return "None, copied";
  if (run.solverSeconds === null) return "Not counted yet";
  return `${run.solverSeconds.toLocaleString("en-US")} s`;
}

/** How long a run held the solver, on a clock. */
export function durationText(run: ProjectPageRun): string {
  return run.durationSeconds === null ? "" : clock(run.durationSeconds * 1000);
}

const runName = (simulationName: string, number: number) => `${simulationName}, run ${number}`;

export function ProjectPage({
  projectId,
  user,
  theme,
  onTheme,
  onOpenWorkbench,
  onOpenRun,
  onHome,
  onSignedOut,
  userMenu,
  notice,
  statusBar,
  overlays,
}: {
  projectId: string;
  user: SessionUser;
  theme: Theme;
  onTheme: (next: Theme) => void;
  /** Opens the project's workbench. */
  onOpenWorkbench: () => void;
  /** Opens the project's workbench on a finished run's results. */
  onOpenRun: (simulationId: string, runId: string) => void;
  onHome: () => void;
  onSignedOut: (problem: string) => void;
  userMenu?: ReactNode;
  /** The line under the title bar, while the account is set to be deleted (M24.14). */
  notice?: ReactNode;
  statusBar: ReactNode;
  overlays: ReactNode;
}) {
  useWideFrame();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });

  const load = useCallback(async () => {
    const result = await fetchProjectPage(projectId);
    if (result.kind === "signedOut") onSignedOut(result.problem);
    else if (result.kind === "error") setLoaded({ kind: "error", problem: result.problem });
    else setLoaded({ kind: "ok", page: result.value });
  }, [projectId, onSignedOut]);

  useEffect(() => {
    void load();
  }, [load]);

  const page = loaded.kind === "ok" ? loaded.page : null;
  const name = page?.project.name ?? "";
  useTabTitle(page === null ? null : `${name}, project page`);
  return (
    <div className="project-shell screen">
      <header className="app-header">
        <div className="app-brand">
          <Logo />
          <span className="app-name">
            Clear<strong>FEA</strong>
          </span>
        </div>
        <div className="app-document">
          <span className="app-file">{page === null ? `Projects of ${user.name}` : `Project page: ${name}`}</span>
        </div>
        <div className="app-header-tools">
          <button type="button" className="header-icon" title="Go to the start page" aria-label="Start page" onClick={onHome}>
            <House size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="header-icon"
            title={theme === "dark" ? "Use the light theme" : "Use the dark theme"}
            aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
            onClick={() => onTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          </button>
          {userMenu}
        </div>
      </header>
      {notice}
      <main className="project-main" aria-label="Project page">
        {loaded.kind === "loading" && <Loading label="Loading the project…" />}
        {loaded.kind === "error" && (
          <div className="project-problem">
            <p className="form-problem" role="alert">
              {loaded.problem}
            </p>
            <Button kind="main" onClick={onHome}>
              Go to the start page
            </Button>
          </div>
        )}
        {page !== null && (
          <ProjectContent
            page={page}
            onOpenWorkbench={onOpenWorkbench}
            onOpenRun={onOpenRun}
            onRefresh={() => void load()}
          />
        )}
      </main>
      {statusBar}
      {overlays}
    </div>
  );
}

function ProjectContent({
  page,
  onOpenWorkbench,
  onOpenRun,
  onRefresh,
}: {
  page: ProjectPageResponse;
  onOpenWorkbench: () => void;
  onOpenRun: (simulationId: string, runId: string) => void;
  onRefresh: () => void;
}) {
  const { project } = page;
  const geometryName = new Map(page.geometries.map((g) => [g.id, g.name]));
  const inTrash = project.deletedAt !== null;
  return (
    <>
      <section className="project-head" aria-label="About the project">
        <div className="project-title-row">
          <h1 className="project-title">{project.name}</h1>
          <Button onClick={onRefresh} icon={<RefreshCw size={15} aria-hidden="true" />}>
            Refresh
          </Button>
          <Button kind="main" onClick={onOpenWorkbench} disabled={inTrash} icon={<FolderOpen size={15} aria-hidden="true" />}>
            Open in the workbench
          </Button>
        </div>
        {project.description !== null && <p className="project-description">{project.description}</p>}
        {inTrash && (
          <p className="project-note" role="status">
            This project is in the trash. Restore it from the Trash on the start page to open it in the workbench.
          </p>
        )}
        <dl className="project-facts screen-figures">
          <div>
            <dt>Unit system</dt>
            <dd>{unitsTable.systems[project.unitSystem]?.name ?? project.unitSystem}</dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>{when(project.createdAt)}</dd>
          </div>
          <div>
            <dt>Last modified</dt>
            <dd>{when(project.updatedAt)}</dd>
          </div>
          <div>
            <dt>Runs</dt>
            <dd>{page.runs.length}</dd>
          </div>
          <div>
            <dt>Solver time used</dt>
            <dd>{`${page.runs.reduce((sum, run) => sum + (run.solverSeconds ?? 0), 0).toLocaleString("en-US")} s`}</dd>
          </div>
        </dl>
      </section>

      <div className="project-columns">
        <Section title="Geometries" icon={Box}>
          {page.geometries.length === 0 ? (
            <EmptyState icon={Box} title="No geometry yet." compact>
              Open the project in the workbench and import a STEP file under Prepare.
            </EmptyState>
          ) : (
            <table className="screen-table project-table" aria-label="Geometries">
              <thead>
                <tr>
                  <th>File</th>
                  <th>State</th>
                  <th className="sheet-number">Bodies</th>
                  <th className="sheet-number">Faces</th>
                  <th>Uploaded</th>
                </tr>
              </thead>
              <tbody>
                {page.geometries.map((g) => (
                  <tr key={g.id}>
                    <td>{g.name}</td>
                    <td>{GEOMETRY_STATES[g.status]}</td>
                    <td className="sheet-number">{g.bodyCount ?? ""}</td>
                    <td className="sheet-number">{g.faceCount ?? ""}</td>
                    <td>{when(g.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
        <Section title="Simulations" icon={Shapes}>
          {page.simulations.length === 0 ? (
            <EmptyState icon={Shapes} title="No simulation yet." compact>
              A simulation is made in the workbench once a geometry is ready.
            </EmptyState>
          ) : (
            <table className="screen-table project-table" aria-label="Simulations">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Analysis</th>
                  <th>Geometry</th>
                  <th className="sheet-number">Runs</th>
                  <th>Last changed</th>
                </tr>
              </thead>
              <tbody>
                {page.simulations.map((s) => (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>{analysisName(s.analysis)}</td>
                    <td>{geometryName.get(s.geometryId) ?? ""}</td>
                    <td className="sheet-number">{s.runCount}</td>
                    <td>{when(s.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      </div>

      <Section title="Runs" icon={Play}>
        {page.runs.length === 0 ? (
          <EmptyState icon={Play} title="No run yet." compact>
            Runs are started from the Solve workspace of the workbench.
          </EmptyState>
        ) : (
          <RunsTable runs={page.runs} inTrash={inTrash} onOpenRun={onOpenRun} />
        )}
      </Section>

      <div className="project-columns">
        <Section title="Reports" icon={FileText}>
          {page.reports.length === 0 ? (
            <EmptyState icon={FileText} title="No report yet." compact>
              Make a run's report from the Report node of its simulation in the workbench.
            </EmptyState>
          ) : (
            <ReportsTable reports={page.reports} />
          )}
        </Section>
        <Section title="Share links" icon={Link2}>
          {page.shareLinks.length === 0 ? (
            <EmptyState icon={Link2} title="No run is shared." compact>
              Share a finished run read-only from its panel in the workbench.
            </EmptyState>
          ) : (
            <ShareLinksTable links={page.shareLinks} />
          )}
        </Section>
      </div>

      <Section title="Activity" icon={History}>
        <ol className="project-activity" aria-label="Activity">
          {page.activity.map((line) => (
            <li key={`${line.at} ${line.kind} ${line.runId ?? line.simulationId ?? line.geometryId ?? line.label}`}>
              <time dateTime={line.at}>{when(line.at)}</time>
              <span>{activityText(line)}</span>
            </li>
          ))}
        </ol>
        <p className="sheet-note">
          Read from what this site records for the project: uploads, simulations, meshes, runs, reports and the share
          links in use. A revoked or replaced link leaves no line.
        </p>
      </Section>
    </>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon: typeof Box; children: ReactNode }) {
  const id = `project-section-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section className="project-section screen-card" aria-labelledby={id}>
      <h2 className="project-section-title screen-card-title" id={id}>
        <Icon size={16} aria-hidden="true" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function RunsTable({
  runs,
  inTrash,
  onOpenRun,
}: {
  runs: ProjectPageRun[];
  inTrash: boolean;
  onOpenRun: (simulationId: string, runId: string) => void;
}) {
  return (
    <table className="screen-table project-table" aria-label="Runs">
      <thead>
        <tr>
          <th>Name</th>
          <th>State</th>
          <th>Lane</th>
          <th>Queued</th>
          <th className="sheet-number">Duration</th>
          <th className="sheet-number">Solver time used</th>
          <th>
            <span className="visually-hidden">Results</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {runs.map((run) => (
          <tr key={run.id}>
            <td>{runName(run.simulationName, run.number)}</td>
            <td>
              <span className={`project-state project-state-${run.status}`}>{RUN_STATES[run.status]}</span>
              {run.copiedFrom !== null && <span className="project-copied"> · copied from {run.copiedFrom.title}</span>}
            </td>
            <td>{LANES[run.lane]}</td>
            <td>{when(run.queuedAt)}</td>
            <td className="sheet-number">{durationText(run)}</td>
            <td className="sheet-number">{solverTimeText(run)}</td>
            <td>
              {run.status === "succeeded" && !inTrash && (
                <Button
                  kind="quiet"
                  aria-label={`Open the results of ${runName(run.simulationName, run.number)}`}
                  onClick={() => onOpenRun(run.simulationId, run.id)}
                >
                  Open results
                </Button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReportsTable({ reports }: { reports: ProjectPageReport[] }) {
  return (
    <table className="screen-table project-table" aria-label="Reports">
      <thead>
        <tr>
          <th>Run</th>
          <th>State</th>
          <th>Asked for</th>
          <th>Download</th>
        </tr>
      </thead>
      <tbody>
        {reports.map((report) => (
          <tr key={report.id}>
            <td>{runName(report.simulationName, report.runNumber)}</td>
            <td>{REPORT_STATES[report.status]}</td>
            <td>{when(report.createdAt)}</td>
            <td>
              {report.status === "succeeded" && (
                <span className="project-downloads">
                  <a href={reportFilePath(report.runId, report, "docx")} download>
                    Word
                  </a>
                  {report.pdfSizeBytes !== null && (
                    <a href={reportFilePath(report.runId, report, "pdf")} download>
                      PDF
                    </a>
                  )}
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ShareLinksTable({ links }: { links: ProjectPageShareLink[] }) {
  return (
    <table className="screen-table project-table" aria-label="Share links">
      <thead>
        <tr>
          <th>Run</th>
          <th>Shared since</th>
        </tr>
      </thead>
      <tbody>
        {links.map((link) => (
          <tr key={link.runId}>
            <td>{runName(link.simulationName, link.runNumber)}</td>
            <td>{when(link.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
