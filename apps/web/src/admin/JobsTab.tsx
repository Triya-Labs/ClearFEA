// SPDX-License-Identifier: AGPL-3.0-or-later
// The dashboard's Jobs and runs (M13.2, ADR-127): every user's jobs, newest first, by status,
// type, user and day; a job's details with its tries' statistics (M12.3) and its log; and the admin's cancel
// (uncharged, at once) and re-queue (for a job whose worker hangs), each with the reason the admin
// states (M19.9, ADR-186); and the reclassify of a failure of the user's setup as a fault in
// ClearFEA, which returns the job's solver time (M19.13a, ADR-189). Read when opened, filtered or
// refreshed, not polled.

import type { AdminJob, JobTry } from "@clearfea/spec";
import { useCallback, useEffect, useState } from "react";
import { adminJobAction, fetchAdminJobLog, fetchAdminJobs, fetchJobTries } from "../api/admin";
import { ReasonField, reasonOf } from "./Reason";
import type { ApiResult } from "../api/request";
import { ANY_USER_OR_DAY, dayBounds, type UserAndDays, UserAndDayFilters } from "./filters";
import { bytes, duration, hours, utc } from "./format";
import { JOB_TYPE_NAMES, STATUS_NAMES } from "./names";
import { Loading } from "../ui/Loading";
import { EmptyState } from "../ui/EmptyState";
import { SearchX } from "lucide-react";

const PAGE = 50;

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Any status" },
  { value: "active", label: "Queued or running" },
  ...(["queued", "running", "succeeded", "failed", "cancelled", "stopped_at_limit"] as const).map((status) => ({
    value: status,
    label: STATUS_NAMES[status],
  })),
];

const TYPE_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Any type" },
  ...(["solve", "mesh", "import", "report", "noop"] as const).map((type) => ({ value: type, label: JOB_TYPE_NAMES[type] })),
];

type Signed = { onSignedOut: (notice?: string) => void };

export function JobsTab({ onSignedOut }: Signed) {
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [userAndDays, setUserAndDays] = useState<UserAndDays>(ANY_USER_OR_DAY);
  const [jobs, setJobs] = useState<AdminJob[] | null>(null);
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const [selected, setSelected] = useState<string | null>(null);

  /** The value of an answer, or undefined after saying what went wrong. */
  const answerOf = useCallback(
    <T,>(result: ApiResult<T>): T | undefined => {
      if (result.kind === "signedOut") onSignedOut(result.problem);
      else if (result.kind === "error") setProblem(result.problem);
      else {
        setProblem(undefined);
        return result.value;
      }
      return undefined;
    },
    [onSignedOut],
  );

  const load = useCallback(async () => {
    const answer = answerOf(
      await fetchAdminJobs({ status, type, user: userAndDays.user, ...dayBounds(userAndDays), limit: PAGE }),
    );
    if (answer === undefined) return;
    setJobs(answer.jobs);
    setMore(answer.jobs.length === PAGE);
  }, [status, type, userAndDays, answerOf]);

  useEffect(() => {
    void load();
  }, [load]);

  async function older() {
    const last = jobs?.[jobs.length - 1];
    if (last === undefined) return;
    const { since } = dayBounds(userAndDays);
    const answer = answerOf(
      await fetchAdminJobs({ status, type, user: userAndDays.user, since, before: last.createdAt, limit: PAGE }),
    );
    if (answer === undefined) return;
    setJobs([...(jobs ?? []), ...answer.jobs]);
    setMore(answer.jobs.length === PAGE);
  }

  /** Puts a job the admin acted on in the list as it is now. */
  function replaced(job: AdminJob) {
    setJobs((list) => list?.map((j) => (j.id === job.id ? job : j)) ?? null);
  }

  const chosen = jobs?.find((job) => job.id === selected) ?? null;
  return (
    <div className="admin-jobs">
      <div className="admin-filters">
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUS_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Type</span>
          <select value={type} onChange={(event) => setType(event.target.value)}>
            {TYPE_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <UserAndDayFilters value={userAndDays} onChange={setUserAndDays} onSignedOut={onSignedOut} />
        <button type="button" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
      {jobs === null ? (
        <Loading label="Loading…" />
      ) : jobs.length === 0 ? (
        <EmptyState icon={SearchX} title="No jobs match.">
          Widen the filters above.
        </EmptyState>
      ) : (
        <section className="admin-card" aria-label="Jobs">
          <table className="sheet-table admin-jobs-table" aria-label="Jobs">
            <thead>
              <tr>
                <th>Queued (UTC)</th>
                <th>Job</th>
                <th>User</th>
                <th>Status</th>
                <th className="sheet-number">Try</th>
                <th>Worker</th>
                <th className="sheet-number">Peak memory</th>
                <th className="sheet-number">Measured</th>
                <th>Failure</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id} aria-selected={job.id === selected}>
                  <td>{utc(job.createdAt)}</td>
                  <td>
                    {JOB_TYPE_NAMES[job.type]} <span className="admin-id">{job.id.slice(0, 8)}</span>
                  </td>
                  <td>{job.ownerEmail ?? job.ownerId.slice(0, 8)}</td>
                  <td>{statusText(job)}</td>
                  <td className="sheet-number">{job.attempt}</td>
                  <td>{job.claimedBy ?? ""}</td>
                  <td className="sheet-number">{job.peakMemoryBytes === null ? "" : bytes(job.peakMemoryBytes)}</td>
                  <td className="sheet-number">{job.billedSeconds === null ? "" : hours(job.billedSeconds)}</td>
                  <td>{job.failureCause === null ? "" : `${job.failureCause} (${faultName(job)})`}</td>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      aria-label={`Details of job ${job.id}`}
                      onClick={() => setSelected(job.id === selected ? null : job.id)}
                    >
                      {job.id === selected ? "Close" : "Details"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {more && (
            <button type="button" className="admin-older" onClick={() => void older()}>
              Older jobs
            </button>
          )}
        </section>
      )}
      {chosen !== null && (
        <JobDetails key={chosen.id} job={chosen} answerOf={answerOf} onChanged={replaced} />
      )}
    </div>
  );
}

function faultName(job: AdminJob): string {
  if (job.reclassified !== null) return "ClearFEA, reclassified";
  return job.failureCategory === "user_fault" ? "the user's setup" : "ClearFEA";
}

/** A failure of the user's setup that counted its time can be reclassified once (ADR-189). */
function reclassifiable(job: AdminJob): boolean {
  return (
    job.status === "failed" &&
    job.failureCategory === "user_fault" &&
    job.reclassified === null &&
    (job.type === "mesh" || job.type === "solve")
  );
}

type Action = "cancel" | "requeue" | "reclassify";

const QUESTION: Record<Action, string> = {
  cancel: "End this job now? Its user is told the administrator stopped it, and no solver time is counted.",
  requeue: "Take this job from its worker and queue it again? It starts over, and the stopped try is not counted.",
  reclassify:
    "Reclassify this failure as a fault in ClearFEA? The solver time it used is returned to its user, once. The user reads your reason on the run.",
};

const YES: Record<Action, string> = {
  cancel: "Yes, cancel it",
  requeue: "Yes, queue it again",
  reclassify: "Yes, reclassify it",
};

function statusText(job: AdminJob): string {
  const name = STATUS_NAMES[job.status];
  if (job.status === "queued" && job.queuePosition !== null) return `${name}, #${job.queuePosition}`;
  if (job.status === "running" && job.stage !== null) return `${name}: ${job.stage}`;
  if (job.stopRequested !== null) return `${name}, stopping`;
  return name;
}

type AnswerOf = <T>(result: ApiResult<T>) => T | undefined;

/** One job: what it is, its tries, its log, and the admin's cancel, re-queue and reclassify. */
function JobDetails({ job, answerOf, onChanged }: { job: AdminJob; answerOf: AnswerOf; onChanged: (job: AdminJob) => void }) {
  const [tries, setTries] = useState<JobTry[] | null>(null);
  const [log, setLog] = useState<{ text: string; next: number; more: boolean } | null>(null);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    const [triesAnswer, logAnswer] = await Promise.all([fetchJobTries(job.id), fetchAdminJobLog(job.id, 0)]);
    setTries(answerOf(triesAnswer)?.tries ?? []);
    setLog(answerOf(logAnswer) ?? null);
  }, [job.id, answerOf]);

  useEffect(() => {
    void read();
  }, [read]);

  async function readMore() {
    if (log === null) return;
    const answer = answerOf(await fetchAdminJobLog(job.id, log.next));
    if (answer !== undefined) setLog({ text: log.text + answer.text, next: answer.next, more: answer.more });
  }

  function confirm(action: Action | null) {
    setConfirming(action);
    setReason("");
  }

  async function act(action: Action) {
    const stated = reasonOf(reason);
    if (stated === undefined) return;
    setBusy(true);
    const answer = answerOf(await adminJobAction(job.id, action, stated));
    setBusy(false);
    confirm(null);
    if (answer === undefined) return;
    onChanged(answer.job);
    await read();
  }

  const active = job.status === "queued" || job.status === "claimed" || job.status === "running";
  const held = job.status === "claimed" || job.status === "running";
  return (
    <section className="admin-card admin-job" aria-label="Job details">
      <h3 className="sheet-subtitle">
        {JOB_TYPE_NAMES[job.type]} job <span className="admin-id">{job.id}</span>
      </h3>
      <dl className="admin-facts">
        <div>
          <dt>Status</dt>
          <dd data-testid="job-status">{statusText(job)}</dd>
        </div>
        <div>
          <dt>User</dt>
          <dd>{job.ownerEmail ?? job.ownerId}</dd>
        </div>
        <div>
          <dt>Works on</dt>
          <dd>{job.targetId ?? "nothing"}</dd>
        </div>
        <div>
          <dt>Machine size</dt>
          <dd>{job.machineSize ?? "none"}</dd>
        </div>
        <div>
          <dt>Queued, started, ended (UTC)</dt>
          <dd>
            {utc(job.createdAt)}, {job.claimedAt === null ? "–" : utc(job.claimedAt)},{" "}
            {job.finishedAt === null ? "–" : utc(job.finishedAt)}
          </dd>
        </div>
      </dl>
      {job.failureMessage !== null && <p className="sheet-note">The user was told: {job.failureMessage}</p>}
      {job.reclassified !== null && (
        <p className="sheet-note" data-testid="job-reclassified">
          Reclassified as a fault in ClearFEA at {utc(job.reclassified.at)} UTC by{" "}
          {job.reclassified.byEmail ?? job.reclassified.byId}; {job.reclassified.seconds} s of solver time returned. Reason:{" "}
          {job.reclassified.reason}
        </p>
      )}
      {(active || reclassifiable(job)) && (
        <div className="admin-actions">
          {confirming === null ? (
            <>
              {active && (
                <button type="button" disabled={busy} onClick={() => confirm("cancel")}>
                  Cancel job
                </button>
              )}
              {held && job.stopRequested === null && (
                <button type="button" disabled={busy} onClick={() => confirm("requeue")}>
                  Queue again
                </button>
              )}
              {reclassifiable(job) && (
                <button type="button" disabled={busy} onClick={() => confirm("reclassify")}>
                  Reclassify as a fault in ClearFEA
                </button>
              )}
            </>
          ) : (
            <>
              <span>{QUESTION[confirming]}</span>
              <ReasonField value={reason} onChange={setReason} required />
              <button type="button" disabled={busy || reasonOf(reason) === undefined} onClick={() => void act(confirming)}>
                {YES[confirming]}
              </button>
              <button type="button" className="link-button" disabled={busy} onClick={() => confirm(null)}>
                Keep it
              </button>
            </>
          )}
        </div>
      )}
      <h4 className="admin-subhead">Tries</h4>
      {tries === null ? (
        <Loading label="Loading…" />
      ) : tries.length === 0 ? (
        <p className="pane-empty">No worker has taken it yet.</p>
      ) : (
        <table className="sheet-table" aria-label="Tries">
          <thead>
            <tr>
              <th className="sheet-number">Try</th>
              <th>Worker</th>
              <th className="sheet-number">Waited</th>
              <th>Stages</th>
              <th>Ended</th>
              <th className="sheet-number">Elements</th>
              <th>Solver</th>
              <th className="sheet-number">Peak memory</th>
              <th className="sheet-number">CPU</th>
            </tr>
          </thead>
          <tbody>
            {tries.map((t) => (
              <tr key={`${t.attempt}-${t.workerId}`}>
                <td className="sheet-number">{t.attempt}</td>
                <td>{t.host === null ? t.workerId : `${t.workerId} (${t.lane ?? ""})`}</td>
                <td className="sheet-number">{duration(t.queueWaitMs)}</td>
                <td>
                  {Object.entries(t.stageMs)
                    .map(([stage, ms]) => `${stage} ${duration(ms)}`)
                    .join(", ")}
                </td>
                <td>{t.status === null ? "running" : t.failureCause === null ? t.status : `${t.status}: ${t.failureCause}`}</td>
                <td className="sheet-number">{t.elements ?? ""}</td>
                <td>{t.solver ?? ""}</td>
                <td className="sheet-number">{t.peakMemoryBytes === null ? "" : bytes(t.peakMemoryBytes)}</td>
                <td className="sheet-number">{t.cpuSeconds === null ? "" : `${Math.round(t.cpuSeconds)} s`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h4 className="admin-subhead">Log</h4>
      {log === null ? (
        <Loading label="Loading…" />
      ) : log.text === "" ? (
        <p className="pane-empty">The job has written no log.</p>
      ) : (
        <pre className="admin-log" role="log" aria-label="Job log">
          {log.text}
        </pre>
      )}
      {log?.more && (
        <button type="button" onClick={() => void readMore()}>
          More of the log
        </button>
      )}
    </section>
  );
}
