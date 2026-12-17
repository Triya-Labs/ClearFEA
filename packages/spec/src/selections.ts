// SPDX-License-Identifier: AGPL-3.0-or-later
// Saved selections (SPEC 3.3, 3.1, 2.1; M20.10d, ADR-231): named sets of bodies, faces or edges of
// the simulation's preparation, made by the user (manual) or from the CAD file's NS_ names
// (imported), and used as the scope of supports, loads and local mesh sizes. A selection of
// elements (SPEC 4.4, M20.9c, ADR-245) names one mesh's elements and scopes nothing: no item takes
// elements.
//
// An item scoped by a saved selection names it (its `selection`) and holds the selection's tags in
// its own faces, edges or bodies, whichever the selection holds: the deck, the mesh job and every
// other reader read the item's own tags as before, and never the selection. `withSelections`
// writes them again from the selections, so the web app calls it on every change and the API on
// every save; a changed selection changes every item scoped by it. Pure: no storage.

import type { LocalMeshSize, SavedSelection, SelectionEntity, SimulationSpec, Support, Load, Topology } from "./generated";

/** How a saved selection's entity is named in words. */
export const selectionNouns: Readonly<Record<SelectionEntity, { label: string; one: string; many: string }>> = {
  bodies: { label: "Bodies", one: "body", many: "bodies" },
  faces: { label: "Faces", one: "face", many: "faces" },
  edges: { label: "Edges", one: "edge", many: "edges" },
  elements: { label: "Elements", one: "element", many: "elements" },
};

/** An item that can be scoped by a saved selection. */
export type ScopedItem = Support | Load | LocalMeshSize;

/**
 * What a force acts on (M21.9, ADR-312): vertices when it has a list of points, edges when it has
 * a list of edges, else faces, as the panel set it, picked or not yet.
 */
export function forceScope(load: Extract<Load, { type: "force" }>): "faces" | "edges" | "vertices" {
  if (load.points !== undefined) return "vertices";
  if (load.edges !== undefined) return "edges";
  return "faces";
}

/** The saved selections of a setup: none in specs saved before M20.10d. */
export function savedSelections(spec: Pick<SimulationSpec, "selections">): readonly SavedSelection[] {
  return spec.selections ?? [];
}

/**
 * The entities an item takes, each with the field of the item that holds them: a support its faces
 * (and edges, for a fixed support or a prescribed displacement), a load on faces its faces, a line
 * load its edges (M21.3, ADR-296), a force what it acts on (faces or edges; none on vertices, M21.9,
 * ADR-312), heat generation its bodies, a local size its scope's (none for vertices, which are given
 * by where they are). Gravity, acceleration, a centrifugal load and a temperature change take none.
 */
export function scopesOf(item: ScopedItem): SelectionEntity[] {
  if ("scope" in item) return item.scope === "vertices" ? [] : [item.scope];
  if (item.type === "force") {
    const scope = forceScope(item);
    return scope === "vertices" ? [] : [scope];
  }
  const out: SelectionEntity[] = [];
  if ("faces" in item) out.push("faces");
  if (item.type === "fixed" || item.type === "displacement" || item.type === "line") out.push("edges");
  if ("bodies" in item) out.push("bodies");
  return out;
}

/** The item's own tags of an entity it takes. */
export function itemTags(item: ScopedItem, entity: SelectionEntity): readonly number[] {
  if ("scope" in item) return item.scope === entity ? item.tags : [];
  if (entity === "faces" && "faces" in item) return item.faces;
  if (entity === "edges" && (item.type === "fixed" || item.type === "displacement")) return item.edges ?? [];
  if (entity === "edges" && item.type === "line") return item.edges;
  if (entity === "edges" && item.type === "force") return item.edges ?? [];
  if (entity === "bodies" && "bodies" in item) return item.bodies;
  return [];
}

/** The item with these tags as its own of the entity (which it must take). */
function withTags<T extends ScopedItem>(item: T, entity: SelectionEntity, tags: number[]): T {
  if ("scope" in item) return { ...item, tags };
  return { ...item, [entity]: tags };
}

/** Whether the saved selection can scope the item: the item takes what the selection holds. */
export function selectionFits(item: ScopedItem, selection: Pick<SavedSelection, "entity">): boolean {
  return scopesOf(item).includes(selection.entity);
}

/** The id of the saved selection that scopes the item, if it names one. */
export function selectionIdOf(item: ScopedItem): string | undefined {
  return "selection" in item ? item.selection : undefined;
}

/** The saved selection an item is scoped by, or null when it is picked in the viewer or names none the setup has. */
export function scopingOf(spec: Pick<SimulationSpec, "selections">, item: ScopedItem): SavedSelection | null {
  const id = selectionIdOf(item);
  if (id === undefined) return null;
  return savedSelections(spec).find((s) => s.id === id) ?? null;
}

/** Every local size of the setup's meshes, the mesh a run uses among them. */
function locals(spec: SimulationSpec): LocalMeshSize[] {
  return [...(spec.mesh.local ?? []), ...(spec.meshes ?? []).flatMap((m) => m.local ?? [])];
}

/** The supports, loads and local sizes of the setup, once each by id. */
export function scopedItems(spec: SimulationSpec): ScopedItem[] {
  const seen = new Set<string>();
  return [...spec.supports, ...spec.loads, ...locals(spec)].filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/**
 * The setup with every item scoped by a saved selection holding its selection's tags (in order of
 * tag) as its own. An item that names a selection the setup does not have, or one of an entity it
 * does not take, is left as it is: checkSimulationSpec says what is wrong with it.
 */
export function withSelections(spec: SimulationSpec): SimulationSpec {
  const selections = savedSelections(spec);
  if (selections.length === 0) return spec;
  const byId = new Map(selections.map((s) => [s.id, s]));
  const apply = <T extends ScopedItem>(item: T): T => {
    const id = selectionIdOf(item);
    const selection = id === undefined ? undefined : byId.get(id);
    if (selection === undefined || !selectionFits(item, selection)) return item;
    const tags = [...selection.tags].sort((a, b) => a - b);
    const own = itemTags(item, selection.entity);
    if (own.length === tags.length && own.every((tag, k) => tag === tags[k])) return item;
    return withTags(item, selection.entity, tags);
  };
  const mesh = <M extends { local?: LocalMeshSize[] }>(m: M): M => (m.local === undefined ? m : { ...m, local: m.local.map(apply) });
  return {
    ...spec,
    supports: spec.supports.map(apply),
    loads: spec.loads.map(apply),
    mesh: mesh(spec.mesh),
    ...(spec.meshes !== undefined && { meshes: spec.meshes.map(mesh) as SimulationSpec["meshes"] }),
  };
}

/** The items scoped by a saved selection, each once. */
export function selectionUsers(spec: SimulationSpec, id: string): ScopedItem[] {
  return scopedItems(spec).filter((item) => selectionIdOf(item) === id);
}

/**
 * The setup without a saved selection: the items it scoped keep its tags as their own and are
 * picked in the viewer from now on, so deleting a selection changes no load.
 */
export function withoutSelection(spec: SimulationSpec, id: string): SimulationSpec {
  const unlink = <T extends ScopedItem>(item: T): T => {
    if (selectionIdOf(item) !== id) return item;
    const { selection: _, ...rest } = item as T & { selection?: string };
    return rest as T;
  };
  const mesh = <M extends { local?: LocalMeshSize[] }>(m: M): M => (m.local === undefined ? m : { ...m, local: m.local.map(unlink) });
  const remaining = savedSelections(spec).filter((s) => s.id !== id);
  const { selections: _, ...rest } = spec;
  return {
    ...rest,
    ...(remaining.length > 0 || spec.selections !== undefined ? { selections: remaining } : {}),
    supports: spec.supports.map(unlink),
    loads: spec.loads.map(unlink),
    mesh: mesh(spec.mesh),
    ...(spec.meshes !== undefined && { meshes: spec.meshes.map(mesh) as SimulationSpec["meshes"] }),
  };
}

/** A free id for a new saved selection: selection-1, selection-2 and so on, against every id of the setup. */
export function nextSelectionId(spec: SimulationSpec): string {
  const ids = new Set<string>([
    ...spec.materials.map((m) => m.id),
    ...scopedItems(spec).map((i) => i.id),
    ...(spec.coordinateSystems ?? []).map((c) => c.id),
    ...(spec.classificationLines ?? []).map((l) => l.id),
    ...(spec.meshes ?? []).flatMap((m) => (m.id === undefined ? [] : [m.id])),
    ...savedSelections(spec).map((s) => s.id),
  ]);
  let n = 1;
  while (ids.has(`selection-${n}`)) n += 1;
  return `selection-${n}`;
}

/** A saved selection's name from a CAD file's NS_ name: at most 100 characters, as the schema allows. */
export function cadName(name: string): string {
  return name.slice(0, 100);
}

/** What topology.json says of the CAD file's NS_ names (its namedSelections). */
export type NamedSelectionTopology = Pick<Topology, "namedSelections">;

/**
 * The CAD file's NS_ names that the setup has no imported saved selection of (by name and
 * entity), as new imported selections (SPEC 3.1), with ids free in the setup.
 */
export function cadSelections(spec: SimulationSpec, topology: NamedSelectionTopology): SavedSelection[] {
  const have = new Set(savedSelections(spec).filter((s) => s.origin === "imported").map((s) => `${s.entity}:${s.name}`));
  const out: SavedSelection[] = [];
  let next = spec;
  for (const named of topology.namedSelections ?? []) {
    // Compared by the name as stored, cut to 100 characters, so a long name is added once.
    const key = `${named.entity}:${cadName(named.name)}`;
    if (have.has(key)) continue;
    have.add(key);
    const selection: SavedSelection = {
      id: nextSelectionId(next),
      name: cadName(named.name),
      entity: named.entity,
      tags: [...new Set(named.tags)].sort((a, b) => a - b),
      origin: "imported",
    };
    out.push(selection);
    next = { ...next, selections: [...savedSelections(next), selection] };
  }
  return out;
}

/** The setup with the CAD file's NS_ names it has not yet as imported saved selections (SPEC 3.1). */
export function withCadSelections(spec: SimulationSpec, topology: NamedSelectionTopology): { spec: SimulationSpec; added: SavedSelection[] } {
  const added = cadSelections(spec, topology);
  if (added.length === 0) return { spec, added };
  return { spec: { ...spec, selections: [...savedSelections(spec), ...added] }, added };
}

/** What selectionProblems reads of a topology: the tags of its bodies, faces and edges. */
export interface SelectionTopology {
  bodies: readonly { tag: number }[];
  faces: readonly { tag: number }[];
  edges?: readonly { tag: number }[];
}

/**
 * What is wrong with the setup's saved selections and the items scoped by them, each with the id
 * of what it belongs to: a selection names an entity twice or one the preparation lacks (with a
 * topology), an item names a selection the setup does not have, or one of what it does not take.
 */
export function selectionProblems(spec: SimulationSpec, topology?: SelectionTopology): { item: string; message: string }[] {
  const problems: { item: string; message: string }[] = [];
  const known = topology && {
    bodies: new Set(topology.bodies.map((b) => b.tag)),
    faces: new Set(topology.faces.map((f) => f.tag)),
    edges: topology.edges === undefined ? null : new Set(topology.edges.map((e) => e.tag)),
  };
  const listed = (tags: readonly number[]) => (tags.length === 1 ? String(tags[0]) : `${tags.slice(0, -1).join(", ")} and ${tags.at(-1)}`);
  for (const selection of savedSelections(spec)) {
    const noun = selectionNouns[selection.entity];
    const repeated = [...new Set(selection.tags.filter((tag, k) => selection.tags.indexOf(tag) !== k))];
    if (repeated.length > 0) {
      problems.push({ item: selection.id, message: `Saved selection "${selection.name}" lists ${noun.one} ${listed(repeated)} more than once.` });
    }
    // Elements (M20.9c, ADR-245) are their mesh's, by index: the preparation has none to check.
    if (selection.entity === "elements") {
      if (selection.mesh === undefined) {
        problems.push({ item: selection.id, message: `Saved selection "${selection.name}" holds elements but names no mesh. Delete it and make it again.` });
      }
      continue;
    }
    const have = known?.[selection.entity];
    if (known !== undefined && have === null) {
      problems.push({
        item: selection.id,
        message: `Saved selection "${selection.name}" holds edges, but this geometry was imported before edges could be picked. Upload the STEP file again to hold its edges.`,
      });
    } else if (have) {
      const unknown = selection.tags.filter((tag) => !have.has(tag));
      if (unknown.length > 0) {
        problems.push({ item: selection.id, message: `Saved selection "${selection.name}" holds ${noun.one} ${listed(unknown)}, which the geometry does not have.` });
      }
    }
  }
  const byId = new Map(savedSelections(spec).map((s) => [s.id, s]));
  for (const item of scopedItems(spec)) {
    const id = selectionIdOf(item);
    if (id === undefined) continue;
    const selection = byId.get(id);
    if (selection === undefined) {
      problems.push({
        item: item.id,
        message: `"${item.name}" is scoped by saved selection "${id}", which the setup does not have. Pick another, or pick in the viewer.`,
      });
    } else if (!selectionFits(item, selection)) {
      problems.push({
        item: item.id,
        message: `"${item.name}" is scoped by saved selection "${selection.name}", which holds ${selectionNouns[selection.entity].many}: "${item.name}" takes ${scopesOf(item).map((e) => selectionNouns[e].many).join(" or ") || "none"}.`,
      });
    }
  }
  return problems;
}
