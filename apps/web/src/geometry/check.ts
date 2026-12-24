// SPDX-License-Identifier: AGPL-3.0-or-later
// The geometry check, the small features and the healing options as the workbench shows them
// (M20.10a, SPEC 3.1, 3.2, 4.5). The import writes all three into `topology.json` (M20.2b,
// ADR-218); this module only reads them: the eight rows of 3.2 with their names, severities and
// the actions 3.2 offers, the same findings by body, the block on a new simulation or what a person
// accepts before one (M22.38, ADR-423), and the small features of 4.5 with what each is.
//
// Pure: no React, no API. Values stay in SI here; the panels format them in the project's units.

import {
  type CheckItem,
  type CheckKind,
  type CheckRow,
  crossingPairs,
  type HealingOptions,
  modelTolerance,
  type SmallFeature,
  type Topology,
} from "@clearfea/spec";

export type Severity = CheckRow["severity"];

/** The worse of two severities; null is none. */
const RANK: Record<Severity, number> = { info: 0, warning: 1, error: 2 };
export function worse(a: Severity | null, b: Severity | null): Severity | null {
  if (a === null) return b;
  if (b === null) return a;
  return RANK[b] > RANK[a] ? b : a;
}

/** The checks' names, as SPEC 3.2's table gives them. */
export const CHECK_NAMES: Readonly<Record<CheckKind, string>> = {
  invalid_shape: "Invalid shape",
  open_sheet: "Open sheet or free edges",
  small_edges: "Small edges",
  small_faces: "Small or sliver faces",
  tolerance: "Model tolerance",
  interferences: "Interferences between bodies",
  gaps: "Gaps between bodies",
  validation_properties: "Validation properties",
};

/** What a check's threshold and value are: a length, an area, a fraction, or nothing. */
export type CheckQuantity = "length" | "area" | "fraction" | null;
export const CHECK_THRESHOLD: Readonly<Record<CheckKind, CheckQuantity>> = {
  invalid_shape: null,
  open_sheet: null,
  small_edges: "length",
  small_faces: "area",
  tolerance: "length",
  interferences: null,
  gaps: "length",
  validation_properties: "fraction",
};

/**
 * What a finding says of a body that intersects itself. A geometry imported before M22.38 has its
 * row as an error that blocks, with no word of its own for it, so its findings are read by theirs:
 * one of a body that fails the validity check, or folds back on itself, starts otherwise.
 */
const INTERSECTS_ITSELF = /^Body \d+(?: of the file)? intersects itself\b/;

/**
 * Whether a row asks a person to accept it before a simulation is set up on the model (SPEC 3.2,
 * M22.38, ADR-423): bodies that intersect themselves, and no other fault of shape in the row.
 */
function asksOf(row: CheckRow): boolean {
  if (row.items.length === 0) return false;
  return row.asks ?? (row.check === "invalid_shape" && row.items.every((item) => INTERSECTS_ITSELF.test(item.text)));
}

/** The report's rows as they are read now: a row that asks is a warning and blocks nothing. */
function readRows(topology: { check?: Topology["check"] } | null): (CheckRow & { asks: boolean })[] {
  return (topology?.check?.checks ?? []).map((row) => {
    const asks = asksOf(row);
    return asks ? { ...row, asks, severity: "warning", blocks: false } : { ...row, asks };
  });
}

/** The healing options, named as the Healing options panel names them (SPEC 3.1). */
export const HEALING_OPTIONS: readonly { key: keyof HealingOptions; name: string; hint: string }[] = [
  { key: "fixDegenerated", name: "Fix degenerated edges and faces", hint: "Gmsh's OCCFixDegenerated" },
  { key: "fixSmallEdges", name: "Fix small edges", hint: "Gmsh's OCCFixSmallEdges: drops edges shorter than the tolerance" },
  { key: "fixSmallFaces", name: "Fix small faces", hint: "Gmsh's OCCFixSmallFaces: removes spot and strip faces" },
  { key: "sewFaces", name: "Sew faces", hint: "Gmsh's OCCSewFaces: only on a file made only of surfaces" },
  { key: "makeSolids", name: "Make solids", hint: "Gmsh's OCCMakeSolids: only on a file made only of surfaces" },
];

export const NO_HEALING: HealingOptions = {
  fixDegenerated: false,
  fixSmallEdges: false,
  fixSmallFaces: false,
  sewFaces: false,
  makeSolids: false,
};

/** Whether any healing option is on. */
export const healingOn = (options: HealingOptions): boolean => HEALING_OPTIONS.some(({ key }) => options[key]);

/** The options as one line, "Fix small edges, Sew faces", or "none". */
export function healingText(options: HealingOptions): string {
  const on = HEALING_OPTIONS.filter(({ key }) => options[key]).map(({ name }) => name);
  return on.length === 0 ? "none" : on.join(", ");
}

/**
 * An action a check row offers (SPEC 3.2's last column). `heal` opens Re-import with options with
 * these options turned on, `leaveLoose` the panel that leaves the file's loose faces out (M20.22),
 * `reupload` the upload, and an action that cannot be taken says why.
 */
export type CheckAction =
  | { kind: "heal"; label: string; options: Partial<HealingOptions> }
  | { kind: "leaveLoose"; label: string }
  | { kind: "fixInterferences"; label: string }
  | { kind: "suppressCopies"; label: string; bodies: number[] }
  | { kind: "reupload"; label: string }
  | { kind: "unavailable"; label: string; reason: string };

/** Whether the file the import read held no solid: sewing and making solids act only then (3.1). */
export function surfacesOnly(topology: Pick<Topology, "healing">): boolean {
  return topology.healing !== undefined && topology.healing.before.bodies === 0;
}

const REUPLOAD: CheckAction = { kind: "reupload", label: "Upload again" };
const LEAVE_LOOSE: CheckAction = { kind: "leaveLoose", label: "Leave the loose faces out" };
const FIX_INTERFERENCES: CheckAction = { kind: "fixInterferences", label: "Fix interferences" };

/**
 * Whether an open sheet's findings include faces of the file in no solid: the finding that names
 * nothing in the model, since those faces are not in it (a body whose own shell is open is named).
 */
export function hasLooseFaces(items: readonly Pick<CheckItem, "bodies" | "faces" | "edges">[]): boolean {
  return items.some((item) => !showable(targetOf(item)));
}

/**
 * The actions of a row with findings. A row with none offers nothing: there is nothing to fix.
 * Sew and close is offered only where the file was made only of surfaces, since sewing never
 * acts on a file that has solids (SPEC 3.1). Faces of the file in no solid (`loose`) can be left
 * out, carrying on with the solids alone (M20.22, ADR-243), or fixed in the CAD system and
 * uploaded again. Bodies that overlap are fixed by Fix interferences (M22.13, ADR-333); where two
 * are one body twice in the same place, Suppress body is opened with the `copies` picked.
 */
export function actionsOf(kind: CheckKind, topology: Pick<Topology, "healing">, loose = false, copies: readonly number[] = []): CheckAction[] {
  switch (kind) {
    case "invalid_shape":
      return [
        { kind: "heal", label: "Heal", options: { fixDegenerated: true, fixSmallEdges: true, fixSmallFaces: true } },
        REUPLOAD,
      ];
    case "open_sheet":
      return [
        ...(loose ? [LEAVE_LOOSE] : []),
        surfacesOnly(topology)
          ? { kind: "heal", label: "Sew and close", options: { sewFaces: true, makeSolids: true } }
          : {
              kind: "unavailable",
              label: "Sew and close",
              reason: "Sewing acts only on a file made only of surfaces, and this file also has solids.",
            },
        REUPLOAD,
      ];
    case "small_edges":
      return [{ kind: "heal", label: "Drop small edges", options: { fixSmallEdges: true } }];
    case "small_faces":
      return [{ kind: "heal", label: "Remove spot and strip faces", options: { fixSmallFaces: true } }];
    case "interferences":
      // A step of a new preparation (M22.13, ADR-333): the smaller of two bodies that overlap
      // subtracted from the larger, previewed before it is applied (SPEC 3.2, 3.8).
      // Of a body that is in the model twice in the same place the copies are suppressed first
      // (M22.14, ADR-341): the fix would leave nothing of one of them, and refuses.
      return copies.length > 0 ? [{ kind: "suppressCopies", label: copies.length === 1 ? "Suppress the copy" : "Suppress the copies", bodies: [...copies] }, FIX_INTERFERENCES] : [FIX_INTERFERENCES];
    default:
      return [];
  }
}

/**
 * The bodies to suppress so that one is left of every body the model holds twice or more in the
 * same place (M22.14, ADR-341): of each pair of copies the check names, the body numbered later.
 */
export function copiedBodies(topology: Parameters<typeof crossingPairs>[0]): number[] {
  return [...new Set(crossingPairs(topology).filter((p) => p.copy).map((p) => p.bodies[1]))].sort((a, b) => a - b);
}

/** What a finding or a small feature points at in the model: the viewer shows these. */
export interface Target {
  bodies: number[];
  faces: number[];
  edges: number[];
  /** Metres: the place itself, which the viewer turns to and marks (M22.38). */
  point?: readonly [number, number, number];
}

export const targetOf = (item: Pick<CheckItem, "bodies" | "faces" | "edges" | "point">): Target => ({
  bodies: [...item.bodies],
  faces: [...item.faces],
  edges: [...item.edges],
  ...(item.point === undefined ? {} : { point: item.point }),
});

/**
 * What the viewer shows of a check's finding. A fault of a body's shape is at the faces, the edges
 * or the point it names: its whole body is marked only where it names none of them (M22.38).
 */
function shownOf(kind: CheckKind, item: CheckItem): Target {
  const target = targetOf(item);
  const placed = target.faces.length + target.edges.length > 0 || target.point !== undefined;
  return kind === "invalid_shape" && placed ? { ...target, bodies: [] } : target;
}

/** Whether a target names anything the viewer can show. */
export const showable = (target: Target): boolean =>
  target.bodies.length + target.faces.length + target.edges.length > 0 || target.point !== undefined;

/** Several findings' targets as one, for what shows them together. */
export function allOf(targets: readonly Target[]): Target {
  const tags = (of: (target: Target) => number[]) => [...new Set(targets.flatMap(of))].sort((a, b) => a - b);
  return { bodies: tags((t) => t.bodies), faces: tags((t) => t.faces), edges: tags((t) => t.edges) };
}

/** The faces the viewer marks for a target: its faces, and every face of its bodies. */
export function facesOf(target: Target, topology: Pick<Topology, "bodies">): number[] {
  const faces = new Set(target.faces);
  for (const tag of target.bodies) for (const face of topology.bodies.find((b) => b.tag === tag)?.faces ?? []) faces.add(face);
  return [...faces].sort((a, b) => a - b);
}

/**
 * Edges of no length: where a sphere or a cone closes in a point, the kernel keeps an edge of
 * length zero (a pole). The engine flags it as a short edge, but there is nothing to drop or fix
 * there, so the panels set it aside and say how many they set aside. Zero is judged against the
 * model's size, at a millionth of a millionth of its diagonal.
 */
export function poleEdges(topology: Pick<Topology, "edges" | "size">): ReadonlySet<number> {
  const limit = topology.size * 1e-12;
  return new Set((topology.edges ?? []).filter((edge) => edge.length <= limit).map((edge) => edge.tag));
}

/** One row of the check panel: the check with its findings, poles set aside. */
export interface CheckRowView {
  kind: CheckKind;
  name: string;
  severity: Severity;
  status: CheckRow["status"];
  /** The findings shown, as many as `items`. */
  count: number;
  /** Whether the row stops a new simulation. */
  blocks: boolean;
  /** Whether a new simulation asks a person to accept the row first (M22.38, ADR-423). */
  asks: boolean;
  threshold: number | null;
  value: number | null;
  quantity: CheckQuantity;
  note: string | null;
  items: (CheckItem & { target: Target })[];
  /** Pole edges set aside from a small-edge row. */
  poles: number;
  actions: CheckAction[];
}

/**
 * The check report of a geometry, or null for one imported before the check existed.
 * `leftOutBy` names the geometry's current preparation when it leaves the file's loose faces
 * out and this report is the model as imported (M20.22, ADR-243): the open sheet's loose faces
 * are then a note, not a finding, and stop no simulation; a body's own open shell still does.
 */
export function checkRows(topology: Topology, leftOutBy: string | null = null): CheckRowView[] | null {
  if (topology.check === undefined) return null;
  const poles = poleEdges(topology);
  return readRows(topology).map((row) => {
    const isPole = (item: CheckItem) =>
      row.check === "small_edges" && item.edges.length > 0 && item.edges.every((edge) => poles.has(edge));
    const shown = row.items.filter((item) => !isPole(item)).map((item) => ({ ...item, target: shownOf(row.check, item) }));
    const settled = row.check === "open_sheet" && leftOutBy !== null && hasLooseFaces(shown);
    const items = settled ? shown.filter((item) => showable(item.target)) : shown;
    const loose = shown.length - items.length;
    return {
      kind: row.check,
      name: CHECK_NAMES[row.check],
      severity: row.severity,
      status: row.status,
      count: items.length,
      blocks: row.blocks && items.length > 0,
      asks: row.asks,
      threshold: row.threshold,
      // The model's tolerance, scaled with a model a preparation scales (M22.12, ADR-329): the row
      // stores the file's, read as the import read it.
      value: row.check === "tolerance" && row.value !== null ? (modelTolerance(topology) ?? row.value) : row.value,
      quantity: CHECK_THRESHOLD[row.check],
      note: settled ? `${loose === 1 ? "The file's loose face is" : "The file's loose faces are"} left out by ${leftOutBy}, the current preparation.` : row.note,
      items,
      poles: row.items.length - shown.length,
      actions: items.length > 0 ? actionsOf(row.check, topology, row.check === "open_sheet" && hasLooseFaces(items), row.check === "interferences" ? copiedBodies(topology) : []) : [],
    };
  });
}

/**
 * The open sheet's note on the file's faces in no solid that the model leaves out, where the row
 * finds nothing to block on: left out at import, as open surfaces beside solids read whole
 * (M20.38, ADR-268), or by the step Leave loose faces out (M20.22, ADR-243). Null otherwise.
 * Check geometry and the Messages pane both say it.
 */
export function leftOutNote(rows: readonly CheckRowView[] | null): string | null {
  const sheet = rows?.find((row) => row.kind === "open_sheet");
  return sheet !== undefined && sheet.count === 0 && sheet.note !== null ? sheet.note : null;
}

/** One row per body (SPEC 3.2): its worst finding and the checks that name it. */
export interface BodyRowView {
  tag: number;
  /** The checks with a finding that names this body, in the order of 3.2. */
  checks: CheckKind[];
  findings: number;
  worst: Severity | null;
  blocks: boolean;
}

/**
 * The findings by body. A finding names a body by its tag, or by its faces or edges, whose body
 * the topology knows; one that names nothing in the model (a loose face left out, the model's
 * tolerance) belongs to the model as a whole and is in the check rows only.
 */
export function bodyRows(topology: Topology, rows: readonly CheckRowView[]): BodyRowView[] {
  const bodyOfFace = new Map<number, number[]>();
  for (const face of topology.faces) bodyOfFace.set(face.tag, face.bodies);
  const facesOfEdge = new Map<number, number[]>();
  for (const edge of topology.edges ?? []) facesOfEdge.set(edge.tag, edge.faces);
  const bodiesOf = (target: Target): Set<number> => {
    const found = new Set(target.bodies);
    const faces = [...target.faces, ...target.edges.flatMap((edge) => facesOfEdge.get(edge) ?? [])];
    for (const face of faces) for (const body of bodyOfFace.get(face) ?? []) found.add(body);
    return found;
  };
  return topology.bodies.map((body) => {
    const checks: CheckKind[] = [];
    let findings = 0;
    let worst: Severity | null = null;
    let blocks = false;
    for (const row of rows) {
      // A finding of a body's shape is of that body alone, whatever its faces are shared with.
      const mine = row.items.filter((item) =>
        (row.kind === "invalid_shape" && item.bodies.length > 0 ? new Set(item.bodies) : bodiesOf(item.target)).has(body.tag),
      );
      if (mine.length === 0) continue;
      checks.push(row.kind);
      findings += mine.length;
      worst = worse(worst, row.severity);
      if (row.blocks) blocks = true;
    }
    return { tag: body.tag, checks, findings, worst, blocks };
  });
}

/** The names of the checks that stop a simulation on this model, as a sentence takes them. */
const blockingNames = (topology: { check?: Topology["check"] } | null): string[] =>
  readRows(topology)
    .filter((row) => row.blocks)
    .map((row) => CHECK_NAMES[row.check].toLowerCase());

/**
 * Why the check of the preparation new simulations are set up on stops a simulation, said inside
 * Check geometry while its rows check another preparation (M20.22), or null.
 */
export function currentBlock(topology: { check?: Topology["check"] } | null): string | null {
  const blocking = blockingNames(topology);
  if (blocking.length === 0) return null;
  const one = blocking.length === 1;
  return `Its check found ${one ? "an error" : "errors"} (${blocking.join(", ")}), which ${one ? "stops" : "stop"} a simulation.`;
}

/**
 * Why a new simulation cannot be set up on this model, or null when it can (SPEC 3.2: an error
 * blocks Create simulation until it is fixed). Only an invalid shape and an open sheet block; a
 * body that only intersects itself asks (`simulationAsk`).
 */
export function simulationBlock(
  topology: { check?: Topology["check"] } | null,
  inCheckPanel = false,
): string | null {
  const blocking = blockingNames(topology);
  if (blocking.length === 0) return null;
  const one = blocking.length === 1;
  const found = `The geometry check found ${one ? "an error" : "errors"} (${blocking.join(", ")}), which ${
    one ? "stops" : "stop"
  } a simulation on this geometry.`;
  return inCheckPanel
    ? `${found} The ${one ? "row" : "rows"} below ${one ? "shows" : "show"} where and what can be done.`
    : `${found} Open Check geometry to see ${one ? "it" : "them"} and what can be done.`;
}

/** A finding a person reads and accepts before a simulation is set up on the model. */
export interface AskedFinding {
  text: string;
  target: Target;
}

/**
 * The findings a person accepts before a new simulation is set up on this model (SPEC 3.2, M22.38,
 * ADR-423), or null when there is none. Null too while an error blocks: that is dealt with first.
 */
export function simulationAsk(topology: { check?: Topology["check"] } | null): AskedFinding[] | null {
  const rows = readRows(topology);
  if (rows.some((row) => row.blocks)) return null;
  const asked = rows.filter((row) => row.asks).flatMap((row) => row.items.map((item) => ({ text: item.text, target: shownOf(row.check, item) })));
  return asked.length === 0 ? null : asked;
}

/** What is said where a new simulation can be started on a model whose check asks first. */
export const ASKS_FIRST =
  "The geometry check found that the part intersects itself. A simulation can be set up on it once you have read what that can do.";

/** Why Create simulation stops where the check of the geometry could not be read from the server. */
export const UNREAD_CHECK =
  "The geometry's check could not be read from the server, so it is not known whether a simulation can be set up on it. Close this panel and open it again in a moment.";

/**
 * What Messages says of a model whose check asks, before a simulation is set up on it and while one
 * is open: a simulation that came with a copied project, or was made through the API, was never
 * asked about.
 */
export const ASKED_NOTE =
  "The geometry check found that the part intersects itself. Faces or edges that touch at such a place are not joined in the mesh, so displacements and stresses can be wrong. Check geometry shows what was found.";

/** The small features' kinds, as SPEC 4.5 calls them. */
export const FEATURE_NAMES: Readonly<Record<SmallFeature["kind"], string>> = {
  short_edge: "Short edge",
  small_face: "Small face",
  sliver_face: "Sliver face",
  tiny_body: "Tiny body",
};

/** What a feature's value is: a length, an area, a ratio or a volume. */
export const FEATURE_QUANTITY: Readonly<Record<SmallFeature["kind"], "length" | "area" | "ratio" | "volume">> = {
  short_edge: "length",
  small_face: "area",
  sliver_face: "ratio",
  tiny_body: "volume",
};

export interface SmallFeatureView extends SmallFeature {
  name: string;
  target: Target;
}

export function featureTarget(feature: SmallFeature): Target {
  return {
    bodies: feature.kind === "tiny_body" ? [feature.tag] : [],
    faces: feature.kind === "small_face" || feature.kind === "sliver_face" ? [feature.tag] : [],
    edges: feature.kind === "short_edge" ? [feature.tag] : [],
  };
}

/**
 * The small-feature list of SPEC 4.5, smallest first within each kind, pole edges set aside; null
 * for a geometry imported before the list existed.
 */
export function smallFeatures(topology: Topology): { features: SmallFeatureView[]; poles: number } | null {
  if (topology.smallFeatures === undefined) return null;
  const poles = poleEdges(topology);
  const order: SmallFeature["kind"][] = ["tiny_body", "small_face", "sliver_face", "short_edge"];
  const kept = topology.smallFeatures.filter((f) => !(f.kind === "short_edge" && poles.has(f.tag)));
  const features = [...kept]
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.value - b.value || a.tag - b.tag)
    .map((f) => ({ ...f, name: FEATURE_NAMES[f.kind], target: featureTarget(f) }));
  return { features, poles: topology.smallFeatures.length - kept.length };
}

/** The healing options with a preset turned on (an action of a check row). */
export function withPreset(options: HealingOptions, preset: Partial<HealingOptions>): HealingOptions {
  return { ...options, ...preset };
}

/** A recipe of one heal step: what Re-import with options applies (SPEC 3.8, a new preparation). */
export function healRecipe(options: HealingOptions) {
  return { version: 1 as const, steps: [{ id: "heal", kind: "heal" as const, ...options }] };
}

/** One line of the dock's Issues (SPEC 13.1): a finding of the geometry check. */
export interface Issue {
  id: string;
  severity: Severity;
  check: CheckKind;
  checkName: string;
  text: string;
  target: Target;
}

/**
 * The dock's Issues: every finding of the geometry check, errors first, in the order of SPEC
 * 3.2's table within each severity. The model tolerance is a measure, not a finding, and is not
 * an issue; nor are pole edges.
 */
export function issuesOf(topology: Topology | null): Issue[] {
  const rows = topology === null ? null : checkRows(topology);
  if (rows === null) return [];
  const issues = rows.flatMap((row) =>
    row.kind === "tolerance"
      ? []
      : row.items.map((item, i) => ({
          id: `${row.kind}-${i}`,
          severity: row.severity,
          check: row.kind,
          checkName: row.name,
          text: item.text,
          target: item.target,
        })),
  );
  return issues.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
}
