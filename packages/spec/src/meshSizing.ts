// SPDX-License-Identifier: AGPL-3.0-or-later
// The sizing set of SPEC 4.1 and 4.2 (M20.4c, ADR-226): the forms a mesh is made, compared and
// hashed with, and what is still missing before one can be made. The sizes themselves, from
// fineness and the presets, are worked out by the worker (worker/clearfea_worker/prep/sizing.py),
// which knows the model; nothing here converts a unit.

import type {
  AxisPoint,
  BodyMethodParams,
  EdgeDivisionParams,
  GapParams,
  LengthPoint,
  MeshRegionParams,
  MeshRepairParams,
  MeshSettings,
  MeshSizing,
  MeshSizingParams,
  Quantity,
} from "./generated/simulation";

/** Fineness when none is given, the slider's middle (SPEC 4.1). */
export const DEFAULT_FINENESS = 5;
/**
 * Elements across a narrow gap when none is given: one (SPEC 4.1, "about 1-2 cells across the
 * minimum gap"; ADR-237 item 8). The engine's own default of 3 made thin-walled parts too large to
 * solve at any fineness.
 */
export const DEFAULT_CELLS_ACROSS = 1;
/** Elements through the thickness of a swept body, at least, when none is given (SPEC 4.10, M20.8a). */
export const DEFAULT_THROUGH_THICKNESS = 2;

/** The settings a preset sets, which only the custom preset may set by hand (SPEC 4.1). */
export const PRESET_SETTINGS = ["minSize", "curvatureAngle", "growth"] as const;

export const PRESET_NAMES = {
  mechanical: "Mechanical",
  nonlinear: "Nonlinear",
  custom: "Custom",
} as const satisfies Record<MeshSizing["preset"], string>;

/**
 * The parts of a mesh's settings beside its global size, order and local sizes (M20.4c): each
 * present only when used, so a mesh without them is asked for, compared and hashed exactly as
 * before the sizing set.
 */
export interface MeshSizingSet {
  sizing?: MeshSizingParams;
  divisions?: EdgeDivisionParams[];
  regions?: MeshRegionParams[];
  gaps?: GapParams[];
  /** The method set (M20.8a): present only when a body may get hexahedra, as each part above. */
  method?: "automatic";
  bodyMethods?: BodyMethodParams[];
  throughThickness?: number;
  /** Blocks off (M20.8c, ADR-309): present only when off, so a mesh with blocks is asked for as before. */
  blocks?: false;
  /** Automatic repair (M20.9b): present unless repair is off, as meshRepairSet writes it. */
  repair?: MeshRepairParams;
}

/**
 * The share of the model's diagonal fineness gives as the largest element, as the engine maps it
 * (the schema's MeshSizing): 6.6 percent at 1, 1.2 percent at 10, evenly on a log scale.
 */
export function finenessShare(fineness: number): number {
  const step = (Math.min(Math.max(fineness, 1), 10) - 1) / 9;
  return Math.exp(Math.log(0.066) + step * (Math.log(0.012) - Math.log(0.066)));
}

/** The largest element fineness gives on a model, in metres: its share of the model's diagonal. */
export function finenessMaximum(fineness: number, topology: { size: number }): number {
  return finenessShare(fineness) * topology.size;
}

/** MeshSizing written out as a mesh is made with it: defaults filled, unset settings left out. */
export function sizingParams(sizing: MeshSizing): MeshSizingParams {
  const custom = sizing.preset === "custom";
  return {
    preset: sizing.preset,
    fineness: sizing.fineness,
    ...(custom && sizing.minSize != null ? { minSize: { ...sizing.minSize } } : {}),
    curvature: sizing.curvature ?? true,
    ...(custom && sizing.curvatureAngle != null ? { curvatureAngle: sizing.curvatureAngle } : {}),
    ...(custom && sizing.growth != null ? { growth: sizing.growth } : {}),
    proximity: sizing.proximity ?? true,
    cellsAcross: sizing.cellsAcross ?? DEFAULT_CELLS_ACROSS,
    algorithm: sizing.algorithm ?? "automatic",
  };
}

/** A point with every coordinate entered, or null. */
export function lengthPoint(point: AxisPoint | undefined): LengthPoint | null {
  if (point === undefined || point.x === null || point.y === null || point.z === null) return null;
  return { x: { ...point.x }, y: { ...point.y }, z: { ...point.z } };
}

function sorted(tags: readonly number[]): number[] {
  return [...tags].sort((a, b) => a - b);
}

/**
 * The sizing set a mesh made with these settings uses: the sizing written out, and each complete
 * edge division, region and gap (incomplete ones are what preRunProblems lists, and the API
 * refuses to mesh with them).
 */
export function meshSizingSet(mesh: MeshSettings): MeshSizingSet {
  const set: MeshSizingSet = {};
  if (mesh.sizing !== undefined) set.sizing = sizingParams(mesh.sizing);
  const divisions = (mesh.divisions ?? []).flatMap((d) =>
    d.tags.length === 0 || d.count === null ? [] : [{ tags: sorted(d.tags), count: d.count }],
  );
  if (divisions.length > 0) set.divisions = divisions;
  const regions = (mesh.regions ?? []).flatMap((r): MeshRegionParams[] => {
    const centre = lengthPoint(r.centre);
    if (centre === null || r.size === null) return [];
    if (r.shape === "sphere") {
      return r.radius == null ? [] : [{ shape: "sphere", centre, radius: { ...r.radius }, size: { ...r.size } }];
    }
    const extents = lengthPoint(r.extents);
    return extents === null ? [] : [{ shape: "box", centre, extents, size: { ...r.size } }];
  });
  if (regions.length > 0) set.regions = regions;
  const gaps = (mesh.gaps ?? []).flatMap((g): GapParams[] => {
    const [a, b] = g.faces;
    if (a === undefined || b === undefined || a === b) return [];
    return [{ faces: [Math.min(a, b), Math.max(a, b)], cellsAcross: g.cellsAcross }];
  });
  if (gaps.length > 0) set.gaps = gaps;
  return { ...set, ...meshMethodSet(mesh), ...meshRepairSet(mesh) };
}

/**
 * The repair a mesh made with these settings gets (SPEC 4.2, 4.11; M20.9b, ADR-236): automatic
 * when the setting says so, with the contract's target only where it was entered. Off, and a
 * setup without the setting, give nothing, so such a mesh is asked for, compared and hashed
 * exactly as a mesh was before M20.9b, and is that mesh. A setup gets Automatic, SPEC 4.2's
 * default, where the Mesh tab shows the setting (ADR-236 item 1).
 */
export function meshRepairSet(mesh: MeshSettings): Pick<MeshSizingSet, "repair"> {
  const repair = mesh.repair;
  if (repair?.mode !== "automatic") return {};
  return {
    repair: {
      mode: "automatic",
      ...(repair?.targetSicn == null ? {} : { targetSicn: repair.targetSicn }),
      ...(repair?.targetEdgeRatio == null ? {} : { targetEdgeRatio: repair.targetEdgeRatio }),
    },
  };
}

/**
 * The method set a mesh made with these settings uses (SPEC 4.1, 4.2, 4.10; M20.8a): automatic
 * when the mesh's method is, each complete per-body method (bodies picked; tags sorted; a source
 * or target only when picked), the elements through the thickness, filled with its default,
 * whenever a body may be swept, and Blocks only when it is off (M20.8c, ADR-309). Nothing when
 * every body gets tetrahedra, so such a mesh is asked for, compared and hashed exactly as before
 * M20.8a.
 */
export function meshMethodSet(
  mesh: MeshSettings,
): Pick<MeshSizingSet, "method" | "bodyMethods" | "throughThickness" | "blocks"> {
  const automatic = mesh.method === "automatic";
  const bodyMethods = (mesh.bodyMethods ?? []).flatMap((item): BodyMethodParams[] =>
    item.tags.length === 0
      ? []
      : [
          {
            tags: sorted(item.tags) as BodyMethodParams["tags"],
            method: item.method,
            ...(item.source == null ? {} : { source: item.source }),
            ...(item.target == null ? {} : { target: item.target }),
          },
        ],
  );
  if (!automatic && !bodyMethods.some((item) => item.method === "swept")) return {};
  return {
    ...(automatic ? { method: "automatic" as const } : {}),
    ...(bodyMethods.length > 0 ? { bodyMethods } : {}),
    throughThickness: mesh.throughThickness ?? DEFAULT_THROUGH_THICKNESS,
    ...(mesh.blocks === false ? { blocks: false as const } : {}),
  };
}

/** The global size a mesh is shown with: as entered, or the fineness that gave it (M20.4c). */
export function meshSizeText(mesh: { size: Quantity | null; sizing?: MeshSizingParams }): string {
  if (mesh.size !== null) return `${mesh.size.value} ${mesh.size.unit}`;
  if (mesh.sizing !== undefined) return `fineness ${mesh.sizing.fineness} of 10`;
  return "no size";
}

/** What is missing in the sizing set's items before a mesh can be made, by item id. */
export function sizingSetMissing(mesh: MeshSettings): { item: string; message: string }[] {
  const out: { item: string; message: string }[] = [];
  const add = (item: string, message: string) => out.push({ item, message });
  for (const d of mesh.divisions ?? []) {
    if (d.tags.length === 0) add(d.id, `Edge divisions "${d.name}" has no edges. Select the edges and add them to it, or delete it.`);
    if (d.count === null) add(d.id, `Edge divisions "${d.name}" has no number of elements. Enter it.`);
  }
  for (const r of mesh.regions ?? []) {
    if (lengthPoint(r.centre) === null) add(r.id, `Region "${r.name}" has no centre. Enter all three coordinates.`);
    if (r.shape === "sphere" && r.radius == null) add(r.id, `Region "${r.name}" has no radius. Enter it.`);
    if (r.shape === "box" && lengthPoint(r.extents) === null) {
      add(r.id, `Region "${r.name}" has no size along each axis. Enter its length in x, y and z.`);
    }
    if (r.size === null) add(r.id, `Region "${r.name}" has no element size. Enter it.`);
  }
  for (const g of mesh.gaps ?? []) {
    if (g.faces.length < 2) add(g.id, `Gap refinement "${g.name}" needs the two faces across the gap. Select them and add them to it.`);
  }
  for (const m of mesh.bodyMethods ?? []) {
    if (m.tags.length === 0) add(m.id, `Mesh method "${m.name}" has no bodies. Select the bodies and add them to it, or delete it.`);
  }
  return out;
}
