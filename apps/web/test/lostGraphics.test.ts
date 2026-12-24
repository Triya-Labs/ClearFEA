// SPDX-License-Identifier: AGPL-3.0-or-later
// The model after the browser reset its graphics (M22.25, ADR-406; launch check, item 23): the canvas
// is empty then, three.js makes its state anew when they come back, and the view draws itself again
// without a move of the pointer. jsdom has no WebGL, so the renderer is a stand-in that counts what it
// is asked to draw; E-13 takes the graphics away in a browser.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModelView } from "../src/viewer/ModelView";

const drawn = vi.hoisted(() => ({ count: 0 }));

vi.mock("three", async (original) => {
  const three = await original<typeof import("three")>();
  class StandInRenderer {
    readonly domElement = document.createElement("canvas");
    setPixelRatio() {}
    setClearColor() {}
    setSize() {}
    getSize(size: InstanceType<typeof three.Vector2>) {
      return size.set(1, 1);
    }
    render() {
      drawn.count += 1;
    }
    dispose() {}
  }
  return { ...three, WebGLRenderer: StandInRenderer };
});

let frames: FrameRequestCallback[] = [];
const drawFrames = () => {
  for (const frame of frames.splice(0)) frame(0);
};

beforeEach(() => {
  drawn.count = 0;
  frames = [];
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

it("draws the model again as soon as the browser gives its graphics back", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const told: boolean[] = [];
  const view = new ModelView(host, { onHover: () => {}, onPick: () => {}, onGraphics: (drawing) => told.push(drawing) });
  const canvas = host.querySelector("canvas") as HTMLCanvasElement;
  drawFrames();
  const before = drawn.count;

  canvas.dispatchEvent(new Event("webglcontextlost"));
  drawFrames();
  expect(told).toEqual([false]);
  expect(drawn.count).toBe(before);

  canvas.dispatchEvent(new Event("webglcontextrestored"));
  drawFrames();
  expect(told).toEqual([false, true]);
  expect(drawn.count).toBe(before + 1);

  // A view that is gone draws nothing more.
  view.dispose();
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  drawFrames();
  expect(told).toHaveLength(2);
  expect(drawn.count).toBe(before + 1);
});
