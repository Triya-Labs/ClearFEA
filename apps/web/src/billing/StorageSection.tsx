// SPDX-License-Identifier: AGPL-3.0-or-later
// Storage on the Usage page (M8.6, ADR-086; M18.4): what the user keeps, by kind, against the
// storage limit, and every run still holding raw solver output, with when it is removed and a
// pin that keeps it. Since M23.5 (SPEC 15.6, ADR-322): what of it is in the trash, which does not
// count; while the rest is at or over the limit, that new uploads and runs are refused and how to
// free space; and the runs whose raw output goes within the notice days, marked in the list.

import {
  countedBytes,
  overLimitLine,
  overStorageLimit,
  rawOutputGoingSoon,
  rawOutputNoticeWords,
  type StorageKind,
  type StorageView,
} from "@clearfea/spec";
import { useCallback, useEffect, useState } from "react";
import { pinRun } from "../api/runs";
import { fetchStorage } from "../api/storage";
import { bytes } from "./bytes";
import { Loading } from "../ui/Loading";
import { heldProps, useHeld } from "../session/held";
import { Button, HelpMark } from "../ui";
import { HardDrive } from "lucide-react";

const KIND_LABELS: Record<StorageKind, string> = {
  geometry: "Geometry (STEP files, topology, display meshes)",
  mesh: "Meshes",
  results: "Results (solver input, logs, viewer files)",
  rawOutput: "Raw solver output (.frd, .dat)",
  report: "Reports, report figures and logo",
};

type State = { kind: "loading" } | { kind: "loaded"; storage: StorageView } | { kind: "problem"; problem: string };

export function StorageSection({ refresh, onSignedOut }: { refresh: number; onSignedOut: (notice?: string) => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await fetchStorage();
    if (result.kind === "signedOut") onSignedOut(result.problem);
    else if (result.kind === "error") setState({ kind: "problem", problem: result.problem });
    else setState({ kind: "loaded", storage: result.value });
  }, [onSignedOut]);

  useEffect(() => {
    void refresh;
    void load();
  }, [load, refresh]);

  async function pin(runId: string, pinned: boolean) {
    setBusy(runId);
    setProblem(null);
    const reply = await pinRun(runId, pinned);
    setBusy(null);
    if (reply.kind === "signedOut") return onSignedOut(reply.problem);
    if (reply.kind === "error") return setProblem(reply.problem);
    await load();
  }

  return (
    <section aria-label="Storage" className="sheet-storage screen-card sheet-card">
      <h3 className="screen-card-title">
        <HardDrive size={16} aria-hidden="true" />
        Storage
        {state.kind === "loaded" && (
          <HelpMark
            label="Storage"
            text={`Geometry, setups, solver input, logs, viewer files and reports are kept permanently. Raw solver output is removed ${state.storage.retentionDays} days after its run ends unless the run is pinned; running the same setup again makes it again. What is in the trash does not count against the limit; it is removed for good at the end of its time there.`}
          />
        )}
      </h3>
      {state.kind === "loading" && <Loading label="Loading storage…" />}
      {state.kind === "problem" && (
        <p className="form-problem" role="alert">
          {state.problem}
        </p>
      )}
      {state.kind === "loaded" && (
        <Loaded storage={state.storage} busy={busy} onPin={(runId, pinned) => void pin(runId, pinned)} />
      )}
      {problem !== null && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function Loaded({ storage, busy, onPin }: { storage: StorageView; busy: string | null; onPin: (runId: string, pinned: boolean) => void }) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const counted = countedBytes(storage);
  const over = overStorageLimit(storage);
  const going = rawOutputGoingSoon(storage.runs, storage.noticeDays, new Date());
  const soon = new Set(going.map((run) => run.id));
  const notice = rawOutputNoticeWords(going);
  return (
    <>
      <dl className="sheet-totals screen-figures">
        <div>
          <dt>Stored</dt>
          <dd data-testid="storage-used">{bytes(storage.usedBytes)}</dd>
        </div>
        <div>
          <dt>In the trash</dt>
          <dd data-testid="storage-trash">{bytes(storage.trashBytes)}</dd>
        </div>
        <div>
          <dt>Counted against the limit</dt>
          <dd data-testid="storage-counted">{bytes(counted)}</dd>
        </div>
        <div>
          <dt>Storage limit</dt>
          <dd data-testid="storage-limit">{bytes(storage.freeBytes)}</dd>
        </div>
      </dl>
      {over && (
        <p className="sheet-warning" data-testid="storage-over-limit">
          {overLimitLine(counted, storage.freeBytes)}
        </p>
      )}
      <table className="screen-table" aria-label="Storage by kind">
        <thead>
          <tr>
            <th>Kind</th>
            <th className="sheet-number">Files</th>
            <th className="sheet-number">Size</th>
          </tr>
        </thead>
        <tbody>
          {storage.parts.map((part) => (
            <tr key={part.kind}>
              <td>{KIND_LABELS[part.kind]}</td>
              <td className="sheet-number">{part.files.toLocaleString("en-US")}</td>
              <td className="sheet-number">{bytes(part.bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4 className="sheet-subtitle">Runs holding raw solver output</h4>
      {notice !== null && (
        <p className="sheet-warning" data-testid="storage-raw-going">
          {notice}
        </p>
      )}
      {storage.runs.length === 0 ? (
        <p className="pane-empty">None.</p>
      ) : (
        <table className="screen-table" aria-label="Raw solver output">
          <thead>
            <tr>
              <th>Run</th>
              <th>Kept</th>
              <th className="sheet-number">Size</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {storage.runs.map((run) => (
              <tr key={run.id}>
                <td>
                  Run of “{run.simulationName}”, started {utc(run.startedAt)} UTC
                </td>
                <td>
                  {run.pinned ? "Pinned" : run.keptUntil === null ? "" : `Until ${run.keptUntil.slice(0, 10)}`}
                  {soon.has(run.id) && <strong className="sheet-soon"> · removed soon</strong>}
                </td>
                <td className="sheet-number">{bytes(run.bytes)}</td>
                <td>
                  <Button kind="quiet" {...heldProps(held, busy !== null)} onClick={() => onPin(run.id, !run.pinned)}>
                    {run.pinned ? "Unpin" : "Pin"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function utc(timestamp: string): string {
  return timestamp.slice(0, 19).replace("T", " ");
}
