// SPDX-License-Identifier: AGPL-3.0-or-later
// The symbols of supports and loads in the three.js scene the viewer draws (M22.22, ADR-401).
// jsdom has no WebGL, so the renderer is a stand-in that keeps the scene it is asked to draw, as
// in seeThrough.test.ts; the scene, the marks and their matrices are three.js's own.

import { InstancedMesh, Matrix4, type Scene, Vector3 } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Cover, NO_COVER } from "../src/viewer/framing";
import { type LabelBox, meets } from "../src/viewer/labels";
import { ModelView } from "../src/viewer/ModelView";
import type { Glyph, ItemSymbols } from "../src/viewer/symbols";
import { boxPatches, meshOfPatches } from "./massModels";

const drawn = vi.hoisted(() => ({ scenes: [] as unknown[] }));

vi.mock("three", async (original) => {
  const three = await original<typeof import("three")>();
  class StandInRenderer {
    readonly domElement = document.createElement("canvas");
    setPixelRatio() {}
    getPixelRatio() {
      return 1;
    }
    setClearColor() {}
    setSize() {}
    getSize(size: InstanceType<typeof three.Vector2>) {
      return size.set(800, 600);
    }
    render(scene: unknown) {
      drawn.scenes.push(scene);
    }
    dispose() {}
  }
  return { ...three, WebGLRenderer: StandInRenderer };
});

let frames: FrameRequestCallback[] = [];
const opened: string[] = [];
/** What stands over the canvas, as Viewer.tsx tells it. */
let cover: Cover = NO_COVER;

beforeEach(() => {
  drawn.scenes = [];
  frames = [];
  opened.length = 0;
  cover = NO_COVER;
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function scene(): Scene {
  const due = frames;
  frames = [];
  for (const frame of due) frame(0);
  const last = drawn.scenes.at(-1);
  if (last === undefined) throw new Error("Nothing was drawn.");
  return last as Scene;
}

/** A viewer 800 by 600 on a block of 200 x 100 x 40 mm. */
function viewer() {
  const host = document.createElement("div");
  Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  document.body.appendChild(host);
  const view = new ModelView(host, { onHover: () => {}, onPick: () => {}, onSymbol: (id) => opened.push(id) }, { cover: () => cover });
  const mesh = meshOfPatches(boxPatches([0, 0, 0], [200, 100, 40], 1));
  view.setMesh(mesh);
  return { view, host, mesh };
}

const arrow = (over: Partial<Glyph> = {}): Glyph => ({ shape: "force", at: [0.1, 0.1, 0.02], along: [0, -1, 0], end: "tip", normal: [0, 1, 0], share: 1, room: 10, faces: [4], ...over });
const thing = (id: string, over: Partial<ItemSymbols> = {}): ItemSymbols => ({ id, name: `Force ${id}`, value: "3 kN", family: "load", glyphs: [arrow()], lines: [], faces: [4], ...over });

/** The marks as drawn: each instanced solid's matrices, the front pass alone. */
function marks(of: Scene): { length: number; tail: Vector3; tip: Vector3 }[] {
  const out: { length: number; tail: Vector3; tip: Vector3 }[] = [];
  of.traverse((part) => {
    if (!(part instanceof InstancedMesh) || part.renderOrder !== 6) return;
    for (let k = 0; k < part.count; k++) {
      const matrix = new Matrix4();
      part.getMatrixAt(k, matrix);
      out.push({ length: new Vector3().setFromMatrixScale(matrix).y, tail: new Vector3().applyMatrix4(matrix), tip: new Vector3(0, 1, 0).applyMatrix4(matrix) });
    }
  });
  return out;
}
const labels = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".viewer-symbol")];

describe("the symbols in the scene", () => {
  it("an arrow ends on its place however near the camera is, and keeps its length on screen", () => {
    const { view } = viewer();
    view.setSymbols([thing("a")], null);
    const [far] = marks(scene());
    expect(far?.tip.toArray().map((c) => Number(c.toFixed(6)))).toEqual([0.1, 0.1, 0.02]);
    expect(far?.tail.y).toBeCloseTo(0.1 + (far?.length ?? 0), 6);
    const { position, target } = view.cameraView();
    // Half as far from the place the arrow is at: half as long in metres, so as long on screen.
    const half = position.map((c, i) => ((c + ([0.1, 0.1, 0.02][i] ?? 0)) / 2)) as [number, number, number];
    view.setCamera({ position: half, target: target.map((c, i) => (c + ([0.1, 0.1, 0.02][i] ?? 0)) / 2) as [number, number, number] });
    const [close] = marks(scene());
    expect((close?.length ?? 0) / (far?.length ?? 1)).toBeCloseTo(0.5, 2);
    expect(close?.tip.y).toBeCloseTo(0.1, 6);
  });

  it("is never longer than the room it was given", () => {
    const { view } = viewer();
    view.setSymbols([thing("a", { glyphs: [arrow({ room: 0.004 })] })], null);
    expect(marks(scene())[0]?.length).toBeCloseTo(0.004, 6);
  });

  it("goes with the faces it is on when they are hidden, and with what the model view draws next", () => {
    const { view, host, mesh } = viewer();
    view.setSymbols([thing("a"), thing("b", { glyphs: [arrow({ faces: [2] })] })], null);
    view.setHiddenFaces(new Set([4]));
    expect(marks(scene()).map((m) => m.length > 0)).toEqual([false, true]);
    expect(labels(host).map((l) => l.hidden)).toEqual([true, false]);
    view.setMesh(mesh);
    expect(marks(scene())).toEqual([]);
    expect(labels(host)).toEqual([]);
  });

  it("names each item with its value, and a press on the name opens it", () => {
    const { view, host } = viewer();
    view.setSymbols([thing("a"), thing("b", { value: "", family: "support", glyphs: [arrow({ at: [0, 0, 0] })] })], null);
    scene();
    expect(labels(host).map((l) => l.textContent)).toEqual(["Force a3 kN", "Force b"]);
    labels(host)[1]?.click();
    expect(opened).toEqual(["b"]);
  });

  it("draws the open item in its colour, named, while the others step back unnamed and take no press", () => {
    const { view, host } = viewer();
    view.setSymbols([thing("a"), thing("b")], new Set(["b"]));
    scene();
    expect(labels(host).map((l) => l.textContent)).toEqual(["Force b3 kN"]);
    labels(host)[0]?.click();
    expect(opened).toEqual([]);
    // The open one is drawn larger, whichever way the zoom stands.
    const [a, b] = marks(scene());
    expect(b?.length).toBeGreaterThan(a?.length ?? 0);
  });

  it("leaves the others as they are, their names taking no press, while the open item has nothing drawn yet", () => {
    const { view, host } = viewer();
    view.setSymbols([thing("a")], new Set(["new"]));
    scene();
    expect(labels(host).map((l) => l.textContent)).toEqual(["Force a3 kN"]);
    labels(host)[0]?.click();
    expect(opened).toEqual([]);
  });

  it("names an item still without a value first, so its label is not the one left out", () => {
    const { view, host } = viewer();
    view.setSymbols([thing("a"), thing("b", { value: "no value yet", glyphs: [arrow({ shape: "dot", end: undefined })] })], null);
    scene();
    expect(labels(host).map((l) => l.textContent)).toEqual(["Force bno value yet", "Force a3 kN"]);
  });
});

// The tools stand over the canvas's right side and hid the names behind them (M22.37).
describe("a name and what stands over the canvas", () => {
  const [WIDE, HIGH] = [110, 22];
  const box = (left: number, top: number, right: number, bottom: number): LabelBox => ({ left, top, right, bottom });
  /** Where a name is drawn, which jsdom lays out nowhere: its size given, its place from its style. */
  const drawnAt = (label: HTMLElement | undefined): LabelBox => {
    const [, x, y] = /translate\((-?\d+)px, (-?\d+)px\)/.exec(label?.style.transform ?? "") ?? [];
    return box(Number(x), Number(y), Number(x) + WIDE, Number(y) + HIGH);
  };

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(WIDE);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(HIGH);
  });
  afterEach(() => vi.restoreAllMocks());

  /** One force, its name placed with nothing over it, and the same view with `over` put on the canvas. */
  function named(over: (free: LabelBox) => LabelBox[]) {
    const { view, host } = viewer();
    view.setSymbols([thing("a")], null);
    scene();
    const free = drawnAt(labels(host)[0]);
    cover = { ...NO_COVER, edges: over(free) };
    view.redraw();
    scene();
    return { free, now: labels(host)[0] };
  }

  it("goes to another side of its arrow where a tool would hide it", () => {
    const tool = (free: LabelBox) => box(free.left + 40, free.top - 5, free.right + 60, free.bottom + 5);
    const { free, now } = named((at) => [tool(at)]);
    expect(now?.hidden).toBe(false);
    expect(meets(drawnAt(now), tool(free))).toBe(false);
  });

  it("stands beside a tool that hides every side of its arrow's end", () => {
    // Over the arrow's tail and all five places of the name, and not over the tip on the model.
    const tool = (free: LabelBox) => box(free.left - 100, free.top - 40, free.right + 100, free.bottom + 25);
    const { free, now } = named((at) => [tool(at)]);
    expect(now?.hidden).toBe(false);
    const at = drawnAt(now);
    expect(meets(at, tool(free))).toBe(false);
    expect([at.left >= 0, at.top >= 0, at.right <= 800, at.bottom <= 600]).toEqual([true, true, true, true]);
  });

  it("is left out with an arrow that lies wholly under a tool", () => {
    const { now } = named(() => [box(150, 0, 650, 500)]);
    expect(now?.hidden).toBe(true);
  });

  it("is placed again when a card opens over it, though the model stays where it is", () => {
    const { view, host } = viewer();
    view.setSymbols([thing("a")], null);
    scene();
    const free = drawnAt(labels(host)[0]);
    const { position, target } = view.cameraView();
    view.setCamera({ position, target });
    scene();
    const card = box(free.left + 40, free.top - 5, free.right + 60, free.bottom + 5);
    cover = { ...NO_COVER, cards: [card] };
    view.cardsChanged();
    scene();
    expect(view.cameraView()).toEqual({ position, target });
    expect(meets(drawnAt(labels(host)[0]), card)).toBe(false);
  });
});
