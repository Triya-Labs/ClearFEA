// SPDX-License-Identifier: AGPL-3.0-or-later
// The report's linearisation tables (SPEC 11.4, 12.2 section 17; M21.1, ADR-286). The worker has
// no reader of the run's stress tensor along a line, so the browser reads each classification line
// of the simulation's setup on the run when the report is asked for, exactly as the Linearize
// panel does (`lineOutcome`), and sends the numbers with the request (ReportRequest); the graph of
// each line's equivalent stress is drawn here and stored as a figure of kind "line".

import {
  type ClassificationLine,
  type CoordinateSystem,
  bodyLabels,
  type ReportFigure,
  type ReportLine,
  type ReportLineRow,
  type ReportVector,
  type RunView,
} from "@clearfea/spec";
import { saveFigure } from "../api/figures";
import { fetchTopology } from "../api/geometries";
import { meshPreparation } from "../api/meshes";
import { fetchPreparationTopology } from "../api/preparations";
import type { ApiResult } from "../api/request";
import { fetchRunMesh, fetchRunNodeField, fetchRunSurface } from "../api/runs";
import { tick } from "../setup/PropertyGraph";
import { fromSi } from "../units/convert";
import { classificationOf, type LineOutcome, lineOutcome, MODAL_NO_STRESS, NO_STRESS, pointOf } from "../viewer/classificationLines";
import { parseDisplayMesh } from "../viewer/displayMesh";
import { pngOf } from "../viewer/figure";
import { equivalentOf, LINE_COLUMN_LABELS, LINE_ROWS, type Linearisation, lineCurves } from "../viewer/linearisation";
import { isModalRun, parseResultFields } from "../viewer/resultFields";
import { parseVolumeMesh } from "../viewer/section";

const NAME_LENGTH = 200;
const TEXT_LENGTH = 1000;
const MAX_WARNINGS = 20;

const clip = (text: string, length: number) => (text.length <= length ? text : `${text.slice(0, length - 1)}…`);

/** A finite number for the report; -0 printed as 0. */
const plain = (value: number) => (Number.isFinite(value) ? value + 0 : 0);

const vector = (v: readonly number[]): ReportVector => [plain(v[0] ?? 0), plain(v[1] ?? 0), plain(v[2] ?? 0)];

/**
 * A classification line as the report prints it: the setup's definition (ends in metres,
 * strengths in pascals) and, when the line could be read on the run, its frame, thickness, table,
 * ratios and warnings; otherwise why not.
 */
export function reportLineOf(
  line: ClassificationLine,
  systems: readonly CoordinateSystem[],
  outcome: LineOutcome | string,
): ReportLine {
  const strengths = classificationOf(line);
  const system = line.coordinateSystem === null ? null : (systems.find((c) => c.id === line.coordinateSystem)?.name ?? line.coordinateSystem);
  const definition: ReportLine = {
    id: line.id,
    name: clip(line.name, NAME_LENGTH),
    method: line.method,
    samples: line.samples,
    start: endOf(line.start),
    end: endOf(line.end),
    system: system === null ? null : clip(system, NAME_LENGTH),
    membrane: line.membrane,
    bending: line.bending,
    peak: line.peak,
    allowable: strengths.allowable,
    yieldStrength: strengths.yieldStrength,
    problem: null,
  };
  if (typeof outcome === "string") return { ...definition, problem: clip(outcome, TEXT_LENGTH) };
  const lin = outcome.linearisation;
  // The schema's lengths are tuples in the generated types: ten rows (LINE_ROWS) of eight values,
  // at most two ratios (lineRatios) and twenty warnings; the API validates the request again.
  const rows = LINE_ROWS.map((row): ReportLineRow => {
    const { tensor, vonMises, tresca } = lin.rows[row];
    return { row, values: [...tensor, vonMises, tresca].map(plain) as ReportLineRow["values"] };
  }) as NonNullable<ReportLine["rows"]>;
  return {
    ...definition,
    start: vector(lin.start),
    end: vector(lin.end),
    axes: [vector(lin.frame.axes[0]), vector(lin.frame.axes[1]), vector(lin.frame.axes[2])],
    thickness: lin.thickness,
    rows,
    ratios: outcome.ratios.map((r) => ({
      category: r.category,
      limit: r.limit,
      value: plain(r.value),
      limitValue: r.limitValue,
      ratio: plain(r.ratio),
    })) as ReportLine["ratios"],
    warnings: outcome.warnings.slice(0, MAX_WARNINGS).map((w) => clip(w.text, TEXT_LENGTH)) as ReportLine["warnings"],
  };
}

/** An end of the setup in metres, or null while not entered. */
function endOf(point: ClassificationLine["start"]): ReportVector | null {
  const at = pointOf(point);
  return at === null ? null : vector(at);
}

/** The graph's size in pixels: as wide as the other figures, less tall. */
export const GRAPH_WIDTH = 1600;
export const GRAPH_HEIGHT = 800;

const FONT = "Helvetica, Arial, sans-serif";
const INK = "#212529";
const MUTED = "#868e96";
const BENDING = "#7048e8";
const GRID = "#ced4da";

/** The figure's caption: what the graph shows. */
export function graphCaption(line: Pick<ClassificationLine, "name" | "method">): string {
  return `Linearised ${LINE_COLUMN_LABELS[equivalentOf(line.method)]} along "${line.name}": total, membrane plus bending, and membrane`;
}

/**
 * Draws SPEC 11.4's graph of a line for the report: the equivalent stress its method's ratios read
 * (von Mises for ASME VIII-2, Tresca for EN 13445-3) of the total stress at each point, of the
 * membrane plus the linear bending, and of the membrane, against the distance through the wall,
 * in the report's units. Null where the browser gives no 2D canvas.
 */
export function drawLineGraph(lin: Linearisation, units: { length: string; pressure: string }): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  canvas.width = GRAPH_WIDTH;
  canvas.height = GRAPH_HEIGHT;
  const g = canvas.getContext("2d");
  if (g === null) return null;
  const column = equivalentOf(lin.method);
  const curves = lineCurves(lin, column);
  const inUnit = (si: number) => fromSi(si, units.pressure, "pressure");
  const all = [...curves.total, ...curves.membraneBending, ...curves.membrane].map(inUnit);
  let v0 = Math.min(...all, 0);
  let v1 = Math.max(...all, 0);
  if (v0 === v1) {
    v0 -= 1;
    v1 += 1;
  }
  const [left, right, top, bottom] = [190, 60, 90, 130];
  const x = (si: number) => left + (si / lin.thickness) * (GRAPH_WIDTH - left - right);
  const y = (si: number) => top + (1 - (inUnit(si) - v0) / (v1 - v0)) * (GRAPH_HEIGHT - top - bottom);
  const floor = GRAPH_HEIGHT - bottom;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, GRAPH_WIDTH, GRAPH_HEIGHT);

  g.lineWidth = 2;
  g.strokeStyle = INK;
  g.beginPath();
  g.moveTo(left, top);
  g.lineTo(left, floor);
  g.lineTo(GRAPH_WIDTH - right, floor);
  g.stroke();
  if (v0 < 0 && v1 > 0) {
    g.strokeStyle = GRID;
    g.beginPath();
    g.moveTo(left, y(0));
    g.lineTo(GRAPH_WIDTH - right, y(0));
    g.stroke();
  }

  g.fillStyle = INK;
  g.font = `28px ${FONT}`;
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.fillText(tick(v1), left - 14, top);
  g.fillText(tick(v0), left - 14, floor);
  if (v0 < 0 && v1 > 0) g.fillText("0", left - 14, y(0));
  g.textBaseline = "top";
  g.textAlign = "left";
  g.fillText("0", left, floor + 12);
  g.textAlign = "right";
  g.fillText(tick(fromSi(lin.thickness, units.length, "length")), GRAPH_WIDTH - right, floor + 12);
  g.textAlign = "center";
  g.fillText(`Distance through the wall, ${units.length}`, (left + GRAPH_WIDTH - right) / 2, floor + 56);
  g.save();
  g.translate(44, (top + floor) / 2);
  g.rotate(-Math.PI / 2);
  g.textBaseline = "middle";
  g.fillText(`${LINE_COLUMN_LABELS[column]}, ${units.pressure}`, 0, 0);
  g.restore();

  const curve = (values: Float64Array, colour: string, dash: number[], width: number) => {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.setLineDash(dash);
    g.beginPath();
    values.forEach((v, k) => {
      const px = x(curves.distance[k] ?? 0);
      const py = y(v);
      if (k === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    });
    g.stroke();
    g.setLineDash([]);
  };
  curve(curves.membrane, MUTED, [18, 12], 4);
  curve(curves.membraneBending, BENDING, [10, 8], 4);
  curve(curves.total, INK, [], 5);

  // The key, along the top.
  const keys: [string, string, number[]][] = [
    ["Total", INK, []],
    ["Membrane + bending", BENDING, [10, 8]],
    ["Membrane", MUTED, [18, 12]],
  ];
  g.font = `26px ${FONT}`;
  g.textAlign = "left";
  g.textBaseline = "middle";
  let at = left;
  for (const [label, colour, dash] of keys) {
    g.strokeStyle = colour;
    g.lineWidth = 4;
    g.setLineDash(dash);
    g.beginPath();
    g.moveTo(at, 40);
    g.lineTo(at + 60, 40);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = INK;
    g.fillText(label, at + 72, 40);
    at += 72 + g.measureText(label).width + 56;
  }
  return canvas;
}

/** What reading the lines achieved: the lines for the request, the graphs stored, and what failed. */
export type LinesOutcome =
  | { kind: "ok"; lines: ReportLine[]; figures: ReportFigure[]; problems: string[] }
  | { kind: "signedOut"; problem: string };

/** What the lines are read on: the run's volume mesh, stress and surface, and the bodies' names. */
type Inputs = {
  outcome: (line: ClassificationLine) => LineOutcome | string;
};

async function inputs(run: RunView, geometryId: string, systems: readonly CoordinateSystem[]): Promise<Inputs | { signedOut: string }> {
  if (isModalRun(run)) return { outcome: () => MODAL_NO_STRESS };
  const [mesh, field, surface, made] = await Promise.all([
    fetchRunMesh(run.id),
    fetchRunNodeField(run.id, "stress"),
    fetchRunSurface(run.id),
    meshPreparation(run.meshId),
  ]);
  for (const reply of [mesh, field, surface, made] as ApiResult<unknown>[]) {
    if (reply.kind === "signedOut") return { signedOut: reply.problem };
  }
  const failed = [mesh, field].find((reply) => reply.kind === "error");
  if (failed !== undefined && failed.kind === "error") {
    const problem = failed === field ? `${NO_STRESS} (${failed.problem})` : `The run's mesh could not be loaded: ${failed.problem}`;
    return { outcome: () => problem };
  }
  if (mesh.kind !== "ok" || field.kind !== "ok") return { outcome: () => NO_STRESS };
  let volume: ReturnType<typeof parseVolumeMesh>;
  let stress: ArrayLike<number>;
  try {
    volume = parseVolumeMesh(mesh.value);
    const values = parseResultFields(field.value).fields.get("stress");
    if (values === undefined || values.components !== 6) return { outcome: () => NO_STRESS };
    stress = values.values;
  } catch (error) {
    const problem = `The run's mesh or stresses could not be read: ${error instanceof Error ? error.message : String(error)}`;
    return { outcome: () => problem };
  }
  let shown: ReturnType<typeof parseDisplayMesh> | null = null;
  try {
    shown = surface.kind === "ok" ? parseDisplayMesh(surface.value) : null;
  } catch {
    shown = null;
  }
  // The bodies' names, as the model tree gives them, for the warning of a line through two.
  let names = new Map<number, string>();
  if (made.kind === "ok") {
    const topology = made.value === null ? await fetchTopology(geometryId) : await fetchPreparationTopology(geometryId, made.value);
    if (topology.kind === "signedOut") return { signedOut: topology.problem };
    if (topology.kind === "ok") names = bodyLabels(topology.value);
  }
  const bodyName = (tag: number) => names.get(tag) ?? `Body ${tag}`;
  return { outcome: (line) => lineOutcome(line, systems, volume, stress, shown, bodyName) };
}

/**
 * Reads each line on the succeeded run for the report and stores the graph of each line that was
 * read as a figure (kind "line", positions from `position` on), with its units for the graph.
 * A line that cannot be read is sent with its problem, which the report prints; a graph that
 * cannot be drawn or stored is left out and its problem returned.
 */
export async function reportLines(args: {
  run: RunView;
  geometryId: string;
  lines: readonly ClassificationLine[];
  systems: readonly CoordinateSystem[];
  units: { length: string; pressure: string };
  position: number;
}): Promise<LinesOutcome> {
  const { run, geometryId, lines, systems, units, position } = args;
  if (lines.length === 0) return { kind: "ok", lines: [], figures: [], problems: [] };
  const read = await inputs(run, geometryId, systems);
  if ("signedOut" in read) return { kind: "signedOut", problem: read.signedOut };
  const sent: ReportLine[] = [];
  const figures: ReportFigure[] = [];
  const problems: string[] = [];
  for (const [k, line] of lines.entries()) {
    const outcome = read.outcome(line);
    sent.push(reportLineOf(line, systems, outcome));
    if (typeof outcome === "string") continue;
    const canvas = drawLineGraph(outcome.linearisation, units);
    if (canvas === null) {
      problems.push(`${line.name}: this browser gives no canvas to draw the graph on, so the report prints the table alone.`);
      continue;
    }
    const caption = graphCaption(line);
    const saved = await saveFigure(run.id, "line", line.id, caption, position + k, await pngOf(canvas));
    if (saved.kind === "signedOut") return saved;
    if (saved.kind === "error") problems.push(`${line.name}: the graph was not stored: ${saved.problem}`);
    else figures.push(saved.value);
  }
  return { kind: "ok", lines: sent, figures, problems };
}
