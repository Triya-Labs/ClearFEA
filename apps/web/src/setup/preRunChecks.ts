// SPDX-License-Identifier: AGPL-3.0-or-later
// The checks before a run in the browser (SPEC 1.4, 8.3, 10.5; M21.8, ADR-310), the same as the
// API's: what the supports hold, read on the display mesh of the preparation the setup is on
// (packages/spec/src/heldMotions.ts), and the Warnings and notes of runChecks
// (packages/spec/src/runWarnings.ts). The API refuses or holds the same run, so these only say so
// before Run is pressed.
import {
  type DisplayMesh,
  DisplayMeshError,
  type HeldCheck,
  heldCheck,
  parseDisplayMesh,
  preRunProblems,
  type RunCheck,
  type SimulationSpec,
  type Topology,
} from "@clearfea/spec";
import { useEffect, useState } from "react";
import { fetchDisplayMesh } from "../api/geometries";
import { fetchPreparationDisplay } from "../api/preparations";

/** Each preparation's display mesh once read, by geometry and preparation: a preparation never changes. */
const displays = new Map<string, Promise<DisplayMesh | null>>();

const keyOf = (geometryId: string, preparationId: string | null) => `${geometryId}:${preparationId ?? "first"}`;

/** The display mesh of the preparation (the geometry's own without one), or null when it cannot be read. */
function loadDisplay(geometryId: string, preparationId: string | null): Promise<DisplayMesh | null> {
  const key = keyOf(geometryId, preparationId);
  const known = displays.get(key);
  if (known !== undefined) return known;
  const read = (preparationId === null ? fetchDisplayMesh(geometryId) : fetchPreparationDisplay(geometryId, preparationId)).then(
    (reply) => {
      // A reply that is not the file is asked for again next time.
      if (reply.kind !== "ok") {
        displays.delete(key);
        return null;
      }
      try {
        return parseDisplayMesh(reply.value);
      } catch (error) {
        if (error instanceof DisplayMeshError) return null;
        throw error;
      }
    },
  );
  displays.set(key, read);
  return read;
}

/**
 * The display mesh of the preparation the setup is on, which the supports' check reads; null while
 * it loads, without a geometry, and when it cannot be read (the API and the deck generator then
 * check alone).
 */
export function useCheckDisplay(geometryId: string | null, preparationId: string | null, retry?: unknown): DisplayMesh | null {
  const [read, setRead] = useState<{ key: string; display: DisplayMesh | null } | null>(null);
  const key = geometryId === null ? null : keyOf(geometryId, preparationId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `retry` reads a file that failed again (a file once read stays in `displays`)
  useEffect(() => {
    if (geometryId === null) return;
    let current = true;
    const wanted = keyOf(geometryId, preparationId);
    void loadDisplay(geometryId, preparationId).then((display) => {
      if (current) setRead({ key: wanted, display });
    });
    return () => {
      current = false;
    };
  }, [geometryId, preparationId, retry]);
  return read !== null && read.key === key ? read.display : null;
}

/**
 * What the supports hold (SPEC 8.3, 10.5 rows 5 and 6), on a setup the pre-run list finds
 * complete, as the API checks it; null otherwise.
 */
export function heldOf(spec: SimulationSpec, topology: Topology, display: DisplayMesh | null): HeldCheck | null {
  if (preRunProblems(spec, topology).length > 0) return null;
  return heldCheck(spec, topology, display);
}

/** The Warnings of the checks, which a run waits for until they are acknowledged. */
export function warningsOf(checks: readonly RunCheck[]): RunCheck[] {
  return checks.filter((c) => c.severity === "warning");
}

/**
 * What the acknowledgement is of: every Warning's id and words. A tick stands while they stay the
 * same; a new Warning, or one whose words changed (a value typed again), asks again.
 */
export function acknowledgementKey(checks: readonly RunCheck[]): string {
  return JSON.stringify(warningsOf(checks).map((c) => [c.id, c.message]));
}

/**
 * The Solver item's note while the Warnings wait to be accepted (M25.6, ADR-348 item 6): Run opens
 * the dialog that lists them. Until M25.6 the line said to tick the box under Solver.
 */
export function untickedWords(count: number): string {
  return count === 1
    ? "Run asks you to read and accept the Warning before this run."
    : `Run asks you to read and accept the ${count} Warnings before this run.`;
}

/**
 * What Check model says above the Messages pane's list (SPEC 10.5, 13.3; M21.9, ADR-312): how
 * many things stop a run (those the list holds, and in words those it cannot, such as changes that
 * cannot be stored), and the Warnings to read and tick first. It is read again as the setup
 * changes, as the list is.
 */
export function checkModelWords({ stops, unlisted, warnings, acknowledged }: { stops: number; unlisted: readonly string[]; warnings: number; acknowledged: boolean }): string {
  const all = stops + unlisted.length;
  const warned = warnings === 1 ? "the Warning" : `the ${warnings} Warnings`;
  const head =
    all === 0
      ? warnings === 0
        ? "Checked before a run: nothing stops it, and nothing needs reading first."
        : acknowledged
          ? `Checked before a run: nothing stops it, and ${warned} listed ${warnings === 1 ? "has" : "have"} been read and accepted.`
          : `Checked before a run: nothing stops it once ${warned} listed ${warnings === 1 ? "is" : "are"} read and accepted at Run.`
      : `Checked before a run: ${all === 1 ? "one thing stops" : `${all} things stop`} it${stops > 0 ? `, listed below${unlisted.length > 0 ? " and here" : ""}` : ""}.${warnings > 0 && !acknowledged ? ` Read ${warned} too.` : ""}`;
  return [head, ...unlisted].join(" ");
}
