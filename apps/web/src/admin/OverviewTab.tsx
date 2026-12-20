// SPDX-License-Identifier: AGPL-3.0-or-later
// The dashboard's Overview (M13.2, ADR-127): the alerts, the solver hosts with their slot tables
// and image tags (M23.1a, ADR-325) and the latest load, the active users today (M19.13b, ADR-191), pause and resume of the queue, and each lane's running and
// waiting jobs. Checked again through the app's one polling loop (ADR-112): 2 s doubling to 30 s
// while nothing changes, paused in hidden tabs.

import type { AdminJob, AdminLane, HostLoadSample, OverviewResponse, SolverHost, SolverHostSlots } from "@clearfea/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchOverview, setQueuePaused } from "../api/admin";
import { ReasonField, reasonOf } from "./Reason";
import type { ApiResult } from "../api/request";
import { usePolling } from "../jobs/usePolling";
import { bytes, duration, percent, since, utc } from "./format";
import { JOB_TYPE_NAMES, STATUS_NAMES } from "./names";
import { Loading } from "../ui/Loading";

type State = { kind: "loading" } | { kind: "loaded"; overview: OverviewResponse } | { kind: "problem"; problem: string };

export function OverviewTab({ onSignedOut }: { onSignedOut: (notice?: string) => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const shown = useRef("");

  /** Shows the answer; returns whether it differs from what was shown. */
  const show = useCallback(
    (result: ApiResult<OverviewResponse>, change: boolean): boolean => {
      if (result.kind === "signedOut") {
        onSignedOut(result.problem);
        return false;
      }
      if (result.kind === "error") {
        if (change) setProblem(result.problem);
        else setState({ kind: "problem", problem: result.problem });
        return false;
      }
      const json = JSON.stringify(result.value);
      const changed = json !== shown.current;
      shown.current = json;
      setState({ kind: "loaded", overview: result.value });
      setProblem(undefined);
      return changed;
    },
    [onSignedOut],
  );

  useEffect(() => {
    fetchOverview().then((result) => show(result, false));
  }, [show]);

  usePolling("overview", async (current) => {
    const result = await fetchOverview();
    return { changed: current() ? show(result, false) : false };
  });

  async function pause(paused: boolean) {
    setBusy(true);
    // A reason is taken, not demanded (M19.9, ADR-186 item 5).
    const result = await setQueuePaused(paused, reasonOf(reason));
    show(result, true);
    if (result.kind === "ok") setReason("");
    setBusy(false);
  }

  if (state.kind === "loading") return <Loading label="Loading…" />;
  if (state.kind === "problem") {
    return (
      <p className="form-problem" role="alert">
        {state.problem}
      </p>
    );
  }
  const { overview } = state;
  return (
    <div className="admin-overview">
      {overview.alerts.length > 0 && (
        <ul className="admin-alerts" aria-label="Alerts">
          {overview.alerts.map((alert) => (
            <li key={alert.kind} className={`admin-alert admin-alert-${alert.level}`} role="alert">
              {alert.message}
            </li>
          ))}
        </ul>
      )}
      <div className="admin-grid">
        <HostsCard machines={overview.machines} hosts={overview.hosts} load={overview.load} />
        <section className="admin-card" aria-label="People">
          <h3 className="sheet-subtitle">People</h3>
          <p className="admin-hours" data-testid="active-today">
            {overview.activeUsersToday === 1 ? "1 active user today" : `${overview.activeUsersToday} active users today`}
          </p>
          <p className="sheet-note">
            Signed in or queued a job since 00:00 UTC. The verification account and the examples' system account are
            not counted.
          </p>
        </section>
        <section className="admin-card" aria-label="Queue">
          <h3 className="sheet-subtitle">Queue</h3>
          {overview.paused ? (
            <p className="sheet-note" data-testid="queue-state">
              <strong>Paused</strong>
              {overview.pausedAt === null ? "" : ` since ${utc(overview.pausedAt)} UTC`}: no job starts. Jobs already
              running finish, and new jobs still queue.
            </p>
          ) : (
            <p className="sheet-note" data-testid="queue-state">
              <strong>Running</strong>: each lane takes the next waiting job as soon as it is free.
            </p>
          )}
          <ReasonField value={reason} onChange={setReason} required={false} />
          <button type="button" disabled={busy} onClick={() => pause(!overview.paused)}>
            {overview.paused ? "Resume the queue" : "Pause the queue"}
          </button>
          {problem && (
            <p className="form-problem" role="alert">
              {problem}
            </p>
          )}
        </section>
      </div>
      {overview.lanes.map((lane) => (
        <LaneCard key={lane.lane} lane={lane} />
      ))}
    </div>
  );
}

const MACHINES_NOTES: Record<OverviewResponse["machines"], string> = {
  vps: "Jobs run on the always-on solver hosts, one job at a time in each slot.",
  cloud: "Jobs run on solver machines started on AWS (parked until production).",
  local: "Jobs here run on the local worker; a solver host shows here once a compute manager checks in.",
};

/** The solver hosts that have checked in, the last first (M12.4; slot tables and tags since M23.1a). */
function HostsCard({
  machines,
  hosts,
  load,
}: {
  machines: OverviewResponse["machines"];
  hosts: SolverHost[];
  load: HostLoadSample | null;
}) {
  return (
    // With a host to show, the card takes the whole row, so a slot table is read without scrolling.
    <section className={hosts.length === 0 ? "admin-card" : "admin-card admin-card-wide"} aria-label="Solver hosts">
      <h3 className="sheet-subtitle">{hosts.length > 1 ? "Solver hosts" : "Solver host"}</h3>
      <p className="sheet-note">{MACHINES_NOTES[machines]}</p>
      {hosts.length === 0 ? (
        <p className="pane-empty">No solver host has checked in.</p>
      ) : (
        <div className="admin-hosts">
          {hosts.map((host) => (
            <HostEntry key={host.host} host={host} load={load !== null && load.host === host.host ? load : null} />
          ))}
        </div>
      )}
    </section>
  );
}

function HostEntry({ host, load }: { host: SolverHost; load: HostLoadSample | null }) {
  return (
    <article className="admin-host-entry" aria-label={`Host ${host.host}`}>
      <p className="admin-host" data-testid="solver-host-state">
        <strong>{host.host}</strong> is {host.online ? "online" : "offline"}: last check-in{" "}
        {duration(host.secondsSinceCheckIn * 1000)} ago ({utc(host.lastSeenAt)} UTC), up since {utc(host.firstSeenAt)} UTC
        {host.managerVersion === null ? "" : `, manager ${host.managerVersion}`}.
      </p>
      <p className="sheet-note" data-testid="solver-host-image">
        {host.imageTag === null ? "Worker image: not reported." : `Worker image: ${host.imageTag}.`}
      </p>
      {host.slots === null ? (
        <p className="sheet-note" data-testid="solver-host-slots">
          No slot table reported: read as one Standard slot for solves and one Light slot for imports, meshes and
          reports.
        </p>
      ) : (
        <SlotTable host={host.host} slots={host.slots} />
      )}
      {load !== null && <LoadFacts load={load} />}
    </article>
  );
}

const SLOT_ORDER: SolverHostSlots["slotClass"][] = ["standard", "quick", "light"];
const SLOT_NAMES: Record<SolverHostSlots["slotClass"], string> = { standard: "Standard", quick: "Quick", light: "Light" };

function SlotTable({ host, slots }: { host: string; slots: SolverHostSlots[] }) {
  const rows = [...slots].sort((a, b) => SLOT_ORDER.indexOf(a.slotClass) - SLOT_ORDER.indexOf(b.slotClass));
  return (
    <>
      <table className="sheet-table admin-slots" aria-label={`Slots of ${host}`}>
        <thead>
          <tr>
            <th>Class</th>
            <th className="sheet-number">Slots</th>
            <th className="sheet-number">CPUs each</th>
            <th>Pinned to</th>
            <th className="sheet-number">Memory each</th>
            <th className="sheet-number">Threads</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.slotClass}>
              <td>{SLOT_NAMES[row.slotClass]}</td>
              <td className="sheet-number">{row.count}</td>
              <td className="sheet-number">{row.cpus}</td>
              <td>{row.cpuSets === undefined ? "–" : row.cpuSets.join("; ")}</td>
              <td className="sheet-number">{bytes(row.memoryBytes)}</td>
              <td className="sheet-number">{row.threads}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.some((row) => row.slotClass === "quick") && (
        <p className="sheet-note">Quick slots stay idle for now: no job is sent to them yet.</p>
      )}
    </>
  );
}

function LoadFacts({ load }: { load: HostLoadSample }) {
  return (
    <dl className="admin-load" aria-label="Host load">
      <div>
        <dt>CPU</dt>
        <dd>{load.cpu === null ? "–" : percent(load.cpu)}</dd>
      </div>
      <div>
        <dt>Load (1, 5, 15 min)</dt>
        <dd>
          {load.load1.toFixed(2)}, {load.load5.toFixed(2)}, {load.load15.toFixed(2)}
        </dd>
      </div>
      <div>
        <dt>Memory used</dt>
        <dd>
          {bytes(load.memoryTotalBytes - load.memoryAvailableBytes)} of {bytes(load.memoryTotalBytes)}
        </dd>
      </div>
      <div>
        <dt>Disk free</dt>
        <dd>
          {bytes(load.diskFreeBytes)} of {bytes(load.diskTotalBytes)}
        </dd>
      </div>
      <div>
        <dt>Job containers</dt>
        <dd>{load.containers}</dd>
      </div>
    </dl>
  );
}

const LANE_NAMES: Record<AdminLane["lane"], string> = { quick: "Quick lane", standard: "Standard lane", light: "Light lane" };
const LANE_NOTES: Record<AdminLane["lane"], string> = {
  quick: "Runs estimated to be short, in Quick slots or a free Standard slot.",
  standard: "Longer runs, in Standard slots.",
  light: "Imports, meshes and reports, in Light slots.",
};

function LaneCard({ lane }: { lane: AdminLane }) {
  const name = LANE_NAMES[lane.lane];
  return (
    <section className="admin-card admin-lane" aria-label={name}>
      <h3 className="sheet-subtitle">
        {name} <span className="admin-when">{LANE_NOTES[lane.lane]}</span>
      </h3>
      {lane.running.length === 0 && lane.queued.length === 0 ? (
        <p className="pane-empty">Nothing running or waiting.</p>
      ) : (
        <table className="sheet-table" aria-label={`${name} jobs`}>
          <thead>
            <tr>
              <th>State</th>
              <th>Job</th>
              <th>User</th>
              <th>Try</th>
              <th>Since</th>
              <th>Worker or place</th>
            </tr>
          </thead>
          <tbody>
            {[...lane.running, ...lane.queued].map((job) => (
              <tr key={job.id}>
                <td>{stateText(job)}</td>
                <td>
                  {JOB_TYPE_NAMES[job.type]} <span className="admin-id">{job.id.slice(0, 8)}</span>
                </td>
                <td>{job.ownerEmail ?? job.ownerId.slice(0, 8)}</td>
                <td>{job.attempt}</td>
                <td>{since(job.claimedAt ?? job.createdAt)}</td>
                <td>{job.status === "queued" ? `#${job.queuePosition ?? "?"} in the queue` : (job.claimedBy ?? "")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function stateText(job: AdminJob): string {
  if (job.status === "running" && job.stage !== null) return `Running: ${job.stage}`;
  return STATUS_NAMES[job.status];
}
