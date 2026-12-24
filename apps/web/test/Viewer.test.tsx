// SPDX-License-Identifier: AGPL-3.0-or-later
import { facetNote, momentNote } from "../src/layout/InspectPanels";
import { rowLines } from "./rows";
import { type SizeUnits, short } from "../src/units/sizes";
import { type ClassificationLine, emptySimulationSpec, type GeometryView, type RunView, type SimulationSpec, type ViewLegend } from "@clearfea/spec";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Contour,
  type Deformation,
  hiddenFacesOf,
  legendNotesOf,
  NODAL_NOTE,
  type ResultPanel,
  seeThroughFacesOf,
  toggleFace,
  Viewer,
  type ViewerSymbols,
  type ViewerCapture,
  type ViewerTools,
} from "../src/layout/Viewer";
import { HINTS_KEY } from "../src/layout/hints";
import { SYMBOLS_KEY } from "../src/layout/symbolsShown";
import { FAMILY_COLOURS, tinted } from "../src/viewer/symbols";
import { BRITTLE_WARNING } from "../src/viewer/safety";
import type { SelectionFilter } from "../src/commands/selection";
import { NO_VIDEO } from "../src/viewer/capture";
import type { DisplayMesh } from "../src/viewer/displayMesh";
import type { Cover } from "../src/viewer/framing";
import type { CameraView, Cut, Marker, ModelViewEvents, ModelViewOptions, Overlay, PickMode, SwingOptions, VertexPoint } from "../src/viewer/ModelView";
import { bandColours, type Quantity } from "../src/viewer/resultFields";
import { readFixture } from "./fixtures";
import { encodeFields, twoFacesFields } from "./resultFiles";
import { boxMesh } from "./volumeBox";
import { displayBytes, FILLETED_BLOCK_FACES, filletedBlockMesh } from "./filletedBlock";
import { boxesOf, boxPatches, meshOfPatches } from "./massModels";
import { ModeContext } from "../src/commands/modes";
import { GATE_PALETTE } from "../src/viewer/meshQuality";
import { QUALITY_VIEW, type QualityView } from "../src/viewer/qualityView";
import { elementSphere } from "../src/viewer/meshElements";
import { parseVolumeMesh } from "../src/viewer/section";

// jsdom has no WebGL, so the three.js scene is replaced by a stand-in that records what the
// viewer asks of it and lets a test play the part of the mouse.
type Recorded = {
  events: ModelViewEvents;
  meshes: DisplayMesh[];
  bands: (Float32Array | undefined)[];
  selections: number[][];
  /** Each setEdges call: the edge tags drawn, or null for none. */
  edges: (number[] | null)[];
  edgeSelections: number[][];
  /** Each setPickMode call, the faces' bodies, the body selections, the vertices drawn and the
   * vertex selections (M19.11a). */
  modes: PickMode[];
  bodies: Map<number, number>;
  bodySelections: number[][];
  vertices: (number[] | null)[];
  vertexSelections: number[][];
  /** Each setBoxSelect call, and each showHover call (M19.11b). */
  boxSelect: boolean[];
  hovers: (number | null)[];
  /** Each setMarkers call. */
  markers: Marker[][];
  /** Each setCut call (M3.4). */
  cuts: (Cut | null)[];
  /** Each setHiddenFaces call (M3.6). */
  hiddenFaces: number[][];
  /** Each setSeeThroughFaces call (M22.8). */
  seeThroughFaces: number[][];
  /** Each setSymbols call (M22.22): the items drawn, and those brought forward. */
  symbols: { items: string[]; open: string[] | null }[];
  /** Each setCamera call (M3.6). */
  cameras: CameraView[];
  /** Each fitView call, each resetView call's direction and each setDisplayStyle call (M19.11d). */
  fits: number;
  refits: number;
  /** Each cardsChanged call, and what stands over the canvas as the viewer tells its fit (M22.29). */
  cardsChanged: number;
  cover: (() => Cover) | undefined;
  resets: (readonly number[] | undefined)[];
  styles: string[];
  /** Each setSwing call (M6.2), and its options (M17.2). */
  swings: (Float32Array | null)[];
  swingOptions: (SwingOptions | undefined)[];
  /** Each setBandColours call (M17.1). */
  colours: string[][];
  /** Each setOverlays call (M17.3). */
  overlays: Overlay[][];
  /** Each setMeasureLine call's two ends, or null, and each setFaceColours call (M20.10e). */
  measureLines: ([readonly number[], readonly number[]] | null)[];
  faceColours: Map<number, string>[];
  /** Each setPathLine call, and each setPointPicking call (M21.5). */
  pathLines: { line: Float32Array | null; points: Float32Array | null }[];
  pointPicking: boolean[];
  /** Each setClassificationLines call (M21.1). */
  classificationLines: { lines: Float32Array | null; chosen: number | null }[];
  disposed: boolean;
};

const scene = vi.hoisted(() => ({ instances: [] as Recorded[], failToStart: false, looks: [] as number[][] }));

vi.mock("../src/viewer/ModelView", () => ({
  ModelView: class {
    record: Recorded;
    constructor(_host: HTMLElement, events: ModelViewEvents, options?: ModelViewOptions) {
      if (scene.failToStart) throw new Error("no WebGL");
      this.record = { events, meshes: [], bands: [], selections: [], edges: [], edgeSelections: [], modes: [], bodies: new Map(), bodySelections: [], vertices: [], vertexSelections: [], boxSelect: [], hovers: [], markers: [], cuts: [], hiddenFaces: [], seeThroughFaces: [], symbols: [], cameras: [], fits: 0, refits: 0, cardsChanged: 0, cover: options?.cover, resets: [], styles: [], swings: [], swingOptions: [], colours: [], overlays: [], measureLines: [], faceColours: [], pathLines: [], pointPicking: [], classificationLines: [], disposed: false };
      scene.instances.push(this.record);
    }
    setMesh(mesh: DisplayMesh, _edges?: string, _keep?: boolean, bands?: Float32Array) {
      this.record.meshes.push(mesh);
      this.record.bands.push(bands);
    }
    setSelection(tags: ReadonlySet<number>) {
      this.record.selections.push([...tags]);
    }
    setEdges(edges: { tag: number }[] | null) {
      this.record.edges.push(edges === null ? null : edges.map((e) => e.tag));
    }
    setEdgeSelection(tags: ReadonlySet<number>) {
      this.record.edgeSelections.push([...tags]);
    }
    setPickMode(mode: PickMode) {
      this.record.modes.push(mode);
    }
    setBodies(bodyOfFace: ReadonlyMap<number, number>) {
      this.record.bodies = new Map(bodyOfFace);
    }
    setBodySelection(tags: ReadonlySet<number>) {
      this.record.bodySelections.push([...tags]);
    }
    setVertices(vertices: readonly VertexPoint[] | null) {
      this.record.vertices.push(vertices === null ? null : vertices.map((v) => v.tag));
    }
    setVertexSelection(tags: ReadonlySet<number>) {
      this.record.vertexSelections.push([...tags]);
    }
    setBoxSelect(on: boolean) {
      this.record.boxSelect.push(on);
    }
    cancelBox() {
      return false;
    }
    showHover(tag: number | null) {
      this.record.hovers.push(tag);
    }
    setArrows() {}
    setMeasureLine(ends: readonly [readonly number[], readonly number[]] | null) {
      this.record.measureLines.push(ends === null ? null : [ends[0], ends[1]]);
    }
    setFaceColours(colours: ReadonlyMap<number, string>) {
      this.record.faceColours.push(new Map(colours));
    }
    setMarkers(markers: Marker[]) {
      this.record.markers.push(markers);
    }
    setPathLine(line: Float32Array | null, points: Float32Array | null) {
      this.record.pathLines.push({ line, points });
    }
    setPointPicking(on: boolean) {
      this.record.pointPicking.push(on);
    }
    setClassificationLines(lines: Float32Array | null, chosen: number | null) {
      this.record.classificationLines.push({ lines, chosen });
    }
    // A recolouring counts as the latest bands drawn.
    setBands(bands: Float32Array) {
      this.record.bands.push(bands);
    }
    setOverlays(overlays: readonly Overlay[]) {
      this.record.overlays.push([...overlays]);
    }
    setBandColours(colours: readonly string[]) {
      this.record.colours.push([...colours]);
    }
    setCut(cut: Cut | null) {
      this.record.cuts.push(cut);
    }
    setSwing(swing: Float32Array | null, options?: SwingOptions) {
      this.record.swings.push(swing);
      this.record.swingOptions.push(options);
    }
    setSymbols(items: readonly { id: string }[], open: ReadonlySet<string> | null) {
      this.record.symbols.push({ items: items.map((item) => item.id), open: open === null ? null : [...open] });
    }
    setSeeThroughFaces(tags: ReadonlySet<number>) {
      this.record.seeThroughFaces.push([...tags].sort((a, b) => a - b));
    }
    setHiddenFaces(tags: ReadonlySet<number>) {
      this.record.hiddenFaces.push([...tags].sort((a, b) => a - b));
    }
    cameraView(): CameraView {
      return { position: [0.3, 0.2, 0.4], target: [0.05, 0.025, 0.01] };
    }
    setCamera(camera: CameraView) {
      this.record.cameras.push(camera);
    }
    resetView(from?: readonly number[]) {
      this.record.resets.push(from);
    }
    refitIfUntouched() {
      this.record.refits += 1;
    }
    cardsChanged() {
      this.record.cardsChanged += 1;
    }
    fitView() {
      this.record.fits += 1;
    }
    lookAt(centre: readonly number[], radius: number) {
      scene.looks.push([...centre, radius]);
    }
    setDisplayStyle(style: string) {
      this.record.styles.push(style);
    }
    onCamera() {
      return () => {};
    }
    dispose() {
      this.record.disposed = true;
    }
  },
}));

const display = readFixture("display-two-faces.bin");

const topology = {
  version: 1,
  size: 0.1136,
  bbox: [0, 0, 0, 0.1, 0.05, 0.02],
  unit: {
    declared: "SI_UNIT(.MILLI.,.METRE.)",
    detectedUnit: "mm",
    readingFactor: 0.001,
    problem: null,
  },
  scaling: 1,
  software: { gmsh: "4.15.2", occt: "7.9.0" },
  bodies: [{ tag: 1, faces: [3, 7], volume: 0.0001 }],
  faces: [3, 7].map((tag) => ({
    tag,
    type: tag === 3 ? "plane" : "cylinder",
    gmshType: tag === 3 ? "Plane" : "Cylinder",
    area: 0.005,
    centroid: [0.05, 0.025, 0],
    bbox: [0, 0, 0, 0.1, 0.05, 0],
    bodies: [1],
  })),
};

function geometry(overrides: Partial<GeometryView> = {}): GeometryView {
  return {
    id: "g1",
    name: "bracket.step",
    sizeBytes: 1000,
    status: "ready",
    problem: null,
    declaredUnit: "SI_UNIT(.MILLI.,.METRE.)",
    detectedUnit: "mm",
    unitProblem: null,
    readingFactor: 0.001,
    scaling: 1,
    confirmedUnit: "mm",
    unitLocked: false,
    bodyCount: 1,
    faceCount: 2,
    size: 0.1136,
    bbox: [0, 0, 0, 0.1, 0.05, 0.02],
    createdAt: "2026-10-14T12:00:00.000Z",
    ...overrides,
  };
}

type Reply = { status: number; json?: unknown; bytes?: ArrayBuffer };

function serve(routes: Record<string, Reply>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const reply = routes[String(input)];
    if (reply === undefined) throw new Error(`Unexpected request ${String(input)}`);
    const body = reply.bytes ?? (reply.json === undefined ? null : JSON.stringify(reply.json));
    return new Response(body, { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const shown = {
  "/api/geometries/g1/display": { status: 200, bytes: display },
  "/api/geometries/g1/topology": { status: 200, json: topology },
};

/** The viewer with its selection held in state, as the app holds it. */
function Harness({ view }: { view: GeometryView | null }) {
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  return (
    <Viewer
      geometry={view}
      selection={selection}
      onSelectionChange={setSelection}
      onSignedOut={() => {}}
    />
  );
}

beforeEach(() => {
  scene.instances.length = 0;
  scene.failToStart = false;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // The hints seen are the browser's (M25.7b); each test starts in a browser that has seen none.
  window.localStorage.removeItem(HINTS_KEY);
  window.localStorage.removeItem(SYMBOLS_KEY);
});

describe("viewer", () => {
  it("asks for an upload when there is no geometry", () => {
    render(<Harness view={null} />);
    expect(screen.getByText("Upload a STEP file to see the model here.")).toBeTruthy();
  });

  it("waits for the import before fetching anything", () => {
    const fetchMock = serve({});
    render(<Harness view={geometry({ status: "importing" })} />);
    expect(screen.getByText("The model appears here once the file is imported.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("draws the display mesh once it and the topology have loaded", async () => {
    serve(shown);
    render(<Harness view={geometry()} />);
    expect(await screen.findByText(/Click a face to select it/)).toBeTruthy();
    const view = scene.instances[0];
    // The scene is given the mesh in an effect, which can run just after the text appears.
    await vi.waitFor(() => expect(view?.meshes).toHaveLength(1));
    expect(view?.meshes[0]?.faces.map((f) => f.tag)).toEqual([3, 7]);
  });

  it("shows the face under the pointer with its surface type and area", async () => {
    serve(shown);
    render(<Harness view={geometry()} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onHover(7));
    // The area, 0.005 m², in the default system's area unit.
    expect(screen.getByText("Face 7, cylinder, 5000 mm²")).toBeTruthy();
    act(() => view?.events.onHover(null));
    expect(screen.queryByText(/^Face 7/)).toBeNull();
  });

  it("adds a clicked face to the selection, removes it on a second click, clears on Escape", async () => {
    serve(shown);
    render(<Harness view={geometry()} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(7));
    act(() => view?.events.onPick(3));
    expect(screen.getByText("2 faces selected: 3, 7")).toBeTruthy();
    expect(view?.selections.at(-1)?.sort()).toEqual([3, 7]);
    act(() => view?.events.onPick(7));
    expect(screen.getByText("1 face selected: 3")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByText(/Click a face to select it/)).toBeTruthy();
    expect(view?.selections.at(-1)).toEqual([]);
  });

  it("clears the selection with the Clear button", async () => {
    serve(shown);
    render(<Harness view={geometry()} />);
    await screen.findByText(/Click a face/);
    act(() => scene.instances[0]?.events.onPick(3));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByText(/Click a face to select it/)).toBeTruthy();
  });

  it("shows the API's own reason when the mesh cannot be fetched", async () => {
    serve({
      "/api/geometries/g1/display": {
        status: 500,
        json: { error: "The display.bin of this geometry is missing from storage. Upload the file again." },
      },
      "/api/geometries/g1/topology": { status: 200, json: topology },
    });
    render(<Harness view={geometry()} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/missing from storage/);
  });

  it("says the mesh is damaged when the file does not parse", async () => {
    serve({ ...shown, "/api/geometries/g1/display": { status: 200, bytes: new ArrayBuffer(30) } });
    render(<Harness view={geometry()} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/display mesh .* is damaged/);
  });

  it("explains what to do when the browser cannot start WebGL", () => {
    scene.failToStart = true;
    render(<Harness view={null} />);
    expect(screen.getByText(/could not start WebGL/)).toBeTruthy();
  });

  it("says so when the browser keeps its graphics back, and draws on once it gives them (M22.25)", async () => {
    serve(shown);
    render(<Harness view={geometry()} />);
    await screen.findByText(/Click a face/);
    vi.useFakeTimers();
    try {
      const drawing = (on: boolean) => act(() => scene.instances[0]?.events.onGraphics?.(on));
      const message = () => screen.queryByText(/The browser reset its graphics/);
      // Mostly they come back within a second: nothing is said.
      drawing(false);
      act(() => vi.advanceTimersByTime(1000));
      drawing(true);
      act(() => vi.advanceTimersByTime(10_000));
      expect(message()).toBeNull();
      drawing(false);
      act(() => vi.advanceTimersByTime(3000));
      expect(message()?.textContent).toContain("Reload the page");
      drawing(true);
      expect(message()).toBeNull();
      expect(scene.instances).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reloads the mesh after a re-import at another unit", async () => {
    const fetchMock = serve(shown);
    const { rerender } = render(<Harness view={geometry()} />);
    await screen.findByText(/Click a face/);
    rerender(<Harness view={geometry({ scaling: 25.4, confirmedUnit: "in" })} />);
    await vi.waitFor(() => expect(scene.instances[0]?.meshes).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("frees the scene when it unmounts", () => {
    const { unmount } = render(<Harness view={null} />);
    unmount();
    expect(scene.instances[0]?.disposed).toBe(true);
  });
});

describe("toggleFace", () => {
  it("adds a missing face and removes a present one without changing the input", () => {
    const start = new Set([1]);
    expect([...toggleFace(start, 2)]).toEqual([1, 2]);
    expect([...toggleFace(start, 1)]).toEqual([]);
    expect([...start]).toEqual([1]);
  });
});

const succeeded: RunView = {
  id: "r1",
  simulationId: "s1",
  meshId: "m1",
  spec: emptySimulationSpec("g1", topology),
  mesh: { size: { value: 5, unit: "mm" }, order: 2, nodeCount: 7108, elementCount: 4000 },
  software: { clearfea: "0.0.0+d9d394b", deckFormat: 1, calculix: "2.21", gmsh: "4.15.2", occt: "7.9.0" },
  files: [],
  slot: { slotClass: "solve", host: null },
  estimate: null,
  stopLimit: null,
  usage: null,
  status: "succeeded",
  stage: null,
  progress: null,
  problem: null,
  failure: null,
  result: null,
  createdAt: "2026-10-15T12:00:00.000Z",
  finishedAt: "2026-10-15T12:01:00.000Z",
  rawOutput: { pinned: false, keptUntil: null, removedAt: null, rerunOf: null },
};

const results = {
  "/api/runs/r1/surface": { status: 200, bytes: display },
  "/api/runs/r1/fields": { status: 200, bytes: twoFacesFields() },
  "/api/geometries/g1/topology": { status: 200, json: topology },
};

const UNITS = { length: "mm", pressure: "MPa", strain: "mm/mm", ratio: "1" };

/** The result panels of a harness that keeps them, as the app does, and the ribbon's press of Probe
 * (M25.1): the viewer draws no Probe toggle of its own where the ribbon holds the tool. */
const kept: { change: ((next: (was: ReadonlySet<ResultPanel>) => ReadonlySet<ResultPanel>) => void) | null } = { change: null };
const pressProbe = () =>
  act(() => kept.change?.((was) => new Set(was.has("probe") ? [...was].filter((p) => p !== "probe") : [...was, "probe"])));

function ResultHarness({ quantity, deformation, run = succeeded }: { quantity: Quantity; deformation: Deformation; run?: RunView }) {
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  return (
    <Viewer
      geometry={geometry()}
      result={{ run, quantity, deformation, units: UNITS, mode: 1, animate: false }}
      selection={selection}
      onSelectionChange={setSelection}
      onSignedOut={() => {}}
    />
  );
}

describe("result view", () => {
  it("colours the run's surface in bands of von Mises stress with a legend in MPa", async () => {
    serve(results);
    render(<ResultHarness quantity="vonMises" deformation="undeformed" />);
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Von Mises stress (MPa)");
    // Nine bands of 10 MPa from 0 to 90, largest first.
    const rows = [...legend.querySelectorAll("li")].map((li) => li.textContent);
    expect(rows[0]).toBe("80 to 90");
    expect(rows[8]).toBe("0 to 10");
    expect(legend.textContent).toContain("Undeformed shape");
    expect(legend.textContent).not.toMatch(/pass|fail|complian/i);
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.bands.at(-1)).toBeDefined());
    // Vertex v carries v * 15 MPa, so its band coordinate is v / 6.
    const coordinates = [...(view?.bands.at(-1) ?? [])];
    expect(coordinates).toEqual([0, 1, 2, 3, 4, 5, 6].map((v) => Math.fround(v / 6)));
    // Undeformed: positions as in the surface file.
    expect(view?.meshes.at(-1)?.positions).toEqual(new Float32Array(readPositions()));
    // While results show, the face selection bar gives way to the legend, and nothing is picked:
    // no selection filter applies (M19.11a), and a click probes as on faces.
    expect(screen.queryByLabelText("Selected faces")).toBeNull();
    expect(screen.queryByRole("group", { name: "Selection filter" })).toBeNull();
    expect(view?.modes.at(-1)).toBe("faces");
  });

  it("asks the view to frame the model again once, when the legend first appears (M25.7b follow-up)", async () => {
    serve(results);
    const { rerender } = render(<ResultHarness quantity="vonMises" deformation="undeformed" />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.refits).toBe(1));
    // Another quantity keeps the legend shown: no second frame, so a view chosen since stays.
    rerender(<ResultHarness quantity="displacement" deformation="undeformed" />);
    await vi.waitFor(() => expect(screen.getByLabelText("Legend").textContent).toContain("Displacement magnitude (mm)"));
    expect(view?.refits).toBe(1);
  });

  it("draws displacement on the shape deformed at true scale or exaggerated", async () => {
    serve(results);
    const { rerender } = render(<ResultHarness quantity="displacement" deformation="true" />);
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Displacement magnitude (mm)");
    expect([...legend.querySelectorAll("li")][0]?.textContent).toBe("0.5333 to 0.6");
    expect(legend.textContent).toContain("Deformed shape, true scale");
    const view = scene.instances[0];
    const base = readPositions();
    await vi.waitFor(() => expect(view?.meshes.at(-1)?.positions[3]).toBeCloseTo((base[3] ?? 0) + 1e-4, 6));
    // The model is about 0.11 m across and moves at most 0.6 mm: 5 percent is about 9, so x5.
    rerender(<ResultHarness quantity="displacement" deformation="auto" />);
    await screen.findByText("Deformed shape, scale ×5");
    await vi.waitFor(() => expect(view?.meshes.at(-1)?.positions[3]).toBeCloseTo((base[3] ?? 0) + 5e-4, 6));
  });

  it("draws a stress or strain component and a principal stress, signed, in display units", async () => {
    serve(results);
    const { rerender } = render(<ResultHarness quantity="stressXY" deformation="undeformed" />);
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Shear stress τxy (MPa)");
    // Vertex v carries -v MPa: nine bands from -6 to 0, largest first.
    const rows = () => [...legend.querySelectorAll("li")].map((li) => li.textContent);
    expect(rows()[0]).toBe("-0.6667 to 0");
    expect(rows()[8]).toBe("-6 to -5.333");
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.bands.at(-1)).toBeDefined());
    // The most negative value is at vertex 6, so the band coordinates fall with the index.
    expect([...(view?.bands.at(-1) ?? [])]).toEqual([6, 5, 4, 3, 2, 1, 0].map((v) => Math.fround(v / 6)));
    rerender(<ResultHarness quantity="principal1" deformation="undeformed" />);
    await vi.waitFor(() => expect(legend.textContent).toContain("Maximum principal stress σ1 (MPa)"));
    expect(rows()[0]).toBe("53.33 to 60");
    rerender(<ResultHarness quantity="strainXY" deformation="undeformed" />);
    await vi.waitFor(() => expect(legend.textContent).toContain("Shear strain εxy (γxy / 2) (mm/mm)"));
    expect(rows()[0]).toBe("0.0001067 to 0.00012");
  });

  it("says a run solved before M3.1 has no components, and still draws von Mises", async () => {
    serve({ ...results, "/api/runs/r1/fields": { status: 200, bytes: twoFacesFields({ before31: true }) } });
    const { rerender } = render(<ResultHarness quantity="strainXX" deformation="auto" />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This run was solved before ClearFEA kept stress components, principal stresses and strains, so it has no normal strain εxx. Run the simulation again to see it.",
    );
    rerender(<ResultHarness quantity="vonMises" deformation="auto" />);
    expect((await screen.findByLabelText("Legend")).textContent).toContain("Von Mises stress (MPa)");
  });

  it("draws the safety factor with the smallest values red, without a unit, and notes the cap", async () => {
    serve({ ...results, "/api/runs/r1/fields": { status: 200, bytes: twoFacesFields({ safety: true }) } });
    render(<ResultHarness quantity="safetyFactor" deformation="undeformed" />);
    const legend = await screen.findByLabelText("Legend");
    expect(legend.querySelector(".viewer-legend-title")?.textContent).toBe("Safety factor against yield");
    const rows = [...legend.querySelectorAll("li")];
    expect(rows[0]?.textContent).toBe("13.64 to 15 or more");
    expect(rows[8]?.textContent).toBe("2.778 to 4.136");
    // The smallest band (bottom row) is red, the largest blue.
    expect(rows[8]?.querySelector("span")?.getAttribute("style")).toContain("rgb(255, 0, 0)");
    expect(rows[0]?.querySelector("span")?.getAttribute("style")).toContain("rgb(0, 0, 255)");
    expect(legend.textContent).toContain("Factors of 15 and more are not told apart");
    expect(legend.textContent).not.toMatch(/pass|fail|complian|safe\b/i);
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.markers.at(-1)).toHaveLength(2));
    expect(view?.markers.at(-1)).toEqual([
      { vertex: 0, kind: "max", text: "Max 15 or more" },
      { vertex: 6, kind: "min", text: "Min 2.778" },
    ]);
    // Reversed bands: the smallest factor (vertex 6) sits at the red end, coordinate 1.
    const coordinates = [...(view?.bands.at(-1) ?? [])];
    expect(coordinates[6]).toBe(1);
    expect(coordinates[0]).toBe(0);
  });

  it("gives a part whose every factor is at the cap one row, 15 or more, in place of nine of 15 to 15 (M22.33)", async () => {
    const all = encodeFields(7, [
      { name: "safetyFactor", kind: "ratio", components: 1, values: new Array(7).fill(15) },
      { name: "displacement", kind: "length", components: 3, values: new Array(21).fill(0) },
    ]);
    serve({ ...results, "/api/runs/r1/fields": { status: 200, bytes: all } });
    render(<ResultHarness quantity="safetyFactor" deformation="undeformed" />);
    const legend = await screen.findByLabelText("Legend");
    expect([...legend.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["15 or more"]);
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.markers.at(-1)).toHaveLength(2));
    expect(view?.markers.at(-1)?.map((m) => m.text).sort()).toEqual(["Max 15 or more", "Min 15 or more"]);
  });

  it("says that the smallest drawn is the surface's where the whole part holds a smaller one, and gives both (M22.33)", async () => {
    serve(results);
    const end = (value: number) => ({ value, node: 1, position: [0, 0, 0] as [number, number, number] });
    const withEnds = (min: number, max: number): RunView => ({
      ...succeeded,
      result: { nodes: 7, extremes: [{ quantity: "principal1", min: end(min), max: end(max) }], software: { calculix: "2.21" } } as unknown as RunView["result"],
    });
    const { rerender } = render(<ResultHarness quantity="principal1" deformation="undeformed" run={withEnds(-5e6, 60e6)} />);
    const legend = await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    const texts = () => view?.markers.at(-1)?.map((m) => m.text);
    // Drawn 0 to 60 MPa; inside the part one node is at -5 MPa, which the run's panel gives.
    await vi.waitFor(() => expect(texts()).toEqual(["Max 60 MPa", "Surface min 0 MPa"]));
    expect(legend.textContent).toContain("Colours, min and max are of the part's surface; in the whole part values run from -5 MPa to 60 MPa");
    // No word where the surface holds both ends, or where they differ in round-off alone.
    rerender(<ResultHarness quantity="principal1" deformation="undeformed" run={withEnds(-1e-3, 60.0001e6)} />);
    await vi.waitFor(() => expect(texts()).toEqual(["Max 60 MPa", "Min 0 MPa"]));
    expect(legend.textContent).not.toContain("in the whole part");
  });

  it("says why a run has no safety factor", async () => {
    serve(results);
    render(<ResultHarness quantity="safetyFactor" deformation="auto" />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This run has no safety factor against yield. It needs a yield strength for every material, and runs solved before ClearFEA worked it out have none. Enter the yield strength under Materials and run the simulation again.",
    );
  });

  it("keeps the safety factor tool open while what it asks cannot be drawn", async () => {
    serve({ ...results, "/api/runs/r1/fields": { status: 200, bytes: twoFacesFields({ safety: true }) } });
    const safety = { theory: "vonMises", limit: "custom", output: "factor" } as const;
    render(
      <Viewer
        geometry={geometry()}
        result={{ run: succeeded, quantity: "safetyFactor", deformation: "undeformed", units: UNITS, mode: 1, animate: false, safety }}
        resultPanels={new Set(["safety"])}
        selection={new Set()}
        onSelectionChange={() => {}}
        onSignedOut={() => {}}
      />,
    );
    // The problem (this run's setup names no material) takes the model's place, and the tool stays
    // beside it with the field to type the limit in, so the choice can still be changed.
    const tool = await screen.findByRole("region", { name: "Safety factor tool" });
    expect(within(tool).getByLabelText("Typed limit")).toBeTruthy();
    const problem = "Body 1 has no material in this run's setup.";
    expect(within(tool).getByRole("alert").textContent).toBe(problem);
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([problem, problem]);
  });

  it("marks the smallest and largest value of the quantity shown, and hides the marks on request", async () => {
    serve(results);
    const { rerender } = render(<ResultHarness quantity="vonMises" deformation="undeformed" />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.markers.at(-1)).toHaveLength(2));
    expect(view?.markers.at(-1)).toEqual([
      { vertex: 6, kind: "max", text: "Max 90 MPa" },
      { vertex: 0, kind: "min", text: "Min 0 MPa" },
    ]);
    // τxy falls with the vertex index, so its largest value is at vertex 0.
    rerender(<ResultHarness quantity="stressXY" deformation="undeformed" />);
    await vi.waitFor(() => expect(view?.markers.at(-1)?.[0]).toEqual({ vertex: 0, kind: "max", text: "Max 0 MPa" }));
    expect(view?.markers.at(-1)?.[1]).toEqual({ vertex: 6, kind: "min", text: "Min -6 MPa" });
    fireEvent.click(screen.getByLabelText("Min and max"));
    await vi.waitFor(() => expect(view?.markers.at(-1)).toEqual([]));
  });

  it("probes the node clicked, lists it with its value and position, and clears the probes", async () => {
    serve(results);
    const { rerender } = render(<ResultHarness quantity="vonMises" deformation="auto" />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    // The Probe tool is off until chosen (M25.1, ADR-348 item 3): a click places nothing, and
    // nothing asks for one.
    expect((screen.getByLabelText("Probe") as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByLabelText("Probes")).toBeNull();
    act(() => view?.events.onProbe?.(4));
    expect(screen.queryByLabelText("Probes")).toBeNull();
    await vi.waitFor(() => expect(view?.markers.at(-1)).toHaveLength(2));
    fireEvent.click(screen.getByLabelText("Probe"));
    const probes = screen.getByLabelText("Probes");
    expect(probes.textContent).toBe("Click the model to probe the value at the nearest node.");
    act(() => view?.events.onProbe?.(4));
    act(() => view?.events.onProbe?.(2));
    // Vertex v carries v * 15 MPa; the position is the undeformed one, in mm.
    const where = (v: number) => readPositions().slice(v * 3, v * 3 + 3).map((x) => Number((x * 1000).toPrecision(4)));
    const rows = () => [...probes.querySelectorAll("li")].map((li) => li.textContent);
    expect(rows()).toEqual([`1: 60 MPa at (${where(4).join(", ")}) mm`, `2: 30 MPa at (${where(2).join(", ")}) mm`]);
    await vi.waitFor(() => expect(view?.markers.at(-1)?.slice(2)).toEqual([
      { vertex: 4, kind: "probe", text: "1: 60 MPa" },
      { vertex: 2, kind: "probe", text: "2: 30 MPa" },
    ]));
    // The probes follow the quantity shown.
    rerender(<ResultHarness quantity="stressXX" deformation="auto" />);
    await vi.waitFor(() => expect(rows()[0]).toMatch(/^1: 40 MPa at/));
    // A second click on a probed node removes its probe; Clear probes removes the rest.
    act(() => view?.events.onProbe?.(4));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatch(/^1: 20 MPa at/);
    fireEvent.click(screen.getByRole("button", { name: "Clear probes" }));
    expect(probes.textContent).toMatch(/^Click the model to probe/);
    expect(probes.textContent).not.toMatch(/pass|fail|complian/i);
  });

  it("keeps the probes placed when the Probe tool is turned off, by a second press or by Escape", async () => {
    serve(results);
    render(<ResultHarness quantity="vonMises" deformation="auto" />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    const tool = () => screen.getByLabelText("Probe") as HTMLInputElement;
    const rows = () => [...(screen.queryByLabelText("Probes")?.querySelectorAll("li") ?? [])].map((li) => li.textContent);
    fireEvent.click(tool());
    act(() => view?.events.onProbe?.(4));
    expect(rows()).toHaveLength(1);
    // A second press: the probe stays listed and marked, and a click places no other.
    fireEvent.click(tool());
    expect(tool().checked).toBe(false);
    act(() => view?.events.onProbe?.(2));
    act(() => view?.events.onProbe?.(4));
    expect(rows()).toEqual([expect.stringMatching(/^1: 60 MPa at/)]);
    await vi.waitFor(() => expect(view?.markers.at(-1)?.slice(2)).toEqual([{ vertex: 4, kind: "probe", text: "1: 60 MPa" }]));
    expect(screen.getByLabelText("Probes").textContent).not.toMatch(/Click the model/);
    // On again, then Escape.
    fireEvent.click(tool());
    act(() => view?.events.onProbe?.(2));
    expect(rows()).toHaveLength(2);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(tool().checked).toBe(false);
    act(() => view?.events.onProbe?.(6));
    expect(rows()).toHaveLength(2);
    // Clear probes works with the tool off, and then nothing is left to show.
    fireEvent.click(screen.getByRole("button", { name: "Clear probes" }));
    expect(screen.queryByLabelText("Probes")).toBeNull();
  });

  it("keeps the Probe tool with the result panels, where the ribbon reads it, and opens another run with it off", async () => {
    serve({
      ...results,
      "/api/runs/r2/surface": results["/api/runs/r1/surface"],
      "/api/runs/r2/fields": results["/api/runs/r1/fields"],
    });
    let panels: ReadonlySet<ResultPanel> = new Set();
    const signedOut = () => {};
    function ProbeHarness({ run }: { run: RunView }) {
      const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
      const [open, setOpen] = useState<ReadonlySet<ResultPanel>>(new Set(["probe", "legend"]));
      panels = open;
      kept.change = setOpen;
      return (
        <Viewer
          geometry={geometry()}
          result={{ run, quantity: "vonMises", deformation: "auto", units: UNITS, mode: 1, animate: false }}
          selection={selection}
          onSelectionChange={setSelection}
          resultPanels={open}
          onResultPanelsChange={setOpen}
          onSignedOut={signedOut}
        />
      );
    }
    const { rerender } = render(<ProbeHarness run={succeeded} />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    // The tool is off whenever a run is opened, whatever the panels held; the other panels stay.
    await vi.waitFor(() => expect([...panels]).toEqual(["legend"]));
    // The strip's Probe and the ribbon's work the same state (M25.7b, ADR-359); off, a click places nothing.
    const strip = () => screen.getByLabelText("Probe") as HTMLInputElement;
    expect(strip().checked).toBe(false);
    act(() => view?.events.onProbe?.(4));
    expect(screen.queryByLabelText("Probes")).toBeNull();
    // The ribbon's button puts "probe" into the panels, and a click probes.
    pressProbe();
    expect(panels.has("probe")).toBe(true);
    expect(strip().checked).toBe(true);
    // The strip's toggle turns it off, and on again, in the panels the ribbon reads.
    fireEvent.click(strip());
    expect(panels.has("probe")).toBe(false);
    fireEvent.click(strip());
    expect(panels.has("probe")).toBe(true);
    expect(screen.getByLabelText("Probes").textContent).toMatch(/^Click the model to probe/);
    act(() => view?.events.onProbe?.(4));
    expect(screen.getByLabelText("Probes").querySelectorAll("li")).toHaveLength(1);
    // Another run: its probes are its own, and it opens with the tool off.
    rerender(<ProbeHarness run={{ ...succeeded, id: "r2" }} />);
    await vi.waitFor(() => expect(panels.has("probe")).toBe(false));
    expect(panels.has("legend")).toBe(true);
    await screen.findByLabelText("Legend");
    expect(screen.queryByLabelText("Probes")).toBeNull();
    act(() => view?.events.onProbe?.(4));
    expect(screen.queryByLabelText("Probes")).toBeNull();
  });

  it("cuts the model across x and colours the section from the values at every node", async () => {
    // A 1 m cube with von Mises 200 MPa per metre of x at every node, and no displacement.
    const cube = boxMesh(2);
    const view0 = new DataView(cube);
    const nodes = view0.getUint32(12, true);
    const x = (n: number) => view0.getFloat64(32 + n * 24, true);
    serve({
      ...results,
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=displacement": {
        status: 200,
        bytes: encodeFields(nodes, [{ name: "displacement", kind: "length", components: 3, values: new Array(nodes * 3).fill(0) }]),
      },
      "/api/runs/r1/nodes?field=vonMises": {
        status: 200,
        bytes: encodeFields(nodes, [
          { name: "vonMises", kind: "pressure", components: 1, values: Array.from({ length: nodes }, (_, n) => 200e6 * x(n)) },
        ]),
      },
    });
    render(<ResultHarness quantity="vonMises" deformation="auto" />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    fireEvent.click(screen.getByLabelText("Cut plane"));
    const panel = screen.getByLabelText("Cut plane", { selector: "section" });
    await vi.waitFor(() => expect(panel.textContent).toContain("Cuts 24 elements."));
    expect(panel.textContent).toContain("x = 500 mm");
    // The panel's words are drawn first; the view is given the cut in an effect after them.
    await vi.waitFor(() => expect(view?.cuts.at(-1)?.plane).toEqual({ normal: [1, 0, 0], offset: 0.5 }));
    const cut = view?.cuts.at(-1);
    // The section is the cube's 1 m² cross-section at x = 0.5 m, where von Mises is 100 MPa,
    // above the surface's 90 MPa: the legend and the max marker now reach it.
    expect(cut?.positions.filter((_, i) => i % 3 === 0).every((value) => Math.abs(value - 0.5) < 1e-6)).toBe(true);
    expect([...(cut?.coordinates ?? [])].every((u) => u === 1)).toBe(true);
    const rows = [...screen.getByLabelText("Legend").querySelectorAll("li")].map((li) => li.textContent);
    expect(rows[0]).toBe("88.89 to 100");
    await vi.waitFor(() => expect(view?.markers.at(-1)?.[0]).toMatchObject({ kind: "max", text: "Max 100 MPa", onSection: true }));
    // Across z, then turned round, then off again.
    fireEvent.click(screen.getByLabelText("z"));
    await vi.waitFor(() => expect(view?.cuts.at(-1)?.plane).toEqual({ normal: [0, 0, 1], offset: 0.5 }));
    fireEvent.click(screen.getByLabelText("Keep the other side"));
    await vi.waitFor(() => expect(view?.cuts.at(-1)?.plane).toEqual({ normal: [0, 0, -1], offset: -0.5 }));
    fireEvent.change(screen.getByRole("slider"), { target: { value: "50" } });
    await vi.waitFor(() => expect(view?.cuts.at(-1)?.plane).toEqual({ normal: [0, 0, -1], offset: -0.25 }));
    fireEvent.click(screen.getByLabelText("Cut plane", { selector: "input" }));
    await vi.waitFor(() => expect(view?.cuts.at(-1)).toBeNull());
    expect(screen.queryByLabelText("Cut plane", { selector: "section" })).toBeNull();
  });

  it("says to run again when the run has no values inside the body", async () => {
    const before = "This run was solved before ClearFEA kept results inside the body, so it cannot be cut. Run the simulation again to use a cut plane.";
    serve({
      ...results,
      "/api/runs/r1/mesh": { status: 200, bytes: boxMesh(1) },
      "/api/runs/r1/nodes?field=displacement": { status: 404, json: { error: before } },
      "/api/runs/r1/nodes?field=vonMises": { status: 404, json: { error: before } },
    });
    render(<ResultHarness quantity="vonMises" deformation="auto" />);
    await screen.findByLabelText("Legend");
    fireEvent.click(screen.getByLabelText("Cut plane"));
    const panel = screen.getByLabelText("Cut plane", { selector: "section" });
    await vi.waitFor(() => expect(panel.textContent).toContain(before));
    expect(scene.instances[0]?.cuts.at(-1) ?? null).toBeNull();
  });

  it("says the run's files do not match when their vertex counts differ", async () => {
    serve({ ...results, "/api/runs/r1/fields": { status: 200, bytes: readFixture("result-fields-three-vertices.bin") } });
    render(<ResultHarness quantity="vonMises" deformation="auto" />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/do not belong together/);
  });
});

/** The result view with the legend held in state as the app holds it, and its panels open (M17.1). */
function LegendHarness({ legend: initial, panels }: { legend: ViewLegend | null; panels: ResultPanel[] }) {
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  const [legend, setLegend] = useState<ViewLegend | null>(initial);
  const [open, setOpen] = useState<ReadonlySet<ResultPanel>>(new Set(panels));
  return (
    <>
      <span data-testid="legend-choice">{JSON.stringify(legend)}</span>
      <Viewer
        geometry={geometry()}
        result={{ run: succeeded, quantity: "vonMises", deformation: "undeformed", units: UNITS, mode: 1, animate: false, legend }}
        selection={selection}
        onSelectionChange={setSelection}
        onResultChange={(next) => setLegend(next.legend ?? null)}
        resultPanels={open}
        onResultPanelsChange={setOpen}
        onSignedOut={() => {}}
      />
    </>
  );
}

describe("legend control and statistics (M17.1)", () => {
  it("draws the bands chosen over a fixed range, values beyond it in the end colours", async () => {
    serve(results);
    render(<LegendHarness legend={{ bands: 6, colourMap: "viridis", range: { min: 0, max: 60e6 } }} panels={[]} />);
    const legend = await screen.findByLabelText("Legend");
    const rows = [...legend.querySelectorAll("li")].map((li) => li.textContent);
    expect(rows).toEqual(["50 to 60", "40 to 50", "30 to 40", "20 to 30", "10 to 20", "0 to 10"]);
    expect(legend.textContent).toContain("Fixed range; values drawn run from 0 MPa to 90 MPa");
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.colours.at(-1)).toEqual(bandColours("viridis", 6)));
    // Vertex v carries v * 15 MPa: past 60 MPa it takes the last band.
    expect([...(view?.bands.at(-1) ?? [])]).toEqual([0, 0.25, 0.5, 0.75, 1, 1, 1]);
  });

  it("fixes the range typed in the display unit, in SI, and goes back to the values drawn", async () => {
    serve(results);
    render(<LegendHarness legend={null} panels={["legend"]} />);
    const panel = await screen.findByLabelText("Legend range");
    expect(panel.textContent).toContain("Values drawn (0 MPa to 90 MPa)");
    fireEvent.change(screen.getByLabelText("Legend to"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("radio", { name: "Fixed range" }));
    expect(JSON.parse(screen.getByTestId("legend-choice").textContent ?? "")).toEqual({
      bands: 9,
      colourMap: "rainbow",
      range: { min: 0, max: 45e6 },
    });
    fireEvent.change(screen.getByLabelText("Legend from"), { target: { value: "50" } });
    expect(screen.getByText("The largest value must be above the smallest.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Values drawn/ }));
    expect(JSON.parse(screen.getByTestId("legend-choice").textContent ?? "")).toEqual({
      bands: 9,
      colourMap: "rainbow",
      range: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Close the legend range" }));
    expect(screen.queryByLabelText("Legend range")).toBeNull();
  });

  it("lists the largest and smallest value with where they are, the mean and the points", async () => {
    serve(results);
    render(<LegendHarness legend={null} panels={["statistics"]} />);
    const panel = await screen.findByLabelText("Statistics");
    expect(panel.textContent).toContain("Von Mises stress (MPa)");
    expect(panel.textContent).toContain("Largest90 MPa at (0, 50, 0) mm");
    expect(panel.textContent).toContain("Smallest0 MPa at (0, 0, 20) mm");
    expect(panel.textContent).toContain("Mean over the area drawn");
    expect(panel.textContent).toContain("Points7");
    expect(panel.textContent).not.toMatch(/pass|fail|complian/i);
  });

  it("tells the model's fit of a card that opens or closes, and where it stands (M22.29)", async () => {
    serve(results);
    // jsdom loads no stylesheet: the cards float over the model only where theirs says so.
    const styleOf = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) =>
      element.classList.contains("viewer-panels") ? ({ position: "absolute" } as CSSStyleDeclaration) : styleOf(element, pseudo),
    );
    try {
      render(<LegendHarness legend={null} panels={["statistics"]} />);
      await screen.findByLabelText("Statistics");
      const view = scene.instances[0];
      await vi.waitFor(() => expect(view?.cardsChanged).toBe(1));
      expect(view?.cover?.()).toEqual({ legend: expect.anything(), strip: expect.anything(), cards: [expect.anything()], edges: expect.anything() });
      // No label is written under the cube's six faces, the home button beside it or the axes (M22.37).
      expect(view?.cover?.().edges.length).toBeGreaterThanOrEqual(8);
      fireEvent.click(screen.getByRole("button", { name: "Close the statistics" }));
      expect(view?.cardsChanged).toBe(2);
      expect(view?.cover?.().cards).toEqual([]);
    } finally {
      styles.mockRestore();
    }
  });

  it("gives one face's mean and integral over its area and highlights it in the model (M21.11)", async () => {
    serve(results);
    render(<LegendHarness legend={null} panels={["statistics"]} />);
    const panel = await screen.findByLabelText("Statistics");
    fireEvent.change(within(panel).getByLabelText("Statistics over"), { target: { value: "face:7" } });
    // Face 7 is the 100 mm × 50 mm rectangle of vertices 3 to 6, which carry 45 to 90 MPa: its
    // two triangles' means are 60 and 70 MPa over 2500 mm² each.
    await vi.waitFor(() => expect(panel.textContent).toContain("Mean over the area65 MPa"));
    expect(panel.textContent).toContain("Largest90 MPa at (0, 50, 0) mm");
    expect(panel.textContent).toContain("Smallest45 MPa at (0, 0, 0) mm");
    expect(panel.textContent).toContain("Integral over the area325000 MPa·mm²");
    expect(panel.textContent).toContain("Area5000 mm²");
    expect(panel.textContent).toContain("Points4");
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.overlays.at(-1)?.length).toBe(1));
    expect([...(view?.overlays.at(-1)?.[0]?.indices ?? [])]).toEqual([0, 1, 2, 0, 2, 3]);
    fireEvent.click(within(panel).getByLabelText("Highlight in model"));
    await vi.waitFor(() => expect(view?.overlays.at(-1)).toEqual([]));
  });

  it("integrates over one body's elements in the run's mesh (M21.11)", async () => {
    const cube = boxMesh(2, 2, true);
    const mesh = parseVolumeMesh(cube);
    const x = (n: number) => mesh.positions[3 * n] ?? 0;
    serve({
      ...results,
      "/api/geometries/g1/topology": { status: 200, json: twoBodies },
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=displacement": {
        status: 200,
        bytes: encodeFields(mesh.nodeCount, [{ name: "displacement", kind: "length", components: 3, values: new Array(mesh.nodeCount * 3).fill(0) }]),
      },
      "/api/runs/r1/nodes?field=vonMises": {
        status: 200,
        bytes: encodeFields(mesh.nodeCount, [
          { name: "vonMises", kind: "pressure", components: 1, values: Array.from({ length: mesh.nodeCount }, (_, n) => 200e6 * x(n)) },
        ]),
      },
    });
    render(<LegendHarness legend={null} panels={["statistics"]} />);
    const panel = await screen.findByLabelText("Statistics");
    fireEvent.change(within(panel).getByLabelText("Statistics over"), { target: { value: "body:1" } });
    // Body 1 is the unit cube's lower half: von Mises runs 0 to 200 MPa along x, 100 MPa on average.
    await vi.waitFor(() => expect(panel.textContent).toContain("Mean over the volume100 MPa"));
    expect(panel.textContent).toContain("Largest200 MPa");
    expect(panel.textContent).toContain("Integral over the volume5e+10 MPa·mm³");
    expect(panel.textContent).toContain("Volume5e+8 mm³");
    expect(panel.textContent).not.toMatch(/pass|fail|complian/i);
  });
});

describe("the ribbon's View group (close of M17)", () => {
  it("turns the cut plane on and off and clears the probes; saved views need a simulation", async () => {
    serve(results);
    const tools = { current: null as ViewerTools | null };
    function ToolsHarness() {
      const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
      return (
        <Viewer
          geometry={geometry()}
          result={{ run: succeeded, quantity: "vonMises", deformation: "auto", units: UNITS, mode: 1, animate: false }}
          selection={selection}
          onSelectionChange={setSelection}
          tools={tools}
          onSignedOut={() => {}}
        />
      );
    }
    render(<ToolsHarness />);
    await screen.findByLabelText("Legend");
    expect(tools.current?.views).toBeNull();
    act(() => tools.current?.cut());
    expect(screen.getByLabelText("Cut plane", { selector: "section" })).toBeTruthy();
    act(() => tools.current?.cut());
    expect(screen.queryByLabelText("Cut plane", { selector: "section" })).toBeNull();
    const view = scene.instances[0];
    fireEvent.click(screen.getByLabelText("Probe"));
    act(() => view?.events.onProbe?.(4));
    const probes = screen.getByLabelText("Probes");
    expect(probes.querySelectorAll("li")).toHaveLength(1);
    act(() => tools.current?.clearProbes());
    expect(probes.querySelectorAll("li")).toHaveLength(0);
  });
});

describe("animation and capture (M17.2)", () => {
  function AnimationHarness(props: {
    deformation?: Deformation;
    animate?: boolean;
    paused?: boolean;
    speed?: number;
    exaggeration?: number;
    capture?: { current: ViewerCapture | null };
  }) {
    const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
    const { deformation = "true", animate = false, paused, speed, exaggeration, capture } = props;
    return (
      <Viewer
        geometry={geometry()}
        result={{ run: succeeded, quantity: "displacement", deformation, units: UNITS, mode: 1, animate, paused, speed, exaggeration }}
        selection={selection}
        onSelectionChange={setSelection}
        capture={capture}
        onSignedOut={() => {}}
      />
    );
  }

  it("grows a static run's deformed shape from the undeformed one, at the speed chosen, and holds it", async () => {
    serve(results);
    const { rerender } = render(<AnimationHarness animate />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.swings.at(-1)).toBeInstanceOf(Float32Array));
    expect(view?.swingOptions.at(-1)).toEqual({ kind: "grow", periodMs: 1600, paused: false });
    // True scale: each vertex moves back by its displacement.
    const shape = view?.swings.at(-1);
    rerender(<AnimationHarness animate speed={2} paused />);
    await vi.waitFor(() => expect(view?.swingOptions.at(-1)).toEqual({ kind: "grow", periodMs: 800, paused: true }));
    // The same motion, so the model holds the frame it shows.
    expect(view?.swings.at(-1)).toBe(shape);
    rerender(<AnimationHarness />);
    await vi.waitFor(() => expect(view?.swings.at(-1)).toBeNull());
  });

  it("draws the deformation chosen several times over, and says so in the legend", async () => {
    serve(results);
    const { rerender } = render(<AnimationHarness exaggeration={5} />);
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Deformed shape, scale ×5");
    rerender(<AnimationHarness exaggeration={1} />);
    await vi.waitFor(() => expect(screen.getByLabelText("Legend").textContent).toContain("Deformed shape, true scale"));
    // Undeformed stays undeformed, and cannot move.
    rerender(<AnimationHarness deformation="undeformed" exaggeration={5} animate />);
    await vi.waitFor(() => expect(screen.getByLabelText("Legend").textContent).toContain("Undeformed shape"));
    expect(scene.instances[0]?.swings.at(-1) ?? null).toBeNull();
  });

  it("offers a screenshot and a video of the results while they are drawn", async () => {
    serve(results);
    const capture = { current: null as ViewerCapture | null };
    const { unmount } = render(<AnimationHarness capture={capture} />);
    await screen.findByLabelText("Legend");
    await vi.waitFor(() => expect(capture.current?.name).toBe("Displacement magnitude"));
    // jsdom has no MediaRecorder: the video says what to use instead.
    expect(await capture.current?.record()).toBe(NO_VIDEO);
    unmount();
    expect(capture.current).toBeNull();
  });
});

describe("inside the model: iso-surface and threshold (M17.3), path plot (M21.5)", () => {
  /** A 1 m cube with von Mises 200 MPa per metre of x at every node, and no displacement. */
  function serveCube() {
    const cube = boxMesh(2);
    const view0 = new DataView(cube);
    const nodes = view0.getUint32(12, true);
    const x = (n: number) => view0.getFloat64(32 + n * 24, true);
    serve({
      ...results,
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=displacement": {
        status: 200,
        bytes: encodeFields(nodes, [{ name: "displacement", kind: "length", components: 3, values: new Array(nodes * 3).fill(0) }]),
      },
      "/api/runs/r1/nodes?field=vonMises": {
        status: 200,
        bytes: encodeFields(nodes, [
          { name: "vonMises", kind: "pressure", components: 1, values: Array.from({ length: nodes }, (_, n) => 200e6 * x(n)) },
        ]),
      },
    });
  }

  function InsideHarness({ panels }: { panels: ResultPanel[] }) {
    const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
    const [open, setOpen] = useState<ReadonlySet<ResultPanel>>(new Set(panels));
    kept.change = setOpen;
    return (
      <Viewer
        geometry={geometry()}
        result={{ run: succeeded, quantity: "vonMises", deformation: "auto", units: UNITS, mode: 1, animate: false }}
        selection={selection}
        onSelectionChange={setSelection}
        resultPanels={open}
        onResultPanelsChange={setOpen}
        onSignedOut={() => {}}
      />
    );
  }

  it("draws the surface inside the model where the quantity takes the value chosen", async () => {
    serveCube();
    render(<InsideHarness panels={["iso"]} />);
    const panel = await screen.findByLabelText("Iso-surface");
    // Half way through the values drawn on the surface, 0 to 90 MPa: 45 MPa, at x = 0.225 m.
    await vi.waitFor(() => expect(panel.textContent).toContain("Passes through 24 elements."));
    expect((screen.getByLabelText("Value") as HTMLInputElement).value).toBe("45");
    const view = scene.instances[0];
    const at = (k: number) => view?.overlays.at(-1)?.[0]?.positions.filter((_, i) => i % 3 === 0).every((x) => Math.abs(x - k) < 1e-6);
    await vi.waitFor(() => expect(at(0.225)).toBe(true));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "100" } });
    await vi.waitFor(() => expect(at(0.5)).toBe(true));
    // Beyond the bands' 90 MPa: the last band's colour all over.
    expect([...(view?.overlays.at(-1)?.[0]?.coordinates ?? [])].every((u) => u === 1)).toBe(true);
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "300" } });
    await vi.waitFor(() => expect(panel.textContent).toContain("No point inside the model takes this value."));
    expect(view?.overlays.at(-1)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Close the iso-surface" }));
    expect(screen.queryByLabelText("Iso-surface")).toBeNull();
  });

  it("keeps the elements whose mean corner value is in the range", async () => {
    serveCube();
    render(<InsideHarness panels={["threshold"]} />);
    const panel = await screen.findByLabelText("Threshold");
    // 0 to 90 MPa keeps the cells at x below 0.5 m: 24 of the 48 elements.
    await vi.waitFor(() => expect(panel.textContent).toContain("Keeps 24 of 48 elements."));
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "50" } });
    await vi.waitFor(() => expect(panel.textContent).toContain("Keeps 16 of 48 elements."));
    const view = scene.instances[0];
    const drawn = view?.overlays.at(-1)?.[0];
    expect(drawn?.indices.length).toBeGreaterThan(0);
    expect(drawn?.positions).toEqual(drawn?.reference);
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "60" } });
    expect(screen.getByText("The upper end must not be below the lower one.")).toBeTruthy();
  });

  /** The path plot's value at each of its points, as its panel lists them. */
  const atPoints = (panel: HTMLElement) =>
    [...panel.querySelectorAll(".viewer-path-values > div")].map((row) => row.textContent);
  const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

  it("samples the quantity along a path typed in, draws the path and saves the values as CSV", async () => {
    serveCube();
    const saved: Blob[] = [];
    const createObjectURL = (blob: Blob) => {
      saved.push(blob);
      return "blob:path";
    };
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: () => {} });
    render(<InsideHarness panels={["path"]} />);
    const panel = await screen.findByLabelText("Path plot");
    const view = scene.instances[0];
    // Opened with no points, a click on the model places the first.
    expect(panel.textContent).toContain("A path needs two points or more");
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(true));
    expect(screen.getByRole("button", { name: "Pick" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));
    for (const [name, value] of [["x of A", "0"], ["y of A", "500"], ["z of A", "500"], ["x of B", "1000"], ["y of B", "500"], ["z of B", "500"]]) {
      type(name ?? "", value ?? "");
    }
    // Von Mises is 200 MPa per metre of x: 0 at A, 200 MPa at B, 100 MPa half way.
    await vi.waitFor(() => expect(panel.textContent).toContain("101 points over 1000 mm."));
    expect(atPoints(panel)).toEqual(["At A0 MPa", "At B200 MPa", "Largest200 MPa 1000 mm along", "Smallest0 MPa 0 mm along"]);
    expect(within(panel).getByRole("img").getAttribute("aria-label")).toBe(
      "Graph of Von Mises stress along the path: 101 points over 1000 mm, values from 0 MPa to 200 MPa.",
    );
    // The path is drawn on the model, with its two points marked.
    await vi.waitFor(() => expect(view?.pathLines.at(-1)?.line?.length).toBe(303));
    expect([...(view?.pathLines.at(-1)?.points ?? [])]).toEqual([0, 0.5, 0.5, 1, 0.5, 0.5]);
    expect(view?.markers.at(-1)?.filter((m) => m.kind === "path").map((m) => m.text)).toEqual(["A", "B"]);
    // Fewer points along it.
    type("Points along the path", "5");
    await vi.waitFor(() => expect(panel.textContent).toContain("5 points over 1000 mm."));
    fireEvent.click(within(panel).getByRole("button", { name: /Save CSV/ }));
    expect(saved).toHaveLength(1);
    // (Blob.text() reads UTF-8 and drops the file's byte-order mark, which path.test.ts holds.)
    expect((await saved[0]?.text())?.split("\r\n")).toEqual([
      "distance (mm),x (mm),y (mm),z (mm),Von Mises stress (MPa)",
      "0,0,500,500,0",
      "250,250,500,500,50",
      "500,500,500,500,100",
      "750,750,500,500,150",
      "1000,1000,500,500,200",
      "",
    ]);
    expect(panel.textContent).not.toMatch(/pass|fail|complian/i);
    vi.unstubAllGlobals();
    fireEvent.click(screen.getByRole("button", { name: "Close the path plot" }));
    expect(screen.queryByLabelText("Path plot")).toBeNull();
    await vi.waitFor(() => expect(view?.pathLines.at(-1)).toEqual({ line: null, points: null }));
    expect(view?.pointPicking.at(-1)).toBe(false);
  });

  it("says which samples lie outside the model, and gives them no value", async () => {
    serveCube();
    render(<InsideHarness panels={["path"]} />);
    const panel = await screen.findByLabelText("Path plot");
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));
    fireEvent.click(screen.getByRole("button", { name: "Add point" }));
    for (const [name, value] of [["x of A", "500"], ["y of A", "500"], ["z of A", "500"], ["x of B", "1500"], ["y of B", "500"], ["z of B", "500"]]) {
      type(name ?? "", value ?? "");
    }
    await vi.waitFor(() => expect(panel.textContent).toContain("101 points over 1000 mm; 50 of them lie outside the model and have no value."));
    expect(atPoints(panel).slice(0, 2)).toEqual(["At A100 MPa", "At BOutside the model"]);
    // A point that is not a number stops the plot, and says so.
    type("y of B", "five");
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("Enter a number for x, y and z of every point."));
  });

  it("places the path's points where the model is clicked, or on the probes' nodes", async () => {
    serveCube();
    render(<InsideHarness panels={["path"]} />);
    const panel = await screen.findByLabelText("Path plot");
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(true));
    // Vertex 4 of the surface is at (100, 0, 0) mm and vertex 2 at (0, 50, 20) mm: a click half way between them.
    act(() => view?.events.onPoint?.({ on: "surface", corners: [4, 2, 0], weights: [0.5, 0.5, 0] }));
    act(() => view?.events.onPoint?.({ on: "surface", corners: [4, 2, 0], weights: [1, 0, 0] }));
    const value = (name: string) => (screen.getByLabelText(name) as HTMLInputElement).value;
    expect(["x of A", "y of A", "z of A", "x of B", "y of B", "z of B"].map(value)).toEqual(["50", "25", "10", "100", "0", "0"]);
    await vi.waitFor(() => expect(atPoints(panel).slice(0, 2)).toEqual(["At A10 MPa", "At B20 MPa"]));
    // Pick again stops placing points.
    fireEvent.click(screen.getByRole("button", { name: "Pick" }));
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Remove point A" }));
    expect(screen.queryByLabelText("x of B")).toBeNull();
    expect(value("x of A")).toBe("100");
    // Through the probes: a path through their nodes, in the order they were placed.
    expect((screen.getByRole("button", { name: /Through the probes/ }) as HTMLButtonElement).disabled).toBe(true);
    pressProbe();
    act(() => view?.events.onProbe?.(2));
    act(() => view?.events.onProbe?.(4));
    fireEvent.click(screen.getByRole("button", { name: /Through the probes/ }));
    expect(["x of A", "y of A", "z of A", "x of B", "y of B", "z of B"].map(value)).toEqual(["0", "50", "20", "100", "0", "0"]);
    await vi.waitFor(() => expect(atPoints(panel).slice(0, 2)).toEqual(["At A0 MPa", "At B20 MPa"]));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByLabelText("x of A")).toBeNull();
  });
});

describe("Linearize (M21.1)", () => {
  /**
   * The 1 m cube with a stress made to be linearised along x through it: σyy = 100 MPa + 200 MPa per
   * metre of (x − 0.5), every other component zero. Along a line in x the automatic frame takes
   * the meridional axis z from global y (square to the line, the first of the tie), so the line's σz
   * holds it: membrane 100 MPa, bending ±100 MPa, peak none. The trapezoid rule SPEC 11.4 gives
   * (half-weight ends) reads a linear field's bending 2/(n − 1)² high: 100.09 MPa at 47 points.
   */
  function serveStressCube(twoBodies = false) {
    const cube = boxMesh(2, 2, twoBodies);
    const view0 = new DataView(cube);
    const nodes = view0.getUint32(12, true);
    const x = (n: number) => view0.getFloat64(32 + n * 24, true);
    serve({
      ...results,
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=displacement": {
        status: 200,
        bytes: encodeFields(nodes, [{ name: "displacement", kind: "length", components: 3, values: new Array(nodes * 3).fill(0) }]),
      },
      "/api/runs/r1/nodes?field=vonMises": {
        status: 200,
        bytes: encodeFields(nodes, [{ name: "vonMises", kind: "pressure", components: 1, values: new Array(nodes).fill(0) }]),
      },
      "/api/runs/r1/nodes?field=stress": {
        status: 200,
        bytes: encodeFields(nodes, [
          {
            name: "stress",
            kind: "pressure",
            components: 6,
            values: Array.from({ length: nodes }, (_, n) => [0, 100e6 + 200e6 * (x(n) - 0.5), 0, 0, 0, 0]).flat(),
          },
        ]),
      },
    });
  }

  const at = (x: number, y: number, z: number) => ({
    x: { value: x, unit: "mm" },
    y: { value: y, unit: "mm" },
    z: { value: z, unit: "mm" },
  });

  function LineHarness({
    initial,
    readOnly = false,
    stored,
    run = succeeded,
  }: {
    initial: ClassificationLine[];
    readOnly?: boolean;
    stored?: () => void;
    run?: RunView;
  }) {
    const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
    const [open, setOpen] = useState<ReadonlySet<ResultPanel>>(new Set(["linearise"]));
    const [lines, setLines] = useState<ClassificationLine[]>(initial);
    return (
      <>
        <span data-testid="lines">{JSON.stringify(lines)}</span>
        <Viewer
          geometry={geometry()}
          result={{ run, quantity: "vonMises", deformation: "auto", units: UNITS, mode: 1, animate: false }}
          selection={selection}
          onSelectionChange={setSelection}
          resultPanels={open}
          onResultPanelsChange={setOpen}
          onSignedOut={() => {}}
          lines={{
            lines,
            systems: [],
            onChange: setLines,
            onStore: () => stored?.(),
            readOnly,
            next: () => ({ id: `line-${lines.length + 1}`, name: `Line ${lines.length + 1}` }),
          }}
        />
      </>
    );
  }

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

  /** The table's row by its label: the eight values as written. */
  const row = (panel: HTMLElement, label: string) =>
    [...(within(panel).getByRole("rowheader", { name: label }).parentElement?.querySelectorAll("td") ?? [])].map((c) => c.textContent);

  it("linearises the stress along a line of the setup, with its frame, ratios and graph", async () => {
    serveStressCube();
    const saved: Blob[] = [];
    const createObjectURL = (blob: Blob) => {
      saved.push(blob);
      return "blob:line";
    };
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: () => {} });
    render(<LineHarness initial={[line]} />);
    const panel = await screen.findByLabelText("Linearize");
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("47 points over 1000 mm."));
    // The stress shown at the start, the middle and the end, von Mises first for this method.
    expect(within(panel).getByRole("table", { name: "Linearised stress of Across: von Mises, MPa" })).toBeTruthy();
    expect(row(panel, "Membrane")).toEqual(["", "100", ""]);
    expect(row(panel, "Bending")).toEqual(["100.1", "", "100.1"]);
    expect(row(panel, "Membrane + bending")).toEqual(["0.09452", "", "200.1"]);
    expect(row(panel, "Peak")).toEqual(["0.09452", "", "0.09452"]);
    expect(row(panel, "Total")).toEqual(["0", "100", "200"]);
    // Every row's σx, σy, σz, τxy, τyz, τzx, von Mises, Tresca, in MPa.
    fireEvent.click(within(panel).getByRole("button", { name: "Show components" }));
    expect(row(panel, "Membrane")).toEqual(["0", "0", "100", "0", "0", "0", "100", "100"]);
    expect(row(panel, "Bending, end")).toEqual(["0", "0", "100.1", "0", "0", "0", "100.1", "100.1"]);
    expect(row(panel, "Membrane + bending, start")).toEqual(["0", "0", "-0.09452", "0", "0", "0", "0.09452", "0.09452"]);
    expect(row(panel, "Membrane + bending, end")).toEqual(["0", "0", "200.1", "0", "0", "0", "200.1", "200.1"]);
    expect(row(panel, "Peak, end")).toEqual(["0", "0", "-0.09452", "0", "0", "0", "0.09452", "0.09452"]);
    expect(row(panel, "Total, middle")).toEqual(["0", "0", "100", "0", "0", "0", "100", "100"]);
    // The line's frame: x along the line, z (meridional) global y.
    expect((within(panel).getByLabelText("Frame") as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("Automatic");
    const frame = within(panel).getByLabelText("The line's frame").textContent;
    expect(frame).toContain("x, through(1, 0, 0)");
    expect(frame).toContain("y, hoop(0, 0, -1)");
    expect(frame).toContain("z, meridional(0, 1, 0)");
    // PL against 1.5S and PL + Pb + Q against SPS = 3S (no Sy entered), as ratios.
    const ratios = within(panel).getByRole("table", { name: "Ratios to the reference limits entered" });
    expect([...ratios.querySelectorAll("tbody tr")].map((r) => r.textContent)).toEqual([
      "PL1001.5S = 1500.67",
      "PL + Pb + Q200.1SPS = 3S = 3000.67",
    ]);
    expect(panel.textContent).toContain("Reference limits entered by the user; classification is the engineer's responsibility.");
    expect(panel.textContent).not.toMatch(/pass|fail|complian|acceptable|\bOK\b/i);
    // The line drawn, chosen.
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.classificationLines.at(-1)?.chosen).toBe(0));
    expect([...(view?.classificationLines.at(-1)?.lines ?? [])]).toEqual([0, 0.5, 0.5, 1, 0.5, 0.5]);
    // The graph of the column chosen, and the CSV.
    fireEvent.change(within(panel).getByLabelText("Stress shown"), { target: { value: "zz" } });
    expect(within(panel).getByRole("img").getAttribute("aria-label")).toBe(
      "Graph of σz along the line: total, membrane plus bending and membrane over 1000 mm.",
    );
    fireEvent.click(within(panel).getByRole("button", { name: /Save CSV/ }));
    const csv = (await saved[0]?.text())?.split("\r\n") ?? [];
    expect(csv.slice(0, 3)).toEqual(["Classification line,Across", "Method,ASME VIII-2 Annex 5-A", "Sampling,47 points. Stress interpolated along the line from nodal-averaged values."]);
    expect(csv).toContain('"Membrane + bending, end",0,0,200.0945,0,0,0,200.0945,200.0945');
    vi.unstubAllGlobals();
  });

  it("reads every component's bending in the EN method, and an even count is refused", async () => {
    serveStressCube();
    render(<LineHarness initial={[{ ...line, method: "en", coordinateSystem: null }]} />);
    const panel = await screen.findByLabelText("Linearize");
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("47 points over 1000 mm."));
    // The stress shown first is the one the method's ratios read.
    expect(within(panel).getByRole("table", { name: "Linearised stress of Across: Tresca, MPa" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Show components" }));
    expect(row(panel, "Membrane + bending, end")).toEqual(["0", "0", "200.1", "0", "0", "0", "200.1", "200.1"]);
    // EN: PL against 1.5f and PL + Pb + Q against 3f, read in Tresca.
    const ratios = within(panel).getByRole("table", { name: "Ratios to the reference limits entered" });
    expect([...ratios.querySelectorAll("tbody tr")].map((r) => r.textContent)).toEqual(["PL1001.5f = 1500.67", "PL + Pb + Q200.13f = 3000.67"]);
    fireEvent.change(within(panel).getByLabelText("Points along the line"), { target: { value: "48" } });
    expect(panel.textContent).toContain("Take an odd number of points along the line");
    expect(JSON.parse(screen.getByTestId("lines").textContent ?? "[]")[0].samples).toBe(47);
    fireEvent.change(within(panel).getByLabelText("Points along the line"), { target: { value: "5" } });
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("5 points over 1000 mm."));
  });

  it("adds a line and runs it through the wall from one click, the card out of the way meanwhile", async () => {
    serveStressCube();
    const stored = vi.fn();
    render(<LineHarness initial={[]} stored={stored} />);
    const panel = () => screen.findByLabelText("Linearize");
    expect((await panel()).textContent).toContain("A classification line runs straight through a wall");
    fireEvent.click(within(await panel()).getByRole("button", { name: /New line/ }));
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(true));
    // While the start is picked the card says what to click and holds nothing else.
    expect(within(await panel()).getByRole("status").textContent).toContain("Click the wall where Line 1 is to be");
    expect(within(await panel()).getByRole("button", { name: "Pick the start" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(await panel()).queryByRole("group", { name: "Result" })).toBeNull();
    // Vertex 4 of the surface is at (100, 0, 0) mm, where the plate is 20 mm thick along z.
    act(() => view?.events.onPoint?.({ on: "surface", corners: [4, 2, 0], weights: [1, 0, 0] }));
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(false));
    const lines = () => JSON.parse(screen.getByTestId("lines").textContent ?? "[]") as ClassificationLine[];
    expect(lines()).toHaveLength(1);
    expect(lines()[0]?.name).toBe("Line 1");
    expect(lines()[0]?.start).toEqual(at(100, 0, 0));
    expect(lines()[0]?.end).toEqual(at(100, 0, 20));
    expect(stored).toHaveBeenCalled();
    await vi.waitFor(async () => expect(within(await panel()).getByRole("status").textContent).toBe("47 points over 20 mm."));
    // The line's name on the model, at its end, and its start.
    await vi.waitFor(() =>
      expect(view?.markers.at(-1)?.filter((m) => m.kind === "line").map((m) => m.text)).toEqual(["Line 1, end", "Start"]),
    );
    // A start clicked on the outer surface: the ends are swapped.
    fireEvent.click(within(await panel()).getByRole("button", { name: "Line" }));
    fireEvent.click(within(await panel()).getByRole("button", { name: "Swap ends" }));
    expect([lines()[0]?.start, lines()[0]?.end]).toEqual([at(100, 0, 20), at(100, 0, 0)]);
    fireEvent.click(within(await panel()).getByRole("button", { name: "Remove Line 1" }));
    expect(lines()).toEqual([]);
  });

  it("places each end of a line that has both where the model is clicked, until Escape", async () => {
    serveStressCube();
    render(<LineHarness initial={[{ ...line, start: at(100, 0, 0), end: at(100, 0, 20) }]} />);
    const panel = await screen.findByLabelText("Linearize");
    fireEvent.click(within(panel).getByRole("button", { name: "Pick the start", hidden: true }));
    const view = scene.instances[0];
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(true));
    const pressed = async (name: string) =>
      within(await screen.findByLabelText("Linearize")).getByRole("button", { name }).getAttribute("aria-pressed");
    // Its end is the user's own: the click moves the start alone, and the end is asked for next.
    act(() => view?.events.onPoint?.({ on: "surface", corners: [4, 2, 0], weights: [0.5, 0.5, 0] }));
    expect(await pressed("Pick the end")).toBe("true");
    const lines = () => JSON.parse(screen.getByTestId("lines").textContent ?? "[]") as ClassificationLine[];
    expect([lines()[0]?.start, lines()[0]?.end]).toEqual([at(50, 25, 10), at(100, 0, 20)]);
    act(() => view?.events.onPoint?.({ on: "surface", corners: [4, 2, 0], weights: [0, 1, 0] }));
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(false));
    expect(lines()[0]?.end).toEqual(at(0, 50, 20));
    // Escape stops picking and changes nothing.
    fireEvent.click(within(await screen.findByLabelText("Linearize")).getByRole("button", { name: "Pick the end", hidden: true }));
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(true));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await vi.waitFor(() => expect(view?.pointPicking.at(-1)).toBe(false));
    expect(lines()[0]?.end).toEqual(at(0, 50, 20));
  });

  it("offers the yield strength of the wall's own material for Sy, and enters it only when asked", async () => {
    serveStressCube(true);
    const steel = { id: "steel", name: "Steel", yieldStrength: { value: 250, unit: "MPa" } };
    const brass = { id: "brass", name: "Brass", yieldStrength: { value: 90, unit: "MPa" } };
    const body = succeeded.spec.bodies[0];
    const spec = {
      ...succeeded.spec,
      materials: [steel, brass],
      bodies: [
        { ...body, tag: 1, material: "steel" },
        { ...body, tag: 2, material: "brass" },
      ],
    } as RunView["spec"];
    // The line runs through the lower body, which is of steel; the brass is not in its wall.
    const lower = { ...line, start: at(0, 500, 250), end: at(1000, 500, 250) };
    render(<LineHarness initial={[lower]} run={{ ...succeeded, spec }} />);
    const panel = await screen.findByLabelText("Linearize");
    const use = await within(panel).findByRole("button", { name: "Use 250 MPa of Steel" });
    expect(within(panel).queryByRole("button", { name: /Brass/ })).toBeNull();
    const lines = () => JSON.parse(screen.getByTestId("lines").textContent ?? "[]") as ClassificationLine[];
    expect(lines()[0]?.yieldStrength).toBeNull();
    expect(panel.textContent).toContain("SPS = 3S = 300");
    fireEvent.click(use);
    expect(lines()[0]?.yieldStrength).toEqual({ value: 250, unit: "MPa" });
    expect((within(panel).getByLabelText("Yield strength Sy") as HTMLInputElement).value).toBe("250");
    // 2Sy = 500 MPa is over 3S = 300 MPa.
    await vi.waitFor(() => expect(panel.textContent).toContain("SPS = max(3S, 2Sy) = 500"));
    expect(within(panel).queryByRole("button", { name: /^Use 250/ })).toBeNull();
  });

  it("names the load case the line is read on", async () => {
    serveStressCube();
    const reaction = { nodes: 7, reactions: [], software: { calculix: "2.21" } };
    const run = {
      ...succeeded,
      result: { ...reaction, resultSets: [{ set: 1, kind: "loadCase", id: "wind", name: "Wind", result: reaction }] },
    } as unknown as RunView;
    render(<LineHarness initial={[line]} run={run} />);
    const panel = await screen.findByLabelText("Linearize");
    await vi.waitFor(() => expect(panel.textContent).toContain("Read on load case Wind."));
  });

  it("shows each line's own ends when another line is chosen, a 0 after an empty cell too", async () => {
    serveStressCube();
    const empty: ClassificationLine = { ...line, id: "line-2", name: "Empty", start: { x: null, y: null, z: null }, end: { x: null, y: null, z: null } };
    const flat: ClassificationLine = { ...line, id: "line-3", name: "Flat", start: at(0, 500, 0), end: at(1000, 500, 0) };
    render(<LineHarness initial={[empty, flat]} />);
    const panel = await screen.findByLabelText("Linearize");
    const cell = (label: string) => (within(panel).getByLabelText(label) as HTMLInputElement).value;
    expect([cell("x of the start"), cell("z of the start")]).toEqual(["", ""]);
    fireEvent.change(within(panel).getByLabelText("Classification line"), { target: { value: "line-3" } });
    expect([cell("x of the start"), cell("y of the start"), cell("z of the start"), cell("z of the end")]).toEqual(["0", "500", "0", "0"]);
  });

  it("shows a read-only setup's lines without letting them change", async () => {
    serveStressCube();
    render(<LineHarness initial={[line]} readOnly />);
    const panel = await screen.findByLabelText("Linearize");
    await vi.waitFor(() => expect(row(panel, "Membrane")[1]).toBe("100"));
    expect(within(panel).queryByRole("button", { name: /New line/ })).toBeNull();
    expect((within(panel).getByLabelText("x of the start") as HTMLInputElement).disabled).toBe(true);
  });
});

function readPositions(): number[] {
  const view = new DataView(display);
  const vertices = view.getUint32(8, true);
  return Array.from({ length: vertices * 3 }, (_, i) => view.getFloat32(20 + i * 4, true));
}

/** The test geometry made of two bodies: face 3 (vertices 0 to 2) is body 1's and face 7
 * (vertices 3 to 6) body 2's. */
const twoBodies = {
  ...topology,
  bodies: [
    { tag: 1, faces: [3], volume: 0.00005 },
    { tag: 2, faces: [7], volume: 0.00005 },
  ],
  faces: topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
};

const savedView = {
  id: "v1",
  name: "Body 1 from below",
  settings: {
    camera: { position: [0.1, -0.3, 0.05], target: [0.05, 0.025, 0] },
    hiddenBodies: [2],
    result: { quantity: "principal1", deformation: "true", extremes: false, cut: null },
  },
  updatedAt: "2026-10-16T05:00:00.000Z",
};

/** The viewer of an open simulation, with the result choice held in state as the app holds it. */
function ViewsHarness({ onResult }: { onResult?: boolean }) {
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  const [choice, setChoice] = useState<{ quantity: Quantity; deformation: Deformation; mode: number }>({
    quantity: "vonMises",
    deformation: "undeformed",
    mode: 1,
  });
  return (
    <>
      <span data-testid="choice">{`${choice.quantity} ${choice.deformation}`}</span>
      <Viewer
        geometry={geometry({ bodyCount: 2 })}
        result={onResult ? { run: succeeded, ...choice, units: UNITS, animate: false } : null}
        selection={selection}
        onSelectionChange={setSelection}
        simulationId="s1"
        onResultChange={setChoice}
        onSignedOut={() => {}}
      />
    </>
  );
}

describe("hiding bodies (M3.6)", () => {
  it("is offered only for a geometry of more than one body", async () => {
    serve(shown);
    render(<Harness view={geometry()} />);
    await screen.findByText(/Click a face/);
    expect(screen.queryByRole("button", { name: /^Bodies/ })).toBeNull();
  });

  it("names bodies by their part names in the list and on hover (M4.1)", async () => {
    const named = { ...twoBodies, bodies: [twoBodies.bodies[0], { ...twoBodies.bodies[1], name: "Lug" }] };
    serve({ ...shown, "/api/geometries/g1/topology": { status: 200, json: named } });
    render(<Harness view={geometry({ bodyCount: 2 })} />);
    await screen.findByText(/Click a face/);
    fireEvent.click(screen.getByRole("button", { name: "Bodies" }));
    expect(screen.getByRole("checkbox", { name: "Body 1" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Lug" })).toBeTruthy();
    act(() => scene.instances[0]?.events.onHover(7));
    expect(screen.getByText(/^Face 7, .*, Lug$/)).toBeTruthy();
  });

  it("hides a body's faces, keeps the last body shown, and shows all again", async () => {
    serve({ ...shown, "/api/geometries/g1/topology": { status: 200, json: twoBodies } });
    render(<Harness view={geometry({ bodyCount: 2 })} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    fireEvent.click(screen.getByRole("button", { name: "Bodies" }));
    const panel = screen.getByLabelText("Bodies");
    const body = (tag: number) => screen.getByRole("checkbox", { name: `Body ${tag}` }) as HTMLInputElement;
    expect(body(1).checked && body(2).checked).toBe(true);
    fireEvent.click(body(2));
    await vi.waitFor(() => expect(view?.hiddenFaces.at(-1)).toEqual([7]));
    expect(screen.getByRole("button", { name: "Bodies (1 of 2)" })).toBeTruthy();
    // Body 1 is the last one shown, so it cannot be hidden.
    expect(body(1).disabled).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: "Show all" }));
    await vi.waitFor(() => expect(view?.hiddenFaces.at(-1)).toEqual([]));
    expect(panel.isConnected).toBe(true);
  });

  it("keeps a face two bodies share while either is shown", () => {
    const faces = new Map([
      [1, { ...twoBodies.faces[0], tag: 1, bodies: [1] }],
      [2, { ...twoBodies.faces[0], tag: 2, bodies: [1, 2] }],
      [3, { ...twoBodies.faces[0], tag: 3, bodies: [2] }],
    ] as const);
    expect([...hiddenFacesOf(faces as never, new Set([2]))]).toEqual([3]);
    expect([...hiddenFacesOf(faces as never, new Set([1, 2]))]).toEqual([1, 2, 3]);
    expect([...hiddenFacesOf(faces as never, new Set())]).toEqual([]);
  });

  it("spans the legend and the min and max over the bodies shown", async () => {
    serve({ ...results, "/api/geometries/g1/topology": { status: 200, json: twoBodies } });
    serveViews();
    render(<ViewsHarness onResult />);
    const legend = await screen.findByLabelText("Legend");
    fireEvent.click(screen.getByRole("button", { name: "Bodies" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Body 2" }));
    // Body 1's face carries 0, 15 and 30 MPa.
    await vi.waitFor(() => expect(legend.querySelector("li")?.textContent).toBe("26.67 to 30"));
    const view = scene.instances[0];
    await vi.waitFor(() =>
      expect(view?.markers.at(-1)).toEqual([
        { vertex: 2, kind: "max", text: "Max 30 MPa" },
        { vertex: 0, kind: "min", text: "Min 0 MPa" },
      ]),
    );
  });
});

describe("the symbols of supports and loads (M22.22)", () => {
  const spec: SimulationSpec = {
    ...emptySimulationSpec("g1", topology),
    supports: [{ id: "fixed-1", type: "fixed", name: "Base", faces: [3] }],
    loads: [{ id: "pressure-1", type: "pressure", name: "Oil", faces: [7], magnitude: { value: 4, unit: "MPa" } }],
  };
  const start = async (open = "materials", over: Partial<Parameters<typeof Viewer>[0]> = {}) => {
    serve(shown);
    const onOpen = vi.fn();
    const props = { geometry: geometry(), selection: new Set<number>(), onSelectionChange: () => {}, onSignedOut: () => {} };
    const { rerender } = render(<Viewer {...props} symbols={{ spec, open, onOpen }} {...over} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    if (view === undefined) throw new Error("No scene.");
    const show = (symbols: ViewerSymbols | null) => rerender(<Viewer {...props} symbols={symbols} {...over} />);
    return { view, onOpen, show };
  };
  const toggle = () => screen.queryByRole<HTMLInputElement>("checkbox", { name: "Loads and supports" });

  it("draws every support and load after the model, and tints the faces each acts on", async () => {
    const { view, onOpen } = await start();
    await waitFor(() => expect(view.symbols.at(-1)).toEqual({ items: ["fixed-1", "pressure-1"], open: null }));
    const colours = view.faceColours.at(-1);
    // The viewer's grey 38 % of the way to the supports' green, and to the loads' red.
    expect(colours?.get(3)).toBe(tinted("#b8c0c8", FAMILY_COLOURS.support, 0.38));
    expect(colours?.get(7)).toBe(tinted("#b8c0c8", FAMILY_COLOURS.load, 0.38));
    view.events.onSymbol?.("fixed-1");
    expect(onOpen).toHaveBeenCalledWith("fixed-1");
  });

  it("brings the open item forward and tints its faces alone", async () => {
    const { view, onOpen, show } = await start("pressure-1");
    await waitFor(() => expect(view.symbols.at(-1)?.open).toEqual(["pressure-1"]));
    expect([...(view.faceColours.at(-1)?.keys() ?? [])]).toEqual([7]);
    show({ spec, open: "supports", onOpen });
    await waitFor(() => expect(view.symbols.at(-1)?.open).toEqual(["fixed-1"]));
  });

  it("follows the setup as it is edited, and goes where symbols do not belong", async () => {
    const { view, onOpen, show } = await start();
    await waitFor(() => expect(view.symbols.at(-1)?.items).toHaveLength(2));
    show({ spec: { ...spec, loads: [] }, open: "materials", onOpen });
    await waitFor(() => expect(view.symbols.at(-1)?.items).toEqual(["fixed-1"]));
    show(null);
    await waitFor(() => expect(view.symbols.at(-1)?.items).toEqual([]));
    expect(view.faceColours.at(-1)?.size).toBe(0);
    expect(toggle()).toBeNull();
  });

  it("can be turned off, which this browser remembers", async () => {
    const { view } = await start();
    await waitFor(() => expect(view.symbols.at(-1)?.items).toHaveLength(2));
    expect(toggle()?.checked).toBe(true);
    fireEvent.click(toggle() as HTMLElement);
    await waitFor(() => expect(view.symbols.at(-1)?.items).toEqual([]));
    expect(view.faceColours.at(-1)?.size).toBe(0);
    cleanup();
    scene.instances.length = 0;
    const again = await start();
    expect(toggle()?.checked).toBe(false);
    expect(again.view.symbols).toEqual([]);
    fireEvent.click(toggle() as HTMLElement);
    await waitFor(() => expect(again.view.symbols.at(-1)?.items).toHaveLength(2));
    expect(window.localStorage.getItem(SYMBOLS_KEY)).toBeNull();
  });
});

describe("a body's own see-through (M22.8)", () => {
  const start = async () => {
    serve({ ...shown, "/api/geometries/g1/topology": { status: 200, json: twoBodies } });
    render(<Harness view={geometry({ bodyCount: 2 })} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    if (view === undefined) throw new Error("No scene.");
    fireEvent.click(screen.getByRole("button", { name: "Bodies" }));
    const list = screen.getByRole("region", { name: "Bodies" });
    const clear = (tag: number) => within(list).getByRole("button", { name: `Draw Body ${tag} see-through` });
    return { view, list, clear };
  };

  it("draws a body see-through from its row of the Bodies list, the others solid, and solid again", async () => {
    const { view, clear } = await start();
    expect(view.seeThroughFaces.at(-1)).toEqual([]);
    expect(clear(2).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(clear(2));
    await vi.waitFor(() => expect(view.seeThroughFaces.at(-1)).toEqual([7]));
    expect(clear(2).getAttribute("aria-pressed")).toBe("true");
    expect(clear(1).getAttribute("aria-pressed")).toBe("false");
    expect(clear(2).title).toBe("Draw Body 2 solid again");
    // Nothing is hidden: the body is drawn, see-through.
    expect(view.hiddenFaces.at(-1)).toEqual([]);
    expect(screen.getByRole("button", { name: "Bodies" })).toBeTruthy();
    fireEvent.click(clear(2));
    await vi.waitFor(() => expect(view.seeThroughFaces.at(-1)).toEqual([]));
    expect(clear(2).getAttribute("aria-pressed")).toBe("false");
  });

  it("still picks the see-through body's faces, in the selection's colours", async () => {
    const { view, clear } = await start();
    fireEvent.click(clear(2));
    await vi.waitFor(() => expect(view.seeThroughFaces.at(-1)).toEqual([7]));
    act(() => view.events.onPick(7));
    await vi.waitFor(() => expect(view.selections.at(-1)).toEqual([7]));
    expect(view.seeThroughFaces.at(-1)).toEqual([7]);
  });

  it("keeps the see-through body while F6 moves the rest through the render modes", async () => {
    const { view, clear } = await start();
    fireEvent.click(clear(2));
    await vi.waitFor(() => expect(view.seeThroughFaces.at(-1)).toEqual([7]));
    const calls = view.seeThroughFaces.length;
    for (const style of ["shaded", "transparent", "hiddenLines", "shadedEdges"]) {
      fireEvent.keyDown(window, { key: "F6", code: "F6" });
      expect(view.styles.at(-1)).toBe(style);
    }
    // The render mode is the whole model's; the see-through faces were never asked again.
    expect(view.seeThroughFaces).toHaveLength(calls);
    expect(view.seeThroughFaces.at(-1)).toEqual([7]);
  });

  it("hides a see-through body as any other, and draws it see-through again when it is shown", async () => {
    const { view, clear } = await start();
    fireEvent.click(clear(2));
    await vi.waitFor(() => expect(view.seeThroughFaces.at(-1)).toEqual([7]));
    fireEvent.click(screen.getByRole("checkbox", { name: "Body 2" }));
    await vi.waitFor(() => expect(view.hiddenFaces.at(-1)).toEqual([7]));
    expect(view.seeThroughFaces.at(-1)).toEqual([]);
    expect(clear(2).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Body 2" }));
    await vi.waitFor(() => expect(view.hiddenFaces.at(-1)).toEqual([]));
    expect(view.seeThroughFaces.at(-1)).toEqual([7]);
  });

  it("draws a face two bodies share see-through only while every body shown that it bounds is", () => {
    const faces = new Map([
      [1, { ...twoBodies.faces[0], tag: 1, bodies: [1] }],
      [2, { ...twoBodies.faces[0], tag: 2, bodies: [1, 2] }],
      [3, { ...twoBodies.faces[0], tag: 3, bodies: [2] }],
    ] as const);
    const of = (clear: number[], hidden: number[] = []) => [...seeThroughFacesOf(faces as never, new Set(clear), new Set(hidden))];
    expect(of([])).toEqual([]);
    // The face body 2 shares with the solid body 1 stays solid.
    expect(of([2])).toEqual([3]);
    expect(of([1, 2])).toEqual([1, 2, 3]);
    // With body 1 hidden, the face it shares is body 2's alone to draw.
    expect(of([2], [1])).toEqual([2, 3]);
    // A hidden see-through body makes no face see-through.
    expect(of([2], [2])).toEqual([]);
  });
});

/** Serves the simulation's views; returns what was posted. */
function serveViews(views: unknown[] = []) {
  const posted: unknown[] = [];
  const before = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/simulations/s1/views") {
        if (init?.method === "POST") {
          const body = JSON.parse(String(init.body)) as { name: string; settings: unknown };
          posted.push(body);
          return new Response(JSON.stringify({ view: { id: "v2", ...body, updatedAt: "2026-10-16T05:01:00.000Z" } }), {
            status: 201,
          });
        }
        return new Response(JSON.stringify({ views }), { status: 200 });
      }
      if (String(input) === "/api/simulations/s1/views/v1" && init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return before(input, init);
    }),
  );
  return posted;
}

describe("saved views (M3.6)", () => {
  it("saves the camera, the hidden bodies and the result display under a name", async () => {
    serve({ ...results, "/api/geometries/g1/topology": { status: 200, json: twoBodies } });
    const posted = serveViews();
    render(<ViewsHarness onResult />);
    await screen.findByLabelText("Legend");
    fireEvent.click(screen.getByRole("button", { name: "Bodies" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Body 2" }));
    fireEvent.click(screen.getByLabelText("Cut plane"));
    fireEvent.click(screen.getByRole("button", { name: "Views" }));
    expect(await screen.findByText(/No saved views yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("View name"), { target: { value: " Cut, body 1 " } });
    fireEvent.click(screen.getByRole("button", { name: "Save view" }));
    expect(await screen.findByText('Saved the view "Cut, body 1".')).toBeTruthy();
    expect(posted).toEqual([
      {
        name: "Cut, body 1",
        settings: {
          camera: { position: [0.3, 0.2, 0.4], target: [0.05, 0.025, 0.01] },
          hiddenBodies: [2],
          result: { quantity: "vonMises", deformation: "undeformed", extremes: true, cut: { axis: 0, at: 0.5, flipped: false } },
        },
      },
    ]);
    expect(screen.getByRole("button", { name: "Cut, body 1" })).toBeTruthy();
  });

  it("brings a view back: camera and hidden bodies, and on results what they show", async () => {
    serve({ ...results, "/api/geometries/g1/topology": { status: 200, json: twoBodies } });
    serveViews([savedView]);
    render(<ViewsHarness onResult />);
    await screen.findByLabelText("Legend");
    fireEvent.click(screen.getByRole("button", { name: "Views" }));
    fireEvent.click(await screen.findByRole("button", { name: "Body 1 from below" }));
    const view = scene.instances[0];
    expect(view?.cameras.at(-1)).toEqual(savedView.settings.camera);
    await vi.waitFor(() => expect(view?.hiddenFaces.at(-1)).toEqual([7]));
    expect(screen.getByTestId("choice").textContent).toBe("principal1 true");
    expect((screen.getByLabelText("Min and max") as HTMLInputElement).checked).toBe(false);
  });

  it("brings back only the camera and hidden bodies on the geometry", async () => {
    serve({ ...shown, "/api/geometries/g1/topology": { status: 200, json: twoBodies } });
    serveViews([savedView]);
    render(<ViewsHarness />);
    await screen.findByText(/Click a face/);
    fireEvent.click(screen.getByRole("button", { name: "Views" }));
    fireEvent.click(await screen.findByRole("button", { name: "Body 1 from below" }));
    await vi.waitFor(() => expect(scene.instances[0]?.hiddenFaces.at(-1)).toEqual([7]));
    expect(screen.getByTestId("choice").textContent).toBe("vonMises undeformed");
  });

  it("deletes a view", async () => {
    serve(shown);
    serveViews([savedView]);
    render(<ViewsHarness />);
    await screen.findByText(/Click a face/);
    fireEvent.click(screen.getByRole("button", { name: "Views" }));
    fireEvent.click(await screen.findByRole("button", { name: 'Delete the view "Body 1 from below"' }));
    expect(await screen.findByText('Deleted the view "Body 1 from below".')).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Body 1 from below" })).toBeNull();
  });
});

describe("thermal results (M5.1)", () => {
  const thermalRun: RunView = {
    ...succeeded,
    spec: { ...succeeded.spec, analysis: "steady_thermal" },
  };
  // Vertex v is at 20 + 10 v °C: 20 °C to 80 °C over the seven vertices.
  const temperatures = encodeFields(7, [
    { name: "temperature", kind: "temperature", components: 1, values: Array.from({ length: 7 }, (_, v) => 293.15 + 10 * v) },
  ]);
  const thermal = {
    ...results,
    "/api/runs/r1/fields": { status: 200, bytes: temperatures },
  };

  function ThermalHarness({ unit }: { unit: string }) {
    const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
    return (
      <Viewer
        geometry={geometry()}
        result={{
          run: thermalRun,
          quantity: "temperature",
          deformation: "undeformed",
          units: { ...UNITS, temperature: unit },
          mode: 1,
          animate: false,
        }}
        selection={selection}
        onSelectionChange={setSelection}
        onSignedOut={() => {}}
      />
    );
  }

  it("draws the temperature undeformed, with the legend, markers and probes converted with the offset", async () => {
    serve(thermal);
    const { rerender } = render(<ThermalHarness unit="°C" />);
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Temperature (°C)");
    expect(legend.textContent).not.toMatch(/shape/i);
    const rows = [...legend.querySelectorAll("li")].map((li) => li.textContent);
    expect(rows[0]).toBe("73.33 to 80");
    expect(rows[8]).toBe("20 to 26.67");
    const view = scene.instances[0];
    // No displacement: the surface is drawn where the file has it.
    await vi.waitFor(() => expect(view?.meshes.at(-1)?.positions).toEqual(new Float32Array(readPositions())));
    await vi.waitFor(() =>
      expect(view?.markers.at(-1)?.slice(0, 2)).toMatchObject([
        { kind: "max", text: "Max 80 °C" },
        { kind: "min", text: "Min 20 °C" },
      ]),
    );
    fireEvent.click(screen.getByLabelText("Probe"));
    act(() => view?.events.onProbe?.(4));
    const probes = screen.getByLabelText("Probes");
    expect(probes.querySelector("li")?.textContent).toMatch(/^1: 60 °C at/);
    rerender(<ThermalHarness unit="°F" />);
    await vi.waitFor(() => expect(probes.querySelector("li")?.textContent).toMatch(/^1: 140 °F at/));
    expect(screen.getByLabelText("Legend").textContent).toContain("68 to 80");
    rerender(<ThermalHarness unit="K" />);
    await vi.waitFor(() => expect(probes.querySelector("li")?.textContent).toMatch(/^1: 333.1 K at/));
  });

  it("cuts a thermal run asking for the temperature at every node and nothing else", async () => {
    const cube = boxMesh(2);
    const view0 = new DataView(cube);
    const nodes = view0.getUint32(12, true);
    const x = (n: number) => view0.getFloat64(32 + n * 24, true);
    // 0 °C at x = 0 to 100 °C at x = 1 m; a request for displacement is a test error.
    const fetchMock = serve({
      ...thermal,
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=temperature": {
        status: 200,
        bytes: encodeFields(nodes, [
          { name: "temperature", kind: "temperature", components: 1, values: Array.from({ length: nodes }, (_, n) => 273.15 + 100 * x(n)) },
        ]),
      },
    });
    render(<ThermalHarness unit="°C" />);
    await screen.findByLabelText("Legend");
    fireEvent.click(screen.getByLabelText("Cut plane"));
    const panel = screen.getByLabelText("Cut plane", { selector: "section" });
    await vi.waitFor(() => expect(panel.textContent).toContain("Cuts 24 elements."));
    const view = scene.instances[0];
    // The section at x = 0.5 m is at 50 °C, inside the surface's 20 °C to 80 °C.
    await vi.waitFor(() => expect(view?.cuts.at(-1)?.plane).toEqual({ normal: [1, 0, 0], offset: 0.5 }));
    expect(fetchMock.mock.calls.map(([path]) => String(path))).not.toContain("/api/runs/r1/nodes?field=displacement");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("modal results (M6.2)", () => {
  const modalRun: RunView = {
    ...succeeded,
    spec: { ...succeeded.spec, analysis: "modal", modes: 2 },
    result: { nodes: 7, frequencies: [10, 20], software: { calculix: "2.21" } },
  };
  // Mode 1 moves along z, vertex v by v / 6 (1 at vertex 6); mode 2 along y, -1 at vertex 0.
  const shapes = encodeFields(7, [
    { name: "mode1", kind: "ratio", components: 3, values: Array.from({ length: 21 }, (_, i) => (i % 3 === 2 ? Math.floor(i / 3) / 6 : 0)) },
    {
      name: "mode2",
      kind: "ratio",
      components: 3,
      values: Array.from({ length: 21 }, (_, i) => (i % 3 === 1 ? (Math.floor(i / 3) - 6) / 6 : 0)),
    },
  ]);
  const modal = { ...results, "/api/runs/r1/fields": { status: 200, bytes: shapes } };

  function ModalHarness({ mode, deformation = "auto", animate = false }: { mode: number; deformation?: Deformation; animate?: boolean }) {
    const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
    return (
      <Viewer
        geometry={geometry()}
        result={{ run: modalRun, quantity: "modeShape", deformation, units: UNITS, mode, animate }}
        selection={selection}
        onSelectionChange={setSelection}
        onSignedOut={() => {}}
      />
    );
  }

  /** The diagonal of the box around the run's surface, in metres. */
  function size(): number {
    const p = readPositions();
    const span = [0, 1, 2].map((axis) => {
      const values = p.filter((_, i) => i % 3 === axis);
      return Math.max(...values) - Math.min(...values);
    });
    return Math.hypot(...span);
  }

  it("draws the chosen mode's shape, coloured by its relative displacement, at a tenth of the model's size", async () => {
    serve(modal);
    const { rerender } = render(<ModalHarness mode={1} />);
    const legend = await screen.findByLabelText("Legend");
    expect(legend.textContent).toContain("Mode shape, relative displacement");
    expect(legend.textContent).not.toContain("(1)");
    expect(legend.textContent).toContain("largest displacement drawn at 10 % of the model's size");
    const view = scene.instances[0];
    const scale = 0.1 * size();
    const rest = readPositions();
    await vi.waitFor(() => expect(view?.meshes.at(-1)?.positions[20]).toBeCloseTo((rest[20] ?? 0) + scale, 6));
    expect(view?.meshes.at(-1)?.positions[1]).toBeCloseTo(rest[1] ?? 0, 6);
    await vi.waitFor(() => expect(view?.markers.at(-1)?.[0]).toMatchObject({ kind: "max", text: "Max 1", vertex: 6 }));
    // Mode 2 moves along y; its largest displacement is at vertex 0.
    rerender(<ModalHarness mode={2} />);
    await vi.waitFor(() => expect(view?.meshes.at(-1)?.positions[1]).toBeCloseTo((rest[1] ?? 0) - scale, 6));
    expect(view?.meshes.at(-1)?.positions[20]).toBeCloseTo(rest[20] ?? 0, 6);
    // Undeformed, the shape is only the colours.
    rerender(<ModalHarness mode={2} deformation="undeformed" />);
    await vi.waitFor(() => expect(view?.meshes.at(-1)?.positions).toEqual(new Float32Array(rest)));
    expect(screen.getByLabelText("Legend").textContent).toContain("Undeformed shape");
  });

  it("swings the mode shape drawn when asked, and stops", async () => {
    serve(modal);
    const { rerender } = render(<ModalHarness mode={1} animate />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    const scale = 0.1 * size();
    await vi.waitFor(() => expect(view?.swings.at(-1)).toBeInstanceOf(Float32Array));
    const swing = view?.swings.at(-1);
    expect(swing?.[20]).toBeCloseTo(scale, 6);
    expect(swing?.[19]).toBe(0);
    expect(view?.swingOptions.at(-1)).toEqual({ kind: "swing", periodMs: 1600, paused: false });
    rerender(<ModalHarness mode={1} />);
    await vi.waitFor(() => expect(view?.swings.at(-1)).toBeNull());
  });

  it("says a modal run solved before M6.2 has no mode shapes", async () => {
    serve({ ...results, "/api/runs/r1/fields": { status: 200, bytes: encodeFields(7, []) } });
    render(<ModalHarness mode={1} />);
    expect((await screen.findByRole("alert")).textContent).toContain("solved before ClearFEA kept mode shapes");
  });

  it("cuts a modal run asking for the shown mode's values at every node and nothing else", async () => {
    const cube = boxMesh(2);
    const nodes = new DataView(cube).getUint32(12, true);
    const fetchMock = serve({
      ...modal,
      "/api/runs/r1/mesh": { status: 200, bytes: cube },
      "/api/runs/r1/nodes?field=mode2": {
        status: 200,
        bytes: encodeFields(nodes, [
          { name: "mode2", kind: "ratio", components: 3, values: Array.from({ length: 3 * nodes }, (_, i) => (i % 3 === 1 ? 0.5 : 0)) },
        ]),
      },
    });
    render(<ModalHarness mode={2} />);
    await screen.findByLabelText("Legend");
    fireEvent.click(screen.getByLabelText("Cut plane"));
    const panel = screen.getByLabelText("Cut plane", { selector: "section" });
    await vi.waitFor(() => expect(panel.textContent).toContain("Cuts 24 elements."));
    const asked = fetchMock.mock.calls.map(([path]) => String(path));
    expect(asked.filter((path) => path.includes("nodes?"))).toEqual(["/api/runs/r1/nodes?field=mode2"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("XY plot (M21.5)", () => {
  /** Von Mises v * k MPa at vertex v of the two-face surface, and no displacement. */
  const stressFields = (k: number) =>
    encodeFields(7, [
      { name: "displacement", kind: "length", components: 3, values: new Array(21).fill(0) },
      { name: "vonMises", kind: "pressure", components: 1, values: Array.from({ length: 7 }, (_, v) => v * k * 1e6) },
    ]);
  const reaction = (force: [number, number, number]) => ({ nodes: 7, reactions: [{ supportId: "clamp", force }], software: { calculix: "2.21" } });
  /** Two load cases and their combination of 1.35 and 1.5: E-18's reactions. */
  const casesRun: RunView = {
    ...succeeded,
    spec: { ...succeeded.spec, supports: [{ id: "clamp", type: "fixed", name: "Fixed support 1", faces: [3] }] },
    result: {
      ...reaction([0, 0, 800]),
      resultSets: [
        { set: 1, kind: "loadCase", id: "weight", name: "Weight", result: reaction([0, 0, 800]) },
        { set: 2, kind: "loadCase", id: "wind", name: "Wind", result: reaction([2000, 0, 0]) },
        { set: 3, kind: "combination", id: "ultimate", name: "Ultimate", result: reaction([3000, 0, 1080]) },
      ],
    },
  };
  const SET_UNITS = { ...UNITS, force: "N", moment: "N·m", frequency: "Hz" };

  // One function for every render, as the app's is: a new one would read the run's files again.
  const stay = () => {};

  function XyHarness({ run, set, quantity }: { run: RunView; set?: number; quantity: Quantity }) {
    const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
    const [open, setOpen] = useState<ReadonlySet<ResultPanel>>(new Set(["xy"]));
    kept.change = setOpen;
    return (
      <Viewer
        geometry={geometry()}
        result={{ run, quantity, deformation: "undeformed", units: SET_UNITS, mode: 1, animate: false, ...(set === undefined ? {} : { set }) }}
        selection={selection}
        onSelectionChange={setSelection}
        resultPanels={open}
        onResultPanelsChange={setOpen}
        onSignedOut={stay}
      />
    );
  }

  /** The values table's rows, cell by cell. */
  const table = (panel: HTMLElement) =>
    [...within(panel).getByRole("table", { name: "Values of the curves" }).querySelectorAll("tbody tr")].map((row) =>
      [...row.querySelectorAll("th, td")].map((cell) => cell.textContent),
    );

  it("plots a probe's value and a reaction at each result set, each the set's own, and saves them as CSV", async () => {
    const fetchMock = serve({
      ...results,
      "/api/runs/r1/fields": { status: 200, bytes: stressFields(15) },
      "/api/runs/r1/fields?set=2": { status: 200, bytes: stressFields(1) },
      "/api/runs/r1/fields?set=3": { status: 200, bytes: stressFields(20) },
    });
    const saved: Blob[] = [];
    const keep = (blob: Blob) => {
      saved.push(blob);
      return "blob:xy";
    };
    vi.stubGlobal("URL", { ...URL, createObjectURL: keep, revokeObjectURL: () => {} });
    const { rerender } = render(<XyHarness run={casesRun} quantity="vonMises" />);
    const panel = await screen.findByLabelText("XY plot");
    expect(panel.textContent).toContain("Against load case and combination: 3 result sets");
    expect(panel.textContent).toContain("No curve yet.");
    const view = scene.instances[0];
    // A probe at vertex 4: 60 MPa in the first load case shown.
    pressProbe();
    act(() => view?.events.onProbe?.(4));
    expect(screen.getByLabelText("Probes").textContent).toContain("1: 60 MPa");
    const of = within(panel).getByLabelText("Curve of") as HTMLSelectElement;
    expect(of.value).toBe("probe:4");
    expect(panel.textContent).toContain("Of the quantity shown: Von Mises stress (MPa).");
    fireEvent.click(within(panel).getByRole("button", { name: "Add curve" }));
    // The other two sets are read from their own files; the first is the set shown.
    await vi.waitFor(() => expect(table(panel)).toEqual([["1", "Weight", "60"], ["2", "Wind", "4"], ["3", "Ultimate", "80"]]));
    const asked = fetchMock.mock.calls.map(([path]) => String(path)).filter((path) => path.includes("/fields"));
    expect(asked).toEqual(["/api/runs/r1/fields", "/api/runs/r1/fields?set=2", "/api/runs/r1/fields?set=3"]);
    expect(within(panel).getByRole("list", { name: "Curves" }).textContent).toMatch(/1\. Von Mises stress at \([^)]*\) mm, MPa/);
    expect(within(panel).getByRole("img").getAttribute("aria-label")).toBe(
      "Graph of one curve against result set: 3 points, values from 4 to 80 MPa.",
    );
    // A reaction's values are forces, which a plot of stresses cannot take.
    fireEvent.change(of, { target: { value: "support:clamp" } });
    expect(panel.textContent).toContain("The force along the global axes");
    expect((within(panel).getByRole("button", { name: "Add curve" }) as HTMLButtonElement).disabled).toBe(true);
    expect(panel.textContent).toContain("this plot shows stresses, and this curve forces");
    fireEvent.click(within(panel).getByRole("button", { name: "Clear" }));
    fireEvent.change(within(panel).getByLabelText("Part of the reaction"), { target: { value: "fx" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add curve" }));
    fireEvent.change(within(panel).getByLabelText("Part of the reaction"), { target: { value: "fz" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add curve" }));
    // The combination's reactions are its own, the factored sums: 3,000 N along x, 1,080 N along z.
    expect(table(panel)).toEqual([
      ["1", "Weight", "0", "800"],
      ["2", "Wind", "2000", "0"],
      ["3", "Ultimate", "3000", "1080"],
    ]);
    fireEvent.click(within(panel).getByRole("button", { name: "Save CSV" }));
    expect((await saved[0]?.text())?.split("\r\n")).toEqual([
      'set,kind,name,"Fixed support 1, reaction force x (N)","Fixed support 1, reaction force z (N)"',
      "1,load case,Weight,0,800",
      "2,load case,Wind,2000,0",
      "3,combination,Ultimate,3000,1080",
      "",
    ]);
    fireEvent.click(within(panel).getByRole("button", { name: "Remove curve 1" }));
    expect(table(panel)).toEqual([["1", "Weight", "800"], ["2", "Wind", "0"], ["3", "Ultimate", "1080"]]);
    // Showing another set keeps the curves; the probe then shows that set's value, the curve's there.
    rerender(<XyHarness run={casesRun} set={2} quantity="vonMises" />);
    await vi.waitFor(() => expect(screen.getByLabelText("Probes").textContent).toContain("1: 4 MPa"));
    expect(table(screen.getByLabelText("XY plot"))).toEqual([["1", "Weight", "800"], ["2", "Wind", "0"], ["3", "Ultimate", "1080"]]);
    fireEvent.click(screen.getByRole("button", { name: "Close the XY plot" }));
    expect(screen.queryByLabelText("XY plot")).toBeNull();
  });

  it("plots a face's statistic at each result set, as the Statistics panel gives it for each", async () => {
    serve({
      ...results,
      "/api/runs/r1/fields": { status: 200, bytes: stressFields(15) },
      "/api/runs/r1/fields?set=2": { status: 200, bytes: stressFields(1) },
      "/api/runs/r1/fields?set=3": { status: 200, bytes: stressFields(20) },
    });
    render(<XyHarness run={casesRun} quantity="vonMises" />);
    const panel = await screen.findByLabelText("XY plot");
    fireEvent.change(within(panel).getByLabelText("Curve of"), { target: { value: "face:7" } });
    fireEvent.change(within(panel).getByLabelText("Statistic"), { target: { value: "max" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add curve" }));
    // Face 7's largest von Mises stress is at vertex 6: 90, 6 and 120 MPa.
    await vi.waitFor(() => expect(table(panel)).toEqual([["1", "Weight", "90"], ["2", "Wind", "6"], ["3", "Ultimate", "120"]]));
    expect(within(panel).getByRole("list", { name: "Curves" }).textContent).toContain("Von Mises stress, largest on face 7, MPa");
  });

  it("plots a modal run's mode shapes at a probe against mode number, from the run's one file", async () => {
    const shapes = encodeFields(7, [
      { name: "mode1", kind: "ratio", components: 3, values: Array.from({ length: 21 }, (_, i) => (i % 3 === 2 ? Math.floor(i / 3) / 6 : 0)) },
      { name: "mode2", kind: "ratio", components: 3, values: Array.from({ length: 21 }, (_, i) => (i % 3 === 1 ? (Math.floor(i / 3) - 6) / 6 : 0)) },
    ]);
    const fetchMock = serve({ ...results, "/api/runs/r1/fields": { status: 200, bytes: shapes } });
    const modalRun: RunView = {
      ...succeeded,
      spec: { ...succeeded.spec, analysis: "modal", modes: 2 },
      result: { nodes: 7, frequencies: [10, 20], software: { calculix: "2.21" } },
    };
    render(<XyHarness run={modalRun} quantity="modeShape" />);
    const panel = await screen.findByLabelText("XY plot");
    expect(panel.textContent).toContain("Against mode number: 2 modes");
    // A modal run has no reactions to offer.
    expect(within(panel).queryByRole("group", { name: "Reactions" })).toBeNull();
    pressProbe();
    act(() => scene.instances[0]?.events.onProbe?.(0));
    fireEvent.click(within(panel).getByRole("button", { name: "Add curve" }));
    // Vertex 0 stays still in mode 1 and moves the most in mode 2.
    expect(table(panel)).toEqual([["1", "10", "0"], ["2", "20", "1"]]);
    expect(panel.textContent).toContain("A mode shape is scaled to a largest displacement of 1");
    expect(fetchMock.mock.calls.map(([path]) => String(path)).filter((path) => path.includes("/fields"))).toEqual(["/api/runs/r1/fields"]);
  });
});

describe("selection filter (M19.11a)", () => {
  // Two bodies, a face each, and the edges of a corner and a full circle: vertices 1 to 4 are
  // where those edges end, the circle's one where its polyline starts.
  const parts = {
    ...topology,
    bodies: [
      { tag: 1, name: "Base", faces: [3], volume: 0.0001 },
      { tag: 2, faces: [7], volume: 0.00005 },
    ],
    faces: topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
    edges: [
      { tag: 5, length: 0.1, bbox: [0, 0, 0, 0.1, 0, 0], faces: [3], points: [0, 0, 0, 0.1, 0, 0] },
      { tag: 6, length: 0.05, bbox: [0.1, 0, 0, 0.1, 0.05, 0], faces: [3, 7], points: [0.1, 0, 0, 0.1, 0.05, 0] },
      { tag: 8, length: 0.0314, bbox: [0.04, 0.015, 0, 0.06, 0.035, 0], faces: [7], points: [0.06, 0.025, 0, 0.05, 0.035, 0, 0.04, 0.025, 0, 0.06, 0.025, 0] },
    ],
  };
  const routes = {
    "/api/geometries/g1/display": { status: 200, bytes: display },
    "/api/geometries/g1/topology": { status: 200, json: parts },
  };

  /** The viewer with every selection and the filter held in state, as the app holds them. */
  function Picking({ takes = null, start = "faces" }: { takes?: readonly SelectionFilter[] | null; start?: SelectionFilter }) {
    const [faces, setFaces] = useState<ReadonlySet<number>>(new Set());
    const [edges, setEdges] = useState<ReadonlySet<number>>(new Set());
    const [bodies, setBodies] = useState<ReadonlySet<number>>(new Set());
    const [vertices, setVertices] = useState<ReadonlySet<number>>(new Set());
    const [filter, setFilter] = useState<SelectionFilter>(start);
    return (
      <>
        <input aria-label="A field" />
        <Viewer
          geometry={geometry({ bodyCount: 2 })}
          selection={faces}
          onSelectionChange={setFaces}
          takes={takes}
          filter={filter}
          onFilterChange={setFilter}
          edgeSelection={edges}
          onEdgeSelectionChange={setEdges}
          bodySelection={bodies}
          onBodySelectionChange={setBodies}
          vertexSelection={vertices}
          onVertexSelectionChange={setVertices}
          onSignedOut={() => {}}
        />
      </>
    );
  }
  const filterTool = (name: string) =>
    within(screen.getByRole("group", { name: "Selection filter" })).getByRole("button", { name });
  const pressed = () =>
    within(screen.getByRole("group", { name: "Selection filter" }))
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);

  it("offers Body, Face, Edge and Vertex on the toolbar with faces in force, and picks whole bodies on Body", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    expect(pressed()).toEqual(["Face"]);
    expect(filterTool("Body").getAttribute("title")).toBe("Click picks whole bodies (Ctrl+B or 1)");
    const view = scene.instances[0];
    expect(view?.modes.at(-1)).toBe("faces");
    // Each face is known by its body, so a hover or click on it is its body's. The map is set
    // once the model has loaded, which the hint above does not wait for.
    await waitFor(() =>
      expect([...(view?.bodies ?? [])]).toEqual([
        [3, 1],
        [7, 2],
      ]),
    );
    fireEvent.click(filterTool("Body"));
    expect(pressed()).toEqual(["Body"]);
    expect(view?.modes.at(-1)).toBe("bodies");
    expect(screen.getByText(/Click a body to select it/)).toBeTruthy();
    act(() => view?.events.onHover(1));
    expect(screen.getByText("Base, 100000 mm³, 1 face")).toBeTruthy();
    act(() => view?.events.onPick(1));
    act(() => view?.events.onPick(2));
    expect(screen.getByRole("region", { name: "Selected bodies" }).textContent).toContain("2 bodies selected: Base, Body 2");
    expect(view?.bodySelections.at(-1)?.sort()).toEqual([1, 2]);
    // The faces' own selection is left as it was.
    expect(view?.selections.at(-1)).toEqual([]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(view?.bodySelections.at(-1)).toEqual([]);
  });

  it("chooses a filter with Ctrl+B, Ctrl+F, Ctrl+E, Ctrl+P and 1 to 4, in place of the browser's own keys", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    // Ctrl+E draws the geometry's edges and picks them; fireEvent says false when the browser's
    // own use of the key was prevented.
    expect(fireEvent.keyDown(window, { key: "e", code: "KeyE", ctrlKey: true })).toBe(false);
    expect(pressed()).toEqual(["Edge"]);
    expect(view?.modes.at(-1)).toBe("edges");
    expect(view?.edges.at(-1)).toEqual([5, 6, 8]);
    expect(fireEvent.keyDown(window, { key: "p", code: "KeyP", ctrlKey: true })).toBe(false);
    expect(pressed()).toEqual(["Vertex"]);
    expect(view?.edges.at(-1)).toBeNull();
    expect(view?.vertices.at(-1)).toEqual([1, 2, 3, 4]);
    expect(fireEvent.keyDown(window, { key: "b", code: "KeyB", ctrlKey: true })).toBe(false);
    expect(pressed()).toEqual(["Body"]);
    expect(view?.vertices.at(-1)).toBeNull();
    expect(fireEvent.keyDown(window, { key: "f", code: "KeyF", ctrlKey: true })).toBe(false);
    expect(pressed()).toEqual(["Face"]);
    for (const [key, name] of [
      ["3", "Edge"],
      ["4", "Vertex"],
      ["1", "Body"],
      ["2", "Face"],
    ] as const) {
      fireEvent.keyDown(window, { key, code: `Digit${key}` });
      expect(pressed()).toEqual([name]);
    }
    // The number pad's 1 is a view (M19.11d), and no key fires while a field is typed in.
    fireEvent.keyDown(window, { key: "1", code: "Numpad1" });
    expect(pressed()).toEqual(["Face"]);
    expect(fireEvent.keyDown(screen.getByLabelText("A field"), { key: "e", code: "KeyE", ctrlKey: true })).toBe(true);
    fireEvent.keyDown(screen.getByLabelText("A field"), { key: "3", code: "Digit3" });
    expect(pressed()).toEqual(["Face"]);
  });

  it("picks a vertex where edges end, and names it with its position", async () => {
    serve(routes);
    render(<Picking start="vertices" />);
    await screen.findByText(/Click a vertex to select it/);
    const view = scene.instances[0];
    act(() => view?.events.onHover(2));
    expect(screen.getByText("Vertex 2, at (100, 0, 0) mm")).toBeTruthy();
    act(() => view?.events.onPick(2));
    expect(screen.getByRole("region", { name: "Selected vertices" }).textContent).toContain("1 vertex selected: 2");
    expect(view?.vertexSelections.at(-1)).toEqual([2]);
  });

  it("selects everything shown of the filter in force with Ctrl+A, and leaves Ctrl+A to a field", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    expect(fireEvent.keyDown(window, { key: "a", code: "KeyA", ctrlKey: true })).toBe(false);
    expect(view?.selections.at(-1)?.sort()).toEqual([3, 7]);
    fireEvent.keyDown(window, { key: "3", code: "Digit3" });
    fireEvent.keyDown(window, { key: "a", code: "KeyA", ctrlKey: true });
    expect(view?.edgeSelections.at(-1)?.sort()).toEqual([5, 6, 8]);
    fireEvent.keyDown(window, { key: "4", code: "Digit4" });
    fireEvent.keyDown(window, { key: "a", code: "KeyA", ctrlKey: true });
    expect(view?.vertexSelections.at(-1)?.sort()).toEqual([1, 2, 3, 4]);
    expect(fireEvent.keyDown(screen.getByLabelText("A field"), { key: "a", code: "KeyA", ctrlKey: true })).toBe(true);
  });

  it("lists what is selected with its sizes and total on I, and closes on I again", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    fireEvent.keyDown(window, { key: "i", code: "KeyI" });
    expect(screen.getByRole("region", { name: "Selection information" }).textContent).toContain("No faces selected");
    act(() => view?.events.onPick(3));
    act(() => view?.events.onPick(7));
    const faces = screen.getByRole("region", { name: "Selection information" });
    expect(faces.textContent).toContain("2 faces, 10000 mm² in all");
    expect(within(faces).getAllByRole("row").map((row) => row.textContent)).toEqual([
      "FaceTypeArea (mm²)Body",
      "3plane5000Base",
      "7cylinder5000Body 2",
    ]);
    fireEvent.keyDown(window, { key: "i", code: "KeyI" });
    expect(screen.queryByRole("region", { name: "Selection information" })).toBeNull();

    // The selection bar opens it too; edges list their length and faces, vertices their position.
    fireEvent.keyDown(window, { key: "3", code: "Digit3" });
    act(() => view?.events.onPick(5));
    act(() => view?.events.onPick(6));
    fireEvent.click(screen.getByRole("button", { name: "Information" }));
    const edges = screen.getByRole("region", { name: "Selection information" });
    expect(edges.textContent).toContain("2 edges, 150 mm in all");
    expect(within(edges).getAllByRole("row").map((row) => row.textContent)).toEqual([
      "EdgeLength (mm)Faces",
      "51003",
      "6503, 7",
    ]);
    fireEvent.keyDown(window, { key: "4", code: "Digit4" });
    act(() => view?.events.onPick(4));
    const vertices = screen.getByRole("region", { name: "Selection information" });
    expect(within(vertices).getAllByRole("row").map((row) => row.textContent)).toEqual([
      "Vertexx (mm)y (mm)z (mm)",
      "460250",
    ]);
    fireEvent.keyDown(window, { key: "1", code: "Digit1" });
    act(() => view?.events.onPick(1));
    expect(screen.getByRole("region", { name: "Selection information" }).textContent).toContain("1 body, 100000 mm³ in all");
  });

  it("gives the radius of a cylinder selected, as Measure does, and none of a flat face (M22.37)", async () => {
    const radii = { ...topology, faces: topology.faces.map((face) => (face.tag === 7 ? { ...face, radius: 0.00535 } : face)) };
    serve({ ...routes, "/api/geometries/g1/topology": { status: 200, json: radii } });
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    fireEvent.keyDown(window, { key: "i", code: "KeyI" });
    const rows = () => within(screen.getByRole("region", { name: "Selection information" })).getAllByRole("row").map((row) => [...row.children].map((cell) => cell.textContent));
    act(() => view?.events.onPick(3));
    expect(rows()).toEqual([["Face", "Type", "Area (mm²)"], ["3", "plane", "5000"]]);
    act(() => view?.events.onPick(7));
    expect(rows()).toEqual([
      ["Face", "Type", "Radius (mm)", "Area (mm²)"],
      ["3", "plane", "–", "5000"],
      ["7", "cylinder", "5.35", "5000"],
    ]);
  });

  it("keeps faces in force for a panel that takes faces only, whatever was chosen, and greys the rest with the reason", async () => {
    serve(routes);
    render(<Picking takes={["faces"]} start="edges" />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    expect(pressed()).toEqual(["Face"]);
    expect(view?.modes.at(-1)).toBe("faces");
    expect(view?.edges.at(-1) ?? null).toBeNull();
    for (const name of ["Body", "Edge", "Vertex"]) {
      expect((filterTool(name) as HTMLButtonElement).disabled).toBe(true);
      expect(filterTool(name).getAttribute("title")).toBe("The open panel takes faces only.");
    }
    expect(filterTool("Face").getAttribute("title")).toBe("Click picks faces (Ctrl+F or 2). The only filter the open panel takes");
    // A key for a filter that does not apply changes nothing, and a click still picks a face.
    fireEvent.keyDown(window, { key: "e", code: "KeyE", ctrlKey: true });
    expect(pressed()).toEqual(["Face"]);
    act(() => view?.events.onPick(7));
    expect(view?.selections.at(-1)).toEqual([7]);
    expect(view?.edgeSelections.at(-1) ?? []).toEqual([]);
  });

  it("puts edges in force by themselves for a panel that takes edges only", async () => {
    serve(routes);
    render(<Picking takes={["edges"]} />);
    await screen.findByText(/Click an edge/);
    expect(pressed()).toEqual(["Edge"]);
    // The edges are drawn by an effect of the render that shows the text, which a busy machine can
    // run a task later (M20.24).
    await waitFor(() => expect(scene.instances[0]?.edges.at(-1)).toEqual([5, 6, 8]));
  });

  it("offers bodies and faces alone on a geometry imported before its edges were kept", async () => {
    serve(shown);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    expect((filterTool("Edge") as HTMLButtonElement).disabled).toBe(true);
    expect((filterTool("Vertex") as HTMLButtonElement).disabled).toBe(true);
    expect(filterTool("Edge").getAttribute("title")).toMatch(/imported before edges could be picked. Upload the STEP file again/);
    expect((filterTool("Body") as HTMLButtonElement).disabled).toBe(false);
  });

  // Box select, invert and select other (M19.11b, ADR-200). What a box takes on a real camera is
  // tested in boxSelect.test.ts; here the stand-in reports a box and the viewer applies it.
  const boxTool = () => within(screen.getByRole("group", { name: "Selection tools" })).getByRole("button", { name: "Box" });

  it("turns box select on and off with b and its button, and leaves Ctrl+B to the body filter", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    expect(boxTool().getAttribute("aria-pressed")).toBe("false");
    expect(boxTool().getAttribute("title")).toBe("Drag a box to select (B)");
    expect(fireEvent.keyDown(window, { key: "b", code: "KeyB" })).toBe(false);
    expect(boxTool().getAttribute("aria-pressed")).toBe("true");
    expect(view?.boxSelect.at(-1)).toBe(true);
    expect(screen.getByText(/Drag to the right for the faces wholly inside, to the left for those it touches. Shift adds, Ctrl removes./)).toBeTruthy();
    fireEvent.click(boxTool());
    expect(view?.boxSelect.at(-1)).toBe(false);
    expect(screen.getByText(/Click a face to select it/)).toBeTruthy();
    // Ctrl+B is still Body; b in a field types a b.
    fireEvent.keyDown(window, { key: "b", code: "KeyB", ctrlKey: true });
    expect(pressed()).toEqual(["Body"]);
    expect(view?.boxSelect.at(-1)).toBe(false);
    expect(fireEvent.keyDown(screen.getByLabelText("A field"), { key: "b", code: "KeyB" })).toBe(true);
    expect(view?.boxSelect.at(-1)).toBe(false);
  });

  it("replaces the selection with what a box takes, adds with Shift and removes with Ctrl, in the filter in force", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    act(() => view?.events.onBox?.([7], "replace"));
    expect(view?.selections.at(-1)).toEqual([7]);
    act(() => view?.events.onBox?.([3], "add"));
    expect(view?.selections.at(-1)?.sort()).toEqual([3, 7]);
    act(() => view?.events.onBox?.([7, 9], "remove"));
    expect(view?.selections.at(-1)).toEqual([3]);
    // A click with Shift adds, where a plain click, or one with Ctrl, toggles.
    act(() => view?.events.onPick(3, "add"));
    expect(view?.selections.at(-1)).toEqual([3]);
    act(() => view?.events.onPick(3));
    expect(view?.selections.at(-1)).toEqual([]);
    // In the edge filter a box changes the edges' selection alone.
    fireEvent.keyDown(window, { key: "3", code: "Digit3" });
    act(() => view?.events.onBox?.([5, 6], "replace"));
    expect(view?.edgeSelections.at(-1)?.sort()).toEqual([5, 6]);
    expect(view?.selections.at(-1)).toEqual([]);
  });

  it("inverts the selection among what is shown, from the selection bar and the right click's menu", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    fireEvent.click(screen.getByRole("button", { name: "Invert" }));
    expect(view?.selections.at(-1)).toEqual([7]);
    fireEvent.keyDown(window, { key: "3", code: "Digit3" });
    act(() => view?.events.onPick(6));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [6] }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Invert selection" }));
    expect(view?.edgeSelections.at(-1)?.sort()).toEqual([5, 8]);
    expect(screen.queryByRole("menu", { name: "Selection" })).toBeNull();
  });

  it("lists what lies under the pointer, front first, for select other, and picks one behind the other", async () => {
    serve(routes);
    render(<Picking />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [3, 7] }));
    const menu = screen.getByRole("menu", { name: "Selection" });
    expect(menu.textContent).toContain("Faces under the pointer, front first:");
    const entries = within(menu).getAllByRole("menuitemcheckbox");
    expect(entries.map((entry) => entry.textContent)).toEqual([
      "Face 3, plane, 5000 mm², Base",
      "Face 7, cylinder, 5000 mm², Body 2",
    ]);
    expect(entries.map((entry) => entry.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    // Hovering an entry lights it on the model; choosing it adds it, as a click on it would.
    fireEvent.pointerEnter(entries[1] as HTMLElement);
    expect(view?.hovers.at(-1)).toBe(7);
    fireEvent.click(entries[1] as HTMLElement);
    expect(view?.selections.at(-1)?.sort()).toEqual([3, 7]);
    expect(screen.queryByRole("menu")).toBeNull();
    // Escape closes the menu before it clears the selection; nothing under the pointer is said so.
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [] }));
    expect(screen.getByRole("menu").textContent).toContain("No face under the pointer.");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(view?.selections.at(-1)?.sort()).toEqual([3, 7]);
    // A press elsewhere closes it too, and so does changing the filter.
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [3] }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [3] }));
    fireEvent.keyDown(window, { key: "1", code: "Digit1" });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

// Expand selection (M19.11c, ADR-201; M22.9, ADR-335). Which faces each way takes is tested in
// expand.test.ts on the same filleted block; here the viewer reads it, offers the commands and
// applies them.
describe("expand selection (M19.11c)", () => {
  const block = displayBytes(filletedBlockMesh());
  const blockTopology = {
    ...topology,
    bodies: [{ tag: 1, faces: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], volume: 0.000024 }],
    faces: [...FILLETED_BLOCK_FACES.values()].map((face) => ({
      tag: face.tag,
      type: face.tag >= 7 ? "cylinder" : "plane",
      gmshType: face.tag >= 7 ? "Cylinder" : "Plane",
      area: face.area,
      centroid: [0.02, 0.015, 0.01],
      bbox: [0, 0, 0, 0.04, 0.03, 0.02],
      bodies: [1],
      // Each fillet's radius, as the import through the engine records it (M20.2a, M20.10d).
      ...(face.radius !== undefined && { radius: face.radius }),
    })),
    edges: [{ tag: 1, length: 0.03, bbox: [0.005, 0, 0, 0.035, 0, 0], faces: [1, 3], points: [0.005, 0, 0, 0.035, 0, 0] }],
  };
  const routes = {
    "/api/geometries/g1/display": { status: 200, bytes: block },
    "/api/geometries/g1/topology": { status: 200, json: blockTopology },
  };
  const ready = {
    id: "m1",
    geometryId: "g1",
    size: { value: 5, unit: "mm" },
    order: 2,
    local: [],
    status: "ready",
    problem: null,
    nodeCount: 7108,
    elementCount: 4000,
    quality: null,
    edgesKept: true,
    createdAt: "2026-10-15T12:00:00.000Z",
  } as const;

  function Block({ mode = "advanced", meshed = false }: { mode?: "simple" | "advanced"; meshed?: boolean }) {
    const [faces, setFaces] = useState<ReadonlySet<number>>(new Set());
    const [edges, setEdges] = useState<ReadonlySet<number>>(new Set());
    const [filter, setFilter] = useState<SelectionFilter>("faces");
    return (
      <ModeContext.Provider value={mode}>
        <Viewer
          geometry={geometry({ faceCount: 10 })}
          mesh={meshed ? { ...ready, local: [] } : null}
          selection={faces}
          onSelectionChange={setFaces}
          filter={filter}
          onFilterChange={setFilter}
          edgeSelection={edges}
          onEdgeSelectionChange={setEdges}
          onSignedOut={() => {}}
        />
      </ModeContext.Provider>
    );
  }
  const sortedSelection = (view: Recorded | undefined) => [...(view?.selections.at(-1) ?? [])].sort((a, b) => a - b);
  const panel = () => screen.getByRole("region", { name: "Expand selection" });

  it("extends to the limits round the block, then adds the faces of the same area, from the Expand panel", async () => {
    serve(routes);
    render(<Block />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    expect(within(panel()).getByLabelText("Angle limit")).toHaveProperty("value", "20");
    expect(panel().textContent).toContain("Adds to the face selected. Hidden bodies are left out.");
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to limits" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]));
    expect(panel().textContent).toContain("Added 7 faces.");
    // From a fillet of radius 5 mm, the same area takes the other two of that radius.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(panel().textContent).toContain("Select a face first.");
    act(() => view?.events.onPick(7));
    fireEvent.click(within(panel()).getByRole("button", { name: "Same area" }));
    expect(sortedSelection(view)).toEqual([7, 9, 10]);
    expect(panel().textContent).toContain("Added 2 faces.");
    // Again, nothing is left to add; and a change of selection leaves the outcome unsaid.
    fireEvent.click(within(panel()).getByRole("button", { name: "Same area" }));
    expect(panel().textContent).toContain("No face to add: no other face shown has the area of a face selected.");
    act(() => view?.events.onPick(2));
    expect(panel().textContent).toContain("Adds to the 4 faces selected.");
  });

  it("adds the fillets of the same radius from the panel and the right click's menu (M20.10d)", async () => {
    serve(routes);
    render(<Block />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    // A flat face has no radius to compare with: the panel says so and adds nothing.
    act(() => view?.events.onPick(3));
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "Same fillet radius" }));
    expect(panel().textContent).toContain("No face selected has a radius");
    expect(sortedSelection(view)).toEqual([3]);
    // From the 5 mm fillet at (40, 0): the other two of 5 mm, not the 8 mm one.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    act(() => view?.events.onPick(7));
    fireEvent.click(within(panel()).getByRole("button", { name: "Same fillet radius" }));
    expect(sortedSelection(view)).toEqual([7, 9, 10]);
    expect(panel().textContent).toContain("Added 2 faces.");
    fireEvent.click(within(panel()).getByRole("button", { name: "Same fillet radius" }));
    expect(panel().textContent).toContain("No face to add: no other face shown has the radius of a face selected.");
    // The 8 mm fillet from the right click's menu: nothing else has its radius.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    act(() => view?.events.onPick(8));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [8] }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Expand to fillets of the same radius" }));
    expect(sortedSelection(view)).toEqual([8]);
    expect(panel().textContent).toContain("No face to add");
  });

  it("follows the angle limit typed, and refuses one that is not an angle from 0 to 90°", async () => {
    serve(routes);
    render(<Block />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    const limit = within(panel()).getByLabelText("Angle limit");
    // The fillets leave the sides at 11.25° as drawn: 10° stops short of them.
    fireEvent.change(limit, { target: { value: "10" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to limits" }));
    await vi.waitFor(() => expect(panel().textContent).toContain("No face to add: no face shown meets the selection within the angle limit."));
    expect(sortedSelection(view)).toEqual([3]);
    // At 10° no fillet meets its sides smoothly enough to be told as one.
    fireEvent.click(within(panel()).getByRole("button", { name: "Flood blends" }));
    await vi.waitFor(() => expect(panel().textContent).toContain("No fillet to add: no fillet shown is joined to the selection."));
    expect(sortedSelection(view)).toEqual([3]);
    fireEvent.change(limit, { target: { value: "95" } });
    expect(limit.getAttribute("aria-invalid")).toBe("true");
    expect(panel().textContent).toContain("Type an angle from 0 to 90°.");
    for (const name of ["Extend to adjacent", "Extend to limits", "Flood blends"]) {
      expect((within(panel()).getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    // The two that follow no angle stay.
    expect((within(panel()).getByRole("button", { name: "Same area" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(limit, { target: { value: "90" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to limits" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  });

  it("offers them on the right click's menu with a face selection, and not for edges", async () => {
    serve(routes);
    render(<Block />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    // With nothing selected there is nothing to expand.
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [3] }));
    expect(screen.queryByRole("menuitem", { name: "Extend to limits" })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    act(() => view?.events.onPick(8));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [8] }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Extend to limits" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]));
    expect(screen.queryByRole("menu")).toBeNull();
    // The panel opens to say what was added.
    expect(panel().textContent).toContain("Added 7 faces.");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    act(() => view?.events.onPick(1));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [1] }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Expand to faces of the same area" }));
    expect(sortedSelection(view)).toEqual([1, 2]);
    // Edges are not expanded.
    fireEvent.keyDown(window, { key: "3", code: "Digit3" });
    act(() => view?.events.onPick(1));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [1] }));
    expect(screen.getByRole("menuitem", { name: "Invert selection" })).toBeTruthy();
    for (const name of ["Extend to adjacent", "Extend to limits", "Flood blends"]) expect(screen.queryByRole("menuitem", { name })).toBeNull();
    expect(screen.queryByRole("button", { name: "Expand" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Expand selection" })).toBeNull();
  });

  it("is not offered in Simple mode, being an L2 command, and nor is Invert (M20.10d)", async () => {
    serve(routes);
    render(<Block mode="simple" />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    // SPEC 3.3 marks "Invert; Select other" L2: Simple mode shows L1 commands only (SPEC 0.6).
    expect(screen.queryByRole("button", { name: "Invert" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Expand" })).toBeNull();
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [3] }));
    for (const name of ["Extend to adjacent", "Extend to limits", "Flood blends"]) expect(screen.queryByRole("menuitem", { name })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Invert selection" })).toBeNull();
    expect(screen.getByRole("menuitemcheckbox", { name: /Face 3/ })).toBeTruthy();
  });

  it("offers Invert in Advanced mode, on the selection bar and the right click's menu (M20.10d)", async () => {
    serve(routes);
    render(<Block mode="advanced" />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    expect(screen.getByRole("button", { name: "Invert" })).toBeTruthy();
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [3] }));
    expect(screen.getByRole("menuitem", { name: "Invert selection" })).toBeTruthy();
  });

  it("reads where faces meet from the geometry's own display mesh while an analysis mesh is drawn", async () => {
    // The analysis mesh's surface is drawn coarser: here its two faces of the test fixture.
    const fetchMock = serve({ ...routes, "/api/meshes/m1/display": { status: 200, bytes: display } });
    render(<Block meshed />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    const geometryReads = () => fetchMock.mock.calls.filter(([url]) => String(url) === "/api/geometries/g1/display").length;
    expect(geometryReads()).toBe(0);
    act(() => view?.events.onPick(3));
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to limits" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]));
    expect(geometryReads()).toBe(1);
    // Read once for the geometry, which Extend to adjacent and Flood blends read too.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    act(() => view?.events.onPick(2));
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to limits" }));
    await vi.waitFor(() => expect(panel().textContent).toContain("No face to add"));
    fireEvent.click(within(panel()).getByRole("button", { name: "Flood blends" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([2, 7, 8, 9, 10]));
    expect(geometryReads()).toBe(1);
  });

  it("extends one step at a time and floods the fillets, from the panel and the right click's menu (M22.9)", async () => {
    serve(routes);
    render(<Block />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(3));
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    // One step: the fillets at side 3's ends; the next: the sides beyond them.
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to adjacent" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([3, 7, 10]));
    expect(panel().textContent).toContain("Added 2 faces.");
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to adjacent" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([3, 4, 6, 7, 10]));
    // From the top, which meets every fillet at a square edge: the four fillets, then nothing.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    act(() => view?.events.onPick(2));
    fireEvent.click(within(panel()).getByRole("button", { name: "Flood blends" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([2, 7, 8, 9, 10]));
    expect(panel().textContent).toContain("Added 4 faces.");
    fireEvent.click(within(panel()).getByRole("button", { name: "Flood blends" }));
    await vi.waitFor(() => expect(panel().textContent).toContain("No fillet to add: no fillet shown is joined to the selection."));
    // The same from the right click's menu, which opens the panel to say what was added.
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    act(() => view?.events.onPick(8));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [8] }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Extend to adjacent" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([4, 5, 8]));
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    act(() => view?.events.onPick(3));
    act(() => view?.events.onMenu?.({ x: 40, y: 50, under: [3] }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Flood blends" }));
    await vi.waitFor(() => expect(sortedSelection(view)).toEqual([3, 7, 10]));
    expect(panel().textContent).toContain("Added 2 faces.");
  });

  it("says a geometry that records no radius has no fillet to flood (M22.9)", async () => {
    const before = { ...blockTopology, faces: blockTopology.faces.map(({ radius: _, ...face }) => face) };
    serve({ ...routes, "/api/geometries/g1/topology": { status: 200, json: before } });
    render(<Block />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(2));
    fireEvent.click(screen.getByRole("button", { name: "Expand" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "Flood blends" }));
    await vi.waitFor(() =>
      expect(panel().textContent).toContain(
        "No face of this geometry has a radius, so no fillet can be told. A geometry imported before radii were recorded has none; upload it again.",
      ),
    );
    expect(sortedSelection(view)).toEqual([2]);
    // The ways that need no radius still work.
    fireEvent.click(within(panel()).getByRole("button", { name: "Extend to adjacent" }));
    await vi.waitFor(() => expect(panel().textContent).toContain("No face to add"));
  });
});

describe("hide, isolate, show all and the views (M19.11d)", () => {
  const parts = {
    ...topology,
    bodies: [
      { tag: 1, name: "Base", faces: [3], volume: 0.0001 },
      { tag: 2, faces: [7], volume: 0.00005 },
    ],
    faces: topology.faces.map((face) => ({ ...face, bodies: [face.tag === 3 ? 1 : 2] })),
    edges: [
      { tag: 5, length: 0.1, bbox: [0, 0, 0, 0.1, 0, 0], faces: [3], points: [0, 0, 0, 0.1, 0, 0] },
      { tag: 8, length: 0.0314, bbox: [0.04, 0.015, 0, 0.06, 0.035, 0], faces: [7], points: [0.06, 0.025, 0, 0.05, 0.035, 0, 0.04, 0.025, 0, 0.06, 0.025, 0] },
    ],
  };
  const routes = {
    "/api/geometries/g1/display": { status: 200, bytes: display },
    "/api/geometries/g1/topology": { status: 200, json: parts },
  };

  /** The viewer with every selection, the filter and its tools held as the app holds them. */
  function Picking({ tools }: { tools?: { current: ViewerTools | null } }) {
    const [faces, setFaces] = useState<ReadonlySet<number>>(new Set());
    const [edges, setEdges] = useState<ReadonlySet<number>>(new Set());
    const [bodies, setBodies] = useState<ReadonlySet<number>>(new Set());
    const [vertices, setVertices] = useState<ReadonlySet<number>>(new Set());
    const [filter, setFilter] = useState<SelectionFilter>("faces");
    return (
      <>
        <input aria-label="A field" />
        <span data-testid="faces">{[...faces].sort().join(",")}</span>
        <span data-testid="bodies">{[...bodies].sort().join(",")}</span>
        <Viewer
          geometry={geometry({ bodyCount: 2 })}
          selection={faces}
          onSelectionChange={setFaces}
          filter={filter}
          onFilterChange={setFilter}
          edgeSelection={edges}
          onEdgeSelectionChange={setEdges}
          bodySelection={bodies}
          onBodySelectionChange={setBodies}
          vertexSelection={vertices}
          onVertexSelectionChange={setVertices}
          simulationId="s1"
          tools={tools}
          onSignedOut={() => {}}
        />
      </>
    );
  }
  const key = (key: string, extra: Record<string, unknown> = {}) => fireEvent.keyDown(window, { key, ...extra });
  const start = async (tools?: { current: ViewerTools | null }) => {
    serve(routes);
    render(<Picking tools={tools} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    if (view === undefined) throw new Error("No scene.");
    return view;
  };

  it("fits the model with a, F7 and F, in place of the browser's own use of F7", async () => {
    const view = await start();
    expect(key("a", { code: "KeyA" })).toBe(false);
    expect(view.fits).toBe(1);
    expect(key("F7", { code: "F7" })).toBe(false);
    expect(view.fits).toBe(2);
    key("f", { code: "KeyF" });
    expect(view.fits).toBe(3);
    // Ctrl+A is select all and Ctrl+F the face filter, not a fit; nothing fires in a field.
    key("a", { code: "KeyA", ctrlKey: true });
    key("f", { code: "KeyF", ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText("A field"), { key: "a", code: "KeyA" });
    expect(view.fits).toBe(3);
    expect(screen.getByRole("button", { name: /Reset view/ }).getAttribute("title")).toContain("A, F7 or a double click");
  });

  it("looks from the cube's sides with the number pad, 0 for the isometric view", async () => {
    const view = await start();
    for (const [digit, from] of [
      ["1", [0, 0, 1]],
      ["3", [1, 0, 0]],
      ["7", [-1, 0, 0]],
      ["9", [0, 0, -1]],
      ["2", [0, -1, 0]],
      ["8", [0, 1, 0]],
    ] as const) {
      const before = view.resets.length;
      expect(key(digit, { code: `Numpad${digit}` })).toBe(false);
      expect(view.resets.slice(before)).toEqual([from]);
    }
    key("Insert", { code: "Numpad0" });
    expect(view.resets.at(-1)).toBeUndefined();
    // The cube's faces give the same views and name their keys.
    const front = screen.getByRole("button", { name: "Front view" });
    expect(front.getAttribute("title")).toBe("Look from the front (Numpad 1)");
    fireEvent.click(screen.getByRole("button", { name: "Back view" }));
    expect(view.resets.at(-1)).toEqual([0, 0, -1]);
    expect(screen.getByRole("button", { name: "Isometric view" }).getAttribute("title")).toBe("Isometric view (Numpad 0)");
  });

  it("moves through the render modes with F6, in the Display style list's order", async () => {
    const view = await start();
    expect(view.styles.at(-1)).toBe("shadedEdges");
    for (const style of ["shaded", "transparent", "hiddenLines", "shadedEdges"]) {
      expect(key("F6", { code: "F6" })).toBe(false);
      expect(view.styles.at(-1)).toBe(style);
    }
    key("F6", { code: "F6" });
    fireEvent.click(screen.getByRole("button", { name: /^Style/ }));
    expect((screen.getByRole("radio", { name: "Shaded" }) as HTMLInputElement).checked).toBe(true);
  });

  it("hides the bodies of what is selected with F9, isolates them with Ctrl+F9 and shows all with Shift+F9", async () => {
    const view = await start();
    act(() => view.events.onPick(3));
    expect(key("F9", { code: "F9" })).toBe(false);
    expect(view.hiddenFaces.at(-1)).toEqual([3]);
    expect(screen.getByText(/1 body hidden\. Still meshed and solved\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bodies (1 of 2)" })).toBeTruthy();
    // The face stays selected: hiding never changes a selection, which a setup item may own.
    expect(screen.getByTestId("faces").textContent).toBe("3");
    expect(key("F9", { code: "F9", shiftKey: true })).toBe(false);
    expect(view.hiddenFaces.at(-1)).toEqual([]);
    expect(screen.queryByText(/hidden\. Still meshed/)).toBeNull();
    // Ctrl+F9 with face 7 selected shows its body alone, and says so when it already is.
    key("Escape");
    act(() => view.events.onPick(7));
    expect(key("F9", { code: "F9", ctrlKey: true })).toBe(false);
    expect(view.hiddenFaces.at(-1)).toEqual([3]);
    key("F9", { code: "F9", ctrlKey: true });
    expect(screen.getByText("Only those bodies are shown already.")).toBeTruthy();
    // With nothing selected, hiding says what to do.
    key("Escape");
    key("F9", { code: "F9" });
    expect(screen.getByText("Select something first: hiding works on what is selected.")).toBeTruthy();
    expect(view.hiddenFaces.at(-1)).toEqual([3]);
  });

  it("hides the bodies of edges and vertices with F9, and never the last body shown", async () => {
    const view = await start();
    key("e", { code: "KeyE", ctrlKey: true });
    act(() => view.events.onPick(8));
    key("F9", { code: "F9" });
    expect(view.hiddenFaces.at(-1)).toEqual([7]);
    act(() => view.events.onPick(5));
    key("F9", { code: "F9" });
    expect(view.hiddenFaces.at(-1)).toEqual([7]);
    expect(screen.getByText(/The last bodies shown cannot all be hidden/)).toBeTruthy();
    // `h` hides no edge on its own and says how to hide its body.
    key("h", { code: "KeyH" });
    expect(screen.getByText("Edges and vertices are not hidden on their own. F9 hides their bodies.")).toBeTruthy();
  });

  it("hides the faces selected with F8 and h, and shows them with Shift+F8", async () => {
    const view = await start();
    act(() => view.events.onPick(7));
    expect(key("F8", { code: "F8" })).toBe(false);
    expect(view.hiddenFaces.at(-1)).toEqual([7]);
    expect(screen.getByText(/^ ?1 face hidden\. Still meshed and solved\./)).toBeTruthy();
    // Bodies stay as they were: the list counts both shown.
    expect(screen.getByRole("button", { name: "Bodies" })).toBeTruthy();
    key("F8", { code: "F8", shiftKey: true });
    expect(view.hiddenFaces.at(-1)).toEqual([]);
    expect(key("h", { code: "KeyH" })).toBe(false);
    expect(view.hiddenFaces.at(-1)).toEqual([7]);
    // The last face shown cannot be hidden.
    act(() => view.events.onPick(3));
    key("F8", { code: "F8" });
    expect(view.hiddenFaces.at(-1)).toEqual([7]);
    expect(screen.getByText(/The faces shown cannot all be hidden/)).toBeTruthy();
    // With bodies picked, F8 says to pick faces and `h` hides the bodies.
    key("b", { code: "KeyB", ctrlKey: true });
    act(() => view.events.onPick(1));
    key("F8", { code: "F8" });
    expect(screen.getByText(/F8 hides faces: pick them with the Face filter/)).toBeTruthy();
    expect(view.hiddenFaces.at(-1)).toEqual([7]);
    key("h", { code: "KeyH" });
    expect(view.hiddenFaces.at(-1)).toEqual([3, 7]);
    expect(screen.getByText(/1 body and 1 face hidden/)).toBeTruthy();
  });

  it("shows every hidden body and face from the line that counts them and from the Tools tab's Show all", async () => {
    const tools: { current: ViewerTools | null } = { current: null };
    const view = await start(tools);
    act(() => view.events.onPick(7));
    key("F8", { code: "F8" });
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(view.hiddenFaces.at(-1)).toEqual([]);
    key("F8", { code: "F8" });
    expect(view.hiddenFaces.at(-1)).toEqual([7]);
    act(() => tools.current?.showAll());
    expect(view.hiddenFaces.at(-1)).toEqual([]);
    // Named views opens the saved views.
    serve({ ...routes, "/api/simulations/s1/views": { status: 200, json: { views: [] } } });
    act(() => tools.current?.views?.());
    expect(await screen.findByText(/No saved views yet/)).toBeTruthy();
  });

  it("keeps faces hidden while the drawing moves between the geometry and its mesh, and drops them for another geometry", async () => {
    serve({
      ...routes,
      "/api/meshes/m1/display": { status: 200, bytes: display },
      "/api/geometries/g2/display": { status: 200, bytes: display },
      "/api/geometries/g2/topology": { status: 200, json: parts },
    });
    const mesh = { id: "m1", geometryId: "g1", size: { value: 5, unit: "mm" }, order: 2, local: [], status: "ready", problem: null, nodeCount: 7108, elementCount: 4000, quality: null, edgesKept: true, createdAt: "2026-10-15T12:00:00.000Z" } as const;
    function Drawn({ id, meshed }: { id: string; meshed: boolean }) {
      const [faces, setFaces] = useState<ReadonlySet<number>>(new Set());
      return (
        <Viewer
          geometry={geometry({ id, bodyCount: 2 })}
          mesh={meshed ? { ...mesh, local: [] } : null}
          selection={faces}
          onSelectionChange={setFaces}
          onSignedOut={() => {}}
        />
      );
    }
    const { rerender } = render(<Drawn id="g1" meshed={false} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    act(() => view?.events.onPick(7));
    key("F8", { code: "F8" });
    expect(view?.hiddenFaces.at(-1)).toEqual([7]);
    rerender(<Drawn id="g1" meshed />);
    await screen.findByText(/^Mesh: /);
    // The mesh's faces reach the scene in an effect, which may run a task after the line above
    // is drawn (the cause M20.24 found in other tests): wait for it, as the next step does.
    await vi.waitFor(() => expect(view?.hiddenFaces.at(-1)).toEqual([7]));
    rerender(<Drawn id="g2" meshed={false} />);
    await vi.waitFor(() => expect(view?.hiddenFaces.at(-1)).toEqual([]));
  });
});

describe("Measure, Mass properties and the body list (M20.10e)", () => {
  // The plate 100 x 60 x 10 mm (body 1, faces 1 to 6) with a 20 mm block on it at x 0..20,
  // y 0..20, z 10..30 (body 2, faces 7 to 12), as in test/massProperties.test.ts.
  const patches = [...boxPatches([0, 0, 0], [100, 60, 10], 1), ...boxPatches([0, 0, 10], [20, 20, 30], 7)];
  const boxes = boxesOf(patches);
  const AREAS = [600, 600, 1000, 1000, 6000, 6000, 400, 400, 400, 400, 400, 400];
  const parts = {
    ...topology,
    bodies: [
      { tag: 1, name: "Plate", faces: [1, 2, 3, 4, 5, 6], volume: 6e-5, fingerprint: { centre: [0.05, 0.03, 0.005], size: 6e-5, type: "solid", neighbours: [2] } },
      { tag: 2, name: "Block", faces: [7, 8, 9, 10, 11, 12], volume: 8e-6 },
    ],
    faces: AREAS.map((area, k) => ({
      tag: k + 1,
      type: "plane",
      gmshType: "Plane",
      area: area * 1e-6,
      centroid: [0, 0, 0],
      bbox: boxes.get(k + 1),
      bodies: [k < 6 ? 1 : 2],
    })),
    edges: [{ tag: 1, length: 0.1, bbox: [0, 0, 0.01, 0.1, 0, 0.01], faces: [3, 6], points: [0, 0, 0.01, 0.1, 0, 0.01] }],
  };
  const routes = {
    "/api/geometries/g1/display": { status: 200, bytes: displayBytes(meshOfPatches(patches)) },
    "/api/geometries/g1/topology": { status: 200, json: parts },
  };
  const bodies = {
    labels: new Map([
      [1, "Base plate"],
      [2, "Block"],
    ]),
    colours: new Map([[1, "#1c7ed6"]]),
    densities: new Map<number, number | null>([
      [1, 7850],
      [2, null],
    ]),
  };

  function Inspect({ tools, given = bodies }: { tools: { current: ViewerTools | null }; given?: typeof bodies | null }) {
    const [faces, setFaces] = useState<ReadonlySet<number>>(new Set());
    const [edges, setEdges] = useState<ReadonlySet<number>>(new Set());
    const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
    const [filter, setFilter] = useState<SelectionFilter>("faces");
    return (
      <Viewer
        geometry={geometry({ bodyCount: 2, faceCount: 12 })}
        selection={faces}
        onSelectionChange={setFaces}
        filter={filter}
        onFilterChange={setFilter}
        edgeSelection={edges}
        onEdgeSelectionChange={setEdges}
        bodySelection={picked}
        onBodySelectionChange={setPicked}
        tools={tools}
        bodies={given}
        onSignedOut={() => {}}
      />
    );
  }
  const start = async (given: typeof bodies | null = bodies) => {
    serve(routes);
    const tools: { current: ViewerTools | null } = { current: null };
    render(<Inspect tools={tools} given={given} />);
    await screen.findByText(/Click a face/);
    const view = scene.instances[0];
    if (view === undefined) throw new Error("No scene.");
    // The text shows with the render that holds the model, but that render's effects (the bodies'
    // colours among them) can run a task later on a busy machine (M20.24): a test reads the scene
    // only once they have.
    await waitFor(() => expect(view.faceColours).not.toHaveLength(0));
    return { view, tools };
  };
  const measured = () => screen.getByRole("region", { name: "Measure" });
  const facts = (region: HTMLElement) =>
    // The rows the panel reads out; the row that chooses whose mass properties are shown is not one of them.
    rowLines(region).filter((line) => !line.startsWith("Mass properties of: "));

  it("measures one face, then the distance and angle between two, with a line between them", async () => {
    const { view, tools } = await start();
    act(() => tools.current?.measure());
    expect(measured().textContent).toContain("Pick a face for its size, or two faces");
    act(() => view.events.onPick(6));
    expect(facts(measured())).toEqual(["Face: Face 6", "Area: 6000 mm²"]);
    expect(view.measureLines.at(-1)).toBeNull();
    // The plate's bottom (z = 0) and the block's top (z = 30): 30 mm apart, parallel.
    act(() => view.events.onPick(6));
    act(() => view.events.onPick(5));
    act(() => view.events.onPick(12));
    expect(facts(measured())).toEqual([
      "Between: Face 5 and Face 12",
      "Least distance: 30 mm",
      "dx, dy, dz: 0, 0, 30 mm",
      "Angle: 0°",
    ]);
    // Two flat faces are drawn as they are.
    expect(measured().textContent).toContain("Measured between flat faces, straight edges or points, which are drawn exactly.");
    const line = view.measureLines.at(-1);
    expect(line?.[1][2]).toBeCloseTo(0.03, 6);
    expect(line?.[0][2]).toBeCloseTo(0, 6);
    // A third pick is one too many.
    act(() => view.events.onPick(2));
    expect(measured().textContent).toContain("3 faces are picked");
    expect(view.measureLines.at(-1)).toBeNull();
    // Closing takes the line away; so does the ribbon's Measure a second time.
    act(() => tools.current?.measure());
    expect(screen.queryByRole("region", { name: "Measure" })).toBeNull();
  });

  it("gives the angle between faces that meet, and measures bodies by their names", async () => {
    const { view, tools } = await start();
    act(() => tools.current?.measure());
    act(() => view.events.onPick(2));
    act(() => view.events.onPick(6));
    expect(facts(measured())).toContain("Angle: 90°");
    expect(facts(measured())).toContain("Least distance: 0 mm");
    fireEvent.click(screen.getByRole("button", { name: /^Body/ }));
    act(() => view.events.onPick(1));
    act(() => view.events.onPick(2));
    expect(facts(measured())).toEqual([
      "Between: Base plate and Block",
      "Least distance: 0 mm",
      "dx, dy, dz: 0, 0, 0 mm",
      "Angle: No angle between bodies.",
    ]);
  });

  it("gives the mass properties of all bodies and of each, and says which body has no density", async () => {
    const { tools } = await start();
    act(() => tools.current?.mass());
    const panel = screen.getByRole("region", { name: "Mass properties" });
    // Without the block's density there is no total mass; the centre is of the volume:
    // x = (60 000 x 50 + 8000 x 10) / 68 000 = 45.29 mm and so on.
    expect(facts(panel)).toEqual([
      "Volume: 68000 mm³",
      "Mass: Needs a density for every body",
      "Centre of volume: 45.29, 27.65, 6.765 mm",
      "Box: 100 × 60 × 30 mm",
    ]);
    expect(panel.textContent).toContain("Block has no density yet");
    fireEvent.change(within(panel).getByRole("combobox", { name: "Mass properties of" }), { target: { value: "1" } });
    // The plate, steel: 0.471 kg; Ixx = 0.471 (60² + 10²) / 12 = 145.2 kg·mm², and so on.
    expect(facts(panel)).toEqual([
      "Volume: 60000 mm³",
      "Mass: 0.471 kg",
      "Centre of mass: 50, 30, 5 mm",
      "Box: 100 × 60 × 10 mm",
      "Ixx, Iyy, Izz: 145.2 kg·mm², 396.4 kg·mm², 533.8 kg·mm²",
      // A box along the axes has no products of inertia; the sums' rounding is shown as 0.
      "Pxy, Pyz, Pzx: 0 kg·mm², 0 kg·mm², 0 kg·mm²",
    ]);
    expect(panel.textContent).toContain("Every face is flat, so they are worked out exactly from the drawn surface.");
  });

  it("colours the bodies as the setup says, and isolates one from the Bodies list", async () => {
    const { view } = await start();
    // Faces 1 to 6 are the plate's, which is blue; the block keeps the viewer's grey.
    expect([...(view.faceColours.at(-1) ?? new Map()).entries()]).toEqual([1, 2, 3, 4, 5, 6].map((tag) => [tag, "#1c7ed6"]));
    fireEvent.click(screen.getByRole("button", { name: /^Bodies/ }));
    const list = screen.getByRole("region", { name: "Bodies" });
    expect(within(list).getByText("Base plate")).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: "Show Base plate alone" }));
    expect(view.hiddenFaces.at(-1)).toEqual([7, 8, 9, 10, 11, 12]);
    expect((within(list).getByRole("button", { name: "Show Base plate alone" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(list).getByRole("button", { name: "Show all" }));
    expect(view.hiddenFaces.at(-1)).toEqual([]);
  });

  it("isolates bodies for the setup's body panel through its tools", async () => {
    const { view, tools } = await start();
    act(() => tools.current?.isolate([2]));
    expect(view.hiddenFaces.at(-1)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("what the facets of curved faces do to Measure and Mass properties (ADR-222)", () => {
  it("says how far a distance can be off, from the facets' sag", () => {
    const units = { length: (metres: number) => `${short(metres / 1e-3)} mm` } as SizeUnits;
    // V-01's wall drawn in 18 facets a turn: (40 + 60)(1 - cos 10°) = 1.519 mm on 19.09 mm.
    expect(facetNote(0.0015192, 0.019088, units)).toBe(
      "Measured on the drawn surface, whose facets lie up to 1.519 mm from the curved true surface here: the distance can be off by up to that (7.959% of it).",
    );
    expect(facetNote(0, 0.03, units)).toBe("Measured between flat faces, straight edges or points, which are drawn exactly.");
  });

  it("says how low the moments can be, from the facets' turn", () => {
    // 18 facets a turn: 20°, (1 - cos 20°) / 3 = 2.01%.
    expect(momentNote((2 * Math.PI) / 18)).toBe(
      "They are worked out on the drawn surface, scaled to the exact volume: its curved faces are drawn in facets turning up to 20°, so the moments can come out up to about 2.01% low, and a product of inertia that symmetry makes 0 can show a small value.",
    );
    expect(momentNote(0)).toBe("Every face is flat, so they are worked out exactly from the drawn surface.");
  });
});

describe("the mesh's quality view (M20.9c)", () => {
  const routes = {
    "/api/geometries/g1/display": { status: 200, bytes: display },
    "/api/geometries/g1/topology": { status: 200, json: topology },
    "/api/meshes/m1/display": { status: 200, bytes: display },
  };
  const ready = {
    id: "m1",
    geometryId: "g1",
    size: { value: 5, unit: "mm" },
    order: 2,
    local: [],
    status: "ready",
    problem: null,
    nodeCount: 125,
    elementCount: 48,
    quality: null,
    edgesKept: true,
    createdAt: "2026-10-15T12:00:00.000Z",
  } as const;
  // A cube of 48 tetrahedra, element 5 outside a limit that blocks a run and element 6 outside a warning limit.
  const volume = parseVolumeMesh(boxMesh(2, 2, true));
  const rows = new Uint16Array(48);
  rows[5] = 1;
  rows[6] = 1 << 4;
  const quality = { count: 48, rows, values: new Map([["jacobian" as const, new Float32Array(48).fill(1)]]) };

  function Quality({ view, onChange = () => {}, tools }: { view: QualityView; onChange?: (next: QualityView | null) => void; tools?: { current: ViewerTools | null } }) {
    return (
      <Viewer
        geometry={geometry()}
        mesh={{ ...ready, local: [] }}
        selection={new Set()}
        onSelectionChange={() => {}}
        onSignedOut={() => {}}
        tools={tools}
        quality={{ meshId: "m1", view, files: { kind: "ready", mesh: volume, quality }, summary: null, onChange }}
      />
    );
  }

  /** The elements drawn. The viewer sends them to the scene in an effect of the render that writes
   * the panel's line, and React may run that effect a task after the page changes: a test that
   * read the scene right after the line found nothing drawn yet when the machine stalled for a
   * millisecond in between (M20.31, as ADR-247 item 2). So wait for the drawing itself. */
  async function drawn(): Promise<Overlay> {
    return vi.waitFor(() => {
      const overlay = scene.instances[0]?.overlays.at(-1)?.[0];
      if (overlay?.whole !== true) throw new Error("The viewer has not drawn the elements yet.");
      return overlay;
    });
  }

  it("draws every element by the quality limits, whole and in the gate's colours, over the mesh", async () => {
    serve(routes);
    render(<Quality view={QUALITY_VIEW} />);
    const panel = await screen.findByRole("region", { name: "Mesh quality view" });
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("Shows 48 elements."));
    const overlay = await drawn();
    expect(overlay?.palette).toEqual(GATE_PALETTE);
    // The cube's outside: element 5 is red on its faces there, element 6 orange.
    expect(new Set(overlay?.coordinates)).toEqual(new Set([0, 0.5, 1]));
    expect(within(panel).getByRole("list", { name: "Colours" }).textContent).toContain("Outside a limit that blocks a run");
  });

  it("shows a view's elements only, and every element again from the panel", async () => {
    serve(routes);
    const onChange = vi.fn();
    render(<Quality view={{ ...QUALITY_VIEW, show: { label: "Failed elements", elements: [5] } }} onChange={onChange} />);
    const panel = await screen.findByRole("region", { name: "Mesh quality view" });
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("Failed elements: shows 1 of 1 element."));
    expect(new Set((await drawn()).coordinates)).toEqual(new Set([1]));
    // The view frames the element shown, which is far smaller than the cube.
    const { centre, radius } = elementSphere(volume, 5);
    await vi.waitFor(() => expect(scene.looks.at(-1)).toEqual([...centre, expect.closeTo(radius * Math.sqrt(3), 6)]));
    fireEvent.click(within(panel).getByRole("button", { name: "Show every element" }));
    expect(onChange).toHaveBeenCalledWith({ ...QUALITY_VIEW, show: null });
    fireEvent.click(within(panel).getByRole("button", { name: "Close the mesh quality view" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("cuts the mesh into whole elements with no cap, and points the view at an element located", async () => {
    serve(routes);
    const tools: { current: ViewerTools | null } = { current: null };
    const { rerender } = render(<Quality view={QUALITY_VIEW} tools={tools} />);
    const panel = await screen.findByRole("region", { name: "Mesh quality view" });
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("Shows 48 elements."));
    act(() => tools.current?.cut());
    // The plane across x at the middle: the elements whose middles lie on the near side.
    await vi.waitFor(() => expect(within(panel).getByRole("status").textContent).toBe("Shows 24 elements."));
    // The plane is sent by an effect of the render that wrote the line above, as the elements are.
    await vi.waitFor(() => expect(scene.instances[0]?.cuts.at(-1)?.cap).toBe(false));
    expect(screen.getByRole("region", { name: "Cut plane" }).textContent).toContain("Shows whole elements on the near side of the plane.");
    scene.looks.length = 0;
    rerender(<Quality view={{ ...QUALITY_VIEW, locate: { element: 0, n: 1 } }} tools={tools} />);
    await vi.waitFor(() => expect(scene.looks).toHaveLength(1));
    expect(scene.looks[0]?.[3]).toBeGreaterThan(0);
  });

  it("is not drawn over another mesh, nor while the quality view is off", async () => {
    serve(routes);
    render(
      <Viewer
        geometry={geometry()}
        mesh={{ ...ready, local: [] }}
        selection={new Set()}
        onSelectionChange={() => {}}
        onSignedOut={() => {}}
        quality={{ meshId: "m2", view: QUALITY_VIEW, files: { kind: "ready", mesh: volume, quality }, summary: null, onChange: () => {} }}
      />,
    );
    await vi.waitFor(() => expect(scene.instances[0]?.meshes.length).toBeGreaterThan(0));
    expect(screen.queryByRole("region", { name: "Mesh quality view" })).toBeNull();
    expect(scene.instances[0]?.overlays.every((drawn) => drawn.length === 0)).toBe(true);
  });
});

describe("the model view's tools, legend and hints (M25.7b, ADR-348 item 11, ADR-359)", () => {
  /** What the legend reads: the text a sighted person sees, without what is kept for a screen reader. */
  const seen = (element: Element) => {
    const copy = element.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll(".ui-vh")) hidden.remove();
    return copy.textContent ?? "";
  };

  it("draws the tools as icons, each named for a screen reader and in its tooltip", async () => {
    serve(results);
    render(<ResultHarness quantity="vonMises" deformation="auto" />);
    await screen.findByLabelText("Legend");
    const strip = screen.getByRole("toolbar", { name: "View tools" });
    const tools = { "Reset view": "button", Style: "button", "Cut plane": "checkbox", Probe: "checkbox", "Min and max": "checkbox" } as const;
    for (const [name, role] of Object.entries(tools)) {
      const tool = within(strip).getByRole(role, { name });
      const holder = tool.closest(".tool");
      // The name is not drawn; the tooltip leads with it.
      expect(holder?.querySelector(".tool-label")?.textContent).toBe(name);
      expect(holder?.getAttribute("title")).toMatch(new RegExp(`^${name}: `));
      expect(holder?.querySelector("svg")).not.toBeNull();
    }
  });

  it("keeps the words nodal average, a warning and the shape in view, and the other notes behind the ? mark", () => {
    const contour = {
      edges: [0, 1, 2],
      colours: ["#0000ff", "#ff0000"],
      continuous: false,
      smallestRed: false,
      label: "Von Mises stress",
      unit: "MPa",
      kind: "pressure",
      about: [
        NODAL_NOTE,
        "Largest in the model: 200 MPa at the integration points, 240 MPa at the nodes (+20.0 %)",
        "Warning: more than 10 % apart; refine the mesh where the stress peaks",
        "Log scale",
      ],
      cap: null,
      capWhat: "Factors",
      fixed: null,
      whole: null,
      cut: null,
      span: { min: 0, max: 2e6 },
      drawn: { min: 0, max: 2e6 },
      deformable: true,
      scale: 100,
      modeShape: false,
      exaggeration: 1,
    } as unknown as Contour;
    expect(legendNotesOf(contour)).toEqual({
      inView: ["Warning: more than 10 % apart; refine the mesh where the stress peaks"],
      behind: [
        NODAL_NOTE,
        "Largest in the model: 200 MPa at the integration points, 240 MPa at the nodes (+20.0 %)",
        "Log scale",
      ],
      nodal: true,
      shape: "Deformed shape, scale ×100",
    });
    // The safety factor tool's notes qualify what is drawn (SPEC 11.5): both stay in view.
    const safety = {
      ...contour,
      deformable: false,
      about: ["Reference only: worked out in the browser from the nodal stresses", BRITTLE_WARNING],
    } as unknown as Contour;
    expect(legendNotesOf(safety)).toEqual({
      inView: ["Reference only: worked out in the browser from the nodal stresses", BRITTLE_WARNING],
      behind: [],
      nodal: false,
      shape: null,
    });
  });

  it("shows the legend's title, unit and bands, and every note still reaches a screen reader", async () => {
    serve(results);
    render(<ResultHarness quantity="vonMises" deformation="auto" />);
    const legend = await screen.findByLabelText("Legend");
    // Read whole, as a screen reader does, the title is as before.
    expect(legend.querySelector(".viewer-legend-title")?.textContent).toBe("Von Mises stress (MPa)");
    expect(legend.querySelector(".viewer-legend-unit")?.textContent).toBe("MPa");
    expect(within(legend).getByRole("list", { name: "Legend values" }).querySelectorAll("li")).toHaveLength(9);
    // In view: the words nodal average and the shape; the note itself behind the ? mark.
    expect(seen(legend)).toContain("Nodal average");
    expect(seen(legend)).toContain("Deformed shape, scale ×5");
    expect(seen(legend)).not.toContain(NODAL_NOTE);
    expect(legend.textContent).toContain(NODAL_NOTE);
    fireEvent.click(within(legend).getByRole("button", { name: "Help on the legend" }));
    expect(screen.getByRole("dialog", { name: "Help on the legend" }).textContent).toContain(NODAL_NOTE);
  });

  it("shows the selection's hint until something is selected once, then keeps it for a screen reader only", async () => {
    serve(shown);
    const first = render(<Harness view={geometry()} />);
    const hint = await screen.findByText(/Click a face to select it/);
    expect(hint.classList.contains("viewer-hint-seen")).toBe(false);
    act(() => scene.instances[0]?.events.onPick(3));
    expect(JSON.parse(window.localStorage.getItem(HINTS_KEY) ?? "[]")).toEqual(["select-face"]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByText(/Click a face to select it/).classList.contains("viewer-hint-seen")).toBe(true);
    // In a later visit too; the words are still there to be read.
    first.unmount();
    render(<Harness view={geometry()} />);
    expect((await screen.findByText(/Click a face to select it/)).classList.contains("viewer-hint-seen")).toBe(true);
  });

  it("shows the Probe tool's hint until a probe has been placed once", async () => {
    serve(results);
    render(<ResultHarness quantity="vonMises" deformation="auto" />);
    await screen.findByLabelText("Legend");
    const view = scene.instances[0];
    const tool = () => screen.getByLabelText("Probe") as HTMLInputElement;
    fireEvent.click(tool());
    const hint = () => screen.getByText("Click the model to probe the value at the nearest node.");
    expect(hint().classList.contains("viewer-hint-seen")).toBe(false);
    act(() => view?.events.onProbe?.(4));
    fireEvent.click(screen.getByRole("button", { name: "Clear probes" }));
    expect(hint().classList.contains("viewer-hint-seen")).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(HINTS_KEY) ?? "[]")).toEqual(["probe"]);
  });
});
