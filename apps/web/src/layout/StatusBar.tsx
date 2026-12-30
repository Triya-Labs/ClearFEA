// SPDX-License-Identifier: AGPL-3.0-or-later
// The status bar along the bottom (SPEC 13.1; M19.2c, ADR-180). Everywhere: whether the API
// answers. In a project's workbench also: the project's units, what is selected in the viewer,
// the job strip and, at the right, the one button that opens the dock: Messages with the counts,
// and Log (M25.8, ADR-348 item 12). The engine versions left it with M25.8: they stay in each
// run's record, and `engineText` below is kept for the About box (M24.5). Profile, Usage, Admin
// and Sign out moved to the title bar's user menu.
// Everywhere, at its right end, the footer of SPEC 17.15 (M22.5a, ADR-323 reading 7, ADR-343): the
// links a server gives (Home, Status, Terms, Privacy), from the page's one read of the
// capabilities, and the running line: ClearFEA's version (M22.41, ADR-427), with the commits that
// are running in its tooltip and in the About box.

import type { Capabilities, RunView } from "@clearfea/spec";
import { ChevronDown, ChevronUp, MessageSquare, MousePointer2, ScrollText } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { siteAddress } from "../api/address";
import { capabilities } from "../api/capabilities";
import { fetchHealth, type HealthState } from "../api/health";
import { REPOSITORY_URL } from "../landing/content";
import { VERSION } from "../version";
import { SeverityIcon } from "./Dock";
import { type Counts, countText, SEVERITIES } from "./messages";

const labels: Record<HealthState["kind"], string> = {
  checking: "Checking API…",
  ok: "API connected",
  degraded: "API running with problems",
  unreachable: "API not reachable",
};

/** "Nothing selected", "Selected: 1 face", "Selected: 3 faces and 2 edges", "Selected: 1 body, 2 faces and 4 vertices". */
export function selectionText(faces: number, edges: number, bodies = 0, vertices = 0): string {
  const part = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [
    ...part(bodies, "body", "bodies"),
    ...part(faces, "face", "faces"),
    ...part(edges, "edge", "edges"),
    ...part(vertices, "vertex", "vertices"),
  ];
  if (parts.length === 0) return "Nothing selected";
  const last = parts.pop();
  return `Selected: ${parts.length === 0 ? last : `${parts.join(", ")} and ${last}`}`;
}

/**
 * The engine versions as a run's record keeps them: those of the run open when it recorded them,
 * else of the newest run that did (a run cancelled before it started records none). Null when no
 * run recorded any. The versions are the solver host's; the browser learns them with a run.
 */
export function engineText(shown: Pick<RunView, "software"> | null, runs: readonly Pick<RunView, "software">[]): string | null {
  const recorded = [...(shown === null ? [] : [shown]), ...runs].find((r) => r.software.calculix !== null || r.software.gmsh !== null);
  if (recorded === undefined) return null;
  const { calculix, gmsh } = recorded.software;
  return [`CalculiX ${calculix ?? "not recorded"}`, `Gmsh ${gmsh ?? "not recorded"}`].join(" · ");
}

/** A server's links in the order the footer shows them, each with the word it is shown under (SPEC 17.15 `links`). */
export const FOOTER_LINKS: readonly { key: keyof Capabilities["links"]; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "status", label: "Status" },
  { key: "terms", label: "Terms" },
  { key: "privacy", label: "Privacy" },
];

/**
 * The address a footer link opens, or null for one that is not shown: an `https://` address or a
 * path on this site, as in a server's words (ADR-339), and nothing else (no script, no other scheme).
 */
export function footerAddress(address: string | undefined): string | null {
  return siteAddress(address);
}

/** A commit as the running line's tooltip and the About box show it: a hash cut to seven characters, anything else as it is. */
export function commitText(commit: string): string {
  return isHash(commit) ? commit.slice(0, 7) : commit;
}

/** Whether a commit is a hash, which alone names a commit of the repository; `development` does not. */
export function isHash(commit: string): boolean {
  return /^[0-9a-f]{7,40}$/.test(commit);
}

/** The source of the version that is running: this repository at the version's release tag. */
export const VERSION_SOURCE = `${REPOSITORY_URL}/tree/v${VERSION}`;

/**
 * The running line's tooltip: the version and the commits that are running, this repository's and
 * a server's own where it gives one, or the version alone while the capabilities have not answered
 * or where they cannot be read.
 */
export function runningTitle(commits: Capabilities["commits"] | null): string {
  const shown = `ClearFEA ${VERSION}`;
  if (commits === null) return shown;
  const { workbench, server } = commits;
  const own = isHash(workbench) ? `${shown}, commit ${commitText(workbench)}` : `${shown}, from a working copy (${workbench}), not from a commit`;
  return server !== undefined && server.trim() !== "" ? `${own}; this site's own code ${commitText(server.trim())}` : own;
}

/**
 * The footer (SPEC 17.15, 18.6): the links the server gives, each in a new tab, once the
 * capabilities answer, then the running line, "ClearFEA" and the version linked to the source at
 * that version's tag (ADR-427), so the source stays one click away. The commits
 * that are running, which the line showed until then, are in its tooltip and in the About box,
 * where this repository's is linked to its source.
 */
function SiteFooter() {
  const [offered, setOffered] = useState<Pick<Capabilities, "links" | "commits"> | null>(null);

  useEffect(() => {
    let current = true;
    capabilities().then((result) => {
      if (current && result.kind === "ok") setOffered(result.value);
    });
    return () => {
      current = false;
    };
  }, []);

  const links = FOOTER_LINKS.flatMap(({ key, label }) => {
    const href = footerAddress(offered?.links[key]);
    return href === null ? [] : [{ label, href }];
  });
  return (
    <span className="status-site">
      {links.length > 0 && (
        <nav className="status-links" aria-label="This site">
          {links.map(({ label, href }) => (
            <a key={label} href={href} target="_blank" rel="noopener noreferrer">
              {label}
            </a>
          ))}
        </nav>
      )}
      <span className="status-running" data-testid="status-running" title={runningTitle(offered?.commits ?? null)}>
        <span>
          ClearFEA{" "}
          <a href={VERSION_SOURCE} target="_blank" rel="noopener noreferrer">
            {VERSION}
          </a>
        </span>
      </span>
    </span>
  );
}

export type WorkbenchStatus = {
  /** The project's unit system list. */
  units: ReactNode;
  /** What the viewer has selected, in words. */
  selection: string;
  /** The job strip. */
  jobs: ReactNode;
  counts: Counts;
  /** Whether the dock is open now. */
  dockOpen: boolean;
  /** Opens the dock on Messages, or folds it when it is open. */
  onMessages: () => void;
};

export function StatusBar({ workbench }: { workbench?: WorkbenchStatus }) {
  const [health, setHealth] = useState<HealthState>({ kind: "checking" });

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal).then(setHealth, () => {
      // Only an abort on unmount lands here; fetchHealth turns every other failure into a state.
    });
    return () => controller.abort();
  }, []);

  // In the workbench an API that answers is a dot, with its words in its name and tooltip; one
  // that does not answer says so in words (M25.8).
  const quiet = workbench !== undefined && (health.kind === "ok" || health.kind === "checking");
  const healthText = (
    <span className="status-health" title={"problems" in health ? health.problems.join(" ") : labels[health.kind]}>
      <span className={`status-dot status-${health.kind}`} aria-hidden="true" />
      <span role="status" className={quiet ? "ui-vh" : undefined}>
        {labels[health.kind]}
      </span>
    </span>
  );

  return (
    <footer className={`pane pane-status${workbench === undefined ? "" : " pane-status-workbench"}`} role="contentinfo" aria-label="Status">
      {workbench === undefined ? (
        <>
          {healthText}
          {"problems" in health &&
            health.problems.map((problem) => (
              <span key={problem} className="status-problem">
                {problem}
              </span>
            ))}
          <SiteFooter />
        </>
      ) : (
        <>
          <div className="status-units">{workbench.units}</div>
          <span className="status-selection" title="What is selected in the viewer">
            <MousePointer2 size={13} aria-hidden="true" />
            <span data-testid="status-selection">{workbench.selection}</span>
          </span>
          {workbench.jobs}
          <span className="status-gap" />
          {/* The dock's one button (SPEC 13.1; ADR-348 item 12): Messages with the counts of what
              there is, and Log. It opens the dock, and folds it again. */}
          <button
            type="button"
            className="status-messages"
            aria-label={`Messages: ${countText(workbench.counts)}`}
            aria-expanded={workbench.dockOpen}
            title={workbench.dockOpen ? `${countText(workbench.counts)}. Hide the dock.` : `${countText(workbench.counts)}. Show them in the dock.`}
            onClick={workbench.onMessages}
          >
            <MessageSquare size={13} aria-hidden="true" />
            <span>Messages</span>
            {SEVERITIES.map((s) =>
              workbench.counts[s] > 0 ? (
                <span key={s} className="status-count ui-figures">
                  <SeverityIcon severity={s} size={13} />
                  {workbench.counts[s]}
                </span>
              ) : null,
            )}
            <ScrollText size={13} aria-hidden="true" />
            <span>Log</span>
            {workbench.dockOpen ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronUp size={13} aria-hidden="true" />}
          </button>
          {healthText}
          <SiteFooter />
        </>
      )}
    </footer>
  );
}
