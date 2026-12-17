// SPDX-License-Identifier: AGPL-3.0-or-later
// Screenshot and video capture of the result view (M17.2, ADR-118). A screenshot is the
// viewer's picture finished as a report figure is (ADR-011): the legend, the min/max markers
// and probes and the axes drawn in, on the viewer's background colour, as PNG. A video is the
// browser's MediaRecorder on a canvas each drawing of the scene is copied to, with the legend,
// as WebM: a few seconds, or two cycles of the animation while the model moves. Nothing is sent
// to the server; the file is saved on the user's computer. Since M21.11 (ADR-307) a moving shape
// can also be saved as an animated GIF (SPEC 11.9): one cycle of the animation, its frames taken
// from the drawings of the scene as they come and encoded in the browser (gif.ts).

import type { LegendContent } from "../layout/Viewer";
import { paintFigure, paintFrame, pngOf } from "./figure";
import { encodeGif, type GifFrame } from "./gif";
import type { ModelView } from "./ModelView";

/** How long a video of a model that does not move lasts: time to orbit it once by hand. */
export const STILL_VIDEO_MS = 4000;

/** The frame rate a video is recorded at. */
const FRAMES_PER_SECOND = 30;

/** The viewer's picture with its legend, markers and axes, as PNG. */
export function screenshot(view: ModelView, legend: LegendContent | null, background: string): Promise<Blob> {
  return pngOf(paintFigure(view.snapshot(), legend, background));
}

/** The WebM type this browser records, or null when it records none. */
export function videoType(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement.prototype.captureStream !== "function") return null;
  return ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export const NO_VIDEO =
  "This browser cannot record video of a canvas. Use a current Chrome, Edge or Firefox, or take a screenshot instead.";

/**
 * Records the viewer for `durationMs` and gives the WebM file, or a reason it cannot. Every
 * drawing of the scene is copied, with the legend, to a canvas of the same size whose stream is
 * recorded; while nothing moves the scene is drawn again each frame so the video has frames.
 */
export function recordVideo(
  view: ModelView,
  legend: LegendContent | null,
  background: string,
  durationMs: number,
): Promise<Blob | string> {
  const type = videoType();
  if (type === null) return Promise.resolve(NO_VIDEO);
  const source = view.canvas;
  const canvas = document.createElement("canvas");
  // Even sizes, which video encoders need.
  canvas.width = Math.max(2, source.width - (source.width % 2));
  canvas.height = Math.max(2, source.height - (source.height % 2));
  const context = canvas.getContext("2d");
  if (context === null) return Promise.resolve(NO_VIDEO);
  paintFrame(context, source, legend, background);
  const stop = view.onFrame((drawn) => paintFrame(context, drawn, legend, background));
  let frame = 0;
  const redraw = () => {
    view.redraw();
    frame = requestAnimationFrame(redraw);
  };
  frame = requestAnimationFrame(redraw);
  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(canvas.captureStream(FRAMES_PER_SECOND), { mimeType: type });
  return new Promise((resolve) => {
    const finish = (result: Blob | string) => {
      cancelAnimationFrame(frame);
      stop();
      resolve(result);
    };
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () =>
      finish(chunks.length === 0 ? "The browser recorded no video. Try again." : new Blob(chunks, { type: "video/webm" }));
    recorder.onerror = () => finish("The browser stopped recording the video. Try again, or take a screenshot instead.");
    recorder.start();
    setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop();
    }, durationMs);
  });
}

/** How often a GIF takes a frame, in milliseconds: 12.5 frames a second, which GIF's delays in
 * hundredths of a second hold exactly. */
export const GIF_FRAME_MS = 80;

/** The widest a GIF is drawn, in pixels: the viewer's picture is scaled down to it. */
export const GIF_WIDTH = 800;

export const NOT_MOVING =
  "A GIF records one cycle of the moving shape. Play the animation (Animate in the ribbon), then save the GIF.";

/** The size a GIF of a picture this large is drawn at: at most GIF_WIDTH wide, in proportion. */
export function gifSize(width: number, height: number): { width: number; height: number } {
  const k = Math.min(1, GIF_WIDTH / Math.max(1, width));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * Records `durationMs` of the moving view (one cycle of its animation) as an animated GIF with
 * its legend, or gives the reason it cannot. A frame is taken from the first drawing of the scene
 * after each GIF_FRAME_MS; the frames are then encoded in the browser.
 */
export function recordGif(
  view: ModelView,
  legend: LegendContent | null,
  background: string,
  durationMs: number,
): Promise<Blob | string> {
  const source = view.canvas;
  const canvas = document.createElement("canvas");
  ({ width: canvas.width, height: canvas.height } = gifSize(source.width, source.height));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) return Promise.resolve("This browser cannot draw the GIF's frames. Take a screenshot instead.");
  const frames: GifFrame[] = [];
  let due = 0;
  const started = performance.now();
  return new Promise((resolve) => {
    let stop = () => {};
    const finish = () => {
      stop();
      if (frames.length < 2) return resolve("The view drew too few frames for a GIF. Try again with the animation playing.");
      try {
        resolve(new Blob([encodeGif(frames, GIF_FRAME_MS / 10)], { type: "image/gif" }));
      } catch (error) {
        resolve(error instanceof Error ? error.message : "The browser could not make the GIF. Try again.");
      }
    };
    stop = view.onFrame((drawn) => {
      const now = performance.now() - started;
      if (now < due) return;
      due += GIF_FRAME_MS;
      paintFrame(context, drawn, legend, background);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      frames.push({ width: canvas.width, height: canvas.height, rgba: data });
    });
    // The animation draws the scene every frame; a redraw makes sure the first is taken at once.
    view.redraw();
    setTimeout(finish, durationMs);
  });
}
