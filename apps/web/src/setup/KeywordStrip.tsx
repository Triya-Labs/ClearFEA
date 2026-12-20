// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyword preview at the settings panel's foot (M22.10, SPEC 0.6 L3, 2.3, 13.1, 13.7;
// ADR-173 reading 4, ADR-365). In Advanced mode the panel ends with the lines of solver input the
// selected item wrote, read from the solver input of the simulation's latest run that has one
// (./keywordLines.ts reads it by the comment line the deck generator writes before each item). It
// says which run, and that the setup changed since where it has. The browser never writes a
// keyword: an item the solver input does not mark says so, and links to the whole file.

import type { RunView, SimulationSpec } from "@clearfea/spec";
import { useEffect, useState } from "react";
import { runFileUrl } from "../api/runs";
import { CodeLines, Group, Notice, ReadRow } from "../ui";
import { type DeckLine, readKeywordLines } from "./keywordLines";
import { runName } from "./RunsPanel";
import { type FrozenContext, sameSpec } from "./spec";

/** What the strip shows lines for: the ids the solver input marks, or an item it does not mark. */
export type KeywordTarget = { name: string; ids: readonly string[]; marked: true } | { name: string; marked: false };

/** The setup's nodes that the solver input writes from but never marks by an id. */
const UNMARKED: Readonly<Record<string, string>> = {
  analysis: "Analysis settings",
  outputs: "Output requests",
  bonds: "Bonds",
  coordinates: "Coordinate systems",
};

/**
 * The item of the setup whose lines the strip shows for the tree's node `selected`, or null for a
 * node that is no item of the setup (the geometry, a mesh, a run, the report): no strip.
 */
export function keywordTarget(spec: SimulationSpec, selected: string): KeywordTarget | null {
  const item = [...spec.supports, ...spec.loads, ...spec.materials].find((x) => x.id === selected);
  if (item !== undefined) return { name: item.name, ids: [item.id], marked: true };
  if (selected === "loadCases") {
    const ids = [...(spec.loadCases ?? []), ...(spec.combinations ?? [])].map((c) => c.id);
    return { name: "Load cases and combinations", ids, marked: true };
  }
  const unmarked = UNMARKED[selected];
  if (unmarked !== undefined) return { name: unmarked, marked: false };
  const system = (spec.coordinateSystems ?? []).find((c) => c.id === selected);
  if (system !== undefined) return { name: system.name, marked: false };
  return null;
}

/** The run whose solver input the strip reads: the newest that stored one. */
export function keywordRun(runs: readonly RunView[]): RunView | null {
  return runs.find((r) => r.files.includes("deck.inp")) ?? null;
}

type Read = { kind: "reading" } | { kind: "read"; items: Map<string, readonly DeckLine[]> } | { kind: "failed"; problem: string };

/** Each run's solver input is read once, then kept for as long as the page is open. */
const READS = new Map<string, Promise<Read>>();

async function readRun(runId: string): Promise<Read> {
  let response: Response;
  try {
    response = await fetch(runFileUrl(runId, "deck.inp"), { credentials: "same-origin" });
  } catch {
    return { kind: "failed", problem: "The solver input could not be read: the server did not answer. Open the item again to try again." };
  }
  if (!response.ok || response.body === null) {
    const words = await response.json().then(
      (body: { error?: unknown }) => (typeof body.error === "string" ? body.error : null),
      () => null,
    );
    return { kind: "failed", problem: words ?? `The solver input could not be read (the server answered ${response.status}).` };
  }
  return { kind: "read", items: await readKeywordLines(response.body) };
}

function readOnce(runId: string): Promise<Read> {
  let read = READS.get(runId);
  if (read === undefined) {
    read = readRun(runId);
    READS.set(runId, read);
    // A failed read is asked again the next time.
    void read.then((r) => {
      if (r.kind === "failed") READS.delete(runId);
    });
  }
  return read;
}

/** Forgets every read solver input (tests). */
export function forgetKeywordReads(): void {
  READS.clear();
}

/** The lines of several marked ids, one after the other with a gap between. */
function linesOf(items: Map<string, readonly DeckLine[]>, ids: readonly string[]): DeckLine[] {
  const out: DeckLine[] = [];
  for (const id of ids) {
    const lines = items.get(id);
    if (lines === undefined || lines.length === 0) continue;
    if (out.length > 0) out.push({ kind: "gap" });
    out.push(...lines);
  }
  return out;
}

const HINT =
  "The lines of solver input this item wrote, read from the solver input the server wrote for the simulation's latest run. " +
  "They are read, never written here: only the server writes solver input, from the setup. " +
  "A load's lines are its values as entered and in SI; its keywords are written with the other loads' in each step.";

/**
 * The strip: a group that folds, at the settings panel's foot. Drawn only in Advanced mode, and
 * only for an item of the setup (`keywordTarget`); the caller decides both.
 */
export function KeywordStrip({
  target,
  runs,
  spec,
  frozen,
  open,
  onOpenChange,
}: {
  target: KeywordTarget;
  /** The simulation's runs, newest first. */
  runs: readonly RunView[];
  /** The setup as it stands. */
  spec: SimulationSpec;
  frozen: FrozenContext;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const run = keywordRun(runs);
  const runId = run?.id ?? null;
  const [read, setRead] = useState<{ runId: string; read: Read } | null>(null);
  const wanted = open && target.marked && runId !== null;
  useEffect(() => {
    if (!wanted || runId === null) return;
    let current = true;
    setRead((was) => (was?.runId === runId ? was : { runId, read: { kind: "reading" } }));
    void readOnce(runId).then((r) => {
      if (current) setRead({ runId, read: r });
    });
    return () => {
      current = false;
    };
  }, [wanted, runId]);

  return (
    <section className="keyword-strip" aria-label="Solver input of the item">
      <Group title="Solver input" open={open} onOpenChange={onOpenChange} hint={HINT}>
        {open && <StripBody target={target} runs={runs} run={run} spec={spec} frozen={frozen} read={read?.runId === runId ? read.read : null} />}
      </Group>
    </section>
  );
}

function StripBody({
  target,
  runs,
  run,
  spec,
  frozen,
  read,
}: {
  target: KeywordTarget;
  runs: readonly RunView[];
  run: RunView | null;
  spec: SimulationSpec;
  frozen: FrozenContext;
  read: Read | null;
}) {
  if (run === null) {
    return (
      <Notice kind="info" role="note">
        {runs.length === 0
          ? "The keywords show here after the first run."
          : "The keywords show here once a run has written its solver input."}
      </Notice>
    );
  }
  const name = runName(run);
  const changed = !sameSpec(run.spec, spec, frozen);
  const head = (
    <>
      <ReadRow name="From">
        {name} ·{" "}
        <a href={runFileUrl(run.id, "deck.inp")} target="_blank" rel="noopener noreferrer" aria-label="Open the whole solver input">
          the whole file
        </a>
      </ReadRow>
      {changed && (
        <Notice kind="info" role="note" label="Setup changed">
          Setup changed since {name}: these lines are as it wrote them.
        </Notice>
      )}
    </>
  );
  if (!target.marked) {
    return (
      <>
        {head}
        <Notice kind="info" role="note">
          The solver input does not mark the lines of {target.name}, so they cannot be picked out here.
        </Notice>
      </>
    );
  }
  if (read === null || read.kind === "reading") {
    return (
      <>
        {head}
        <Notice kind="info" role="status">
          Reading the solver input of {name}…
        </Notice>
      </>
    );
  }
  if (read.kind === "failed") {
    return (
      <>
        {head}
        <Notice kind="error">{read.problem}</Notice>
      </>
    );
  }
  const lines = linesOf(read.items, target.ids);
  if (lines.length === 0) {
    const inRun = target.ids.some((id) => [...run.spec.supports, ...run.spec.loads, ...run.spec.materials, ...(run.spec.loadCases ?? []), ...(run.spec.combinations ?? [])].some((x) => x.id === id));
    return (
      <>
        {head}
        <Notice kind="info" role="note">
          {target.ids.length === 0
            ? "There are no load cases or combinations to show lines for."
            : inRun
              ? `The solver input of ${name} has no lines for ${target.name}: the analysis did not use it.`
              : `${target.name} was added after ${name}, so its solver input has no lines for it. Run again to see them.`}
        </Notice>
      </>
    );
  }
  return (
    <>
      {head}
      <CodeLines label={`Solver input of ${target.name}`} lines={lines} />
    </>
  );
}

/** Where the browser keeps whether the strip is open, so that it stays as left across items and visits. */
const OPEN_KEY = "clearfea.keywords.open";

/** Whether the strip is open, kept in the browser (folded until first opened). */
export function useKeywordStripOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  return [
    open,
    (next: boolean) => {
      setOpen(next);
      try {
        localStorage.setItem(OPEN_KEY, next ? "1" : "0");
      } catch {
        // A browser that keeps nothing keeps it for the page alone.
      }
    },
  ];
}
