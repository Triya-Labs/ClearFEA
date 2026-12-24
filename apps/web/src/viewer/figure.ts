// SPDX-License-Identifier: AGPL-3.0-or-later
// Finishes a report figure (M7.2, ADR-011) on a 2D canvas: the viewer's picture with what the
// viewer shows as HTML over it drawn in, so the figure reads like the screen: the legend at the
// top left, the min/max markers at their points, and an axis triad at the bottom left. Sizes are
// for a figure about 16 cm wide on the page.

import type { LegendContent } from "../layout/Viewer";
import { type LabelBox, placeLabel } from "./labels";
import type { Snapshot } from "./ModelView";

/** Size of a report figure in pixels: about 250 dpi across a 16 cm column. */
export const FIGURE_WIDTH = 1600;
export const FIGURE_HEIGHT = 1000;

const FONT = "Helvetica, Arial, sans-serif";
const TEXT = "#212529";
const MARKER_COLOURS = { min: "#1864ab", max: "#c92a2a", probe: "#212529", path: "#d6336c", line: "#7048e8", fault: "#b45309" } as const;
const AXIS_COLOURS = ["#c92a2a", "#2b8a3e", "#1864ab"] as const;

/** The ground a report figure is painted on, top to bottom, as the approved drawing's figures
 * (M25.9 follow-up): the model reads against it, and the page's white frames it. */
export const REPORT_GROUND: readonly [string, string] = ["#f5f7fa", "#dfe4eb"];

/** Draws the snapshot with its legend (for a result plot), markers and axes on a new canvas.
 * A screenshot of the viewer (M17.2) gives the colour behind the model, which the viewer's
 * canvas leaves clear, and draws the overlay smaller in proportion to its narrower picture. */
export function paintFigure(
  snapshot: Snapshot,
  legend: LegendContent | null,
  background: string | readonly [string, string] | null = null,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = snapshot.image.width;
  canvas.height = snapshot.image.height;
  const context = canvas.getContext("2d");
  if (context === null) return snapshot.image;
  if (background !== null) {
    if (typeof background === "string") context.fillStyle = background;
    else {
      // A report figure's ground (M25.9 follow-up): light at the top, a little darker below.
      const ground = context.createLinearGradient(0, 0, 0, canvas.height);
      ground.addColorStop(0, background[0]);
      ground.addColorStop(1, background[1]);
      context.fillStyle = ground;
    }
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(snapshot.image, 0, 0);
  const k = overlayScale(canvas.width);
  const placed: LabelBox[] = [];
  // From the top down, so that the labels of points close together stand in the points' order.
  for (const { marker, x, y } of [...snapshot.markers].sort((a, b) => a.y - b.y)) placed.push(drawMarker(context, marker.kind, marker.text, x, y, k, placed));
  if (legend !== null) drawLegend(context, legend, k);
  drawAxes(context, snapshot.axes, 70 * k, canvas.height - 70 * k, k);
  return canvas;
}

/** How large the overlay is drawn on a picture this wide: as on a report figure at its width
 * and wider, smaller on a narrower one, never under half. */
export function overlayScale(width: number): number {
  return Math.min(1, Math.max(0.5, width / FIGURE_WIDTH));
}

/** Draws a frame of a video of the viewer (M17.2): the background, the viewer's picture and
 * the legend, at the canvas's size. */
export function paintFrame(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  legend: LegendContent | null,
  background: string,
): void {
  const { width, height } = context.canvas;
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  if (legend !== null) drawLegend(context, legend, overlayScale(width));
}

/** The canvas as PNG bytes. */
export function pngOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob === null ? reject(new Error("The browser could not encode the figure as PNG.")) : resolve(blob)), "image/png");
  });
}

/** Draws a point's dot and its label, clear of the labels in `placed`, and gives the label's box. */
function drawMarker(
  context: CanvasRenderingContext2D,
  kind: keyof typeof MARKER_COLOURS,
  text: string,
  x: number,
  y: number,
  k: number,
  placed: readonly LabelBox[],
): LabelBox {
  const colour = MARKER_COLOURS[kind];
  context.beginPath();
  context.arc(x, y, 8 * k, 0, 2 * Math.PI);
  context.fillStyle = colour;
  context.fill();
  context.lineWidth = 2 * k;
  context.strokeStyle = "#ffffff";
  context.stroke();
  context.font = `${24 * k}px ${FONT}`;
  const width = context.measureText(text).width + 16 * k;
  // The label sits up and to the right of the point, kept inside the picture.
  const left = Math.min(x + 12 * k, context.canvas.width - width - 4 * k);
  const box = placeLabel(placed, left, Math.max(y, 48 * k), width, 34 * k, 44 * k, 14 * k, 4 * k);
  const { top } = box;
  // A label moved away from its point is joined to it, so that each name is read with its own.
  if (Math.min(Math.abs(top - y), Math.abs(box.bottom - y)) > 34 * k) {
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(left, top + 17 * k);
    context.strokeStyle = colour;
    context.stroke();
  }
  context.fillStyle = "rgb(255 255 255 / 92%)";
  context.fillRect(left, top, width, 34 * k);
  context.strokeStyle = colour;
  context.strokeRect(left, top, width, 34 * k);
  context.fillStyle = TEXT;
  context.textBaseline = "middle";
  context.fillText(text, left + 8 * k, top + 17 * k);
  return box;
}

/** The least width a legend's notes are wrapped to, in pixels of a figure 1600 wide. */
const NOTE_WIDTH = 380;

/** A note as the lines that fit `across`, broken between words; a word wider than that stays whole. */
function wrapped(context: CanvasRenderingContext2D, note: string, across: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of note.split(" ")) {
    const longer = line === "" ? word : `${line} ${word}`;
    if (line !== "" && context.measureText(longer).width > across) {
      lines.push(line);
      line = word;
    } else {
      line = longer;
    }
  }
  return line === "" ? lines : [...lines, line];
}

function drawLegend(context: CanvasRenderingContext2D, legend: LegendContent, k = 1) {
  const left = 24 * k;
  const top = 24 * k;
  const row = 34 * k;
  const swatch = 40 * k;
  context.font = `bold ${26 * k}px ${FONT}`;
  const titleWidth = context.measureText(legend.title).width;
  context.font = `${24 * k}px ${FONT}`;
  const rowWidth = Math.max(0, ...legend.rows.map((r) => context.measureText(r.text).width)) + swatch + 12 * k;
  context.font = `${20 * k}px ${FONT}`;
  // A note longer than the legend's rows is wrapped (M25.9), so the legend stays a column at the
  // picture's side and does not lie across the model.
  const across = Math.max(titleWidth, rowWidth, NOTE_WIDTH * k);
  const notes = legend.notes.flatMap((note) => wrapped(context, note, across));
  const noteWidth = Math.max(0, ...notes.map((n) => context.measureText(n).width));
  const width = Math.max(titleWidth, rowWidth, noteWidth) + 32 * k;
  const height = (16 + 38) * k + legend.rows.length * row + notes.length * 30 * k + 16 * k;
  context.fillStyle = "rgb(255 255 255 / 92%)";
  context.fillRect(left, top, width, height);
  context.lineWidth = 1;
  context.strokeStyle = "#ced4da";
  context.strokeRect(left, top, width, height);
  context.textBaseline = "middle";
  context.fillStyle = TEXT;
  context.font = `bold ${26 * k}px ${FONT}`;
  context.fillText(legend.title, left + 16 * k, top + (16 + 17) * k);
  let y = top + (16 + 38) * k;
  context.font = `${24 * k}px ${FONT}`;
  for (const { colour, text, gradient } of legend.rows) {
    // Continuous colours (M21.11): the swatches touch, each running through its row's colours.
    if (gradient !== undefined && gradient.length > 1) {
      const fill = context.createLinearGradient(0, y + row, 0, y);
      for (const [n, stop] of gradient.entries()) fill.addColorStop(n / (gradient.length - 1), stop);
      context.fillStyle = fill;
      context.fillRect(left + 16 * k, y, swatch, row);
    } else {
      context.fillStyle = colour;
      context.fillRect(left + 16 * k, y + 3 * k, swatch, row - 6 * k);
    }
    context.fillStyle = TEXT;
    context.fillText(text, left + 16 * k + swatch + 12 * k, y + row / 2);
    y += row;
  }
  context.font = `${20 * k}px ${FONT}`;
  for (const note of notes) {
    context.fillText(note, left + 16 * k, y + 15 * k);
    y += 30 * k;
  }
}

function drawAxes(context: CanvasRenderingContext2D, axes: [number, number][], x: number, y: number, k = 1) {
  const length = 48 * k;
  context.lineWidth = 4 * k;
  context.font = `bold ${22 * k}px ${FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  ["x", "y", "z"].forEach((name, n) => {
    const [dx, dy] = axes[n] ?? [0, 0];
    const colour = AXIS_COLOURS[n] ?? TEXT;
    context.strokeStyle = colour;
    context.fillStyle = colour;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x + dx * length, y + dy * length);
    context.stroke();
    context.fillText(name, x + dx * (length + 16 * k), y + dy * (length + 16 * k));
  });
  context.textAlign = "start";
}
