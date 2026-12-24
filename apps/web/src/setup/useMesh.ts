// SPDX-License-Identifier: AGPL-3.0-or-later
// The open simulation's meshes (M1.6; many named meshes since M15.2, ADR-135): loads the latest
// mesh of each named mesh of the saved setup, requests a new one for a named mesh, and follows a
// mesh that is being made until it is ready or failed. Remembers the id of a mesh the last
// request reused instead of making (M2.10), so the panel can say so. A mesh being made is checked
// through the shared polling hook (M11.2, ADR-112); one mesh of a simulation is made at a time. A
// refused request keeps the API's words and the time it gives to try again (M22.4). A generated
// mesh can be deleted (M22.18, ADR-397), and one being made cancelled (M24.36, ADR-404).

import type { JobWait, MeshView } from "@clearfea/spec";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cancelMesh, deleteGeneratedMesh, listSimulationMeshes, type NamedMeshState, requestMesh } from "../api/meshes";
import { type ApiResult, type Refusal, refusalOf } from "../api/request";
import { usePolling, waitChanged } from "../jobs/usePolling";

export type MeshState =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "loaded"; meshes: ReadonlyMap<string, MeshView> };

const NO_MESHES: ReadonlyMap<string, MeshView> = new Map();

/** The latest mesh of each named mesh that has one, by the named mesh's id. */
function byName(list: readonly NamedMeshState[]): Map<string, MeshView> {
  return new Map(list.flatMap((m) => (m.mesh === null ? [] : [[m.meshId, m.mesh] as const])));
}

export function useMesh(simulationId: string | null, onSignedOut: (problem: string) => void) {
  const [state, setState] = useState<MeshState>({ kind: "none" });
  const [requesting, setRequesting] = useState<string | null>(null);
  const [requestProblem, setRequestProblem] = useState<{ meshId: string } & Refusal>();
  const [reusedId, setReusedId] = useState<string | null>(null);
  const [wait, setWait] = useState<JobWait | null>(null);
  const [cancelling, setCancelling] = useState(false);
  /** The simulation open now, for an answer that comes after another was opened. */
  const openId = useRef(simulationId);
  openId.current = simulationId;

  const failed = useCallback(
    (result: ApiResult<unknown>): string | null => {
      if (result.kind === "ok") return null;
      if (result.kind === "signedOut") onSignedOut(result.problem);
      return result.problem;
    },
    [onSignedOut],
  );

  useEffect(() => {
    setRequestProblem(undefined);
    setReusedId(null);
    setWait(null);
    if (simulationId === null) {
      setState({ kind: "none" });
      return;
    }
    let current = true;
    setState({ kind: "loading" });
    void listSimulationMeshes(simulationId).then((result) => {
      if (!current) return;
      const problem = failed(result);
      if (problem !== null || result.kind !== "ok") setState({ kind: "failed", problem: problem ?? "" });
      else {
        setWait(result.value.find((m) => m.mesh?.status === "meshing")?.wait ?? null);
        setState({ kind: "loaded", meshes: byName(result.value) });
      }
    });
    return () => {
      current = false;
    };
  }, [simulationId, failed]);

  const meshes = state.kind === "loaded" ? state.meshes : NO_MESHES;
  // The mesh being made, which is followed until it is ready or failed.
  const meshing = useMemo(() => [...meshes.entries()].find(([, m]) => m.status === "meshing"), [meshes]);
  const meshingKey = meshing === undefined ? null : `${meshing[0]}/${meshing[1].id}`;
  usePolling(meshingKey === null || simulationId === null ? null : `${simulationId}/${meshingKey}`, async (current) => {
    if (simulationId === null || meshing === undefined) return { changed: false };
    const result = await listSimulationMeshes(simulationId);
    if (!current()) return { changed: false };
    if (result.kind !== "ok") {
      failed(result);
      return { changed: false };
    }
    const next = result.value.find((m) => m.meshId === meshing[0]);
    const changed = next?.mesh?.status !== "meshing" || waitChanged(wait, next?.wait ?? null);
    setWait(next?.wait ?? null);
    setState({ kind: "loaded", meshes: byName(result.value) });
    return { changed, retryAfter: next?.wait?.retryAfter };
  });

  /** Makes, or reuses, the mesh of a named mesh of the saved setup. */
  const generate = useCallback(
    async (meshId: string) => {
      if (simulationId === null) return;
      setRequesting(meshId);
      const result = await requestMesh(simulationId, meshId);
      setRequesting(null);
      failed(result);
      if (result.kind !== "ok") {
        setRequestProblem({ meshId, ...(refusalOf(result) ?? { problem: "" }) });
        return;
      }
      setRequestProblem(undefined);
      setReusedId(result.value.reused ? result.value.mesh.id : null);
      setWait(result.value.wait);
      setState((was) => {
        const next = new Map(was.kind === "loaded" ? was.meshes : []);
        next.set(meshId, result.value.mesh);
        return { kind: "loaded", meshes: next };
      });
    },
    [simulationId, failed],
  );

  /**
   * Cancels the mesh being made for a named mesh (M24.36): one still queued ends with the answer,
   * one a worker has is followed until its worker has stopped.
   */
  const cancel = useCallback(
    async (meshId: string) => {
      const making = meshes.get(meshId);
      if (simulationId === null || making?.status !== "meshing") return;
      setCancelling(true);
      const result = await cancelMesh(making.id);
      setCancelling(false);
      failed(result);
      if (openId.current !== simulationId) return;
      // A mesh that finished meanwhile is refused; the next check shows how it ended.
      setRequestProblem(result.kind === "ok" ? undefined : { meshId, ...(refusalOf(result) ?? { problem: "" }) });
      if (result.kind !== "ok") return;
      setWait(result.value.wait);
      setState((was) => (was.kind === "loaded" ? { kind: "loaded", meshes: new Map(was.meshes).set(meshId, result.value.value) } : was));
    },
    [simulationId, meshes, failed],
  );

  /**
   * Deletes what was generated for a named mesh (M22.18); its settings stay in the setup. Gives why
   * it could not be deleted, or null once it is gone.
   */
  const remove = useCallback(
    async (meshId: string): Promise<string | null> => {
      if (simulationId === null) return null;
      const result = await deleteGeneratedMesh(simulationId, meshId);
      const problem = failed(result);
      // The named meshes of two simulations may have the same ids.
      if (problem !== null || openId.current !== simulationId) return problem;
      setRequestProblem((was) => (was?.meshId === meshId ? undefined : was));
      setState((was) => (was.kind === "loaded" ? { kind: "loaded", meshes: new Map([...was.meshes].filter(([id]) => id !== meshId)) } : was));
      return null;
    },
    [simulationId, failed],
  );

  const making = useMemo(() => (meshing === undefined ? null : { meshId: meshing[0], wait }), [meshing, wait]);
  return {
    state,
    /** The latest mesh of each named mesh that has one. */
    meshes,
    generate,
    cancel,
    /** True while a cancel is being asked for. */
    cancelling,
    remove,
    /** The named mesh a request is being sent for, or null. */
    requesting,
    requestProblem,
    /** The id of the mesh the last request reused, made earlier with the same settings. */
    reusedId,
    /** The named mesh being made and how its job is getting on, or null. */
    wait: making,
  };
}
