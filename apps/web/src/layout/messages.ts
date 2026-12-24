// SPDX-License-Identifier: AGPL-3.0-or-later
// The Messages pane's list (SPEC 13.1, M19.2c, ADR-180): the problems the workbench already
// reports, gathered in one place. Nothing here finds a new problem.
//
// - The pre-run checks: what stops the open setup from being run, each with the tree node that
//   fixes it. One the tree marks as an error is an error; any other is a warning, as the tree's
//   yellow mark is. The tree's marks hold the checks of the model too, such as supports that leave
//   the part free to move (`withStops`, setup/preRunChecks.ts; M22.34). A reason that names no node
//   ("wait until all changes are saved") follows every edit and is left to the simulation
//   control's own list.
// - The project's jobs of the last day, as the job strip lists them: one that failed is an
//   error, one stopped at its limit a warning, one cancelled an info message.
//
// - The last run's Warnings about the bonds (SPEC 7.1, M20.13b): a bond whose nodes stayed
//   unmatched, a face that followed in two bonds. Each points at Connections, whose row then
//   carries the orange outline.
// - The geometry check's notes (M20.38, ADR-268): faces of the file in no solid that the model
//   leaves out, as an info message that points at Check geometry.
//
// - What stopped a mesh (SPEC 4.5, M20.9d, ADR-304): a failed mesh job's message carries the
//   evidence the worker sent with it, and the pre-run message of a mesh whose elements fail the
//   quality gate carries the evidence of its failed elements (`failures.ts`). The bodies of the
//   mesh runs use that were not swept and kept tetrahedra are an info message with theirs. The Dock
//   shows what it names under the message, with its actions; App.tsx takes them.
//
// Only a job's message is new news: it pops for 5 s (the Dock). A pre-run message follows the
// user's own edits and is shown in the pane and counted, without popping.
//
// A tree row that a warning points at carries the orange outline of SPEC 13.6 (M19.12d, ADR-208):
// warnedRows says which.

import type { FailureEvidence, JobType, ProjectJob } from "@clearfea/spec";
import type { RunBlocker } from "../setup/RunPanel";
import type { ItemStatus } from "../setup/spec";

export type Severity = "error" | "warning" | "info";

export const SEVERITIES: readonly Severity[] = ["error", "warning", "info"];

/** Where a message's "Go to object" leads: a tree node, or what a job worked on. */
export type MessageTarget = { kind: "item"; item: string } | { kind: "job"; job: ProjectJob };

export type Message = {
  /** Stays the same while the message does, so a new one can be told from one seen before. */
  id: string;
  severity: Severity;
  text: string;
  /** Who reports it: "Pre-run check", or the job's kind. */
  source: string;
  target: MessageTarget;
  /** What "Go to object" opens, in words. */
  object: string;
  /** What stopped a mesh, for a failed mesh job or a mesh that fails the quality gate (SPEC 4.5). */
  evidence?: FailureEvidence;
};

export const JOB_SOURCES: Record<JobType, string> = {
  noop: "Test job",
  import: "Import",
  prepare: "Prepare",
  mesh: "Mesh",
  solve: "Run",
  report: "Report",
};

/** The source of a message the checks before a run make. */
const PRE_RUN_CHECK = "Pre-run check";

/** The source of a note of the geometry check (SPEC 3.2). */
export const GEOMETRY_CHECK = "Geometry check";

/** A note about the mesh runs use, which stops nothing, with what it names (SPEC 4.5, M20.9d): info unless it says otherwise. */
export type MeshNote = { id: string; text: string; item: string; severity?: "info" | "warning"; evidence?: FailureEvidence };

/** The messages of the pre-run checks and of the project's jobs, errors first. */
export function messagesOf({
  blockers,
  statuses,
  jobs,
  objectOf,
  checks = [],
  runWarnings = [],
  geometryNotes = [],
  meshNotes = [],
}: {
  /** What stops the open setup from being run now. */
  blockers: readonly RunBlocker[];
  /** The tree's marks, to tell an error from a missing input. */
  statuses: ReadonlyMap<string, ItemStatus>;
  /** The project's jobs as the job strip lists them. */
  jobs: readonly ProjectJob[];
  /** A tree node's name. */
  objectOf: (item: string) => string;
  /**
   * The Warnings and notes before the next run, each naming the tree node it concerns (M20.29;
   * M21.8, ADR-310): a Warning unless it says it is a note.
   */
  checks?: readonly { id: string; text: string; item: string; severity?: "warning" | "info" }[];
  /** Warnings the last run reported about the setup, each with the tree node it concerns (M20.13b). */
  runWarnings?: readonly { id: string; text: string; item: string }[];
  /**
   * Notes of the geometry check, which stop nothing; each names the panel that says more (M20.38).
   * Info unless it says otherwise: a part that intersects itself is a Warning (M22.38).
   */
  geometryNotes?: readonly { id: string; text: string; item: string; severity?: "info" | "warning" }[];
  /** Notes about the mesh runs use, which stop nothing, with what they name (SPEC 4.5's second and fourth rows, M20.9d). */
  meshNotes?: readonly MeshNote[];
}): Message[] {
  const fromBlockers = blockers.flatMap((blocker): Message[] => {
    if (blocker.item === null) return [];
    return [
      {
        id: `check:${blocker.item}:${blocker.message}`,
        severity: statuses.get(blocker.item)?.mark === "error" ? "error" : "warning",
        text: blocker.message,
        source: PRE_RUN_CHECK,
        target: { kind: "item", item: blocker.item },
        object: objectOf(blocker.item),
        ...(blocker.evidence === undefined ? {} : { evidence: blocker.evidence }),
      },
    ];
  });
  const fromJobs = jobs.flatMap((job): Message[] => {
    const what = `${JOB_SOURCES[job.type]} "${job.label}"`;
    const reason = job.failureMessage === null || job.failureMessage === "" ? "" : ` ${job.failureMessage}`;
    const message = (severity: Severity, text: string): Message[] => [
      {
        id: `job:${job.id}:${job.status}`,
        severity,
        text,
        source: JOB_SOURCES[job.type],
        target: { kind: "job", job },
        object: job.label,
        ...(job.failureEvidence === undefined ? {} : { evidence: job.failureEvidence }),
      },
    ];
    switch (job.status) {
      case "failed":
        return message("error", `${what} failed.${reason}`);
      case "stopped_at_limit":
        return message("warning", `${what} was stopped at its limit.${reason}`);
      case "cancelled":
        return message("info", `${what} was cancelled.`);
      default:
        return [];
    }
  });
  const fromChecks = checks.map(
    (w): Message => ({
      id: `pre-run:${w.id}`,
      severity: w.severity ?? "warning",
      text: w.text,
      source: PRE_RUN_CHECK,
      target: { kind: "item", item: w.item },
      object: objectOf(w.item),
    }),
  );
  const fromRun = runWarnings.map(
    (w): Message => ({
      id: `run:${w.id}`,
      severity: "warning",
      text: w.text,
      source: JOB_SOURCES.solve,
      target: { kind: "item", item: w.item },
      object: objectOf(w.item),
    }),
  );
  const fromGeometry = geometryNotes.map(
    (n): Message => ({
      id: `geometry:${n.id}`,
      severity: n.severity ?? "info",
      text: n.text,
      source: GEOMETRY_CHECK,
      target: { kind: "item", item: n.item },
      object: objectOf(n.item),
    }),
  );
  const fromMeshNotes = meshNotes.map(
    (n): Message => ({
      id: `mesh-note:${n.id}`,
      severity: n.severity ?? "info",
      text: n.text,
      source: JOB_SOURCES.mesh,
      target: { kind: "item", item: n.item },
      object: objectOf(n.item),
      ...(n.evidence === undefined ? {} : { evidence: n.evidence }),
    }),
  );
  const order = (m: Message) => SEVERITIES.indexOf(m.severity);
  return [...fromJobs, ...fromBlockers, ...fromChecks, ...fromRun, ...fromGeometry, ...fromMeshNotes].sort((a, b) => order(a) - order(b));
}

/**
 * The tree rows a warning of the list points at, which carry the orange outline (SPEC 13.6,
 * M19.12d, ADR-208): the node a pre-run warning names, and the run of a job stopped at its limit.
 * The setup's word for the mesh runs use, "mesh", is that mesh's own row. Errors are left out:
 * their rows carry the red mark already.
 */
export function warnedRows(messages: readonly Message[], chosenMesh: string | null): Set<string> {
  const rows = new Set<string>();
  for (const message of messages) {
    if (message.severity !== "warning") continue;
    const { target } = message;
    if (target.kind === "item") rows.add(target.item === "mesh" && chosenMesh !== null ? chosenMesh : target.item);
    else if (target.job.runId !== null) rows.add(target.job.runId);
  }
  return rows;
}

export type Counts = Record<Severity, number>;

export function countsOf(messages: readonly Pick<Message, "severity">[]): Counts {
  const counts: Counts = { error: 0, warning: 0, info: 0 };
  for (const m of messages) counts[m.severity] += 1;
  return counts;
}

const WORDS: Record<Severity, [string, string]> = {
  error: ["error", "errors"],
  warning: ["warning", "warnings"],
  info: ["info", "info"],
};

/** "1 error, 2 warnings", leaving out what there is none of; "No messages" for none at all. */
export function countText(counts: Counts): string {
  const parts = SEVERITIES.filter((s) => counts[s] > 0).map((s) => `${counts[s]} ${WORDS[s][counts[s] === 1 ? 0 : 1]}`);
  return parts.length === 0 ? "No messages" : parts.join(", ");
}

/** The word for a severity's filter: "Errors", "Warnings", "Info". */
export function severityName(severity: Severity): string {
  const [, many] = WORDS[severity];
  return many.charAt(0).toUpperCase() + many.slice(1);
}

/** The messages that were not in the list before: those a new list adds. */
export function newMessages(before: ReadonlySet<string>, now: readonly Message[]): Message[] {
  return now.filter((m) => !before.has(m.id));
}
