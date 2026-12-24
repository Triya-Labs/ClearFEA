// SPDX-License-Identifier: AGPL-3.0-or-later
// The simulation being set up (M1.5). Since M15.1 the workbench tree picks which of the project's
// simulations is open; this loads it with its geometry's topology and creates one when the user
// starts setup on a geometry without one. Since M19.12b (SPEC 13.1, 13.7; ADR-204) it holds the
// settings panel's draft beside the stored setup: an edit changes the draft, which the tree, the
// viewer and the panels show at once; `commit` stores it (Enter, moving to another node, Generate
// and Run), `discard` puts the stored setup back (Esc). The draft is checked in the browser first,
// so a problem shows at once and a spec the API would refuse is never sent (ADR-026). Changes still
// in the draft are stored when another simulation opens, when the workbench closes and when the
// page is left. In the read-only workbench (M19.7b) nothing is stored, and the mode chosen is kept
// in the page alone: an example's simulation is never written. Since M20.10b a simulation is
// opened on the topology of the preparation it is set up on, whose tags its setup names, and
// `moved` opens it again on its new one once its mapping report is accepted (SPEC 3.8 rule 6).

import {
  checkSimulationSpec,
  type GeometryView,
  type InterfaceMode,
  type SimulationSpec,
  type SimulationView,
  type Topology,
  validateSimulationSpec,
  withFingerprints,
} from "@clearfea/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchTopology } from "../api/geometries";
import { fetchPreparationTopology } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { createSimulation, getSimulation, saveSimulationMode, saveSimulationSpec } from "../api/simulations";
import { sameSetup } from "./panelContract";

/** The name of a simulation created by "Start setup"; it can be renamed in the tree (M15.1). */
export const NEW_SIMULATION_NAME = "Static structural";

export type Setup =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "absent"; topology: Topology }
  | {
      kind: "open";
      id: string;
      spec: SimulationSpec;
      topology: Topology;
      /** The preparation it is set up on (SPEC 3.8), whose topology this is; null or absent for one from before preparations. */
      preparationId?: string | null;
    };

/** The topology a simulation's setup names: its preparation's, or the geometry's own for none. */
export function simulationTopology(geometryId: string, preparationId: string | null): Promise<ApiResult<Topology>> {
  return preparationId === null ? fetchTopology(geometryId) : fetchPreparationTopology(geometryId, preparationId);
}

export type SaveState =
  | { kind: "saved" }
  /** The draft differs from the stored setup and can be stored (M19.12b). */
  | { kind: "unsaved" }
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
  // The draft the panels show, the setup as the API holds it, and the topology both are checked
  // against: refs, so that a key handler stores the draft of the very edit it follows.
  const draft = useRef<SimulationSpec | null>(null);
  const stored = useRef<SimulationSpec | null>(null);
  const topology = useRef<Topology | null>(null);
  // Bumped by `discard`, so the panel open is drawn again from the stored setup.
  const [discards, setDiscards] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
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

  /** Opens a simulation's stored setup as the draft. */
  const opened = useCallback((view: SimulationView, topologyOf: Topology) => {
    openId.current = view.id;
    draft.current = view.spec;
    stored.current = view.spec;
    topology.current = topologyOf;
    setSave({ kind: "saved" });
    setOverride({ id: view.id, mode: view.mode ?? null });
    setModeProblem(undefined);
    setSetup({ kind: "open", id: view.id, spec: view.spec, topology: topologyOf, preparationId: view.preparationId ?? null });
  }, []);

  /**
   * Stores the open simulation's draft without waiting, when another simulation opens or the
   * workbench closes; `keepalive` when the page itself is left. Nothing is sent that the API
   * would refuse, or that it holds already.
   */
  const flush = useCallback(
    (keepalive: boolean) => {
      const id = openId.current;
      const spec = draft.current;
      if (readOnly || id === null || spec === null || topology.current === null) return;
      if (sameSetup(spec, stored.current) || problemsOf(spec, topology.current).length > 0) return;
      stored.current = spec;
      // Every assignment is stored with its tag and its fingerprint (SPEC 3.4 rule 1, M20.3d).
      const sent = withFingerprints(spec, topology.current);
      if (keepalive) void saveSimulationSpec(id, sent, true);
      else queue.current = queue.current.then(() => saveSimulationSpec(id, sent));
    },
    [readOnly],
  );

  // Setup needs a geometry whose unit is confirmed; its faces are then fixed.
  const id = geometry?.status === "ready" ? geometry.id : null;
  useEffect(() => {
    if (id !== null && simulationId !== null && openId.current === simulationId) return;
    flush(false);
    openId.current = null;
    draft.current = null;
    stored.current = null;
    setSave({ kind: "saved" });
    setStartProblem(undefined);
    if (id === null) {
      setSetup({ kind: "none" });
      return;
    }
    let current = true;
    setSetup({ kind: "loading" });
    // A simulation is opened on its own preparation's topology (M20.10b); a new one on the
    // geometry's, which is its first preparation's.
    const read = async (): Promise<[ApiResult<SimulationView> | null, ApiResult<Topology>]> => {
      if (simulationId === null) return [null, await fetchTopology(id)];
      const loaded = await getSimulation(simulationId);
      if (loaded.kind !== "ok") return [loaded, loaded];
      return [loaded, await simulationTopology(id, loaded.value.preparationId ?? null)];
    };
    void read().then(([loaded, topology]) => {
      if (!current) return;
      for (const result of [loaded, topology]) {
        const problem = result === null ? null : failed(result);
        if (problem !== null) return setSetup({ kind: "failed", problem });
      }
      if (topology.kind !== "ok") return;
      if (loaded === null) return setSetup({ kind: "absent", topology: topology.value });
      if (loaded.kind !== "ok") return;
      opened(loaded.value, topology.value);
    });
    return () => {
      current = false;
    };
  }, [id, simulationId, failed, flush, opened]);

  // What is still in the draft is stored when the workbench closes, and when the page is left.
  useEffect(() => {
    const left = () => flush(true);
    window.addEventListener("pagehide", left);
    return () => {
      window.removeEventListener("pagehide", left);
      flush(false);
    };
  }, [flush]);

  /**
   * Creates a simulation on the geometry and opens it; returns it, or null when it was refused.
   * `on`: a preparation of the geometry other than the first to set it up on, with its topology
   * (the geometry's current one, M20.22); without it, the first, whose topology the geometry's is.
   */
  const start = useCallback(
    async (name = NEW_SIMULATION_NAME, on?: { preparationId: string; topology: Topology }): Promise<SimulationView | null> => {
      if (id === null || setup.kind !== "absent") return null;
      setStarting(true);
      const result = await createSimulation(id, name, on?.preparationId);
      setStarting(false);
      const problem = failed(result);
      if (problem !== null || result.kind !== "ok") {
        setStartProblem(problem ?? undefined);
        return null;
      }
      setStartProblem(undefined);
      opened(result.value, on?.topology ?? setup.topology);
      return result.value;
    },
    [id, setup, failed, opened],
  );

  /**
   * Opens the simulation again as the API now holds it, on the topology of the preparation it is
   * set up on: after its mapping report is accepted, the simulation is on the new preparation with
   * its tags re-mapped (SPEC 3.8 rule 6). Its draft was stored before the report was read.
   */
  const moved = useCallback(
    async (view: SimulationView): Promise<boolean> => {
      if (id === null || openId.current !== view.id) return false;
      const read = await simulationTopology(id, view.preparationId ?? null);
      const problem = failed(read);
      if (problem !== null || read.kind !== "ok") {
        setSetup({ kind: "failed", problem: problem ?? "The new preparation's topology could not be read." });
        return false;
      }
      if (openId.current !== view.id) return false;
      opened(view, read.value);
      return true;
    },
    [id, failed, opened],
  );

  /** Where the draft stands against the stored setup. */
  const draftState = useCallback((): SaveState => {
    if (draft.current === null || topology.current === null) return { kind: "saved" };
    const problems = problemsOf(draft.current, topology.current);
    if (problems.length > 0) return { kind: "invalid", problems };
    return sameSetup(draft.current, stored.current) ? { kind: "saved" } : { kind: "unsaved" };
  }, []);

  /** Changes the draft; nothing is stored until `commit` (M19.12b). */
  const edit = useCallback(
    (spec: SimulationSpec) => {
      if (openId.current === null) return;
      draft.current = spec;
      setSetup((was) => (was.kind === "open" ? { ...was, spec } : was));
      setSave(draftState());
    },
    [draftState],
  );

  /**
   * Stores the draft (Enter, moving to another node, and before a mesh or a run, which read the
   * stored setup). True once the API holds it; false when the draft has a problem, which then
   * shows, or when the API refused it. An unchanged draft sends nothing.
   */
  const commit = useCallback(async (): Promise<boolean> => {
    const id = openId.current;
    const spec = draft.current;
    if (readOnly || id === null || spec === null || topology.current === null) return true;
    const problems = problemsOf(spec, topology.current);
    if (problems.length > 0) {
      setSave({ kind: "invalid", problems });
      return false;
    }
    if (sameSetup(spec, stored.current)) {
      await queue.current;
      return true;
    }
    setSave({ kind: "saving" });
    const withTags = withFingerprints(spec, topology.current);
    const sent = queue.current.then(async () => {
      const result = await saveSimulationSpec(id, withTags);
      const problem = failed(result);
      if (problem === null && openId.current === id) stored.current = spec;
      return problem;
    });
    queue.current = sent;
    const problem = await sent;
    if (openId.current !== id) return problem === null;
    setSave(problem === null ? draftState() : { kind: "failed", problem });
    return problem === null;
  }, [readOnly, failed, draftState]);

  /** Puts the stored setup back in place of the draft (Esc), draws the panel again and gives that setup. */
  const discard = useCallback((): SimulationSpec | null => {
    const spec = stored.current;
    if (spec !== null && !sameSetup(draft.current, spec)) {
      draft.current = spec;
      setSetup((was) => (was.kind === "open" ? { ...was, spec } : was));
    }
    setSave(draftState());
    setDiscards((n) => n + 1);
    return spec;
  }, [draftState]);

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

  const mode = setup.kind === "open" && override?.id === setup.id ? override.mode : null;
  return { setup, save, start, starting, startProblem, edit, commit, discard, discards, mode, setMode, modeProblem, moved };
}

/** Why a draft cannot be stored: the schema's check, then the API's own (ADR-026). */
function problemsOf(spec: SimulationSpec, topology: Topology): string[] {
  const shape = validateSimulationSpec(spec);
  return shape.ok ? checkSimulationSpec(spec, topology) : shape.errors;
}
