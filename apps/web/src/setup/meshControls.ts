// SPDX-License-Identifier: AGPL-3.0-or-later
// The items of a mesh's Size and Method groups (SPEC 4.2, 13.3; M20.10f, ADR-237): local sizes
// (M2.8, vertices M20.4c), edge divisions, sphere and box regions, gap refinements and the methods
// per body (M20.8a). Each is a tree item under its named mesh, with its own panel; this module
// finds, adds, changes and removes them and works out what the Settings panel's fields stand
// for (the presets, the fineness's maximum). Pure: no storage, no React.

import {
  type AxisPoint,
  type BodyMeshMethod,
  type BodyMethod,
  chosenMeshId,
  type EdgeDivisions,
  type GapRefinement,
  type LocalMeshSize,
  type MeshRegion,
  type MeshRegionShape,
  type MeshBodySweep,
  type MeshSettings,
  type MeshSizing,
  type NamedMesh,
  namedMeshes,
  PRESET_SETTINGS,
  type Quantity,
  type SimulationSpec,
  type Topology,
  withMeshes,
} from "@clearfea/spec";

/** One item of a mesh's Size or Method group, with what kind of item it is. */
export type MeshControl =
  | { kind: "local"; item: LocalMeshSize }
  | { kind: "divisions"; item: EdgeDivisions }
  | { kind: "region"; item: MeshRegion }
  | { kind: "gap"; item: GapRefinement }
  | { kind: "method"; item: BodyMeshMethod };

export type MeshControlKind = MeshControl["kind"];

/** What a command of the Size or Method group adds (Body, Face and Edge size add a local size). */
export type MeshControlAdd = "vertices" | "divisions" | "sphere" | "box" | "gap" | "method" | "source";

/** The ids each kind of item is numbered under. */
const PREFIX: Record<MeshControlKind, string> = {
  local: "local",
  divisions: "divisions",
  region: "region",
  gap: "gap",
  method: "method",
};

/** The items of one mesh, in the order the tree lists them: sizes, then methods (SPEC 13.3). */
export function controlsOf(mesh: MeshSettings): MeshControl[] {
  return [
    ...(mesh.local ?? []).map((item): MeshControl => ({ kind: "local", item })),
    ...(mesh.divisions ?? []).map((item): MeshControl => ({ kind: "divisions", item })),
    ...(mesh.regions ?? []).map((item): MeshControl => ({ kind: "region", item })),
    ...(mesh.gaps ?? []).map((item): MeshControl => ({ kind: "gap", item })),
    ...(mesh.bodyMethods ?? []).map((item): MeshControl => ({ kind: "method", item })),
  ];
}

/** The item with this id, with the named mesh that holds it, or undefined. */
export function controlOf(spec: SimulationSpec, id: string): (MeshControl & { mesh: NamedMesh }) | undefined {
  for (const mesh of namedMeshes(spec)) {
    const found = controlsOf(mesh).find((c) => c.item.id === id);
    if (found !== undefined) return { ...found, mesh };
  }
  return undefined;
}

/** The named mesh that holds the item with this id, or undefined. */
export function controlMesh(spec: SimulationSpec, id: string): NamedMesh | undefined {
  return controlOf(spec, id)?.mesh;
}

/** Every id in the spec that a new item's must differ from. */
export function itemIds(spec: SimulationSpec): Set<string> {
  const meshes = namedMeshes(spec);
  return new Set(
    [
      ...spec.materials,
      ...spec.supports,
      ...spec.loads,
      ...meshes,
      ...meshes.flatMap((m) => controlsOf(m).map((c) => c.item)),
      ...(spec.coordinateSystems ?? []),
      ...(spec.classificationLines ?? []),
      ...(spec.loadCases ?? []),
      ...(spec.combinations ?? []),
    ].map((item) => item.id),
  );
}

/** The smallest n for which `${prefix}-${n}` is not an id in the spec. */
export function freeNumber(spec: SimulationSpec, prefix: string): number {
  const ids = itemIds(spec);
  let n = 1;
  while (ids.has(`${prefix}-${n}`)) n += 1;
  return n;
}

/** The spec with one named mesh's settings changed by `change`. */
function inMesh(spec: SimulationSpec, meshId: string, change: (mesh: NamedMesh) => NamedMesh): SimulationSpec {
  return withMeshes(
    spec,
    namedMeshes(spec).map((m) => (m.id === meshId ? change(m) : m)),
    chosenMeshId(spec),
  );
}

function withControl(mesh: NamedMesh, control: MeshControl): NamedMesh {
  switch (control.kind) {
    case "local":
      return { ...mesh, local: [...(mesh.local ?? []), control.item] };
    case "divisions":
      return { ...mesh, divisions: [...(mesh.divisions ?? []), control.item] };
    case "region":
      return { ...mesh, regions: [...(mesh.regions ?? []), control.item] };
    case "gap":
      return { ...mesh, gaps: [...(mesh.gaps ?? []), control.item] };
    case "method":
      return { ...mesh, bodyMethods: [...(mesh.bodyMethods ?? []), control.item] };
  }
}

const sorted = (tags: Iterable<number>) => [...new Set(tags)].sort((a, b) => a - b);

/**
 * Adds an item to a mesh (the one runs use unless named) and returns its id. Each starts with what
 * the viewer has selected where it takes that: a vertex size the vertices' points, edge divisions
 * the edges, a gap its first two faces, a method its bodies.
 */
export function addControl(
  spec: SimulationSpec,
  add: MeshControlAdd,
  picked: {
    edges?: Iterable<number>;
    faces?: Iterable<number>;
    bodies?: Iterable<number>;
    points?: readonly AxisPoint[];
    /** A region's centre, in the project's length unit, to start with. */
    centre?: AxisPoint;
  },
  meshId: string = chosenMeshId(spec),
): { spec: SimulationSpec; id: string } {
  const named = (kind: MeshControlKind, word: string) => {
    const n = freeNumber(spec, PREFIX[kind]);
    return { id: `${PREFIX[kind]}-${n}`, name: `${word} ${n}` };
  };
  const empty: AxisPoint = { x: null, y: null, z: null };
  let control: MeshControl;
  switch (add) {
    case "vertices":
      control = {
        kind: "local",
        item: { ...named("local", "Vertex size"), scope: "vertices", tags: [], points: [...(picked.points ?? [])], size: null },
      };
      break;
    case "divisions":
      control = { kind: "divisions", item: { ...named("divisions", "Edge divisions"), tags: sorted(picked.edges ?? []), count: null } };
      break;
    case "sphere":
    case "box": {
      const shape: MeshRegionShape = add;
      const base = { ...named("region", shape === "sphere" ? "Sphere" : "Box"), shape, centre: { ...(picked.centre ?? empty) }, size: null };
      control = {
        kind: "region",
        item: shape === "sphere" ? { ...base, radius: null } : { ...base, extents: { ...empty } },
      };
      break;
    }
    case "gap":
      control = {
        kind: "gap",
        item: { ...named("gap", "Gap"), faces: sorted(picked.faces ?? []).slice(0, 2) as GapRefinement["faces"], cellsAcross: 3 },
      };
      break;
    case "method":
    case "source": {
      // Source and target (SPEC 4.2) is a swept method on one body with its end faces picked.
      const bodies = sorted(picked.bodies ?? []);
      const method: BodyMethod = add === "source" ? "swept" : "tetrahedra";
      control = {
        kind: "method",
        item: {
          ...named("method", add === "source" ? "Sweep" : "Method"),
          tags: add === "source" ? bodies.slice(0, 1) : bodies,
          method,
          ...(add === "source" ? { source: null, target: null } : {}),
        },
      };
      break;
    }
  }
  return { id: control.item.id, spec: inMesh(spec, meshId, (m) => withControl(m, control)) };
}

/** Replaces an item, in whichever named mesh holds it. */
export function updateControl(spec: SimulationSpec, control: MeshControl): SimulationSpec {
  const holder = controlMesh(spec, control.item.id);
  if (holder === undefined) return spec;
  const swap = <T extends { id: string }>(list: T[] | undefined, item: T): T[] | undefined =>
    list?.map((x) => (x.id === item.id ? item : x));
  return inMesh(spec, holder.id, (m) => {
    switch (control.kind) {
      case "local":
        return { ...m, local: swap(m.local, control.item) };
      case "divisions":
        return { ...m, divisions: swap(m.divisions, control.item) };
      case "region":
        return { ...m, regions: swap(m.regions, control.item) };
      case "gap":
        return { ...m, gaps: swap(m.gaps, control.item) };
      case "method":
        return { ...m, bodyMethods: swap(m.bodyMethods, control.item) };
    }
  });
}

/** A mesh's settings without the item with this id; a list left empty is left out, as when never used. */
export function withoutControl(mesh: NamedMesh, id: string): NamedMesh {
  const drop = <T extends { id: string }>(list: T[] | undefined): T[] | undefined => list?.filter((x) => x.id !== id);
  const next: NamedMesh = { ...mesh };
  if (mesh.local !== undefined) next.local = drop(mesh.local);
  for (const key of ["divisions", "regions", "gaps", "bodyMethods"] as const) {
    const left = drop(mesh[key] as { id: string }[] | undefined);
    if (left === undefined) continue;
    if (left.length === 0) delete next[key];
    else (next as unknown as Record<string, unknown>)[key] = left;
  }
  return next;
}

// --- The Settings panel ---------------------------------------------------------------------

/** The sizing set a new simulation's mesh starts with (SPEC 4.1: the slider alone, at 5, Mechanical). */
export const NEW_SIZING: MeshSizing = { preset: "mechanical", fineness: 5 };

/**
 * The share of the model's diagonal fineness gives as the largest element, as the engine maps it
 * (the schema's MeshSizing): 6.6 percent at 1, 1.2 percent at 10, evenly on a log scale.
 */
export function finenessShare(fineness: number): number {
  const step = (Math.min(Math.max(fineness, 1), 10) - 1) / 9;
  return Math.exp(Math.log(0.066) + step * (Math.log(0.012) - Math.log(0.066)));
}

/** The largest element fineness gives on a model, in metres: its share of the model's diagonal. */
export function finenessMaximum(fineness: number, topology: Pick<Topology, "size">): number {
  return finenessShare(fineness) * topology.size;
}

/**
 * The sizing set with one of the preset's own settings (minimum, curvature angle, growth) set by
 * hand: that makes it Custom (SPEC 4.1: "changing any of them by hand shows Custom").
 */
export function withPresetSetting(
  sizing: MeshSizing,
  key: (typeof PRESET_SETTINGS)[number],
  value: Quantity | number | null,
): MeshSizing {
  return { ...sizing, preset: "custom", [key]: value } as MeshSizing;
}

/** The sizing set with a preset chosen: a named preset sets its own minimum, angle and growth. */
export function withPreset(sizing: MeshSizing, preset: MeshSizing["preset"]): MeshSizing {
  if (preset === "custom") return { ...sizing, preset };
  const next: MeshSizing = { ...sizing, preset };
  for (const key of PRESET_SETTINGS) delete next[key];
  return next;
}

/**
 * The mesh of a setup saved before the sizing set given it (the "Use fineness" button): its
 * entered size stays as a custom maximum, and the preset, curvature and proximity of SPEC 4.1 come in.
 */
export function withSizing(mesh: MeshSettings): MeshSettings {
  return mesh.sizing === undefined ? { ...mesh, sizing: { ...NEW_SIZING } } : mesh;
}

/** Whether a mesh can be generated as far as its size goes: an entered size, or fineness. */
export function hasGlobalSize(mesh: Pick<MeshSettings, "size" | "sizing">): boolean {
  return mesh.size !== null || mesh.sizing !== undefined;
}

/**
 * The centre of the box around what is selected, in metres (a region's "Centre on the selection"):
 * boxes as xmin, ymin, zmin, xmax, ymax, zmax and points as x, y, z. Null with nothing given.
 */
export function selectionCentre(boxes: readonly (readonly number[])[], points: readonly (readonly number[])[]): [number, number, number] | null {
  const low = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const high = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const take = (lo: readonly number[], hi: readonly number[]) => {
    for (let k = 0; k < 3; k += 1) {
      low[k] = Math.min(low[k] as number, lo[k] as number);
      high[k] = Math.max(high[k] as number, hi[k] as number);
    }
  };
  for (const box of boxes) if (box.length === 6) take(box.slice(0, 3), box.slice(3, 6));
  for (const point of points) if (point.length === 3) take(point, point);
  if (!Number.isFinite(low[0])) return null;
  return [0, 1, 2].map((k) => ((low[k] as number) + (high[k] as number)) / 2) as [number, number, number];
}

/**
 * How a swept body was built, in a few words (M20.8b, ADR-289): the kind of sweep and its
 * layers, and where its section has fewer elements across its narrowest walls than asked, how
 * many; a body meshed in blocks (M20.8c, ADR-309), how many blocks and cuts, and the most layers
 * of any block. A sweep recorded before M20.8b has no kind and was one-to-one.
 */
export function sweptWords(sweep: Pick<MeshBodySweep, "kind" | "layers" | "turn" | "across" | "blocks">): string {
  const across = sweep.across ? `; about ${sweep.across.got} across its narrowest walls where ${sweep.across.asked} were asked` : "";
  return `${sweepKindWords(sweep)}${across}`;
}

function sweepKindWords(sweep: Pick<MeshBodySweep, "kind" | "layers" | "turn" | "blocks">): string {
  if (sweep.kind === "stacked") return `Stacked sweep, ${sweep.layers} layers`;
  if (sweep.kind === "blocks" && sweep.blocks !== undefined) {
    const { count, cuts } = sweep.blocks;
    return `Swept in ${count} blocks (${cuts} plane ${cuts === 1 ? "cut" : "cuts"}), up to ${sweep.layers} layers a block`;
  }
  if (sweep.kind === "revolve") {
    const turn = sweep.turn ?? 360;
    return turn >= 359.999 ? `Revolved sweep, a full turn in ${sweep.layers} layers` : `Revolved sweep, ${Number(turn.toPrecision(4))}° in ${sweep.layers} layers`;
  }
  return `Swept, ${sweep.layers} layers`;
}
