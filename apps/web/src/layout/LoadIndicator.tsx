// SPDX-License-Identifier: AGPL-3.0-or-later
// The load indicator (SPEC 13.1, 17.15 `load`, 10.6; M22.3, ADR-323 reading 6, ADR-330): how busy
// this server's solver is, from GET /api/load, drawn twice from one read (`useLoad`): a small mark
// beside the title bar's meter, always in view, and a line beside Run in the Solver panel with the
// wait before a new job starts in each lane the server knows one for. Where the server's `load`
// capability is off, this repository's own default, nothing is read and nothing is drawn.

import type { LoadResponse } from "@clearfea/spec";
import { useLoad } from "../api/load";
import { timeLeftWords } from "../jobs/RefusalNote";

type LoadState = LoadResponse["state"];
type Lane = keyof LoadResponse["waitSeconds"];

/** The mark's word for each state. */
export const LOAD_LABELS: Record<LoadState, string> = {
  idle: "Solver idle",
  busy: "Solver busy",
  full: "Queue full",
  offline: "Solver offline",
};

/** What each state means for a job sent now (`LoadResponse.state`). */
export const LOAD_WORDS: Record<LoadState, string> = {
  idle: "Nothing is waiting or running.",
  busy: "Work is waiting or running, so a new job may wait before it starts.",
  full: "The queue holds as many waiting jobs as it takes: a new job is refused until some of them have started.",
  offline: "No solver host is there to start work: a new job is refused until one is back.",
};

/** The lanes (SPEC 10.4; M23.2a, ADR-368): a run's two, and the one every other job goes in. */
const LANES: Record<Lane, string> = { quick: "quick runs", standard: "standard runs", light: "imports, meshes and other jobs" };

/**
 * A wait as said beside its lane: "none", "less than a minute", or about as long as the refusal's
 * time left would say it (`timeLeftWords`, M22.4), never less than it is: "about 4 minutes".
 */
export function waitWords(seconds: number): string {
  if (seconds <= 0) return "none";
  const words = timeLeftWords(seconds * 1000);
  return seconds <= 60 ? words : `about ${words}`;
}

/** The waits the answer gives, one lane after another, or null where it gives none. */
export function waitsSentence(load: LoadResponse): string | null {
  const said = (Object.keys(LANES) as Lane[]).flatMap((lane) => {
    const seconds = load.waitSeconds[lane];
    return seconds === undefined ? [] : [`${waitWords(seconds)} for ${LANES[lane]}`];
  });
  return said.length === 0 ? null : `Wait to start: ${said.join("; ")}.`;
}

/** Everything the indicator says of an answer, as its tooltip and its words for a screen reader. */
export function loadSentence(load: LoadResponse): string {
  const waits = waitsSentence(load);
  return `${LOAD_LABELS[load.state]}. ${LOAD_WORDS[load.state]}${waits === null ? "" : ` ${waits}`}`;
}

/** The title bar's mark for an answer: a dot and the state's word, the rest in its tooltip. */
export function LoadMark({ load }: { load: LoadResponse }) {
  const sentence = loadSentence(load);
  return (
    <span className={`load-indicator load-${load.state}`} title={sentence} data-testid="load-indicator">
      <span className="load-dot" aria-hidden="true" />
      <span className="load-indicator-label" aria-hidden="true">
        {LOAD_LABELS[load.state]}
      </span>
      <span className="visually-hidden">{sentence}</span>
    </span>
  );
}

/** The line beside Run for an answer: the state, what it means and the wait per lane. */
export function LoadWords({ load }: { load: LoadResponse }) {
  const waits = waitsSentence(load);
  return (
    <div className={`load-line load-${load.state}`} data-testid="load-line">
      <p>
        <span className="load-dot" aria-hidden="true" />
        <strong>{LOAD_LABELS[load.state]}.</strong> {LOAD_WORDS[load.state]}
      </p>
      {waits !== null && <p className="load-waits">{waits}</p>}
    </div>
  );
}

/** The title bar's mark, where the server offers it and has answered. */
export function LoadIndicator() {
  const load = useLoad();
  return load === null ? null : <LoadMark load={load} />;
}

/** The line beside Run, where the server offers it and has answered. */
export function LoadLine() {
  const load = useLoad();
  return load === null ? null : <LoadWords load={load} />;
}
