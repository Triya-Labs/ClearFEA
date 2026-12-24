// SPDX-License-Identifier: AGPL-3.0-or-later
// The 3D viewer (M1.3): loads the geometry's display mesh and topology, draws them with
// ModelView, shows the face under the pointer and keeps the face selection. Left-drag
// orbits, right-drag pans, the wheel zooms, a click adds or removes a face, Escape clears.
// Given a ready analysis mesh (M1.6), it draws that mesh's surface with its element edges
// instead, with the element and node counts; faces stay pickable. Given a succeeded run (M1.9),
// it draws the run's mesh surface coloured in bands of one result quantity, optionally on the
// deformed shape, with a legend; faces are then not picked. While a local mesh size on edges is
// open (M2.8), it draws the geometry's edges and a click adds or removes an edge instead. On
// results (M3.3) it marks the smallest and largest value of the quantity shown, and a click
// adds a probe at the nearest surface node, listed with its value and position, while the Probe
// tool is on (M25.1, ADR-348 item 3: off until chosen, turned off by a second press or Escape). A cut plane
// (M3.4, ADR-053) across x, y or z hides the model on one side and colours the section the
// plane makes through the run's volume mesh, from the run's values at every node. Bodies can
// be hidden in every mode (M3.6, ADR-055), and the camera, hidden bodies and the result display
// can be saved as named views of the simulation and brought back. A steady-state thermal run
// (M5.1) has no displacement: its temperatures are drawn on the undeformed shape. A modal run
// (M6.2, ADR-071) shows the shape of one mode, coloured by its relative displacement and drawn
// deformed with its largest displacement at a tenth of the model's size, and can swing it.
// Through a share link (M8.7, ADR-083) it draws a run's results read-only, with the run's files
// read through the link instead of the owner's routes. Since the UI redesign (ADR-094) the
// controls float over the model: a view cube and axis triad, a toolbar with display styles, and
// a cut plane that sections the geometry and mesh too (filled with a cap) as well as results.
// The selection filter (M19.11a, ADR-199) on the toolbar, Ctrl+B, Ctrl+F, Ctrl+E, Ctrl+P or the
// keys 1 to 4 say whether a click picks bodies, faces, edges or vertices, among what the open
// panel takes; Ctrl+A selects all that is shown of the filter and I lists what is selected.
// Box select (M19.11b, ADR-200), on the toolbar or `b`, makes a left drag draw a box: left to
// right takes what is wholly inside, right to left what it touches; Shift adds, Ctrl removes. A
// click toggles, with Ctrl too, and with Shift only adds (M22.37, ADR-422). A right click offers
// Invert selection (in Advanced mode only, an L2 command of SPEC 3.3; M20.10d) and Select other,
// which lists what lies under the pointer front to back, so a face behind another can be picked.
// Expand selection (M19.11c, ADR-201), on the selection bar and the right click's menu in
// Advanced mode, adds to the faces selected, under SPEC 3.3's names (M22.9, ADR-335), the faces
// that meet them within an angle limit, one step (Extend to adjacent) or until none is left
// (Extend to limits), the fillets joined to them and to each other (Flood blends), the faces of
// the same area, or (M20.10d) the faces of the same fillet radius.
// The viewer's own keys (M19.11d, ADR-202; commands/view.ts): `a`, F7 or a double click on the
// background fit the model, the number pad's keys give the view cube's views, `h` hides what is
// selected, F9, Ctrl+F9 and Shift+F9 hide, isolate and show bodies, F8 and Shift+F8 hide and show
// faces, and F6 moves to the next render mode. What is hidden stays hidden across the workspaces,
// and is still meshed and solved: hiding never changes the setup or a selection.
// A body may be drawn see-through on its own (M22.8, ADR-331), from its row of the Bodies list,
// whatever the render mode the rest is drawn in; like hiding it is kept across the workspaces,
// is never stored with the setup, and changes nothing that is meshed, solved or picked.
// A path plot (M21.5, ADR-285) samples the quantity shown along a path of points typed, picked
// on the model or its section, or taken from the probes, inside the run's volume mesh, and draws
// the path over the model with a graph of the values along it. An XY plot (M21.5, ADR-319) draws
// the value at a probe, a statistic over a face or a support's reaction against the run's result
// sets or modes, reading each set's values on the surface as the set's own view does.

import type {
  Axes,
  ClassificationLine,
  CoordinateSystem,
  Deformation as DeformationName,
  GeometryStatus,
  GeometryView,
  MeshView,
  MeshQuality,
  ResultComponents,
  ResultFrame,
  RunView,
  SimulationSpec,
  SavedView,
  SolveResult,
  Topology,
  TopologyBody,
  TopologyEdge,
  TopologyFace,
  ViewCut,
  ViewLegend,
  ViewSettings,
} from "@clearfea/spec";
import { resultSetId, resultSetOf } from "@clearfea/spec";
import { bodyLabels as labelBodies } from "@clearfea/spec";
import {
  ArrowDownToDot,
  ArrowDownUp,
  ArrowRightLeft,
  Blend,
  Boxes,
  Check,
  CircleDot,
  Droplets,
  Equal,
  Expand,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Info,
  Layers3,
  Locate,
  Maximize,
  Shrink,
  Paintbrush,
  Scissors,
  Spline,
  SquareDashedMousePointer,
  StepForward,
} from "lucide-react";
import { FloatingCard, HelpMark } from "../ui";
import { useHints } from "./hints";
import { useSymbolsShown } from "./symbolsShown";
import { type CardPlaces, ViewerCards } from "./ViewerCards";
import "./viewer.css";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fetchDisplayMesh, fetchTopology } from "../api/geometries";
import { fetchPreparationDisplay, fetchPreparationTopology } from "../api/preparations";
import { fetchMeshDisplay } from "../api/meshes";
import type { ApiResult } from "../api/request";
import { fetchRunFields, fetchRunMesh, fetchRunNodeField, fetchRunSurface } from "../api/runs";
import {
  filterEntry,
  filterInForce,
  filterOfKey,
  filtersThatApply,
  BOX_SELECT_KEY,
  isBoxSelect,
  isSelectAll,
  isSelectionInformation,
  SELECTION_FILTERS,
  type SelectionFilter,
} from "../commands/selection";
import type { PickGesture } from "../setup/picks";
import { levelShown, useMode } from "../commands/modes";
import { type ViewAction, viewActionOf } from "../commands/view";
import { inField, shellKeyOf } from "../commands/keys";
import { useViews } from "../setup/useViews";
import { fromSi, toSi } from "../units/convert";
import { useSystemUnit } from "../units/system";
import { type DisplayMesh, DisplayMeshError, parseDisplayMesh } from "../viewer/displayMesh";
import type { LabelBox } from "../viewer/labels";
import { bodiesOfSelection, type Hidden, hiddenText, hideBodies, hideFaces, isolateBodies } from "../viewer/hiding";
import { bodyMass, totalMass } from "../viewer/massProperties";
import { type Measurement, measureOf } from "../viewer/measure";
import { MassPanel, MeasurePanel } from "./InspectPanels";
import { changed, inverted } from "../viewer/boxSelect";
import {
  DEFAULT_TANGENT_LIMIT,
  extendToAdjacent,
  floodBlends,
  type Joints,
  jointsOf,
  SAME_AREA_TOLERANCE,
  SAME_RADIUS_TOLERANCE,
  sameArea,
  sameRadius,
  TANGENT_LIMIT_RANGE,
  tangentChain,
  tangentLimitOf,
} from "../viewer/expand";
import {
  type DisplayStyle,
  type Marker,
  ModelView,
  type Overlay,
  type PickedPoint,
  type RegionDrawn,
  type ViewerMenu,
} from "../viewer/ModelView";
import { placeDirection, placeRadius, type ViewerPlace } from "../viewer/place";
import { DEFAULT_SAMPLES, PathError, type PathSamples, type Point3, pathPositions, pathValues, pointName, pointPosition, samplePath, valueAt } from "../viewer/path";
import { lineCsv, pathCsv, xyCsv } from "../viewer/resultExport";
import {
  addProblem,
  curveLabel,
  curveScale,
  curveUnit,
  curveValue,
  fieldsWanted,
  shownValue,
  surfaceValues,
  type XyCurve,
  type XySource,
  xyAxisOf,
} from "../viewer/xyPlot";
import { extentOf, type LineOutcome, lineOutcome, MODAL_NO_STRESS, NO_STRESS, pointOf, throughWall } from "../viewer/classificationLines";
import { equivalentOf, type LineColumn, sampleLine } from "../viewer/linearisation";
import { saveBlob } from "../saveBlob";
import { captureName } from "./ResultRibbon";
import { endAt, type LineEnd, LinearisePanel, newLine, type WallMaterial } from "./LinearisePanel";
import { type PathPlot, PathPanel, type PathRow, pathPoints, rowOf, samplesOf } from "./PathPanel";
import { type XyLine, XyPanel } from "./XyPanel";
import { elementValues, faceNeighbours, thresholdSurface } from "../viewer/threshold";
import { AxisTriad, type CameraSubscribe, TRIAD_COLOURS, VIEW_DIRECTIONS, ViewCube } from "../viewer/ViewCube";
import { type Vertex, verticesOf } from "../viewer/vertices";
import { elementSphere, elementsSphere } from "../viewer/meshElements";
import { type QualityView, qualityDrawing } from "../viewer/qualityView";
import type { MeshFiles } from "../viewer/useMeshFiles";
import { ViewerQualityPanel } from "./MeshQualityPanels";
import {
  type ResultField,
  autoScale,
  bandColours,
  bandCoordinate,
  CONTINUOUS_COLOURS,
  bandEdges,
  deformedPositions,
  componentLabel,
  extremeVertices,
  FIELDS_SINCE_M21_7,
  frameValues,
  legendSettings,
  logCoordinate,
  logEdges,
  logEnds,
  isDirected,
  isModalRun,
  isViewQuantity,
  MODE_SHAPE_SHARE,
  modeField,
  modeResults,
  QUANTITIES,
  type Quantity,
  type ResultFields,
  ResultFieldsError,
  parseResultFields,
  pointNotes,
  quantityValues,
  range,
  runQuantities,
  resultFrame,
  SAFETY_FACTOR_CAP,
  SWING_PERIOD_MS,
  scalarValues,
  withUnit,
} from "../viewer/resultFields";
import { NOT_MOVING, recordGif, recordVideo, STILL_VIDEO_MS, screenshot } from "../viewer/capture";
import { type Extreme, type Statistics, statisticsOf } from "../viewer/statistics";
import { bodyStatistics, type RegionStatistics, surfaceStatistics } from "../viewer/integrals";
import { type StatisticsLine, statisticsCsv } from "../viewer/resultTables";
import { placeWithoutRoundOff, rangeScale, withoutRoundOff } from "../viewer/roundOff";
import { FAMILY_COLOURS, type ItemSymbols, openItems, symbolsOf, tinted } from "../viewer/symbols";
import {
  BRITTLE_WARNING,
  bodyLimits,
  isStoredSafety,
  nodeSafety,
  type SafetySettings,
  safetyCap,
  safetyLabel,
  safetySettings,
  surfaceSafety,
} from "../viewer/safety";
import { SafetyPanel } from "./SafetyPanel";
import {
  cutMesh,
  isoSurface,
  type Plane,
  parseVolumeMesh,
  type Section,
  sectionPositions,
  sectionValues,
  type VolumeMesh,
  VolumeMeshError,
} from "../viewer/section";
import { Loading } from "../ui/Loading";
import { heldProps, useHeld } from "../session/held";

/** How the result view draws the shape: undeformed, at true scale, or exaggerated to be seen.
 * Listed once in packages/spec/schemas/view.schema.json, since a saved view keeps one (M3.6). */
export type Deformation = DeformationName;

/** Where the viewer reads a geometry's topology and a run's files from. */
export interface ViewerSource {
  /** The topology of a preparation of the geometry (M20.10b), or the geometry's own for none. */
  topology(geometryId: string, preparationId: string | null): Promise<ApiResult<Topology>>;
  runSurface(runId: string): Promise<ApiResult<ArrayBuffer>>;
  /** The values on the surface of result set ``set`` of a run of load cases (M21.4), the first when left out. */
  runFields(runId: string, set?: number): Promise<ApiResult<ArrayBuffer>>;
  runMesh(runId: string): Promise<ApiResult<ArrayBuffer>>;
  runNodeField(runId: string, field: string, set?: number): Promise<ApiResult<ArrayBuffer>>;
}

/** The signed-in owner's routes. */
export const OWNER_SOURCE: ViewerSource = {
  topology: (geometryId, preparationId) =>
    preparationId === null ? fetchTopology(geometryId) : fetchPreparationTopology(geometryId, preparationId),
  runSurface: fetchRunSurface,
  runFields: fetchRunFields,
  runMesh: fetchRunMesh,
  runNodeField: fetchRunNodeField,
};

/** What the viewer shows of a succeeded run. */
export type ResultDisplay = {
  run: Pick<RunView, "id" | "status" | "spec" | "result">;
  quantity: Quantity;
  deformation: Deformation;
  /** Display unit of each quantity kind (length, pressure): the project system's. */
  units: Readonly<Record<string, string>>;
  /** The mode a modal run's shape is shown for, from 1 (M6.2); unused for other runs. */
  mode: number;
  /** The result set of a run of load cases shown, from 1 (M21.4, ADR-317): a load case or a
   * combination; left out for the first, and for a run without sets. ``run.result`` is that
   * set's summary (resultOfSet). */
  set?: number;
  /** Whether the deformed shape moves (M17.2): a modal run's mode shape swings (M6.2), a static
   * run's deformed shape grows from the undeformed one and back. */
  animate: boolean;
  /** Whether the motion is held at the frame shown (M17.2). */
  paused?: boolean;
  /** How fast it moves, 1 for one cycle in 1.6 s (M17.2). */
  speed?: number;
  /** How many times the chosen deformation is drawn (M17.2); 1 or left out as chosen. */
  exaggeration?: number;
  /** The components a vector or tensor component is shown in (M16.2); null or left out for
   * the global axes. */
  components?: ResultComponents | null;
  /** The legend's bands, colours and range (M17.1); null or left out for the default. */
  legend?: ViewLegend | null;
  /** The safety factor tool's theory, limit and output (M21.11, ADR-307), read while the safety
   * factor is drawn; null or left out for the stored safety factor against yield. */
  safety?: SafetySettings | null;
};

/** Components shown in one of the run's coordinate systems (M16.2): its frame, and the name
 * and choice the legend gives. */
export type LocalComponents = { frame: ResultFrame; components: ResultComponents; name: string };

/** The local components `components` names in the run's spec: null for the global axes, or a
 * reason they cannot be shown. */
export function localOf(
  spec: RunView["spec"],
  components: ResultComponents | null | undefined,
): LocalComponents | null | string {
  if (components == null) return null;
  const found = resultFrame(spec, components);
  if (typeof found === "string") return found;
  return { frame: found.frame, components, name: found.name ?? "" };
}

/** Statuses in which the API serves the display mesh (apps/api/src/routes/geometries.ts). */
const VIEWABLE: readonly GeometryStatus[] = ["needs_unit", "unconfirmed", "ready"];

const NO_WEBGL =
  "This browser could not start WebGL, which the viewer needs. Turn on hardware acceleration in the browser settings, or try another browser.";

/** Said once the browser has kept its graphics back for `GRAPHICS_WAIT`; it mostly gives them again within a second. */
const GRAPHICS_LOST =
  "The browser reset its graphics and has not started them again, so the model cannot be drawn. Reload the page to see it.";
const GRAPHICS_WAIT = 3000;

const faceTypes: Record<TopologyFace["type"], string> = {
  plane: "plane",
  cylinder: "cylinder",
  other: "curved",
};

type Model = {
  mesh: DisplayMesh;
  faces: Map<number, TopologyFace>;
  /** The geometry's edges; null for a geometry imported before M2.8. */
  edges: TopologyEdge[] | null;
  /** The geometry's body tags, ascending. */
  bodies: number[];
  /** The geometry's bodies by tag, for their volume and faces. */
  bodyRecords: Map<number, TopologyBody>;
  /** What each body is called (M4.1): its part name, or "Body <tag>". */
  bodyLabels: Map<number, string>;
  analysis: MeshView | null;
  /** The run's result fields when the model is a run's surface. */
  results: ResultFields | null;
};

type Load =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed"; problem: string }
  | { kind: "shown"; key: string; model: Model };

const NO_EDGES: ReadonlySet<number> = new Set();
const NO_COLOURS: ReadonlyMap<number, string> = new Map();
const NO_LABELS: ReadonlyMap<number, string> = new Map();
const NO_SYMBOLS: readonly ItemSymbols[] = [];
/** How far the faces a support or load acts on take its colour (M22.22). */
const SYMBOL_TINT = 0.38;
/** What stands at the canvas's edges beside the legend, the tool strip and the cards, which a label
 * on the model is not written under (M22.37). The view cube is its turned faces, wider than its box. */
const AT_THE_EDGES = ".view-cube button, .axis-triad, .viewer-pick, .viewer-mesh, .viewer-hidden, .viewer-footer > *";
/** The viewer's own grey for a body the setup gives no colour (ModelView's face colour). */
const BODY_GREY = "#b8c0c8";
/** How long the viewer says why a key to hide changed nothing. */
const HIDING_NOTE_MS = 6000;
const NO_PANELS: ReadonlySet<ResultPanel> = new Set();
const NO_UNITS: Readonly<Record<string, string>> = {};
const NO_LINES: readonly ClassificationLine[] = [];
const NO_SYSTEMS: readonly CoordinateSystem[] = [];
const ignoreEdges = () => {};
const ignoreFilter = () => {};

/** Adds the face to the selection, or removes it if it is already there. */
export function toggleFace(selection: ReadonlySet<number>, tag: number): Set<number> {
  const next = new Set(selection);
  if (next.has(tag)) next.delete(tag);
  else next.add(tag);
  return next;
}

/** The faces to hide when these bodies are hidden: those whose every body is hidden, so a face
 * two bodies share stays drawn while either is shown. */
export function hiddenFacesOf(faces: ReadonlyMap<number, TopologyFace>, hiddenBodies: ReadonlySet<number>): Set<number> {
  const hidden = new Set<number>();
  if (hiddenBodies.size === 0) return hidden;
  for (const face of faces.values()) {
    if (face.bodies.length > 0 && face.bodies.every((body) => hiddenBodies.has(body))) hidden.add(face.tag);
  }
  return hidden;
}

/**
 * The faces to draw see-through when these bodies are (M22.8): those whose every body still
 * shown is see-through, so a face a see-through body shares with a solid one stays solid, and
 * one it shares with a hidden body is see-through with it.
 */
export function seeThroughFacesOf(
  faces: ReadonlyMap<number, TopologyFace>,
  seeThrough: ReadonlySet<number>,
  hiddenBodies: ReadonlySet<number>,
): Set<number> {
  const clear = new Set<number>();
  if (seeThrough.size === 0) return clear;
  for (const face of faces.values()) {
    const shown = face.bodies.filter((body) => !hiddenBodies.has(body));
    if (shown.length > 0 && shown.every((body) => seeThrough.has(body))) clear.add(face.tag);
  }
  return clear;
}

/** 1 for each vertex of the display mesh on a face left shown, 0 on a hidden face. */
function shownVertices(mesh: DisplayMesh, hiddenFaces: ReadonlySet<number>): Uint8Array {
  const shown = new Uint8Array(mesh.positions.length / 3).fill(1);
  for (const face of mesh.faces) {
    if (hiddenFaces.has(face.tag)) shown.fill(0, face.firstVertex, face.firstVertex + face.vertexCount);
  }
  return shown;
}

const count = (n: number | null) => (n ?? 0).toLocaleString("en-US");

const shortNumber = (value: number) => String(Number(value.toPrecision(4)));

/** shortNumber(), with an exponent for a size or integral of a million or more, or below a
 * thousandth (M21.11): a body's volume in mm³ runs to many digits. */
const figureText = (value: number) => {
  const a = Math.abs(value);
  return a >= 1e6 || (a > 0 && a < 1e-3) ? Number(value.toPrecision(4)).toExponential() : shortNumber(value);
};

/** Length of the diagonal of the box around the positions. */
export function diagonal(positions: Float32Array): number {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const v = positions[i] ?? 0;
    const axis = i % 3;
    lo[axis] = Math.min(lo[axis] ?? v, v);
    hi[axis] = Math.max(hi[axis] ?? v, v);
  }
  return positions.length === 0 ? 0 : Math.hypot(...hi.map((h, axis) => h - (lo[axis] ?? h)));
}

/** The run's surface as drawn: deformed or not, and the scale used; no displacement for a
 * steady-state thermal run (M5.1). `modeShape` when the displacement is a mode shape (M6.2). */
type Shape = {
  mesh: DisplayMesh;
  scale: number | null;
  displacement: ResultField | null;
  modeShape: boolean;
  /** The undeformed vertex positions in metres, which local components are taken at (M16.2). */
  rest: Float32Array;
  /** How many times the chosen deformation is drawn (M17.2): 1 as chosen. */
  exaggeration: number;
};

/** The shape the result view draws the run's surface in, or a reason it cannot be drawn. A
 * mode shape (M6.2) has no true scale: deformed, its largest displacement is drawn at
 * MODE_SHAPE_SHARE of the model's size. `exaggeration` (M17.2) multiplies the scale chosen. */
export function shapeOf(
  mesh: DisplayMesh,
  results: ResultFields,
  deformation: Deformation,
  modeShape = false,
  exaggeration = 1,
): Shape | string {
  const displacement = results.fields.get("displacement");
  // A steady-state thermal run keeps the temperature alone; it is drawn undeformed.
  if (displacement === undefined && results.fields.has("temperature") && results.vertexCount === mesh.positions.length / 3) {
    return { mesh, scale: null, displacement: null, modeShape, rest: mesh.positions, exaggeration };
  }
  if (displacement?.components !== 3 || results.vertexCount !== mesh.positions.length / 3) {
    return "The result files of this run do not belong together. Run the simulation again; if it happens again, report it as a bug.";
  }
  if (deformation === "undeformed") return { mesh, scale: null, displacement, modeShape, rest: mesh.positions, exaggeration };
  const largest = range(scalarValues(displacement)).max;
  const size = diagonal(mesh.positions);
  const chosen = modeShape
    ? largest > 0
      ? (MODE_SHAPE_SHARE * size) / largest
      : 0
    : deformation === "true"
      ? 1
      : autoScale(largest, size);
  const scale = chosen * exaggeration;
  return {
    mesh: { ...mesh, positions: deformedPositions(mesh.positions, displacement, scale) },
    scale,
    displacement,
    modeShape,
    rest: mesh.positions,
    exaggeration,
  };
}

/** The quantity at every node of the run's volume mesh from its field there, in a run's
 * coordinate system when `local` gives one for a directed quantity (M16.2). */
export function nodeValuesOf(
  field: ResultField,
  quantity: Quantity,
  local: { frame: ResultFrame; positions: ArrayLike<number>; size: number } | null,
): Float32Array {
  const { component } = QUANTITIES[quantity];
  return local !== null && isDirected(quantity)
    ? frameValues(field, component, local.positions, local.frame, local.size)
    : quantityValues(field, component);
}

/** What a cut plane adds to the contour (M3.4): the quantity at each section vertex, and
 * which surface vertices are drawn (1) or not (0): cut away by the plane or, since M3.6, on a
 * hidden body. Without a cut plane but with hidden bodies, there are no section values. */
export type CutValues = { values: Float32Array; kept: Uint8Array };

/**
 * What hidden bodies and a cut plane leave of the contour (M3.4, M3.6): the quantity at each
 * section vertex, from its values at every node, and which surface vertices stay drawn. Null
 * when nothing is hidden or cut; without a section (none asked for, or not loaded yet) hidden
 * bodies alone decide.
 */
export function cutValuesOf(
  mesh: DisplayMesh,
  hiddenFaces: ReadonlySet<number>,
  cut: {
    section: Section;
    plane: Plane;
    field: ResultField;
    quantity: Quantity;
    /** Local components (M16.2): their frame, the run's node positions in metres and the model's size. */
    local?: { frame: ResultFrame; positions: ArrayLike<number>; size: number } | null;
  } | null,
): CutValues | null {
  const kept = hiddenFaces.size === 0 ? null : shownVertices(mesh, hiddenFaces);
  if (cut === null) return kept === null ? null : { values: new Float32Array(0), kept };
  const { section, plane, field, quantity, local = null } = cut;
  const values = sectionValues(section, nodeValuesOf(field, quantity, local));
  const p = mesh.positions;
  const [nx, ny, nz] = plane.normal;
  const drawn = kept ?? new Uint8Array(p.length / 3).fill(1);
  for (let v = 0; v < drawn.length; v++) {
    if (nx * (p[3 * v] ?? 0) + ny * (p[3 * v + 1] ?? 0) + nz * (p[3 * v + 2] ?? 0) > plane.offset) drawn[v] = 0;
  }
  return { values, kept: drawn };
}

/** What the result view draws: band coordinates and the legend's figures. */
export type Contour = {
  mesh: DisplayMesh;
  coordinates: Float32Array;
  /** The quantity's value at each vertex, in SI. */
  values: Float32Array;
  kind: string;
  edges: number[];
  unit: string;
  label: string;
  scale: number | null;
  /** False for a run with no displacement (a thermal run), whose shape is never deformed. */
  deformable: boolean;
  /** True when the shape drawn is a mode shape (M6.2), which has no true scale. */
  modeShape: boolean;
  /** How many times the chosen deformation is drawn (M17.2). */
  exaggeration: number;
  /** Smallest values drawn red, largest blue (the safety factor, ADR-054). */
  smallestRed: boolean;
  /** The safety factor's cap when the largest value drawn reaches it, so the legend says so. */
  cap: number | null;
  /** What the cap holds back, for the legend: "Factors", or "Margins" for the safety factor
   * tool's margin (M21.11). */
  capWhat?: string;
  /** With a cut plane: band coordinates and values (SI) of the section's vertices, and the
   * surface vertices left standing. */
  cut: { coordinates: Float32Array; values: Float32Array; kept: Uint8Array } | null;
  /** The band colours from the smallest value's to the largest's (M17.1), one per band, as the
   * texture draws them; the safety factor's legend reads them the other way round. */
  colours: string[];
  /** The fixed range the bands span (M17.1), in SI, or null when they span the values drawn. */
  fixed: { min: number; max: number } | null;
  /** The smallest and largest value drawn, in SI, whatever range the bands span. */
  drawn: { min: number; max: number };
  /** The values the bands span, in SI: the fixed range, or the values drawn (M17.3); on a log
   * scale, its ends above zero (M21.11). */
  span: { min: number; max: number };
  /** True when values are placed by their logarithm between the span's ends (M21.11). */
  logScale: boolean;
  /** True when the colours change smoothly with the value, `colours` then the colour map
   * sampled finely, and `edges` the values the legend is written at (M21.11). */
  continuous: boolean;
  /** What the contour says about its values (SPEC 11.1; M21.7, ADR-303): that they are
   * nodal-averaged, and the largest over the model at the integration points beside the largest
   * at the nodes, with the warning on their difference. */
  about: string[];
  /** The smallest and largest value over every node of the whole part, in SI, as the run's summary
   * keeps them; null where it keeps none of what is drawn (M22.33, ADR-417). */
  whole: { min: number; max: number } | null;
};

/** The smallest and largest value of a quantity over the whole part, inside it as well as on its
 * surface, from the run's summary table: none for a component in another system than the global
 * axes, for the safety factor tool's own field, or for a run solved before M21.11. */
function wholeOf(quantity: Quantity, result: SolveResult | null | undefined): Contour["whole"] {
  const row = result?.extremes?.find((r) => r.quantity === quantity);
  return row === undefined ? null : { min: row.min.value, max: row.max.value };
}

/**
 * The contour of one quantity on a run's surface drawn in `shape`, or a reason it cannot be
 * drawn. With a cut plane or hidden bodies the bands span what is drawn: the surface left
 * standing and the section (ADR-053, ADR-055), so the legend and the min/max markers cover the
 * same values.
 */
export function contourOf(
  shape: Shape,
  results: ResultFields,
  display: Pick<ResultDisplay, "quantity" | "units" | "legend"> & {
    local?: LocalComponents | null;
    /** The run's summary, whose integration-point maxima the legend shows beside the nodal ones
     * (M21.7); null or left out for none. */
    result?: SolveResult | null;
    /** The safety factor tool's settings when `results` holds its field in place of the stored
     * safety factor (M21.11); null or left out for the stored one. */
    safety?: SafetySettings | null;
  },
  cut: CutValues | null = null,
): Contour | string {
  const info = QUANTITIES[display.quantity];
  const { kind, field: name, components, component, averaged = false } = info;
  const safety = name === "safetyFactor" && display.safety != null ? display.safety : null;
  const smallestRed = safety === null ? (info.smallestRed ?? false) : safety.output !== "ratio";
  const local = display.local != null && isDirected(display.quantity) ? display.local : null;
  const label = safety !== null ? safetyLabel(safety) : componentLabel(display.quantity, local?.components ?? null, local?.name ?? null);
  const field = results.fields.get(name);
  if (!field && name === "safetyFactor") {
    return "This run has no safety factor against yield. It needs a yield strength for every material, and runs solved before ClearFEA worked it out have none. Enter the yield strength under Materials and run the simulation again.";
  }
  if (!field && name === "temperature") {
    return "This run has no temperatures. Only a steady-state thermal or a thermal stress analysis solves them; set the analysis type under Analysis and run the simulation again.";
  }
  if (!field && name === "heatFlux") {
    return "This run was solved before ClearFEA kept heat fluxes, so it has none. Run the simulation again to see the heat flux.";
  }
  if (!field && name === "displacement") {
    return "This run has no displacement. A steady-state thermal analysis solves temperatures only; show the temperature instead.";
  }
  if (!field && (name === "mechanicalStrain" || name === "thermalStrain")) {
    return "This run has no mechanical or thermal strain. Only a static step with temperatures has them (a thermal stress analysis, or a linear static one with a temperature load), and runs solved before ClearFEA kept them have none. Run such a simulation again to see them.";
  }
  if (!field && FIELDS_SINCE_M21_7.includes(name)) {
    return "This run was solved before ClearFEA kept the Tresca and maximum shear stress, the equivalent strain and the error estimate, so it has none of them. Run the simulation again to see them.";
  }
  if (!field) {
    // Runs solved before M3.1 kept displacement and von Mises stress only.
    return `This run was solved before ClearFEA kept stress components, principal stresses and strains, so it has no ${label.toLowerCase()}. Run the simulation again to see it.`;
  }
  if (field.components !== components) {
    return "The result files of this run do not belong together. Run the simulation again; if it happens again, report it as a bug.";
  }
  const values =
    local === null
      ? quantityValues(field, component)
      : frameValues(field, component, shape.rest, local.frame, diagonal(shape.rest));
  let { min, max } = range(cut === null ? values : values.filter((_, v) => cut.kept[v] === 1));
  if (cut !== null && cut.values.length > 0) {
    const inside = range(cut.values);
    const anyKept = cut.kept.includes(1);
    min = anyKept ? Math.min(min, inside.min) : inside.min;
    max = anyKept ? Math.max(max, inside.max) : inside.max;
  }
  const drawn = { min, max };
  // A fixed range (M17.1) spans the bands instead; values beyond it take the end colours.
  const legend = legendSettings(display.legend);
  if (legend.range !== null) ({ min, max } = legend.range);
  const unit = display.units[kind] ?? "";
  // A log scale (M21.11) places values by their logarithm, between ends above zero: from the
  // smallest value above zero drawn where the span reaches zero or below (logEnds).
  const scaleNotes: string[] = [];
  let logScale = false;
  if (legend.scale === "log") {
    let smallestAbove: number | null = null;
    for (let v = 0; v < values.length; v++) {
      const value = values[v] ?? 0;
      if ((cut === null || cut.kept[v] === 1) && value > 0 && (smallestAbove === null || value < smallestAbove)) smallestAbove = value;
    }
    for (const value of cut?.values ?? []) if (value > 0 && (smallestAbove === null || value < smallestAbove)) smallestAbove = value;
    const ends = logEnds(min, max, smallestAbove);
    if (ends === null) {
      scaleNotes.push("A log scale needs values above zero: drawn on a linear scale");
    } else {
      logScale = true;
      scaleNotes.push(
        ends.min > min
          ? `Log scale from ${withUnit(shortNumber(fromSi(ends.min, unit, kind)), unit)}; values at or below it take the lowest colour`
          : "Log scale",
      );
      ({ min, max } = ends);
    }
  }
  const place = (v: number) => (logScale ? logCoordinate(v, min, max) : bandCoordinate(v, min, max));
  const band = (v: number) => (smallestRed ? 1 - place(v) : place(v));
  const coordinates = values.map(band);
  const about = [
    ...(averaged ? [NODAL_NOTE] : []),
    ...(safety === null ? pointNotes(display.quantity, display.result, (v) => withUnit(shortNumber(fromSi(v, unit, kind)), unit)) : []),
    // The tool's field is worked out here from the nodal stresses: reference only (SPEC 11.5).
    ...(safety === null ? [] : ["Reference only: worked out in the browser from the nodal stresses"]),
    ...(safety !== null && (safety.theory === "maxPrincipal" || safety.theory === "mohrCoulomb") ? [BRITTLE_WARNING] : []),
    ...scaleNotes,
  ];
  const cap = safety === null ? (name === "safetyFactor" ? SAFETY_FACTOR_CAP : null) : safetyCap(safety);
  const whole = local === null && safety === null ? wholeOf(display.quantity, display.result) : null;
  return {
    mesh: shape.mesh,
    coordinates,
    values,
    kind,
    edges: (logScale ? logEdges(min, max, legend.bands) : bandEdges(min, max, legend.bands)).map((edge) => fromSi(edge, unit, kind)),
    unit,
    label,
    scale: shape.scale,
    deformable: shape.displacement !== null,
    modeShape: shape.modeShape,
    exaggeration: shape.exaggeration,
    smallestRed,
    cap: cap !== null && drawn.max >= cap ? cap : null,
    capWhat: safety?.output === "margin" ? "Margins" : "Factors",
    cut: cut === null ? null : { coordinates: cut.values.map(band), values: cut.values, kept: cut.kept },
    colours: bandColours(legend.colourMap, legend.continuous === true ? CONTINUOUS_COLOURS : legend.bands),
    fixed: legend.range,
    drawn,
    span: { min, max },
    logScale,
    continuous: legend.continuous === true,
    about,
    whole,
  };
}

/** Where a value in SI falls on the contour's colours, 0 to 1, as its vertices' are placed: on its
 * scale between the span's ends, turned round where the smallest values are drawn red. */
export function coordinateOf(contour: Contour, value: number): number {
  const { min, max } = contour.span;
  const c = contour.logScale ? logCoordinate(value, min, max) : bandCoordinate(value, min, max);
  return contour.smallestRed ? 1 - c : c;
}

/** A value in SI of the contour's quantity in its display unit, to four significant figures; one at
 * the cap of the safety factor as "15 or more", since the field keeps none above it (ADR-054). */
function shown(contour: Contour, value: number): string {
  if (contour.cap !== null && value >= contour.cap) return orMore(contour.cap);
  return withUnit(shortNumber(fromSi(value, contour.unit, contour.kind)), contour.unit);
}

/** shown(), for the path plot's panel, under a name the viewer's own `shown` does not hide. */
const valueIn = (contour: Contour, value: number): string => shown(contour, value);

/** shown(), with round-off as 0 (M22.26): a stress of 1.7e-9 MPa in a part at 180 MPa is none. On
 * a log scale, which is there to read the small values, as it is. */
function cleanText(contour: Contour, value: number): string {
  return shown(contour, contour.logScale ? value : withoutRoundOff(value, rangeScale(contour.drawn)));
}

/** What a value the cap holds back is written as, wherever it is shown (M22.33, ADR-417). */
const orMore = (cap: number) => `${cap} or more`;

/**
 * What the marker of the smallest or largest value drawn is called. The surface drawn may hold
 * neither end of the whole part's values, which the run's panel gives: the marker then says what it
 * is the smallest or largest of (M22.33, ADR-417), "Surface min", or with a cut plane or a hidden
 * body "Drawn min". A difference no one can read, in the fifth figure or in round-off, adds no word.
 */
function endName(contour: Contour, which: "min" | "max"): string {
  const drawn = contour.drawn[which];
  const whole = contour.whole?.[which] ?? drawn;
  const same = Math.abs(whole - drawn) <= 1e-5 * rangeScale({ min: whole, max: drawn });
  if (same || cleanText(contour, whole) === cleanText(contour, drawn)) return which === "min" ? "Min" : "Max";
  return `${contour.cut === null ? "Surface" : "Drawn"} ${which}`;
}

/** The legend's note where a marker says so: what the whole part's values run between. */
function wholeNote(contour: Contour): string[] {
  const { whole } = contour;
  if (whole === null || (endName(contour, "min") === "Min" && endName(contour, "max") === "Max")) return [];
  const of = contour.cut === null ? "the part's surface" : "what is drawn";
  return [`Colours, min and max are of ${of}; in the whole part values run from ${cleanText(contour, whole.min)} to ${cleanText(contour, whole.max)}`];
}

/** The value of the contour's quantity at a surface vertex, in its display unit. */
function valueText(contour: Contour, vertex: number): string {
  return cleanText(contour, contour.values[vertex] ?? 0);
}

/** Where the smallest and largest value drawn are: on the surface (or, with a cut plane, the
 * surface left standing) or on the section, whichever holds it (the section on a tie). */
function extremesOf(contour: Contour): { min: Marker; max: Marker } | null {
  const cut = contour.cut;
  const surface = cut === null ? contour.values : contour.values.map((v, k) => (cut.kept[k] === 1 ? v : Number.NaN));
  const onSurface = keptExtremes(surface);
  const onSection = cut === null ? null : extremeVertices(cut.values);
  const pick = (which: "min" | "max"): Marker | null => {
    const better = (a: number, b: number) => (which === "min" ? a <= b : a >= b);
    const s = onSurface?.[which];
    const c = onSection?.[which];
    const label = endName(contour, which);
    if (c !== undefined && cut !== null && (s === undefined || better(cut.values[c] ?? 0, surface[s] ?? 0))) {
      return { vertex: c, kind: which, text: `${label} ${cleanText(contour, cut.values[c] ?? 0)}`, onSection: true };
    }
    if (s === undefined) return null;
    return { vertex: s, kind: which, text: `${label} ${valueText(contour, s)}` };
  };
  const min = pick("min");
  const max = pick("max");
  return min === null || max === null ? null : { min, max };
}

/** extremeVertices over the values that are not NaN (surface vertices the cut leaves standing):
 * the first vertex where several share the value. */
function keptExtremes(values: Float32Array): { min: number; max: number } | null {
  let min = -1;
  let max = -1;
  values.forEach((value, v) => {
    if (Number.isNaN(value)) return;
    if (min < 0 || value < (values[min] ?? 0)) min = v;
    if (max < 0 || value > (values[max] ?? 0)) max = v;
  });
  return min < 0 ? null : { min, max };
}

/** The markers on the model: the smallest and largest value of the quantity shown (unless
 * hidden) and each probe, numbered in the order they were placed (M3.3, ADR-052). With a cut
 * plane the smallest and largest are those drawn, on the surface left standing or the section. */
export function markersOf(contour: Contour, probes: readonly number[], extremes: boolean): Marker[] {
  const markers: Marker[] = [];
  const at = extremesOf(contour);
  if (extremes && at !== null) markers.push(at.max, at.min);
  probes.forEach((vertex, k) => {
    markers.push({ vertex, kind: "probe", text: `${k + 1}: ${valueText(contour, vertex)}` });
  });
  return markers;
}

function Probes({
  contour,
  probes,
  on,
  hintSeen,
  positions,
  lengthUnit,
  onClear,
}: {
  contour: Contour;
  probes: readonly number[];
  /** Whether the Probe tool is on: only then does a click place a probe, and the hint say so. */
  on: boolean;
  /** True once a probe has been placed in this browser: the hint is then for a screen reader only (M25.7b). */
  hintSeen: boolean;
  /** Undeformed vertex positions, in metres. */
  positions: Float32Array;
  lengthUnit: string;
  onClear: () => void;
}) {
  const where = (vertex: number) =>
    placeWithoutRoundOff([0, 1, 2].map((axis) => positions[vertex * 3 + axis] ?? 0), diagonal(positions))
      .map((c) => shortNumber(fromSi(c, lengthUnit, "length")))
      .join(", ");
  // With the tool off and nothing probed there is nothing to say (M25.1).
  if (probes.length === 0 && !on) return null;
  return (
    <section className="viewer-probes" aria-label="Probes">
      {probes.length === 0 ? (
        <span className={hintSeen ? "viewer-hint viewer-hint-seen" : "viewer-hint"}>
          Click the model to probe the value at the nearest node.
        </span>
      ) : (
        <>
          <ol>
            {probes.map((vertex, k) => (
              <li key={vertex}>
                {k + 1}: {valueText(contour, vertex)} at ({where(vertex)}) {lengthUnit}
              </li>
            ))}
          </ol>
          <button type="button" onClick={onClear}>
            Clear probes
          </button>
        </>
      )}
    </section>
  );
}

/** What a contour's legend says: its title, one row per band from the largest value down, and
 * notes on the safety factor's cap and the shape drawn. The viewer and report figures (M7.2)
 * both draw it. With continuous colours (M21.11) a row's swatch runs through `gradient`, its
 * colours from the row's bottom to its top. Where every value drawn is the same, one row says it. */
export type LegendContent = { title: string; rows: { colour: string; text: string; gradient?: string[] }[]; notes: string[] };

export function legendOf(contour: Contour): LegendContent {
  const bands = contour.edges.length - 1;
  const count = contour.colours.length;
  const colourAt = (c: number) => contour.colours[Math.min(Math.max(Math.round(c * (count - 1)), 0), count - 1)] ?? "";
  // The end of a scale that spans the values drawn may be round-off (M22.26); a fixed range is as set.
  const ends = { min: contour.edges[0] ?? 0, max: contour.edges[bands] ?? 0 };
  const scale = contour.logScale || contour.fixed !== null ? undefined : rangeScale(ends);
  // The top of a scale that ends at the safety factor's cap stands for every factor above it.
  const capped = (value: number) => contour.cap !== null && Math.abs(value - contour.cap) <= 1e-6 * contour.cap;
  const edge = (k: number) => {
    const value = contour.edges[k] ?? 0;
    return k === bands && capped(value) ? orMore(contour.cap ?? 0) : shortNumber(withoutRoundOff(value, scale));
  };
  // One value everywhere, as a part whose every factor is at the cap: one row, in the colour drawn.
  const uniform = contour.fixed === null && !(contour.span.max > contour.span.min);
  const rows = uniform ? [{ colour: colourAt(coordinateOf(contour, contour.span.max)), text: edge(bands) }] : Array.from({ length: bands }, (_, k) => bands - 1 - k).map((k) => {
    const text = `${edge(k)} to ${edge(k + 1)}`;
    if (!contour.continuous) return { colour: contour.colours[contour.smallestRed ? bands - 1 - k : k] ?? "", text };
    const gradient = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const c = (k + f) / bands;
      return colourAt(contour.smallestRed ? 1 - c : c);
    });
    return { colour: gradient[2] ?? "", text, gradient };
  });
  const notes: string[] = [...contour.about, ...wholeNote(contour)];
  if (contour.cap !== null) notes.push(`${contour.capWhat ?? "Factors"} of ${contour.cap} and more are not told apart`);
  if (contour.fixed !== null) {
    const { min, max } = contour.drawn;
    const beyond = min < contour.fixed.min || max > contour.fixed.max;
    notes.push(
      beyond
        ? `Fixed range; values drawn run from ${cleanText(contour, min)} to ${cleanText(contour, max)}, those beyond it take the end colours`
        : "Fixed range",
    );
  }
  if (contour.deformable) {
    notes.push(
      contour.scale === null
        ? "Undeformed shape"
        : contour.modeShape
          ? `Mode shape, largest displacement drawn at ${Number((100 * MODE_SHAPE_SHARE * contour.exaggeration).toPrecision(4))} % of the model's size`
          : contour.scale === 1
            ? "Deformed shape, true scale"
            : `Deformed shape, scale ×${contour.scale.toLocaleString("en-US")}`,
    );
  }
  return { title: contour.unit === "1" ? contour.label : `${contour.label} (${contour.unit})`, rows, notes };
}

/** The note a nodal-averaged contour carries (SPEC 11.1; M21.7). */
export const NODAL_NOTE = "Nodal-averaged: extrapolated from the integration points";

/**
 * Which of a legend's notes stay in view (M25.7b, ADR-348 item 11): the words "nodal average"
 * on a nodal-averaged contour, every warning (the integration points' difference, ADR-303 and
 * ADR-315; the brittle theories'), the safety factor tool's "reference only" (SPEC 11.5) and the
 * shape drawn. The others, each word for word, are behind the legend's ? mark.
 */
export function legendNotesOf(contour: Contour): { inView: string[]; behind: string[]; nodal: boolean; shape: string | null } {
  const { notes } = legendOf(contour);
  const shape = contour.deformable ? (notes.at(-1) ?? null) : null;
  const rest = shape === null ? notes : notes.slice(0, -1);
  const kept = (note: string) => note.startsWith("Warning:") || note === BRITTLE_WARNING || note.startsWith("Reference only");
  return {
    inView: rest.filter(kept),
    behind: rest.filter((note) => !kept(note)),
    nodal: rest.includes(NODAL_NOTE),
    shape,
  };
}

/** A band's "a to b", drawn "a – b" as the approved picture draws it; "to" is still its text, which a
 * screen reader reads, the tests compare and a copy takes. */
function bandWords(text: string) {
  const [low, high] = text.split(" to ");
  if (high === undefined) return text;
  return (
    <span>
      {low}
      <span className="viewer-legend-to"> to </span>
      {high}
    </span>
  );
}

/** The legend over the model: its title and unit, the bands, and the notes that stay in view;
 * the rest behind its ? mark, which a screen reader reads as the legend's description. */
function Legend({ contour, card }: { contour: Contour; card: RefObject<HTMLElement | null> }) {
  const { rows } = legendOf(contour);
  const { inView, behind, nodal, shape } = legendNotesOf(contour);
  return (
    <section ref={card} className="viewer-legend" aria-label="Legend">
      <div className="viewer-legend-head">
        <div className="viewer-legend-title">
          {contour.label}
          {contour.unit !== "1" && (
            <>
              <span className="ui-vh"> (</span>
              <span className="viewer-legend-unit">{contour.unit}</span>
              <span className="ui-vh">)</span>
            </>
          )}
        </div>
      </div>
      <ol aria-label="Legend values">
        {rows.map((row) => (
          <li key={row.text}>
            <span
              className="viewer-legend-swatch"
              style={{ background: row.gradient === undefined ? row.colour : `linear-gradient(to top, ${row.gradient.join(", ")})` }}
            />
            {bandWords(row.text)}
          </li>
        ))}
      </ol>
      {nodal && <div className="viewer-legend-note">Nodal average</div>}
      {inView.map((note) => (
        <div key={note} className="viewer-legend-note viewer-legend-warning" role="note">
          {note}
        </div>
      ))}
      {(shape !== null || behind.length > 0) && (
        // The ? mark is drawn after the shape but comes first in the page, so the legend's text still
        // ends with the shape drawn, as the browser tests read it.
        <div className="viewer-legend-foot">
          {behind.length > 0 && <HelpMark label="the legend" text={behind.join("\n")} />}
          {shape !== null && <div className="viewer-legend-note">{shape}</div>}
        </div>
      )}
    </section>
  );
}

/** What the ribbon captures of the result view (M17.2): a PNG of it as drawn, or a WebM video
 * of a few seconds (two cycles while it moves), or since M21.11 (ADR-307) a GIF of one cycle of
 * the moving shape; `name` is what is drawn, for the file name. */
export type ViewerCapture = {
  name: string;
  screenshot: () => Promise<Blob>;
  record: () => Promise<Blob | string>;
  gif: () => Promise<Blob | string>;
};

/** The viewer's own tools the ribbon's View group works (close of M17, ADR-118): the cut plane
 * on and off, the saved views panel (null without a simulation) and clearing the probes. */
export type ViewerTools = {
  cut: () => void;
  /** Opens or closes the display style list (the Tools tab's render mode, M19.2a). */
  style: () => void;
  views: (() => void) | null;
  /** Shows every hidden body and face (the Tools tab's Show all, M19.11d). */
  showAll: () => void;
  clearProbes: () => void;
  /** Marks the smallest and largest value, or takes the marks away (the ribbon's Min and max, M19.2b). */
  extremes: () => void;
  /** Opens or closes Measure and Mass properties (Geometry / Inspect, M20.10e). */
  measure: () => void;
  mass: () => void;
  /** Shows only these bodies (a body's panel's Isolate, M20.10e). */
  isolate: (bodies: readonly number[]) => void;
};

/**
 * The mesh's quality view (SPEC 4.4, 4.11, 13.3; M20.9c, ADR-245): its state, which the workbench
 * keeps, the mesh's files it is drawn from and the mesh's summary. Drawn only over that mesh.
 */
export type ViewerQuality = {
  meshId: string;
  view: QualityView;
  files: MeshFiles | null;
  summary: MeshQuality | null;
  onChange: (next: QualityView | null) => void;
};

/** What the setup says of each body (M20.10e, ADR-222): its name, colour and density. */
export type ViewerBodies = {
  /** What each body is called, the setup's names over the file's. */
  labels: ReadonlyMap<number, string>;
  /** "#rrggbb" for a body the setup colours. */
  colours: ReadonlyMap<number, string>;
  /** kg/m³ from the body's material, or null when it has none. */
  densities: ReadonlyMap<number, number | null>;
};

/** The result panels the ribbon opens over the viewer (M17.1): the legend's range and the
 * statistics of the quantity drawn, the iso-surface and threshold (M17.3), the path plot and the
 * XY plot (M21.5), Linearize (M21.1) and the safety factor tool (M21.11). "probe" is the Probe
 * tool (M25.1, ADR-348 item 3), which opens nothing: while it is in the set a click on the model
 * places a probe, and the ribbon's button is pressed. */
export type ResultPanel = "legend" | "statistics" | "iso" | "threshold" | "path" | "xy" | "linearise" | "safety" | "probe";

/** What the viewer draws the supports' and loads' symbols from (M22.22, ADR-401). */
export type ViewerSymbols = {
  spec: SimulationSpec;
  /** The tree's open row: a support or load there is the one the symbols bring forward. */
  open: string;
  /** Opens a support or load, from its label. */
  onOpen: (id: string) => void;
};

/**
 * The setup's classification lines (SPEC 11.4; M21.1, ADR-286), read on the run shown by the
 * Linearize panel: the lines and the coordinate systems their frames name, a change to them (a
 * draft of the setup) and its storing, whether they can be changed at all, and a free id and
 * name for a new line.
 */
export type ViewerLines = {
  lines: readonly ClassificationLine[];
  systems: readonly CoordinateSystem[];
  onChange: (next: ClassificationLine[]) => void;
  onStore: () => void;
  readOnly: boolean;
  next: () => { id: string; name: string };
};

/** The legend's range (M17.1): the values drawn, or a fixed range typed in the quantity's
 * display unit; the bands and colours are chosen in the ribbon. */
function LegendPanel({
  contour,
  legend,
  onChange,
  onClose,
}: {
  contour: Contour;
  legend: ViewLegend;
  onChange: (next: ViewLegend) => void;
  onClose: () => void;
}) {
  const { unit, kind } = contour;
  const text = (si: number) => shortNumber(fromSi(si, unit, kind));
  const [low, setLow] = useState(() => text(legend.range?.min ?? contour.drawn.min));
  const [high, setHigh] = useState(() => text(legend.range?.max ?? contour.drawn.max));
  const fixed = legend.range !== null;
  const lowValue = Number(low);
  const highValue = Number(high);
  const valid = low.trim() !== "" && high.trim() !== "" && Number.isFinite(lowValue) && Number.isFinite(highValue);
  const problem = !fixed ? null : !valid ? "Enter a number for both ends." : highValue <= lowValue ? "The largest value must be above the smallest." : null;
  const apply = (nextLow: string, nextHigh: string) => {
    const lo = Number(nextLow);
    const hi = Number(nextHigh);
    if (nextLow.trim() === "" || nextHigh.trim() === "" || !Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return;
    onChange({ ...legend, range: { min: toSi(lo, unit, kind), max: toSi(hi, unit, kind) } });
  };
  const suffix = unit === "1" ? "" : ` (${unit})`;
  return (
    <FloatingCard title="Legend range" className="viewer-card viewer-legend-panel" onClose={onClose} closeLabel="Close the legend range">
      <label className="viewer-option">
        <input type="radio" name="legend-range" checked={!fixed} onChange={() => onChange({ ...legend, range: null })} />
        Values drawn ({cleanText(contour, contour.drawn.min)} to {cleanText(contour, contour.drawn.max)})
      </label>
      <label className="viewer-option">
        <input type="radio" name="legend-range" checked={fixed} onChange={() => apply(low, high)} />
        Fixed range
      </label>
      <div className="viewer-legend-range">
        <label>
          From{suffix}
          <input
            type="text"
            inputMode="decimal"
            aria-label="Legend from"
            value={low}
            onChange={(event) => {
              setLow(event.target.value);
              if (fixed) apply(event.target.value, high);
            }}
          />
        </label>
        <label>
          To{suffix}
          <input
            type="text"
            inputMode="decimal"
            aria-label="Legend to"
            value={high}
            onChange={(event) => {
              setHigh(event.target.value);
              if (fixed) apply(low, event.target.value);
            }}
          />
        </label>
      </div>
      {problem !== null && <span className="form-problem">{problem}</span>}
      <span className="viewer-hint">Values beyond a fixed range take the end colours. The range stays while you look at other runs.</span>
    </FloatingCard>
  );
}

/** What the statistics are over (M21.11, SPEC 11.3): what is drawn, one body or one face. */
export type StatisticsOver = { kind: "drawn" } | { kind: "body" | "face"; tag: number };

const overKey = (over: StatisticsOver) => (over.kind === "drawn" ? "drawn" : `${over.kind}:${over.tag}`);

function overOf(key: string): StatisticsOver {
  const [kind, tag] = key.split(":");
  const n = Number(tag);
  return (kind === "body" || kind === "face") && Number.isInteger(n) ? { kind, tag: n } : { kind: "drawn" };
}

/**
 * The statistics of the quantity drawn (M17.1), over the surface and section left drawn, or
 * (M21.11, SPEC 11.3) over one body or one face, with the mean and the integral over its area or
 * volume, the region shown in the model, and the figures as CSV.
 */
function StatisticsPanel({
  contour,
  statistics,
  over,
  choices,
  region,
  highlight,
  bodyLabels,
  lengthUnit,
  onOver,
  onHighlight,
  onClose,
}: {
  contour: Contour;
  statistics: Statistics | null;
  over: StatisticsOver;
  choices: { bodies: readonly number[]; faces: readonly number[] };
  /** Over a body or face: its statistics, or why there are none yet. */
  region: RegionStatistics | string | null;
  highlight: boolean;
  bodyLabels: ReadonlyMap<number, string>;
  lengthUnit: string;
  onOver: (next: StatisticsOver) => void;
  onHighlight: (on: boolean) => void;
  onClose: () => void;
}) {
  const bodyName = (tag: number) => bodyLabels.get(tag) ?? `Body ${tag}`;
  const overName = over.kind === "drawn" ? "What is drawn" : over.kind === "body" ? bodyName(over.tag) : `Face ${over.tag}`;
  const metres = (p: readonly number[]) => p.map((v) => fromSi(v, lengthUnit, "length"));
  const size = diagonal(contour.mesh.positions);
  const at = (position: readonly number[]) => `at (${metres(placeWithoutRoundOff(position, size)).map(shortNumber).join(", ")}) ${lengthUnit}`;
  const where = (extreme: Extreme) => {
    const on = extreme.onSection ? "on the section" : extreme.body !== null && bodyLabels.size > 1 ? `on ${bodyName(extreme.body)}` : null;
    return `${at(extreme.position)}${on === null ? "" : `, ${on}`}`;
  };
  const quantityText = contour.unit === "1" ? contour.label : `${contour.label} (${contour.unit})`;
  const value = (si: number) => fromSi(si, contour.unit, contour.kind);
  // A body's figures are over its volume, a face's over its area, in the length unit's cube or
  // square (units.json has no area or volume kind). The integral is the mean times the size, so a
  // unit with an offset (°C, °F) integrates its own values.
  const power = over.kind === "body" ? 3 : 2;
  const sizeUnit = `${lengthUnit}${power === 3 ? "³" : "²"}`;
  const sizeWord = power === 3 ? "volume" : "area";
  const figures =
    over.kind === "drawn" || region === null || typeof region === "string"
      ? null
      : (() => {
          const size = region.size * fromSi(1, lengthUnit, "length") ** power;
          const mean = region.mean === null ? null : value(region.mean);
          return { size, mean, integral: mean === null ? 0 : mean * size, integralUnit: contour.unit === "1" ? sizeUnit : `${contour.unit}·${sizeUnit}` };
        })();
  const lines = (): StatisticsLine[] => {
    if (over.kind === "drawn") {
      if (statistics === null) return [];
      return [
        { name: "largest", value: value(statistics.max.value), unit: contour.unit, at: metres(statistics.max.position) },
        { name: "smallest", value: value(statistics.min.value), unit: contour.unit, at: metres(statistics.min.position) },
        { name: "mean over the area drawn", value: statistics.mean === null ? null : value(statistics.mean), unit: contour.unit },
        { name: "points", value: statistics.points, unit: "1" },
        ...statistics.bodies.flatMap((row) => [
          { name: `smallest on ${bodyName(row.body)}`, value: value(row.min), unit: contour.unit },
          { name: `largest on ${bodyName(row.body)}`, value: value(row.max), unit: contour.unit },
        ]),
      ];
    }
    if (figures === null || region === null || typeof region === "string") return [];
    return [
      { name: "largest", value: value(region.max.value), unit: contour.unit, at: metres(region.max.position) },
      { name: "smallest", value: value(region.min.value), unit: contour.unit, at: metres(region.min.position) },
      { name: `mean over the ${sizeWord}`, value: figures.mean, unit: contour.unit },
      { name: `integral over the ${sizeWord}`, value: figures.integral, unit: figures.integralUnit },
      { name: sizeWord, value: figures.size, unit: sizeUnit },
      { name: "points", value: region.points, unit: "1" },
    ];
  };
  const save = () => {
    const csv = statisticsCsv(overName, contour.label, lines(), lengthUnit);
    saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), captureName(`statistics ${contour.label} ${overName}`, "csv"));
  };
  const canSave = over.kind === "drawn" ? statistics !== null : figures !== null;
  return (
    <FloatingCard title="Statistics" className="viewer-card viewer-statistics" onClose={onClose} closeLabel="Close the statistics">
      <div className="viewer-statistics-quantity">{quantityText}</div>
      <label className="viewer-field">
        Over
        <select aria-label="Statistics over" value={overKey(over)} onChange={(event) => onOver(overOf(event.target.value))}>
          <option value="drawn">What is drawn</option>
          {choices.bodies.length > 0 && (
            <optgroup label="Bodies">
              {choices.bodies.map((tag) => (
                <option key={tag} value={`body:${tag}`}>
                  {bodyName(tag)}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Faces">
            {choices.faces.map((tag) => (
              <option key={tag} value={`face:${tag}`}>
                Face {tag}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {over.kind === "drawn" ? (
        statistics === null ? (
          <span className="viewer-hint">Nothing is drawn. Show a body or move the cut plane.</span>
        ) : (
          <>
            <dl>
              <dt>Largest</dt>
              <dd>
                {cleanText(contour, statistics.max.value)} <span className="viewer-hint">{where(statistics.max)}</span>
              </dd>
              <dt>Smallest</dt>
              <dd>
                {cleanText(contour, statistics.min.value)} <span className="viewer-hint">{where(statistics.min)}</span>
              </dd>
              <dt>Mean over the area drawn</dt>
              <dd>{statistics.mean === null ? "None: the area drawn is zero" : shown(contour, statistics.mean)}</dd>
              <dt>Points</dt>
              <dd>{count(statistics.points)}</dd>
            </dl>
            {statistics.bodies.length > 0 && (
              <table className="viewer-statistics-bodies" aria-label="Statistics by body">
                <thead>
                  <tr>
                    <th scope="col">Body</th>
                    <th scope="col">Smallest</th>
                    <th scope="col">Largest</th>
                  </tr>
                </thead>
                <tbody>
                  {statistics.bodies.map((row) => (
                    <tr key={row.body}>
                      <th scope="row">{bodyName(row.body)}</th>
                      <td>{cleanText(contour, row.min)}</td>
                      <td>{cleanText(contour, row.max)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <span className="viewer-hint">The nodes' values on the surface{contour.cut !== null ? " and section" : ""} drawn, as the legend and probes show them.</span>
          </>
        )
      ) : region === null || typeof region === "string" ? (
        <span className="viewer-hint">{region ?? `${overName} has no elements in this run's mesh.`}</span>
      ) : (
        figures !== null && (
          <>
            <dl>
              <dt>Largest</dt>
              <dd>
                {cleanText(contour, region.max.value)} <span className="viewer-hint">{at(region.max.position)}</span>
              </dd>
              <dt>Smallest</dt>
              <dd>
                {cleanText(contour, region.min.value)} <span className="viewer-hint">{at(region.min.position)}</span>
              </dd>
              <dt>Mean over the {sizeWord}</dt>
              <dd>{figures.mean === null ? `None: the ${sizeWord} is zero` : withUnit(shortNumber(figures.mean), contour.unit)}</dd>
              <dt>Integral over the {sizeWord}</dt>
              <dd>{withUnit(figureText(figures.integral), figures.integralUnit)}</dd>
              <dt>{power === 3 ? "Volume" : "Area"}</dt>
              <dd>{withUnit(figureText(figures.size), sizeUnit)}</dd>
              <dt>Points</dt>
              <dd>{count(region.points)}</dd>
            </dl>
            <label className="viewer-option">
              <input type="checkbox" checked={highlight} onChange={(event) => onHighlight(event.target.checked)} />
              Highlight in model
            </label>
            <span className="viewer-hint">
              {over.kind === "body"
                ? "Over the body's elements, each value taken between its nodes by the element's own shape functions, on the undeformed model, hidden or not."
                : "Over the face's triangles as drawn, each value taken straight between its nodes, on the undeformed model, hidden or not."}
            </span>
          </>
        )
      )}
      {canSave && (
        <div className="viewer-path-buttons">
          <button type="button" title="Save these figures as a CSV file, in the units shown" onClick={save}>
            <FileSpreadsheet size={14} aria-hidden="true" />
            Save CSV
          </button>
        </div>
      )}
    </FloatingCard>
  );
}

/** Steps of the iso-surface's and threshold's sliders across the values drawn (M17.3). */
const VALUE_STEPS = 200;

/** A value typed in the contour's display unit, in SI, or null when it is not a number. */
function typedValue(contour: Contour, text: string): number | null {
  const value = Number(text);
  return text.trim() === "" || !Number.isFinite(value) ? null : toSi(value, contour.unit, contour.kind);
}

/** A slider over the values drawn, and a field for the value in the display unit (M17.3). */
function ValueField({
  label,
  contour,
  value,
  onChange,
}: {
  label: string;
  contour: Contour;
  value: number;
  onChange: (next: number) => void;
}) {
  const { min, max } = contour.drawn;
  const text = (si: number) => shortNumber(fromSi(si, contour.unit, contour.kind));
  const [typed, setTyped] = useState(() => text(value));
  // A move of the slider shows its value in the field.
  const [shownFor, setShownFor] = useState(value);
  if (shownFor !== value) {
    setShownFor(value);
    if (typedValue(contour, typed) !== value) setTyped(text(value));
  }
  const step = max > min ? Math.round(((value - min) / (max - min)) * VALUE_STEPS) : 0;
  const suffix = contour.unit === "1" ? "" : ` (${contour.unit})`;
  return (
    <div className="viewer-value-field">
      <label>
        {label}
        {suffix}
        <input
          type="text"
          inputMode="decimal"
          aria-label={label}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            const next = typedValue(contour, event.target.value);
            if (next !== null) onChange(next);
          }}
        />
      </label>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={0}
        max={VALUE_STEPS}
        value={Math.min(Math.max(step, 0), VALUE_STEPS)}
        disabled={!(max > min)}
        onChange={(event) => onChange(min + ((max - min) * Number(event.target.value)) / VALUE_STEPS)}
      />
    </div>
  );
}

/** The iso-surface (M17.3): where the quantity takes one value inside the model. */
function IsoPanel({
  contour,
  level,
  onChange,
  onClose,
  status,
}: {
  contour: Contour;
  level: number;
  onChange: (next: number) => void;
  onClose: () => void;
  status: string;
}) {
  return (
    <FloatingCard title="Iso-surface" className="viewer-card viewer-iso" onClose={onClose} closeLabel="Close the iso-surface">
      <ValueField label="Value" contour={contour} value={level} onChange={onChange} />
      <div className="viewer-cut-status" role="status">
        {status}
      </div>
    </FloatingCard>
  );
}

/** The threshold (M17.3): the elements whose value lies in a range, drawn solid. */
function ThresholdPanel({
  contour,
  range,
  onChange,
  onClose,
  status,
}: {
  contour: Contour;
  range: { min: number; max: number };
  onChange: (next: { min: number; max: number }) => void;
  onClose: () => void;
  status: string;
}) {
  return (
    <FloatingCard title="Threshold" className="viewer-card viewer-threshold" onClose={onClose} closeLabel="Close the threshold">
      <ValueField label="From" contour={contour} value={range.min} onChange={(min) => onChange({ ...range, min })} />
      <ValueField label="To" contour={contour} value={range.max} onChange={(max) => onChange({ ...range, max })} />
      {range.max < range.min && <span className="form-problem">The upper end must not be below the lower one.</span>}
      <div className="viewer-cut-status" role="status">
        {status}
      </div>
      <span className="viewer-hint">An element is kept when the mean of its corner nodes' values is in the range.</span>
    </FloatingCard>
  );
}

/** A cut plane across one axis (M3.4): where along the model it lies (0 at the smallest
 * coordinate, 1 at the largest) and which side it cuts away (the larger coordinates, unless
 * flipped). A saved view keeps one (M3.6). */
export type CutSetting = ViewCut;

const AXES = ["x", "y", "z"] as const;

/** Steps of the cut plane's slider across the model. */
const CUT_STEPS = 200;

/** The plane of a cut setting through a model whose extent along each axis is `box`. */
export function planeOf(setting: CutSetting, box: { lo: number[]; hi: number[] }): Plane {
  const lo = box.lo[setting.axis] ?? 0;
  const hi = box.hi[setting.axis] ?? 0;
  const offset = lo + setting.at * (hi - lo);
  const normal: [number, number, number] = [0, 0, 0];
  normal[setting.axis] = setting.flipped ? -1 : 1;
  return { normal, offset: setting.flipped ? -offset : offset };
}

/** The run's volume mesh and its fields at every node, fetched one field at a time (M3.4). */
type Volume = {
  /** The run and its result set (M21.4) the fields are of: `${runId}:${set}`. */
  runId: string;
  mesh: VolumeMesh | null;
  fields: Map<string, ResultField>;
  problem: string | null;
};

/**
 * Fetches the run's mesh and the named fields at every node of its result set `set` (M21.4), once
 * each, while `wanted` is not null; keeps what it has fetched until the run or the set changes.
 */
function useVolume(
  source: ViewerSource,
  run: string | null,
  set: number,
  wanted: readonly string[] | null,
  onSignedOut: (problem: string) => void,
): Volume | null {
  const [volume, setVolume] = useState<Volume | null>(null);
  const runId = run === null ? null : `${run}:${set}`;
  const current = volume !== null && volume.runId === runId ? volume : null;
  const asked = useRef(new Set<string>());
  const key = wanted === null ? null : wanted.join(",");
  useEffect(() => {
    if (runId === null || key === null) return;
    if (current === null) asked.current = new Set();
    const fetches: Promise<void>[] = [];
    const fail = (problem: string) =>
      setVolume((was) => ({ ...(was?.runId === runId ? was : { runId, mesh: null, fields: new Map() }), problem }));
    if (!asked.current.has("mesh")) {
      asked.current.add("mesh");
      fetches.push(
        source.runMesh(run as string).then((reply) => {
          if (reply.kind === "signedOut") return onSignedOut(reply.problem);
          if (reply.kind === "error") return fail(reply.problem);
          try {
            const mesh = parseVolumeMesh(reply.value);
            setVolume((was) => ({ ...(was?.runId === runId ? was : { runId, fields: new Map(), problem: null }), mesh }));
          } catch (error) {
            if (!(error instanceof VolumeMeshError)) throw error;
            fail(error.message);
          }
        }),
      );
    }
    for (const name of key.split(",")) {
      if (asked.current.has(name)) continue;
      asked.current.add(name);
      fetches.push(
        source.runNodeField(run as string, name, set).then((reply) => {
          if (reply.kind === "signedOut") return onSignedOut(reply.problem);
          if (reply.kind === "error") return fail(reply.problem);
          try {
            const field = parseResultFields(reply.value).fields.get(name);
            if (field === undefined) return fail(`The run's values at every node have no ${name}. Run the simulation again.`);
            setVolume((was) => {
              const base = was?.runId === runId ? was : { runId, mesh: null, problem: null };
              return { ...base, fields: new Map([...(was?.runId === runId ? was.fields : []), [name, field]]) };
            });
          } catch (error) {
            if (!(error instanceof ResultFieldsError)) throw error;
            fail(error.message);
          }
        }),
      );
    }
    void Promise.all(fetches);
  }, [source, run, set, runId, key, current, onSignedOut]);
  return current;
}

/** The result sets of a run of load cases an XY plot reads (M21.5, ADR-319): each set's fields of
 * `names` on the run's surface, and whether one could not be read. */
type SetFields = {
  runId: string;
  sets: ReadonlyMap<number, { names: ReadonlySet<string>; fields: ResultFields }>;
  problem: string | null;
};

/**
 * Reads the surface fields `names` of each of `sets` of run `run`, one set after another, keeping
 * only those fields of each file: the XY plot's curves at probes and over faces (M21.5, ADR-319).
 * A set read for fewer names is read again when more are asked for. Gives what is read so far,
 * how many sets are still to read, and a problem that stops the reading.
 */
function useSetFields(
  source: ViewerSource,
  run: string | null,
  sets: readonly number[] | null,
  names: readonly string[],
  onSignedOut: (problem: string) => void,
): { fields: ReadonlyMap<number, ResultFields>; reading: number; problem: string | null } {
  const [state, setState] = useState<SetFields | null>(null);
  const current = state !== null && state.runId === run ? state : null;
  const setsKey = sets === null || sets.length === 0 ? null : sets.join(",");
  const namesKey = names.join(",");
  const missing = useMemo(() => {
    if (setsKey === null || namesKey === "") return [];
    const wanted = namesKey.split(",");
    return setsKey
      .split(",")
      .map(Number)
      .filter((set) => {
        const got = current?.sets.get(set);
        return got === undefined || wanted.some((name) => !got.names.has(name));
      });
  }, [setsKey, namesKey, current]);
  const next = current?.problem ? undefined : missing[0];
  useEffect(() => {
    if (run === null || next === undefined) return;
    const wanted = namesKey.split(",");
    let live = true;
    const base = (was: SetFields | null): SetFields => (was !== null && was.runId === run ? was : { runId: run, sets: new Map(), problem: null });
    void source.runFields(run, next).then((reply) => {
      if (!live) return;
      if (reply.kind === "signedOut") return onSignedOut(reply.problem);
      if (reply.kind === "error") return setState((was) => ({ ...base(was), problem: reply.problem }));
      try {
        const parsed = parseResultFields(reply.value);
        const kept = new Map([...parsed.fields].filter(([name]) => wanted.includes(name)));
        setState((was) => {
          const b = base(was);
          return { ...b, sets: new Map(b.sets).set(next, { names: new Set(wanted), fields: { vertexCount: parsed.vertexCount, fields: kept } }) };
        });
      } catch (error) {
        if (!(error instanceof ResultFieldsError)) throw error;
        setState((was) => ({ ...base(was), problem: error.message }));
      }
    });
    return () => {
      live = false;
    };
  }, [source, run, next, namesKey, onSignedOut]);
  const fields = useMemo(() => new Map([...(current?.sets ?? new Map()).entries()].map(([set, got]) => [set, got.fields])), [current]);
  return { fields, reading: current?.problem ? 0 : missing.length, problem: current?.problem ?? null };
}

/** The box around a volume mesh's nodes. */
export function boxOf(mesh: VolumeMesh): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let n = 0; n < mesh.nodeCount; n++) {
    for (let axis = 0; axis < 3; axis++) {
      const v = mesh.positions[n * 3 + axis] ?? 0;
      if (v < (lo[axis] ?? v)) lo[axis] = v;
      if (v > (hi[axis] ?? v)) hi[axis] = v;
    }
  }
  return { lo, hi };
}

/** The box around a display mesh's vertices, in metres: where a cut plane through the geometry
 * or mesh lies (the run's volume mesh decides for results). */
export function boxOfPositions(positions: Float32Array): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const v = positions[i] ?? 0;
    const axis = i % 3;
    if (v < (lo[axis] ?? v)) lo[axis] = v;
    if (v > (hi[axis] ?? v)) hi[axis] = v;
  }
  return { lo, hi };
}

/** The render modes, in the order F6 moves through them (M19.11d). */
export const DISPLAY_STYLES: { style: DisplayStyle; label: string }[] = [
  { style: "shadedEdges", label: "Shaded with edges" },
  { style: "shaded", label: "Shaded" },
  { style: "transparent", label: "See-through" },
  { style: "hiddenLines", label: "Hidden lines" },
];

/** A volume in metres³ in the cube of a length unit (as the import's preview gives it). */
function volumeIn(volume: number, lengthUnit: string): number {
  return volume / toSi(1, lengthUnit, "length") ** 3;
}

/** Why a filter does not apply now, for its tooltip; null when it does. */
export function whyNot(
  filter: SelectionFilter,
  apply: readonly SelectionFilter[],
  takes: readonly SelectionFilter[] | null,
  edgesKnown: boolean,
): string | null {
  if (apply.includes(filter)) return null;
  if (takes !== null && !takes.includes(filter)) {
    const names = takes.map((t) => filterEntry(t).many);
    return `The open panel takes ${names.join(" or ")} only.`;
  }
  if (!edgesKnown) return "This geometry was imported before edges could be picked. Upload the STEP file again to pick edges and vertices.";
  return "Edges and vertices are picked on the geometry, not on a mesh. Open the geometry or a setup item to pick them.";
}

/**
 * The selection filter, the viewer's own toolbar at its top left (SPEC 3.3, 13.1; M19.11a), over
 * the hover line: one button for each of
 * bodies, faces, edges and vertices, the one in force pressed. A filter that does not apply now
 * is greyed and says why; when only one applies it is in force by itself.
 */
function FilterTools({
  apply,
  inForce,
  takes,
  edgesKnown,
  onChoose,
}: {
  apply: readonly SelectionFilter[];
  inForce: SelectionFilter | null;
  takes: readonly SelectionFilter[] | null;
  edgesKnown: boolean;
  onChoose: (filter: SelectionFilter) => void;
}) {
  return (
    <fieldset className="viewer-filter">
      <legend className="visually-hidden">Selection filter</legend>
      {SELECTION_FILTERS.map((entry) => {
        const why = whyNot(entry.id, apply, takes, edgesKnown);
        const Icon = entry.icon;
        const alone = apply.length === 1 && why === null;
        return (
          <button
            key={entry.id}
            type="button"
            className="viewer-filter-tool"
            aria-pressed={inForce === entry.id}
            aria-keyshortcuts={`${entry.shortcut} ${entry.digit}`}
            disabled={why !== null}
            title={
              why ?? `${entry.tooltip} (${entry.shortcut} or ${entry.digit})${alone ? ". The only filter the open panel takes" : ""}`
            }
            onClick={() => onChoose(entry.id)}
          >
            <Icon size={16} aria-hidden="true" />
            {/* An icon in the strip, its name in the tooltip and for a screen reader (M25.7b). */}
            <span className="ui-vh">{entry.name}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

/**
 * What is selected, entity by entity with its size, and the total (SPEC 3.5, 13.10: I; Ansys's
 * Selection Information): bodies with their volume and faces, faces with their type, area and
 * radius, edges with their length, vertices with their position.
 */
function SelectionInformation({
  filter,
  tags,
  model,
  bodyLabels,
  vertices,
  lengthUnit,
  areaUnit,
  onClose,
}: {
  filter: SelectionFilter;
  tags: readonly number[];
  model: Model;
  /** What each body is called: the setup's names over the file's (M20.10e). */
  bodyLabels: ReadonlyMap<number, string>;
  vertices: readonly Vertex[];
  lengthUnit: string;
  areaUnit: string;
  onClose: () => void;
}) {
  const entry = filterEntry(filter);
  const length = (metres: number) => shortNumber(fromSi(metres, lengthUnit, "length"));
  const multiBody = model.bodies.length > 1;
  const bodyName = (tag: number) => bodyLabels.get(tag) ?? `Body ${tag}`;
  let head: string[] = [];
  let rows: { key: number; cells: string[] }[] = [];
  let total: string | null = null;
  if (filter === "bodies") {
    head = ["Body", `Volume (${lengthUnit}³)`, "Faces"];
    const records = tags.flatMap((tag) => {
      const body = model.bodyRecords.get(tag);
      return body === undefined ? [] : [body];
    });
    rows = records.map((body) => ({
      key: body.tag,
      cells: [bodyName(body.tag), shortNumber(volumeIn(body.volume, lengthUnit)), String(body.faces.length)],
    }));
    total = `${shortNumber(volumeIn(records.reduce((sum, b) => sum + b.volume, 0), lengthUnit))} ${lengthUnit}³ in all`;
  } else if (filter === "faces") {
    const faces = tags.flatMap((tag) => {
      const face = model.faces.get(tag);
      return face === undefined ? [] : [face];
    });
    // The kernel's radius of a cylinder, a sphere or a torus's tube, as Measure gives it (M22.37).
    const round = faces.some((face) => face.radius !== undefined);
    head = ["Face", "Type", ...(round ? [`Radius (${lengthUnit})`] : []), `Area (${areaUnit})`, ...(multiBody ? ["Body"] : [])];
    rows = faces.map((face) => ({
      key: face.tag,
      cells: [
        String(face.tag),
        faceTypes[face.type],
        ...(round ? [face.radius === undefined ? "–" : length(face.radius)] : []),
        shortNumber(fromSi(face.area, areaUnit, "area")),
        ...(multiBody ? [face.bodies.map(bodyName).join(" and ")] : []),
      ],
    }));
    total = `${shortNumber(fromSi(faces.reduce((sum, f) => sum + f.area, 0), areaUnit, "area"))} ${areaUnit} in all`;
  } else if (filter === "edges") {
    head = ["Edge", `Length (${lengthUnit})`, "Faces"];
    const edges = tags.flatMap((tag) => {
      const edge = model.edges?.find((e) => e.tag === tag);
      return edge === undefined ? [] : [edge];
    });
    rows = edges.map((edge) => ({ key: edge.tag, cells: [String(edge.tag), length(edge.length), edge.faces.join(", ")] }));
    total = `${length(edges.reduce((sum, e) => sum + e.length, 0))} ${lengthUnit} in all`;
  } else {
    head = ["Vertex", `x (${lengthUnit})`, `y (${lengthUnit})`, `z (${lengthUnit})`];
    rows = tags.flatMap((tag) => {
      const vertex = vertices.find((v) => v.tag === tag);
      return vertex === undefined ? [] : [{ key: tag, cells: [String(tag), ...vertex.position.map(length)] }];
    });
  }
  return (
    <FloatingCard title="Selection information" className="viewer-card viewer-information" onClose={onClose} closeLabel="Close the selection information">
      {rows.length === 0 ? (
        <span className="viewer-hint">
          No {entry.many} selected. Click {entry.one === "edge" ? "an edge" : `a ${entry.one}`} to select it, or press Ctrl+A to select all shown.
        </span>
      ) : (
        <>
          <div className="viewer-information-count">
            {rows.length === 1 ? `1 ${entry.one}` : `${rows.length} ${entry.many}`}
            {total !== null ? `, ${total}` : ""}
          </div>
          <table className="viewer-statistics-bodies" aria-label={`The selected ${entry.many}`}>
            <thead>
              <tr>
                {head.map((cell) => (
                  <th key={cell} scope="col">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.cells[0]}</th>
                  {row.cells.slice(1).map((cell, k) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the columns are fixed for a filter.
                    <td key={k}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </FloatingCard>
  );
}

/** What the panel says when a way to expand found nothing to add. */
const NOTHING_ADDED: Record<ExpandHow, string> = {
  adjacent: "No face to add: no face shown meets the selection within the angle limit.",
  limits: "No face to add: no face shown meets the selection within the angle limit.",
  blends: "No fillet to add: no fillet shown is joined to the selection.",
  area: "No face to add: no other face shown has the area of a face selected.",
  radius: "No face to add: no other face shown has the radius of a face selected.",
};

/** What the last expand did, said under the panel's buttons; null before the first. */
type ExpandOutcome = { kind: "added"; count: number; how: ExpandHow } | { kind: "problem"; problem: string };

/** The panels the viewer opens over the model, one at a time. */
type ViewerPanel = "bodies" | "views" | "style" | "information" | "expand" | "measure" | "mass";

/**
 * The ways to expand a face selection (SPEC 3.3; M19.11c, ADR-201; M22.9, ADR-335): Extend to
 * adjacent, Extend to limits (the tangent chain), Flood blends, same area, same fillet radius.
 */
export type ExpandHow = "adjacent" | "limits" | "blends" | "area" | "radius";

/** What each way that follows the angle limit is called, on the panel and the right click's menu. */
const EXTEND_NAMES = { adjacent: "Extend to adjacent", limits: "Extend to limits", blends: "Flood blends" } as const;

/** What each of them adds, as the panel's and the menu's tooltips say it. */
const EXTEND_TITLES = {
  adjacent: "Add the faces that meet the selection along an edge, bending by no more than the angle limit: one step at a time",
  limits:
    "Add the faces that meet the selection smoothly, bending by no more than the angle limit, and those that meet them in turn, until none is left",
  blends:
    "Add the fillets joined to the selection, and the fillets joined to them: faces with a radius that meet the faces on both sides within the angle limit, not a hole's or a shaft's wall",
} as const;

/** Each one's icon. */
const EXTEND_ICONS = { adjacent: StepForward, limits: Spline, blends: Droplets } as const;

/**
 * Expand selection (SPEC 3.3, L2; M19.11c, ADR-201; M22.9, ADR-335): add to the faces selected the
 * faces they meet smoothly, bending by no more than the angle limit, once (Extend to adjacent) or
 * with those that meet them in turn until none is left (Extend to limits); or the fillets joined
 * to them and to each other (Flood blends); or every face shown of the same area as a face
 * selected; or (M20.10d) every face shown of the same fillet radius as a face selected.
 */
function ExpandPanel({
  count,
  limitText,
  onLimitText,
  outcome,
  busy,
  onExpand,
  onClose,
}: {
  /** How many faces are selected. */
  count: number;
  limitText: string;
  onLimitText: (text: string) => void;
  outcome: ExpandOutcome | null;
  busy: boolean;
  onExpand: (how: ExpandHow) => void;
  onClose: () => void;
}) {
  const limit = tangentLimitOf(limitText);
  const none = count === 0;
  return (
    <FloatingCard title="Expand selection" className="viewer-card viewer-expand" onClose={onClose} closeLabel="Close expand selection">
      <div className="viewer-expand-row">
        {(["adjacent", "limits", "blends"] as const).map((how) => {
          const Icon = EXTEND_ICONS[how];
          return (
            <button key={how} type="button" disabled={none || limit === null || busy} title={EXTEND_TITLES[how]} onClick={() => onExpand(how)}>
              <Icon size={14} aria-hidden="true" />
              {EXTEND_NAMES[how]}
            </button>
          );
        })}
      </div>
      <div className="viewer-expand-row">
        <span className="viewer-expand-limit">
          <label htmlFor="viewer-expand-limit">Angle limit</label>
          <input
            id="viewer-expand-limit"
            type="text"
            inputMode="decimal"
            value={limitText}
            aria-invalid={limit === null}
            aria-describedby={limit === null ? "viewer-expand-limit-problem" : undefined}
            onChange={(event) => onLimitText(event.target.value)}
          />
          <span aria-hidden="true">°</span>
        </span>
      </div>
      {limit === null && (
        <span className="form-problem" id="viewer-expand-limit-problem">
          Type an angle from {TANGENT_LIMIT_RANGE.min} to {TANGENT_LIMIT_RANGE.max}°.
        </span>
      )}
      <div className="viewer-expand-row">
        <button
          type="button"
          disabled={none || busy}
          title={`Add every face shown whose area is that of a selected face, within ${SAME_AREA_TOLERANCE * 100} %`}
          onClick={() => onExpand("area")}
        >
          <Equal size={14} aria-hidden="true" />
          Same area
        </button>
        <button
          type="button"
          disabled={none || busy}
          title={`Add every face shown whose radius is that of a selected fillet, cylinder or sphere, within ${SAME_RADIUS_TOLERANCE * 100} %`}
          onClick={() => onExpand("radius")}
        >
          <CircleDot size={14} aria-hidden="true" />
          Same fillet radius
        </button>
      </div>
      <span className="viewer-hint" aria-live="polite">
        {none
          ? "Select a face first."
          : busy
            ? "Finding the faces…"
            : outcome === null
              ? `Adds to the ${count === 1 ? "face" : `${count} faces`} selected. Hidden bodies are left out.`
              : outcome.kind === "problem"
                ? outcome.problem
                : outcome.count === 0
                  ? NOTHING_ADDED[outcome.how]
                  : `Added ${outcome.count === 1 ? "1 face" : `${outcome.count} faces`}.`}
      </span>
    </FloatingCard>
  );
}

/** The display styles, one radio each (UI redesign). */
/**
 * The right click's menu (M19.11b, SimScale's conventions): Invert selection, and Select other,
 * which lists what the filter picks under the pointer, nearest first, so a face behind another
 * can be picked. Hovering an entry lights it on the model; choosing one adds or removes it as a
 * click would. Closed by Escape, a choice or a press anywhere else. With a face selection and in
 * Advanced mode it also offers Expand selection (M19.11c, M22.9): Extend to adjacent, Extend to
 * limits and Flood blends, within the angle limit the Expand panel holds, and to faces of the same
 * area or fillet radius.
 */
function SelectionMenu({
  menu,
  area,
  filter,
  selected,
  describe,
  onInvert,
  onExpand,
  onPick,
  onHover,
  onClose,
}: {
  menu: ViewerMenu;
  /** The viewer's size in CSS pixels. */
  area: { width: number; height: number };
  filter: SelectionFilter;
  selected: ReadonlySet<number>;
  describe: (tag: number) => string;
  /** Inverts the selection; absent in Simple mode, Invert being an L2 command (SPEC 3.3, M20.10d). */
  onInvert?: (() => void) | undefined;
  /** Expands the selection; absent where expand does not apply. */
  onExpand?: ((how: ExpandHow) => void) | undefined;
  onPick: (tag: number) => void;
  onHover: (tag: number | null) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const entry = filterEntry(filter);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const away = (event: PointerEvent) => {
      if (event.target instanceof Node && box.current?.contains(event.target)) return;
      close.current();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, []);
  /** Up and down move between the entries, lighting each on the model. */
  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = all[(at + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length];
    next?.focus();
    const tag = Number(next?.dataset.tag);
    onHover(Number.isFinite(tag) && next?.dataset.tag !== undefined ? tag : null);
  };
  // Kept inside the viewer: opened near the right or bottom edge, it opens to the left or upwards.
  const style: { left?: number; right?: number; top?: number; bottom?: number } = {};
  if (area.width > 0 && menu.x > area.width - 280) style.right = area.width - menu.x;
  else style.left = menu.x;
  if (area.height > 0 && menu.y > area.height / 2) style.bottom = area.height - menu.y;
  else style.top = menu.y;
  return (
    <div className="viewer-menu" role="menu" aria-label="Selection" ref={box} style={style} onKeyDown={onKey} onPointerLeave={() => onHover(null)}>
      {onInvert !== undefined && (
        <button type="button" role="menuitem" className="menu-item" onClick={onInvert}>
          <ArrowRightLeft size={14} aria-hidden="true" />
          Invert selection
        </button>
      )}
      {onExpand !== undefined && (
        <>
          {(["adjacent", "limits", "blends"] as const).map((how) => {
            const Icon = EXTEND_ICONS[how];
            return (
              <button key={how} type="button" role="menuitem" className="menu-item" title={EXTEND_TITLES[how]} onClick={() => onExpand(how)}>
                <Icon size={14} aria-hidden="true" />
                {EXTEND_NAMES[how]}
              </button>
            );
          })}
          <button type="button" role="menuitem" className="menu-item" onClick={() => onExpand("area")}>
            <Equal size={14} aria-hidden="true" />
            Expand to faces of the same area
          </button>
          <button type="button" role="menuitem" className="menu-item" onClick={() => onExpand("radius")}>
            <CircleDot size={14} aria-hidden="true" />
            Expand to fillets of the same radius
          </button>
        </>
      )}
      <hr className="menu-separator" />
      <div className="menu-heading" role="presentation">
        Select other
      </div>
      <div className="menu-note" role="presentation">
        {menu.under.length === 0
          ? `No ${entry.one} under the pointer.`
          : `${entry.many[0]?.toUpperCase()}${entry.many.slice(1)} under the pointer, front first:`}
      </div>
      {menu.under.map((tag) => (
        <button
          key={tag}
          type="button"
          role="menuitemcheckbox"
          className="menu-item"
          aria-checked={selected.has(tag)}
          data-tag={tag}
          onPointerEnter={() => onHover(tag)}
          onClick={() => onPick(tag)}
        >
          <Check size={14} aria-hidden="true" className={selected.has(tag) ? undefined : "viewer-menu-unchecked"} />
          <span className="menu-label">{describe(tag)}</span>
        </button>
      ))}
    </div>
  );
}

function StylePanel({ style, onChange }: { style: DisplayStyle; onChange: (next: DisplayStyle) => void }) {
  return (
    <FloatingCard title="Display style" className="viewer-card viewer-styles">
      {DISPLAY_STYLES.map((option) => (
        <label key={option.style} className="viewer-option">
          <input
            type="radio"
            name="display-style"
            checked={style === option.style}
            onChange={() => onChange(option.style)}
          />
          {option.label}
        </label>
      ))}
    </FloatingCard>
  );
}

function CutPanel({
  setting,
  onChange,
  onClose,
  where,
  status,
}: {
  setting: CutSetting;
  onChange: (next: CutSetting) => void;
  onClose: () => void;
  /** The plane's position along its axis, in display units. */
  where: string | null;
  status: string;
}) {
  return (
    <FloatingCard title="Section" label="Cut plane" className="viewer-card viewer-cut" onClose={onClose} closeLabel="Remove the cut plane">
      <div className="viewer-cut-row">
        <span>Across</span>
        {AXES.map((name, axis) => (
          <label key={name}>
            <input
              type="radio"
              name="cut-axis"
              checked={setting.axis === axis}
              onChange={() => onChange({ ...setting, axis: axis as CutSetting["axis"] })}
            />
            {name}
          </label>
        ))}
      </div>
      <label className="viewer-cut-row">
        <span>Position</span>
        <input
          type="range"
          min={0}
          max={CUT_STEPS}
          value={Math.round(setting.at * CUT_STEPS)}
          onChange={(event) => onChange({ ...setting, at: Number(event.target.value) / CUT_STEPS })}
        />
      </label>
      <div className="viewer-cut-row">
        <span>{where ?? ""}</span>
        <label>
          <input
            type="checkbox"
            checked={setting.flipped}
            onChange={(event) => onChange({ ...setting, flipped: event.target.checked })}
          />
          Keep the other side
        </label>
      </div>
      <div className="viewer-cut-status" role="status">
        {status}
      </div>
    </FloatingCard>
  );
}

/** The geometry's bodies, each with a checkbox to show or hide it (M3.6), its colour (M20.10e),
 * a button that draws it see-through (M22.8) and a button that shows it alone. The last body
 * shown cannot be hidden, so the model never disappears. */
function BodiesPanel({
  bodies,
  labels,
  colours,
  hidden,
  onChange,
  onIsolate,
  seeThrough,
  onSeeThroughChange,
}: {
  bodies: readonly number[];
  labels: ReadonlyMap<number, string>;
  /** Each body's colour from the setup, "#rrggbb"; a body not listed is the viewer's grey. */
  colours: ReadonlyMap<number, string>;
  hidden: ReadonlySet<number>;
  onChange: (next: Set<number>) => void;
  onIsolate: (tag: number) => void;
  /** The bodies drawn see-through on their own, whatever the render mode. */
  seeThrough: ReadonlySet<number>;
  onSeeThroughChange: (next: Set<number>) => void;
}) {
  const shownCount = bodies.length - hidden.size;
  return (
    <FloatingCard title="Bodies" className="viewer-card viewer-bodies">
      <ul>
        {bodies.map((tag) => {
          const shown = !hidden.has(tag);
          const label = labels.get(tag) ?? `Body ${tag}`;
          const alone = shownCount === 1 && shown;
          return (
            <li key={tag} className="viewer-bodies-row">
              <label>
                <input
                  type="checkbox"
                  checked={shown}
                  disabled={shown && shownCount === 1}
                  onChange={(event) => {
                    const next = new Set(hidden);
                    if (event.target.checked) next.delete(tag);
                    else next.add(tag);
                    onChange(next);
                  }}
                />
                <span className="body-swatch" style={{ background: colours.get(tag) ?? BODY_GREY }} aria-hidden="true" />
                {label}
              </label>
              <button
                type="button"
                className="viewer-bodies-clear"
                aria-pressed={seeThrough.has(tag)}
                title={
                  seeThrough.has(tag)
                    ? `Draw ${label} solid again`
                    : `Draw ${label} see-through, in any render mode. It is still picked, meshed and solved.`
                }
                aria-label={`Draw ${label} see-through`}
                onClick={() => {
                  const next = new Set(seeThrough);
                  if (next.has(tag)) next.delete(tag);
                  else next.add(tag);
                  onSeeThroughChange(next);
                }}
              >
                <Blend size={14} aria-hidden="true" />
                See-through
              </button>
              <button
                type="button"
                className="viewer-bodies-isolate"
                disabled={alone}
                title={alone ? `${label} is the only body shown` : `Show ${label} alone (Ctrl+F9 does the same for the bodies selected)`}
                aria-label={`Show ${label} alone`}
                onClick={() => onIsolate(tag)}
              >
                Isolate
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" disabled={hidden.size === 0} onClick={() => onChange(new Set())}>
        Show all
      </button>
    </FloatingCard>
  );
}

/** The simulation's saved views (M3.6): click one to go back to it; save the current view
 * under a name (the same name replaces that view). */
function ViewsPanel({
  list,
  onApply,
  onSave,
  onDelete,
}: {
  list: ReturnType<typeof useViews>["list"];
  onApply: (view: SavedView) => void;
  onSave: (name: string) => Promise<string | null>;
  onDelete: (view: SavedView) => Promise<string | null>;
}) {
  // An account held to reading (M22.2): what writes here is greyed, with the reason.
  const held = useHeld();
  const [name, setName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (work: Promise<string | null>) => {
    setBusy(true);
    setNote(await work);
    setBusy(false);
  };
  const trimmed = name.trim();
  return (
    <FloatingCard title="Saved views" className="viewer-card viewer-views">
      {list.kind === "loading" && <Loading label="Loading the saved views…" lines={2} compact />}
      {list.kind === "failed" && <span className="form-problem">{list.problem}</span>}
      {list.kind === "ok" && list.views.length === 0 && (
        <span className="viewer-hint">No saved views yet. Name the current view and save it.</span>
      )}
      {list.kind === "ok" && list.views.length > 0 && (
        <ul>
          {list.views.map((view) => (
            <li key={view.id}>
              <button type="button" className="viewer-view-name" onClick={() => onApply(view)}>
                {view.name}
              </button>
              <button
                type="button"
                aria-label={`Delete the view "${view.name}"`}
                {...heldProps(held, busy)}
                onClick={() => void act(onDelete(view))}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="viewer-views-save"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed !== "") void act(onSave(trimmed));
        }}
      >
        <input
          type="text"
          aria-label="View name"
          placeholder="View name"
          maxLength={100}
          value={name}
          onChange={(event) => setName(event.target.value)}
          {...heldProps(held)}
        />
        <button type="submit" {...heldProps(held, busy || trimmed === "")}>
          Save view
        </button>
      </form>
      {note !== null && <span className="viewer-views-note" role="status">{note}</span>}
    </FloatingCard>
  );
}

export function Viewer({
  geometry,
  mesh = null,
  result = null,
  selection,
  onSelectionChange,
  takes = null,
  filter = "faces",
  onFilterChange = ignoreFilter,
  edgeSelection = NO_EDGES,
  onEdgeSelectionChange = ignoreEdges,
  bodySelection = NO_EDGES,
  onBodySelectionChange = ignoreEdges,
  vertexSelection = NO_EDGES,
  onVertexSelectionChange = ignoreEdges,
  simulationId = null,
  onResultChange,
  onSignedOut,
  source = OWNER_SOURCE,
  triad = null,
  preview = null,
  resultPanels = NO_PANELS,
  onResultPanelsChange,
  capture,
  tools,
  fullScreen,
  bodies = null,
  selectedColours = NO_COLOURS,
  preparationId = null,
  splitPlane = null,
  region = null,
  quality = null,
  lines = null,
  symbols = null,
  place = null,
}: {
  /** The geometry to draw; a shared run's page passes what it knows of it (M8.7). */
  geometry: Pick<GeometryView, "id" | "status" | "scaling"> | null;
  /** A ready analysis mesh of the geometry to draw instead of the geometry itself. */
  mesh?: MeshView | null;
  /** A succeeded run of the geometry whose results to draw instead of the geometry or mesh. */
  result?: ResultDisplay | null;
  /** The faces selected. */
  selection: ReadonlySet<number>;
  onSelectionChange: (next: Set<number>, gesture?: PickGesture) => void;
  /**
   * What the open panel takes from the viewer (M19.11a): the filters it allows, or null when it
   * takes nothing in particular and every filter the model can pick applies.
   */
  takes?: readonly SelectionFilter[] | null;
  /** The selection filter last chosen; the viewer picks with it when it applies (M19.11a). */
  filter?: SelectionFilter;
  onFilterChange?: (next: SelectionFilter) => void;
  /** The geometry's edges selected (M2.8), picked while the filter is edges. */
  edgeSelection?: ReadonlySet<number>;
  onEdgeSelectionChange?: (next: Set<number>, gesture?: PickGesture) => void;
  /** The bodies and vertices selected (M19.11a), picked while the filter is bodies or vertices. */
  bodySelection?: ReadonlySet<number>;
  onBodySelectionChange?: (next: Set<number>, gesture?: PickGesture) => void;
  vertexSelection?: ReadonlySet<number>;
  onVertexSelectionChange?: (next: Set<number>, gesture?: PickGesture) => void;
  /** The open simulation, whose saved views the viewer lists (M3.6); null for none. */
  simulationId?: string | null;
  /** Shows another quantity, deformation or mode, when a saved view brings them back. */
  onResultChange?: (next: Pick<ResultDisplay, "quantity" | "deformation" | "mode" | "set" | "components" | "legend" | "safety">) => void;
  onSignedOut: (problem: string) => void;
  /** Where the topology and the run's files are read from: the owner's routes unless given. */
  source?: ViewerSource;
  /**
   * A coordinate system to draw as three arrows from its origin (M16.1), x red, y green and z
   * blue as in the view triad; origin in metres. Null for none.
   */
  triad?: { origin: [number, number, number]; axes: Axes } | null;
  /**
   * The browser's picture of a file just chosen (M16.3, ADR-140), drawn while there is no
   * geometry yet or it imports. Its faces are the browser's own, so it cannot be picked.
   */
  preview?: DisplayMesh | null;
  /** The result panels open over the viewer (M17.1), which the ribbon opens and closes. */
  resultPanels?: ReadonlySet<ResultPanel>;
  onResultPanelsChange?: (next: Set<ResultPanel>) => void;
  /** Set to the result view's screenshot and video capture while results are drawn (M17.2). */
  capture?: MutableRefObject<ViewerCapture | null>;
  /** Set to the viewer's tools the ribbon works (close of M17). */
  tools?: MutableRefObject<ViewerTools | null>;
  /** The viewer alone on the screen (SPEC 13.1, F11; M19.2c): whether it is, and the toggle. */
  fullScreen?: { on: boolean; onToggle: () => void };
  /** The setup's names, colours and densities of the bodies (M20.10e); null without a setup. */
  bodies?: ViewerBodies | null;
  /**
   * Selected faces drawn in a colour of their own in place of the selection's blue: the face of a
   * shown bond that follows the other, pink (SPEC 7.1 UX item 2, M20.13b). Face tag to "#rrggbb".
   */
  selectedColours?: ReadonlyMap<number, string>;
  /**
   * The preparation of the geometry whose tags what is drawn carries (SPEC 3.8, M20.10b): the open
   * simulation's, a mesh's or a run's mesh's, or the new one while a mapping report is read; its
   * own display mesh is drawn for the geometry. Null for the geometry's own files, its first
   * preparation's.
   */
  preparationId?: string | null;
  /** Split by plane's plane (M20.10c), in metres, drawn over the model while its panel is open; null for none. */
  splitPlane?: Plane | null;
  /** A mesh's sphere or box of influence (M20.10f), in metres, drawn while its panel is open; null for none. */
  region?: RegionDrawn | null;
  /** The mesh's quality view (M20.9c), drawn over the mesh shown; null while it is off. */
  quality?: ViewerQuality | null;
  /** The setup's classification lines for the Linearize panel (M21.1); null without a setup. */
  lines?: ViewerLines | null;
  /**
   * The setup whose supports and loads are drawn as symbols on the geometry or its mesh (M22.22);
   * null where they do not belong: without a setup, or on another preparation than its own.
   */
  symbols?: ViewerSymbols | null;
  /**
   * A place a finding of the geometry check names (M22.38): the camera turns to it when it is given,
   * and a label marks it until it is taken back. A new object asks again.
   */
  place?: ViewerPlace | null;
}) {
  const canvasHost = useRef<HTMLDivElement>(null);
  const legendCard = useRef<HTMLElement>(null);
  const toolStrip = useRef<HTMLDivElement>(null);
  const cardsHost = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  // Where the person dragged the tools' cards to (M22.29), until the page is loaded again.
  const [cardPlaces] = useState<CardPlaces>(() => new Map());
  const view = useRef<ModelView | null>(null);
  const [webgl, setWebgl] = useState(true);
  const [graphicsLost, setGraphicsLost] = useState(false);
  const [load, setLoad] = useState<Load>({ kind: "none" });
  const [hovered, setHovered] = useState<number | null>(null);
  /** Probed surface vertices of the run shown, in the order they were placed. */
  const [probes, setProbes] = useState<number[]>([]);
  /** The XY plot's curves (M21.5, ADR-319), in the order they were added, and the next curve's key. */
  const [xyCurves, setXyCurves] = useState<XyCurve[]>([]);
  const nextCurve = useRef(1);
  /** The path plot's points (M21.5), whether a click places the next one, and the samples asked for. */
  const [pathRows, setPathRows] = useState<PathRow[]>([]);
  const [pathPicking, setPathPicking] = useState(false);
  const [samplesText, setSamplesText] = useState(String(DEFAULT_SAMPLES));
  /** Where a click picks a path point, read through a ref so the scene is not made again. */
  const pointPicked = useRef<(point: PickedPoint) => void>(() => undefined);
  /** Linearize (M21.1): the line shown, which of its ends a click places, and the graph's column. */
  const [lineChosen, setLineChosen] = useState<string | null>(null);
  const [linePicking, setLinePicking] = useState<LineEnd | null>(null);
  /** Null until one is chosen: the equivalent stress the line's method reads its ratios in. */
  const [lineColumn, setLineColumn] = useState<LineColumn | null>(null);
  /** Why Through the wall drew nothing, until the line changes. */
  const [lineNote, setLineNote] = useState<string | null>(null);
  const [extremes, setExtremes] = useState(true);
  /** The cut plane on the results, or null for none (M3.4). */
  const [cutSetting, setCutSetting] = useState<CutSetting | null>(null);
  /** Hidden bodies of the geometry shown (M3.6), and faces hidden on their own (M19.11d). */
  const [hiddenBodies, setHiddenBodies] = useState<ReadonlySet<number>>(new Set());
  const [hiddenOwnFaces, setHiddenOwnFaces] = useState<ReadonlySet<number>>(new Set());
  /** Bodies drawn see-through on their own (M22.8), kept as the hidden bodies are. */
  const [seeThroughBodies, setSeeThroughBodies] = useState<ReadonlySet<number>>(new Set());
  /** Why the last key to hide or isolate changed nothing, said for a few seconds (M19.11d). */
  const [hidingNote, setHidingNote] = useState<string | null>(null);
  const [panel, setPanel] = useState<ViewerPanel | null>(null);
  /** Whether a left drag draws a box (M19.11b), and the right click's menu while it is open. */
  const [boxing, setBoxing] = useState(false);
  const [menu, setMenu] = useState<ViewerMenu | null>(null);
  /** Expand selection (M19.11c): the angle limit as typed, what the last expand did and for
   * which selection, and whether one is still finding its faces. */
  const [limitText, setLimitText] = useState(String(DEFAULT_TANGENT_LIMIT));
  const [expanded, setExpanded] = useState<{ outcome: ExpandOutcome; selection: ReadonlySet<number> } | null>(null);
  const [expanding, setExpanding] = useState(false);
  const interfaceMode = useMode();
  const [style, setStyle] = useState<DisplayStyle>("shadedEdges");
  // Set once the scene exists, so the view cube and triad can follow its camera.
  const [subscribe, setSubscribe] = useState<CameraSubscribe | null>(null);
  // Loaded when the panel opens, so opening a simulation asks nothing more of the API.
  const views = useViews(panel === "views" ? simulationId : null, onSignedOut);
  const areaUnit = useSystemUnit("area");

  // Drawn until the import's own model is there, and only before it.
  const previewing = preview !== null && webgl && (geometry === null || geometry.status === "importing");

  // The selection of each filter, and how to change it.
  type Change = (next: Set<number>, gesture?: PickGesture) => void;
  // Beside the new selection goes what the gesture named, and whether the picks are being measured (M22.21).
  const told = (change: Change) => (next: Set<number>, named?: Iterable<number>) => change(next, { named, measuring: panel === "measure" });
  const selections: Record<SelectionFilter, { tags: ReadonlySet<number>; onChange: (next: Set<number>, named?: Iterable<number>) => void }> = {
    bodies: { tags: bodySelection, onChange: told(onBodySelectionChange) },
    faces: { tags: selection, onChange: told(onSelectionChange) },
    edges: { tags: edgeSelection, onChange: told(onEdgeSelectionChange) },
    vertices: { tags: vertexSelection, onChange: told(onVertexSelectionChange) },
  };
  // The pick handler must see the latest selection without recreating the scene; the filter in
  // force is set below, once the model is known.
  const latest = useRef({ selections, previewing, inForce: null as SelectionFilter | null, bodies: [] as readonly number[], probing: false });
  // The Probe tool (M25.1, ADR-348 item 3): off until chosen. Whoever keeps the result panels
  // keeps it with them, so the ribbon's button shows it pressed; a viewer without them (a shared
  // run's page) keeps it itself.
  const [ownProbing, setOwnProbing] = useState(false);
  const probing = onResultPanelsChange === undefined ? ownProbing : resultPanels.has("probe");
  const setProbing = (on: boolean) => {
    if (onResultPanelsChange === undefined) return setOwnProbing(on);
    if (on === resultPanels.has("probe")) return;
    const next = new Set(resultPanels);
    if (on) next.add("probe");
    else next.delete("probe");
    onResultPanelsChange(next);
  };
  const probeTool = useRef({ probing, setProbing });
  probeTool.current = { probing, setProbing };
  latest.current = { ...latest.current, selections, previewing, probing };
  const openSymbol = useRef<(id: string) => void>(() => undefined);
  openSymbol.current = symbols?.onOpen ?? (() => undefined);

  useEffect(() => {
    const host = canvasHost.current;
    if (!host) return;
    let created: ModelView;
    let waiting: number | undefined;
    try {
      created = new ModelView(host, {
        onHover: setHovered,
        // A click toggles, with Ctrl too; with Shift it only adds (M19.11b, M22.37).
        onPick: (tag, how) => {
          const now = latest.current;
          if (now.previewing || now.inForce === null) return;
          const picked = now.selections[now.inForce];
          picked.onChange(how === undefined ? toggleFace(picked.tags, tag) : changed(picked.tags, [tag], how), [tag]);
        },
        onBox: (tags, how) => {
          const now = latest.current;
          if (now.previewing || now.inForce === null) return;
          const picked = now.selections[now.inForce];
          picked.onChange(changed(picked.tags, tags, how), tags);
        },
        onMenu: (opened) => {
          const now = latest.current;
          if (now.previewing || now.inForce === null) return;
          setMenu(opened);
        },
        // Only while the Probe tool is on (M25.1). A second click on a probed node removes its probe.
        onProbe: (vertex) => {
          if (!latest.current.probing) return;
          setProbes((was) => (was.includes(vertex) ? was.filter((v) => v !== vertex) : [...was, vertex]));
        },
        onPoint: (point) => pointPicked.current(point),
        onSymbol: (item) => openSymbol.current(item),
        onGraphics: (drawing) => {
          window.clearTimeout(waiting);
          if (drawing) setGraphicsLost(false);
          else waiting = window.setTimeout(() => setGraphicsLost(true), GRAPHICS_WAIT);
        },
      }, {
        // What stands over the canvas now: fit and reset view frame the model clear of it (M25.7b,
        // M22.29).
        cover: () => {
          const canvas = host.getBoundingClientRect();
          const boxOf = (element: Element): LabelBox => {
            const { left, top, right, bottom } = element.getBoundingClientRect();
            return { left: left - canvas.left, top: top - canvas.top, right: right - canvas.left, bottom: bottom - canvas.top };
          };
          return {
            legend: legendCard.current && boxOf(legendCard.current),
            strip: toolStrip.current && boxOf(toolStrip.current),
            cards: [...(cardsHost.current?.children ?? [])].map(boxOf),
            edges: [...(host.parentElement?.querySelectorAll(AT_THE_EDGES) ?? [])].map(boxOf),
          };
        },
      });
    } catch {
      setWebgl(false);
      return;
    }
    view.current = created;
    setSubscribe(() => (listener: Parameters<CameraSubscribe>[0]) => created.onCamera(listener));
    return () => {
      window.clearTimeout(waiting);
      created.dispose();
      view.current = null;
      setSubscribe(null);
    };
  }, []);

  // A re-import at another unit changes the scaling, and so the display mesh.
  const viewable = geometry !== null && VIEWABLE.includes(geometry.status);
  const analysis = viewable && mesh !== null && mesh.status === "ready" && mesh.geometryId === geometry.id ? mesh : null;
  const runId = viewable && result?.run.status === "succeeded" ? result.run.id : null;
  // The result set of a run of load cases drawn (M21.4, ADR-317): its own values on the same surface.
  const set = result?.set ?? 1;
  const key = viewable
    ? `${geometry.id}:${geometry.scaling}:${runId !== null ? `run:${runId}:${set}` : (analysis?.id ?? "geometry")}:${preparationId ?? "first"}`
    : null;
  const id = geometry?.id;
  // Body tags belong to one preparation of one geometry (M20.10b).
  const tagsOf = `${id}:${preparationId ?? "first"}`;
  const [bodiesOf, setBodiesOf] = useState(tagsOf);
  if (bodiesOf !== tagsOf) {
    setBodiesOf(tagsOf);
    setHiddenBodies(new Set());
    setHiddenOwnFaces(new Set());
    setSeeThroughBodies(new Set());
    // A path's points are places on one geometry; they stay from run to run of it.
    setPathRows([]);
  }
  // Probes belong to the run they were placed on, and so do the XY plot's curves.
  const [probedRun, setProbedRun] = useState(runId);
  if (probedRun !== runId) {
    setProbedRun(runId);
    setProbes([]);
    setXyCurves([]);
  }
  // A run opens with the Probe tool off (M25.1), whatever it was on the run shown before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when another run is shown, not when the tool changes
  useEffect(() => {
    probeTool.current.setProbing(false);
  }, [runId]);
  // The analysis mesh as of the key; read through a ref so its object identity does not reload.
  const analysisNow = useRef(analysis);
  analysisNow.current = analysis;
  useEffect(() => {
    if (key === null || id === undefined) {
      setLoad({ kind: "none" });
      return;
    }
    let current = true;
    const shownMesh = runId === null ? analysisNow.current : null;
    setLoad((was) => (was.kind === "shown" && was.key === key ? was : { kind: "loading" }));
    const surface =
      runId !== null
        ? source.runSurface(runId)
        : shownMesh !== null
          ? fetchMeshDisplay(shownMesh.id)
          : preparationId === null
            ? fetchDisplayMesh(id)
            : fetchPreparationDisplay(id, preparationId);
    const fields = runId !== null ? source.runFields(runId, set) : Promise.resolve(null);
    void Promise.all([surface, source.topology(id, preparationId), fields]).then(([display, topology, values]) => {
      if (!current) return;
      for (const reply of [display, topology, values]) {
        if (reply === null) continue;
        if (reply.kind === "signedOut") return onSignedOut(reply.problem);
        if (reply.kind === "error") return setLoad({ kind: "failed", problem: reply.problem });
      }
      if (display.kind !== "ok" || topology.kind !== "ok" || values?.kind === "error") return;
      try {
        const parsed = parseDisplayMesh(display.value);
        const results = values?.kind === "ok" ? parseResultFields(values.value) : null;
        const faces = new Map(topology.value.faces.map((face) => [face.tag, face]));
        const edges = topology.value.edges ?? null;
        const bodies = topology.value.bodies.map((body) => body.tag).sort((a, b) => a - b);
        const bodyRecords = new Map(topology.value.bodies.map((body) => [body.tag, body]));
        const bodyLabels = labelBodies(topology.value);
        setLoad({
          kind: "shown",
          key,
          model: { mesh: parsed, faces, edges, bodies, bodyRecords, bodyLabels, analysis: shownMesh, results },
        });
      } catch (error) {
        if (!(error instanceof DisplayMeshError || error instanceof ResultFieldsError)) throw error;
        setLoad({ kind: "failed", problem: error.message });
      }
    });
    return () => {
      current = false;
    };
  }, [key, id, runId, set, source, onSignedOut, preparationId]);

  const model = load.kind === "shown" ? load.model : null;
  latest.current.bodies = model?.bodies ?? [];
  // What each body is called: the setup's names over the file's (M20.10e).
  const labels = bodies?.labels ?? model?.bodyLabels ?? NO_LABELS;
  // Each face takes its body's colour from the setup (M20.10e); a face of two bodies, the first's.
  const colours = bodies?.colours ?? NO_COLOURS;
  // The symbols of the setup's supports and loads (M22.22), on the geometry or its mesh: never over
  // results or the mesh's quality colours, which are read by their own colours.
  const [symbolsShown, showSymbols] = useSymbolsShown();
  const takesSymbols = symbols !== null && model !== null && model.results === null && quality === null;
  const symbolSpec = takesSymbols && symbolsShown ? symbols.spec : null;
  const drawnSymbols = useMemo(() => {
    const items = model === null || symbolSpec === null ? NO_SYMBOLS : symbolsOf(symbolSpec, model, model.mesh);
    // One empty list, so that a setup without a support or load draws nothing again.
    return items.length === 0 ? NO_SYMBOLS : items;
  }, [model, symbolSpec]);
  const openRow = symbols?.open ?? "";
  const openSymbols = useMemo(() => (symbolSpec === null ? null : openItems(symbolSpec, openRow)), [symbolSpec, openRow]);
  useEffect(() => {
    if (model === null) return;
    const byFace = new Map<number, string>();
    for (const face of model.faces.values()) {
      const colour = colours.get(face.bodies[0] ?? -1);
      if (colour !== undefined) byFace.set(face.tag, colour);
    }
    // The faces an item acts on take its colour, those of the open one alone while one is open.
    const forward = drawnSymbols.filter((item) => openSymbols?.has(item.id) === true);
    for (const item of forward.length > 0 ? forward : drawnSymbols) {
      for (const tag of item.faces) byFace.set(tag, tinted(byFace.get(tag) ?? BODY_GREY, FAMILY_COLOURS[item.family], SYMBOL_TINT));
    }
    view.current?.setFaceColours(byFace, selectedColours);
  }, [model, colours, selectedColours, drawnSymbols, openSymbols]);
  // Hidden bodies the model has; a saved view may name bodies of nothing else.
  const hiddenFaces = useMemo(() => {
    if (model === null) return new Set<number>();
    const hidden = hiddenFacesOf(model.faces, hiddenBodies);
    for (const tag of hiddenOwnFaces) if (model.faces.has(tag)) hidden.add(tag);
    return hidden;
  }, [model, hiddenBodies, hiddenOwnFaces]);
  useEffect(() => {
    if (hidingNote === null) return;
    const timer = setTimeout(() => setHidingNote(null), HIDING_NOTE_MS);
    return () => clearTimeout(timer);
  }, [hidingNote]);
  useEffect(() => {
    view.current?.setHiddenFaces(hiddenFaces);
  }, [hiddenFaces]);
  // A body's own see-through (M22.8), on every model of the geometry drawn.
  const seeThroughFaces = useMemo(
    () => (model === null ? new Set<number>() : seeThroughFacesOf(model.faces, seeThroughBodies, hiddenBodies)),
    [model, seeThroughBodies, hiddenBodies],
  );
  useEffect(() => {
    view.current?.setSeeThroughFaces(seeThroughFaces);
  }, [seeThroughFaces]);
  const quantity = result?.quantity ?? "vonMises";
  const deformation = result?.deformation ?? "auto";
  const units = result?.units;
  const components = result?.components ?? null;
  const legendChoice = result?.legend ?? null;
  const runSpec = result?.run.spec;
  const runResult = result?.run.result ?? null;
  // The run's coordinate system its components are shown in (M16.2), or why it cannot be.
  const local = useMemo(() => (runSpec === undefined ? null : localOf(runSpec, components)), [components, runSpec]);
  // A modal run (M6.2) draws the shape of one mode, which is also what deforms it.
  const modal = result !== null && isModalRun(result.run);
  const mode = result?.mode ?? 1;
  // Any deformed shape can move (M17.2); a thermal run's is never deformed.
  const animate = result?.animate ?? false;
  const paused = result?.paused ?? false;
  const speed = result?.speed ?? 1;
  const exaggeration = result?.exaggeration ?? 1;
  // The safety factor tool (M21.11): its settings while the safety factor is drawn and they are
  // not the stored field's, keyed by their text so that a new copy of the same draws nothing new.
  const safetyKey = useMemo(() => {
    if (quantity !== "safetyFactor" || modal) return null;
    const settings = safetySettings(result?.safety);
    return isStoredSafety(settings) ? null : JSON.stringify(settings);
  }, [quantity, modal, result?.safety]);
  const safety = useMemo<SafetySettings | null>(() => (safetyKey === null ? null : JSON.parse(safetyKey)), [safetyKey]);
  const safetyLimits = useMemo(
    () => (safety === null || runSpec === undefined ? null : bodyLimits(runSpec, safety)),
    [safety, runSpec],
  );
  const drawn = useMemo(() => {
    if (!model?.results) return null;
    if (modal) return modeResults(model.results, mode);
    if (safety === null || safetyLimits === null) return model.results;
    if (typeof safetyLimits === "string") return safetyLimits;
    return surfaceSafety(model.results, model.mesh.faces, (tag) => model.faces.get(tag)?.bodies ?? [], safetyLimits, safety);
  }, [model, modal, mode, safety, safetyLimits]);
  const shape = useMemo(
    () =>
      model === null || drawn === null
        ? null
        : typeof drawn === "string"
          ? drawn
          : shapeOf(model.mesh, drawn, deformation, modal, exaggeration),
    [model, drawn, deformation, modal, exaggeration],
  );
  // How far each vertex moves from the shape drawn to the undeformed one, while it moves.
  const swing = useMemo(() => {
    const shown = typeof shape === "object" && shape !== null ? shape : null;
    return animate && shown !== null && shown.scale !== null && shown.displacement !== null
      ? shown.displacement.values.map((u) => (shown.scale ?? 0) * u)
      : null;
  }, [animate, shape]);

  // A cut plane needs the run's mesh, the quantity's field at every node and, to draw the
  // section on the deformed shape, the displacement too; a thermal run (M5.1) has none to ask for.
  // A modal run's are both the shown mode's field (M6.2).
  const quantityField = modal ? modeField(mode) : QUANTITIES[quantity].field;
  // The iso-surface and threshold (M17.3) and the path plot (M21.5) need the same as a cut plane.
  const pathOpen = resultPanels.has("path");
  // The statistics over one body or one face (M21.11, SPEC 11.3): which, and whether the model
  // shows it; a body's need the quantity at every node of the run's mesh, as the iso-surface's do.
  const statisticsOpen = resultPanels.has("statistics");
  const [statisticsChosen, setStatisticsOver] = useState<StatisticsOver>({ kind: "drawn" });
  const [statisticsHighlight, setStatisticsHighlight] = useState(true);
  const statisticsChoices = useMemo(() => {
    if (model === null) return { bodies: [], faces: [] };
    const bodies = [...new Set([...model.faces.values()].flatMap((face) => face.bodies))].sort((a, b) => a - b);
    return { bodies, faces: model.mesh.faces.map((face) => face.tag).sort((a, b) => a - b) };
  }, [model]);
  const statisticsOverKey =
    statisticsChosen.kind !== "drawn" &&
    (statisticsChosen.kind === "body" ? statisticsChoices.bodies : statisticsChoices.faces).includes(statisticsChosen.tag)
      ? overKey(statisticsChosen)
      : "drawn";
  const statisticsOver = useMemo(() => overOf(statisticsOverKey), [statisticsOverKey]);
  const statisticsBody = statisticsOpen && statisticsOver.kind === "body";
  const inside = resultPanels.has("iso") || resultPanels.has("threshold") || pathOpen || statisticsBody;
  // Linearize (M21.1) reads the stress tensor at every node of the same mesh.
  const lineOpen = resultPanels.has("linearise");
  const wanted = useMemo(() => {
    if ((cutSetting === null && !inside && !lineOpen) || !model?.results) return null;
    const displacement = model.results.fields.has("displacement") ? ["displacement"] : [];
    const stress = lineOpen && !modal && model.results.fields.has("stress") ? ["stress"] : [];
    // The safety factor tool's field is worked out from the stresses it reads (M21.11).
    const drawnField = safety === null ? [quantityField] : ["vonMises", "principalStress"];
    return [...new Set([...displacement, ...drawnField, ...stress])];
  }, [cutSetting, inside, lineOpen, modal, model, quantityField, safety]);
  const loaded = useVolume(source, runId, set, wanted, onSignedOut);
  // With the safety factor tool, its field at every node: each node's limit the weakest of the
  // bodies whose elements hold it, as the stored safety factor's (results/safety.py).
  const volume = useMemo(() => {
    if (loaded === null || safety === null || !loaded.mesh || safetyLimits === null || typeof safetyLimits === "string") return loaded;
    const field = nodeSafety(loaded.mesh, loaded.fields, safetyLimits, safety);
    return typeof field === "string" ? loaded : { ...loaded, fields: new Map(loaded.fields).set("safetyFactor", field) };
  }, [loaded, safety, safetyLimits]);
  const volumeBox = useMemo(() => (volume?.mesh ? boxOf(volume.mesh) : null), [volume?.mesh]);
  const plane = useMemo(
    () => (cutSetting === null || volumeBox === null ? null : planeOf(cutSetting, volumeBox)),
    [cutSetting, volumeBox],
  );
  const section = useMemo<Section | null>(
    () => (plane === null || !volume?.mesh ? null : cutMesh(volume.mesh, plane, hiddenBodies)),
    [plane, volume?.mesh, hiddenBodies],
  );
  const nodeField = volume?.fields.get(quantityField);
  const cutValues = useMemo<CutValues | null>(() => {
    if (!model) return null;
    // Until the section is ready (or when it cannot be made), hidden bodies alone decide.
    const ready = cutSetting !== null && section !== null && plane !== null && nodeField !== undefined;
    const nodes = volume?.mesh;
    const frame =
      local !== null && typeof local !== "string" && nodes
        ? { frame: local.frame, positions: nodes.positions, size: diagonal(model.mesh.positions) }
        : null;
    return cutValuesOf(model.mesh, hiddenFaces, ready ? { section, plane, field: nodeField, quantity, local: frame } : null);
  }, [section, plane, nodeField, model, quantity, hiddenFaces, cutSetting, local, volume?.mesh]);
  const contour = useMemo(() => {
    if (!model?.results || !units || shape === null || drawn === null) return null;
    if (typeof shape === "string") return shape;
    if (typeof drawn === "string") return drawn;
    if (typeof local === "string" && isDirected(quantity)) return local;
    return contourOf(
      shape,
      drawn,
      { quantity, units, legend: legendChoice, local: typeof local === "string" ? null : local, result: runResult, safety },
      cutValues,
    );
  }, [model, shape, drawn, quantity, units, cutValues, local, legendChoice, runResult, safety]);
  const nodeDisplacement = volume?.fields.get(modal ? quantityField : "displacement");
  const sectionShape = useMemo(() => {
    if (section === null || !volume?.mesh || contour === null || typeof contour === "string") return null;
    if (contour.scale !== null && nodeDisplacement === undefined) return null;
    return sectionPositions(section, volume.mesh.positions, nodeDisplacement?.values ?? null, contour.scale ?? 0);
  }, [section, volume?.mesh, nodeDisplacement, contour]);
  // The section on the undeformed shape, which a swinging mode shape moves it from (M6.2).
  const sectionRest = useMemo(
    () => (!animate || section === null || !volume?.mesh ? null : sectionPositions(section, volume.mesh.positions, null, 0)),
    [animate, section, volume?.mesh],
  );
  // The iso-surface and threshold (M17.3): what they are set to, the quantity at every node and
  // the surfaces they make, on the shape drawn.
  const [isoLevel, setIsoLevel] = useState<number | null>(null);
  const [band, setBand] = useState<{ min: number; max: number } | null>(null);
  // Both belong to the quantity they were set on.
  const [insideOf, setInsideOf] = useState(`${runId}:${set}:${quantity}:${mode}`);
  if (insideOf !== `${runId}:${set}:${quantity}:${mode}`) {
    setInsideOf(`${runId}:${set}:${quantity}:${mode}`);
    setIsoLevel(null);
    setBand(null);
  }
  const insideValues = useMemo(() => {
    if (!inside || !volume?.mesh || nodeField === undefined || model === null) return null;
    const frame = local !== null && typeof local !== "string" ? local.frame : null;
    return nodeValuesOf(nodeField, quantity, frame === null ? null : { frame, positions: volume.mesh.positions, size: diagonal(model.mesh.positions) });
  }, [inside, volume?.mesh, nodeField, model, quantity, local]);
  const neighbours = useMemo(
    () => (resultPanels.has("threshold") && volume?.mesh ? faceNeighbours(volume.mesh) : null),
    [resultPanels, volume?.mesh],
  );
  const elementMeans = useMemo(
    () => (neighbours !== null && insideValues !== null && volume?.mesh ? elementValues(volume.mesh, insideValues) : null),
    [neighbours, insideValues, volume?.mesh],
  );
  const insideShapes = useMemo(() => {
    const mesh = volume?.mesh;
    if (!mesh || insideValues === null || contour === null || typeof contour === "string") return null;
    const scale = contour.scale;
    if (scale !== null && nodeDisplacement === undefined) return null;
    const displacement = scale === null ? null : (nodeDisplacement?.values ?? null);
    const level = isoLevel ?? (contour.drawn.min + contour.drawn.max) / 2;
    const range = band ?? contour.drawn;
    const iso = resultPanels.has("iso") ? isoSurface(mesh, insideValues, level, hiddenBodies) : null;
    const kept =
      resultPanels.has("threshold") && neighbours !== null && elementMeans !== null
        ? thresholdSurface(mesh, neighbours, elementMeans, range.min, range.max, hiddenBodies)
        : null;
    const coordinate = (value: number) => {
      return coordinateOf(contour, value);
    };
    const overlays: Overlay[] = [];
    if (iso !== null && iso.triangles.length > 0) {
      const reference = sectionPositions(iso, mesh.positions, null, 0);
      const positions = sectionPositions(iso, mesh.positions, displacement, scale ?? 0);
      overlays.push({
        positions,
        reference,
        indices: iso.triangles,
        coordinates: new Float32Array(iso.t.length).fill(coordinate(level)),
        swing: animate ? positions.map((p, k) => p - (reference[k] ?? p)) : undefined,
      });
    }
    if (kept !== null && kept.triangles.length > 0) {
      const count = kept.nodes.length;
      const reference = new Float32Array(count * 3);
      const positions = new Float32Array(count * 3);
      const coordinates = new Float32Array(count);
      kept.nodes.forEach((node, v) => {
        for (let i = 0; i < 3; i++) {
          const at = mesh.positions[3 * node + i] ?? 0;
          reference[3 * v + i] = at;
          positions[3 * v + i] = at + (scale ?? 0) * (displacement?.[3 * node + i] ?? 0);
        }
        coordinates[v] = coordinate(insideValues[node] ?? 0);
      });
      overlays.push({
        positions,
        reference,
        indices: kept.triangles,
        coordinates,
        swing: animate ? positions.map((p, k) => p - (reference[k] ?? p)) : undefined,
      });
    }
    return { overlays, level, range, iso, kept };
  }, [volume?.mesh, insideValues, contour, nodeDisplacement, isoLevel, band, resultPanels, neighbours, elementMeans, hiddenBodies, animate]);
  // The path plot (M21.5, ADR-285): its points in metres, sampled in the run's volume mesh while
  // its panel is open; the quantity shown at each sample and at each point; and the path on the
  // shape drawn. Typing a point's field samples again once the page is free.
  const lengthUnit = useSystemUnit("length");
  const pathLengthUnit = units?.length ?? lengthUnit;
  const pathKey = useMemo(() => JSON.stringify(pathPoints(pathRows)), [pathRows]);
  const deferredPathKey = useDeferredValue(pathKey);
  const samplesCount = samplesOf(samplesText);
  const sampled = useMemo<PathSamples | string | null>(() => {
    const points = JSON.parse(deferredPathKey) as Point3[] | null;
    if (!pathOpen || points === null || samplesCount === null || !volume?.mesh) return null;
    try {
      return samplePath(volume.mesh, points, samplesCount);
    } catch (error) {
      if (error instanceof PathError) return error.message;
      throw error;
    }
  }, [pathOpen, deferredPathKey, samplesCount, volume?.mesh]);
  const pathPlot = useMemo<PathPlot | null>(() => {
    if (sampled === null || typeof sampled === "string" || insideValues === null) return null;
    return {
      samples: sampled,
      values: pathValues(sampled, insideValues),
      atPoints: sampled.corners.map((corner) => (corner === null ? Number.NaN : valueAt(corner, insideValues))),
    };
  }, [sampled, insideValues]);
  const pathShape = useMemo(() => {
    if (sampled === null || typeof sampled === "string" || contour === null || typeof contour === "string") return null;
    const scale = contour.scale ?? 0;
    const displacement = scale === 0 ? null : (nodeDisplacement?.values ?? null);
    if (scale !== 0 && displacement === null) return null;
    return {
      line: pathPositions(sampled, displacement, scale),
      points: sampled.points.map((p, k) => pointPosition(p, sampled.corners[k] ?? null, displacement, scale)),
    };
  }, [sampled, contour, nodeDisplacement]);
  const pathStatus = (() => {
    if (volume?.problem) return volume.problem;
    if (pathPoints(pathRows) === null) {
      return pathRows.some((r) => r.metres === null)
        ? "Enter a number for x, y and z of every point."
        : "A path needs two points or more: pick them on the model, type them, or take them from the probes.";
    }
    if (samplesCount === null) return "Enter how many points to take along the path.";
    if (typeof sampled === "string") return sampled;
    if (sampled === null || pathPlot === null) return "Loading the mesh and the values inside it…";
    const over = `${count(sampled.count)} points over ${shortNumber(fromSi(sampled.length, pathLengthUnit, "length"))} ${pathLengthUnit}`;
    return sampled.outside === 0
      ? `${over}.`
      : `${over}; ${count(sampled.outside)} of them lie outside the model and have no value.`;
  })();
  // Linearize (SPEC 11.4; M21.1, ADR-286): the line chosen, read on the run's volume mesh and
  // nodal stress tensor while the panel is open (viewer/classificationLines.ts), and every line
  // with both ends drawn over the shape drawn.
  const allLines = lines?.lines ?? NO_LINES;
  const chosenLine = allLines.find((l) => l.id === lineChosen) ?? allLines[0] ?? null;
  const deferredLine = useDeferredValue(chosenLine);
  const stressField = volume?.fields.get("stress");
  const volumeExtent = useMemo(() => (volume?.mesh ? extentOf(volume.mesh) : null), [volume?.mesh]);
  const lineSystems = lines?.systems ?? NO_SYSTEMS;
  const surfaceOf = model?.results ? model.mesh : null;
  const lineLabels = model?.bodyLabels;
  const lineReading = useMemo<LineOutcome | string | null>(() => {
    if (!lineOpen || deferredLine === null || !volume?.mesh || stressField === undefined || volumeExtent === null) return null;
    const name = (tag: number) => lineLabels?.get(tag) ?? `Body ${tag}`;
    return lineOutcome(deferredLine, lineSystems, volume.mesh, stressField.values, surfaceOf, name, volumeExtent);
  }, [lineOpen, deferredLine, volume?.mesh, stressField, volumeExtent, lineSystems, surfaceOf, lineLabels]);
  const lineLengthUnit = units?.length ?? lengthUnit;
  const stressUnit = units?.pressure ?? "Pa";
  const lineStatus = (() => {
    if (modal) return MODAL_NO_STRESS;
    if (model?.results && !model.results.fields.has("stress")) return NO_STRESS;
    if (volume?.problem) return volume.problem;
    if (chosenLine === null) return "";
    if (typeof lineReading === "string") return lineReading;
    if (lineReading === null) return "Loading the mesh and the stresses inside it…";
    const lin = lineReading.linearisation;
    const over = `${count(lin.distance.length)} points over ${shortNumber(fromSi(lin.thickness, lineLengthUnit, "length"))} ${lineLengthUnit}.`;
    const moved = lineReading.moved
      .map((m, k) => (m > 0 ? `Its ${k === 0 ? "start" : "end"} was moved ${shortNumber(fromSi(m, lineLengthUnit, "length"))} ${lineLengthUnit} along it onto the meshed surface.` : null))
      .filter((t) => t !== null);
    return [over, ...moved].join(" ");
  })();
  const lineShapes = useMemo(() => {
    if (!lineOpen || !volume?.mesh || contour === null || typeof contour === "string") return null;
    const scale = contour.scale ?? 0;
    const displacement = scale === 0 ? null : (nodeDisplacement?.values ?? null);
    if (scale !== 0 && displacement === null) return null;
    const drawn: number[] = [];
    const names: Marker[] = [];
    let chosenAt: number | null = null;
    for (const line of allLines) {
      const start = pointOf(line.start);
      const end = pointOf(line.end);
      if (start === null || end === null) continue;
      let ends: Float32Array;
      try {
        ends = pathPositions(sampleLine(volume.mesh, start, end, 3).samples, displacement, scale);
      } catch (error) {
        if (!(error instanceof PathError)) throw error;
        ends = Float32Array.from([...start, 0, 0, 0, ...end]);
      }
      const [from, to] = [0, 6].map((k) => [ends[k] ?? 0, ends[k + 1] ?? 0, ends[k + 2] ?? 0] as const) as [Point3, Point3];
      // Each line's name where it ends, on the outer surface; the chosen one's start is named too.
      if (line.id === chosenLine?.id) {
        chosenAt = drawn.length / 6;
        names.unshift(
          { vertex: -1, kind: "line", text: `${line.name}, end`, position: to },
          { vertex: -1, kind: "line", text: "Start", position: from },
        );
      } else {
        names.push({ vertex: -1, kind: "line", text: line.name, position: to });
      }
      drawn.push(...from, ...to);
    }
    return drawn.length === 0 ? null : { lines: Float32Array.from(drawn), chosen: chosenAt, names };
  }, [lineOpen, volume?.mesh, contour, nodeDisplacement, allLines, chosenLine?.id]);
  const changeLine = (line: ClassificationLine) => lines?.onChange(allLines.map((l) => (l.id === line.id ? line : l)));
  const addLine = () => {
    if (lines === null || lines.readOnly) return;
    const { id, name } = lines.next();
    lines.onChange([...allLines, newLine(id, name)]);
    lines.onStore();
    setLineChosen(id);
    setLinePicking("start");
    setPathPicking(false);
  };
  const removeLine = (id: string) => {
    if (lines === null) return;
    lines.onChange(allLines.filter((l) => l.id !== id));
    lines.onStore();
    setLinePicking(null);
  };
  /** The chosen line through the wall from `from`, or why there is none; null while the mesh is read. */
  const wallFrom = (from: Point3): { start: Point3; end: Point3 } | string | null =>
    !volume?.mesh || !model || volumeExtent === null ? null : throughWall(model.mesh, volume.mesh, from, volumeExtent.size);
  const lineThroughWall = () => {
    const start = chosenLine === null ? null : pointOf(chosenLine.start);
    const found = start === null ? null : wallFrom(start);
    if (chosenLine === null || found === null) return;
    setLinePicking(null);
    if (typeof found === "string") {
      setLineNote(found);
      return;
    }
    setLineNote(null);
    changeLine({ ...chosenLine, start: endAt(found.start, lineLengthUnit), end: endAt(found.end, lineLengthUnit) });
    lines?.onStore();
  };
  // The materials of the wall the line runs through that have a yield strength (SPEC 6.2), from the
  // setup the run was solved with, offered for Sy; and the load case or combination shown.
  const wallMaterials = useMemo<WallMaterial[]>(() => {
    if (runSpec === undefined || lineReading === null || typeof lineReading === "string") return [];
    const found = new Map<string, WallMaterial>();
    for (const tag of lineReading.linearisation.bodies) {
      const material = runSpec.materials.find((m) => m.id === runSpec.bodies.find((b) => b.tag === tag)?.material);
      if (material?.yieldStrength != null) found.set(material.id, { name: material.name, yieldStrength: material.yieldStrength });
    }
    return [...found.values()];
  }, [runSpec, lineReading]);
  const setShown = runResult?.resultSets?.find((r) => r.set === set);
  const saveLine = () => {
    if (chosenLine === null || lineReading === null || typeof lineReading === "string") return;
    const csv = lineCsv(chosenLine.name, lineReading.linearisation, lineLengthUnit, stressUnit);
    saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), captureName(`linearised ${chosenLine.name}`, "csv"));
  };
  // Linearize opened on a setup with no lines starts nothing; closing it stops picking.
  const [lineWasOpen, setLineWasOpen] = useState(false);
  if (lineWasOpen !== lineOpen) {
    setLineWasOpen(lineOpen);
    if (!lineOpen) setLinePicking(null);
  }
  // A path opened with no points (or open when the viewer starts) starts by picking them; closing it stops.
  const [pathWasOpen, setPathWasOpen] = useState(false);
  if (pathWasOpen !== pathOpen) {
    setPathWasOpen(pathOpen);
    setPathPicking(pathOpen && pathRows.length === 0);
  }
  // A click on the surface or the section places the next point on the undeformed shape: the end
  // of the classification line being picked (the start, then the end), else the path's next point.
  pointPicked.current = (point) => {
    const from = point.on === "surface" ? model?.mesh.positions : section?.points;
    if (!from) return;
    const at = [0, 1, 2].map((c) =>
      point.corners.reduce((sum, v, i) => sum + (point.weights[i] ?? 0) * (from[3 * v + c] ?? 0), 0),
    ) as [number, number, number];
    if (lineOpen && linePicking !== null && chosenLine !== null) {
      setLineNote(null);
      // A line without an end that starts on the model's surface runs through the wall from the
      // one click (M22.19): that is what a classification line is. Where the surface's normal
      // finds no wall, or the click is on a cut plane's section, the end is picked next.
      const through = linePicking === "start" && point.on === "surface" && pointOf(chosenLine.end) === null ? wallFrom(at) : null;
      if (through !== null && typeof through !== "string") {
        changeLine({ ...chosenLine, start: endAt(through.start, lineLengthUnit), end: endAt(through.end, lineLengthUnit) });
        setLinePicking(null);
      } else {
        changeLine({ ...chosenLine, [linePicking]: endAt(at, lineLengthUnit) });
        setLinePicking(linePicking === "start" ? "end" : null);
      }
      lines?.onStore();
      return;
    }
    setPathRows((was) => [...was, rowOf(at, pathLengthUnit)]);
  };
  const pathThroughProbes = () => {
    const p = model?.mesh.positions;
    if (!p) return;
    setPathRows(probes.map((v) => rowOf([p[3 * v] ?? 0, p[3 * v + 1] ?? 0, p[3 * v + 2] ?? 0], pathLengthUnit)));
    setPathPicking(false);
  };
  const savePath = () => {
    if (pathPlot === null || contour === null || typeof contour === "string") return;
    const csv = pathCsv(pathPlot.samples, pathPlot.values, { label: contour.label, kind: contour.kind, unit: contour.unit }, pathLengthUnit);
    saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), captureName(`path ${contour.label}`, "csv"));
  };
  // The XY plot (SPEC 11.3; M21.5, ADR-319): each curve's value at each result set of a run of
  // load cases, or each mode of a modal run. A set's values on the surface are its own file's (the
  // set shown is the model's), read only for the fields the curves at probes and over faces need;
  // a mode's are its shape in the run's one file. Each value is worked out as the result view, the
  // Statistics panel and the Run panel work it out for that set or mode (viewer/xyPlot.ts).
  const xyOpen = resultPanels.has("xy");
  const xyAxis = useMemo(() => (result === null ? null : xyAxisOf(result.run)), [result]);
  const xySets = useMemo(
    () =>
      !xyOpen || xyAxis === null || typeof xyAxis === "string" || xyAxis.kind !== "sets"
        ? null
        : xyAxis.points.map((p) => p.key).filter((key) => key !== set),
    [xyOpen, xyAxis, set],
  );
  const xyNames = useMemo(() => fieldsWanted(xyCurves), [xyCurves]);
  const setFields = useSetFields(source, runId, xySets, xyNames, onSignedOut);
  const xyUnits = units ?? NO_UNITS;
  const xyLengthUnit = units?.length ?? lengthUnit;
  const supportNames = useMemo(() => new Map((runSpec?.supports ?? []).map((s) => [s.id, s.name])), [runSpec]);
  const xyLines = useMemo<XyLine[]>(() => {
    if (!xyOpen || xyAxis === null || typeof xyAxis === "string" || model === null || !model.results || runSpec === undefined) return [];
    const surface = { positions: model.mesh.positions, indices: model.mesh.indices, faces: model.mesh.faces };
    const size = diagonal(model.mesh.positions);
    const sets = runResult?.resultSets ?? [];
    const results = model.results;
    // A quantity's values on the surface, once for each point, quantity and components however many curves read them.
    const seen = new Map<string, Float32Array | null>();
    const valuesAt = (key: number, quantity: Quantity, components: ResultComponents | null): Float32Array | null | undefined => {
      const fields = xyAxis.kind === "modes" ? modeResults(results, key) : key === set ? results : setFields.fields.get(key);
      if (fields === undefined) return undefined;
      if (typeof fields === "string") return null;
      const id = `${key}:${quantity}:${JSON.stringify(components)}`;
      if (!seen.has(id)) {
        const local = localOf(runSpec, components);
        const frame = local !== null && typeof local !== "string" ? { frame: local.frame } : null;
        seen.set(id, typeof local === "string" ? null : surfaceValues(fields, quantity, frame, model.mesh.positions, size));
      }
      return seen.get(id) ?? null;
    };
    // Each set's reactions are its own summary's; the first set's are the run's own.
    const summaries = xyAxis.points.map((point) => (xyAxis.kind === "sets" ? (sets.find((s) => s.set === point.key)?.result ?? null) : runResult));
    return xyCurves.map((curve) => {
      const shownValues = xyAxis.points.map((point, k) => {
        const values = curve.source.kind === "reaction" || curve.quantity === null ? null : valuesAt(point.key, curve.quantity, curve.components);
        if (values === undefined) return undefined;
        const value = curveValue(curve, values, summaries[k] ?? null, surface);
        return value === null ? null : shownValue(curve, value, xyUnits, xyLengthUnit);
      });
      return {
        key: curve.id,
        label: curveLabel(curve, (id) => supportNames.get(id) ?? id, xyLengthUnit),
        unit: curveUnit(curve, xyUnits, xyLengthUnit),
        values: shownValues,
        scale: curveScale(curve, shownValues, summaries, xyUnits),
      };
    });
  }, [xyOpen, xyAxis, model, runSpec, runResult, set, setFields.fields, xyCurves, supportNames, xyUnits, xyLengthUnit]);
  const xyStatus = (() => {
    if (setFields.problem !== null) return setFields.problem;
    if (setFields.reading > 0 && xySets !== null) {
      return `Reading the values of the result sets: ${xySets.length - setFields.reading} of ${xySets.length} read…`;
    }
    return xyLines.some((line) => line.values.some((v) => v === null)) ? "A dash marks a point where the run has no such value." : "";
  })();
  const xyQuantity = (() => {
    if (contour === null || typeof contour === "string") return { label: QUANTITIES[quantity].label, unit: "", problem: "Nothing is drawn to plot." };
    const custom = quantity === "safetyFactor" && safety !== null;
    return {
      label: contour.label,
      unit: contour.unit,
      problem: custom
        ? "The XY plot reads the safety factor the run stored, against yield. Set the safety factor tool back to it, or plot the von Mises stress."
        : null,
    };
  })();
  const xyCurveOf = (source: XySource) =>
    source.kind === "reaction"
      ? { source, quantity: null, components: null }
      : { source, quantity: modal ? ("modeShape" as const) : quantity, components: modal ? null : components };
  const addXyCurve = (source: XySource) => {
    const next = xyCurveOf(source);
    if (addProblem(xyCurves, next) !== null) return;
    const label = next.quantity === null ? "" : xyQuantity.label;
    setXyCurves([...xyCurves, { ...next, id: nextCurve.current++, quantityLabel: label }]);
  };
  const xySupports = useMemo(
    () =>
      (runSpec?.supports ?? [])
        .filter((s) => (runResult?.reactions ?? []).some((r) => r.supportId === s.id))
        .map((s) => ({ id: s.id, name: s.name })),
    [runSpec, runResult],
  );
  const saveXy = () => {
    if (xyAxis === null || typeof xyAxis === "string" || xyLines.length === 0) return;
    const csv = xyCsv(
      xyAxis,
      xyLines.map((line) => ({ label: line.label, unit: line.unit, values: line.values.map((v) => (typeof v === "number" ? v : null)) })),
      xyUnits.frequency ?? "Hz",
    );
    saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), captureName("xy plot", "csv"));
  };
  const legendShown = !!model?.results && contour !== null && typeof contour !== "string";
  // The statistics of what is drawn (M17.1), worked out only while their panel is open.
  const statistics = useMemo(() => {
    if (!statisticsOpen || statisticsOver.kind !== "drawn" || model === null || contour === null || typeof contour === "string") return null;
    const bodyOfFace = new Map([...model.faces.values()].map((face) => [face.tag, face.bodies[0] ?? -1]));
    const cut = contour.cut;
    const withSection = cut !== null && section !== null && cut.values.length === section.t.length && cut.values.length > 0;
    return statisticsOf({
      mesh: model.mesh,
      positions: model.mesh.positions,
      values: contour.values,
      kept: cut?.kept ?? null,
      bodyOfFace,
      section: withSection ? { points: section.points, triangles: section.triangles, values: cut.values } : null,
    });
  }, [statisticsOpen, statisticsOver, model, contour, section]);
  // Over one face, its triangles as drawn with the values drawn; over one body, its elements in
  // the run's mesh with the quantity at every node (M21.11).
  const regionStatistics = useMemo<RegionStatistics | string | null>(() => {
    if (!statisticsOpen || statisticsOver.kind === "drawn" || model === null || contour === null || typeof contour === "string") return null;
    if (statisticsOver.kind === "face") {
      const face = model.mesh.faces.find((f) => f.tag === statisticsOver.tag);
      return face === undefined ? null : surfaceStatistics(model.mesh.positions, model.mesh.indices, face.firstTriangle, face.triangleCount, contour.values);
    }
    if (volume?.problem) return volume.problem;
    if (!volume?.mesh || insideValues === null) return "Loading the mesh and the values inside it…";
    try {
      return bodyStatistics(volume.mesh, statisticsOver.tag, insideValues);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }, [statisticsOpen, statisticsOver, model, contour, volume?.problem, volume?.mesh, insideValues]);
  // The model is rebuilt only when its shape changes; a new quantity or cut recolours it.
  const contourNow = useRef<Contour | null>(null);
  contourNow.current = contour !== null && typeof contour !== "string" ? contour : null;
  const contourReady = contourNow.current !== null;
  // Switching between a geometry, its mesh and its results keeps the camera where the user put it.
  const framed = useRef<string | null>(null);
  useEffect(() => {
    if (!model || id === undefined) return;
    const keep = framed.current === id;
    if (model.results !== null) {
      if (shape === null || typeof shape === "string" || !contourReady) return;
      const coordinates = contourNow.current?.coordinates;
      view.current?.setMesh(shape.mesh, "outlines", keep, coordinates, model.mesh.positions);
    } else {
      view.current?.setMesh(model.mesh, model.analysis === null ? "outlines" : "elements", keep);
    }
    framed.current = id;
  }, [model, shape, contourReady, id]);

  useEffect(() => {
    if (!previewing || preview === null) return;
    view.current?.setMesh(preview, "outlines", false);
    framed.current = null;
  }, [previewing, preview]);

  // A coordinate system's axes (M16.1), after setMesh, which clears arrows: each a fifth of the
  // model's size long. Redrawn when the system's values change, not on every new object. Results
  // are never shown with one, so the model's setMesh is the only one to follow.
  const triadKey = triad === null ? null : JSON.stringify(triad);
  useEffect(() => {
    const triad = triadKey === null ? null : (JSON.parse(triadKey) as { origin: [number, number, number]; axes: Axes });
    if (!model) return;
    if (triad === null) {
      view.current?.setArrows([]);
      return;
    }
    const p = model.mesh.positions;
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        low[k] = Math.min(low[k] as number, p[i + k] as number);
        high[k] = Math.max(high[k] as number, p[i + k] as number);
      }
    }
    const size = Math.hypot(...high.map((h, k) => h - (low[k] as number)));
    const length = size > 0 ? size / 5 : 1;
    view.current?.setArrows(
      triad.axes.map((axis, k) => ({
        origin: triad.origin,
        direction: [...axis] as [number, number, number],
        length,
        colour: TRIAD_COLOURS[k],
      })),
    );
  }, [model, triadKey]);

  // Split by plane's plane (M20.10c), after setMesh, which clears it; drawn on the model only,
  // never over results. Asked only once a plane has been drawn, so a view without one is untouched.
  const planeKey = splitPlane === null || model?.results ? null : JSON.stringify(splitPlane);
  const planeDrawn = useRef(false);
  useEffect(() => {
    if (!model) return;
    if (planeKey === null && !planeDrawn.current) return;
    planeDrawn.current = planeKey !== null;
    view.current?.setSplitPlane(planeKey === null ? null : (JSON.parse(planeKey) as Plane));
  }, [model, planeKey]);

  // A sphere or box of influence (M20.10f), after setMesh, which clears it; never over results.
  const regionKey = region === null || model?.results ? null : JSON.stringify(region);
  const regionDrawn = useRef(false);
  useEffect(() => {
    if (!model) return;
    if (regionKey === null && !regionDrawn.current) return;
    regionDrawn.current = regionKey !== null;
    view.current?.setRegion(regionKey === null ? null : (JSON.parse(regionKey) as RegionDrawn));
  }, [model, regionKey]);

  // The symbols (M22.22), after setMesh, which clears them. Asked only once some have been drawn.
  const symbolsDrawn = useRef(false);
  useEffect(() => {
    if (!model) return;
    if (drawnSymbols.length === 0 && !symbolsDrawn.current) return;
    symbolsDrawn.current = drawnSymbols.length > 0;
    view.current?.setSymbols(drawnSymbols, openSymbols);
  }, [model, drawnSymbols, openSymbols]);

  // After setMesh, which clears them: the colours, the cut plane and the markers. A new shape
  // always brings a new contour, so these follow every setMesh.
  useEffect(() => {
    if (!model?.results || contour === null || typeof contour === "string") return;
    view.current?.setBandColours(contour.colours);
    view.current?.setBands(contour.coordinates);
  }, [model, contour]);
  useEffect(() => {
    if (!model?.results || contour === null || typeof contour === "string") return;
    const cut = contour.cut;
    // While a mode shape swings, the section swings with the model (M6.2).
    const swing =
      animate && sectionShape !== null && section !== null && volume?.mesh && contour.scale !== null
        ? sectionShape.map((p, k) => p - (sectionRest?.[k] ?? p))
        : undefined;
    view.current?.setCut(
      plane === null || section === null || sectionShape === null || cut === null
        ? null
        : { plane, positions: sectionShape, indices: section.triangles, coordinates: cut.coordinates, swing },
    );
  }, [model, contour, plane, section, sectionShape, animate, volume?.mesh, sectionRest]);
  // The body or face the statistics are over, highlighted in the model (M21.11, SPEC 11.3): its
  // faces drawn again in the result's colours over the model, which any overlay makes see-through.
  const highlighted = useMemo<Overlay | null>(() => {
    if (!statisticsOpen || !statisticsHighlight || statisticsOver.kind === "drawn" || model === null) return null;
    if (shape === null || typeof shape === "string" || contour === null || typeof contour === "string") return null;
    const over = statisticsOver;
    const faces = model.mesh.faces.filter((face) =>
      over.kind === "face" ? face.tag === over.tag : (model.faces.get(face.tag)?.bodies.includes(over.tag) ?? false),
    );
    const vertexCount = faces.reduce((sum, face) => sum + face.vertexCount, 0);
    const triangleCount = faces.reduce((sum, face) => sum + face.triangleCount, 0);
    if (triangleCount === 0) return null;
    const positions = new Float32Array(3 * vertexCount);
    const reference = new Float32Array(3 * vertexCount);
    const coordinates = new Float32Array(vertexCount);
    const indices = new Uint32Array(3 * triangleCount);
    let v = 0;
    let t = 0;
    for (const face of faces) {
      const [a, b] = [face.firstVertex, face.firstVertex + face.vertexCount];
      positions.set(shape.mesh.positions.subarray(3 * a, 3 * b), 3 * v);
      reference.set(model.mesh.positions.subarray(3 * a, 3 * b), 3 * v);
      coordinates.set(contour.coordinates.subarray(a, b), v);
      // A face's triangles use its own vertices alone (displayMesh.ts checks it).
      for (let k = 0; k < 3 * face.triangleCount; k++) indices[3 * t + k] = (model.mesh.indices[3 * face.firstTriangle + k] ?? a) - a + v;
      v += face.vertexCount;
      t += face.triangleCount;
    }
    return { positions, reference, indices, coordinates, swing: animate ? positions.map((p, k) => p - (reference[k] ?? p)) : undefined };
  }, [statisticsOpen, statisticsHighlight, statisticsOver, model, shape, contour, animate]);
  // The iso-surface and threshold surfaces (M17.3), after setMesh, which clears them.
  useEffect(() => {
    if (!model?.results || contour === null || typeof contour === "string") return;
    view.current?.setOverlays([...(insideShapes?.overlays ?? []), ...(highlighted === null ? [] : [highlighted])]);
  }, [model, contour, insideShapes, highlighted]);
  // A modal run's mode shape swings about the undeformed shape (M6.2), and a static run's
  // deformed shape grows from the undeformed one and back (M17.2): each vertex moves by its
  // share of the deformation drawn. After setMesh, which stops it.
  useEffect(() => {
    if (!model?.results || contour === null || typeof contour === "string") return;
    view.current?.setSwing(swing, { kind: modal ? "swing" : "grow", periodMs: SWING_PERIOD_MS / speed, paused });
  }, [model, contour, swing, modal, speed, paused]);
  // The path plot's path and points (M21.5), over the shape drawn, after setMesh, which clears them.
  useEffect(() => {
    if (!model?.results || contour === null || typeof contour === "string") return;
    const drawn = pathOpen ? pathShape : null;
    view.current?.setPathLine(drawn?.line ?? null, drawn === null ? null : Float32Array.from(drawn.points.flat()));
  }, [model, contour, pathOpen, pathShape]);
  useEffect(() => {
    view.current?.setPointPicking(((pathOpen && pathPicking) || (lineOpen && linePicking !== null)) && legendShown);
  }, [pathOpen, pathPicking, lineOpen, linePicking, legendShown]);
  // The classification lines (M21.1), over the shape drawn, after setMesh, which clears them.
  useEffect(() => {
    if (!model?.results || contour === null || typeof contour === "string") return;
    view.current?.setClassificationLines(lineShapes?.lines ?? null, lineShapes?.chosen ?? null);
  }, [model, contour, lineShapes]);
  useEffect(() => {
    if (!model?.results || contour === null || typeof contour === "string") return;
    const pathMarkers: Marker[] =
      pathOpen && pathShape !== null
        ? pathShape.points.map((position, k) => ({ vertex: -1, kind: "path", text: pointName(k), position }))
        : [];
    view.current?.setMarkers([...markersOf(contour, probes, extremes), ...pathMarkers, ...(lineShapes?.names ?? [])]);
  }, [model, contour, probes, extremes, pathOpen, pathShape, lineShapes]);

  // A cut plane through the geometry or mesh (UI redesign): no values, just the cap that fills
  // the opening, placed across the display mesh's box. After setMesh, which clears it.
  const surfaceBox = useMemo(() => (model === null ? null : boxOfPositions(model.mesh.positions)), [model]);
  const surfacePlane = useMemo(
    () => (cutSetting === null || surfaceBox === null || model?.results ? null : planeOf(cutSetting, surfaceBox)),
    [cutSetting, surfaceBox, model],
  );
  // The mesh's quality view (M20.9c): whole elements coloured one by one over the mesh shown, on
  // the near side of the cut plane, which then draws no cap.
  const qualityShown = quality !== null && analysis !== null && quality.meshId === analysis.id && model !== null && !model.results;
  const qualityFiles = qualityShown && quality.files?.kind === "ready" ? quality.files : null;
  const qualityNeighbours = useMemo(() => (qualityFiles === null ? null : faceNeighbours(qualityFiles.mesh)), [qualityFiles]);
  const qualityView = qualityShown ? quality.view : null;
  const qualitySummary = quality?.summary ?? null;
  // The plane placed across the mesh's own box, as the results' cut is.
  const qualityBox = useMemo(() => (qualityFiles === null ? null : boxOf(qualityFiles.mesh)), [qualityFiles]);
  const qualityPlane = useMemo(
    () => (cutSetting === null || qualityBox === null ? null : planeOf(cutSetting, qualityBox)),
    [cutSetting, qualityBox],
  );
  const drawing = useMemo(
    () =>
      qualityFiles === null || qualityNeighbours === null || qualityView === null
        ? null
        : qualityDrawing(qualityFiles.mesh, qualityFiles.quality, qualityNeighbours, qualitySummary, qualityView, {
            plane: qualityPlane,
            hiddenBodies,
          }),
    [qualityFiles, qualityNeighbours, qualityView, qualitySummary, qualityPlane, hiddenBodies],
  );
  const capped = drawing === null;
  const modelPlane = capped ? surfacePlane : qualityPlane;
  useEffect(() => {
    if (!model || model.results) return;
    view.current?.setCut(
      modelPlane === null
        ? null
        : {
            plane: modelPlane,
            positions: new Float32Array(0),
            indices: new Uint32Array(0),
            coordinates: new Float32Array(0),
            cap: capped,
          },
    );
  }, [model, modelPlane, capped]);
  useEffect(() => {
    if (!model || model.results) return;
    view.current?.setOverlays(drawing?.overlay ? [drawing.overlay] : []);
  }, [model, drawing]);
  // A worst element located (SPEC 4.11): the camera points at it, from where it looks now.
  const located = qualityView?.locate ?? null;
  useEffect(() => {
    if (located === null || qualityFiles === null) return;
    if (located.element >= qualityFiles.mesh.elementCount) return;
    const { centre, radius } = elementSphere(qualityFiles.mesh, located.element);
    view.current?.lookAt(centre, radius);
  }, [located, qualityFiles]);
  // A place the geometry check names (M22.38), looked at from where its faces are seen.
  useEffect(() => {
    if (place === null || !model || model.results !== null || previewing) return;
    const edges = model.edges ?? [];
    view.current?.lookAt(place.at, placeRadius(place, edges, diagonal(model.mesh.positions)), (from) => placeDirection(place, edges, model.mesh, from));
    view.current?.setMarkers([{ vertex: -1, kind: "fault", text: place.text, position: place.at }]);
    return () => view.current?.setMarkers([]);
  }, [place, model, previewing]);
  // Elements isolated (SPEC 4.4): the camera frames them, from where it looks now, since a few
  // elements of a large mesh are otherwise too small to find.
  const isolated = qualityView?.show ?? null;
  useEffect(() => {
    if (isolated === null || qualityFiles === null) return;
    const sphere = elementsSphere(qualityFiles.mesh, isolated.elements);
    if (sphere !== null) view.current?.lookAt(sphere.centre, sphere.radius);
  }, [isolated, qualityFiles]);
  useEffect(() => {
    view.current?.setDisplayStyle(style);
  }, [style]);

  // The selection filters that apply (M19.11a): what the open panel takes that the model drawn
  // can pick. Results are looked at, not picked; edges and vertices are the geometry's own.
  const apply = useMemo(
    () =>
      model === null || previewing
        ? []
        : filtersThatApply(takes, { results: model.results !== null, mesh: model.analysis !== null, edges: model.edges !== null }),
    [model, previewing, takes],
  );
  const inForce = filterInForce(filter, apply);
  latest.current.inForce = inForce;

  // The geometry's edges left shown: those of hidden bodies only are left out with them (M3.6).
  const shownEdges = useMemo(
    () =>
      model === null || model.edges === null || hiddenFaces.size === 0
        ? (model?.edges ?? null)
        : model.edges.filter((edge) => !edge.faces.every((face) => hiddenFaces.has(face))),
    [model, hiddenFaces],
  );
  // Vertices are where the edges end (ADR-199); one is shown while any edge ending there is.
  const vertices = useMemo(() => (model?.edges ? verticesOf(model.edges) : null), [model]);
  const shownVertices = useMemo(() => {
    if (vertices === null || shownEdges === null) return null;
    const shown = new Set(shownEdges.map((edge) => edge.tag));
    return vertices.filter((vertex) => vertex.edges.some((edge) => shown.has(edge)));
  }, [vertices, shownEdges]);
  // Measure (M20.10e): the picks of the filter in force, measured while its panel is open; two
  // picks get a line between their nearest points.
  const measuredTags = inForce === null ? NO_EDGES : selections[inForce].tags;
  const measurement = useMemo((): Measurement => {
    if (panel !== "measure" || model === null || inForce === null) return { kind: "nothing" };
    const kind = ({ bodies: "body", faces: "face", edges: "edge", vertices: "vertex" } as const)[inForce];
    const entities = [...measuredTags].sort((a, b) => a - b).map((tag) => ({ kind, tag }));
    return measureOf(entities, {
      mesh: model.mesh,
      faces: model.faces,
      edges: model.edges,
      bodies: model.bodyRecords,
      vertices: vertices ?? [],
    });
  }, [panel, model, inForce, measuredTags, vertices]);
  useEffect(() => {
    view.current?.setMeasureLine(
      measurement.kind === "two" && measurement.closest.distance > 0 ? [measurement.closest.from, measurement.closest.to] : null,
    );
  }, [measurement]);
  // Mass properties (M20.10e): every body, from topology.json and the drawn surface.
  const masses = useMemo(() => {
    if (panel !== "mass" || model === null) return null;
    const boxes = new Map([...model.faces.values()].map((face) => [face.tag, face.bbox]));
    const each = model.bodies.flatMap((tag) => {
      const body = model.bodyRecords.get(tag);
      if (body === undefined) return [];
      const centre = body.fingerprint?.centre;
      return [
        bodyMass(
          { tag, volume: body.volume, faces: body.faces, centre: centre === undefined ? null : [centre[0] ?? 0, centre[1] ?? 0, centre[2] ?? 0] },
          boxes,
          model.mesh,
          bodies?.densities.get(tag) ?? null,
        ),
      ];
    });
    return { each, total: totalMass(each) };
  }, [panel, model, bodies]);
  // Edges and vertices are drawn while they are picked, over the geometry itself; setMesh clears them.
  const edges = inForce === "edges" ? shownEdges : null;
  useEffect(() => {
    if (!model) return;
    view.current?.setEdges(edges);
  }, [model, edges]);
  useEffect(() => {
    if (!model) return;
    view.current?.setVertices(inForce === "vertices" ? shownVertices : null);
  }, [model, inForce, shownVertices]);
  useEffect(() => {
    if (!model) return;
    view.current?.setBodies(new Map([...model.faces.values()].map((face) => [face.tag, face.bodies[0] ?? -1])));
  }, [model]);
  useEffect(() => {
    // With no filter in force (results), a click probes as on faces.
    view.current?.setPickMode(inForce ?? "faces");
  }, [inForce]);
  // Box select is on while the user keeps it on and something can be picked.
  const boxOn = boxing && inForce !== null;
  useEffect(() => {
    view.current?.setBoxSelect(boxOn);
  }, [boxOn]);
  // The right click's menu lists what the filter in force picks on the model drawn: either
  // changing closes it.
  const [menuFor, setMenuFor] = useState({ inForce, model });
  if (menuFor.inForce !== inForce || menuFor.model !== model) {
    setMenuFor({ inForce, model });
    setMenu(null);
  }

  useEffect(() => {
    view.current?.setSelection(selection);
  }, [selection]);

  useEffect(() => {
    view.current?.setEdgeSelection(edgeSelection);
  }, [edgeSelection]);

  useEffect(() => {
    view.current?.setBodySelection(bodySelection);
  }, [bodySelection]);

  useEffect(() => {
    view.current?.setVertexSelection(vertexSelection);
  }, [vertexSelection]);

  /** Everything shown that the filter picks, for Ctrl+A. */
  const allShown = (which: SelectionFilter): number[] => {
    if (model === null) return [];
    if (which === "bodies") return model.bodies.filter((tag) => !hiddenBodies.has(tag));
    if (which === "faces") return model.mesh.faces.map((face) => face.tag).filter((tag) => !hiddenFaces.has(tag));
    if (which === "edges") return (shownEdges ?? []).map((edge) => edge.tag);
    return (shownVertices ?? []).map((vertex) => vertex.tag);
  };
  /**
   * What a key of the viewer's own does (M19.11d, ADR-202; commands/view.ts). Hiding works on
   * the selection of the filter in force and changes only what the viewer draws: never the
   * selection, the setup, a mesh or a run.
   */
  const viewAct = (action: ViewAction) => {
    const settle = (outcome: Hidden, set: (next: Set<number>) => void) => {
      if (outcome.kind === "unchanged") setHidingNote(outcome.why);
      else {
        set(outcome.tags);
        setHidingNote(null);
      }
    };
    switch (action.kind) {
      case "fit":
        view.current?.fitView();
        return;
      case "look":
        if (action.view === "isometric") view.current?.resetView();
        else view.current?.resetView(VIEW_DIRECTIONS[action.view]);
        return;
      case "render": {
        const at = DISPLAY_STYLES.findIndex((option) => option.style === style);
        setStyle(DISPLAY_STYLES[(at + 1) % DISPLAY_STYLES.length]?.style ?? "shadedEdges");
        return;
      }
      case "showBodies":
        setHiddenBodies(new Set());
        setHidingNote(null);
        return;
      case "showFaces":
        setHiddenOwnFaces(new Set());
        setHidingNote(null);
        return;
    }
    if (model === null) return;
    if (inForce === null) {
      setHidingNote("Nothing is picked on results. Hide bodies from the Bodies list, or with F9 on the geometry or the mesh.");
      return;
    }
    const tags = selections[inForce].tags;
    const shownFaces = model.mesh.faces.map((face) => face.tag).filter((tag) => !hiddenFaces.has(tag));
    const hidingModel = { bodies: model.bodies, faces: model.faces, edges: model.edges, vertices };
    const bodiesPicked = () => bodiesOfSelection(inForce, tags, hidingModel);
    const kind = action.kind === "hideSelection" ? (inForce === "faces" ? "hideFaces" : inForce === "bodies" ? "hideBodies" : null) : action.kind;
    if (kind === null) {
      setHidingNote("Edges and vertices are not hidden on their own. F9 hides their bodies.");
      return;
    }
    if (kind === "hideFaces") {
      if (inForce !== "faces") {
        setHidingNote("F8 hides faces: pick them with the Face filter (Ctrl+F) first, or hide their bodies with F9.");
        return;
      }
      settle(hideFaces(hiddenOwnFaces, tags, shownFaces), setHiddenOwnFaces);
      return;
    }
    if (kind === "hideBodies") settle(hideBodies(hiddenBodies, bodiesPicked(), model.bodies), setHiddenBodies);
    else settle(isolateBodies(hiddenBodies, bodiesPicked(), model.bodies), setHiddenBodies);
  };
  const showAll = () => {
    setHiddenBodies(new Set());
    setHiddenOwnFaces(new Set());
    setHidingNote(null);
  };
  const keys = useRef({ apply, allShown, onFilterChange, menu, viewAct });
  keys.current = { apply, allShown, onFilterChange, menu, viewAct };

  const clear = useCallback(() => {
    const now = latest.current;
    if (now.inForce !== null) now.selections[now.inForce].onChange(new Set());
  }, []);
  /**
   * Expand selection (M19.11c, ADR-201) works on faces, on the geometry or its mesh, in Advanced
   * mode (an L2 command, SPEC 3.3). Where faces meet and how sharply is read from the geometry's
   * own display mesh, which follows curvature, also while an analysis mesh is drawn; it is found
   * once per geometry and scale.
   */
  const expandable = inForce === "faces" && model !== null && model.results === null && levelShown(interfaceMode, 2);
  const jointsFound = useRef<{ key: string; joints: Promise<Joints | null> } | null>(null);
  const jointsNow = (): Promise<Joints | null> => {
    if (model === null || id === undefined) return Promise.resolve(null);
    const of = `${id}:${geometry?.scaling}:${preparationId ?? "first"}`;
    if (jointsFound.current?.key === of) return jointsFound.current.joints;
    const drawn = model.analysis === null ? model.mesh : null;
    const joints =
      drawn !== null
        ? Promise.resolve(jointsOf(drawn))
        : (preparationId === null ? fetchDisplayMesh(id) : fetchPreparationDisplay(id, preparationId)).then((reply) => {
            if (reply.kind === "signedOut") onSignedOut(reply.problem);
            if (reply.kind !== "ok") return null;
            try {
              return jointsOf(parseDisplayMesh(reply.value));
            } catch (error) {
              if (error instanceof DisplayMeshError) return null;
              throw error;
            }
          });
    // A failed read is not kept, so the next expand asks again.
    jointsFound.current = { key: of, joints };
    void joints.then((found) => {
      if (found === null && jointsFound.current?.joints === joints) jointsFound.current = null;
    });
    return joints;
  };
  const expand = (how: ExpandHow) => {
    if (!expandable || model === null) return;
    const shown = (tag: number) => !hiddenFaces.has(tag);
    const finish = (found: Set<number> | null) => {
      setExpanding(false);
      const now = latest.current.selections.faces;
      if (found === null) {
        setExpanded({
          outcome: { kind: "problem", problem: "The geometry's faces could not be read to find where they meet. Try again." },
          selection: now.tags,
        });
        return;
      }
      const added = [...found].filter((tag) => !now.tags.has(tag));
      const after = added.length === 0 ? now.tags : changed(now.tags, added, "add");
      setExpanded({ outcome: { kind: "added", count: added.length, how }, selection: after });
      if (added.length > 0) now.onChange(after as Set<number>, added);
    };
    const selected = latest.current.selections.faces.tags;
    if (how === "area") {
      finish(sameArea(selected, model.faces, shown));
      return;
    }
    if (how === "radius") {
      const found = sameRadius(selected, model.faces, shown);
      if (found === null) {
        setExpanded({
          outcome: {
            kind: "problem",
            problem:
              "No face selected has a radius: select a fillet, cylinder or sphere. A geometry imported before radii were recorded has none; upload it again.",
          },
          selection: latest.current.selections.faces.tags,
        });
        return;
      }
      finish(found);
      return;
    }
    const limit = tangentLimitOf(limitText);
    if (limit === null) {
      setPanel("expand");
      return;
    }
    setExpanding(true);
    void jointsNow().then((joints) => {
      if (joints === null) {
        finish(null);
        return;
      }
      if (how === "adjacent") {
        finish(extendToAdjacent(selected, joints, limit, model.faces, shown));
        return;
      }
      if (how === "limits") {
        finish(tangentChain(selected, joints, limit, model.faces, shown));
        return;
      }
      const found = floodBlends(selected, joints, limit, model.faces, shown);
      if (found === null) {
        setExpanding(false);
        setExpanded({
          outcome: {
            kind: "problem",
            problem:
              "No face of this geometry has a radius, so no fillet can be told. A geometry imported before radii were recorded has none; upload it again.",
          },
          selection: latest.current.selections.faces.tags,
        });
        return;
      }
      finish(found);
    });
  };

  /**
   * Invert (M19.11b): everything shown of the filter in force that is not selected. An L2 command
   * of SPEC 3.3 (its row "Invert; Select other"), so offered in Advanced mode only (M20.10d).
   */
  const invertShown = levelShown(interfaceMode, 2);
  const invert = useCallback(() => {
    const now = latest.current;
    if (now.inForce === null) return;
    const picked = now.selections[now.inForce];
    picked.onChange(inverted(picked.tags, keys.current.allShown(now.inForce)));
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const now = latest.current;
      // Escape drops a box being drawn, then closes the menu, then clears the selection.
      if (event.key === "Escape") {
        if (view.current?.cancelBox()) return;
        if (keys.current.menu !== null) {
          setMenu(null);
          return;
        }
      }
      // No key below fires while the user types in a field or a dialog is open (M19.12a).
      if (inField(event.target)) return;
      // Escape turns the Probe tool off (M25.1); the probes placed stay.
      if (shellKeyOf(event)?.id === "shell.escape" && probeTool.current.probing) probeTool.current.setProbing(false);
      // And picking a classification line's end (M22.19).
      if (shellKeyOf(event)?.id === "shell.escape") setLinePicking(null);
      if (shellKeyOf(event)?.id === "shell.escape" && now.inForce !== null && now.selections[now.inForce].tags.size > 0) clear();
      // The viewer's own keys (SPEC 3.5, 13.10): fit, the views, hide, isolate and show, and the
      // render mode, in place of the browser's own use of the function keys.
      const action = viewActionOf(event);
      if (action !== null) {
        event.preventDefault();
        keys.current.viewAct(action);
        return;
      }
      // The selection filter's keys, select all and the selection information (SPEC 13.10) are
      // the viewer's while it can pick, in place of the browser's own (find, print and so on).
      const { apply: applying, allShown: shownOf, onFilterChange: choose } = keys.current;
      if (applying.length === 0 || now.inForce === null) return;
      const wanted = filterOfKey(event);
      if (wanted !== null) {
        event.preventDefault();
        if (applying.includes(wanted)) choose(wanted);
        return;
      }
      if (isSelectAll(event)) {
        event.preventDefault();
        now.selections[now.inForce].onChange(new Set(shownOf(now.inForce)));
        return;
      }
      if (isBoxSelect(event)) {
        event.preventDefault();
        setBoxing((was) => !was);
        return;
      }
      if (isSelectionInformation(event)) setPanel((was) => (was === "information" ? null : "information"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clear]);

  const settingsNow = (): ViewSettings | null => {
    const camera = view.current?.cameraView();
    if (!camera || !model) return null;
    return {
      camera,
      hiddenBodies: model.bodies.filter((tag) => hiddenBodies.has(tag)),
      // A view keeps only the quantities view.schema.json lists; the temperature (M5.1) is not one
      // yet, so its view keeps the camera and hidden bodies alone.
      result:
        legendShown && isViewQuantity(quantity)
          ? {
              quantity,
              deformation,
              extremes,
              cut: cutSetting,
              ...(modal ? { mode } : {}),
              // The load case or combination drawn, by its id (M21.4); left out for the first.
              ...(resultSetId(runResult, set) !== undefined ? { resultSet: resultSetId(runResult, set) } : {}),
              ...(components !== null && isDirected(quantity) ? { components } : {}),
              ...(legendChoice !== null ? { legend: legendSettings(legendChoice) } : {}),
              ...(safety !== null ? { safety } : {}),
            }
          : null,
    };
  };
  const saveView = async (name: string): Promise<string | null> => {
    const settings = settingsNow();
    if (settings === null) return "The view could not be read. Wait until the model is drawn and try again.";
    const done = await views.save(name, settings);
    return done.kind === "ok" ? done.message : done.problem;
  };
  const deleteView = async (saved: SavedView): Promise<string | null> => {
    const done = await views.remove(saved);
    return done.kind === "ok" ? done.message : done.problem;
  };
  /** Brings a saved view back: its camera and hidden bodies always, and on results its
   * quantity, deformation, markers and cut plane. */
  const applyView = (saved: SavedView) => {
    const { camera, hiddenBodies: hide, result: shows } = saved.settings;
    const bodies = new Set(model?.bodies ?? []);
    const next = new Set(hide.filter((tag) => bodies.has(tag)));
    setHiddenBodies(next.size < bodies.size ? next : new Set());
    if (legendShown && shows !== null) {
      onResultChange?.({
        quantity: shows.quantity,
        deformation: shows.deformation,
        mode: shows.mode ?? 1,
        set: resultSetOf(runResult, shows.resultSet) ?? 1,
        components: shows.components ?? null,
        legend: shows.legend ?? null,
        safety: shows.safety ?? null,
      });
      setExtremes(shows.extremes);
      setCutSetting(shows.cut);
    }
    view.current?.setCamera(camera);
  };

  const describe = (tag: number) => {
    if (inForce === "bodies") {
      const body = model?.bodyRecords.get(tag);
      const name = labels.get(tag) ?? `Body ${tag}`;
      if (body === undefined) return name;
      return `${name}, ${shortNumber(volumeIn(body.volume, lengthUnit))} ${lengthUnit}³, ${body.faces.length === 1 ? "1 face" : `${body.faces.length} faces`}`;
    }
    if (inForce === "vertices") {
      const vertex = vertices?.find((v) => v.tag === tag);
      if (vertex === undefined) return `Vertex ${tag}`;
      return `Vertex ${tag}, at (${vertex.position.map((x) => shortNumber(fromSi(x, lengthUnit, "length"))).join(", ")}) ${lengthUnit}`;
    }
    if (inForce === "edges") {
      const edge = model?.edges?.find((e) => e.tag === tag);
      if (edge === undefined) return `Edge ${tag}`;
      return `Edge ${tag}, ${Number(fromSi(edge.length, lengthUnit, "length").toPrecision(4))} ${lengthUnit} long`;
    }
    const face = model?.faces.get(tag);
    if (face === undefined) return `Face ${tag}`;
    const area = Number(fromSi(face.area, areaUnit, "area").toPrecision(4));
    const text = `Face ${tag}, ${faceTypes[face.type]}, ${area} ${areaUnit}`;
    // In an assembly the hover also names the body the face belongs to (M4.1).
    if (model === null || model.bodies.length < 2) return text;
    return `${text}, ${face.bodies.map((body) => labels.get(body) ?? `Body ${body}`).join(" and ")}`;
  };

  let message: string | null = null;
  if (!webgl) message = NO_WEBGL;
  else if (graphicsLost) message = GRAPHICS_LOST;
  else if (previewing) message = null;
  else if (geometry === null) message = "Upload a STEP file to see the model here.";
  else if (geometry.status === "importing") message = "The model appears here once the file is imported.";
  else if (geometry.status === "failed") message = "The import failed, so there is no model to show.";
  else if (geometry.status === "cancelled") message = "The import was cancelled, so there is no model to show.";
  else if (load.kind === "loading")
    message = runId !== null ? "Loading the results…" : analysis === null ? "Loading the model…" : "Loading the mesh…";
  else if (load.kind === "failed") message = load.problem;
  else if (typeof contour === "string") message = contour;

  const shown = webgl && (model !== null || previewing) && message === null;
  const legend = model?.results && contour !== null && typeof contour !== "string" ? contour : null;
  // When the legend first appears, a model the viewer framed by itself before it is framed again
  // clear of it; a view the person chose stays (M25.7b follow-up, ADR-306's kept view otherwise).
  const legendInView = shown && legend !== null;
  useEffect(() => {
    if (legendInView) view.current?.refitIfUntouched();
  }, [legendInView]);
  // Screenshot and video of the results as drawn (M17.2), on the viewer's background colour.
  useEffect(() => {
    if (capture === undefined) return;
    const host = canvasHost.current;
    const drawnNow = view.current;
    if (legend === null || drawnNow === null || host === null) {
      capture.current = null;
      return;
    }
    const content = legendOf(legend);
    const background = () => getComputedStyle(host).getPropertyValue("--viewer").trim() || "#e6eaef";
    const moving = animate && !paused && legend.scale !== null;
    capture.current = {
      name: legend.label,
      screenshot: () => screenshot(drawnNow, content, background()),
      record: () => recordVideo(drawnNow, content, background(), moving ? (2 * SWING_PERIOD_MS) / speed : STILL_VIDEO_MS),
      gif: () => (moving ? recordGif(drawnNow, content, background(), SWING_PERIOD_MS / speed) : Promise.resolve(NOT_MOVING)),
    };
    return () => {
      capture.current = null;
    };
  }, [capture, legend, animate, paused, speed]);
  // The ribbon's View group works the viewer's own tools (close of M17).
  useEffect(() => {
    if (tools === undefined) return;
    tools.current = {
      cut: () => setCutSetting((was) => (was === null ? { axis: 0, at: 0.5, flipped: false } : null)),
      style: () => setPanel((was) => (was === "style" ? null : "style")),
      views: simulationId === null ? null : () => setPanel((was) => (was === "views" ? null : "views")),
      clearProbes: () => setProbes([]),
      extremes: () => setExtremes((was) => !was),
      showAll: () => {
        setHiddenBodies(new Set());
        setHiddenOwnFaces(new Set());
        setHidingNote(null);
      },
      measure: () => setPanel((was) => (was === "measure" ? null : "measure")),
      mass: () => setPanel((was) => (was === "mass" ? null : "mass")),
      isolate: (shown) => {
        const all = latest.current.bodies;
        if (shown.length === 0 || all.length === 0) return;
        setHiddenBodies(new Set(all.filter((tag) => !shown.includes(tag))));
      },
    };
    return () => {
      tools.current = null;
    };
  }, [tools, simulationId]);
  const closePanel = (which: ResultPanel) => {
    const next = new Set(resultPanels);
    next.delete(which);
    onResultPanelsChange?.(next);
  };
  const bodyList = model !== null && model.bodies.length > 1 ? model.bodies : null;
  // What is hidden, counted on the model drawn: bodies, and faces hidden on their own.
  const hiddenNow =
    model === null
      ? null
      : hiddenText(
          model.bodies.filter((tag) => hiddenBodies.has(tag)).length,
          [...hiddenOwnFaces].filter((tag) => {
            const face = model.faces.get(tag);
            return face !== undefined && !(face.bodies.length > 0 && face.bodies.every((body) => hiddenBodies.has(body)));
          }).length,
        );
  const picking = filterEntry(inForce ?? "faces");
  const sorted = [...selections[inForce ?? "faces"].tags].sort((a, b) => a - b);
  // A tool's hint is in view until it has done its work once in this browser (M25.7b, ADR-359).
  const hints = useHints();
  const { learnt } = hints;
  const selectHint = `select-${picking.one}`;
  useEffect(() => {
    if (sorted.length === 0) return;
    learnt(selectHint);
    if (boxOn) learnt("box");
  }, [sorted.length, selectHint, boxOn, learnt]);
  useEffect(() => {
    if (probes.length > 0) learnt("probe");
  }, [probes.length, learnt]);
  const listed = (tags: readonly number[]) =>
    inForce === "bodies" ? tags.map((tag) => labels.get(tag) ?? `Body ${tag}`).join(", ") : tags.join(", ");

  const sectionWhere = (box: { lo: number[]; hi: number[] } | null, at: typeof plane, unit: string) =>
    at === null || box === null || cutSetting === null
      ? null
      : `${AXES[cutSetting.axis]} = ${shortNumber(fromSi(at.offset * (at.normal[cutSetting.axis] ?? 1), unit, "length"))} ${unit}`;
  const toggle = (which: ViewerPanel) => setPanel(panel === which ? null : which);
  // The safety factor tool (M21.11). While what it is asked cannot be drawn (a typed limit not yet typed, a
  // material without the limit chosen), its problem takes the model's place and the tool stays open beside it,
  // so the limit can still be typed.
  const safetyProblem = quantity === "safetyFactor" && typeof contour === "string" ? contour : null;
  const safetyTool =
    resultPanels.has("safety") && result !== null && !modal && runQuantities(result.run).includes("safetyFactor") ? (
      <SafetyPanel
        key={runId ?? ""}
        settings={safetySettings(result.safety)}
        pressureUnit={units?.pressure ?? "Pa"}
        problem={safetyProblem}
        onChange={(next) =>
          onResultChange?.({ quantity: "safetyFactor", deformation, mode, components, legend: legendChoice, safety: next })
        }
        onClose={() => closePanel("safety")}
      />
    ) : null;

  const viewerCards = (cards: ReactNode) => (
    <ViewerCards host={cardsHost} legend={legendCard} footer={footer} places={cardPlaces} onChange={(grown) => view.current?.cardsChanged(grown)}>
      {cards}
    </ViewerCards>
  );

  return (
    <main className="pane pane-viewer" aria-label="3D viewer">
      <div className="viewer-canvas" ref={canvasHost} hidden={!shown} style={probing && legend ? { cursor: "crosshair" } : undefined} />
      {message !== null && (
        <p
          className={`viewer-message ${load.kind === "failed" || typeof contour === "string" ? "form-problem" : "pane-empty"}`}
          role={load.kind === "failed" || typeof contour === "string" ? "alert" : undefined}
        >
          {message}
        </p>
      )}
      {!shown && safetyProblem !== null && safetyTool !== null && viewerCards(safetyTool)}
      {shown && (
        <>
          <div className="viewer-chips">
            {apply.length > 0 && (
              <div className="viewer-pick">
                <FilterTools apply={apply} inForce={inForce} takes={takes} edgesKnown={model?.edges != null} onChoose={onFilterChange} />
                <fieldset className="viewer-filter">
                  <legend className="visually-hidden">Selection tools</legend>
                  <button
                    type="button"
                    className="viewer-filter-tool"
                    aria-pressed={boxOn}
                    aria-keyshortcuts={BOX_SELECT_KEY}
                    title={
                      boxOn
                        ? "Dragging draws a box. Left to right takes what is wholly inside, right to left what it touches; Shift adds, Ctrl removes. Press B to orbit again"
                        : "Drag a box to select (B)"
                    }
                    onClick={() => setBoxing((was) => !was)}
                  >
                    <SquareDashedMousePointer size={16} aria-hidden="true" />
                    <span className="ui-vh">Box</span>
                  </button>
                </fieldset>
              </div>
            )}
            <div className="viewer-hover" aria-live="polite">
              {previewing ? "Preview read in your browser" : hovered !== null ? describe(hovered) : ""}
            </div>
            {model?.analysis && (
              <div className="viewer-mesh">
                Mesh: {count(model.analysis.elementCount)} elements, {count(model.analysis.nodeCount)} nodes
              </div>
            )}
            {(hiddenNow !== null || hidingNote !== null) && (
              <div className="viewer-hidden" role="status">
                {hidingNote !== null ? (
                  <span className="viewer-hidden-note">{hidingNote}</span>
                ) : (
                  <span>
                    <EyeOff size={14} aria-hidden="true" /> {hiddenNow}. Still meshed and solved.
                  </span>
                )}
                {hiddenNow !== null && (
                  <button type="button" title="Show every hidden body and face (Shift+F9 for bodies, Shift+F8 for faces)" onClick={showAll}>
                    Show all
                  </button>
                )}
              </div>
            )}
            {legend && <Legend contour={legend} card={legendCard} />}
          </div>
          <ViewCube
            subscribe={subscribe}
            onLookFrom={(from) => view.current?.resetView(from)}
            onIsometric={() => view.current?.resetView()}
          />
          <AxisTriad subscribe={subscribe} />
          <div ref={toolStrip} className="viewer-toolbar" role="toolbar" aria-label="View tools" aria-orientation="vertical">
            <button
              type="button"
              className="tool"
              title="Reset view: an isometric view of the whole model (Numpad 0; A, F7 or a double click on the background frames it from where you look)"
              onClick={() => view.current?.resetView()}
            >
              <Maximize size={18} aria-hidden="true" />
              <span className="tool-label">Reset view</span>
            </button>
            {fullScreen !== undefined && (
              <button
                type="button"
                className="tool"
                aria-pressed={fullScreen.on}
                aria-keyshortcuts="F11"
                title={fullScreen.on ? "Full screen: bring back the tree, panels and ribbon (F11 or Escape)" : "Full screen: give the viewer the whole screen (F11)"}
                onClick={fullScreen.onToggle}
              >
                {fullScreen.on ? <Shrink size={18} aria-hidden="true" /> : <Expand size={18} aria-hidden="true" />}
                <span className="tool-label">Full screen</span>
              </button>
            )}
            <button
              type="button"
              className="tool"
              aria-pressed={panel === "style"}
              aria-keyshortcuts="F6"
              title="Style: shaded, see-through or lines alone (F6 moves to the next)"
              onClick={() => toggle("style")}
            >
              <Paintbrush size={18} aria-hidden="true" />
              <span className="tool-label">Style</span>
            </button>
            {takesSymbols && (
              <label className="tool tool-toggle" title="Loads and supports: mark where each acts on the model, and which way">
                <input
                  type="checkbox"
                  className="tool-check"
                  checked={symbolsShown}
                  onChange={(event) => showSymbols(event.target.checked)}
                />
                <ArrowDownToDot size={18} aria-hidden="true" />
                <span className="tool-label">Loads and supports</span>
              </label>
            )}
            {legend && <span className="tool-gap" aria-hidden="true" />}
            {/* The Probe tool (ADR-349): the ribbon's button and this one work the same state.
                With the tools drawn as icons the strip has room for it at 1280 by 720 (M25.7b). */}
            {legend && (
              <label className="tool tool-toggle" title="Probe: click the model to read the value at the nearest node; press again or Escape to stop">
                <input type="checkbox" className="tool-check" checked={probing} onChange={(event) => setProbing(event.target.checked)} />
                <Locate size={18} aria-hidden="true" />
                <span className="tool-label">Probe</span>
              </label>
            )}
            {legend && (
              <label className="tool tool-toggle" title="Min and max: mark the smallest and largest value">
                <input
                  type="checkbox"
                  className="tool-check"
                  checked={extremes}
                  onChange={(event) => setExtremes(event.target.checked)}
                />
                <ArrowDownUp size={18} aria-hidden="true" />
                <span className="tool-label">Min and max</span>
              </label>
            )}
            <span className="tool-gap" aria-hidden="true" />
            <label className="tool tool-toggle" title="Cut plane: cut the model with a plane and look inside">
              <input
                type="checkbox"
                className="tool-check"
                checked={cutSetting !== null}
                onChange={(event) => setCutSetting(event.target.checked ? { axis: 0, at: 0.5, flipped: false } : null)}
              />
              <Scissors size={18} aria-hidden="true" />
              <span className="tool-label">Cut plane</span>
            </label>
            {bodyList !== null && (
              <button
                type="button"
                className="tool"
                aria-pressed={panel === "bodies"}
                title="Bodies: show or hide bodies (F9 hides the bodies selected, Ctrl+F9 shows only them, Shift+F9 shows all)"
                onClick={() => toggle("bodies")}
              >
                <Boxes size={18} aria-hidden="true" />
                {hiddenBodies.size > 0 && (
                  <span className="tool-badge" aria-hidden="true">
                    {bodyList.length - hiddenBodies.size}/{bodyList.length}
                  </span>
                )}
                <span className="tool-label">
                  Bodies{hiddenBodies.size > 0 ? ` (${bodyList.length - hiddenBodies.size} of ${bodyList.length})` : ""}
                </span>
              </button>
            )}
            {simulationId !== null && (
              <button
                type="button"
                className="tool"
                aria-pressed={panel === "views"}
                title="Views: save the camera, hidden bodies and result display, and go back to them"
                onClick={() => toggle("views")}
              >
                <Eye size={18} aria-hidden="true" />
                <span className="tool-label">Views</span>
              </button>
            )}
          </div>
          {viewerCards(<>
            {panel === "style" && <StylePanel style={style} onChange={setStyle} />}
            {panel === "information" && inForce !== null && model !== null && (
              <SelectionInformation
                filter={inForce}
                tags={sorted}
                model={model}
                bodyLabels={labels}
                vertices={vertices ?? []}
                lengthUnit={lengthUnit}
                areaUnit={areaUnit}
                onClose={() => setPanel(null)}
              />
            )}
            {panel === "expand" && expandable && (
              <ExpandPanel
                count={selection.size}
                limitText={limitText}
                onLimitText={(text) => {
                  setLimitText(text);
                  // What the last expand did was at the old limit.
                  setExpanded(null);
                }}
                outcome={expanded !== null && expanded.selection === selection ? expanded.outcome : null}
                busy={expanding}
                onExpand={expand}
                onClose={() => setPanel(null)}
              />
            )}
            {panel === "bodies" && bodyList !== null && (
              <BodiesPanel
                bodies={bodyList}
                labels={labels}
                colours={bodies?.colours ?? NO_COLOURS}
                hidden={hiddenBodies}
                onChange={setHiddenBodies}
                onIsolate={(tag) => setHiddenBodies(new Set(bodyList.filter((other) => other !== tag)))}
                seeThrough={seeThroughBodies}
                onSeeThroughChange={setSeeThroughBodies}
              />
            )}
            {panel === "measure" && (
              <MeasurePanel
                filter={model?.results ? null : inForce}
                measurement={measurement}
                bodyLabels={labels}
                onClose={() => setPanel(null)}
              />
            )}
            {panel === "mass" && masses !== null && (
              <MassPanel bodies={masses.each} total={masses.total} bodyLabels={labels} onClose={() => setPanel(null)} />
            )}
            {panel === "views" && simulationId !== null && (
              <ViewsPanel list={views.list} onApply={applyView} onSave={saveView} onDelete={deleteView} />
            )}
            {legend && resultPanels.has("legend") && (
              <LegendPanel
                key={`${quantity}:${legend.unit}`}
                contour={legend}
                legend={legendSettings(legendChoice)}
                onChange={(next) => onResultChange?.({ quantity, deformation, mode, components, legend: next })}
                onClose={() => closePanel("legend")}
              />
            )}
            {safetyTool}
            {legend && resultPanels.has("statistics") && (
              <StatisticsPanel
                contour={legend}
                statistics={statistics}
                over={statisticsOver}
                choices={statisticsChoices}
                region={regionStatistics}
                highlight={statisticsHighlight}
                bodyLabels={labels}
                lengthUnit={units?.length ?? lengthUnit}
                onOver={setStatisticsOver}
                onHighlight={setStatisticsHighlight}
                onClose={() => closePanel("statistics")}
              />
            )}
            {legend && resultPanels.has("iso") && (
              <IsoPanel
                contour={legend}
                level={insideShapes?.level ?? isoLevel ?? (legend.drawn.min + legend.drawn.max) / 2}
                onChange={setIsoLevel}
                onClose={() => closePanel("iso")}
                status={
                  volume?.problem
                    ? volume.problem
                    : insideShapes?.iso == null
                      ? "Loading the mesh and the values inside it…"
                      : insideShapes.iso.triangles.length === 0
                        ? "No point inside the model takes this value. Move the slider."
                        : `Passes through ${count(insideShapes.iso.elementsCut)} elements.`
                }
              />
            )}
            {legend && resultPanels.has("threshold") && (
              <ThresholdPanel
                contour={legend}
                range={insideShapes?.range ?? band ?? legend.drawn}
                onChange={setBand}
                onClose={() => closePanel("threshold")}
                status={
                  volume?.problem
                    ? volume.problem
                    : insideShapes?.kept == null
                      ? "Loading the mesh and the values inside it…"
                      : `Keeps ${count(insideShapes.kept.elementsKept)} of ${count(insideShapes.kept.elementsShown)} elements.`
                }
              />
            )}
            {legend && pathOpen && (
              <PathPanel
                rows={pathRows}
                onRowsChange={setPathRows}
                lengthUnit={pathLengthUnit}
                picking={pathPicking}
                onPickingChange={setPathPicking}
                probes={probes.length}
                onThroughProbes={pathThroughProbes}
                samplesText={samplesText}
                onSamplesText={setSamplesText}
                quantity={{ label: legend.label, unit: legend.unit, kind: legend.kind, shown: (v) => valueIn(legend, v) }}
                plot={pathPlot}
                status={pathStatus}
                onSave={savePath}
                onClose={() => closePanel("path")}
              />
            )}
            {legend && xyOpen && xyAxis !== null && typeof xyAxis !== "string" && model !== null && (
              <XyPanel
                axis={xyAxis}
                lines={xyLines}
                valueUnit={xyLines[0]?.unit ?? ""}
                frequencyUnit={xyUnits.frequency ?? "Hz"}
                lengthUnit={xyLengthUnit}
                probes={probes.map((vertex) => {
                  const p = model.mesh.positions;
                  return { vertex, position: [p[3 * vertex] ?? 0, p[3 * vertex + 1] ?? 0, p[3 * vertex + 2] ?? 0] as const };
                })}
                faces={statisticsChoices.faces}
                supports={xySupports}
                quantity={xyQuantity}
                problemOf={(source) => addProblem(xyCurves, xyCurveOf(source))}
                onAdd={addXyCurve}
                onRemove={(key) => setXyCurves(xyCurves.filter((c) => c.id !== key))}
                onClear={() => setXyCurves([])}
                status={xyStatus}
                onSave={saveXy}
                onClose={() => closePanel("xy")}
              />
            )}
            {legend && lineOpen && (
              <LinearisePanel
                lines={allLines}
                chosen={chosenLine}
                onChoose={(id) => {
                  setLineChosen(id);
                  setLinePicking(null);
                  setLineNote(null);
                }}
                onAdd={addLine}
                onRemove={removeLine}
                onChange={(line) => {
                  setLineNote(null);
                  changeLine(line);
                }}
                onStore={() => lines?.onStore()}
                readOnly={lines === null || lines.readOnly}
                systems={lineSystems}
                materials={wallMaterials}
                lengthUnit={lineLengthUnit}
                stressUnit={stressUnit}
                picking={linePicking}
                onPicking={(next) => {
                  setLinePicking(next);
                  if (next !== null) setPathPicking(false);
                }}
                onThroughWall={lineThroughWall}
                outcome={lineReading !== null && typeof lineReading !== "string" ? lineReading : null}
                status={lineNote ?? lineStatus}
                resultSet={setShown === undefined ? null : `${setShown.kind === "loadCase" ? "load case" : "combination"} ${setShown.name}`}
                column={lineColumn ?? equivalentOf(chosenLine?.method ?? "asme")}
                onColumn={setLineColumn}
                onSave={saveLine}
                onClose={() => closePanel("linearise")}
              />
            )}
            {cutSetting !== null && (
              <CutPanel
                setting={cutSetting}
                onChange={setCutSetting}
                onClose={() => setCutSetting(null)}
                where={
                  legend
                    ? sectionWhere(volumeBox, plane, units?.length ?? lengthUnit)
                    : sectionWhere(surfaceBox, surfacePlane, lengthUnit)
                }
                status={
                  drawing !== null
                    ? "Shows whole elements on the near side of the plane."
                    : !legend
                    ? "Faces inside can be picked through the cut. Results show their values on it."
                    : volume?.problem
                      ? volume.problem
                      : section === null || legend.cut === null || sectionShape === null
                        ? "Loading the mesh and the values inside it…"
                        : section.triangles.length === 0
                          ? "The plane misses the model. Move it with the slider."
                          : `Cuts ${count(section.elementsCut)} elements.`
                }
              />
            )}
            {qualityShown && qualityView !== null && (
              <ViewerQualityPanel
                view={qualityView}
                summary={qualitySummary}
                files={quality.files}
                legend={drawing?.legend ?? null}
                drawn={qualityFiles === null ? null : (drawing?.drawn ?? 0)}
                lengthUnit={lengthUnit}
                onChange={quality.onChange}
                onClose={() => quality.onChange(null)}
              />
            )}
          </>)}
          {menu !== null && inForce !== null && (
            <SelectionMenu
              menu={menu}
              area={{ width: canvasHost.current?.clientWidth ?? 0, height: canvasHost.current?.clientHeight ?? 0 }}
              filter={inForce}
              selected={selections[inForce].tags}
              describe={describe}
              onInvert={
                invertShown
                  ? () => {
                      setMenu(null);
                      invert();
                    }
                  : undefined
              }
              onExpand={
                expandable && selection.size > 0
                  ? (how) => {
                      setMenu(null);
                      // The panel says what was added, and holds the angle limit.
                      setPanel("expand");
                      expand(how);
                    }
                  : undefined
              }
              onPick={(tag) => {
                setMenu(null);
                view.current?.showHover(null);
                const picked = selections[inForce];
                picked.onChange(toggleFace(picked.tags, tag), [tag]);
              }}
              onHover={(tag) => view.current?.showHover(tag)}
              onClose={() => setMenu(null)}
            />
          )}
          <div ref={footer} className="viewer-footer">
            {legend && model && (
              <Probes
                contour={legend}
                probes={probes}
                on={probing}
                hintSeen={hints.seen("probe")}
                positions={model.mesh.positions}
                lengthUnit={units?.length ?? lengthUnit}
                onClear={() => setProbes([])}
              />
            )}
            {!legend && inForce !== null && (
              <section className="viewer-selection" aria-label={`Selected ${picking.many}`}>
                {sorted.length === 0 ? (
                  <span
                    className={`${boxOn ? "viewer-hint viewer-hint-box" : "viewer-hint"}${hints.seen(boxOn ? "box" : selectHint) ? " viewer-hint-seen" : ""}`}
                  >
                    {boxOn
                      ? `Drag to the right for the ${picking.many} wholly inside, to the left for those it touches. Shift adds, Ctrl removes.`
                      : `Click ${picking.one === "edge" ? "an edge" : `a ${picking.one}`} to select it. Drag to orbit, scroll to zoom.`}
                  </span>
                ) : (
                  <>
                    <Layers3 size={14} aria-hidden="true" />
                    <span>
                      {sorted.length === 1 ? `1 ${picking.one} selected` : `${sorted.length} ${picking.many} selected`}:{" "}
                      {listed(sorted)}
                    </span>
                    <button
                      type="button"
                      aria-pressed={panel === "information"}
                      aria-keyshortcuts="I"
                      title="What is selected, with its sizes (I)"
                      onClick={() => toggle("information")}
                    >
                      <Info size={14} aria-hidden="true" />
                      Information
                    </button>
                    {expandable && (
                      <button
                        type="button"
                        aria-pressed={panel === "expand"}
                        title="Extend the selection to the faces that meet it smoothly or to its fillets, or add the faces of the same area or fillet radius"
                        onClick={() => toggle("expand")}
                      >
                        <Spline size={14} aria-hidden="true" />
                        Expand
                      </button>
                    )}
                    {invertShown && (
                      <button type="button" title={`Select every ${picking.one} shown that is not selected, and only those`} onClick={invert}>
                        <ArrowRightLeft size={14} aria-hidden="true" />
                        Invert
                      </button>
                    )}
                    <button type="button" onClick={clear}>
                      Clear
                    </button>
                  </>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </main>
  );
}
