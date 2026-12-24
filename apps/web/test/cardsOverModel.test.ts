// SPDX-License-Identifier: AGPL-3.0-or-later
// The model stays within reach while a tool's card is open over it (M22.29, ADR-413; launch check,
// item 17). jsdom has no WebGL and lays nothing out, so the renderer is a stand-in that keeps the
// camera it is asked to draw with, the canvas has the size of the viewer in a 1280 x 720 window, and
// the cards stand where a browser put them there; where the model is drawn is worked out from the
// camera and the model's own points.

import { type Camera, Vector3 } from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseDisplayMesh } from "../src/viewer/displayMesh";
import { type Cover, hiddenShare } from "../src/viewer/framing";
import type { LabelBox } from "../src/viewer/labels";
import { ModelView } from "../src/viewer/ModelView";
import { readFixture } from "./fixtures";

const drawn = vi.hoisted(() => ({ cameras: [] as unknown[] }));

vi.mock("three", async (original) => {
  const three = await original<typeof import("three")>();
  class StandInRenderer {
    readonly domElement = document.createElement("canvas");
    setPixelRatio() {}
    getPixelRatio() {
      return 1;
    }
    setClearColor() {}
    setSize(width: number, height: number) {
      for (const [side, value] of [["clientWidth", width], ["clientHeight", height]] as const) Object.defineProperty(this.domElement, side, { value, configurable: true });
    }
    getSize(size: InstanceType<typeof three.Vector2>) {
      return size.set(1, 1);
    }
    render(_scene: unknown, camera: unknown) {
      drawn.cameras.push(camera);
    }
    dispose() {}
  }
  return { ...three, WebGLRenderer: StandInRenderer };
});

const plate = parseDisplayMesh(readFixture("display-two-faces.bin"));
const [WIDTH, HEIGHT] = [644, 530];
const box = (left: number, top: number, right: number, bottom: number): LabelBox => ({ left, top, right, bottom });
const LEGEND = box(12, 16, 217, 314);
const STRIP = box(590, 76, 632, 336);
/** The Path plot card before (beside the strip) and where it stands now (at the foot). */
const BESIDE = box(240, 84, 580, 400);
const FOOT = box(240, 265, 580, 518);

let frames: FrameRequestCallback[] = [];
let cover: Cover;

beforeEach(() => {
  drawn.cameras = [];
  frames = [];
  cover = { legend: LEGEND, strip: STRIP, cards: [], edges: [] };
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

function viewer(): ModelView {
  const host = document.createElement("div");
  for (const [side, value] of [["clientWidth", WIDTH], ["clientHeight", HEIGHT]] as const) Object.defineProperty(host, side, { value });
  document.body.appendChild(host);
  const view = new ModelView(host, { onHover: () => {}, onPick: () => {} }, { cover: () => cover });
  view.setMesh(plate);
  return view;
}

/** The box round the model's points as drawn now, in pixels of the canvas. */
function model(): LabelBox {
  for (const frame of frames.splice(0)) frame(0);
  const camera = drawn.cameras.at(-1) as Camera;
  camera.updateMatrixWorld();
  const at = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let i = 0; i < plate.positions.length; i += 3) {
    const point = new Vector3().fromArray(plate.positions, i).project(camera);
    const [x, y] = [((point.x + 1) / 2) * WIDTH, ((1 - point.y) / 2) * HEIGHT];
    at.left = Math.min(at.left, x);
    at.right = Math.max(at.right, x);
    at.top = Math.min(at.top, y);
    at.bottom = Math.max(at.bottom, y);
  }
  return at;
}

const meets = (a: LabelBox, b: LabelBox) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const inside = (a: LabelBox) => a.left >= 0 && a.top >= 0 && a.right <= WIDTH && a.bottom <= HEIGHT;

const expectView = (view: ModelView, camera: ReturnType<ModelView["cameraView"]>) => {
  const now = view.cameraView();
  for (const part of ["position", "target"] as const) for (const axis of [0, 1, 2] as const) expect(now[part][axis]).toBeCloseTo(camera[part][axis], 9);
};

/** The left button of a mouse over the canvas, and its wheel. */
function pointer() {
  const canvas = document.querySelector("canvas") as HTMLCanvasElement;
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  return {
    mouse: (type: string, clientX: number, clientY: number) =>
      canvas.dispatchEvent(Object.assign(new MouseEvent(type, { clientX, clientY, button: 0, buttons: type === "pointerup" ? 0 : 1, bubbles: true }), { pointerId: 1, pointerType: "mouse" })),
    wheel: (deltaY: number) => canvas.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true })),
  };
}

it("draws a model it framed itself clear of a card that opens, whole, and back when it closes", () => {
  const view = viewer();
  const alone = view.cameraView();
  expect(meets(model(), FOOT)).toBe(true);
  cover = { ...cover, cards: [FOOT] };
  view.cardsChanged();
  const now = model();
  for (const card of [FOOT, LEGEND, STRIP]) expect(meets(now, card)).toBe(false);
  expect(inside(now)).toBe(true);
  expect(now.right - now.left).toBeGreaterThan(150);
  cover = { ...cover, cards: [] };
  view.cardsChanged();
  expectView(view, alone);
});

it("fits and resets the view clear of an open card too", () => {
  const view = viewer();
  cover = { ...cover, cards: [FOOT] };
  for (const frame of [() => view.fitView(), () => view.resetView([0, 0, 1])]) {
    frame();
    const now = model();
    expect(meets(now, FOOT)).toBe(false);
    expect(inside(now)).toBe(true);
  }
});

it("moves a view the person chose only where a card hides much of the model, and gives it back", () => {
  const view = viewer();
  view.resetView([0.2, 0.3, 1]);
  const own = view.cameraView();
  const direction = (v: typeof own) => new Vector3(...v.position).sub(new Vector3(...v.target)).normalize();

  // A corner of the model under a small card: the view stays.
  const was = model();
  cover = { ...cover, cards: [box(was.right - 20, was.bottom - 20, was.right + 100, was.bottom + 100)] };
  view.cardsChanged();
  expectView(view, own);

  // Most of it: the model moves, looked at from the same side.
  cover = { ...cover, cards: [BESIDE] };
  view.cardsChanged();
  expect(meets(model(), BESIDE)).toBe(false);
  expect(direction(view.cameraView()).distanceTo(direction(own))).toBeLessThan(1e-9);

  cover = { ...cover, cards: [] };
  view.cardsChanged();
  expectView(view, own);

  // A view they chose while the card was open is theirs when it closes.
  cover = { ...cover, cards: [BESIDE] };
  view.cardsChanged();
  const chosen = { position: [0.4, 0.1, 0.2], target: [0, 0, 0] } as const;
  view.setCamera({ position: [...chosen.position], target: [...chosen.target] });
  cover = { ...cover, cards: [] };
  view.cardsChanged();
  expectView(view, { position: [...chosen.position], target: [...chosen.target] });
});

it("slides a model zoomed past the canvas and never draws it smaller", () => {
  const view = viewer();
  const { position, target } = view.cameraView();
  const near = (k: 0 | 1 | 2) => target[k] + (position[k] - target[k]) / 6;
  view.setCamera({ position: [near(0), near(1), near(2)], target });
  const was = view.cameraView();
  const apart = (v: typeof was) => new Vector3(...v.position).distanceTo(new Vector3(...v.target));
  cover = { ...cover, cards: [FOOT] };
  view.cardsChanged();
  expect(apart(view.cameraView())).toBeCloseTo(apart(was), 9);
  // What stood in the middle of the canvas between the cards at its sides is in the free part's middle.
  for (const frame of frames.splice(0)) frame(0);
  const middle = new Vector3(...target).project(drawn.cameras.at(-1) as Camera);
  expect(((1 - middle.y) / 2) * HEIGHT).toBeCloseTo((FOOT.top - 8) / 2, 0);
});

it("follows a card that grows over the model only in a view it framed or moved itself", () => {
  const view = viewer();
  const small = box(BESIDE.left, BESIDE.top, BESIDE.right, 90);
  cover = { ...cover, cards: [small] };
  view.cardsChanged();
  cover = { ...cover, cards: [BESIDE] };
  view.cardsChanged(true);
  expect(meets(model(), BESIDE)).toBe(false);
  // Taller still, and still beside the model: nothing moves under the pointer.
  const settled = view.cameraView();
  view.cardsChanged(true);
  expectView(view, settled);

  // The person turned the model with the card open: a card that grows leaves it to them.
  view.setCamera({ position: [0.1, 0.1, 0.5], target: [0, 0, 0] });
  const own = view.cameraView();
  view.cardsChanged(true);
  expectView(view, own);
});

it("turns the model where it stands beside a card, not about the canvas's middle under it", () => {
  const view = viewer();
  cover = { ...cover, cards: [FOOT] };
  view.cardsChanged();
  const middleOf = ({ left, top, right, bottom }: LabelBox) => [(left + right) / 2, (top + bottom) / 2] as const;
  const [x, y] = middleOf(model());
  const { mouse } = pointer();
  const from = (v: ReturnType<ModelView["cameraView"]>) => new Vector3(...v.position).sub(new Vector3(...v.target)).normalize();
  const before = from(view.cameraView());
  mouse("pointerdown", 400, 100);
  for (const step of [1, 2, 3, 4]) mouse("pointermove", 400 + 40 * step, 100 + 15 * step);
  mouse("pointerup", 560, 160);
  // Turned well round and over, and drawn about where it was: its middle a few pixels from there.
  expect(from(view.cameraView()).distanceTo(before)).toBeGreaterThan(1);
  const now = model();
  expect(Math.hypot(middleOf(now)[0] - x, middleOf(now)[1] - y)).toBeLessThan(25);
  expect(hiddenShare(now, box(0, 0, WIDTH, HEIGHT), [FOOT])).toBeLessThan(0.1);
});

it("gives the model its place back after clicks on it with a card open, and keeps a view turned or zoomed to", () => {
  const view = viewer();
  const { mouse, wheel } = pointer();
  const framed = view.cameraView();
  const open = () => {
    cover = { ...cover, cards: [FOOT] };
    view.cardsChanged();
  };
  const close = () => {
    cover = { ...cover, cards: [] };
    view.cardsChanged();
  };

  // A point picked for the card: a click, with the pixel or two a hand moves in it.
  open();
  mouse("pointerdown", 400, 100);
  mouse("pointermove", 402, 101);
  mouse("pointerup", 402, 101);
  close();
  expectView(view, framed);

  // The same in a view the person chose, which the card moved.
  view.resetView([0.2, 0.3, 1]);
  wheel(-1);
  const own = view.cameraView();
  open();
  mouse("pointerdown", 400, 100);
  mouse("pointerup", 400, 100);
  close();
  expectView(view, own);

  // Zoomed with the card open: a view of their own, which closing the card leaves alone.
  open();
  wheel(-1);
  const zoomed = view.cameraView();
  close();
  expectView(view, zoomed);
});

// The label of a marker, and what a click picks, on the same model (M22.37, ADR-422).
it("writes the largest value's label clear of the view cube", () => {
  const [wide, high] = [120, 24];
  const sizes = [vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(wide), vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(high)];
  try {
    cover = { ...cover, legend: null };
    const view = viewer();
    // The stand-in renderer leaves the camera's matrices to model(), so the markers are placed after it.
    model();
    view.setMarkers([{ kind: "max", text: "Max 326.8 MPa", vertex: 0 }]);
    model();
    const marker = document.querySelector<HTMLElement>(".viewer-marker-max");
    const label = marker?.firstElementChild as HTMLElement;
    const [x, y] = [Number.parseFloat(marker?.style.left ?? ""), Number.parseFloat(marker?.style.top ?? "")];
    const written = () => {
      const [left, top] = [x + Number.parseFloat(label.style.left), y + Number.parseFloat(label.style.top)];
      return box(left, top, left + wide, top + high);
    };
    expect(written().left).toBe(x + 9);
    // The cube, over the right end of where the label is written.
    const cube = box(x + 60, y - 40, x + 112, y + 12);
    cover = { ...cover, edges: [cube] };
    view.redraw();
    model();
    expect(written().right).toBe(x - 9);
    // Something at the other side too: further down, clear of both.
    cover = { ...cover, edges: [cube, box(x - 100, y - 30, x - 20, y - 2)] };
    view.redraw();
    model();
    expect(cover.edges.some((over) => meets(written(), over))).toBe(false);
  } finally {
    for (const size of sizes) size.mockRestore();
  }
});

it("tells a click with Shift from one with Ctrl, which toggles as a plain one, and picks nothing with a Mac's right click", () => {
  const host = document.createElement("div");
  for (const [side, value] of [["clientWidth", WIDTH], ["clientHeight", HEIGHT]] as const) Object.defineProperty(host, side, { value });
  document.body.appendChild(host);
  const picks: (string | undefined)[] = [];
  let menus = 0;
  const view = new ModelView(host, { onHover: () => {}, onPick: (_tag, how) => picks.push(how), onMenu: () => menus++ });
  view.setMesh(plate);
  const at = model();
  const [clientX, clientY] = [(at.left + at.right) / 2, (at.top + at.bottom) / 2];
  pointer();
  const canvas = host.querySelector("canvas") as HTMLCanvasElement;
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
  const press = (keys: MouseEventInit, menu = false) => {
    for (const type of ["pointerdown", ...(menu ? ["contextmenu"] : []), "pointerup"])
      canvas.dispatchEvent(Object.assign(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true, ...keys }), { pointerId: 1, pointerType: "mouse" }));
  };
  press({});
  press({ shiftKey: true });
  press({ ctrlKey: true });
  press({ metaKey: true });
  expect(picks).toEqual([undefined, "add", undefined, undefined]);
  press({ ctrlKey: true }, true);
  expect([picks.length, menus]).toEqual([4, 1]);
  press({});
  expect(picks.length).toBe(5);
});
