// SPDX-License-Identifier: AGPL-3.0-or-later
// What the workbench tree lists of the open project (M15.1, ADR-115): its geometries and its
// simulations, newest first. Loaded once when the project opens; the workbench puts in what it
// makes or changes (an upload, a geometry's new state, a new or renamed simulation), so the lists
// are never polled.

import type { GeometryView, SimulationView } from "@clearfea/spec";
import { useCallback, useEffect, useState } from "react";
import { listGeometries } from "../api/geometries";
import type { ApiResult } from "../api/request";
import { listProjectSimulations } from "../api/simulations";

export type ContentsState =
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "loaded"; geometries: GeometryView[]; simulations: SimulationView[] };

/** The list with `item` in place of the entry of the same id, or first when it is new. */
function put<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list];
}

export function useProjectContents(projectId: string, onSignedOut: (problem: string) => void) {
  const [state, setState] = useState<ContentsState>({ kind: "loading" });

  useEffect(() => {
    let current = true;
    setState({ kind: "loading" });
    void Promise.all([listGeometries(projectId), listProjectSimulations(projectId)]).then(([geometries, simulations]) => {
      if (!current) return;
      const failed = [geometries, simulations].find((r): r is Exclude<ApiResult<unknown>, { kind: "ok" }> => r.kind !== "ok");
      if (failed !== undefined) {
        if (failed.kind === "signedOut") onSignedOut(failed.problem);
        setState({ kind: "failed", problem: failed.problem });
        return;
      }
      if (geometries.kind !== "ok" || simulations.kind !== "ok") return;
      setState({ kind: "loaded", geometries: geometries.value, simulations: simulations.value });
    });
    return () => {
      current = false;
    };
  }, [projectId, onSignedOut]);

  const putGeometry = useCallback((geometry: GeometryView) => {
    setState((was) => (was.kind === "loaded" ? { ...was, geometries: put(was.geometries, geometry) } : was));
  }, []);

  const putSimulation = useCallback((simulation: SimulationView) => {
    setState((was) => (was.kind === "loaded" ? { ...was, simulations: put(was.simulations, simulation) } : was));
  }, []);

  /** Changes what the list holds of a simulation, and leaves the rest of the entry as it is by then. */
  const changeSimulation = useCallback((id: string, changes: Partial<Pick<SimulationView, "name" | "spec">>) => {
    setState((was) =>
      was.kind === "loaded" ? { ...was, simulations: was.simulations.map((s) => (s.id === id ? { ...s, ...changes } : s)) } : was,
    );
  }, []);

  return { state, putGeometry, putSimulation, changeSimulation };
}
