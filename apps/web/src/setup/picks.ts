// SPDX-License-Identifier: AGPL-3.0-or-later
// What a tool takes from the viewer (M22.21, ADR-400; every tool since M22.31, ADR-415): a pick
// belongs to the tool it was made for. The viewer's selection is also how the workbench shows
// things: opening a body, a support or a message selects its faces. A new support, load or mesh
// size takes only what the user picked by hand, and each pick once, so what one item was given is
// never the next one's. An open item that holds nothing yet takes each pick as it is made; one that
// holds something is changed with Pick. A panel whose picks wait for a button of its own (a Prepare
// step, a region's centre, a sweep's ends) keeps what is picked while it is open, and starts with
// what was picked by hand before it or what the user had the workbench show. These are the pure
// rules; `usePicks` keeps the picks beside the viewer's selection.

import { type AxisPoint, forceScope, itemTags, type Load, type SimulationSpec, selectionIdOf, type Support } from "@clearfea/spec";
import { useMemo, useRef } from "react";
import { fromSi } from "../units/convert";
import { controlOf, type MeshControl, updateControl } from "./meshControls";
import { sameSetup } from "./panelContract";

/** The entities a support, a load or a mesh size can take from the viewer. */
export type PickedEntity = "faces" | "edges" | "vertices";

/** What the user can pick by hand: those, and the bodies a Prepare step or a mesh method acts on. */
export type HandPicked = PickedEntity | "bodies";

/**
 * How a gesture in the viewer changed the selection, told beside the new selection: what the
 * gesture itself named (the face clicked, the faces in the box), where it is less than the whole
 * selection, and whether the picks are being measured (the Measure panel is open).
 */
export type PickGesture = { named?: Iterable<number>; measuring?: boolean };

/** What the user picked by hand of the selection shown, `shown` being that very selection. */
export type HandPicks = { shown: ReadonlySet<number>; tags: ReadonlySet<number> };

const inOrder = (tags: Iterable<number>) => [...tags].sort((a, b) => a - b);

/**
 * The picks by hand after a gesture: what it named and what was picked by hand before, as far as
 * the selection still holds them. A selection the workbench made since (a new set, whatever it
 * holds) has none. A gesture that names nothing in particular (select all, invert) names it all.
 */
export function picksAfter(
  before: HandPicks | null,
  shown: ReadonlySet<number>,
  next: ReadonlySet<number>,
  named: Iterable<number> = next,
): HandPicks {
  const byHand = new Set(named);
  if (before !== null && before.shown === shown) for (const tag of before.tags) byHand.add(tag);
  return { shown: next, tags: new Set([...next].filter((tag) => byHand.has(tag))) };
}

/** An item of the setup that can take picks: a support, a load, or an item of a mesh's Size and Method groups. */
export type Taker = Support | Load | MeshControl;

const idOf = (item: Taker): string => ("kind" in item ? item.item.id : item.id);

/** The entities the item takes, in the order its panel lists them; none for one that acts on bodies or on a place. */
export function pickedEntities(item: Taker): PickedEntity[] {
  if ("kind" in item) {
    if (item.kind === "local") return item.item.scope === "bodies" ? [] : [item.item.scope];
    if (item.kind === "divisions") return ["edges"];
    return item.kind === "gap" ? ["faces"] : [];
  }
  if (item.type === "force") return [forceScope(item)];
  if (item.type === "line") return ["edges"];
  if (item.type === "fixed" || item.type === "displacement") return ["faces", "edges"];
  return "faces" in item ? ["faces"] : [];
}

/** Whether the item is scoped by a saved selection, whose entities it follows. */
function followsSelection(item: Taker): boolean {
  if ("kind" in item) return item.kind === "local" && selectionIdOf(item.item) !== undefined;
  return selectionIdOf(item) !== undefined;
}

/** Whether the item takes picks and holds nothing yet: no face, edge or vertex, and no saved selection. */
export function holdsNothing(item: Taker): boolean {
  if (pickedEntities(item).length === 0 || followsSelection(item)) return false;
  const held = heldBy(item);
  return held.faces.length === 0 && held.edges.length === 0 && held.points.length === 0;
}

/**
 * Whether the item's panel has buttons that take what is selected while it is open: a region
 * centred on the selection, a sweep of one body given its end faces.
 */
export function waitsForButton(item: Taker): boolean {
  if (!("kind" in item)) return false;
  return item.kind === "region" || (item.kind === "method" && item.item.method === "swept" && item.item.tags.length === 1);
}

/** The support, load or mesh item of the setup with this id, or null. */
export function scopedItemOf(spec: SimulationSpec | null, id: string): Taker | null {
  if (spec === null) return null;
  return spec.supports.find((s) => s.id === id) ?? spec.loads.find((l) => l.id === id) ?? controlOf(spec, id) ?? null;
}

/** What an item holds of what the viewer picks: its faces and edges, and the points of a force's or a size's vertices. */
export type Held = { faces: readonly number[]; edges: readonly number[]; points: readonly AxisPoint[] };

export function heldBy(item: Taker): Held {
  if ("kind" in item) {
    if (item.kind === "divisions") return { faces: [], edges: item.item.tags, points: [] };
    if (item.kind === "gap") return { faces: item.item.faces, edges: [], points: [] };
    if (item.kind !== "local") return { faces: [], edges: [], points: [] };
    return { faces: itemTags(item.item, "faces"), edges: itemTags(item.item, "edges"), points: item.item.points ?? [] };
  }
  return {
    faces: itemTags(item, "faces"),
    edges: itemTags(item, "edges"),
    points: item.type === "force" ? (item.points ?? []) : [],
  };
}

/**
 * What the open item holds of an entity after a gesture: of what is selected now, what it held
 * (`own`) and what was picked by hand. A gap has two faces: it keeps those it has.
 */
export function takenOf(item: Taker, next: ReadonlySet<number>, byHand: ReadonlySet<number>, own: readonly number[]): number[] {
  const kept = [...next].filter((tag) => own.includes(tag));
  const added = inOrder([...next].filter((tag) => byHand.has(tag) && !own.includes(tag)));
  const all = [...kept, ...added];
  return inOrder("kind" in item && item.kind === "gap" ? all.slice(0, 2) : all);
}

/** The setup with these entities as the item's own, in ascending order; vertices are given as points. */
export function withPicks(spec: SimulationSpec, id: string, entity: PickedEntity, tags: Iterable<number>, points: readonly AxisPoint[]): SimulationSpec {
  const own = inOrder(tags);
  const item = scopedItemOf(spec, id);
  if (item === null) return spec;
  if (!("kind" in item)) {
    const change = entity === "vertices" ? { points: [...points] } : { [entity]: own };
    const changed = <T extends Support | Load>(one: T): T => (one.id === id ? { ...one, ...change } : one);
    return { ...spec, supports: spec.supports.map(changed), loads: spec.loads.map(changed) };
  }
  switch (item.kind) {
    case "local":
      return updateControl(spec, { kind: "local", item: { ...item.item, ...(entity === "vertices" ? { points: [...points] } : { tags: own }) } });
    case "divisions":
      return updateControl(spec, { kind: "divisions", item: { ...item.item, tags: own } });
    case "gap":
      return updateControl(spec, { kind: "gap", item: { ...item.item, faces: own.slice(0, 2) as typeof item.item.faces } });
    default:
      return spec;
  }
}

/** Where a vertex is, as the setup writes a point: in the given length unit, to six figures (M20.10f). */
export function vertexPoint(position: readonly number[], unit: string): AxisPoint {
  const inUnit = (metres = 0) => ({ value: Number(fromSi(metres, unit, "length").toPrecision(6)), unit });
  return { x: inUnit(position[0]), y: inUnit(position[1]), z: inUnit(position[2]) };
}

/** A vertex of the geometry: its tag and where it is, in metres. */
export type PlacedVertex = { tag: number; position: readonly number[] };

/** The vertices that stand at these points, as `vertexPoint` writes them in the same unit. */
export function verticesAt(points: readonly AxisPoint[], vertices: readonly PlacedVertex[], unit: string): number[] {
  return vertices.filter((v) => points.some((point) => sameSetup(point, vertexPoint(v.position, unit)))).map((v) => v.tag);
}

/** The viewer's selection of each entity that can be picked by hand. */
export type ShownSelection = Record<HandPicked, ReadonlySet<number>>;

const noPicks = (): Record<HandPicked, HandPicks | null> => ({ faces: null, edges: null, vertices: null, bodies: null });

/** The picks made by hand of the viewer's selection now shown, and what becomes of them. */
export function usePicks(shown: ShownSelection) {
  const picks = useRef(noPicks());
  // What the user had the workbench show (a body opened in the tree, a finding's Show, a saved
  // selection), which a panel whose picks wait for a button starts with, and nothing else takes.
  const pointedAt = useRef(noPicks());
  // The open item that held nothing when a pick went into it, until its scope is saved, discarded or left.
  const following = useRef<string | null>(null);
  const latest = useRef(shown);
  latest.current = shown;
  return useMemo(() => {
    const still = (held: HandPicks | null, entity: HandPicked): Iterable<number> =>
      held === null || held.shown !== latest.current[entity] ? [] : held.tags;
    return {
      /** Notes a gesture's change of the selection, and gives the picks of the entity made by hand so far. */
      picked(entity: HandPicked, next: ReadonlySet<number>, named?: Iterable<number>): ReadonlySet<number> {
        const before = latest.current[entity];
        pointedAt.current[entity] = picksAfter(pointedAt.current[entity], before, next, []);
        const after = picksAfter(picks.current[entity], before, next, named);
        picks.current[entity] = after;
        return after.tags;
      },
      /** The picks no tool has taken, which the next support, load or mesh size takes. */
      free(entity: HandPicked): number[] {
        return inOrder(still(picks.current[entity], entity));
      },
      /** The workbench selects these because the user asked to see them. */
      pointAt(entity: HandPicked, tags: ReadonlySet<number>): void {
        pointedAt.current[entity] = { shown: tags, tags };
      },
      /** What a panel whose picks wait for a button starts with: the free picks, and what the user had shown. */
      start(entity: HandPicked): number[] {
        return inOrder(new Set([...still(picks.current[entity], entity), ...still(pointedAt.current[entity], entity)]));
      },
      /** The picks made so far are a tool's, or let go: the next one does not take them. */
      used(): void {
        picks.current = noPicks();
        pointedAt.current = noPicks();
      },
      /** Whether the open item takes a pick as it is made: it holds nothing, or took its first pick this way. */
      goesInto(item: Taker): boolean {
        return holdsNothing(item) || (following.current === idOf(item) && !followsSelection(item));
      },
      /** The open item took a pick as it was made, and takes the next ones. */
      follow(item: Taker): void {
        following.current = idOf(item);
      },
      /** The open item's scope is settled: saved, discarded, or another item is open. */
      settled(): void {
        following.current = null;
      },
    };
  }, []);
}
