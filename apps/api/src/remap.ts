// SPDX-License-Identifier: AGPL-3.0-or-later
// A simulation's setup re-mapped onto a newer preparation of its geometry (SPEC 3.4 rules 1 to 4
// and 6, 3.8 rule 6; M20.3d, ADR-228). The matcher (worker/clearfea_worker/prep/remapping.py)
// has found where every body, face and edge of the preparation the simulation is on is in the new
// one; this reads the setup against that mapping. Every reference an assignment makes is an item
// of the report: matched (its tags in the new preparation: one entity, or every piece it was cut
// into), ambiguous (the user chooses one of its candidates, or leaves it out) or unmatched (it is
// left out, and its assignment misses it). Accepting the report writes the setup with the new
// tags; the simulation then moves (routes/mappings.ts).
//
// A load or support on a face that was cut into pieces is put on every piece: each is given as
// an amount per area (pressure, flux, a convection or radiation, a foundation's stiffness) or as
// a total spread over all its faces by area (a force, a remote load), so the pieces carry the
// same load as the face did. A body cut into pieces gives each its material; a mesh control on it
// holds on each. The other way round an assignment could grow or shrink without a word, so it asks
// instead: a reference joined with entities its assignment does not name is ambiguous (on the
// joined face a pressure would cover more), and while an assignment keeps some of its references,
// each one lost is ambiguous with nothing to choose but leaving it out (a force on what is left
// would carry its whole total). A saved selection (M20.10d, ADR-231) is an item as an assignment
// is, and an item it scopes follows it. Across a scale step (M20.55, ADR-311) the setup's places
// and sizes on the model are scaled with it and what cannot be scaled safely is kept and recorded
// (`scaleSetup`, packages/spec/src/scaledSetup.ts). Pure: no storage.

import {
  type Bond,
  type BodyMeshMethod,
  type BondStatus,
  bondKey,
  type EntityMatch,
  type GapRefinement,
  type KeptValue,
  type Load,
  type MappingItem,
  type MeshSettings,
  type PreparationMapping,
  type SavedSelection,
  type ScaledValue,
  type ScopedItem,
  type SelectionEntity,
  scaleSetup,
  scopingOf,
  selectionFits,
  type SimulationSpec,
  type Support,
  type Topology,
  withFingerprints,
  withSelections,
} from "@clearfea/spec";

type Entity = MappingItem["entity"];
type Kind = MappingItem["kind"];

/** The new preparation's tags for one reference, as the report says or the user chose. */
interface Resolved {
  status: MappingItem["status"];
  by: MappingItem["by"];
  tags: number[];
  candidates: number[];
}

const UNMATCHED: Resolved = { status: "unmatched", by: null, tags: [], candidates: [] };

/** The report's items and the setup on the new preparation, which leaves out every ambiguous reference not chosen. */
export interface Remapped {
  items: MappingItem[];
  spec: SimulationSpec;
  /** The places and sizes scaled with the model, as they were and become (none without a scale). */
  scaled: ScaledValue[];
  /** The values kept as typed across the scale, which a run asks to be acknowledged. */
  kept: KeptValue[];
}

/** An answer to every ambiguous item, by its key: one of its candidates, or null to leave it out. */
export type Choices = ReadonlyMap<string, number | null>;

const LISTS = { body: "bodies", face: "faces", edge: "edges" } as const;

function rows(mapping: PreparationMapping): Record<"body" | "face" | "edge", Map<number, EntityMatch>> {
  return {
    body: new Map(mapping.bodies.map((r) => [r.tag, r])),
    face: new Map(mapping.faces.map((r) => [r.tag, r])),
    edge: new Map(mapping.edges.map((r) => [r.tag, r])),
  };
}

/** For each entity of the new preparation that several were joined into, the tags of those several. */
function mergedSources(mapping: PreparationMapping): Record<"body" | "face" | "edge", Map<number, number[]>> {
  const of = (list: readonly EntityMatch[]) => {
    const out = new Map<number, number[]>();
    for (const row of list) {
      const whole = row.tags[0];
      if (row.status !== "matched" || row.by !== "merged" || whole === undefined) continue;
      out.set(whole, [...(out.get(whole) ?? []), row.tag]);
    }
    return out;
  };
  return { body: of(mapping.bodies), face: of(mapping.faces), edge: of(mapping.edges) };
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/**
 * Works out the report and the setup on the new preparation. `topology` is the new preparation's;
 * `choices` answers the ambiguous items (absent: none answered, each left out of the setup);
 * `scale` is the factor the new preparation's model is of the old one's (its scale steps' product
 * over the old one's, `recipeScale`), 1 when neither scales it or both alike.
 */
export function remap(
  spec: SimulationSpec,
  mapping: PreparationMapping,
  topology: Topology,
  choices: Choices = new Map(),
  scale = 1,
): Remapped {
  const found = rows(mapping);
  const joined = mergedSources(mapping);
  const items: MappingItem[] = [];

  /** What the mapping says of one reference. */
  const lookup = (entity: Exclude<Entity, "vertex">, tag: number): Resolved => {
    const row = found[entity].get(tag);
    return row === undefined
      ? UNMATCHED
      : { status: row.status, by: row.by, tags: [...row.tags], candidates: [...row.candidates] };
  };

  /** One reference as an item of the report, and the new tags it gives the setup. */
  const record = (
    key: string,
    kind: Kind,
    itemId: string,
    name: string,
    meshId: string | null,
    entity: Exclude<Entity, "vertex">,
    tag: number,
    resolved: Resolved,
    note?: string,
  ): number[] => {
    items.push({ key, kind, itemId, name, meshId, entity, tag, ...resolved, ...(note !== undefined && { note }) });
    if (resolved.status === "matched") return resolved.tags;
    if (resolved.status === "ambiguous") {
      const choice = choices.get(key);
      return choice === undefined || choice === null ? [] : [choice];
    }
    return [];
  };

  /** One reference on its own (a body's material, a gap's face). */
  const resolve = (
    key: string,
    kind: Kind,
    itemId: string,
    name: string,
    meshId: string | null,
    entity: Exclude<Entity, "vertex">,
    tag: number,
    single = false,
  ): number[] => {
    let resolved = lookup(entity, tag);
    // A field that holds one entity per reference (a gap's two faces) takes one piece: the user chooses it.
    if (single && resolved.status === "matched" && resolved.tags.length > 1) {
      resolved = { status: "ambiguous", by: null, tags: [], candidates: resolved.tags };
    }
    return record(key, kind, itemId, name, meshId, entity, tag, resolved);
  };

  /**
   * Every reference of one assignment. Two rules hold its total where the matcher alone would
   * change it without a word (SPEC 3.4 rule 3):
   * - a reference joined with others into one entity is ambiguous unless the assignment names every
   *   entity joined: put on the joined one, a pressure or a support would cover more than it did;
   * - while the assignment keeps any of its references, each one lost is ambiguous with nothing to
   *   choose: left out without a click, a force on what is left would carry the whole total.
   * An assignment that keeps none of its references is left without them: missing input.
   */
  const many = (kind: Kind, itemId: string, name: string, meshId: string | null, entity: "face" | "edge" | "body", tags: readonly number[]) => {
    const prefix = `${kind}:${meshId === null ? "" : `${meshId}/`}${itemId}:${entity}`;
    const named = new Set(tags);
    const found = tags.map((tag) => {
      const resolved = lookup(entity, tag);
      if (resolved.status === "matched" && resolved.by === "merged") {
        const whole = resolved.tags[0] ?? 0;
        const others = (joined[entity].get(whole) ?? []).filter((t) => !named.has(t));
        if (others.length > 0) {
          return {
            tag,
            resolved: { status: "ambiguous", by: null, tags: [], candidates: [whole] } satisfies Resolved,
            note: `Joined into ${entity} ${whole} with ${others.length === 1 ? `${entity} ${others[0]}` : `${LISTS[entity]} ${others.join(", ")}`}, which this does not name: on ${entity} ${whole} it would cover more than it did. Choose ${entity} ${whole} to put it there, or leave it out.`,
          };
        }
      }
      return { tag, resolved, note: undefined };
    });
    const keeps = found.some((f) => f.resolved.status !== "unmatched");
    return unique(
      found.flatMap(({ tag, resolved, note }) => {
        if (keeps && resolved.status === "unmatched") {
          const lost: Resolved = { status: "ambiguous", by: null, tags: [], candidates: [] };
          const lostOne = `${entity === "body" ? "Body" : entity === "face" ? "Face" : "Edge"} ${tag} is not in the new preparation`;
          // A saved selection carries nothing itself: the items it scopes would keep the rest of it (M20.10b).
          const words =
            kind === "selection"
              ? `${lostOne}, and the rest of this selection keeps its ${LISTS[entity]}: what it scopes would cover the rest only. Leave it out to confirm, or change the selection after accepting.`
              : `${lostOne}, and the rest of this keeps its ${LISTS[entity]}: what it carried would move onto them. Leave it out to confirm, or change the assignment after accepting.`;
          return record(`${prefix}:${tag}`, kind, itemId, name, meshId, entity, tag, lost, words);
        }
        return record(`${prefix}:${tag}`, kind, itemId, name, meshId, entity, tag, resolved, note);
      }),
    );
  };

  // Bodies: each body of the new preparation once, with the material, name and colour of the
  // bodies that became it.
  const origins = new Map<number, SimulationSpec["bodies"]>();
  for (const body of spec.bodies) {
    const name = body.name ?? `Body ${body.tag}`;
    for (const tag of resolve(`body:${body.tag}`, "body", String(body.tag), name, null, "body", body.tag)) {
      origins.set(tag, [...(origins.get(tag) ?? []), body]);
    }
  }
  const bodies = topology.bodies.map((b): SimulationSpec["bodies"][number] => {
    const from = origins.get(b.tag) ?? [];
    const materials = unique(from.map((o) => o.material ?? "")).filter((m) => m !== "");
    const same = <T>(values: (T | undefined)[]) => (values.length > 0 && values.every((v) => v === values[0]) ? values[0] : undefined);
    const material = from.length > 0 && materials.length === 1 && from.every((o) => o.material !== null) ? materials[0] : null;
    const name = same(from.map((o) => o.name));
    const colour = same(from.map((o) => o.colour));
    if (from.length > 1 && material === null && materials.length > 1) {
      for (const item of items) {
        if (item.kind === "body" && item.tags.includes(b.tag)) {
          item.note = `Joined with bodies of other materials into body ${b.tag}, which has no material until one is chosen.`;
        }
      }
    }
    return { tag: b.tag, material: material ?? null, ...(name !== undefined && { name }), ...(colour !== undefined && { colour }) };
  });

  // Saved selections (M20.10d, ADR-231): each is an item of the report, under the rules of an
  // assignment. An item scoped by one takes the selection's new tags for what the selection holds,
  // and is not reported on its own, so that one click answers both.
  const ENTITY = { bodies: "body", faces: "face", edges: "edge" } as const;
  // A selection of elements (M20.9c, ADR-245) names its own mesh's elements: it goes as it is.
  const selections = spec.selections?.map(
    (selection): SavedSelection =>
      selection.entity === "elements"
        ? selection
        : {
            ...selection,
            tags: many("selection", selection.id, selection.name, null, ENTITY[selection.entity], selection.tags),
          },
  );
  const movedSelections = new Map((selections ?? []).map((s) => [s.id, s]));
  /** The new tags of what a saved selection scopes in the item, or null where the item is picked in the viewer. */
  const scoped = (item: ScopedItem, entity: SelectionEntity): number[] | null => {
    const selection = scopingOf(spec, item);
    if (selection === null || selection.entity !== entity || !selectionFits(item, selection)) return null;
    return [...(movedSelections.get(selection.id)?.tags ?? [])];
  };

  const supports = spec.supports.map((support): Support => {
    const faces = scoped(support, "faces") ?? many("support", support.id, support.name, null, "face", support.faces);
    if (!("edges" in support) || support.edges === undefined) return { ...support, faces };
    const edges = scoped(support, "edges") ?? many("support", support.id, support.name, null, "edge", support.edges);
    return { ...support, faces, edges } as Support;
  });

  const loads = spec.loads.map((load): Load => {
    // A force on edges (M21.9, ADR-312) has its edges mapped; one on vertices names points in
    // space, which stay where they are.
    if (load.type === "force" && load.edges !== undefined) {
      return { ...load, edges: scoped(load, "edges") ?? many("load", load.id, load.name, null, "edge", load.edges) };
    }
    if ("faces" in load) return { ...load, faces: scoped(load, "faces") ?? many("load", load.id, load.name, null, "face", load.faces) };
    if ("bodies" in load) return { ...load, bodies: scoped(load, "bodies") ?? many("load", load.id, load.name, null, "body", load.bodies) };
    // A line load's edges (M21.3, ADR-296).
    if ("edges" in load) return { ...load, edges: scoped(load, "edges") ?? many("load", load.id, load.name, null, "edge", load.edges) };
    return load;
  });

  // Mesh controls: the named meshes, or the one mesh of a setup without them. The chosen mesh is
  // a copy of one of the named meshes, so it is written from the same copy.
  const remapMesh = (mesh: MeshSettings, report: boolean): MeshSettings => {
    const meshId = mesh.id ?? "mesh";
    const quiet = (_kind: Kind, _id: string, _name: string, _mesh: string | null, entity: "face" | "edge" | "body", tags: readonly number[]) =>
      unique(
        tags.flatMap((tag) => {
          const resolved = lookup(entity, tag);
          if (resolved.status !== "matched") return [];
          // Joined with entities this does not name: left out, as it would cover more.
          const whole = resolved.tags[0] ?? 0;
          if (resolved.by === "merged" && (joined[entity].get(whole) ?? []).some((t) => !tags.includes(t))) return [];
          return resolved.tags;
        }),
      );
    const take = report ? many : quiet;
    const local = mesh.local?.map((item) => {
      if (item.scope === "vertices") {
        if (report) {
          (item.points ?? []).forEach((_, index) => {
            items.push({
              key: `localSize:${meshId}/${item.id}:vertex:${index}`,
              kind: "localSize",
              itemId: item.id,
              name: item.name,
              meshId,
              entity: "vertex",
              tag: null,
              status: "matched",
              by: "position",
              tags: [],
              candidates: [],
              note: "A vertex is a point in space, not a reference: it keeps its place on the model, scaled with it where the new preparation scales the model; meshing says if the model has no vertex there.",
            });
          });
        }
        return item;
      }
      const entity = item.scope === "faces" ? "face" : item.scope === "edges" ? "edge" : "body";
      return { ...item, tags: scoped(item, item.scope) ?? take("localSize", item.id, item.name, meshId, entity, item.tags) };
    });
    const divisions = mesh.divisions?.map((item) => ({ ...item, tags: take("divisions", item.id, item.name, meshId, "edge", item.tags) }));
    const gaps = mesh.gaps?.map((item) => {
      const faces = item.faces.flatMap((tag) =>
        report
          ? resolve(`gap:${meshId}/${item.id}:face:${tag}`, "gap", item.id, item.name, meshId, "face", tag, true)
          : (found.face.get(tag)?.status === "matched" && found.face.get(tag)?.tags.length === 1 ? (found.face.get(tag)?.tags ?? []) : []),
      );
      // Two faces joined into one leave a gap of one face, which the user picks again.
      return { ...item, faces: unique(faces).slice(0, 2) as GapRefinement["faces"] };
    });
    // A method per body (M20.8a; M20.10f, ADR-237) follows its bodies as the matcher found them, so a
    // tag that names another body in the new preparation never moves the choice there: a body cut
    // into pieces gives each the method, one joined with bodies the method does not name or lost
    // is left out (the setup then asks for its bodies when none is left). A picked source or target
    // face is kept where it is one face of a method on one body, and otherwise given back to the
    // sweep analysis, whose choice the mesh's body rows report. Not yet items of the report: that
    // needs a kind of its own in the shared schema.
    const bodyMethods = mesh.bodyMethods?.map((item): BodyMeshMethod => {
      const tags = quiet("body", item.id, item.name, meshId, "body", item.tags);
      const end = (face: number | null | undefined): number | null => {
        if (face == null || tags.length !== 1) return null;
        const resolved = lookup("face", face);
        return resolved.status === "matched" && resolved.tags.length === 1 ? (resolved.tags[0] ?? null) : null;
      };
      const { source, target, ...rest } = item;
      return {
        ...rest,
        tags,
        ...(source === undefined ? {} : { source: end(source) }),
        ...(target === undefined ? {} : { target: end(target) }),
      };
    });
    return {
      ...mesh,
      ...(local !== undefined && { local }),
      ...(divisions !== undefined && { divisions }),
      ...(gaps !== undefined && { gaps }),
      ...(bodyMethods !== undefined && { bodyMethods }),
    };
  };
  const meshes = spec.meshes?.map((mesh) => remapMesh(mesh, true)) as SimulationSpec["meshes"];
  const chosen = spec.mesh.id === undefined ? undefined : meshes?.find((m) => m.id === spec.mesh.id);
  const mesh = chosen ?? (meshes === undefined ? remapMesh(spec.mesh, true) : remapMesh(spec.mesh, false));

  // Bonds: the new preparation's candidates, each with the review of the bond it came from. A bond
  // the user reviewed is an item; a candidate no reviewed bond became is detected, so it is tied
  // and the setup asks for its review. A side the user chose (Bond.slave, M20.27) goes with it: the
  // candidate's face that the chosen face became follows, unless the bonds that became one
  // candidate disagree, which leaves it to the finer-side rule again; a bond with a chosen side is
  // an item too.
  let bonds: Bond[] | undefined;
  if (spec.bonds !== undefined) {
    const image = (tag: number) => {
      const row = found.face.get(tag);
      return new Set(row?.status === "matched" ? row.tags : []);
    };
    const candidates = topology.bonds ?? [];
    const review = new Map<string, BondStatus[]>();
    // For each candidate, the face each bond it came from has follow: null where that bond leaves it to the rule.
    const sides = new Map<string, (number | null)[]>();
    for (const bond of spec.bonds) {
      const [a, b] = bond.faces;
      if (a === undefined || b === undefined) continue;
      const [onA, onB] = [image(a), image(b)];
      const became = candidates.filter(
        (c) => (onA.has(c.faces[0]) && onB.has(c.faces[1])) || (onB.has(c.faces[0]) && onA.has(c.faces[1])),
      );
      const onSlave = bond.slave === a ? onA : bond.slave === b ? onB : null;
      for (const c of became) {
        const key = bondKey(c.faces);
        review.set(key, [...(review.get(key) ?? []), bond.status]);
        const follows = onSlave === null ? null : (c.faces.find((face) => onSlave.has(face)) ?? null);
        sides.set(key, [...(sides.get(key) ?? []), follows]);
      }
      if (bond.status === "detected" && onSlave === null) continue;
      const tags = unique(became.flatMap((c) => [c.faces[0], c.faces[1]]));
      const follows = unique(became.flatMap((c) => c.faces.filter((face) => onSlave?.has(face) === true)));
      const side = follows.length === 0 ? "" : `, ${follows.length === 1 ? "face" : "faces"} ${follows.join(", ")} following by your choice,`;
      items.push({
        key: `bond:${bondKey(bond.faces)}`,
        kind: "bond",
        itemId: bondKey(bond.faces),
        name: `Bond between faces ${a} and ${b}`,
        meshId: null,
        entity: "face",
        tag: a,
        status: became.length > 0 ? "matched" : "unmatched",
        by: became.length > 0 ? "fingerprint" : null,
        tags,
        candidates: [],
        ...(became.length > 0 && { note: `Kept as ${bond.status}${side} on ${became.length === 1 ? "the bond" : `${became.length} bonds`} between faces ${tags.join(", ")}.` }),
      });
    }
    bonds = candidates.map((c) => {
      const statuses = unique(review.get(bondKey(c.faces)) ?? []);
      const status: BondStatus = statuses.length === 1 && statuses[0] !== undefined ? statuses[0] : "detected";
      const chosen = unique(sides.get(bondKey(c.faces)) ?? []);
      const slave = chosen.length === 1 && chosen[0] !== null ? chosen[0] : undefined;
      return { faces: [c.faces[0], c.faces[1]], status, ...(slave !== undefined && { slave }) };
    });
  }

  // Bonds Re-detect found (M20.13a) name the old preparation's faces: the setup takes the new
  // preparation's candidates, at its own tolerance, and is re-detected again if the user wants.
  const { bondDetection: _found, ...kept } = spec;
  const moved: SimulationSpec = {
    ...kept,
    bodies,
    supports,
    loads,
    mesh,
    ...(meshes !== undefined && { meshes }),
    ...(bonds !== undefined && { bonds }),
    ...(selections !== undefined && { selections }),
  };
  const carried = scaleSetup(moved, scale);
  return { items, spec: withFingerprints(withSelections(carried.spec), topology), scaled: carried.scaled, kept: carried.kept };
}

/** The report's items by status. */
export function countItems(items: readonly MappingItem[]): { matched: number; ambiguous: number; unmatched: number } {
  const counts = { matched: 0, ambiguous: 0, unmatched: 0 };
  for (const item of items) counts[item.status] += 1;
  return counts;
}

/**
 * Why the choices cannot be applied to these items, or null when they can: every ambiguous item
 * needs one (SPEC 3.4 rule 3: it is never moved without a click), no other item takes one, and a
 * chosen tag must be one of the item's candidates.
 */
export function choiceProblem(items: readonly MappingItem[], choices: Choices): string | null {
  const byKey = new Map(items.map((item) => [item.key, item]));
  for (const [key, tag] of choices) {
    const item = byKey.get(key);
    if (item === undefined) return `The report has no item "${key}".`;
    if (item.status !== "ambiguous") return `"${item.name}" (${key}) was not ambiguous, so it takes no choice.`;
    if (tag !== null && !item.candidates.includes(tag)) {
      return `${tag} is not one of the ${LISTS[item.entity as "body" | "face" | "edge"] ?? "entities"} that fit "${item.name}" (${key}): choose one of ${item.candidates.join(", ")}, or null to leave it out.`;
    }
  }
  const open = items.filter((item) => item.status === "ambiguous" && !choices.has(item.key));
  if (open.length > 0) {
    return `Choose for every ambiguous item before accepting: ${open.map((item) => `"${item.name}" (${item.key})`).join(", ")}. Each takes one of its candidates, or null to leave it out.`;
  }
  return null;
}
