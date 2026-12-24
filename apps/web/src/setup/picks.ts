// SPDX-License-Identifier: AGPL-3.0-or-later
// What a support or a load takes from the viewer (M22.21, ADR-400). The viewer's selection is also
// how the workbench shows things: opening a body, a support or a message selects its faces. A new
// support or load takes only what the user picked by hand, and each pick once, so the faces of the
// support added before it are not the next load's. An open support or load that holds nothing yet
// takes each pick as it is made; one that holds something is changed with Pick. These are the pure
// rules; `usePicks` keeps the picks beside the viewer's selection.

import { type AxisPoint, forceScope, itemTags, type Load, type SimulationSpec, selectionIdOf, type Support } from "@clearfea/spec";
import { useMemo, useRef } from "react";
import { fromSi } from "../units/convert";
import { sameSetup } from "./panelContract";

/** The entities a support or a load can take from the viewer. */
export type PickedEntity = "faces" | "edges" | "vertices";

/**
 * How a gesture in the viewer changed the selection, told beside the new selection: what the
 * gesture itself named (the face clicked, the faces in the box), where it is less than the whole
 * selection, and whether the picks are being measured (the Measure panel is open).
 */
export type PickGesture = { named?: Iterable<number>; measuring?: boolean };

/** What the user picked by hand of the selection shown, `shown` being that very selection. */
export type HandPicks = { shown: ReadonlySet<number>; tags: ReadonlySet<number> };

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

/** The entities the support or load takes, in the order its panel lists them; none for one that acts on bodies. */
export function pickedEntities(item: Support | Load): PickedEntity[] {
  if (item.type === "force") return [forceScope(item)];
  if (item.type === "line") return ["edges"];
  if (item.type === "fixed" || item.type === "displacement") return ["faces", "edges"];
  return "faces" in item ? ["faces"] : [];
}

/** Whether the item takes picks and holds nothing yet: no face, edge or vertex, and no saved selection. */
export function holdsNothing(item: Support | Load): boolean {
  if (pickedEntities(item).length === 0 || selectionIdOf(item) !== undefined) return false;
  if (item.type === "force" && (item.points ?? []).length > 0) return false;
  return itemTags(item, "faces").length === 0 && itemTags(item, "edges").length === 0;
}

/** The support or load of the setup with this id, or null. */
export function scopedItemOf(spec: SimulationSpec | null, id: string): Support | Load | null {
  return spec?.supports.find((s) => s.id === id) ?? spec?.loads.find((l) => l.id === id) ?? null;
}

/** What an item holds of what the viewer picks: its faces and edges, and a force's vertices as points. */
export type Held = { faces: readonly number[]; edges: readonly number[]; points: readonly AxisPoint[] };

export function heldBy(item: Support | Load): Held {
  return {
    faces: itemTags(item, "faces"),
    edges: itemTags(item, "edges"),
    points: item.type === "force" ? (item.points ?? []) : [],
  };
}

/** The setup with these entities as the item's own, in ascending order; vertices are given as points. */
export function withPicks(spec: SimulationSpec, id: string, entity: PickedEntity, tags: Iterable<number>, points: readonly AxisPoint[]): SimulationSpec {
  const change = entity === "vertices" ? { points: [...points] } : { [entity]: [...tags].sort((a, b) => a - b) };
  const changed = <T extends Support | Load>(item: T): T => (item.id === id ? { ...item, ...change } : item);
  return { ...spec, supports: spec.supports.map(changed), loads: spec.loads.map(changed) };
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

/** The viewer's selection of each entity a support or a load can take. */
export type ShownSelection = Record<PickedEntity, ReadonlySet<number>>;

/** The picks made by hand of the viewer's selection now shown, and what becomes of them. */
export function usePicks(shown: ShownSelection) {
  const picks = useRef<Record<PickedEntity, HandPicks | null>>({ faces: null, edges: null, vertices: null });
  // The open item that held nothing when a pick went into it, until its scope is saved, discarded or left.
  const following = useRef<string | null>(null);
  const latest = useRef(shown);
  latest.current = shown;
  return useMemo(
    () => ({
      /** Notes a gesture's change of the selection, and gives the picks of the entity made by hand so far. */
      picked(entity: PickedEntity, next: ReadonlySet<number>, named?: Iterable<number>): ReadonlySet<number> {
        const after = picksAfter(picks.current[entity], latest.current[entity], next, named);
        picks.current[entity] = after;
        return after.tags;
      },
      /** The picks no support or load has taken, which the next one added takes. */
      free(entity: PickedEntity): number[] {
        const held = picks.current[entity];
        return held === null || held.shown !== latest.current[entity] ? [] : [...held.tags].sort((a, b) => a - b);
      },
      /** The picks made so far are an item's, or let go: the next item added does not take them. */
      used(): void {
        picks.current = { faces: null, edges: null, vertices: null };
      },
      /** Whether the open item takes a pick as it is made: it holds nothing, or took its first pick this way. */
      goesInto(item: Support | Load): boolean {
        return holdsNothing(item) || (following.current === item.id && selectionIdOf(item) === undefined);
      },
      /** The open item took a pick as it was made, and takes the next ones. */
      follow(item: Support | Load): void {
        following.current = item.id;
      },
      /** The open item's scope is settled: saved, discarded, or another item is open. */
      settled(): void {
        following.current = null;
      },
    }),
    [],
  );
}
