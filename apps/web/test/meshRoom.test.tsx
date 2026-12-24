// SPDX-License-Identifier: AGPL-3.0-or-later
// A mesh too large to run on this server, said before Generate and after, with the coarser mesh
// that fits and a button that sets it (M24.39, ADR-412). The judgement itself is held by
// packages/spec/test/meshFit.test.ts; these are its words, its places and its button.

import {
  emptySimulationSpec,
  estimatorTable,
  type MeshCounts,
  type MeshSettings,
  type MeshView,
  type RunRoom,
  sizingParams,
  type Topology,
} from "@clearfea/spec";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MeshPanel } from "../src/setup/MeshPanel";
import { roomAfter } from "../src/setup/meshRoom";
import { beforeGenerate, useBeforeGenerate, useRunRoom } from "../src/setup/useEstimate";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const STATIC = { analysis: "linear_static" as const };
const SERVER: RunRoom = { seconds: 300, memoryBytes: estimatorTable.limitMemoryBytes, threads: "standard" };
/** A server whose slot holds less: 4 GB. */
const SMALL: RunRoom = { seconds: 300, memoryBytes: 4e9, threads: "standard" };

/** A 200 x 100 x 40 mm block with a slot 2 mm wide, 60 mm long and 30 mm deep in it. */
const SLOTTED = {
  version: 1,
  size: 0.2272,
  bbox: [0, 0, 0, 0.2, 0.1, 0.04],
  gapReach: 0.0227,
  bodies: [{ tag: 1, volume: 8e-4, faces: [1, 2, 3, 4, 5, 6, 7, 8] }],
  faces: [
    ...[0.02, 0.02, 0.008, 0.008, 0.004, 0.004].map((area, k) => ({ tag: k + 1, area, bodies: [1] })),
    ...[7, 8].map((tag) => ({ tag, area: 0.0018, gap: 0.002, bodies: [1] })),
  ],
  edges: [],
} as unknown as Topology;

const at = (fineness: number): MeshSettings => ({ size: null, order: 2, local: [], sizing: { preset: "mechanical", fineness } });
const specOf = (mesh: MeshSettings) => ({ ...emptySimulationSpec("00000000-0000-4000-8000-000000000001", SLOTTED), mesh });

const TOO_LARGE: MeshCounts = { order: 2, elements: 215_842, nodes: 334_401, largestBody: { elements: 215_842, nodes: 334_401 } };

function panel(mesh: MeshSettings, over: Partial<Parameters<typeof MeshPanel>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <MeshPanel
      spec={specOf(mesh)}
      status={undefined}
      mesh={null}
      storable
      requesting={false}
      onChange={onChange}
      onGenerate={vi.fn()}
      onAddLocal={vi.fn()}
      estimate={beforeGenerate(mesh, SLOTTED, "pastix", STATIC, SMALL)}
      {...over}
    />,
  );
  return onChange;
}

const madeMesh = (over: Partial<MeshView> = {}): MeshView => ({
  id: "m1",
  geometryId: "g1",
  size: null,
  order: 2,
  local: [],
  sizing: sizingParams({ preset: "mechanical", fineness: 9 }),
  status: "ready",
  problem: null,
  nodeCount: TOO_LARGE.nodes,
  elementCount: TOO_LARGE.elements,
  quality: null,
  edgesKept: true,
  createdAt: "2026-12-24T12:00:00.000Z",
  ...over,
});

describe("before Generate", () => {
  it("says a mesh is likely to be too large to run, once, above Generate, with a button for the fineness that fits", () => {
    const estimate = beforeGenerate(at(9), SLOTTED, "pastix", STATIC, SMALL);
    const fits = estimate?.room?.coarser;
    if (fits == null || !("fineness" in fits.change)) throw new Error("nothing offered");
    const { fineness } = fits.change;
    expect(fineness).toBeLessThan(9);
    const onChange = panel(at(9));
    const note = screen.getByRole("note", { name: "Size for a run" });
    expect(note.textContent).toMatch(/^This mesh (would be|is likely to be) too large to run on this server: /);
    expect(note.textContent).toContain(`Fineness ${fineness} would give about `);
    fireEvent.click(within(note).getByRole("button", { name: `Use fineness ${fineness}` }));
    expect(onChange.mock.lastCall?.[0].mesh).toEqual(at(fineness));
    // Generate stays: the mesh may be wanted to look at, and the estimate may be off.
    expect((screen.getByRole("button", { name: "Generate mesh" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says nothing where the whole range fits, and a mesh that may not fit under the estimate, without a button", () => {
    panel(at(3), { estimate: beforeGenerate(at(3), SLOTTED, "pastix", STATIC, SERVER) });
    expect(screen.queryByRole("note", { name: "Size for a run" })).toBeNull();
    cleanup();
    // A server between the middle of the range and its high end.
    let seen: ReturnType<typeof beforeGenerate> = null;
    for (let memoryBytes = 0.5e9; memoryBytes < SERVER.memoryBytes && seen === null; memoryBytes *= 1.1) {
      const estimate = beforeGenerate(at(5), SLOTTED, "pastix", STATIC, { ...SERVER, memoryBytes });
      if (estimate?.room?.level === "may") seen = estimate;
    }
    expect(seen).not.toBeNull();
    panel(at(5), { estimate: seen });
    const note = screen.getByRole("note", { name: "Size for a run" });
    expect(screen.getByTestId("estimate-before-generate").contains(note)).toBe(true);
    expect(note.textContent).toMatch(/^This mesh should be small enough to run on this server, but it may come out too large: about [\d,]+ degrees of freedom expected, up to about [\d,]+, where PaStiX takes about [\d,]+ for a model like this one\.$/);
    expect(within(note).queryByRole("button")).toBeNull();
  });

  it("says nothing of the mesh to come while it is being made", () => {
    panel(at(9), { mesh: madeMesh({ status: "meshing", nodeCount: null, elementCount: null }) });
    expect(screen.queryByRole("note", { name: "Size for a run" })).toBeNull();
  });
});

describe("a finished mesh that is too large", () => {
  it("is told by its own counts, with the fineness that fits", () => {
    const madeRoom = roomAfter(TOO_LARGE, at(9), SLOTTED, { solver: "pastix", kind: STATIC, room: SERVER });
    if (madeRoom?.coarser == null || !("fineness" in madeRoom.coarser.change)) throw new Error("nothing offered");
    const { fineness } = madeRoom.coarser.change;
    expect(madeRoom.level).toBe("over");
    expect(madeRoom.words).toMatch(
      new RegExp(
        `^This mesh is too large to run on this server: 1,003,203 degrees of freedom, where PaStiX takes about [\\d,]+ for a model like this one\\. Fineness ${fineness} would give about [\\d,]+ elements, which should fit\\.$`,
      ),
    );
    const onChange = panel(at(9), { mesh: madeMesh(), madeRoom, estimate: beforeGenerate(at(9), SLOTTED, "pastix", STATIC, SERVER) });
    const note = screen.getByRole("note", { name: "Size for a run" });
    expect(note.textContent).toContain("server: 1,003,203 degrees of freedom");
    fireEvent.click(within(note).getByRole("button", { name: `Use fineness ${fineness}` }));
    expect(onChange.mock.lastCall?.[0].mesh).toEqual(at(fineness));
  });

  it("says nothing of one that fits, whatever the estimate said, and what else to do where no fineness fits", () => {
    expect(roomAfter({ ...TOO_LARGE, elements: 60_000, nodes: 95_000, largestBody: { elements: 60_000, nodes: 95_000 } }, at(9), SLOTTED, { solver: "pastix", kind: STATIC, room: SERVER })).toBeNull();
    panel(at(9), { mesh: madeMesh(), madeRoom: null });
    expect(screen.queryByRole("note", { name: "Size for a run" })).toBeNull();
    const none = roomAfter(TOO_LARGE, at(1), SLOTTED, { solver: "pastix", kind: STATIC, room: SERVER });
    expect(none?.coarser).toBeNull();
    expect(none?.words).toContain("No coarser size alone is likely to fit.");
    expect(none?.words).toContain("remove small features in Prepare");
  });

  it("speaks of the estimator's own machine where the server's largest run is not known", () => {
    const words = roomAfter(TOO_LARGE, at(9), SLOTTED, { solver: "pastix", kind: STATIC, room: null })?.words;
    expect(words).toMatch(/^This mesh is too large to run on a 17 GB machine: /);
  });
});

describe("the server's largest run", () => {
  it("is asked for once the simulation is open and again with each mesh, and stays unknown when it cannot be read", async () => {
    let answer: Response | (() => Response) = () => Response.json({ room: SERVER });
    const fetchMock = vi.fn(async () => (typeof answer === "function" ? answer() : answer));
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(({ open, asked }) => useRunRoom(open, asked), { initialProps: { open: false, asked: null as string | null } });
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ open: true, asked: null });
    await waitFor(() => expect(result.current).toEqual(SERVER));
    answer = () => Response.json({ room: SMALL });
    rerender({ open: true, asked: "m1" });
    await waitFor(() => expect(result.current).toEqual(SMALL));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // A server from before the route: what was known stays, and nothing is told.
    answer = () => Response.json({ error: "There is no such address." }, { status: 404 });
    rerender({ open: true, asked: "m2" });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current).toEqual(SMALL);
  });

  it("keeps the answers of the last settings, by their values, and forgets them with the preparation", () => {
    const { result } = renderHook(() => useBeforeGenerate());
    const first = result.current(at(5), SLOTTED, "pastix", STATIC, SERVER);
    expect(first).toEqual(beforeGenerate(at(5), SLOTTED, "pastix", STATIC, SERVER));
    expect(result.current({ ...at(5) }, SLOTTED, "pastix", { ...STATIC }, { ...SERVER })).toBe(first);
    expect(result.current(at(5), SLOTTED, "pastix", STATIC, SMALL)).not.toBe(first);
    const again = { ...SLOTTED };
    expect(result.current(at(5), again, "pastix", STATIC, SERVER)).not.toBe(first);
  });
});
