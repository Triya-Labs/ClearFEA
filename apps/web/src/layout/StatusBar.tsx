// SPDX-License-Identifier: AGPL-3.0-or-later
// The status bar along the bottom (SPEC 13.1; M19.2c, ADR-180). Everywhere: whether the API
// answers. In a project's workbench also: the project's units, what is selected in the viewer,
// the job strip, the count of messages (which opens the dock's Messages) and the engine versions
// of the run open. Profile, Usage, Admin and Sign out moved to the title bar's user menu.
// Everywhere, at its right end, the footer of SPEC 17.15 (M22.5a, ADR-323 reading 7, ADR-343): the
// links a server gives (Home, Status, Terms, Privacy) and the running line, both from the page's
// one read of the capabilities.

import type { Capabilities, RunView } from "@clearfea/spec";
import { Cpu, MousePointer2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { capabilities } from "../api/capabilities";
import { fetchHealth, type HealthState } from "../api/health";
import { REPOSITORY_URL } from "../landing/content";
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
  if (address === undefined) return null;
  const trimmed = address.trim();
  if (/^https:\/\/[^\s/@]+(\/\S*)?$/.test(trimmed)) return trimmed;
  if (/^\/(?![/\\])\S*$/.test(trimmed)) return trimmed;
  return null;
}

/** A commit as the running line shows it: a hash cut to seven characters, anything else as it is. */
export function commitText(commit: string): string {
  return isHash(commit) ? commit.slice(0, 7) : commit;
}

/** Whether a commit is a hash, which alone names a commit of the repository; `development` does not. */
function isHash(commit: string): boolean {
  return /^[0-9a-f]{7,40}$/.test(commit);
}

/**
 * The footer (SPEC 17.15, 18.6): the links the server gives, each in a new tab, then the running
 * line, "ClearFEA" and this repository's commit, linked to that commit, with the server's own
 * commit beside it where it gives one, unlinked. Nothing until the capabilities answer, and
 * nothing where they cannot be read.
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

  if (offered === null) return null;
  const links = FOOTER_LINKS.flatMap(({ key, label }) => {
    const href = footerAddress(offered.links[key]);
    return href === null ? [] : [{ label, href }];
  });
  const { workbench, server } = offered.commits;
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
      <span className="status-running" data-testid="status-running">
        <span title={isHash(workbench) ? "The commit of ClearFEA that is running" : "ClearFEA is running from a working copy, not from a commit"}>
          ClearFEA{" "}
          {isHash(workbench) ? (
            <a href={`${REPOSITORY_URL}/commit/${workbench}`} target="_blank" rel="noopener noreferrer">
              {commitText(workbench)}
            </a>
          ) : (
            workbench
          )}
        </span>
        {server !== undefined && server.trim() !== "" && <span title="This site's own commit">this site {commitText(server.trim())}</span>}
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
  /** Opens the dock's Messages. */
  onMessages: () => void;
  /** The engine versions of the runs, or null when no run recorded any. */
  engines: string | null;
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

  const healthText = (
    <span className="status-health" title={"problems" in health ? health.problems.join(" ") : labels[health.kind]}>
      <span className={`status-dot status-${health.kind}`} aria-hidden="true" />
      <span role="status">{labels[health.kind]}</span>
    </span>
  );

  return (
    <footer className="pane pane-status" role="contentinfo" aria-label="Status">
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
          <button
            type="button"
            className="status-messages"
            aria-label={`Messages: ${countText(workbench.counts)}`}
            title={`${countText(workbench.counts)}. Show them in the dock.`}
            onClick={workbench.onMessages}
          >
            {SEVERITIES.map((s) => (
              <span key={s} className={`status-count${workbench.counts[s] > 0 ? "" : " status-count-none"}`}>
                <SeverityIcon severity={s} size={13} />
                {workbench.counts[s]}
              </span>
            ))}
          </button>
          <span className="status-engines" title="The engine versions the runs were solved and meshed with, as their records keep them">
            <Cpu size={13} aria-hidden="true" />
            <span data-testid="status-engines">{workbench.engines ?? "Engine versions show with a run"}</span>
          </span>
          {healthText}
          <SiteFooter />
        </>
      )}
    </footer>
  );
}
