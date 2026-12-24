// SPDX-License-Identifier: AGPL-3.0-or-later
// The project's job status strip (M15.1, ADR-115; in the status bar since M19.2c): every import,
// mesh, run and report of the open project that has not finished, with its place in the queue (a
// run's with its lane and expected start, M23.2b) or its stage, and those that finished in the
// last day. It loads when the project opens and whenever the workbench says a
// job may have started or ended; it asks again on its own only while one of its jobs has not
// finished, through the shared polling hook (ADR-112). Selecting a job opens what it works on.

import type { JobType, ProjectJob } from "@clearfea/spec";
import { CircleCheck, CircleX, Clock, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { fetchProjectJobs } from "../api/projects";
import type { ApiResult } from "../api/request";
import { usePolling } from "../jobs/usePolling";
import { ordinal } from "../jobs/waitWords";
import { startWords } from "../setup/lanes";

const TYPE_LABELS: Record<JobType, string> = {
  noop: "Test job",
  import: "Import",
  prepare: "Prepare",
  mesh: "Mesh",
  solve: "Run",
  report: "Report",
};

/** How many jobs the strip shows; the rest are counted. */
const SHOWN = 6;

/** Where the job is, in a few words. */
export function jobState(job: ProjectJob): string {
  // Asked to stop, and its worker has not yet (M24.36).
  if (job.wait?.cancelling === true) return "cancelling";
  switch (job.status) {
    case "queued": {
      const wait = job.wait;
      if (wait?.machineStarting) return "waiting for a machine";
      // A run's lane (SPEC 10.4, 10.6; M23.2b) and when it is expected to start, where the server
      // says: "quick lane, 2nd in the queue, starts in about 3 minutes".
      const lane = job.type === "solve" && (wait?.lane === "quick" || wait?.lane === "standard") ? `${wait.lane} lane` : null;
      const place = wait?.queuePosition != null ? `${ordinal(wait.queuePosition)} in the queue` : "queued";
      // A run no solver slot of the machines taking work holds has no start time (M24.24, ADR-383).
      const start =
        wait?.noSlotHolds === true
          ? "no slot has enough memory"
          : wait?.expectedStartSeconds !== undefined
            ? `starts ${startWords(wait.expectedStartSeconds)}`
            : null;
      return [lane, place, start].filter((part) => part !== null).join(", ");
    }
    case "claimed":
      return "starting";
    case "running":
      return job.stage ?? "running";
    case "succeeded":
      return "done";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "stopped_at_limit":
      return "stopped at its limit";
  }
}

const active = (job: ProjectJob) => job.finishedAt === null;

/** A key that changes whenever a job's status or stage does. */
function signature(jobs: readonly ProjectJob[]): string {
  return jobs.map((j) => `${j.id}:${j.status}:${j.stage ?? ""}:${j.wait?.queuePosition ?? ""}:${j.wait?.expectedStartSeconds ?? ""}:${j.wait?.noSlotHolds ?? ""}:${j.wait?.cancelling ?? ""}`).join("|");
}

/**
 * The project's jobs as the strip shows them, and what went wrong reading them. The Messages pane
 * reads the same list (M19.2c), so the strip and the pane never disagree.
 */
export function useProjectJobs(
  projectId: string,
  /** Changes whenever the workbench sees a job start or end, so the list loads again. */
  refresh: string,
  onSignedOut: (problem: string) => void,
): { jobs: ProjectJob[] | null; problem: string | undefined } {
  const [jobs, setJobs] = useState<ProjectJob[] | null>(null);
  const [problem, setProblem] = useState<string>();

  const load = useCallback(async (): Promise<ProjectJob[] | null> => {
    const result: ApiResult<ProjectJob[]> = await fetchProjectJobs(projectId);
    if (result.kind === "ok") return result.value;
    if (result.kind === "signedOut") onSignedOut(result.problem);
    setProblem(result.problem);
    return null;
  }, [projectId, onSignedOut]);

  useEffect(() => {
    void refresh;
    let current = true;
    void load().then((next) => {
      if (current && next !== null) {
        setProblem(undefined);
        setJobs(next);
      }
    });
    return () => {
      current = false;
    };
  }, [load, refresh]);

  const unfinished = (jobs ?? []).filter(active);
  usePolling(unfinished.length > 0 ? unfinished.map((j) => j.id).join(",") : null, async (current) => {
    const next = await load();
    if (!current() || next === null) return { changed: false };
    const changed = signature(next) !== signature(jobs ?? []);
    setJobs(next);
    const hints = next.flatMap((j) => (j.wait ? [j.wait.retryAfter] : []));
    return { changed, retryAfter: hints.length > 0 ? Math.min(...hints) : undefined };
  });
  return { jobs, problem };
}

/** The strip itself, in the status bar since M19.2c (SPEC 13.1). */
export function JobStrip({
  jobs,
  problem,
  onOpen,
}: {
  jobs: ProjectJob[] | null;
  problem: string | undefined;
  onOpen: (job: ProjectJob) => void;
}) {
  const shown = (jobs ?? []).slice(0, SHOWN);
  const more = (jobs?.length ?? 0) - shown.length;
  return (
    <section className="job-strip" aria-label="Jobs">
      <span className="job-strip-title">Jobs</span>
      {problem !== undefined && jobs === null && <span className="job-strip-empty">{problem}</span>}
      {jobs !== null && jobs.length === 0 && <span className="job-strip-empty">No jobs in the last day.</span>}
      <ul className="job-strip-list">
        {shown.map((job) => {
          const Icon =
            job.status === "succeeded"
              ? CircleCheck
              : active(job)
                ? job.status === "queued"
                  ? Clock
                  : LoaderCircle
                : CircleX;
          const words = `${TYPE_LABELS[job.type]}, ${job.label}: ${jobState(job)}`;
          return (
            <li key={job.id}>
              <button
                type="button"
                className={`job-chip job-chip-${active(job) ? "active" : job.status === "succeeded" ? "done" : "ended"}`}
                title={job.failureMessage ?? words}
                aria-label={words}
                onClick={() => onOpen(job)}
              >
                <Icon size={13} strokeWidth={2} aria-hidden="true" className={job.status === "running" ? "spin" : undefined} />
                <span className="job-chip-type">{TYPE_LABELS[job.type]}</span>
                <span className="job-chip-label">{job.label}</span>
                <span className="job-chip-state">{jobState(job)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {more > 0 && <span className="job-strip-empty">and {more} more</span>}
    </section>
  );
}
