// SPDX-License-Identifier: AGPL-3.0-or-later
// The files the mesh's quality views read (M20.9c, ADR-245): the mesh itself and each element's
// quality, fetched once per mesh while a view wants them and kept until another mesh is shown.

import { useEffect, useRef, useState } from "react";
import { fetchMeshQuality, fetchMeshVolume } from "../api/meshes";
import type { ApiResult } from "../api/request";
import { type ElementQuality, MeshQualityError, parseMeshQuality } from "./meshQuality";
import { parseVolumeMesh, type VolumeMesh, VolumeMeshError } from "./section";

/** What has been read of a mesh's files: both, a problem, or nothing yet. */
export type MeshFiles =
  | { kind: "loading" }
  | { kind: "ready"; mesh: VolumeMesh; quality: ElementQuality }
  | { kind: "failed"; problem: string };

export type MeshFileReader = {
  volume: (meshId: string) => Promise<ApiResult<ArrayBuffer>>;
  quality: (meshId: string) => Promise<ApiResult<ArrayBuffer>>;
};

export const OWNER_MESH_FILES: MeshFileReader = { volume: fetchMeshVolume, quality: fetchMeshQuality };

/** The mesh's files while `meshId` is given and `wanted`; null otherwise. */
export function useMeshFiles(
  meshId: string | null,
  wanted: boolean,
  onSignedOut: (problem: string) => void,
  reader: MeshFileReader | null = OWNER_MESH_FILES,
): MeshFiles | null {
  const [files, setFiles] = useState<{ meshId: string; files: MeshFiles } | null>(null);
  // The mesh whose files were last asked for. The answer is kept only while it is still that mesh;
  // a re-render (the loading state's own included) neither asks again nor drops the answer.
  const asked = useRef<string | null>(null);
  const signedOut = useRef(onSignedOut);
  signedOut.current = onSignedOut;
  useEffect(() => {
    if (meshId === null || !wanted || asked.current === meshId) return;
    asked.current = meshId;
    if (reader === null) {
      setFiles({
        meshId,
        files: { kind: "failed", problem: "Each element's quality is shown in your own copy. Copy the example to your projects to see it." },
      });
      return;
    }
    setFiles({ meshId, files: { kind: "loading" } });
    void Promise.all([reader.volume(meshId), reader.quality(meshId)]).then(([volume, quality]) => {
      if (asked.current !== meshId) return;
      for (const reply of [volume, quality]) {
        if (reply.kind === "signedOut") {
          asked.current = null;
          return signedOut.current(reply.problem);
        }
        if (reply.kind === "error") return setFiles({ meshId, files: { kind: "failed", problem: reply.problem } });
      }
      if (volume.kind !== "ok" || quality.kind !== "ok") return;
      try {
        const mesh = parseVolumeMesh(volume.value);
        setFiles({ meshId, files: { kind: "ready", mesh, quality: parseMeshQuality(quality.value, mesh.elementCount) } });
      } catch (error) {
        if (!(error instanceof VolumeMeshError || error instanceof MeshQualityError)) throw error;
        setFiles({ meshId, files: { kind: "failed", problem: error.message } });
      }
    });
  }, [meshId, wanted, reader]);
  return meshId !== null && wanted && files?.meshId === meshId ? files.files : null;
}
