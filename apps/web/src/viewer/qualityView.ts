// SPDX-License-Identifier: AGPL-3.0-or-later
// The mesh's quality view in the viewer (SPEC 4.4, 4.11, 13.3; M20.9c, ADR-245): what it shows
// and how. Its state (colour by the gate's rows or by one metric, the elements shown, the element
// located) is the workbench's, so the ribbon, the dock and the Worst elements panel can set it;
// this module turns it, with the mesh's own files, into the surface the viewer draws. Pure.

import type { MeshMetricName, MeshQuality } from "@clearfea/spec";
import type { Overlay } from "./ModelView";
import {
  colourRange,
  type ElementQuality,
  GATE_PALETTE,
  gateCoordinates,
  METRICS,
  metricCoordinates,
} from "./meshQuality";
import { elementSurface, keptElements, vertexCoordinates } from "./meshElements";
import { BAND_COLOURS } from "./resultFields";
import type { Plane, VolumeMesh } from "./section";
import type { Neighbours } from "./threshold";

/** What the elements are coloured by: the gate's rows, or one metric. */
export type QualityColour = "gate" | MeshMetricName;

/** The elements a view shows, and what to call them. */
export type ShownElements = { label: string; elements: readonly number[] };

export type QualityView = {
  colour: QualityColour;
  /** The elements shown, or null for all of them. */
  show: ShownElements | null;
  /** An element to point the camera at; `n` changes on every request, so the same one is found again. */
  locate: { element: number; n: number } | null;
};

export const QUALITY_VIEW: QualityView = { colour: "gate", show: null, locate: null };

/** The colours a view is drawn in and the legend that says what they mean. */
export type QualityLegend =
  | { kind: "gate" }
  | { kind: "metric"; metric: MeshMetricName; low: number; high: number; higherBetter: boolean };

export type QualityDrawing = {
  overlay: Overlay | null;
  legend: QualityLegend;
  /** Elements drawn, and the elements the view would show without the cut and hidden bodies. */
  drawn: number;
  shown: number;
};

/** The metrics a view can colour by: those the mesh's summary has, in its order. */
export function colourChoices(summary: Pick<MeshQuality, "metrics"> | null | undefined): MeshMetricName[] {
  const seen: MeshMetricName[] = [];
  for (const m of summary?.metrics ?? []) if (!seen.includes(m.metric)) seen.push(m.metric);
  return seen;
}

/** Each element's colour coordinate, the palette it is read on and the legend. */
export function qualityColours(
  quality: ElementQuality,
  summary: Pick<MeshQuality, "metrics"> | null | undefined,
  colour: QualityColour,
): { coordinates: Float32Array; palette: readonly string[]; legend: QualityLegend } {
  const range = colour === "gate" || summary == null ? null : colourRange(summary, colour);
  if (colour === "gate" || range === null) return { coordinates: gateCoordinates(quality), palette: GATE_PALETTE, legend: { kind: "gate" } };
  return {
    coordinates: metricCoordinates(quality, colour, range),
    palette: BAND_COLOURS,
    legend: { kind: "metric", metric: colour, low: range[0], high: range[1], higherBetter: METRICS[colour].higherBetter },
  };
}

/**
 * The surface a view draws: the outside of the elements it shows that lie on the near side of
 * the cut plane and in no hidden body, coloured element by element, with their edges. Whole
 * elements, so the cut plane does not clip it.
 */
export function qualityDrawing(
  mesh: VolumeMesh,
  quality: ElementQuality,
  neighbours: Neighbours,
  summary: Pick<MeshQuality, "metrics"> | null | undefined,
  view: QualityView,
  around: { plane: Plane | null; hiddenBodies: ReadonlySet<number> },
): QualityDrawing {
  const { coordinates, palette, legend } = qualityColours(quality, summary, view.colour);
  const kept = keptElements(mesh, { elements: view.show?.elements, plane: around.plane, hiddenBodies: around.hiddenBodies, coordinates });
  const surface = elementSurface(mesh, neighbours, kept);
  const shown = view.show === null ? mesh.elementCount : view.show.elements.length;
  if (surface.indices.length === 0) return { overlay: null, legend, drawn: surface.kept, shown };
  return {
    overlay: {
      positions: surface.positions,
      reference: surface.positions,
      indices: surface.indices,
      coordinates: vertexCoordinates(surface, coordinates),
      palette,
      lines: surface.lines,
      whole: true,
    },
    legend,
    drawn: surface.kept,
    shown,
  };
}
