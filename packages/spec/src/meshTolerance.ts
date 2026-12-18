// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning where a mesh asks for elements smaller than the model's tolerance (SPEC 3.2, "Model
// tolerance": warn at mesh time if the element size is smaller than the tolerance; M22.12,
// ADR-329). The geometry check stores the largest tolerance of the model's vertices, edges and
// faces (topology.json's tolerance row, M20.2b), and a face, edge or vertex may lie anywhere within
// its tolerance, so an element smaller than it may not mesh the face it lies on. The browser shows
// the Warning before Generate, in the Mesh panel, and the finished mesh's is one of its Warnings
// before a run (`runChecks`, ADR-310), which the API holds a run to. Nothing is refused.
//
// Every size here is the one the worker's prep/sizing.py gives the engine for the same settings:
// the global maximum (entered, or the share of the diagonal that fineness gives), the minimum
// (entered with the Custom preset, else the preset's share of the maximum, scaled with fineness),
// each local size and region, and the element length an edge division gives along each of its
// edges. A gap refinement asks for a number of elements across a gap whose width only the mesh job
// measures, so it is not judged here. Pure: no unit is converted but by the units table.

import type { MeshSettings } from "./generated/simulation";
import { finenessMaximum, PRESET_NAMES } from "./meshSizing";
import { lengthMetres } from "./simulation";

/** The parts of topology.json the Warning reads. */
export interface ToleranceTopology {
  /** The diagonal of the model's box, metres: what fineness and the minimum's floor are shares of. */
  size?: number;
  edges?: readonly { tag: number; length?: number }[];
  check?: { checks: readonly { check: string; value?: number | null }[] } | null;
  /** The preparation's records of its steps (M20.10i, M20.14): a scale step's carries its factor. */
  changes?: readonly { step: string; factor?: number }[] | null;
}

/**
 * The largest tolerance the model stores, in metres, or null where the geometry has no check
 * (imported before M20.2b) or no tolerance. The check reads it from the STEP file as the import did
 * (ADR-218 item 8), so a preparation that scales the model (M20.14, ADR-306) stores the file's;
 * the tolerances of a scaled model are scaled with it, so the stored value is multiplied here by
 * each scale step's factor that the preparation records.
 */
export function modelTolerance(topology: ToleranceTopology): number | null {
  const row = topology.check?.checks.find((r) => r.check === "tolerance");
  const value = row?.value;
  if (value === null || value === undefined || !(value > 0)) return null;
  let factor = 1;
  for (const change of topology.changes ?? []) {
    if (typeof change.factor === "number" && change.factor > 0) factor *= change.factor;
  }
  return value * factor;
}

/** One size a mesh's settings ask for. */
export type AskedSize = {
  /** The tree item that sets it: a local size's, a region's or an edge division's id, else "mesh". */
  item: string;
  /** What it is, as the Warning names it: 'the local size "Fillets"'. */
  what: string;
  /** The element size, metres. */
  size: number;
  /** Where it is the element length along one edge, that edge's tag (an edge division's shortest). */
  edge?: number;
  /** What to change to make it larger, as the Warning words it. */
  change: string;
};

/** The minimum is a twentieth of the maximum at the default fineness (prep/sizing.py, MIN_DIVISOR). */
const MIN_DIVISOR = 20;
/** The share of the minimum each named preset keeps (prep/sizing.py, PRESETS). */
const PRESET_MINIMUM: Record<string, number> = { mechanical: 1, nonlinear: 0.5 };
/** The smallest size the engine meshes with, against the model's diagonal (prep/sizing.py, SIZE_FLOOR). */
const SIZE_FLOOR = 1e-6;

/**
 * Every size the mesh's settings ask for, in the order the Mesh panel and the tree list them: the
 * global maximum and minimum, the local sizes, the regions, the edge divisions. Items not yet
 * complete are left out, as a mesh is made without them (localSizeParams, meshSizingSet). The
 * global sizes are worked out as prep/sizing.py's `global_sizes` works them out; a size the model's
 * diagonal is needed for is left out without one.
 */
export function askedSizes(mesh: MeshSettings, topology: ToleranceTopology): AskedSize[] {
  const out: AskedSize[] = [];
  const diagonal = topology.size !== undefined && topology.size > 0 ? topology.size : null;
  const entered = mesh.size === null ? null : lengthMetres(mesh.size);
  const sizing = mesh.sizing;
  let maximum: number | null = entered !== null && entered > 0 ? entered : null;
  if (maximum !== null) out.push({ item: "mesh", what: "the global size", size: maximum, change: "a larger global size" });
  else if (sizing !== undefined && diagonal !== null) {
    maximum = finenessMaximum(sizing.fineness, { size: diagonal });
    out.push({ item: "mesh", what: `the largest element fineness ${sizing.fineness} gives`, size: maximum, change: "a lower fineness" });
  }
  // Without the sizing set the engine's minimum is set from the local sizes alone (prep/sizing.py, legacy).
  if (sizing !== undefined && maximum !== null) {
    const custom = sizing.preset === "custom" && sizing.minSize != null ? lengthMetres(sizing.minSize) : null;
    let minimum: number;
    let what: string;
    let change: string;
    if (custom !== null) {
      minimum = custom;
      what = "the minimum size";
      change = "a larger minimum size";
    } else {
      // Fineness scales the minimum unless the maximum is entered, as in the engine.
      const factor = entered === null ? 2 ** (1 - (2 * sizing.fineness) / 10) : 1;
      minimum = (maximum / MIN_DIVISOR) * factor * (PRESET_MINIMUM[sizing.preset] ?? 1);
      const preset = sizing.preset === "custom" ? "the Custom preset's" : `the ${PRESET_NAMES[sizing.preset]} preset's`;
      what = `${preset} minimum size`;
      change = entered === null ? "a lower fineness, or the Custom preset with a larger minimum size" : "a larger global size, or the Custom preset with a larger minimum size";
    }
    minimum = Math.min(minimum, maximum);
    if (diagonal !== null) minimum = Math.max(minimum, diagonal * SIZE_FLOOR);
    if (minimum > 0) out.push({ item: "mesh", what, size: minimum, change });
  }
  for (const local of mesh.local ?? []) {
    const size = local.size === null ? null : lengthMetres(local.size);
    const placed = local.scope === "vertices" ? (local.points?.length ?? 0) > 0 : local.tags.length > 0;
    if (size === null || !(size > 0) || !placed) continue;
    out.push({ item: local.id, what: `the local size "${local.name}"`, size, change: "a larger local size" });
  }
  for (const region of mesh.regions ?? []) {
    const size = region.size === null ? null : lengthMetres(region.size);
    if (size === null || !(size > 0)) continue;
    out.push({ item: region.id, what: `the region "${region.name}"`, size, change: "a larger size in the region" });
  }
  const lengths = new Map((topology.edges ?? []).map((e) => [e.tag, e.length]));
  for (const divisions of mesh.divisions ?? []) {
    if (divisions.count === null || divisions.count < 1) continue;
    let shortest: { edge: number; size: number } | null = null;
    for (const tag of divisions.tags) {
      const length = lengths.get(tag);
      if (length === undefined || !(length > 0)) continue;
      const size = length / divisions.count;
      if (shortest === null || size < shortest.size) shortest = { edge: tag, size };
    }
    if (shortest === null) continue;
    out.push({ item: divisions.id, what: `the element length of the edge divisions "${divisions.name}"`, size: shortest.size, edge: shortest.edge, change: "fewer divisions" });
  }
  return out;
}

/** The sizes of the mesh's settings that are smaller than the model's tolerance, and that tolerance. */
export function sizesUnderTolerance(mesh: MeshSettings, topology: ToleranceTopology): { tolerance: number; sizes: AskedSize[] } | null {
  const tolerance = modelTolerance(topology);
  if (tolerance === null) return null;
  const sizes = askedSizes(mesh, topology).filter((s) => s.size < tolerance);
  return sizes.length === 0 ? null : { tolerance, sizes };
}

/** At most this many sizes are named in the Warning; the rest are counted. */
const NAMED = 5;

/** What the healing options can do instead, the same in every Warning ("it" or "they"). */
function heal(pronoun: "it is" | "they are"): string {
  return `or drop the small edges and faces ${pronoun} meant for with the healing options Fix small edges and Fix small faces (Check geometry, Re-import with options).`;
}

/** Why it matters, the same in every Warning (the geometry check's own note on the tolerance row). */
const WHY = "An element smaller than the tolerance may not mesh the face it lies on, so the mesh can fail there or not follow the face.";

/**
 * The Warning's words, or null where no size the mesh's settings ask for is smaller than the
 * model's tolerance (or the model stores none): each size and the tolerance with their values,
 * what may happen, and what to do. `length` writes a length given in metres.
 */
export function toleranceWarning(mesh: MeshSettings, topology: ToleranceTopology, length: (metres: number) => string): string | null {
  const found = sizesUnderTolerance(mesh, topology);
  if (found === null) return null;
  const { tolerance, sizes } = found;
  const tol = length(tolerance);
  const named = (s: AskedSize) => `${s.what}, ${length(s.size)}${s.edge === undefined ? "" : ` along edge ${s.edge}`}`;
  const [first] = sizes;
  if (sizes.length === 1 && first !== undefined) {
    const text = named(first);
    return (
      `${text.charAt(0).toUpperCase()}${text.slice(1)}, is smaller than the model's tolerance of ${tol}, the largest the model stores. ${WHY} ` +
      `Use ${tol} or more (${first.change}), ${heal("it is")}`
    );
  }
  const shown = sizes.slice(0, NAMED).map(named);
  const more = sizes.length - shown.length;
  const list = more > 0 ? `${shown.join("; ")}; and ${more} more` : `${shown.slice(0, -1).join("; ")}; and ${shown[shown.length - 1]}`;
  const changes = [...new Set(sizes.map((s) => s.change))];
  return (
    `${sizes.length} sizes this mesh asks for are smaller than the model's tolerance of ${tol}, the largest the model stores: ${list}. ${WHY} ` +
    `Use ${tol} or more for each (${changes.join("; ")}), ${heal("they are")}`
  );
}
