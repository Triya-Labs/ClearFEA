// SPDX-License-Identifier: AGPL-3.0-or-later
// Hide, isolate and show (SPEC 3.5, 13.10; M19.11d, ADR-202). What is hidden is the viewer's
// alone (ADR-055 item 1): bodies hidden as wholes, and faces hidden on their own. It never
// reaches the setup, a mesh or a run, and it never changes a selection, which a setup item may
// own: a hidden body is meshed and solved as before. These rules say what each key leaves hidden,
// or why it leaves things as they were; the view is never left empty.

import type { SelectionFilter } from "../commands/selection";

/** What the rules read of the model: each face's bodies, each edge's faces and each vertex's edges. */
export type HidingModel = {
  bodies: readonly number[];
  faces: ReadonlyMap<number, { bodies: readonly number[] }>;
  edges: readonly { tag: number; faces: readonly number[] }[] | null;
  vertices: readonly { tag: number; edges: readonly number[] }[] | null;
};

/** What a key leaves hidden, or the reason it changed nothing. */
export type Hidden = { kind: "hidden"; tags: Set<number> } | { kind: "unchanged"; why: string };

/** The bodies of a selection: the bodies selected, or those the faces, edges or vertices belong to. */
export function bodiesOfSelection(filter: SelectionFilter, tags: ReadonlySet<number>, model: HidingModel): Set<number> {
  if (filter === "bodies") return new Set([...tags].filter((tag) => model.bodies.includes(tag)));
  let faces: number[] = [];
  if (filter === "faces") faces = [...tags];
  else {
    let edges = [...tags];
    if (filter === "vertices") edges = (model.vertices ?? []).filter((v) => tags.has(v.tag)).flatMap((v) => v.edges);
    const wanted = new Set(edges);
    faces = (model.edges ?? []).filter((edge) => wanted.has(edge.tag)).flatMap((edge) => edge.faces);
  }
  return new Set(faces.flatMap((face) => model.faces.get(face)?.bodies ?? []));
}

const NOTHING = "Select something first: hiding works on what is selected.";
const LAST_BODY = "The last bodies shown cannot all be hidden. Isolate (Ctrl+F9) shows only the ones you want.";
const LAST_FACE = "The faces shown cannot all be hidden. Show all (Shift+F8) brings hidden faces back.";

/** F9: hides these bodies too, unless that would hide every body. */
export function hideBodies(hidden: ReadonlySet<number>, bodies: ReadonlySet<number>, all: readonly number[]): Hidden {
  if (bodies.size === 0) return { kind: "unchanged", why: NOTHING };
  const next = new Set([...hidden, ...[...bodies].filter((tag) => all.includes(tag))]);
  if (all.every((tag) => next.has(tag))) return { kind: "unchanged", why: LAST_BODY };
  return next.size === hidden.size ? { kind: "unchanged", why: "Those bodies are hidden already." } : { kind: "hidden", tags: next };
}

/** Ctrl+F9: shows these bodies and hides every other. */
export function isolateBodies(hidden: ReadonlySet<number>, bodies: ReadonlySet<number>, all: readonly number[]): Hidden {
  const kept = all.filter((tag) => bodies.has(tag));
  if (kept.length === 0) return { kind: "unchanged", why: "Select something on the bodies to keep: isolate hides every other body." };
  const next = new Set(all.filter((tag) => !bodies.has(tag)));
  const same = next.size === hidden.size && [...next].every((tag) => hidden.has(tag));
  return same ? { kind: "unchanged", why: "Only those bodies are shown already." } : { kind: "hidden", tags: next };
}

/** F8: hides these faces too, unless that would hide every face shown. */
export function hideFaces(hidden: ReadonlySet<number>, faces: ReadonlySet<number>, shown: readonly number[]): Hidden {
  if (faces.size === 0) return { kind: "unchanged", why: NOTHING };
  const hiding = shown.filter((tag) => faces.has(tag));
  if (hiding.length === 0) return { kind: "unchanged", why: "Those faces are hidden already." };
  if (hiding.length === shown.length) return { kind: "unchanged", why: LAST_FACE };
  return { kind: "hidden", tags: new Set([...hidden, ...hiding]) };
}

/** Words for what is hidden, for the viewer's line about it; null when nothing is. */
export function hiddenText(bodies: number, faces: number): string | null {
  const parts = [
    bodies === 0 ? null : bodies === 1 ? "1 body" : `${bodies} bodies`,
    faces === 0 ? null : faces === 1 ? "1 face" : `${faces} faces`,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : `${parts.join(" and ")} hidden`;
}
