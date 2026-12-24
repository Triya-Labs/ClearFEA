// SPDX-License-Identifier: AGPL-3.0-or-later
// The three.js scene behind the viewer: renders a display mesh, orbits and zooms with the
// mouse, and reports which face is under the pointer and which face was clicked. React state
// (selection, hover text) lives in Viewer.tsx; this class only draws what it is told. Given
// band coordinates per vertex (M1.9), it colours the model in result bands instead of by face.
// Given the geometry's edges (M2.8), it draws them and picks edges instead of faces. While it
// shows results, a click probes the surface vertex nearest the pointer, and labelled markers
// (min/max and probes, M3.3) are drawn as an HTML layer over the canvas at their vertices.
// Given a cut plane (M3.4, ADR-053), it hides the model on the plane's far side and draws the
// section there. The cut is made on the undeformed shape, so the model is clipped by each
// point's undeformed position (a `reference` attribute) and the section meets it exactly on
// the deformed shape too. Faces can be hidden (M3.6, to hide bodies): they are not drawn,
// picked or probed, and the camera can be read and set to restore a saved view. Given a swing
// per vertex (M6.2, a mode shape drawn deformed), it animates the model, its outlines and the
// section between the undeformed shape and the shape drawn, through the opposite one, in the
// vertex shader, so a frame moves nothing on the CPU. For report figures (M7.2, ADR-011) it can
// draw arrows (a load's direction), frame the model from a chosen direction and hand over the
// picture with where its markers and axes fall, to be finished on a 2D canvas. The interactive
// viewer (UI redesign, ADR-094) also draws on a transparent canvas over a gradient, tells
// listeners where the camera points (the view cube and axis triad), offers display styles, and
// with a cut plane fills the cut with a cap and outlines the plane, so a geometry or mesh can be
// sectioned before it is solved. The selection filter (M19.11a, ADR-199) says what a click picks:
// whole bodies (a face's body, painted all at once), faces, the geometry's edges, or its
// vertices, drawn as dots where the edges end. With box select on (M19.11b, ADR-200) a left drag
// draws a box instead of orbiting, and the box takes what boxSelect.ts says it takes; a click with
// Shift adds and any other toggles, and a right click without a drag lists what lies under the
// pointer, front to back, for select other. The symbols of the setup's supports and loads (M22.22,
// ADR-401) are a layer of their own, symbolLayer.ts, which is given the camera before each frame.

import {
  AmbientLight,
  BackSide,
  Box3,
  BoxGeometry,
  EdgesGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Line,
  LineLoop,
  LineBasicMaterial,
  LineSegments,
  Group,
  Points,
  PointsMaterial,
  Mesh,
  MOUSE,
  type Material,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  Sphere,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import {
  type BoxKind,
  bodiesUnder,
  boxBodies,
  boxEdges,
  boxFaces,
  boxOf,
  boxVertices,
  changeOf,
  clickAdds,
  edgesUnder,
  facesInBox,
  facesUnder,
  projectorOf,
  type Rect,
  type SelectionChange,
  type Visibility,
  verticesUnder,
} from "./boxSelect";
import { type DisplayFace, type DisplayMesh, faceAtTriangle, faceOutlines, triangleEdges } from "./displayMesh";
import { type EdgePolyline, type EdgeSegments, edgeSegments, nearestEdge } from "./edges";
import {
  AutoFraming,
  besideCover,
  type Cover,
  clearOfCover,
  coveredSides,
  everythingOver,
  type Fit,
  fitWithin,
  freeSpace,
  grownCard,
  hiddenShare,
  keepsFraming,
  labelAside,
  MOST_HIDDEN,
  NO_COVER,
} from "./framing";
import { type LabelBox, meets, placeLabel } from "./labels";
import { nearestPoint } from "./vertices";
import { BAND_COLOURS, nearestCorner, SWING_PERIOD_MS } from "./resultFields";
import type { Plane } from "./section";
import { SymbolLayer } from "./symbolLayer";
import type { ItemSymbols } from "./symbols";

/** A sphere or box of influence as the viewer draws it (M20.10f), in metres. */
export type RegionDrawn =
  | { shape: "sphere"; centre: [number, number, number]; radius: number }
  | { shape: "box"; centre: [number, number, number]; extents: [number, number, number] };

/** An arrow drawn over the model (M7.2): from `origin` along `direction`, `length` long, in metres. */
/** An arrow over the model; colour is a CSS colour, the report figures' red when left out. */
export type Arrow = {
  origin: [number, number, number];
  direction: [number, number, number];
  length: number;
  colour?: string;
};

/** What the scene looks like now, for a report figure (M7.2): the picture, where each marker
 * falls on it, and which way the global x, y and z axes point on screen (y down). */
export type Snapshot = {
  image: HTMLCanvasElement;
  markers: { marker: Marker; x: number; y: number }[];
  axes: [number, number][];
};

/** Options for a ModelView that draws report figures rather than the interactive viewer. */
/** `background`: a figure's colour, or "transparent" for a figure painted on a ground of its own. */
export type ModelViewOptions = {
  pixelRatio?: number;
  background?: string;
  /** What stands over the canvas now: the results legend and the tool strip (M25.7b), and the
   * cards the tools open (M22.29), which fit and reset view frame the model clear of, and the
   * small things at its edges. A marker's label and a load's or support's name stand where none of
   * them hides it (M22.37). */
  cover?: () => Cover;
};

/** Where the camera is and what it looks at, in metres (a saved view's camera, M3.6). */
export type CameraView = { position: [number, number, number]; target: [number, number, number] };

const COLOURS = {
  background: new Color("#e9ecef"),
  face: new Color("#b8c0c8"),
  hover: new Color("#a5d8ff"),
  selected: new Color("#1c7ed6"),
  selectedHover: new Color("#4dabf7"),
  outline: new Color("#495057"),
  elementEdge: new Color("#343a40"),
  edge: new Color("#212529"),
  arrow: new Color("#c92a2a"),
  cap: new Color("#d9822b"),
  plane: new Color("#2563eb"),
  /** The measure line and its ends (M20.10e): orange, apart from the selection's blues. */
  measure: new Color("#e8590c"),
  /** A path plot's path and its points (M21.5): magenta, apart from every band colour. */
  path: new Color("#d6336c"),
  /** Classification lines (M21.1): violet, apart from the path's magenta and every band colour. */
  line: new Color("#7048e8"),
};

/** A surface drawn inside the model (M17.3): positions as drawn, undeformed positions the cut
 * plane clips by, triangles, a band coordinate per vertex and, while the model moves, how far
 * each vertex moves as for setSwing. */
export type Overlay = {
  positions: Float32Array;
  reference: Float32Array;
  indices: Uint32Array;
  coordinates: Float32Array;
  swing?: Float32Array;
  /**
   * Colours of its own, from coordinate 0 to 1 in equal steps, in place of the result bands: the
   * mesh's quality views (M20.9c) colour elements by the gate's rows.
   */
  palette?: readonly string[];
  /** Lines drawn over it, as pairs of x, y, z: the element edges of the mesh's quality views. */
  lines?: Float32Array;
  /** True: the cut plane does not clip it, so the mesh's section cut shows whole elements (M20.9c). */
  whole?: boolean;
};

/** How the interactive viewer draws the model (UI redesign): shaded with its outlines or element
 * edges, shaded alone, see-through, or its lines alone with hidden lines removed. */
export type DisplayStyle = "shadedEdges" | "shaded" | "transparent" | "hiddenLines";

/** Which way the camera looks, as its right, up and back unit vectors in world axes. */
export type CameraBasis = { right: [number, number, number]; up: [number, number, number]; back: [number, number, number] };

/** Lines drawn over the faces: the face outlines of a geometry, or every element edge of a mesh. */
export type Edges = "outlines" | "elements";

/**
 * Which faces a material of the model's surface draws: all (false, a surface of its own), the
 * shown faces that are not see-through ("solid"), or the shown faces of the bodies drawn
 * see-through on their own ("seeThrough", M22.8).
 */
type Hiding = false | "solid" | "seeThrough";

/** How much of a face's colour a see-through face keeps: the see-through style's and a see-through body's. */
const SEE_THROUGH_OPACITY = 0.35;

/** A texture with one texel per result band, sampled without blending so bands stay sharp. */
function bandTexture(colours: readonly string[]): DataTexture {
  const texels = new Uint8Array(colours.length * 4);
  colours.forEach((hex, k) => {
    const value = Number.parseInt(hex.slice(1), 16);
    texels.set([(value >> 16) & 255, (value >> 8) & 255, value & 255, 255], k * 4);
  });
  const texture = new DataTexture(texels, colours.length, 1);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** A white disc on a clear square, so the vertices' dots are round. */
function dotTexture(): DataTexture {
  const size = 32;
  const texels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inside = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) <= size / 2 - 1;
      texels.set([255, 255, 255, inside ? 255 : 0], (y * size + x) * 4);
    }
  }
  const texture = new DataTexture(texels, size, size);
  texture.needsUpdate = true;
  return texture;
}

/** The direction the camera looks from by default. */
export const ISOMETRIC: readonly [number, number, number] = [1, 0.8, 1.2];

/** How far a marker's label starts above its dot, in pixels. */
const LABEL_RISE = 24;

/** How much of the space beside a card the model's box fills, across or up and down. */
const CLEAR_FILL = 0.9;

/** The eight corners of a box. */
function cornersOf({ min, max }: Box3): Vector3[] {
  return [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => new Vector3(x, y, z))));
}

/** The unit direction the camera looks from; looking straight down y, the camera's up (y) would
 * be undefined, so it leans a little. */
function lookingFrom(from: readonly [number, number, number]): Vector3 {
  const direction = new Vector3(...from).normalize();
  if (Math.abs(direction.y) > 0.999) direction.set(0.02, Math.sign(direction.y), 0.02).normalize();
  return direction;
}

/** A press that moves less than this many pixels before release is a click, not an orbit. */
const CLICK_SLOP_PX = 4;

/** How near the pointer an edge must pass on screen to be hovered or picked. */
const EDGE_SLOP_PX = 10;

/**
 * Widths of the geometry's edges on screen while they are picked (M9, ADR-105): WebGL draws plain
 * lines 1 px wide, too thin to see which edge is picked, so edges are wide lines, and the
 * hovered and selected ones wider still.
 */
const EDGE_WIDTH_PX = 2.5;
const PICKED_EDGE_WIDTH_PX = 6;

/** Sizes of the vertices' dots on screen (M19.11a): every vertex, and the hovered and selected. */
const VERTEX_SIZE_PX = 7;
const PICKED_VERTEX_SIZE_PX = 12;

/** What a click picks (the selection filter, M19.11a): bodies, faces, edges or vertices. Edges
 * and vertices are picked among those given to setEdges and setVertices. */
export type PickMode = "bodies" | "faces" | "edges" | "vertices";

/** A vertex to draw and pick: its tag and position in metres. */
export type VertexPoint = { tag: number; position: readonly [number, number, number] };

/** Where a right click was, and what lies under it, nearest first. */
export type ViewerMenu = { x: number; y: number; under: number[] };

export type ModelViewEvents = {
  /** The body, face, edge or vertex under the pointer changed, as the pick mode says; null when
   * there is none. */
  onHover: (tag: number | null) => void;
  /** A body, face, edge or vertex was clicked (not dragged), as the pick mode says: with Shift
   * to add it, otherwise (no `how`), with Ctrl or without, to toggle it (M22.37). */
  onPick: (tag: number, how?: "add") => void;
  /** With box select on, a box was dragged (M19.11b): what it takes, and what to do with the selection. */
  onBox?: (tags: number[], how: SelectionChange) => void;
  /** A right click without a drag while picking (M19.11b): where, in CSS pixels from the canvas's
   * top left, and what the pick mode picks under the pointer, nearest first (select other). */
  onMenu?: (menu: ViewerMenu) => void;
  /** While the model shows results, the surface was clicked: the vertex nearest the click. */
  onProbe?: (vertex: number) => void;
  /**
   * While points are picked on results (setPointPicking, M21.5), the surface or the cut plane's
   * section was clicked: the triangle's three vertices there and the click's weights on them.
   */
  onPoint?: (point: PickedPoint) => void;
  /** The label of a support's or load's symbols was clicked (M22.22): the item's id. */
  onSymbol?: (id: string) => void;
  /** The browser took the graphics away (false), and the model is not drawn, or gave them back (true), and it is. */
  onGraphics?: (drawing: boolean) => void;
};

/** A point clicked on the model or on the cut plane's section: where it lies in a triangle of
 * either, so the caller can place it on the undeformed shape whatever shape is drawn. */
export type PickedPoint = {
  on: "surface" | "section";
  corners: readonly [number, number, number];
  weights: readonly [number, number, number];
};

/** A labelled point on the model: the smallest or largest value, or a probe (M3.3). The vertex
 * is the model's, or with `onSection` the cut plane section's (M3.4). A path plot's point (M21.5)
 * and a classification line's name (M22.19) are placed at `position` instead, on the shape drawn,
 * and shown wherever they lie. */
export type Marker = {
  vertex: number;
  kind: "min" | "max" | "probe" | "path" | "line" | "fault";
  text: string;
  onSection?: boolean;
  position?: readonly [number, number, number];
};

/** What a cut plane shows (M3.4): the plane, on the undeformed shape, and the section drawn
 * where it cuts the model, coloured like the model by band coordinates. */
export type Cut = {
  plane: Plane;
  /** x, y, z per section vertex, on the shape drawn (deformed or not). */
  positions: Float32Array;
  /** Three section vertex indices per triangle, counter-clockwise seen from the cut-away side. */
  indices: Uint32Array;
  coordinates: Float32Array;
  /** While the model swings (M6.2): how far each section vertex moves, as for setSwing. */
  swing?: Float32Array;
  /** False draws no cap over the opening: the mesh's section cut (M20.9c) shows whole elements there. */
  cap?: boolean;
};


/** How the model moves (M17.2): a mode shape swings either way about the undeformed shape; a
 * static deformed shape grows from the undeformed one and back. */
export type SwingKind = "swing" | "grow";

export type SwingOptions = { kind?: SwingKind; periodMs?: number; paused?: boolean };

/** Adds `transformed += swing * swingPhase` to a material's vertex shader: the vertex moves
 * along its swing attribute by the shared phase (0 while nothing swings). */
function swingVertices(shader: { vertexShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec3 swing;\nuniform float swingPhase;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed += swing * swingPhase;");
}

/** Texture coordinates for band coordinates: u along the band texture, v in its middle. */
function bandUv(coordinates: Float32Array): Float32Array {
  const uv = new Float32Array(coordinates.length * 2);
  coordinates.forEach((u, v) => {
    uv[v * 2] = u;
    uv[v * 2 + 1] = 0.5;
  });
  return uv;
}

export class ModelView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, 0.001, 10);
  private readonly controls: OrbitControls;
  private readonly raycaster = new Raycaster();
  private readonly resize: ResizeObserver;
  private mesh: DisplayMesh | null = null;
  private facesByTag = new Map<number, DisplayFace>();
  private surface: Mesh<BufferGeometry, MeshStandardMaterial> | null = null;
  /**
   * The faces of bodies drawn see-through on their own (M22.8, SPEC 3.3 and 3.5): the surface's
   * geometry again with a see-through material, which draws only those faces while the surface
   * draws only the others. It is never picked; the surface is, whole, as before.
   */
  private seeThrough: Mesh<BufferGeometry, MeshStandardMaterial> | null = null;
  private outlines: LineSegments | null = null;
  private edges: EdgeSegments | null = null;
  /** The edges as given, for box select and select other. */
  private edgePolylines: readonly EdgePolyline[] = [];
  private edgeLines: LineSegments2 | null = null;
  /** The hovered and selected edges, drawn again wider over edgeLines. */
  private pickedEdgeLines: LineSegments2 | null = null;
  private mode: PickMode = "faces";
  private hovered: number | null = null;
  private hoveredEdge: number | null = null;
  private selected = new Set<number>();
  private selectedEdges = new Set<number>();
  /** Each face's body, for picking bodies; a face two bodies share counts as the first's. */
  private bodyOfFace: ReadonlyMap<number, number> = new Map();
  private hoveredBody: number | null = null;
  private selectedBodies = new Set<number>();
  private vertices: readonly VertexPoint[] | null = null;
  private vertexDots: Points<BufferGeometry, PointsMaterial> | null = null;
  /** The hovered and selected vertices, drawn again larger over vertexDots. */
  private pickedVertexDots: Points<BufferGeometry, PointsMaterial> | null = null;
  private dot: DataTexture | null = null;
  private hoveredVertex: number | null = null;
  private selectedVertices = new Set<number>();
  private pressedAt: { x: number; y: number } | null = null;
  /** Whether a left drag draws a box (M19.11b), where the box being drawn started, and the box. */
  private boxing = false;
  private boxStart: { x: number; y: number } | null = null;
  private readonly boxShown: HTMLDivElement;
  /** Where the right button went down, to tell a right click from a right drag. */
  private rightAt: { x: number; y: number } | null = null;
  /** The press going on opened the right click's menu, as Ctrl with a click does on a Mac: it picks nothing. */
  private menuOpened = false;
  /** Where the pointer is, and whether the person holds the camera: a drag or a turn of the wheel. */
  private pointerAt = { x: 0, y: 0 };
  private steering = false;
  private frame = 0;
  private bands: DataTexture | null = null;
  /** The band colours from the smallest value's to the largest's (M17.1). */
  private bandColours: readonly string[] = BAND_COLOURS;
  /** Whether a click picks a face; off while the model shows results. */
  private picking = true;
  private readonly markerLayer: HTMLDivElement;
  private markers: { marker: Marker; element: HTMLDivElement }[] = [];
  /** Undeformed position of each model vertex, which the cut plane clips by. */
  private reference: Float32Array | null = null;
  private section: Mesh<BufferGeometry, MeshStandardMaterial> | null = null;
  /** Iso-surfaces and threshold surfaces drawn inside the model (M17.3). */
  private overlays: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
  /** The overlays' own lines and colours (M20.9c), cleared with them. */
  private overlayLines: LineSegments[] = [];
  private overlayPalettes: DataTexture[] = [];
  private plane: Plane | null = null;
  /** Faces not drawn (M3.6); kept across setMesh, since every model of a geometry uses its tags. */
  private hiddenFaces: ReadonlySet<number> = new Set();
  /** Faces drawn see-through whatever the display style (M22.8); kept across setMesh, as hiddenFaces. */
  private seeThroughFaces: ReadonlySet<number> = new Set();
  /** Which outlines setMesh drew, so they can be redrawn without the hidden faces. */
  private edgesKind: Edges = "outlines";
  /** Shared by every clipped material's shader; cutOn is 0 while there is no cut. */
  private readonly clip = {
    cutNormal: { value: new Vector3() },
    cutOffset: { value: 0 },
    cutOn: { value: 0 },
    /** sin(ωt) − 1 while the model swings (M6.2), else 0: the drawn shape at the start. */
    swingPhase: { value: 0 },
  };
  /** How far each model vertex moves from the shape drawn to the undeformed one while the
   * model swings, or null (M6.2). */
  private swing: Float32Array | null = null;
  private swingFrame = 0;
  /** How the model moves (M17.2) and how far into a cycle it is, 0 to 1. */
  private swingKind: SwingKind = "swing";
  private swingAt = 0;
  private readonly frameListeners = new Set<(canvas: HTMLCanvasElement) => void>();
  private arrows: Group[] = [];
  /** The measure line between two picked entities (M20.10e), or null. */
  private measureLine: Group | null = null;
  /** A path plot's path (M21.5), or null. */
  private pathLine: Group | null = null;
  private classificationLines: Group | null = null;
  /** Whether a click on results places a path point (M21.5) rather than a probe. */
  private pointPicking = false;
  /** Each face's own colour, its body's (M20.10e); a face not listed is drawn grey. */
  private faceColours = new Map<number, Color>();
  /** Selected faces drawn in a colour of their own in place of the selection's (M20.13b). */
  private selectedColours = new Map<number, Color>();
  /** Whether this is the interactive viewer rather than a report figure's scene. */
  private readonly interactive: boolean;
  private style: DisplayStyle = "shadedEdges";
  /** Back faces drawn in one colour where the cut plane opens the model (interactive only). */
  private cap: Mesh<BufferGeometry, MeshBasicMaterial> | null = null;
  /** The cut plane's outline and faint fill (interactive only). */
  private planeShown: Group | null = null;
  /** Split by plane's plane (M20.10c), drawn over the model. */
  private splitPlane: Group | null = null;
  /** A sphere or box of influence (M20.10f), drawn over the model. */
  private region: Group | null = null;
  /** The symbols of the setup's supports and loads (M22.22), and the layer of their labels. */
  private readonly symbols: SymbolLayer;
  private readonly symbolLabels: HTMLElement;
  private readonly cameraListeners = new Set<(basis: CameraBasis) => void>();
  private readonly cover: () => Cover;
  private readonly autoFraming = new AutoFraming<CameraView>();
  /** While the model stands clear of a card, out of the canvas's middle: the point it turns about,
   * where that is drawn, and the direction it was last looked at from. */
  private pivot: { at: Vector3; aside: number; lift: number; from: Vector3 } | null = null;

  /** Throws if the browser cannot create a WebGL context. */
  constructor(
    private readonly container: HTMLElement,
    private readonly events: ModelViewEvents,
    options: ModelViewOptions = {},
  ) {
    this.interactive = options.background === undefined;
    this.cover = options.cover ?? (() => NO_COVER);
    // The interactive viewer draws over the gradient behind its canvas; a figure on its colour,
    // or clear ("transparent") for a report figure painted on its own ground (M25.9 follow-up).
    const clear = this.interactive || options.background === "transparent";
    this.renderer = new WebGLRenderer({ antialias: true, alpha: clear, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(options.pixelRatio ?? window.devicePixelRatio);
    if (clear) this.renderer.setClearColor(COLOURS.background, 0);
    else this.renderer.setClearColor(new Color(options.background));
    container.appendChild(this.renderer.domElement);
    this.symbolLabels = document.createElement("div");
    this.symbolLabels.className = "viewer-symbols";
    container.appendChild(this.symbolLabels);
    this.symbols = new SymbolLayer(this.scene, this.symbolLabels, (id) => this.events.onSymbol?.(id));
    this.markerLayer = document.createElement("div");
    this.markerLayer.className = "viewer-markers";
    container.appendChild(this.markerLayer);
    this.boxShown = document.createElement("div");
    this.boxShown.className = "viewer-box";
    this.boxShown.hidden = true;
    container.appendChild(this.boxShown);

    if (this.interactive) {
      // Sky and ground light give the interactive model some depth; figures keep the flat light.
      this.scene.add(new AmbientLight(0xffffff, 0.8));
      this.scene.add(new HemisphereLight(0xffffff, 0x8a94a6, 0.9));
    } else {
      this.scene.add(new AmbientLight(0xffffff, 1.2));
    }
    // The key light follows the camera, so the side the user looks at is always lit.
    const key = new DirectionalLight(0xffffff, 1.8);
    key.position.set(0.5, 1, 1);
    this.camera.add(key);
    this.scene.add(this.camera);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener("change", () => {
      // A drag or a zoom is a view the person chose; a click, with the pixel or two a hand moves
      // in it, picks something and leaves the view the viewer's (M22.29).
      if (this.steering && !this.clicking()) this.autoFraming.moved();
      this.turnAboutPivot();
      this.requestRender();
    });
    this.controls.addEventListener("start", () => {
      this.steering = true;
    });
    this.controls.addEventListener("end", () => {
      this.steering = false;
    });

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointermove", this.pointerMove);
    canvas.addEventListener("pointerleave", this.pointerLeave);
    canvas.addEventListener("pointerdown", this.pointerDown);
    canvas.addEventListener("pointerup", this.pointerUp);
    canvas.addEventListener("contextmenu", this.contextMenu);
    canvas.addEventListener("dblclick", this.doubleClick);
    // After the renderer's own two listeners, which make its state anew: it draws nothing by itself.
    canvas.addEventListener("webglcontextlost", this.graphicsLost);
    canvas.addEventListener("webglcontextrestored", this.graphicsBack);

    this.resize = new ResizeObserver(() => this.fitCanvas());
    this.resize.observe(container);
    this.fitCanvas();
  }

  /**
   * Replaces the model. The camera is framed on it unless `keepView` is set, which a switch
   * between a geometry, its mesh and its results uses so the user keeps looking where they were,
   * and the new model is about the old one's size (`keepsFraming`).
   * With `bandCoordinates` (0 for the smallest value to 1 for the largest, one per vertex) the
   * model is coloured in result bands and clicks no longer pick faces. `reference` is each
   * vertex's undeformed position when the mesh is drawn deformed; a cut plane clips by it.
   */
  setMesh(
    mesh: DisplayMesh,
    edges: Edges = "outlines",
    keepView = false,
    bandCoordinates?: Float32Array,
    reference: Float32Array = mesh.positions,
  ): void {
    // A model of another size (a scaled preparation, M20.14) is framed again all the same.
    const keep = keepView && keepsFraming(this.reference, reference);
    this.clearModel();
    this.mesh = mesh;
    this.reference = reference;
    this.stopSwing();
    this.facesByTag = new Map(mesh.faces.map((face) => [face.tag, face]));
    this.picking = bandCoordinates === undefined;

    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    geometry.setAttribute("reference", new BufferAttribute(reference, 3));
    geometry.setAttribute("color", new BufferAttribute(new Float32Array(mesh.positions.length), 3));
    geometry.setAttribute("shown", new BufferAttribute(this.shownOf(mesh), 1));
    geometry.setAttribute("seeThrough", new BufferAttribute(this.seeThroughOf(mesh), 1));
    geometry.setAttribute("swing", new BufferAttribute(new Float32Array(mesh.positions.length), 3));
    if (bandCoordinates !== undefined) {
      geometry.setAttribute("uv", new BufferAttribute(bandUv(bandCoordinates), 2));
      this.bands ??= bandTexture(this.bandColours);
    }
    geometry.setIndex(new BufferAttribute(mesh.indices, 1));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const material = () =>
      new MeshStandardMaterial({
        vertexColors: bandCoordinates === undefined,
        map: bandCoordinates === undefined ? null : this.bands,
        roughness: 0.75,
        metalness: 0.05,
        // Push the faces back a little so the outlines draw cleanly on top.
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
    this.surface = new Mesh(geometry, this.clipped(material(), "solid", true));
    this.scene.add(this.surface);
    // The see-through faces are drawn after every solid thing, and hide nothing behind them.
    const clear = this.clipped(material(), "seeThrough", true);
    clear.transparent = true;
    clear.opacity = SEE_THROUGH_OPACITY;
    clear.depthWrite = false;
    this.seeThrough = new Mesh(geometry, clear);
    this.scene.add(this.seeThrough);

    this.edgesKind = edges;
    this.drawOutlines();
    this.applyStyle();
    this.paintAll();
    if (keep) this.requestRender();
    else {
      this.resetView();
      this.autoFraming.framed();
    }
  }

  /** Frames the model again as reset view does, only while the camera stands where the viewer
   * last framed it by itself: the viewer calls it when the results legend first appears, so a
   * model framed before the legend took its place is framed clear of it (M25.7b follow-up). The
   * panels opened with the results may have changed the canvas's size since the last frame drawn,
   * and the browser says so only after this: the fit is to the size it has now (M22.23). */
  refitIfUntouched(): void {
    if (!this.autoFraming.mayFrameAgain) return;
    this.fitCanvas();
    this.resetView();
    this.autoFraming.framed();
  }

  /**
   * Keeps the model within reach when a card opens over it, closes or is stood elsewhere (M22.29,
   * ADR-413). A model the viewer framed by itself is framed again. In a view the person chose, it
   * moves only where the cards would hide more than a quarter of what they see of it: into the
   * free space, looked at from the same side, and drawn smaller only where it would not fit there.
   * Of a model they zoomed into, what stood in the middle still does. Their own camera comes back
   * when the cards go, unless they have moved it since. A card that only grew (`grown`), as one
   * does while points are picked, moves nothing in a view the person chose with it open, nor a
   * model it still leaves clear.
   */
  cardsChanged(grown = false): void {
    // The labels keep clear of the cards wherever the model stays (M22.37).
    this.requestRender();
    if (grown) {
      if (!this.autoFraming.mayFrameAgain && this.autoFraming.own === null) return;
      if (!this.hidden(MOST_HIDDEN.framed)) return;
    }
    if (this.autoFraming.mayFrameAgain) {
      this.refitIfUntouched();
      return;
    }
    const canvas = this.renderer.domElement;
    if (canvas.clientWidth !== this.container.clientWidth || canvas.clientHeight !== this.container.clientHeight) this.fitCanvas();
    if (this.autoFraming.own !== null) this.setCamera(this.autoFraming.own);
    const drawn = this.drawnBox();
    if (drawn === null || !this.hidden(grown ? MOST_HIDDEN.framed : MOST_HIDDEN.chosen)) return;
    const { fit, free } = this.room();
    const own = this.cameraView();
    const away = this.camera.position.clone().sub(this.controls.target);
    const direction = away.clone().normalize();
    const inView = drawn.left >= 0 && drawn.top >= 0 && drawn.right <= this.container.clientWidth && drawn.bottom <= this.container.clientHeight;
    if (inView) this.frameClear(free, direction, away.length());
    else {
      const { aside, lift } = this.standing(free);
      const shift = this.across(direction, away.length(), aside - fit.aside, lift);
      const [p, t] = [this.camera.position.clone().add(shift), this.controls.target.clone().add(shift)];
      this.setCamera({ position: [p.x, p.y, p.z], target: [t.x, t.y, t.z] });
      this.pivot = { at: new Vector3(...own.target), aside: aside - fit.aside, lift, from: direction };
    }
    this.autoFraming.movedClear(own);
  }

  /** Whether the cards open hide more than the share given of what is in view of the model. */
  private hidden(most: number): boolean {
    const { space, cards } = this.room();
    const drawn = cards.length === 0 ? null : this.drawnBox();
    return drawn !== null && hiddenShare(drawn, space, cards) > most;
  }

  /** The canvas between the legend and the tool strip with the fit to it, the cards open, and the
   * part of it they leave free. */
  private room() {
    const cover = this.cover();
    const [width, height] = [this.container.clientWidth, this.container.clientHeight];
    const sides = coveredSides(cover, width);
    const half = (this.camera.fov * Math.PI) / 360;
    const fit: Fit = { ...clearOfCover(half, this.camera.aspect, sides, width), lift: 0 };
    const space = besideCover(sides, width, height);
    return { space, fit, cards: cover.cards, free: freeSpace(space, cover.cards.map((card) => grownCard(card, height))) };
  }

  /** Where the middle of a part of the canvas stands. */
  private standing(part: LabelBox): Fit {
    return fitWithin((this.camera.fov * Math.PI) / 360, part, this.container.clientWidth, this.container.clientHeight);
  }

  /** Frames the model shown in the space the cards leave free, from the direction given: its box as
   * large as it was drawn from `distance` away, or as fills the space where that is too large. */
  private frameClear(free: LabelBox, direction: Vector3, distance: number): void {
    const box = this.shownBox();
    if (box === null) return;
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const [width, height] = [free.right - free.left, free.bottom - free.top].map((side) => (half * CLEAR_FILL * side) / this.container.clientHeight);
    const radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-6);
    const fits = this.distanceFor(box, direction, width ?? half, height ?? half);
    const [centre, stands] = [box.getCenter(new Vector3()), this.standing(free)];
    this.place(centre, direction, Math.max(distance, fits, radius * 1.05), radius, stands);
    this.pivot = { at: centre, aside: stands.aside, lift: stands.lift, from: direction };
  }

  /** The controls turn the camera about the canvas's middle, which would swing a model that stands
   * clear of a card back under it: the camera follows, so that the model turns where it stands. One
   * panned or zoomed since turns where it is drawn now. */
  private turnAboutPivot(): void {
    if (this.pivot === null) return;
    const { at, aside, lift, from: was } = this.pivot;
    const away = this.camera.position.clone().sub(this.controls.target);
    const from = away.clone().normalize();
    if (from.distanceTo(was) > 1e-9) {
      const shift = at.clone().add(this.across(from, away.length(), aside, lift)).sub(this.controls.target);
      this.camera.position.add(shift);
      this.controls.target.add(shift);
      this.pivot = { at, aside, lift, from };
      return;
    }
    const off = at.clone().sub(this.controls.target);
    const [right, up] = [this.across(from, away.length(), -1, 0), this.across(from, away.length(), 0, -1)];
    this.pivot = { at, aside: off.dot(right) / right.lengthSq(), lift: off.dot(up) / up.lengthSq(), from };
  }

  /** How far off a box looked at from `direction` is drawn within `across` and `tall`, the tangents
   * of the half angles it may take to either side and up and down. */
  private distanceFor(box: Box3, direction: Vector3, across: number, tall: number): number {
    const centre = box.getCenter(new Vector3());
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), direction).normalize();
    const up = new Vector3().crossVectors(direction, right);
    let distance = 0;
    for (const corner of cornersOf(box)) {
      corner.sub(centre);
      const toward = corner.dot(direction);
      distance = Math.max(distance, toward + Math.abs(corner.dot(right)) / across, toward + Math.abs(corner.dot(up)) / tall);
    }
    return distance;
  }

  /** The box round the model, or the faces left shown, as drawn now, in pixels of the canvas. */
  private drawnBox(): LabelBox | null {
    const box = this.shownBox();
    if (box === null) return null;
    this.camera.updateMatrixWorld();
    const [width, height] = [this.container.clientWidth, this.container.clientHeight];
    const drawn = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const corner of cornersOf(box)) {
      corner.project(this.camera);
      // A corner behind the camera: the person is inside the model, which fills the canvas.
      if (corner.z > 1) return { left: -1, top: -1, right: width + 1, bottom: height + 1 };
      const [x, y] = [((corner.x + 1) / 2) * width, ((1 - corner.y) / 2) * height];
      drawn.left = Math.min(drawn.left, x);
      drawn.right = Math.max(drawn.right, x);
      drawn.top = Math.min(drawn.top, y);
      drawn.bottom = Math.max(drawn.bottom, y);
    }
    return drawn;
  }

  /** Points the camera at the whole model, or the faces left shown, from an isometric direction
   * or, for a report figure (M7.2), from the direction given and with the margin given (the
   * distance as a multiple of the one at which the model's bounding sphere just fits), the model
   * drawn `aside` of the picture's width to the right of its middle (M25.9). Without an aside,
   * what stands over the canvas is taken space: the legend and the tool strip while results show,
   * and the cards open (M22.29). The model is framed clear of them, so none of it lies under one. */
  resetView(from: readonly [number, number, number] = ISOMETRIC, margin = 1.15, aside = 0): void {
    const sphere = this.shownSphere();
    if (!sphere) return;
    const radius = Math.max(sphere.radius, 1e-6);
    const direction = lookingFrom(from);
    const { fit, free } = this.room();
    // The sphere fits the free width as well as the height, and sits in its middle.
    const { half, ...stands } = aside === 0 ? fit : { half: (this.camera.fov * Math.PI) / 360, aside, lift: 0 };
    const distance = (radius / Math.sin(half)) * margin;
    this.place(sphere.center, direction, distance, radius, stands);
    if (aside !== 0 || !this.hidden(MOST_HIDDEN.framed)) return;
    // Without the cards the model would stand as it was just framed: it comes back to that.
    const own = this.cameraView();
    this.frameClear(free, direction, distance);
    this.autoFraming.movedClear(own);
  }

  /** Frames a report figure (M25.9 follow-up): from the direction given, as close as lets the
   * corners of the shown model's box fill `fill` of the picture's height or width, whichever is
   * reached first, with the model drawn `aside` of the width right of the middle as resetView
   * does. A long, thin part fills its figure where the bounding sphere left it small. With `region`
   * (metres), that box is framed instead: a part of the model, such as its classification lines. */
  frameFigure(
    from: readonly [number, number, number],
    fill: number,
    aside = 0,
    region?: { min: readonly [number, number, number]; max: readonly [number, number, number] },
  ): void {
    const box = region === undefined ? this.shownBox() : new Box3(new Vector3(...region.min), new Vector3(...region.max));
    if (box === null) return;
    const centre = box.getCenter(new Vector3());
    const direction = lookingFrom(from);
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    // The model's half of the width, on the side the aside leaves it least of.
    const across = half * this.camera.aspect * fill * (1 - 2 * Math.abs(aside));
    const distance = this.distanceFor(box, direction, across, half * fill);
    const radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-6);
    this.place(centre, direction, Math.max(distance, radius * 1.05), radius, { aside, lift: 0 });
  }

  /** How far the camera moves so that what it looks at from `direction`, `distance` away, is drawn
   * `aside` of the picture's width further right and `lift` of its height further up. */
  private across(direction: Vector3, distance: number, aside: number, lift: number): Vector3 {
    const right = new Vector3().crossVectors(new Vector3(0, 1, 0), direction).normalize();
    const up = new Vector3().crossVectors(direction, right);
    const tall = 2 * distance * Math.tan((this.camera.fov * Math.PI) / 360);
    return right.multiplyScalar(-aside * tall * this.camera.aspect).addScaledVector(up, -lift * tall);
  }

  private place(centre: Vector3, direction: Vector3, distance: number, radius: number, { aside, lift }: Pick<Fit, "aside" | "lift">): void {
    this.autoFraming.moved();
    this.pivot = null;
    this.camera.position.copy(centre).addScaledVector(direction, distance);
    this.camera.near = distance / 100;
    this.camera.far = distance * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(centre);
    if (aside !== 0 || lift !== 0) {
      // The model is drawn `aside` of the picture's width to the right of its middle, which
      // leaves the left for a result plot's legend (M25.9): the camera and its target move left.
      const shift = this.across(direction, distance, aside, lift);
      this.camera.position.add(shift);
      this.controls.target.add(shift);
    }
    this.controls.minDistance = radius / 50;
    this.controls.maxDistance = distance * 20;
    this.controls.update();
    this.requestRender();
  }

  /**
   * Points the camera at a sphere (centre and radius in metres), keeping the direction it looks
   * from: the mesh's quality views locate one element this way (SPEC 4.11, M20.9c). It stands in
   * the middle of the space the cards leave free, not under the card that named it (M22.29).
   * `turned` gives another direction for the one the camera has, for a place that is not seen from
   * there (M22.38).
   */
  lookAt(
    centre: readonly [number, number, number],
    radius: number,
    turned?: (from: readonly [number, number, number]) => readonly [number, number, number],
  ): void {
    const from = this.camera.position.clone().sub(this.controls.target);
    if (from.lengthSq() === 0) from.set(...ISOMETRIC);
    if (turned !== undefined) from.set(...lookingFrom(turned([from.x, from.y, from.z])).toArray());
    const fov = (this.camera.fov * Math.PI) / 180;
    const distance = (Math.max(radius, 1e-6) / Math.sin(fov / 2)) * 4;
    from.normalize();
    const { aside, lift } = this.standing(this.room().free);
    const target = new Vector3(...centre).add(this.across(from, distance, aside, lift));
    this.autoFraming.moved();
    this.pivot = null;
    this.camera.position.copy(target).addScaledVector(from, distance);
    this.camera.near = Math.min(this.camera.near, distance / 100);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(target);
    this.controls.minDistance = Math.min(this.controls.minDistance, distance / 10);
    this.controls.update();
    this.requestRender();
  }

  /** Frames the whole model, or the faces left shown, keeping the direction the camera looks from. */
  fitView(): void {
    const from = this.camera.position.clone().sub(this.controls.target);
    if (from.lengthSq() === 0) this.resetView();
    else this.resetView([from.x, from.y, from.z]);
  }

  /** Calls `listener` with the camera's direction after every redraw, and once now; returns a
   * function that stops it (the view cube and axis triad follow the camera this way). */
  onCamera(listener: (basis: CameraBasis) => void): () => void {
    this.cameraListeners.add(listener);
    listener(this.basis());
    return () => this.cameraListeners.delete(listener);
  }

  /** Draws the model shaded with its lines, shaded alone, see-through, or as lines alone. */
  setDisplayStyle(style: DisplayStyle): void {
    this.style = style;
    this.applyStyle();
    this.requestRender();
  }

  /** Where the camera is now. */
  cameraView(): CameraView {
    const { x, y, z } = this.camera.position;
    const t = this.controls.target;
    return { position: [x, y, z], target: [t.x, t.y, t.z] };
  }

  /** Moves the camera to a saved place, keeping the zoom limits sensible for the model. */
  setCamera(view: CameraView): void {
    this.autoFraming.moved();
    this.pivot = null;
    this.camera.position.set(...view.position);
    this.controls.target.set(...view.target);
    const distance = Math.max(this.camera.position.distanceTo(this.controls.target), 1e-6);
    const radius = this.surface?.geometry.boundingSphere?.radius ?? distance;
    this.camera.near = Math.min(distance, radius) / 100;
    this.camera.far = (distance + radius) * 100;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = Math.min(radius / 50, distance);
    this.controls.maxDistance = Math.max(this.controls.maxDistance, distance * 2);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Hides faces by tag, or shows them all again with an empty set (M3.6). Hidden faces are not
   * drawn, hovered, picked or probed, and markers on them are hidden. Kept across setMesh.
   */
  setHiddenFaces(tags: ReadonlySet<number>): void {
    this.hiddenFaces = new Set(tags);
    const shown = this.surface?.geometry.getAttribute("shown");
    if (this.mesh && shown instanceof BufferAttribute) {
      shown.copyArray(this.shownOf(this.mesh));
      shown.needsUpdate = true;
      this.drawOutlines();
    }
    if (this.hovered !== null && this.hiddenFaces.has(this.hovered)) this.setHovered(null);
    this.requestRender();
  }

  /**
   * Draws faces by tag see-through, whatever the display style, or none with an empty set
   * (M22.8): the faces of the bodies the Bodies list makes see-through. The other faces keep the
   * style; picking, hovering and the selection's colours are as before. Kept across setMesh.
   */
  setSeeThroughFaces(tags: ReadonlySet<number>): void {
    this.seeThroughFaces = new Set(tags);
    const attribute = this.surface?.geometry.getAttribute("seeThrough");
    if (this.mesh && attribute instanceof BufferAttribute) {
      attribute.copyArray(this.seeThroughOf(this.mesh));
      attribute.needsUpdate = true;
    }
    this.applyStyle();
    this.requestRender();
  }

  setSelection(tags: ReadonlySet<number>): void {
    const changed = new Set([...this.selected, ...tags]);
    this.selected = new Set(tags);
    for (const tag of changed) this.paintFace(tag);
    this.requestRender();
  }

  /**
   * What a click picks (M19.11a): bodies, faces, edges (those given to setEdges) or vertices
   * (those given to setVertices). Kept across setMesh. While the model shows results a click
   * probes, whatever the mode.
   */
  setPickMode(mode: PickMode): void {
    if (mode === this.mode) return;
    this.setHovered(null);
    this.setHoveredEdge(null);
    this.setHoveredBody(null);
    this.setHoveredVertex(null);
    this.mode = mode;
    this.paintAll();
    this.requestRender();
  }

  /** Each face's body, for picking bodies. Kept across setMesh. */
  setBodies(bodyOfFace: ReadonlyMap<number, number>): void {
    this.bodyOfFace = new Map(bodyOfFace);
    if (this.mode === "bodies") this.paintAll();
    this.requestRender();
  }

  /** The bodies selected, painted while bodies are picked. */
  setBodySelection(tags: ReadonlySet<number>): void {
    this.selectedBodies = new Set(tags);
    if (this.mode === "bodies") this.paintAll();
    this.requestRender();
  }

  /**
   * Draws the geometry's edges over the model, to be picked while the pick mode is edges, or with
   * null draws none. Call after setMesh, which clears them.
   */
  setEdges(edges: readonly EdgePolyline[] | null): void {
    this.clearEdges();
    if (edges !== null) {
      this.setHovered(null);
      this.edges = edgeSegments(edges);
      this.edgePolylines = edges;
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(this.edges.positions);
      this.edgeLines = new LineSegments2(geometry, this.edgeMaterial(EDGE_WIDTH_PX, false));
      this.edgeLines.renderOrder = 1;
      this.scene.add(this.edgeLines);
      this.paintEdges();
    }
    this.requestRender();
  }

  setEdgeSelection(tags: ReadonlySet<number>): void {
    this.selectedEdges = new Set(tags);
    this.paintEdges();
    this.requestRender();
  }

  /**
   * Draws the geometry's vertices as dots over the model, to be picked while the pick mode is
   * vertices, or with null draws none. Call after setMesh, which clears them.
   */
  setVertices(vertices: readonly VertexPoint[] | null): void {
    this.clearVertices();
    this.vertices = vertices;
    if (vertices !== null) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices.flatMap((v) => [...v.position])), 3));
      this.vertexDots = new Points(geometry, this.dotMaterial(VERTEX_SIZE_PX, false));
      this.vertexDots.renderOrder = 1;
      this.scene.add(this.vertexDots);
      this.paintVertices();
    }
    this.requestRender();
  }

  setVertexSelection(tags: ReadonlySet<number>): void {
    this.selectedVertices = new Set(tags);
    this.paintVertices();
    this.requestRender();
  }

  /**
   * Box select (M19.11b): while on, a left drag draws a box in place of orbiting (the middle
   * button and Shift-free right drag still move the camera) and a click still picks. Turning it
   * off drops a box being drawn.
   */
  setBoxSelect(on: boolean): void {
    if (on === this.boxing) return;
    this.boxing = on;
    this.controls.mouseButtons.LEFT = on ? null : MOUSE.ROTATE;
    this.renderer.domElement.classList.toggle("viewer-boxing", on);
    if (!on) this.cancelBox();
  }

  /** Drops the box being drawn, if there is one; says whether there was. */
  cancelBox(): boolean {
    const was = this.boxStart !== null;
    this.boxStart = null;
    this.boxShown.hidden = true;
    return was;
  }

  /** Lights what the pick mode picks with this tag as if the pointer were over it, or nothing
   * with null: the entries of select other's list light their face this way. */
  showHover(tag: number | null): void {
    if (this.mode === "edges") this.setHoveredEdge(tag);
    else if (this.mode === "vertices") this.setHoveredVertex(tag);
    else if (this.mode === "bodies") this.setHoveredBody(tag);
    else this.setHovered(tag);
  }

  /**
   * Draws labelled markers at surface vertices of the model last given to setMesh, replacing
   * any drawn before. setMesh clears them, so call this after it.
   */
  setMarkers(markers: readonly Marker[]): void {
    this.markerLayer.replaceChildren();
    this.markers = markers.map((marker) => {
      const element = document.createElement("div");
      element.className = `viewer-marker viewer-marker-${marker.kind}`;
      const label = document.createElement("span");
      label.textContent = marker.text;
      element.appendChild(label);
      this.markerLayer.appendChild(element);
      return { marker, element };
    });
    this.requestRender();
  }

  /** Recolours the model given to setMesh with new band coordinates, one per vertex. */
  setBands(coordinates: Float32Array): void {
    const uv = this.surface?.geometry.getAttribute("uv");
    if (!(uv instanceof BufferAttribute) || uv.count !== coordinates.length) return;
    uv.copyArray(bandUv(coordinates));
    uv.needsUpdate = true;
    this.requestRender();
  }

  /**
   * Draws the result bands in these colours, from the smallest value's to the largest's, one
   * per band (M17.1): the band coordinates stay as they are, so the colours follow the count.
   * Kept across setMesh.
   */
  setBandColours(colours: readonly string[]): void {
    if (colours.length === this.bandColours.length && colours.every((c, k) => c === this.bandColours[k])) return;
    this.bandColours = [...colours];
    const was = this.bands;
    if (was === null) return;
    this.bands = bandTexture(this.bandColours);
    for (const shown of [this.surface, this.seeThrough, this.section, ...this.overlays]) {
      if (shown?.material.map === was) shown.material.map = this.bands;
    }
    was.dispose();
    this.requestRender();
  }

  /**
   * Draws surfaces inside the model coloured by band coordinates (M17.3): an iso-surface or the
   * outside of the elements a threshold keeps, replacing any drawn before. While any is drawn,
   * the model is see-through so they show. The cut plane clips them by `reference`, their
   * undeformed positions, and they move with the model by `swing`. setMesh clears them.
   */
  setOverlays(overlays: readonly Overlay[]): void {
    this.clearOverlays();
    this.bands ??= bandTexture(this.bandColours);
    this.overlays = overlays.map((overlay) => {
      if (overlay.lines !== undefined && overlay.lines.length > 0) {
        const lines = new BufferGeometry();
        lines.setAttribute("position", new BufferAttribute(overlay.lines, 3));
        const drawn = new LineSegments(lines, new LineBasicMaterial({ color: COLOURS.elementEdge }));
        this.overlayLines.push(drawn);
        this.scene.add(drawn);
      }
      const palette = overlay.palette === undefined ? null : bandTexture(overlay.palette);
      if (palette !== null) this.overlayPalettes.push(palette);
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(overlay.positions, 3));
      geometry.setAttribute("reference", new BufferAttribute(overlay.reference, 3));
      geometry.setAttribute("uv", new BufferAttribute(bandUv(overlay.coordinates), 2));
      geometry.setAttribute("swing", new BufferAttribute(overlay.swing ?? new Float32Array(overlay.positions.length), 3));
      geometry.setIndex(new BufferAttribute(overlay.indices, 1));
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const material = new MeshStandardMaterial({
        map: palette ?? this.bands,
        roughness: 0.75,
        metalness: 0.05,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      const mesh = new Mesh(geometry, this.clipped(material, false, true, overlay.whole !== true));
      this.scene.add(mesh);
      return mesh;
    });
    this.applyStyle();
    this.requestRender();
  }

  /**
   * Hides the model beyond the cut plane and draws the section, or with null shows the whole
   * model again. setMesh clears it, so call this after it.
   */
  setCut(cut: Cut | null): void {
    this.clearSection();
    this.plane = cut?.plane ?? null;
    this.clip.cutOn.value = cut === null ? 0 : 1;
    if (cut !== null) {
      this.clip.cutNormal.value.set(...cut.plane.normal);
      this.clip.cutOffset.value = cut.plane.offset;
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(cut.positions, 3));
      geometry.setAttribute("uv", new BufferAttribute(bandUv(cut.coordinates), 2));
      // Flat: every point of the section faces the cut-away side.
      const normals = new Float32Array(cut.positions.length);
      for (let v = 0; v < normals.length; v += 3) normals.set(cut.plane.normal, v);
      geometry.setAttribute("normal", new BufferAttribute(normals, 3));
      geometry.setAttribute("swing", new BufferAttribute(cut.swing ?? new Float32Array(cut.positions.length), 3));
      geometry.setIndex(new BufferAttribute(cut.indices, 1));
      geometry.computeBoundingSphere();
      this.bands ??= bandTexture(this.bandColours);
      const material = new MeshStandardMaterial({
        map: this.bands,
        roughness: 0.75,
        metalness: 0.05,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.clip);
        swingVertices(shader);
      };
      this.section = new Mesh(geometry, material);
      this.scene.add(this.section);
      if (this.interactive && cut.cap !== false) this.drawCap(cut.plane);
    }
    this.requestRender();
  }

  /**
   * Animates the model (M6.2): each vertex swings from the shape setMesh drew, by -2 times
   * `swing` and back, so with the drawn shape deformed by a mode shape and `swing` that same
   * deformation, the model vibrates about its undeformed shape. With `kind` "grow" (M17.2, a
   * static run's deformed shape) it moves by -1 times `swing` and back instead, from the
   * undeformed shape to the one drawn. `periodMs` is one cycle; `paused` holds the frame shown
   * (giving the same swing again keeps the frame). Null stops it at the drawn shape. setMesh
   * stops it, so call this after it; give the section's swing with setCut. Markers are hidden
   * while it moves, since they mark the drawn shape.
   */
  setSwing(swing: Float32Array | null, options: SwingOptions = {}): void {
    const { kind = "swing", periodMs = SWING_PERIOD_MS, paused = false } = options;
    const attribute = this.surface?.geometry.getAttribute("swing");
    if (swing !== null && (!(attribute instanceof BufferAttribute) || attribute.array.length !== swing.length)) return;
    // The same motion again (a new speed, or paused) goes on from where it is.
    const phase = swing !== null && swing === this.swing && kind === this.swingKind ? this.swingAt : 0;
    this.stopSwing();
    this.swing = swing;
    this.swingKind = kind;
    if (attribute instanceof BufferAttribute) {
      (attribute.array as Float32Array).set(swing ?? new Float32Array(attribute.array.length));
      attribute.needsUpdate = true;
    }
    this.drawOutlines();
    if (swing === null) {
      this.requestRender();
      return;
    }
    this.markerLayer.hidden = true;
    this.swingAt = phase;
    const show = (at: number) => {
      this.swingAt = at - Math.floor(at);
      const angle = 2 * Math.PI * this.swingAt;
      this.clip.swingPhase.value = kind === "grow" ? -(1 + Math.cos(angle)) / 2 : Math.sin(angle) - 1;
      this.render();
    };
    if (paused) {
      show(phase);
      return;
    }
    const start = performance.now() - phase * periodMs;
    const tick = (now: number) => {
      show((now - start) / periodMs);
      this.swingFrame = requestAnimationFrame(tick);
    };
    this.swingFrame = requestAnimationFrame(tick);
  }

  /** Calls `listener` with the canvas after every drawing, in the same task, so the canvas
   * still holds the picture (M17.2, video capture); returns a function that stops it. */
  onFrame(listener: (canvas: HTMLCanvasElement) => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  /** Draws the scene again on the next frame, unless it is moving and drawn every frame anyway. */
  redraw(): void {
    if (this.swingFrame === 0) this.requestRender();
  }

  /** The canvas the scene is drawn on. */
  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Draws arrows over the model, always in front of it, replacing any drawn before (M7.2).
   * setMesh clears them, so call this after it. */
  setArrows(arrows: readonly Arrow[]): void {
    this.clearArrows();
    this.arrows = arrows.map(({ origin, direction, length, colour }) => {
      // A solid shaft and head, so the arrow reads at print size (a WebGL line is one pixel wide).
      const head = length * 0.25;
      const material = new MeshBasicMaterial({
        color: colour === undefined ? COLOURS.arrow : new Color(colour),
        depthTest: false,
        transparent: true,
      });
      const shaft = new Mesh(new CylinderGeometry(length * 0.025, length * 0.025, length - head, 12), material);
      shaft.position.y = (length - head) / 2;
      const tip = new Mesh(new ConeGeometry(length * 0.08, head, 16), material);
      tip.position.y = length - head / 2;
      const arrow = new Group();
      arrow.add(shaft, tip);
      // The parts are built along +y; turn them onto the direction.
      arrow.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...direction).normalize()));
      arrow.position.set(...origin);
      arrow.traverse((part) => {
        part.renderOrder = 10;
      });
      this.scene.add(arrow);
      return arrow;
    });
    this.requestRender();
  }

  /**
   * Draws the measure line between the nearest points of two picked entities (M20.10e, ADR-222),
   * in front of the model, with a dot at each end; null takes it away. setMesh clears it.
   */
  setMeasureLine(ends: readonly [readonly number[], readonly number[]] | null): void {
    this.clearMeasureLine();
    if (ends !== null) {
      const points = [...ends[0], ...ends[1]];
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(points);
      const material = this.edgeMaterial(3, false);
      material.color = COLOURS.measure.clone();
      material.depthTest = false;
      const dots = new BufferGeometry();
      dots.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
      const group = new Group();
      group.add(
        new LineSegments2(geometry, material),
        new Points(dots, new PointsMaterial({ size: 9, sizeAttenuation: false, color: COLOURS.measure, depthTest: false })),
      );
      group.traverse((part) => {
        part.renderOrder = 11;
      });
      this.scene.add(group);
      this.measureLine = group;
    }
    this.requestRender();
  }

  /**
   * Draws a path plot's path (M21.5, ADR-285) through `line` (x, y, z of each sample, on the
   * shape drawn), with a dot at each of `points`, in front of the model, since a path runs
   * inside it; null takes it away. setMesh clears it.
   */
  setPathLine(line: Float32Array | null, points: Float32Array | null): void {
    this.clearPathLine();
    if (line !== null && line.length >= 6) {
      const pairs = new Float32Array(2 * (line.length - 3));
      for (let k = 0; k + 1 < line.length / 3; k++) {
        pairs.set(line.subarray(3 * k, 3 * k + 6), 6 * k);
      }
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(pairs);
      const material = this.edgeMaterial(3, false);
      material.color = COLOURS.path.clone();
      material.depthTest = false;
      const group = new Group();
      group.add(new LineSegments2(geometry, material));
      if (points !== null && points.length > 0) {
        const dots = new BufferGeometry();
        dots.setAttribute("position", new BufferAttribute(points, 3));
        group.add(new Points(dots, new PointsMaterial({ size: 9, sizeAttenuation: false, color: COLOURS.path, depthTest: false })));
      }
      group.traverse((part) => {
        part.renderOrder = 11;
      });
      this.scene.add(group);
      this.pathLine = group;
    }
    this.requestRender();
  }

  /**
   * Draws the classification lines (SPEC 11.4; M21.1, ADR-286): `lines` holds two points (x, y,
   * z of the start and of the end, on the shape drawn) to a line; the line at `chosen` is drawn
   * wider, with a dot at each end. In front of the model, since a line runs through the wall;
   * null takes them away. setMesh clears them.
   */
  setClassificationLines(lines: Float32Array | null, chosen: number | null): void {
    this.clearClassificationLines();
    if (lines !== null && lines.length >= 6) {
      const group = new Group();
      for (let k = 0; 6 * k + 6 <= lines.length; k++) {
        const geometry = new LineSegmentsGeometry();
        geometry.setPositions(lines.subarray(6 * k, 6 * k + 6));
        const material = this.edgeMaterial(k === chosen ? 4 : 2, false);
        material.color = COLOURS.line.clone();
        material.depthTest = false;
        group.add(new LineSegments2(geometry, material));
      }
      if (chosen !== null && 6 * chosen + 6 <= lines.length) {
        const dots = new BufferGeometry();
        dots.setAttribute("position", new BufferAttribute(lines.slice(6 * chosen, 6 * chosen + 6), 3));
        group.add(new Points(dots, new PointsMaterial({ size: 9, sizeAttenuation: false, color: COLOURS.line, depthTest: false })));
      }
      group.traverse((part) => {
        part.renderOrder = 11;
      });
      this.scene.add(group);
      this.classificationLines = group;
    }
    this.requestRender();
  }

  /**
   * Whether a click on results places a path point (onPoint) instead of a probe (M21.5); the
   * pointer is a cross hair meanwhile. Kept across setMesh.
   */
  setPointPicking(on: boolean): void {
    this.pointPicking = on;
    this.renderer.domElement.style.cursor = on ? "crosshair" : "";
  }

  /**
   * Draws the plane of Split by plane (M20.10c, SPEC 3.8 rule 4): a see-through square on it around
   * the model, with a line along its normal from where the plane meets the model's centre, the side
   * a split keeps as "positive"; null takes it away. Unlike the cut plane it hides nothing.
   * setMesh clears it.
   */
  setSplitPlane(plane: Plane | null): void {
    this.clearSplitPlane();
    const sphere = this.surface?.geometry.boundingSphere;
    if (plane === null || !sphere) {
      this.requestRender();
      return;
    }
    const group = planeSquare(sphere.center, sphere.radius, plane, COLOURS.measure, 0.9, 0.16);
    const normal = new Vector3(...plane.normal);
    const centre = sphere.center.clone().addScaledVector(normal, plane.offset - normal.dot(sphere.center));
    const tip = centre.clone().addScaledVector(normal, sphere.radius * 0.5);
    group.add(new Line(new BufferGeometry().setFromPoints([centre, tip]), new LineBasicMaterial({ color: COLOURS.measure })));
    const dot = new BufferGeometry();
    dot.setAttribute("position", new BufferAttribute(new Float32Array([tip.x, tip.y, tip.z]), 3));
    group.add(new Points(dot, new PointsMaterial({ size: 8, sizeAttenuation: false, color: COLOURS.measure })));
    this.splitPlane = group;
    this.scene.add(group);
    this.requestRender();
  }

  /**
   * Draws a mesh's sphere or box of influence (M20.10f, SPEC 4.2: a region placed in the viewer):
   * a see-through shape with its outline and its centre, in metres; null takes it away. It hides
   * nothing and cannot be picked. setMesh clears it.
   */
  setRegion(region: RegionDrawn | null): void {
    this.clearRegion();
    if (region === null) {
      this.requestRender();
      return;
    }
    const group = new Group();
    const shape =
      region.shape === "sphere"
        ? new SphereGeometry(region.radius, 32, 16)
        : new BoxGeometry(region.extents[0], region.extents[1], region.extents[2]);
    group.add(
      new Mesh(
        shape,
        new MeshBasicMaterial({ color: COLOURS.measure, transparent: true, opacity: 0.14, depthWrite: false, side: DoubleSide }),
      ),
    );
    const outline = new EdgesGeometry(shape, region.shape === "sphere" ? 1 : 20);
    group.add(new LineSegments(outline, new LineBasicMaterial({ color: COLOURS.measure, transparent: true, opacity: 0.8 })));
    const dot = new BufferGeometry();
    dot.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0]), 3));
    group.add(new Points(dot, new PointsMaterial({ size: 8, sizeAttenuation: false, color: COLOURS.measure, depthTest: false })));
    group.position.set(...region.centre);
    group.traverse((part) => {
      part.renderOrder = 10;
    });
    this.region = group;
    this.scene.add(group);
    this.requestRender();
  }

  /**
   * Draws the symbols of the setup's supports and loads (M22.22, ADR-401), `open` being the items
   * the tree's open row is about; none for an empty list. setMesh clears them.
   */
  setSymbols(items: readonly ItemSymbols[], open: ReadonlySet<string> | null): void {
    this.symbols.set(items, open);
    this.requestRender();
  }

  /**
   * Colours faces by their body's colour (M20.10e, ADR-222): face tag to "#rrggbb"; a face not
   * listed keeps the viewer's grey. Picking and hovering still colour over it. A selected face
   * listed in `selected` is drawn in that colour in place of the selection's blue: the face of a
   * shown bond that follows the other, pink (SPEC 7.1 UX item 2, M20.13b).
   */
  setFaceColours(colours: ReadonlyMap<number, string>, selected: ReadonlyMap<number, string> = new Map()): void {
    this.faceColours = new Map([...colours].map(([tag, colour]) => [tag, new Color(colour)]));
    this.selectedColours = new Map([...selected].map(([tag, colour]) => [tag, new Color(colour)]));
    this.paintAll();
    this.requestRender();
  }

  /**
   * Draws the scene now and returns a copy of it with where the markers fall and which way the
   * axes point on screen (M7.2): what a report figure is finished from. Taken in the same task as
   * the drawing, so the WebGL buffer still holds the picture.
   */
  snapshot(): Snapshot {
    this.renderer.render(this.scene, this.camera);
    const source = this.renderer.domElement;
    const image = document.createElement("canvas");
    image.width = source.width;
    image.height = source.height;
    image.getContext("2d")?.drawImage(source, 0, 0);
    const ratio = this.renderer.getPixelRatio();
    const markers = this.markers.flatMap(({ marker }) => {
      const at = this.markerAt(marker);
      return at === null ? [] : [{ marker, x: at.x * ratio, y: at.y * ratio }];
    });
    const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)].map((axis): [number, number] => {
      const seen = axis.transformDirection(this.camera.matrixWorldInverse);
      return [seen.x, -seen.y];
    });
    return { image, markers, axes };
  }

  /** The browser took the graphics away (a laptop woke, a driver was restarted): the canvas is empty. */
  private readonly graphicsLost = (): void => this.events.onGraphics?.(false);

  /** The browser gave them back: the scene is all here, and is drawn again as it was (M22.25). */
  private readonly graphicsBack = (): void => {
    this.events.onGraphics?.(true);
    this.requestRender();
  };

  dispose(): void {
    this.renderer.domElement.removeEventListener("webglcontextlost", this.graphicsLost);
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.graphicsBack);
    this.stopSwing();
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.controls.dispose();
    this.clearModel();
    this.symbols.dispose();
    this.bands?.dispose();
    this.dot?.dispose();
    this.cameraListeners.clear();
    this.frameListeners.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.markerLayer.remove();
    this.boxShown.remove();
    this.symbolLabels.remove();
  }

  /** A wide-line material `width` pixels wide, in the edge colour or the vertices' own. */
  private edgeMaterial(width: number, vertexColors: boolean): LineMaterial {
    const material = new LineMaterial({ linewidth: width, vertexColors, color: vertexColors ? 0xffffff : COLOURS.edge });
    const size = this.renderer.getSize(new Vector2());
    material.resolution.set(size.x, size.y);
    return material;
  }

  private clearPickedEdges(): void {
    if (this.pickedEdgeLines) {
      this.scene.remove(this.pickedEdgeLines);
      this.pickedEdgeLines.geometry.dispose();
      this.pickedEdgeLines.material.dispose();
    }
    this.pickedEdgeLines = null;
  }

  private clearEdges(): void {
    if (this.edgeLines) {
      this.scene.remove(this.edgeLines);
      this.edgeLines.geometry.dispose();
      this.edgeLines.material.dispose();
    }
    this.clearPickedEdges();
    this.edgeLines = null;
    this.edges = null;
    this.edgePolylines = [];
    this.hoveredEdge = null;
  }

  /** A round dot `size` pixels across, whatever the distance, in the edge colour or the vertices' own. */
  private dotMaterial(size: number, vertexColors: boolean): PointsMaterial {
    this.dot ??= dotTexture();
    return new PointsMaterial({
      size,
      sizeAttenuation: false,
      map: this.dot,
      alphaTest: 0.5,
      vertexColors,
      color: vertexColors ? 0xffffff : COLOURS.edge,
    });
  }

  private clearPickedVertices(): void {
    if (this.pickedVertexDots) {
      this.scene.remove(this.pickedVertexDots);
      this.pickedVertexDots.geometry.dispose();
      this.pickedVertexDots.material.dispose();
    }
    this.pickedVertexDots = null;
  }

  private clearVertices(): void {
    if (this.vertexDots) {
      this.scene.remove(this.vertexDots);
      this.vertexDots.geometry.dispose();
      this.vertexDots.material.dispose();
    }
    this.clearPickedVertices();
    this.vertexDots = null;
    this.vertices = null;
    this.hoveredVertex = null;
  }

  /** (Re)draws the hovered and selected vertices large, in their colours, over the others. */
  private paintVertices(): void {
    this.clearPickedVertices();
    if (!this.vertices) return;
    const positions: number[] = [];
    const colours: number[] = [];
    for (const vertex of this.vertices) {
      const selected = this.selectedVertices.has(vertex.tag);
      if (!selected && vertex.tag !== this.hoveredVertex) continue;
      const colour =
        vertex.tag === this.hoveredVertex ? (selected ? COLOURS.selectedHover : COLOURS.hover) : COLOURS.selected;
      positions.push(...vertex.position);
      colours.push(colour.r, colour.g, colour.b);
    }
    if (positions.length === 0) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("color", new BufferAttribute(new Float32Array(colours), 3));
    this.pickedVertexDots = new Points(geometry, this.dotMaterial(PICKED_VERTEX_SIZE_PX, true));
    this.pickedVertexDots.renderOrder = 2;
    this.scene.add(this.pickedVertexDots);
  }

  /** (Re)draws the hovered and selected edges wide, in their colours, over the others. */
  private paintEdges(): void {
    this.clearPickedEdges();
    if (!this.edges) return;
    const positions: number[] = [];
    const colours: number[] = [];
    for (const run of this.edges.runs) {
      const selected = this.selectedEdges.has(run.tag);
      if (!selected && run.tag !== this.hoveredEdge) continue;
      const colour =
        run.tag === this.hoveredEdge ? (selected ? COLOURS.selectedHover : COLOURS.hover) : COLOURS.selected;
      for (let p = run.firstPoint; p < run.firstPoint + run.pointCount; p++) {
        positions.push(...this.edges.positions.subarray(p * 3, p * 3 + 3));
        colours.push(colour.r, colour.g, colour.b);
      }
    }
    if (positions.length === 0) return;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    geometry.setColors(colours);
    this.pickedEdgeLines = new LineSegments2(geometry, this.edgeMaterial(PICKED_EDGE_WIDTH_PX, true));
    this.pickedEdgeLines.renderOrder = 2;
    this.scene.add(this.pickedEdgeLines);
  }

  /**
   * Makes a material discard what lies beyond the cut plane, judged by the undeformed position
   * in the geometry's `reference` attribute, and with `hiding` what its `shown` attribute marks
   * 0 (a hidden face's vertices) and the faces of the other part by its `seeThrough` attribute
   * (M22.8): "solid" draws the faces marked 0, "seeThrough" those marked 1. The two parts differ
   * by a uniform of their own only, so their shaders are one program.
   */
  private clipped<T extends Material>(material: T, hiding: Hiding = false, swinging = false, cutting = true): T {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.clip);
      if (hiding !== false) shader.uniforms.seeThroughPart = { value: hiding === "seeThrough" ? 1 : 0 };
      // With `swinging`, the geometry has a swing attribute that setSwing animates (M6.2).
      if (swinging) swingVertices(shader);
      const hides = hiding !== false;
      const declare = hides ? "\nattribute float shown;\nattribute float seeThrough;\nvarying float vShown;\nvarying float vSeeThrough;" : "";
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\nattribute vec3 reference;\nvarying vec3 vReference;${declare}`)
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>\nvReference = reference;${hides ? "\nvShown = shown;\nvSeeThrough = seeThrough;" : ""}`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>\nuniform vec3 cutNormal;\nuniform float cutOffset;\nuniform float cutOn;\nvarying vec3 vReference;${hides ? "\nuniform float seeThroughPart;\nvarying float vShown;\nvarying float vSeeThrough;" : ""}`,
        )
        .replace(
          "void main() {",
          `void main() {${cutting ? "\nif (cutOn > 0.5 && dot(cutNormal, vReference) > cutOffset) discard;" : ""}${hides ? "\nif (vShown < 0.5 || abs(vSeeThrough - seeThroughPart) > 0.5) discard;" : ""}`,
        );
    };
    return material;
  }

  /** 1 for each vertex of a shown face, 0 for a hidden face's. */
  private shownOf(mesh: DisplayMesh): Float32Array {
    const shown = new Float32Array(mesh.positions.length / 3).fill(1);
    for (const face of mesh.faces) {
      if (this.hiddenFaces.has(face.tag)) shown.fill(0, face.firstVertex, face.firstVertex + face.vertexCount);
    }
    return shown;
  }

  /** 1 for each vertex of a face drawn see-through on its own (M22.8), 0 for the others'. */
  private seeThroughOf(mesh: DisplayMesh): Float32Array {
    const clear = new Float32Array(mesh.positions.length / 3);
    for (const face of mesh.faces) {
      if (this.seeThroughFaces.has(face.tag)) clear.fill(1, face.firstVertex, face.firstVertex + face.vertexCount);
    }
    return clear;
  }

  /** Whether a vertex of the model belongs to a hidden face. */
  private vertexHidden(vertex: number): boolean {
    const shown = this.surface?.geometry.getAttribute("shown");
    return shown instanceof BufferAttribute && shown.getX(vertex) < 0.5;
  }

  /** (Re)draws the lines over the shown faces: their outlines, or every element edge. */
  private drawOutlines(): void {
    if (this.outlines) {
      this.scene.remove(this.outlines);
      this.outlines.geometry.dispose();
      const material = this.outlines.material;
      if (!Array.isArray(material)) material.dispose();
      this.outlines = null;
    }
    const mesh = this.mesh;
    if (!mesh) return;
    const faces = mesh.faces.filter((face) => !this.hiddenFaces.has(face.tag));
    const reference = this.reference ?? mesh.positions;
    const lines = new BufferGeometry();
    const segmentsOf = this.edgesKind === "elements" ? triangleEdges : faceOutlines;
    lines.setAttribute("position", new BufferAttribute(segmentsOf({ ...mesh, faces }), 3));
    lines.setAttribute("reference", new BufferAttribute(segmentsOf({ ...mesh, faces, positions: reference }), 3));
    const swing = this.swing ?? new Float32Array(mesh.positions.length);
    lines.setAttribute("swing", new BufferAttribute(segmentsOf({ ...mesh, faces, positions: swing }), 3));
    const colour = this.edgesKind === "elements" ? COLOURS.elementEdge : COLOURS.outline;
    this.outlines = new LineSegments(lines, this.clipped(new LineBasicMaterial({ color: colour }), false, true));
    this.scene.add(this.outlines);
    this.outlines.visible = this.style !== "shaded";
  }

  /** The sphere around the shown faces' vertices (the whole model when none is hidden). */
  /** The box of the model's shown vertices, or of the whole surface where none is hidden. */
  private shownBox(): Box3 | null {
    const geometry = this.surface?.geometry;
    if (!geometry) return null;
    const positions = geometry.getAttribute("position");
    const box = new Box3();
    const point = new Vector3();
    for (let v = 0; v < positions.count; v++) {
      if (this.hiddenFaces.size === 0 || !this.vertexHidden(v)) box.expandByPoint(point.fromBufferAttribute(positions, v));
    }
    return box.isEmpty() ? null : box;
  }

  private shownSphere(): Sphere | null {
    const geometry = this.surface?.geometry;
    const whole = geometry?.boundingSphere ?? null;
    if (!geometry || this.hiddenFaces.size === 0) return whole;
    const positions = geometry.getAttribute("position");
    const box = new Box3();
    const point = new Vector3();
    for (let v = 0; v < positions.count; v++) {
      if (!this.vertexHidden(v)) box.expandByPoint(point.fromBufferAttribute(positions, v));
    }
    if (box.isEmpty()) return whole;
    const sphere = box.getBoundingSphere(new Sphere());
    return sphere;
  }

  /** Whether an undeformed point is cut away by the cut plane. */
  private cutAway(x: number, y: number, z: number): boolean {
    if (this.plane === null) return false;
    const [nx, ny, nz] = this.plane.normal;
    return nx * x + ny * y + nz * z > this.plane.offset;
  }

  /** Stops the animation at the drawn shape; the swing attributes stay until setMesh. */
  private stopSwing(): void {
    cancelAnimationFrame(this.swingFrame);
    this.swingFrame = 0;
    this.swing = null;
    this.clip.swingPhase.value = 0;
    this.markerLayer.hidden = false;
  }

  private clearOverlays(): void {
    for (const overlay of this.overlays) {
      this.scene.remove(overlay);
      overlay.geometry.dispose();
      overlay.material.dispose();
    }
    this.overlays = [];
    for (const lines of this.overlayLines) {
      this.scene.remove(lines);
      lines.geometry.dispose();
      (lines.material as Material).dispose();
    }
    this.overlayLines = [];
    for (const palette of this.overlayPalettes) palette.dispose();
    this.overlayPalettes = [];
  }

  private clearSection(): void {
    if (this.section) {
      this.scene.remove(this.section);
      this.section.geometry.dispose();
      this.section.material.dispose();
    }
    this.section = null;
    if (this.cap) {
      // The cap shares the surface's geometry, which setMesh disposes.
      this.scene.remove(this.cap);
      this.cap.material.dispose();
    }
    this.cap = null;
    if (this.planeShown) {
      this.scene.remove(this.planeShown);
      for (const part of this.planeShown.children) {
        if (!(part instanceof Mesh || part instanceof LineLoop)) continue;
        part.geometry.dispose();
        (part.material as Material).dispose();
      }
    }
    this.planeShown = null;
  }

  /**
   * Fills the opening the cut plane makes in the model with the back faces seen through it, in one
   * colour, and outlines the plane: a closed body then reads as solid where it is cut, before
   * the section (results only) is drawn over it.
   */
  private drawCap(plane: Plane): void {
    const surface = this.surface;
    if (!surface) return;
    // The back faces of the solid faces only: a see-through body's are seen through its own faces.
    const material = this.clipped(new MeshBasicMaterial({ color: COLOURS.cap, side: BackSide }), "solid", true);
    this.cap = new Mesh(surface.geometry, material);
    this.scene.add(this.cap);
    this.applyStyle();
    const sphere = surface.geometry.boundingSphere;
    if (!sphere) return;
    this.planeShown = planeSquare(sphere.center, sphere.radius, plane, COLOURS.plane, 0.6, 0.06);
    this.scene.add(this.planeShown);
  }

  /** Puts the display style on the surface and its lines. */
  private applyStyle(): void {
    const surface = this.surface;
    if (surface) {
      const material = surface.material;
      // Surfaces inside the model (M17.3) show through it.
      const transparent = this.style === "transparent" || this.overlays.length > 0;
      material.transparent = transparent;
      material.opacity = transparent ? SEE_THROUGH_OPACITY : 1;
      material.depthWrite = !transparent;
      // Lines alone: the faces still hide the lines behind them, but draw no colour.
      material.colorWrite = this.style !== "hiddenLines";
      material.needsUpdate = true;
    }
    // A body's own see-through (M22.8) is drawn in every style; as lines alone its faces draw
    // nothing and hide nothing, so its lines and those behind it show.
    if (this.seeThrough) this.seeThrough.visible = this.seeThroughFaces.size > 0 && this.style !== "hiddenLines";
    if (this.outlines) this.outlines.visible = this.style !== "shaded";
    // The cap shows the cut as solid; seen through or as lines alone there is nothing solid.
    if (this.cap) this.cap.visible = this.style === "shadedEdges" || this.style === "shaded";
  }

  /** The camera's right, up and back directions in world axes. */
  private basis(): CameraBasis {
    const e = this.camera.matrixWorld.elements;
    return {
      right: [e[0] ?? 1, e[1] ?? 0, e[2] ?? 0],
      up: [e[4] ?? 0, e[5] ?? 1, e[6] ?? 0],
      back: [e[8] ?? 0, e[9] ?? 0, e[10] ?? 1],
    };
  }

  private clearArrows(): void {
    for (const arrow of this.arrows) {
      this.scene.remove(arrow);
      for (const part of arrow.children) {
        if (!(part instanceof Mesh)) continue;
        part.geometry.dispose();
        (part.material as Material).dispose();
      }
    }
    this.arrows = [];
  }

  private clearMeasureLine(): void {
    if (this.measureLine === null) return;
    this.scene.remove(this.measureLine);
    for (const part of this.measureLine.children) {
      if (part instanceof LineSegments2 || part instanceof Points) {
        part.geometry.dispose();
        (part.material as Material).dispose();
      }
    }
    this.measureLine = null;
  }

  private clearPathLine(): void {
    if (this.pathLine === null) return;
    this.scene.remove(this.pathLine);
    for (const part of this.pathLine.children) {
      if (part instanceof LineSegments2 || part instanceof Points) {
        part.geometry.dispose();
        (part.material as Material).dispose();
      }
    }
    this.pathLine = null;
  }

  private clearClassificationLines(): void {
    if (this.classificationLines === null) return;
    this.scene.remove(this.classificationLines);
    for (const part of this.classificationLines.children) {
      if (part instanceof LineSegments2 || part instanceof Points) {
        part.geometry.dispose();
        (part.material as Material).dispose();
      }
    }
    this.classificationLines = null;
  }

  private clearSplitPlane(): void {
    if (this.splitPlane === null) return;
    this.scene.remove(this.splitPlane);
    for (const part of this.splitPlane.children) {
      if (part instanceof Mesh || part instanceof LineLoop || part instanceof Line || part instanceof Points) {
        part.geometry.dispose();
        (part.material as Material).dispose();
      }
    }
    this.splitPlane = null;
  }

  private clearRegion(): void {
    if (this.region === null) return;
    this.scene.remove(this.region);
    for (const part of this.region.children) {
      if (part instanceof Mesh || part instanceof LineSegments || part instanceof Points) {
        part.geometry.dispose();
        (part.material as Material).dispose();
      }
    }
    this.region = null;
  }

  private clearModel(): void {
    this.clearArrows();
    this.clearMeasureLine();
    this.clearPathLine();
    this.clearClassificationLines();
    this.clearSplitPlane();
    this.clearRegion();
    this.symbols.clear();
    this.clearEdges();
    this.clearVertices();
    this.clearSection();
    this.clearOverlays();
    this.plane = null;
    this.clip.cutOn.value = 0;
    if (this.seeThrough) {
      // It shares the surface's geometry, disposed below.
      this.scene.remove(this.seeThrough);
      this.seeThrough.material.dispose();
    }
    this.seeThrough = null;
    for (const object of [this.surface, this.outlines]) {
      if (!object) continue;
      this.scene.remove(object);
      object.geometry.dispose();
      const material = object.material;
      if (!Array.isArray(material)) material.dispose();
    }
    this.surface = null;
    this.outlines = null;
    this.markerLayer.replaceChildren();
    this.markers = [];
    this.mesh = null;
    this.facesByTag = new Map();
    this.hovered = null;
    this.hoveredBody = null;
  }

  private fitCanvas(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(width, height);
    // Wide lines are sized in pixels of the canvas.
    for (const lines of [this.edgeLines, this.pickedEdgeLines]) lines?.material.resolution.set(width, height);
    const wide = [...(this.measureLine?.children ?? []), ...(this.pathLine?.children ?? []), ...(this.classificationLines?.children ?? [])];
    for (const part of wide) {
      if (part instanceof LineSegments2) part.material.resolution.set(width, height);
    }
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  /** Draws the scene now and hands the picture to the frame listeners. */
  private render(): void {
    this.symbols.update(this.camera, this.container.clientWidth, this.container.clientHeight, this.shownNow());
    this.renderer.render(this.scene, this.camera);
    for (const listener of this.frameListeners) listener(this.renderer.domElement);
  }

  private requestRender(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
      this.placeMarkers();
      if (!this.symbols.empty) {
        const { clientWidth: width, clientHeight: height } = this.container;
        this.symbols.placeLabels(this.camera, width, height, this.shownNow(), everythingOver(this.cover()));
      }
      if (this.cameraListeners.size > 0) {
        const basis = this.basis();
        for (const listener of this.cameraListeners) listener(basis);
      }
    });
  }

  /** What of the model is drawn, for the symbols on it (M22.22). */
  private shownNow() {
    return { hiddenFaces: this.hiddenFaces, cutAway: (x: number, y: number, z: number) => this.cutAway(x, y, z) };
  }

  /** Moves each marker's element over its vertex as drawn now; hides it behind the camera.
   * A label that would overlap one placed before it moves below or above its dot instead
   * (./labels.ts), so the minimum and maximum stay readable where they lie close together, and one
   * that would be cut at the right of the picture, or lie under the tool strip, a card (M22.29) or
   * the view cube (M22.37) there, stands at the left of its dot. */
  private placeMarkers(): void {
    const shown: { element: HTMLElement; at: { x: number; y: number } }[] = [];
    for (const { marker, element } of this.markers) {
      const at = this.markerAt(marker);
      element.hidden = at === null;
      if (at === null) continue;
      element.style.left = `${at.x}px`;
      element.style.top = `${at.y}px`;
      shown.push({ element, at });
    }
    if (shown.length === 0) return;
    const over = everythingOver(this.cover());
    const placed: LabelBox[] = [];
    for (const { element, at } of shown.sort((a, b) => a.at.y - b.at.y)) {
      const label = element.firstElementChild;
      if (!(label instanceof HTMLElement)) continue;
      const width = label.offsetWidth;
      const height = label.offsetHeight;
      // What the dot itself lies under hides the point, and its label with it.
      const beside = over.filter((box) => !meets(box, { left: at.x, right: at.x, top: at.y, bottom: at.y }));
      const row = { top: at.y - LABEL_RISE, bottom: at.y - LABEL_RISE + height };
      const aside = labelAside(at.x, width, this.container.clientWidth, (left, right) => beside.some((box) => meets(box, { left, right, ...row })));
      const box = placeLabel([...beside, ...placed], at.x + aside, at.y, width, height, LABEL_RISE, 8, 4);
      label.style.left = `${aside}px`;
      label.style.top = `${box.top - at.y}px`;
      placed.push(box);
    }
  }

  /** Where a marker's vertex is drawn now, in CSS pixels from the top left, or null when it is
   * cut away, on a hidden body or behind the camera. */
  private markerAt(marker: Marker): { x: number; y: number } | null {
    if (marker.position !== undefined) {
      const placed = new Vector3(...marker.position).project(this.camera);
      if (placed.z > 1) return null;
      return { x: ((placed.x + 1) / 2) * this.container.clientWidth, y: ((1 - placed.y) / 2) * this.container.clientHeight };
    }
    const from = (marker.onSection ? this.section : this.surface)?.geometry.getAttribute("position");
    const r = this.reference;
    // A marker on a part the cut plane or a hidden body hides is hidden with it.
    const away =
      !marker.onSection &&
      ((r !== null &&
        this.cutAway(r[marker.vertex * 3] ?? 0, r[marker.vertex * 3 + 1] ?? 0, r[marker.vertex * 3 + 2] ?? 0)) ||
        this.vertexHidden(marker.vertex));
    if (!from || marker.vertex >= from.count || away) return null;
    const point = new Vector3().fromBufferAttribute(from, marker.vertex).project(this.camera);
    if (point.z > 1) return null;
    return { x: ((point.x + 1) / 2) * this.container.clientWidth, y: ((1 - point.y) / 2) * this.container.clientHeight };
  }

  private colourOf(tag: number): Color {
    // While bodies are picked, a face takes its body's colour; otherwise its own.
    if (this.mode === "bodies") {
      const body = this.bodyOfFace.get(tag);
      const selected = body !== undefined && this.selectedBodies.has(body);
      if (body !== undefined && body === this.hoveredBody) return selected ? COLOURS.selectedHover : COLOURS.hover;
      return selected ? COLOURS.selected : (this.faceColours.get(tag) ?? COLOURS.face);
    }
    const selected = this.selected.has(tag);
    if (tag === this.hovered) return selected ? COLOURS.selectedHover : COLOURS.hover;
    if (selected) return this.selectedColours.get(tag) ?? COLOURS.selected;
    return this.faceColours.get(tag) ?? COLOURS.face;
  }

  private paintAll(): void {
    for (const tag of this.facesByTag.keys()) this.paintFace(tag);
  }

  private paintFace(tag: number): void {
    const face = this.facesByTag.get(tag);
    const attribute = this.surface?.geometry.getAttribute("color");
    if (!face || !(attribute instanceof BufferAttribute)) return;
    const { r, g, b } = this.colourOf(tag);
    const colours = attribute.array as Float32Array;
    for (let v = face.firstVertex; v < face.firstVertex + face.vertexCount; v++) {
      colours[v * 3] = r;
      colours[v * 3 + 1] = g;
      colours[v * 3 + 2] = b;
    }
    attribute.needsUpdate = true;
  }

  /** The first hit of the model's surface under a pointer position, if any. */
  private surfaceHit(event: MouseEvent) {
    if (!this.surface) return undefined;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    // The first hit on a part the cut plane leaves standing, unless the section is in front.
    const r = this.reference;
    const hit = this.raycaster.intersectObject(this.surface, false).find((h) => {
      if (h.face && this.vertexHidden(h.face.a)) return false;
      if (r === null || this.plane === null || !h.face || !h.barycoord) return true;
      const { a, b, c } = h.face;
      const w = h.barycoord;
      const at = (axis: number) => w.x * (r[a * 3 + axis] ?? 0) + w.y * (r[b * 3 + axis] ?? 0) + w.z * (r[c * 3 + axis] ?? 0);
      return !this.cutAway(at(0), at(1), at(2));
    });
    const section = this.section ? this.raycaster.intersectObject(this.section, false)[0] : undefined;
    if (hit && section && section.distance < hit.distance) return undefined;
    return hit;
  }

  /** The face tag under a pointer position, or null. */
  private faceAt(event: PointerEvent): number | null {
    if (!this.mesh) return null;
    const hit = this.surfaceHit(event);
    if (hit?.faceIndex == null) return null;
    return faceAtTriangle(this.mesh, hit.faceIndex)?.tag ?? null;
  }

  /** The body of the face under a pointer position, or null. */
  private bodyAt(event: PointerEvent): number | null {
    const face = this.faceAt(event);
    return face === null ? null : (this.bodyOfFace.get(face) ?? null);
  }

  /**
   * The pointer on the canvas, a projection of world points to it, and whether a point at a
   * distance from the camera is hidden: when the surface under the pointer is clearly nearer.
   */
  private screen(event: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer: [number, number] = [event.clientX - rect.left, event.clientY - rect.top];
    const surface = this.surfaceHit(event)?.distance ?? Number.POSITIVE_INFINITY;
    const radius = this.surface?.geometry.boundingSphere?.radius ?? 1;
    const point = new Vector3();
    const project = (p: readonly number[]) => {
      point.set(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
      const depth = point.distanceTo(this.camera.position);
      point.project(this.camera);
      if (point.z > 1) return null;
      return { x: ((point.x + 1) / 2) * rect.width, y: ((1 - point.y) / 2) * rect.height, depth };
    };
    return { pointer, project, hidden: (depth: number) => depth > surface + radius * 0.01 };
  }

  /** The tag of the visible edge nearest the pointer on screen, or null. */
  private edgeAt(event: PointerEvent): number | null {
    if (!this.edges) return null;
    const { pointer, project, hidden } = this.screen(event);
    return nearestEdge(this.edges, pointer, EDGE_SLOP_PX, project, hidden);
  }

  /** The tag of the visible vertex nearest the pointer on screen, or null. */
  private vertexTagAt(event: PointerEvent): number | null {
    if (!this.vertices) return null;
    const { pointer, project, hidden } = this.screen(event);
    return nearestPoint(this.vertices, pointer, EDGE_SLOP_PX, project, hidden);
  }

  private setHoveredBody(tag: number | null): void {
    if (tag === this.hoveredBody) return;
    const previous = this.hoveredBody;
    this.hoveredBody = tag;
    for (const [face, body] of this.bodyOfFace) if (body === previous || body === tag) this.paintFace(face);
    this.requestRender();
    if (this.mode === "bodies") this.events.onHover(tag);
  }

  private setHoveredVertex(tag: number | null): void {
    if (tag === this.hoveredVertex) return;
    this.hoveredVertex = tag;
    this.paintVertices();
    this.requestRender();
    if (this.mode === "vertices") this.events.onHover(tag);
  }

  private setHoveredEdge(tag: number | null): void {
    if (tag === this.hoveredEdge) return;
    this.hoveredEdge = tag;
    this.paintEdges();
    this.requestRender();
    if (this.mode === "edges") this.events.onHover(tag);
  }

  private setHovered(tag: number | null): void {
    if (tag === this.hovered) return;
    const previous = this.hovered;
    this.hovered = tag;
    if (previous !== null) this.paintFace(previous);
    if (tag !== null) this.paintFace(tag);
    this.requestRender();
    if (this.mode === "faces") this.events.onHover(tag);
  }

  /** Hovers what the pick mode picks under the pointer, or nothing with null. */
  private hoverAt(event: PointerEvent | null): void {
    if (this.mode === "edges") this.setHoveredEdge(event === null ? null : this.edgeAt(event));
    else if (this.mode === "vertices") this.setHoveredVertex(event === null ? null : this.vertexTagAt(event));
    else if (this.mode === "bodies" && this.picking) this.setHoveredBody(event === null ? null : this.bodyAt(event));
    else this.setHovered(event === null ? null : this.faceAt(event));
  }

  /** Whether the button held has moved no farther than a click may. */
  private clicking(): boolean {
    const start = this.pressedAt ?? this.rightAt;
    return start !== null && Math.hypot(this.pointerAt.x - start.x, this.pointerAt.y - start.y) <= CLICK_SLOP_PX;
  }

  private readonly pointerMove = (event: PointerEvent) => {
    this.pointerAt = { x: event.clientX, y: event.clientY };
    if (this.boxStart !== null && (event.buttons & 1) !== 0) {
      this.drawBox(event);
      return;
    }
    // While a button is held the user is orbiting or panning; leave the hover alone.
    if (event.buttons !== 0) return;
    this.hoverAt(event);
  };

  private readonly pointerLeave = () => {
    this.hoverAt(null);
  };

  private readonly pointerDown = (event: PointerEvent) => {
    this.pointerAt = { x: event.clientX, y: event.clientY };
    this.pressedAt = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    this.rightAt = event.button === 2 ? { x: event.clientX, y: event.clientY } : null;
    this.menuOpened = false;
    // A finger still orbits: a box is drawn with a mouse or a pen.
    this.boxStart = this.boxing && this.picking && event.button === 0 && event.pointerType !== "touch" ? this.pressedAt : null;
  };

  /** Where a pointer event is on the canvas, in CSS pixels from its top left. */
  private onCanvas(x: number, y: number): [number, number] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return [x - rect.left, y - rect.top];
  }

  /** Draws the box from where the drag started to the pointer: solid when it takes what it
   * encloses (left to right), dashed when it takes what it touches (right to left). */
  private drawBox(event: PointerEvent): void {
    const start = this.boxStart;
    if (start === null) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= CLICK_SLOP_PX) {
      this.boxShown.hidden = true;
      return;
    }
    const { rect, kind } = boxOf(this.onCanvas(start.x, start.y), this.onCanvas(event.clientX, event.clientY));
    const box = this.boxShown;
    box.hidden = false;
    box.classList.toggle("viewer-box-touched", kind === "touched");
    box.style.left = `${rect.left}px`;
    box.style.top = `${rect.top}px`;
    box.style.width = `${rect.right - rect.left}px`;
    box.style.height = `${rect.bottom - rect.top}px`;
  }

  /** What the visibility rules of box select and select other leave out: hidden faces and the cut. */
  private visibility(): Visibility {
    return {
      hiddenFaces: this.hiddenFaces,
      cutAway: this.plane === null ? undefined : (x, y, z) => this.cutAway(x, y, z),
      reference: this.reference ?? undefined,
    };
  }

  /** A projection of world points to the canvas, in CSS pixels, as the camera stands now. */
  private projector() {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return projectorOf(this.camera, rect.width, rect.height);
  }

  /** What a box takes of what the pick mode picks (boxSelect.ts). */
  private boxTags(rect: Rect, kind: BoxKind): number[] {
    if (!this.mesh) return [];
    const project = this.projector();
    const tolerance = (this.surface?.geometry.boundingSphere?.radius ?? 1) * 0.01;
    const visibility = this.visibility();
    if (this.mode === "edges") return boxEdges(this.edgePolylines, this.mesh, project, rect, kind, tolerance, visibility);
    if (this.mode === "vertices") return boxVertices(this.vertices ?? [], this.mesh, project, rect, tolerance, visibility);
    const states = facesInBox(this.mesh, project, rect, tolerance, visibility);
    return this.mode === "bodies" ? boxBodies(states, this.bodyOfFace, kind) : boxFaces(states, kind);
  }

  /** What the pick mode picks under the pointer, nearest first (select other). */
  private under(event: MouseEvent): number[] {
    if (!this.mesh) return [];
    const pointer = this.onCanvas(event.clientX, event.clientY);
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (this.mode === "edges") return edgesUnder(this.edgePolylines, pointer, EDGE_SLOP_PX, this.projector());
    if (this.mode === "vertices") return verticesUnder(this.vertices ?? [], pointer, EDGE_SLOP_PX, this.projector());
    this.raycaster.setFromCamera(
      new Vector2((pointer[0] / rect.width) * 2 - 1, -(pointer[1] / rect.height) * 2 + 1),
      this.camera,
    );
    const { origin, direction } = this.raycaster.ray;
    const faces = facesUnder(this.mesh, origin.toArray(), direction.toArray(), this.visibility());
    return this.mode === "bodies" ? bodiesUnder(faces, this.bodyOfFace) : faces;
  }

  /** A double click on the background frames the model (SPEC 3.5; M19.11d, ADR-202). */
  private readonly doubleClick = (event: MouseEvent) => {
    if (!this.surface || this.surfaceHit(event) !== undefined) return;
    if (this.section && this.raycaster.intersectObject(this.section, false).length > 0) return;
    this.fitView();
  };

  private readonly contextMenu = (event: MouseEvent) => {
    const start = this.rightAt;
    this.rightAt = null;
    // The browser's own menu never opens over the model (a right drag pans).
    event.preventDefault();
    if (!this.picking || this.events.onMenu === undefined) return;
    // Some systems send the menu as the button goes down, others as it comes up after a drag.
    if (start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX) return;
    const [x, y] = this.onCanvas(event.clientX, event.clientY);
    this.menuOpened = true;
    this.events.onMenu({ x, y, under: this.under(event) });
  };

  private readonly pointerUp = (event: PointerEvent) => {
    const start = this.pressedAt;
    const box = this.boxStart;
    this.pressedAt = null;
    this.boxStart = null;
    this.boxShown.hidden = true;
    if (!start || event.button !== 0) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP_PX) {
      if (box === null || !this.picking) return;
      const { rect, kind } = boxOf(this.onCanvas(box.x, box.y), this.onCanvas(event.clientX, event.clientY));
      this.events.onBox?.(this.boxTags(rect, kind), changeOf(event));
      return;
    }
    if (this.menuOpened) return;
    const change = clickAdds(event) ? "add" : undefined;
    if (this.mode === "edges") {
      const edge = this.edgeAt(event);
      this.setHoveredEdge(edge);
      if (edge !== null && this.picking) this.events.onPick(edge, change);
      return;
    }
    if (this.mode === "vertices") {
      const vertex = this.vertexTagAt(event);
      this.setHoveredVertex(vertex);
      if (vertex !== null && this.picking) this.events.onPick(vertex, change);
      return;
    }
    if (this.mode === "bodies" && this.picking) {
      const body = this.bodyAt(event);
      this.setHoveredBody(body);
      if (body !== null) this.events.onPick(body, change);
      return;
    }
    if (!this.picking) {
      if (this.pointPicking) {
        const point = this.pointAt(event);
        if (point !== null) this.events.onPoint?.(point);
        return;
      }
      const vertex = this.vertexAt(event);
      if (vertex !== null) this.events.onProbe?.(vertex);
      return;
    }
    const tag = this.faceAt(event);
    this.setHovered(tag);
    if (tag !== null) this.events.onPick(tag, change);
  };

  /** The point under the pointer on the surface or, in front of it, the cut plane's section (M21.5). */
  private pointAt(event: PointerEvent): PickedPoint | null {
    const hit = this.surfaceHit(event);
    const section = hit === undefined && this.section ? this.raycaster.intersectObject(this.section, false)[0] : undefined;
    const found = hit ?? section;
    if (!found?.face || !found.barycoord) return null;
    const { a, b, c } = found.face;
    const w = found.barycoord;
    return { on: hit !== undefined ? "surface" : "section", corners: [a, b, c], weights: [w.x, w.y, w.z] };
  }

  /** The vertex of the drawn surface nearest the point under the pointer, or null. */
  private vertexAt(event: PointerEvent): number | null {
    const hit = this.surfaceHit(event);
    const positions = this.surface?.geometry.getAttribute("position");
    if (!this.mesh || hit?.faceIndex == null || !(positions instanceof BufferAttribute)) return null;
    const { x, y, z } = hit.point;
    return nearestCorner(positions.array as Float32Array, this.mesh.indices, hit.faceIndex, [x, y, z]);
  }
}

/**
 * A square on the plane around a sphere, a little larger than it, outlined and filled see-through:
 * the cut plane's outline and Split by plane's plane.
 */
function planeSquare(centreOf: Vector3, radius: number, plane: Plane, colour: Color, line: number, fill: number): Group {
  const normal = new Vector3(...plane.normal);
  const size = radius * 1.25;
  const centre = centreOf.clone().addScaledVector(normal, plane.offset - normal.dot(centreOf));
  const along = Math.abs(normal.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const u = new Vector3().crossVectors(normal, along).normalize().multiplyScalar(size);
  const v = new Vector3().crossVectors(normal, u).normalize().multiplyScalar(size);
  const corners = [
    centre.clone().add(u).add(v),
    centre.clone().sub(u).add(v),
    centre.clone().sub(u).sub(v),
    centre.clone().add(u).sub(v),
  ];
  const outline = new BufferGeometry().setFromPoints(corners);
  const area = new BufferGeometry().setFromPoints(corners);
  area.setIndex([0, 1, 2, 0, 2, 3]);
  const group = new Group();
  group.add(new LineLoop(outline, new LineBasicMaterial({ color: colour, transparent: true, opacity: line })));
  group.add(new Mesh(area, new MeshBasicMaterial({ color: colour, transparent: true, opacity: fill, side: DoubleSide, depthWrite: false })));
  return group;
}
