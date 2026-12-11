// SPDX-License-Identifier: AGPL-3.0-or-later
// The status bar along the bottom (SPEC 13.1; M19.2c, ADR-180). Everywhere: whether the API
// answers. In a project's workbench also: the project's units, what is selected in the viewer,
// the job strip, the count of messages (which opens the dock's Messages) and the engine versions
// of the run open. Profile, Usage, Admin and Sign out moved to the title bar's user menu.

import type { RunView } from "@clearfea/spec";
import { Cpu, MousePointer2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { fetchHealth, type HealthState } from "../api/health";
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
        </>
      )}
    </footer>
  );
}
