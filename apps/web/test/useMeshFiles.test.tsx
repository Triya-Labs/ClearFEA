// SPDX-License-Identifier: AGPL-3.0-or-later
// The hook that reads a mesh's files for the quality views (M20.9c, ADR-245): it asks once per
// mesh, and keeps the answer although its own loading state re-renders the component.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ApiResult } from "../src/api/request";
import { type MeshFileReader, useMeshFiles } from "../src/viewer/useMeshFiles";

function bytes(name: string): ArrayBuffer {
  const data = readFileSync(resolve(__dirname, "../../../packages/spec/fixtures", name));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

function reader(quality: ApiResult<ArrayBuffer>): MeshFileReader & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    volume: async (meshId) => {
      asked.push(meshId);
      return { kind: "ok", value: bytes("volume-mesh-v3.bin") };
    },
    quality: async () => quality,
  };
}

describe("useMeshFiles (M20.9c)", () => {
  it("keeps the answer it was given, once, rather than staying at loading", async () => {
    // The fixture's quality file is of four elements, which is not the volume mesh's count: the
    // answer is a problem in words, and it must reach the view.
    const files = reader({ kind: "ok", value: bytes("mesh-quality-v1.bin") });
    const { result, rerender } = renderHook(() => useMeshFiles("m1", true, vi.fn(), files));
    await waitFor(() => expect(result.current?.kind).toBe("failed"));
    expect(result.current).toMatchObject({ problem: expect.stringMatching(/Generate the mesh again/) });
    rerender();
    expect(result.current?.kind).toBe("failed");
    expect(files.asked).toEqual(["m1"]);
  });

  it("says the server's problem, and asks nothing while no view wants the files", async () => {
    const files = reader({ kind: "error", problem: "This mesh was made before each element's quality was kept." });
    const { result, rerender } = renderHook(({ wanted }) => useMeshFiles("m2", wanted, vi.fn(), files), {
      initialProps: { wanted: false },
    });
    expect(result.current).toBeNull();
    expect(files.asked).toEqual([]);
    rerender({ wanted: true });
    await waitFor(() => expect(result.current).toEqual({ kind: "failed", problem: "This mesh was made before each element's quality was kept." }));
  });
});
