// SPDX-License-Identifier: AGPL-3.0-or-later
// The checks before a run in the browser (SPEC 1.4, 8.3, 10.5; M21.8, ADR-310), the same as the
// API's: what the supports hold, read on the display mesh of the preparation the setup is on
// (packages/spec/src/heldMotions.ts), whether the faces of a bearing load can carry it
// (packages/spec/src/bearingCheck.ts; M22.34), and the Warnings and notes of runChecks
// (packages/spec/src/runWarnings.ts). The API refuses or holds the same run, so these only say so
// before Run is pressed.
import {
  bearingChecks,
  chosenMeshId,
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
import type { RunBlocker } from "./RunPanel";
import type { ItemStatus } from "./spec";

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
 * complete, and the bearing loads their faces cannot carry (M22.34, ADR-418), each as soon as it is
 * entered, as the API checks them; null when there is nothing to say yet.
 */
export function heldOf(spec: SimulationSpec, topology: Topology, display: DisplayMesh | null): HeldCheck | null {
  const bearings = bearingChecks(spec, topology, display);
  const held = preRunProblems(spec, topology).length > 0 ? null : heldCheck(spec, topology, display);
  if (bearings.length === 0) return held;
  return { messages: [...(held?.messages ?? []), ...bearings], rigidModes: held?.rigidModes ?? null };
}

/**
 * The tree's marks with what else stops a run (M22.34, ADR-418). The setup's own marks
 * (setupStatus) know what is missing and what is wrong in the values; a check of the model, such as
 * supports that leave the part free to move, a bearing load its faces cannot carry or a mesh too
 * large to solve, stops the run on an item they find complete. Such an item is in error: its row
 * and its group's carry the red mark with the check's words, which its panel shows, and Messages
 * lists it as the Solver panel does, under Errors. An item with an input still missing keeps its
 * yellow mark (SPEC 13.6).
 */
export function withStops(statuses: ReadonlyMap<string, ItemStatus>, blockers: readonly RunBlocker[], spec: SimulationSpec): Map<string, ItemStatus> {
  const marks = new Map(statuses);
  const chosen = chosenMeshId(spec);
  const rowsOf = (item: string): string[] => {
    if (item === "mesh") return ["mesh", ...(chosen === null ? [] : [chosen]), "meshes"];
    if (spec.supports.some((s) => s.id === item)) return [item, "supports"];
    if (spec.loads.some((l) => l.id === item)) return [item, "loads"];
    return [item];
  };
  for (const { item, message } of blockers) {
    if (item === null || statuses.get(item)?.mark !== "complete") continue;
    for (const row of rowsOf(item)) {
      const now = marks.get(row);
      marks.set(row, { mark: "error", notes: [...(now?.mark === "error" ? now.notes : []), message] });
    }
  }
  return marks;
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
