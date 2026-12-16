// SPDX-License-Identifier: AGPL-3.0-or-later
// The report's linearisation tables (M21.1, ADR-286): each classification line read on the run in
// the browser, as the Linearize panel reads it, sent with the report's request in SI units, and its
// graph stored as a figure of kind "line".

import { type ClassificationLine, type RunView, validateReportRequest } from "@clearfea/spec";
import { afterEach, describe, expect, it, vi } from "vitest";
import { graphCaption, reportLineOf, reportLines } from "../src/report/lines";
import { lineOutcome, MODAL_NO_STRESS } from "../src/viewer/classificationLines";
import { parseVolumeMesh } from "../src/viewer/section";
import { encodeFields } from "./resultFiles";
import { boxMesh } from "./volumeBox";

const at = (x: number, y: number, z: number) => ({
  x: { value: x, unit: "mm" },
  y: { value: y, unit: "mm" },
  z: { value: z, unit: "mm" },
});

const line: ClassificationLine = {
  id: "line-1",
  name: "Across",
  start: at(0, 500, 500),
  end: at(1000, 500, 500),
  samples: 47,
  method: "asme",
  coordinateSystem: null,
  membrane: "PL",
  bending: "Q",
  peak: null,
  allowable: { value: 100, unit: "MPa" },
  yieldStrength: null,
};

/** A unit cube whose stress is σyy = 100 + 200 (x − 0.5) MPa. */
function stressCube() {
  const cube = boxMesh(2);
  const view = new DataView(cube);
  const nodes = view.getUint32(12, true);
  const x = (n: number) => view.getFloat64(32 + n * 24, true);
  const values = Array.from({ length: nodes }, (_, n) => [0, 100e6 + 200e6 * (x(n) - 0.5), 0, 0, 0, 0]).flat();
  return { cube, nodes, values };
}

const near = (v: readonly number[] | undefined, digits = 3) => v?.map((x) => Number(x.toPrecision(digits)) + 0);

describe("reportLineOf", () => {
  it("sends the setup's definition in SI units with the line's frame, table, ratios and warnings", () => {
    const { cube, values } = stressCube();
    const outcome = lineOutcome(line, [], parseVolumeMesh(cube), values, null, (tag) => `Body ${tag}`);
    const sent = reportLineOf(line, [], outcome);
    expect(sent).toMatchObject({
      id: "line-1",
      name: "Across",
      method: "asme",
      samples: 47,
      system: null,
      membrane: "PL",
      bending: "Q",
      peak: null,
      allowable: 100e6,
      yieldStrength: null,
      problem: null,
      thickness: 1,
    });
    expect(near(sent.start ?? undefined)).toEqual([0, 0.5, 0.5]);
    expect(near(sent.end ?? undefined)).toEqual([1, 0.5, 0.5]);
    expect(sent.axes?.map((a) => near(a))).toEqual([
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ]);
    // The rows in the panel's order, eight values each, in Pa: global σyy is the frame's σz (meridional).
    expect(sent.rows?.map((r) => r.row)).toEqual([
      "membrane",
      "bendingStart",
      "bendingEnd",
      "membraneBendingStart",
      "membraneBendingEnd",
      "peakStart",
      "peakEnd",
      "totalStart",
      "totalMiddle",
      "totalEnd",
    ]);
    expect(near(sent.rows?.[0]?.values, 4)).toEqual([0, 0, 100e6, 0, 0, 0, 100e6, 100e6]);
    expect(near(sent.rows?.[4]?.values, 4)).toEqual([0, 0, 200.1e6, 0, 0, 0, 200.1e6, 200.1e6]);
    expect(sent.ratios?.map((r) => [r.category, r.limit, near([r.value], 4)?.[0], r.limitValue, Number(r.ratio.toFixed(2))])).toEqual([
      ["PL", "1.5S", 100e6, 150e6, 0.67],
      ["PL + Pb + Q", "SPS = 3S", 200.1e6, 300e6, 0.67],
    ]);
    expect(sent.warnings).toEqual([]);
    expect(validateReportRequest({ lines: [sent] }).ok).toBe(true);
  });

  it("sends a line that could not be read with its problem and no table", () => {
    const sent = reportLineOf({ ...line, end: { ...line.end, x: null }, coordinateSystem: "cs-1" }, [], "Enter x, y and z of both ends.");
    expect(sent.problem).toBe("Enter x, y and z of both ends.");
    expect(sent.end).toBeNull();
    expect(sent.system).toBe("cs-1");
    expect(sent.rows).toBeUndefined();
    expect(validateReportRequest({ lines: [sent] }).ok).toBe(true);
  });
});

type Reply = { status: number; bytes?: ArrayBuffer; json?: unknown };

function serve(routes: Record<string, Reply>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const reply = routes[key] ?? routes[String(input)] ?? { status: 404, json: { error: `No ${String(input)} here.` } };
    const body = reply.bytes ?? JSON.stringify(reply.json ?? {});
    return new Response(body, { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const run = (analysis: string) =>
  ({ id: "r1", meshId: "m1", status: "succeeded", spec: { analysis } }) as unknown as RunView;

const units = { length: "mm", pressure: "MPa" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reportLines", () => {
  it("reads each line on the run and stores its graph as a figure of kind line", async () => {
    const { cube, nodes, values } = stressCube();
    const figure = {
      kind: "line",
      item: "line-1",
      caption: graphCaption(line),
      position: 2,
      width: 1600,
      height: 800,
      sizeBytes: 3,
      createdAt: "2026-12-16T00:00:00.000Z",
    };
    const fetchMock = serve({
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=stress": {
        status: 200,
        bytes: encodeFields(nodes, [{ name: "stress", kind: "pressure", components: 6, values }]),
      },
      [`PUT /api/runs/r1/figures/line/line-1?caption=${encodeURIComponent(graphCaption(line))}&position=2`]: {
        status: 200,
        json: { figure },
      },
    });
    // jsdom has no 2D canvas: a context that draws nothing, and a PNG of a few bytes.
    const drawn: string[] = [];
    const context = new Proxy(
      {},
      {
        get: (_, name) => (name === "measureText" ? () => ({ width: 100 }) : (..._args: unknown[]) => drawn.push(String(name))),
        set: () => true,
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["png"], { type: "image/png" })));

    const outcome = await reportLines({ run: run("linear_static"), geometryId: "g1", lines: [line], systems: [], units, position: 2 });
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.problems).toEqual([]);
    expect(outcome.figures).toEqual([figure]);
    expect(outcome.lines).toHaveLength(1);
    expect(near(outcome.lines[0]?.rows?.[0]?.values, 4)).toEqual([0, 0, 100e6, 0, 0, 0, 100e6, 100e6]);
    expect(drawn).toContain("fillText");
    expect(graphCaption(line)).toBe('Linearised von Mises along "Across": total, membrane plus bending, and membrane');
    const upload = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(String(upload?.[0])).toContain("/api/runs/r1/figures/line/line-1?");
  });

  it("sends each line with the reason a run without stress cannot be linearised, and stores no graph", async () => {
    const fetchMock = serve({});
    const outcome = await reportLines({ run: run("modal"), geometryId: "g1", lines: [line], systems: [], units, position: 0 });
    expect(outcome).toMatchObject({ kind: "ok", figures: [], problems: [] });
    if (outcome.kind !== "ok") return;
    expect(outcome.lines[0]?.problem).toBe(MODAL_NO_STRESS);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(validateReportRequest({ lines: outcome.lines }).ok).toBe(true);
  });

  it("asks for nothing when the setup has no lines", async () => {
    const fetchMock = serve({});
    expect(await reportLines({ run: run("linear_static"), geometryId: "g1", lines: [], systems: [], units, position: 0 })).toEqual({
      kind: "ok",
      lines: [],
      figures: [],
      problems: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
