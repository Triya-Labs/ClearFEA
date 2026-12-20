// SPDX-License-Identifier: AGPL-3.0-or-later
// The start page's Examples and Verification tabs (SPEC 13.4, 19.6 Where; M19.6b, ADR-195), shared
// by a signed-in user's start page and a visitor's (ADR-173 reading 9). Both read GET
// /api/examples once. Examples: a card per example with its picture, one line on what it shows,
// its analysis type and how long it takes to solve. Verification: a row per compared check of each
// verification case the server holds, with its reference value, ClearFEA's result and the
// difference, as numbers and never a verdict (SPEC 1.6 item 4). Choosing one shows its details;
// opening an example goes to the read-only workbench at /app/s/<id> (M19.7b), and a case to its
// page at /app/verification/<id> (M21.6, CasePage.tsx), which opens it there too. For a new user the tutorial's
// card is marked "start here" (SPEC 13.9, M19.14a): its Start here copies it into their projects and
// opens the copy with the guided overlay, the one open of an example that is not read-only.

import { analysisKinds, type AnalysisType, type Example, type ExampleCheckResult } from "@clearfea/spec";
import { Box, ClipboardList, ExternalLink, FileText, GraduationCap, LibraryBig } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { fetchExamples } from "../api/examples";
import { duration } from "../billing/estimate";
import { useHeld } from "../session/held";
import { Button } from "../ui";
import { Loading } from "../ui/Loading";
import { manifestPlace, pictureUrl } from "./pictures";

export type LibraryTab = "examples" | "verification";

/** What the system space holds, as read once for the page. */
export type Library = { kind: "loading" } | { kind: "ok"; examples: Example[] } | { kind: "error"; problem: string };

/**
 * Reads the server's examples and verification cases once. A refused read (no session where the
 * server serves no visitors, or a session that ended) goes to `onSignedOut`.
 */
export function useLibrary(onSignedOut: (problem: string) => void): Library {
  const [library, setLibrary] = useState<Library>({ kind: "loading" });
  useEffect(() => {
    let current = true;
    fetchExamples().then((result) => {
      if (!current) return;
      if (result.kind === "ok") setLibrary({ kind: "ok", examples: result.value });
      else if (result.kind === "signedOut") onSignedOut(result.problem);
      else setLibrary({ kind: "error", problem: result.problem });
    });
    return () => {
      current = false;
    };
  }, [onSignedOut]);
  return library;
}

/** The examples of a library, in the manifest's order (the tutorial plate first), others after them by title. */
export function examplesOf(library: Library): Example[] {
  return library.kind === "ok"
    ? library.examples
        .filter((e) => e.kind === "example")
        .sort((a, b) => manifestPlace(a.id) - manifestPlace(b.id) || a.title.localeCompare(b.title))
    : [];
}

/** The verification cases of a library, by id (V-01, V-02, …, then the acceptance cases). */
export function casesOf(library: Library): Example[] {
  return library.kind === "ok"
    ? library.examples
        .filter((e) => e.kind === "verification")
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" }))
    : [];
}

/**
 * The checks of a case that compare a value with its reference: those with a difference. The
 * loader also reports checks of the platform (the unit read from the STEP file, a clean solver
 * log, the solve time counted, the catalogue naming the run), which have none; they are left out
 * here, unless a case has nothing else.
 */
export function comparedChecks(example: Example): ExampleCheckResult[] {
  const compared = example.checks.filter((check) => check.error !== "");
  return compared.length > 0 ? compared : example.checks;
}

/** How many of a case's checks compare a value with its reference, for its details. */
export function checksLine(example: Example): string {
  const compared = example.checks.filter((check) => check.error !== "").length;
  if (compared === 0) return "None compares a value with a reference";
  return compared === 1 ? "1 compared with a reference, in the table" : `${compared} compared with a reference, in the table`;
}

/** An analysis type by its name in the workbench. */
export function analysisName(analysis: string): string {
  return analysisKinds[analysis as AnalysisType] ?? analysis;
}

/** How long the example takes to solve: the solver time its stored run used, else its estimate. */
export function solveTime(example: Example): string | null {
  const seconds = example.usedSeconds ?? example.estimatedSeconds;
  return seconds === null ? null : `about ${duration(seconds)} to solve`;
}

/** One line under an example's card: its analysis type and how long it takes to solve. */
export function cardLine(example: Example): string {
  const time = solveTime(example);
  return time === null ? analysisName(example.analysis) : `${analysisName(example.analysis)} · ${time}`;
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** The tab's heading and what it shows while the list is read, cannot be read, or is empty. */
function Frame({ tab, library, empty, children }: { tab: LibraryTab; library: Library; empty: boolean; children: ReactNode }) {
  return (
    <>
      <div className="home-toolbar">
        <div className="home-heading">
          <h1>{tab === "examples" ? "Examples" : "Verification"}</h1>
        </div>
      </div>
      {tab === "verification" && library.kind === "ok" && !empty && (
        <p className="home-note">
          Each verification case is a model with a known answer. The table gives each check's reference value, ClearFEA's
          result on the case's stored run and the difference between them. Open a case for its page: what it checks, where
          its reference values come from and its results on finer meshes.
        </p>
      )}
      {library.kind === "loading" && <Loading label={tab === "examples" ? "Loading the examples…" : "Loading the verification cases…"} />}
      {library.kind === "error" && (
        <p className="form-problem" role="alert">
          {tab === "examples" ? "The examples could not be read." : "The verification cases could not be read."} {library.problem}
        </p>
      )}
      {library.kind === "ok" && empty && (
        <div className="home-empty">
          {tab === "examples" ? (
            <LibraryBig size={40} strokeWidth={1.3} aria-hidden="true" />
          ) : (
            <ClipboardList size={40} strokeWidth={1.3} aria-hidden="true" />
          )}
          <p>{tab === "examples" ? "This site holds no examples yet." : "This site holds no verification cases yet."}</p>
          <p className="home-empty-more">
            {tab === "examples"
              ? "Ready-made models appear here once the site's administrator loads them, each with a picture, what it shows, its analysis type and how long it takes to solve."
              : "Each verification case and the two acceptance cases appear here once the site's administrator loads them, with its reference value, ClearFEA's result and the difference between them."}
          </p>
        </div>
      )}
      {library.kind === "ok" && !empty && children}
    </>
  );
}

/** An example's picture, or an icon when it has none. */
export function ExamplePicture({ example }: { example: Example }) {
  const url = pictureUrl(example.id);
  const [failed, setFailed] = useState(false);
  if (url !== null && !failed) {
    return <img className="home-card-picture" src={url} alt="" loading="lazy" onError={() => setFailed(true)} />;
  }
  return (
    <span className="home-card-picture home-card-icon" aria-hidden="true">
      <Box size={44} strokeWidth={1.4} />
    </span>
  );
}

/** The tutorial's "start here" mark (SPEC 13.9, M19.14a), while the user has not followed it. */
export interface StartHere {
  /** The tutorial example. */
  exampleId: string;
  /** While its copy is being made. */
  busy: boolean;
  /** Why the last copy was not made. */
  problem?: string;
  /** Copies it and opens the copy with the guided overlay. */
  onStart: () => void;
  /** Takes the mark away for good. */
  onSkip?: () => void;
}

/** The words of the mark, under the tutorial's card. */
export const START_HERE_TEXT = "New to ClearFEA? Copy this model to your projects and follow a short tour to your first result, in about five minutes.";

/** The Examples tab: a card per example. A click chooses it, a double-click opens it. */
export function ExamplesTab({
  library,
  selectedId,
  onSelect,
  onOpen,
  startHere,
}: {
  library: Library;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  /** The tutorial's mark, for a new user. */
  startHere?: StartHere;
}) {
  const examples = examplesOf(library);
  // The tour waits until the account is active (M22.2, ADR-323 reading 4): Start here is greyed.
  const held = useHeld();
  return (
    <Frame tab="examples" library={library} empty={examples.length === 0}>
      <ul className="home-grid home-examples" aria-label="Examples, as a grid">
        {examples.map((example) => {
          const marked = startHere?.exampleId === example.id ? startHere : undefined;
          return (
            <li key={example.id} className={marked === undefined ? undefined : "home-example-start"}>
              <button
                type="button"
                className="home-card home-example"
                aria-pressed={example.id === selectedId}
                aria-describedby={marked === undefined ? undefined : "home-start-here-text"}
                title={`${example.title}: double-click to open`}
                onClick={() => onSelect(example.id)}
                onDoubleClick={() => onOpen(example.id)}
              >
                <ExamplePicture example={example} />
                <span className="home-card-name">
                  {example.title}
                  {marked !== undefined && <span className="home-start-here-tag">Start here</span>}
                </span>
                <span className="home-example-summary">{example.summary}</span>
                <span className="home-card-meta">{cardLine(example)}</span>
              </button>
              {marked !== undefined && (
                <section className="home-start-here" aria-label="Start here">
                  <p id="home-start-here-text">{START_HERE_TEXT}</p>
                  <div className="home-start-here-actions">
                    <Button
                      kind="main"
                      className="home-start-here-go"
                      onClick={marked.onStart}
                      disabled={marked.busy || held !== null}
                      title={held ?? undefined}
                      icon={<GraduationCap size={16} aria-hidden="true" />}
                    >
                      {marked.busy ? "Copying…" : "Start here"}
                    </Button>
                    {marked.onSkip !== undefined && (
                      <Button kind="quiet" onClick={marked.onSkip} disabled={marked.busy}>
                        No, thanks
                      </Button>
                    )}
                  </div>
                  {marked.problem !== undefined && (
                    <p className="form-problem" role="alert">
                      The copy was not made. {marked.problem}
                    </p>
                  )}
                </section>
              )}
            </li>
          );
        })}
      </ul>
    </Frame>
  );
}

/** The Verification tab: a row per check of each case, the case's name on its first row. */
export function VerificationTab({
  library,
  selectedId,
  onSelect,
  onOpen,
}: {
  library: Library;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const cases = casesOf(library);
  return (
    <Frame tab="verification" library={library} empty={cases.length === 0}>
      <div className="home-table-scroll">
      <table className="home-list home-cases" aria-label="Verification cases">
        <thead>
          <tr>
            <th scope="col">Case</th>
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
          {cases.map((c) => (
            <Fragment key={c.id}>
              {comparedChecks(c).map((check, index, checks) => (
                <tr
                  // biome-ignore lint/suspicious/noArrayIndexKey: a case's checks are a fixed list, in its own order
                  key={index}
                  aria-selected={c.id === selectedId}
                  className={index === 0 ? "home-case-first" : undefined}
                >
                  {index === 0 && (
                    <th scope="rowgroup" rowSpan={checks.length} className="home-case">
                      <button
                        type="button"
                        className="home-row"
                        aria-pressed={c.id === selectedId}
                        title={`${c.title}: double-click for its page`}
                        onClick={() => onSelect(c.id)}
                        onDoubleClick={() => onOpen(c.id)}
                      >
                        <ClipboardList size={16} aria-hidden="true" />
                        <span>
                          {c.id} <span className="home-case-title">{c.title}</span>
                        </span>
                      </button>
                    </th>
                  )}
                  <td className="home-case-check">{check.name}</td>
                  <td className="home-number">{check.expected}</td>
                  <td className="home-number">{check.found}</td>
                  <td className="home-number">{check.error === "" ? "–" : check.error}</td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
      </div>
    </Frame>
  );
}

/**
 * The details panel of a chosen example or verification case, with Open; a case also has its page
 * (M21.6), which comes first.
 */
export function LibraryDetails({ example, onOpen, onOpenCase }: { example: Example; onOpen: () => void; onOpenCase?: () => void }) {
  const verification = example.kind === "verification";
  return (
    <section className="home-details" aria-label={`Details of ${example.title}`}>
      <h2 className="pane-title">{verification ? "Verification case" : "Example"}</h2>
      {!verification && (
        <div className="home-details-picture">
          <ExamplePicture example={example} />
        </div>
      )}
      <p className="home-details-name">{verification ? `${example.id} ${example.title}` : example.title}</p>
      <p className="home-details-summary">{example.summary}</p>
      <dl className="geometry-facts">
        <dt>Analysis</dt>
        <dd>{analysisName(example.analysis)}</dd>
        {example.usedSeconds !== null && (
          <>
            <dt>Solve time</dt>
            <dd>{duration(example.usedSeconds)} when its result was stored</dd>
          </>
        )}
        {example.estimatedSeconds !== null && (
          <>
            <dt>Estimate</dt>
            <dd>About {duration(example.estimatedSeconds)} before a run</dd>
          </>
        )}
        <dt>Result stored</dt>
        <dd>{day(example.loadedAt)}</dd>
        {verification && (
          <>
            <dt>Checks</dt>
            <dd>{checksLine(example)}</dd>
          </>
        )}
      </dl>
      <p className="home-note">
        {verification && onOpenCase !== undefined
          ? "Its page says what it checks, where its reference values come from and how its results change on finer meshes. In the workbench it opens read-only: look at its setup, mesh and results."
          : "It opens read-only: look at its setup, mesh and results. Copy it to your projects to change it or run it."}
      </p>
      <div className="home-actions">
        {verification && onOpenCase !== undefined && (
          <Button kind="main" onClick={onOpenCase} icon={<FileText size={16} aria-hidden="true" />}>
            Case page
          </Button>
        )}
        <Button
          kind={verification && onOpenCase !== undefined ? "plain" : "main"}
          onClick={onOpen}
          icon={<ExternalLink size={16} aria-hidden="true" />}
        >
          {verification && onOpenCase !== undefined ? "Open in the workbench" : "Open"}
        </Button>
      </div>
    </section>
  );
}

/** The details panel while nothing is chosen on the tab. */
export function LibraryDetailsEmpty({ tab }: { tab: LibraryTab }) {
  return (
    <>
      <h2 className="pane-title">Details</h2>
      <p className="pane-empty">
        {tab === "examples"
          ? "Choose an example to see what it shows and how long it takes to solve. Double-click it to open it."
          : "Choose a verification case to see its checks. Double-click it for its page."}
      </p>
    </>
  );
}

/** The details panel on the Examples and Verification tabs: the chosen one, or what to do. */
export function LibraryChoice({
  library,
  tab,
  chosen,
  onOpen,
  onOpenCase,
}: {
  library: Library;
  tab: LibraryTab;
  chosen: string | null;
  onOpen: (id: string) => void;
  /** Opens a verification case's page (M21.6). */
  onOpenCase?: (id: string) => void;
}) {
  const example = library.kind === "ok" ? library.examples.find((e) => e.id === chosen) : undefined;
  return example === undefined ? (
    <LibraryDetailsEmpty tab={tab} />
  ) : (
    <LibraryDetails
      key={example.id}
      example={example}
      onOpen={() => onOpen(example.id)}
      onOpenCase={onOpenCase === undefined ? undefined : () => onOpenCase(example.id)}
    />
  );
}
