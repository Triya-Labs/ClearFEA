// SPDX-License-Identifier: AGPL-3.0-or-later
// The report's linearisation tables (M21.1, ADR-286): each classification line read on the run in
// the browser, as the Linearize panel reads it, sent with the report's request in SI units, and its
// graph stored as a figure of kind "line".

import { type ClassificationLine, type RunView, validateReportRequest } from "@clearfea/spec";
import { afterEach, describe, expect, it, vi } from "vitest";
import { governingSet, reportLineOf, reportLineOfSets, type SetOutcome } from "../src/report/lineTables";
import { graphCaption, reportLines } from "../src/report/lines";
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

describe("a line on a run of load cases (M22.19, ADR-399)", () => {
  /** The cube's stress k times over, read on the line. */
  const outcomeOf = (k: number) => {
    const { cube, values } = stressCube();
    return lineOutcome(line, [], parseVolumeMesh(cube), values.map((v) => v * k), null, (tag) => `Body ${tag}`);
  };
  const sets: SetOutcome[] = [
    { set: 1, kind: "loadCase", name: "Dead", outcome: outcomeOf(1) },
    { set: 2, kind: "loadCase", name: "Wind", outcome: "The run's stresses could not be read." },
    { set: 3, kind: "combination", name: "Uplift", outcome: outcomeOf(-3) },
    { set: 4, kind: "combination", name: "Same again", outcome: outcomeOf(3) },
  ];

  it("reads it on each, and its full table on the one with the largest membrane plus bending stress", () => {
    expect(governingSet(sets)?.name).toBe("Uplift");
    const sent = reportLineOfSets(line, [], sets);
    expect(sent.set).toBe(3);
    expect(near(sent.rows?.[0]?.values, 4)).toEqual([0, 0, -300e6, 0, 0, 0, 300e6, 300e6]);
    expect(sent.sets?.map((s) => [s.set, near([s.membrane ?? 0], 4)?.[0], near([s.membraneBendingEnd ?? 0], 4)?.[0], s.problem])).toEqual([
      [1, 100e6, 200.1e6, null],
      [2, 0, 0, "The run's stresses could not be read."],
      [3, 300e6, 600.3e6, null],
      [4, 300e6, 600.3e6, null],
    ]);
    expect(sent.sets?.[0]?.ratios?.map((r) => [r.category, Number(r.ratio.toFixed(2))])).toEqual([
      ["PL", 0.67],
      ["PL + Pb + Q", 0.67],
    ]);
    expect(sent.sets?.[1]).toEqual({ set: 2, problem: "The run's stresses could not be read." });
    expect(validateReportRequest({ lines: [sent] }).ok).toBe(true);
  });

  it("adds a warning only another load case raises, under its name, once", () => {
    const warned = (outcome: SetOutcome["outcome"], code: string): SetOutcome["outcome"] =>
      typeof outcome === "string" ? outcome : { ...outcome, warnings: [{ code, text: `${code} words.` } as never] };
    const [dead, wind, uplift, again] = sets as [SetOutcome, SetOutcome, SetOutcome, SetOutcome];
    const sent = reportLineOfSets(line, [], [
      { ...dead, outcome: warned(dead.outcome, "hoop") },
      wind,
      { ...uplift, outcome: warned(uplift.outcome, "shear") },
      { ...again, outcome: warned(again.outcome, "hoop") },
    ]);
    expect(sent.warnings).toEqual(["shear words.", 'On load case "Dead": hoop words.']);
  });

  it("says why when it could be read on none, and names the load case on the graph", () => {
    const none = sets.slice(1, 2);
    expect(governingSet(none)).toBeUndefined();
    expect(reportLineOfSets(line, [], none)).toMatchObject({ problem: "The run's stresses could not be read." });
    expect(reportLineOfSets(line, [], none)).not.toHaveProperty("sets");
    expect(graphCaption(line, sets[2])).toBe(
      'Linearised von Mises along "Across", combination "Uplift": total, membrane plus bending, and membrane',
    );
    expect(graphCaption({ ...line, name: "n".repeat(120) }, { kind: "loadCase", name: "c".repeat(120) }).length).toBeLessThanOrEqual(200);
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

  it("asks for the stress of every load case of the run, one after another (M22.19)", async () => {
    const { cube, nodes, values } = stressCube();
    const field = (k: number) => encodeFields(nodes, [{ name: "stress", kind: "pressure", components: 6, values: values.map((v) => v * k) }]);
    const resultSets = [
      { set: 1, kind: "loadCase", id: "lc-1", name: "Dead" },
      { set: 2, kind: "loadCase", id: "lc-2", name: "Wind" },
    ];
    const fetchMock = serve({
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=stress": { status: 200, bytes: field(1) },
      "/api/runs/r1/nodes?field=stress&set=2": { status: 200, bytes: field(2) },
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => null);
    const solved = { ...run("linear_static"), result: { resultSets } } as unknown as RunView;
    const outcome = await reportLines({ run: solved, geometryId: "g1", lines: [line], systems: [], units, position: 0 });
    if (outcome.kind !== "ok") throw new Error(outcome.problem);
    expect(outcome.lines[0]).toMatchObject({ set: 2, problem: null });
    expect(outcome.lines[0]?.sets?.map((s) => [s.set, near([s.membrane ?? 0], 4)?.[0]])).toEqual([
      [1, 100e6],
      [2, 200e6],
    ]);
    expect(validateReportRequest({ lines: outcome.lines }).ok).toBe(true);
    // The mesh once, each load case's stress once.
    const asked = fetchMock.mock.calls.map(([path]) => String(path));
    expect(asked.filter((p) => p.endsWith("/mesh"))).toHaveLength(1);
    expect(asked.filter((p) => p.includes("/nodes"))).toHaveLength(2);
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
