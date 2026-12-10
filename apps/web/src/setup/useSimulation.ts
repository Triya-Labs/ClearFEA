// SPDX-License-Identifier: AGPL-3.0-or-later
// The simulation being set up (M1.5). Since M15.1 the workbench tree picks which of the project's
// simulations is open; this loads it with its geometry's topology, creates one when the user
// starts setup on a geometry without one, and saves the spec shortly after each edit. The spec
// is checked in the browser first, so a problem shows at once and a spec the API would refuse is
// never sent (ADR-026). In the read-only workbench (M19.7b) the mode chosen is kept in the page
// alone: an example's simulation is never written.

import {
  checkSimulationSpec,
  type GeometryView,
  type InterfaceMode,
  type SimulationSpec,
  type SimulationView,
  type Topology,
  validateSimulationSpec,
} from "@clearfea/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchTopology } from "../api/geometries";
import type { ApiResult } from "../api/request";
import { createSimulation, getSimulation, saveSimulationMode, saveSimulationSpec } from "../api/simulations";

/** How long after the last edit the spec is saved, so typing a number is one save, not one per key. */
export const SAVE_DELAY_MS = 400;

/** The name of a simulation created by "Start setup"; it can be renamed in the tree (M15.1). */
export const NEW_SIMULATION_NAME = "Static structural";

export type Setup =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "absent"; topology: Topology }
  | { kind: "open"; id: string; spec: SimulationSpec; topology: Topology };

export type SaveState =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "invalid"; problems: string[] }
  | { kind: "failed"; problem: string };

/**
 * The simulation `simulationId` of `geometry`, or none to start on it when `simulationId` is
 * null. The caller passes a simulation of the geometry it passes.
 */
export function useSimulation(
  geometry: GeometryView | null,
  simulationId: string | null,
  onSignedOut: (problem: string) => void,
  readOnly = false,
) {
  const [setup, setSetup] = useState<Setup>({ kind: "none" });
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [starting, setStarting] = useState(false);
  const [startProblem, setStartProblem] = useState<string>();
  // The open simulation's own interface mode, null to follow the user's (M19.2d, ADR-183). It is
  // kept beside the setup, not in it: it is not part of the spec, and changing it saves no spec.
  const [override, setOverride] = useState<{ id: string; mode: InterfaceMode | null } | null>(null);
  const [modeProblem, setModeProblem] = useState<string>();
  // Edits since the simulation was opened; a save answers only for the revision it sent.
  const revision = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // The simulation open now, so one just started is not loaded again when the caller opens it.
  const openId = useRef<string | null>(null);

  const failed = useCallback(
    (result: ApiResult<unknown>): string | null => {
      if (result.kind === "ok") return null;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      return result.problem;
    },
    [onSignedOut],
  );

  // Setup needs a geometry whose unit is confirmed; its faces are then fixed.
  const id = geometry?.status === "ready" ? geometry.id : null;
  useEffect(() => {
    if (id !== null && simulationId !== null && openId.current === simulationId) return;
    revision.current = 0;
    openId.current = null;
    setSave({ kind: "saved" });
    setStartProblem(undefined);
    if (id === null) {
      setSetup({ kind: "none" });
      return;
    }
    let current = true;
    setSetup({ kind: "loading" });
    const simulation: Promise<ApiResult<SimulationView> | null> =
      simulationId === null ? Promise.resolve(null) : getSimulation(simulationId);
    void Promise.all([simulation, fetchTopology(id)]).then(([opened, topology]) => {
      if (!current) return;
      for (const result of [opened, topology]) {
        const problem = result === null ? null : failed(result);
        if (problem !== null) return setSetup({ kind: "failed", problem });
      }
      if (topology.kind !== "ok") return;
      if (opened === null) return setSetup({ kind: "absent", topology: topology.value });
      if (opened.kind !== "ok") return;
      openId.current = opened.value.id;
      setOverride({ id: opened.value.id, mode: opened.value.mode ?? null });
      setModeProblem(undefined);
      setSetup({ kind: "open", id: opened.value.id, spec: opened.value.spec, topology: topology.value });
    });
    return () => {
      current = false;
    };
  }, [id, simulationId, failed]);

  /** Creates a simulation on the geometry and opens it; returns it, or null when it was refused. */
  const start = useCallback(
    async (name = NEW_SIMULATION_NAME): Promise<SimulationView | null> => {
      if (id === null || setup.kind !== "absent") return null;
      setStarting(true);
      const result = await createSimulation(id, name);
      setStarting(false);
      const problem = failed(result);
      if (problem !== null || result.kind !== "ok") {
        setStartProblem(problem ?? undefined);
        return null;
      }
      setStartProblem(undefined);
      openId.current = result.value.id;
      setOverride({ id: result.value.id, mode: result.value.mode ?? null });
      setModeProblem(undefined);
      setSetup({ kind: "open", id: result.value.id, spec: result.value.spec, topology: setup.topology });
      return result.value;
    },
    [id, setup, failed],
  );

  const edit = useCallback((spec: SimulationSpec) => {
    revision.current += 1;
    setSetup((was) => (was.kind === "open" ? { ...was, spec } : was));
  }, []);

  // Save the latest spec once edits pause; saves run one at a time, in order.
  const open = setup.kind === "open" ? setup : null;
  useEffect(() => {
    if (open === null || revision.current === 0) return;
    const sent = revision.current;
    // The panels keep values in range; the schema check is a backstop before the API's own.
    const shape = validateSimulationSpec(open.spec);
    const problems = shape.ok ? checkSimulationSpec(open.spec, open.topology) : shape.errors;
    if (problems.length > 0) {
      setSave({ kind: "invalid", problems });
      return;
    }
    setSave({ kind: "saving" });
    const timer = setTimeout(() => {
      queue.current = queue.current.then(async () => {
        const result = await saveSimulationSpec(open.id, open.spec);
        if (sent !== revision.current) return;
        const problem = failed(result);
        setSave(problem === null ? { kind: "saved" } : { kind: "failed", problem });
      });
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [open, failed]);

  /**
   * Sets the open simulation's interface mode, or null to follow the user's (M19.2d). The new
   * mode shows at once, as a radio button's choice does, and goes back if the save is refused.
   */
  const setMode = useCallback(
    async (mode: InterfaceMode | null): Promise<void> => {
      const simulationId = openId.current;
      if (simulationId === null) return;
      const before = override?.id === simulationId ? override.mode : null;
      setOverride({ id: simulationId, mode });
      if (readOnly) return;
      const result = await saveSimulationMode(simulationId, mode);
      if (openId.current !== simulationId) return;
      const problem = failed(result);
      setModeProblem(problem ?? undefined);
      setOverride({ id: simulationId, mode: result.kind === "ok" ? (result.value.mode ?? null) : before });
    },
    [failed, override, readOnly],
  );

  const mode = open !== null && override?.id === open.id ? override.mode : null;
  return { setup, save, start, starting, startProblem, edit, mode, setMode, modeProblem };
}
