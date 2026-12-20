// SPDX-License-Identifier: AGPL-3.0-or-later
// A finished run's raw solver output in a fold of the Run panel (M8.6, ADR-086; M25.7a): results.frd and
// results.dat to download, how long they are kept, a pin that keeps them, and, once the daily
// sweep has removed them, a rerun of the run's own setup that makes them again. Since M21.11
// (ADR-307) all of the run's solver files, input and log too, download as one ZIP.

import type { RunView } from "@clearfea/spec";
import { useState } from "react";
import { pinRun, runBundleUrl, runFileUrl } from "../api/runs";
import { heldProps, useHeld } from "../session/held";
import { Button, Notice } from "../ui";

const RAW_FILES = ["results.frd", "results.dat"] as const;

/** A date the way the run record writes times: fixed, UTC, day only. */
function day(timestamp: string): string {
  return `${timestamp.slice(0, 10)} UTC`;
}

/** Whether a run has raw output to show, or had it before the sweep removed it (M25.7a: its fold). */
export function rawOutputShown(run: Pick<RunView, "status" | "files" | "rawOutput">): boolean {
  return run.status !== "solving" && (RAW_FILES.some((name) => run.files.includes(name)) || run.rawOutput.removedAt !== null);
}

export function RawOutput({
  run,
  requesting,
  onRunChanged,
  onRerun,
  onSignedOut,
}: {
  run: RunView;
  /** True while a run or rerun request is on its way. */
  requesting: boolean;
  onRunChanged: (run: RunView) => void;
  onRerun: (runId: string) => void;
  onSignedOut: (problem: string) => void;
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const raw = run.rawOutput;
  const stored = RAW_FILES.filter((name) => run.files.includes(name));
  if (run.status === "solving" || (stored.length === 0 && raw.removedAt === null)) return null;

  async function pin(pinned: boolean) {
    setBusy(true);
    setProblem(null);
    const reply = await pinRun(run.id, pinned);
    setBusy(false);
    if (reply.kind === "signedOut") return onSignedOut(reply.problem);
    if (reply.kind === "error") return setProblem(reply.problem);
    onRunChanged(reply.value);
  }

  return (
    <section aria-label="Raw solver output">
      {raw.rerunOf !== null && (
        <p className="run-text">This run solved the setup and mesh of an earlier run again, to regenerate its raw output.</p>
      )}
      {raw.removedAt !== null ? (
        <>
          <p className="run-text run-text-strong" data-testid="raw-output-state">
            Removed on {day(raw.removedAt)}, at the end of the retention period, because the run was not pinned. The
            results shown here, the solver input and the log are kept.
          </p>
          <div className="run-buttons">
            <Button onClick={() => onRerun(run.id)} {...heldProps(held, requesting)}>
              Run this setup again
            </Button>
          </div>
          <p className="run-text">
            Solves the setup and mesh of this run again as a new run, which makes the raw output again. Its solver
            time counts like any run's.
          </p>
        </>
      ) : (
        <>
          <p className="run-text run-text-strong" data-testid="raw-output-state">
            {raw.pinned
              ? "Pinned: kept until you unpin the run."
              : raw.keptUntil === null
                ? "Kept."
                : `Kept until ${day(raw.keptUntil)}, then removed unless the run is pinned. Everything else of the run is kept.`}
          </p>
          <p className="run-text run-links">
            {stored.map((name, index) => (
              <span key={name}>
                {index > 0 && " · "}
                <a href={runFileUrl(run.id, name, true)} download>
                  Download {name}
                </a>
              </span>
            ))}
            {stored.length > 0 && (
              <>
                {" · "}
                <a href={runBundleUrl(run.id)} download title="The solver input, its log and the raw output in one ZIP">
                  Download all solver files (ZIP)
                </a>
              </>
            )}
          </p>
          <div className="run-buttons">
            <Button onClick={() => void pin(!raw.pinned)} {...heldProps(held, busy)}>
              {raw.pinned ? "Unpin" : "Pin to keep"}
            </Button>
          </div>
        </>
      )}
      {problem !== null && (
        <Notice kind="error" role="alert">
          {problem}
        </Notice>
      )}
    </section>
  );
}
