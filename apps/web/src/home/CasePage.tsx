// SPDX-License-Identifier: AGPL-3.0-or-later
// A verification case's page (SPEC 19.6 "A case's page", M21.6, ADR-301), at
// /app/verification/<id>, for a visitor where the server serves them and for anyone signed in. It
// says what the case checks and where each reference value comes from, in the project's own words
// (the case's reference.md, caseTexts.ts), gives ClearFEA's result and the difference on the
// server's stored run, the case on its finer meshes (the write-up's convergence table: nodes,
// elements, result, difference), and the solver, mesher and workbench versions of the stored run
// with the date it ran. Numbers only, never a verdict (SPEC 1.6). It reads GET /api/examples and the
// stored run's record at GET /api/visit/<id>/run, as the read-only workbench does, and writes
// nothing itself. Open in the workbench goes to the case read-only at /app/s/<id> (SPEC 19.6 "Open").
// Copy to my projects (SPEC 19.6 "Copy and run", M21.6, ADR-320) copies the case, its stored run
// included, into a signed-in user's projects through the copy route an example's is made by, and
// opens the copy on that run, where its Run panel compares each run with the case's reference
// values (setup/CaseComparison.tsx); a visitor is asked to sign in. The Verification tab opens the
// page in a new browser tab (M25.12, ADR-389), which is named after the case.

import { type Example, type ExampleCopyResponse, type RunView, validateRunResponse } from "@clearfea/spec";
import { ArrowLeft, ClipboardList, Copy, ExternalLink, House, LogIn, Moon, Sun } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { copyExample } from "../api/projects";
import { apiRequest } from "../api/request";
import { duration } from "../billing/estimate";
import { Logo } from "../layout/AppHeader";
import type { Theme } from "../layout/theme";
import { useAccess, wayIn } from "../session/access";
import { useHeld } from "../session/held";
import { Loading } from "../ui/Loading";
import { Button } from "../ui";
import { caseText, pageText } from "./caseTexts";
import { analysisName, caseDescription, comparedChecks, useLibrary } from "./Library";
import { Markdown } from "./markdown";
import "../project/project.css";
import "./home.css";
import "./screens.css";
import "../layout/phone.css";
import "./case.css";

/** The stored run of a case, as its read-only route serves it. */
export async function fetchStoredRun(id: string) {
  const result = await apiRequest("GET", `/api/visit/${encodeURIComponent(id)}/run`, validateRunResponse);
  return result.kind === "ok" ? ({ kind: "ok", value: result.value.run } as const) : result;
}

type Text = { kind: "loading" } | { kind: "ok"; text: string } | { kind: "none" };
type StoredRun = { kind: "loading" } | { kind: "ok"; run: RunView } | { kind: "error"; problem: string };

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** A count as the page writes it, with thousands separated. */
/** A count of the mesh in words: the number and what it counts, or that it was not recorded. */
function count(value: number | null, what: string): string {
  return value === null ? `${what} not recorded` : `${value.toLocaleString("en-US")} ${what}`;
}

/** The stored run's mesh in words: its size as entered, its elements and nodes. */
export function meshLine(run: RunView): string {
  const size = run.mesh.size === null ? null : `${run.mesh.size.value} ${run.mesh.size.unit}`;
  const counts = `${count(run.mesh.elementCount, "elements")}, ${count(run.mesh.nodeCount, "nodes")}`;
  return size === null ? counts : `${size}, ${counts}`;
}

/** The versions that made the stored run (SPEC 19.6 "Kept current"): the workbench, the solver and the mesher. */
export function versionsOf(run: RunView): { name: string; version: string }[] {
  const s = run.software;
  const all = [
    { name: "ClearFEA", version: s.clearfea },
    { name: "CalculiX", version: s.calculix },
    { name: "Gmsh", version: s.gmsh },
    { name: "OpenCASCADE", version: s.occt },
  ];
  return all.flatMap((v) => (v.version === null ? [] : [{ name: v.name, version: v.version }]));
}

export function CasePage({
  caseId,
  theme,
  onTheme,
  onHome,
  onBack,
  onOpen,
  onSignedOut,
  signedIn,
  onCopied,
  onSignIn,
  userMenu,
  statusBar,
  overlays,
  notice,
}: {
  caseId: string;
  theme: Theme;
  onTheme: (next: Theme) => void;
  /** The start page. */
  onHome: () => void;
  /** The start page's Verification tab. */
  onBack: () => void;
  /** Opens the case read-only in the workbench. */
  onOpen: () => void;
  /** The server asked for a session: the sign-in form then. */
  onSignedOut: (problem: string) => void;
  /** Whether a user is signed in, who can copy the case; a visitor is asked to sign in. */
  signedIn: boolean;
  /** Opens the copy just made, on its stored run. */
  onCopied: (copy: ExampleCopyResponse) => void;
  /** Shows the sign-in form, for a visitor who wants to copy the case. */
  onSignIn: () => void;
  /** The title bar's user menu, or Sign in for a visitor. */
  userMenu: ReactNode;
  statusBar: ReactNode;
  overlays?: ReactNode;
  /** The line under the title bar of an account set to be deleted (M24.14, ADR-302). */
  notice?: ReactNode;
}) {
  const library = useLibrary(onSignedOut);
  const held = library.kind === "ok" ? library.examples.find((e) => e.id === caseId && e.kind === "verification") : undefined;
  const [text, setText] = useState<Text>({ kind: "loading" });
  const [stored, setStored] = useState<StoredRun>({ kind: "loading" });
  const [copying, setCopying] = useState(false);
  const [copyProblem, setCopyProblem] = useState<string | null>(null);

  // The case into the user's projects, its stored run included, then the copy opened on that run.
  async function copy() {
    if (copying) return;
    setCopying(true);
    setCopyProblem(null);
    const result = await copyExample(caseId);
    setCopying(false);
    if (result.kind === "ok") return onCopied(result.value);
    if (result.kind === "signedOut") return onSignedOut(result.problem);
    setCopyProblem(result.problem);
  }

  useEffect(() => {
    let current = true;
    caseText(caseId).then(
      (found) => current && setText(found === null ? { kind: "none" } : { kind: "ok", text: pageText(found) }),
      () => current && setText({ kind: "none" }),
    );
    return () => {
      current = false;
    };
  }, [caseId]);

  // The page opens in a browser tab of its own (M25.12): the tab says which case it is.
  const title = held === undefined ? null : `${held.id} ${held.title}`;
  useEffect(() => {
    if (title === null) return;
    const before = document.title;
    document.title = `${title} - ClearFEA`;
    return () => {
      document.title = before;
    };
  }, [title]);

  const runId = held?.runId;
  useEffect(() => {
    if (runId === undefined) return;
    let current = true;
    fetchStoredRun(caseId).then((result) => {
      if (!current) return;
      if (result.kind === "ok") setStored({ kind: "ok", run: result.value });
      else if (result.kind === "signedOut") onSignedOut(result.problem);
      else setStored({ kind: "error", problem: result.problem });
    });
    return () => {
      current = false;
    };
  }, [caseId, runId, onSignedOut]);

  return (
    <div className="project-shell screen phone-page case-page">
      <header className="app-header">
        <div className="app-brand">
          <Logo />
          <span className="app-name">
            Clear<strong>FEA</strong>
          </span>
        </div>
        <div className="app-document">
          <span className="app-file">Verification case {caseId}</span>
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
      <main className="project-main case-main" aria-label="Verification case">
        <nav className="case-back" aria-label="Back">
          <Button kind="quiet" onClick={onBack} icon={<ArrowLeft size={15} aria-hidden="true" />}>
            All verification cases
          </Button>
        </nav>
        {library.kind === "loading" && <Loading label="Loading the verification case…" />}
        {library.kind === "error" && (
          <p className="form-problem" role="alert">
            The verification case could not be read. {library.problem}
          </p>
        )}
        {library.kind === "ok" && held === undefined && (
          <div className="project-problem">
            <p className="form-problem" role="alert">
              This site holds no verification case {caseId}. The start page's Verification tab lists the cases it holds.
            </p>
            <Button kind="main" onClick={onBack}>
              Go to the verification cases
            </Button>
          </div>
        )}
        {held !== undefined && (
          <CaseContent
            example={held}
            stored={stored}
            text={text}
            onOpen={onOpen}
            copying={copying}
            onCopy={signedIn ? () => void copy() : onSignIn}
            signedIn={signedIn}
            copyProblem={copyProblem}
          />
        )}
      </main>
      {statusBar}
      {overlays}
    </div>
  );
}

function CaseContent({
  example,
  stored,
  text,
  onOpen,
  copying,
  onCopy,
  signedIn,
  copyProblem,
}: {
  example: Example;
  stored: StoredRun;
  text: Text;
  onOpen: () => void;
  copying: boolean;
  /** Copies the case, or for a visitor asks them to sign in. */
  onCopy: () => void;
  signedIn: boolean;
  copyProblem: string | null;
}) {
  // A visitor's way in follows who may get an account on this server (SPEC 17.15 `access`, M22.1a).
  const access = useAccess();
  // An account held to reading cannot copy the case (M22.2): greyed with the reason.
  const held = useHeld();
  const run = stored.kind === "ok" ? stored.run : null;
  return (
    <>
      <section className="project-head" aria-label="About the case">
        <div className="project-title-row">
          <h1 className="project-title">
            {example.id} {example.title}
          </h1>
          <div className="case-actions">
            <Button onClick={onOpen} icon={<ExternalLink size={15} aria-hidden="true" />}>
              Open in the workbench
            </Button>
            <Button
              kind="main"
              className="case-copy"
              onClick={onCopy}
              disabled={copying || held !== null}
              title={held ?? undefined}
              icon={signedIn ? <Copy size={15} aria-hidden="true" /> : <LogIn size={15} aria-hidden="true" />}
            >
              {signedIn ? (copying ? "Copying…" : "Copy to my projects") : `${wayIn(access)} to copy and run it`}
            </Button>
          </div>
        </div>
        <p className="project-description">{caseDescription(example)}</p>
        <dl className="project-facts screen-figures" aria-label="The stored run">
          <div>
            <dt>Analysis</dt>
            <dd>{analysisName(example.analysis)}</dd>
          </div>
          <div>
            <dt>Last run</dt>
            <dd>{day(run?.finishedAt ?? example.loadedAt)}</dd>
          </div>
          {run !== null && (
            <div>
              <dt>Mesh</dt>
              <dd>{meshLine(run)}</dd>
            </div>
          )}
          {example.usedSeconds !== null && (
            <div>
              <dt>Solver time</dt>
              <dd>{duration(example.usedSeconds)}</dd>
            </div>
          )}
          {run !== null &&
            versionsOf(run).map((v) => (
              <div key={v.name}>
                <dt>{v.name}</dt>
                <dd>{v.version}</dd>
              </div>
            ))}
        </dl>
        {stored.kind === "error" && (
          <p className="project-note" role="status">
            The stored run's mesh and versions could not be read. {stored.problem}
          </p>
        )}
        {copyProblem !== null && (
          <p className="form-problem" role="alert">
            The copy was not made. {copyProblem}
          </p>
        )}
        <p className="home-note">
          Opening the case in the workbench shows its geometry, setup, mesh and stored results, read-only. Copy to my projects makes
          it a project of your own, stored run included, that you can change and run yourself: the Run panel of each of its runs
          compares the run with the reference values below.
          {!signedIn && ` ${wayIn(access)} to copy it.`}
        </p>
      </section>

      <section className="project-section screen-card" aria-labelledby="case-result">
        <h2 className="project-section-title screen-card-title" id="case-result">
          <ClipboardList size={16} aria-hidden="true" />
          ClearFEA's result
        </h2>
        <p className="case-lead">
          Each check's reference value, ClearFEA's result on the stored run and the difference between them. The stored run is on
          the case's coarse mesh; the convergence table under Convergence gives the case as its mesh is refined.
        </p>
        <div className="home-table-scroll">
          <table className="screen-table case-checks" aria-label="ClearFEA's result">
            <thead>
              <tr>
                <th scope="col">Check</th>
                <th scope="col" className="home-number">
                  Reference value
                </th>
                <th scope="col" className="home-number">
                  ClearFEA's result
                </th>
                <th scope="col" className="home-number">
                  Difference
                </th>
              </tr>
            </thead>
            <tbody>
              {comparedChecks(example).map((check, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a case's checks are a fixed list, in its own order
                <tr key={index}>
                  <td className="home-case-check">{check.name}</td>
                  <td className="home-number">{check.expected}</td>
                  <td className="home-number">{check.found}</td>
                  <td className="home-number">{check.error === "" ? "–" : check.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="project-section screen-card case-write-up" aria-label="What the case checks and where its reference values come from">
        {text.kind === "loading" && <Loading label="Loading the case's write-up…" />}
        {text.kind === "none" && (
          <p className="pane-empty">
            This version of ClearFEA has no write-up of case {example.id}: this site holds a case from another version. Its
            result is above.
          </p>
        )}
        {text.kind === "ok" && <Markdown text={text.text} />}
      </section>
    </>
  );
}
