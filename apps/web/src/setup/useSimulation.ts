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
// Since M24.37 (ADR-407) a save names the versions of the setup its edit started from, and one
// the server refuses because another tab changed the setup meanwhile keeps the draft from being
// stored until the setup is reloaded (`reload`); and what is left in the draft when its simulation
// is left is kept in the tab until the server holds it, and put back when it is opened again.

import {
  checkSimulationSpec,
  type GeometryView,
  type InterfaceMode,
  type SimulationSpec,
  type SimulationView,
  setupVersion,
  storedSetup,
  type Topology,
  validateSimulationSpec,
} from "@clearfea/spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchTopology } from "../api/geometries";
import { fetchPreparationTopology } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { createSimulation, getSimulation, saveSimulationMode, saveSimulationSpec } from "../api/simulations";
import { useToast } from "../ui/Toasts";
import { sameSetup } from "./panelContract";
import { forgetUnsaved, keepUnsaved, readUnsaved, setupIsOpen } from "./unsaved";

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
  /** `changed`: another tab changed the stored setup, so nothing is stored until it is reloaded (M24.37). */
  | { kind: "failed"; problem: string; changed?: true };

/** What the tab says when it puts back changes the server did not hold (M24.37). */
export const PUT_BACK = "Your last changes to this setup had not been saved. They are back in it: press Save to keep them, or Discard.";
/** And when it cannot, because the setup is not the one they were made on. */
export const NOT_PUT_BACK =
  "Your last changes to this setup had not been saved, and it was changed since in another tab or window. It is shown as it is saved now: make your changes again.";
/** What it says of a change that another tab's change kept from being stored as its simulation was left. */
export const LEFT_CHANGED =
  "Your last change to the simulation you left was not saved, because its setup was changed in another tab or window. Open it and make the change again.";

/** What it says of a change that was not stored as its simulation was left for another reason, the server's own words given. */
export const leftUnsaved = (problem: string, kept: boolean): string =>
  `Your last change to the simulation you left was not saved: ${problem}${kept ? " It is kept in this tab and put back when you open the simulation again." : ""}`;

/** The open simulation as saves see it: which it is, and what is known of its stored setup. */
interface Held {
  id: string;
  preparationId: string | null;
  /** The versions the stored setup may have for all this tab knows: the last it was told, then each it sent without an answer since. */
  versions: string[];
  /**
   * The last setup given to be stored, until the server has answered that it holds it; null once
   * it has. While it is not null the draft may be the setup last known to be stored and yet not
   * what will be: a deletion on its way that Undo has put back already.
   */
  sent: SimulationSpec | null;
  /** The server's words when it refused a save because the setup had been changed elsewhere, or null. */
  changed: string | null;
}

/**
 * The simulation `simulationId` of `geometry`, or none to start on it when `simulationId` is
 * null. The caller passes a simulation of the geometry it passes.
 */
export function useSimulation(
  geometry: GeometryView | null,
  simulationId: string | null,
  onSignedOut: (problem: string) => void,
  readOnly = false,
  /** Whose changes are kept in the tab while the server does not hold them; null keeps none. */
  userId: string | null = null,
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
  const held = useRef<Held | null>(null);
  const toast = useToast();

  const failed = useCallback(
    (result: ApiResult<unknown>): string | null => {
      if (result.kind === "ok") return null;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      return result.problem;
    },
    [onSignedOut],
  );

  /** Where the draft stands against the stored setup. */
  const draftState = useCallback((): SaveState => {
    if (draft.current === null || topology.current === null) return { kind: "saved" };
    const changed = held.current?.changed ?? null;
    if (changed !== null) return { kind: "failed", problem: changed, changed: true };
    const problems = problemsOf(draft.current, topology.current);
    if (problems.length > 0) return { kind: "invalid", problems };
    return sameSetup(draft.current, stored.current) ? { kind: "saved" } : { kind: "unsaved" };
  }, []);

  /**
   * Opens a simulation's stored setup as the draft, with the changes this tab kept of it put back
   * when the stored setup is one they were made on (M24.37).
   */
  const opened = useCallback(
    (view: SimulationView, topologyOf: Topology) => {
      const now = setupVersion(view.spec, view.preparationId);
      const kept = readOnly || userId === null ? null : readUnsaved(userId, view.id);
      if (userId !== null && kept !== null) forgetUnsaved(userId, view.id);
      const lost = kept !== null && kept.version !== now;
      const back = lost && kept.from.includes(now) ? kept : null;
      openId.current = view.id;
      // The save that was under way as the setup was left may still arrive, so its version is known too.
      const sent = back !== null && problemsOf(back.spec, topologyOf).length === 0 ? back.spec : null;
      held.current = { id: view.id, preparationId: view.preparationId ?? null, versions: back === null ? [now] : [now, back.version], sent, changed: null };
      const spec = back?.spec ?? view.spec;
      draft.current = spec;
      stored.current = view.spec;
      topology.current = topologyOf;
      setSave(draftState());
      setOverride({ id: view.id, mode: view.mode ?? null });
      setModeProblem(undefined);
      setSetup({ kind: "open", id: view.id, spec, topology: topologyOf, preparationId: view.preparationId ?? null });
      if (lost) toast.show(back === null ? NOT_PUT_BACK : PUT_BACK, "problem");
    },
    [readOnly, userId, draftState, toast],
  );

  /**
   * Sends a setup to be stored in place of the one its edit started from (M24.37). What it is
   * stored as holds every assignment's tag and its fingerprint (SPEC 3.4 rule 1, M20.3d).
   */
  const send = useCallback(
    async (at: Held, spec: SimulationSpec, on: Topology, keepalive = false): Promise<ApiResult<SimulationView>> => {
      const setup = storedSetup(spec, on);
      const version = setupVersion(setup, at.preparationId);
      const from = at.versions;
      // Until its answer is read the server may hold it or not, so the next save starts from either.
      at.versions = [...from.filter((v) => v !== version), version];
      const result = await saveSimulationSpec(at.id, setup, from, keepalive);
      if (result.kind === "ok") {
        const sentAt = at.versions.indexOf(version);
        const now = setupVersion(result.value.spec, result.value.preparationId);
        // An answer that a later save's overtook says nothing new.
        if (sentAt >= 0) at.versions = [now, ...at.versions.slice(sentAt + 1)];
        if (at.sent === spec) at.sent = null;
        if (held.current === at) stored.current = spec;
        // Any this save took the place of goes too: one kept as the page was left for a moment, whose answer never came.
        if (userId !== null) forgetUnsaved(userId, at.id, [...from, version]);
      } else if (result.kind === "error" && result.changed) at.changed = result.problem;
      return result;
    },
    [userId],
  );

  /**
   * Keeps the draft in the tab while the server does not hold it (M24.37), one it would refuse
   * too; false when there is nothing to keep. Changes made on a setup that another tab has
   * changed are not kept: they could not be put back.
   */
  const keep = useCallback((): boolean => {
    const at = held.current;
    const spec = draft.current;
    const on = topology.current;
    if (readOnly || userId === null || at === null || spec === null || on === null || at.changed !== null) return false;
    if (at.sent === null && sameSetup(spec, stored.current)) return false;
    const version = setupVersion(problemsOf(spec, on).length === 0 ? storedSetup(spec, on) : spec, at.preparationId);
    return keepUnsaved(userId, at.id, { spec, version, from: at.versions });
  }, [readOnly, userId]);

  /**
   * Stores the open simulation's draft without waiting, when another simulation opens or the
   * workbench closes; `keepalive` when the page itself is left. Nothing is sent that the API
   * would refuse, or that it holds already. The draft is kept in the tab until the server has said
   * that it holds it (M24.37).
   */
  const flush = useCallback(
    (keepalive: boolean) => {
      const at = held.current;
      const spec = draft.current;
      const on = topology.current;
      if (readOnly || at === null || spec === null || on === null || at.changed !== null) return;
      if (at.sent === null && sameSetup(spec, stored.current)) return;
      const kept = keep();
      if (problemsOf(spec, on).length > 0) return;
      at.sent = spec;
      if (keepalive) {
        void send(at, spec, on, true);
        return;
      }
      queue.current = queue.current.then(async () => {
        const result = at.changed === null ? await send(at, spec, on) : null;
        if (at.changed !== null) {
          if (userId !== null) forgetUnsaved(userId, at.id);
          toast.show(LEFT_CHANGED, "problem");
        } else if (result?.kind === "error") toast.show(leftUnsaved(result.problem, kept), "problem");
      });
    },
    [readOnly, userId, keep, send, toast],
  );

  // Setup needs a geometry whose unit is confirmed; its faces are then fixed.
  const id = geometry?.status === "ready" ? geometry.id : null;
  // What is shown now, which the answer to `start` is held to when it comes (M22.40).
  const shown = useRef({ id, simulationId });
  shown.current = { id, simulationId };
  useEffect(() => {
    if (id !== null && simulationId !== null && openId.current === simulationId) return;
    flush(false);
    openId.current = null;
    held.current = null;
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
   * When another geometry or simulation was opened before the server answered, that one stays open
   * with the changes made in it, and the new simulation is returned with `open` false (M22.40).
   * `on`: a preparation of the geometry other than the first to set it up on, with its topology
   * (the geometry's current one, M20.22); without it, the first, whose topology the geometry's is.
   */
  const start = useCallback(
    async (
      name = NEW_SIMULATION_NAME,
      on?: { preparationId: string; topology: Topology },
    ): Promise<{ created: SimulationView; open: boolean } | null> => {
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
      const open = shown.current.id === id && shown.current.simulationId === null;
      if (open) opened(result.value, on?.topology ?? setup.topology);
      return { created: result.value, open };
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
   * shows, or when the API refused it. An unchanged draft sends nothing, unless a save of another
   * setup has had no answer yet (Undo right after a deletion), and neither does one of a
   * setup known to have been changed in another tab, until it is reloaded (M24.37).
   */
  const commit = useCallback(async (): Promise<boolean> => {
    const at = held.current;
    const spec = draft.current;
    const on = topology.current;
    if (readOnly || at === null || spec === null || on === null) return true;
    if (at.changed !== null) return false;
    const problems = problemsOf(spec, on);
    if (problems.length > 0) {
      setSave({ kind: "invalid", problems });
      return false;
    }
    if (at.sent === null && sameSetup(spec, stored.current)) return true;
    setSave({ kind: "saving" });
    at.sent = spec;
    const sent = queue.current.then(async () => at.changed ?? failed(await send(at, spec, on)));
    queue.current = sent;
    const problem = await sent;
    if (held.current !== at) return problem === null;
    setSave(problem === null || at.changed !== null ? draftState() : { kind: "failed", problem });
    return problem === null;
  }, [readOnly, failed, send, draftState]);

  /**
   * Opens the simulation again as the API holds it now, without the draft: after another tab
   * changed it (M24.37). Its meshes and runs are read again with it. Returns the setup, or null
   * when another simulation was opened meanwhile or it could not be read, which is said: the draft
   * then stays on screen, with the way to try again.
   */
  const reload = useCallback(async (): Promise<SimulationSpec | null> => {
    const at = held.current;
    if (at === null) return null;
    const read = await getSimulation(at.id);
    if (held.current !== at) return null;
    const problem = failed(read);
    if (problem !== null || read.kind !== "ok") {
      if (read.kind === "error") toast.show(read.problem, "problem");
      return null;
    }
    held.current = null;
    draft.current = null;
    setSave({ kind: "saved" });
    setSetup({ kind: "loading" });
    setDiscards((n) => n + 1);
    return (await moved(read.value)) ? read.value.spec : null;
  }, [failed, moved, toast]);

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

  // Signing out stores what is still in the draft first, since the server takes nothing after it;
  // a sign-in that has ended keeps it in the tab (M24.37).
  useEffect(() => (readOnly ? undefined : setupIsOpen({ store: commit, keep })), [readOnly, commit, keep]);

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
  return { setup, save, start, starting, startProblem, edit, commit, discard, reload, discards, mode, setMode, modeProblem, moved };
}

/** Why a draft cannot be stored: the schema's check, then the API's own (ADR-026). */
function problemsOf(spec: SimulationSpec, topology: Topology): string[] {
  const shape = validateSimulationSpec(spec);
  return shape.ok ? checkSimulationSpec(spec, topology) : shape.errors;
}
