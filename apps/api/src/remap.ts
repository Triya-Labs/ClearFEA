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
// holds on each. Pure: no storage.

import {
  type Bond,
  type BondStatus,
  bondKey,
  type EntityMatch,
  type GapRefinement,
  type Load,
  type MappingItem,
  type MeshSettings,
  type PreparationMapping,
  type SimulationSpec,
  type Support,
  type Topology,
  withFingerprints,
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

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/**
 * Works out the report and the setup on the new preparation. `topology` is the new preparation's;
 * `choices` answers the ambiguous items (absent: none answered, each left out of the setup).
 */
export function remap(spec: SimulationSpec, mapping: PreparationMapping, topology: Topology, choices: Choices = new Map()): Remapped {
  const found = rows(mapping);
  const items: MappingItem[] = [];

  /** One reference: an item of the report, and the new tags it gives the setup. */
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
    const row = found[entity].get(tag);
    let resolved: Resolved =
      row === undefined
        ? UNMATCHED
        : { status: row.status, by: row.by, tags: [...row.tags], candidates: [...row.candidates] };
    // A field that holds one entity per reference (a gap's two faces) takes one piece: the user chooses it.
    if (single && resolved.status === "matched" && resolved.tags.length > 1) {
      resolved = { status: "ambiguous", by: null, tags: [], candidates: resolved.tags };
    }
    items.push({ key, kind, itemId, name, meshId, entity, tag, ...resolved });
    if (resolved.status === "matched") return resolved.tags;
    if (resolved.status === "ambiguous") {
      const choice = choices.get(key);
      return choice === undefined || choice === null ? [] : [choice];
    }
    return [];
  };

  const many = (kind: Kind, itemId: string, name: string, meshId: string | null, entity: "face" | "edge" | "body", tags: readonly number[]) => {
    const prefix = `${kind}:${meshId === null ? "" : `${meshId}/`}${itemId}:${entity}`;
    return unique(tags.flatMap((tag) => resolve(`${prefix}:${tag}`, kind, itemId, name, meshId, entity, tag)));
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

  const supports = spec.supports.map((support): Support => {
    const faces = many("support", support.id, support.name, null, "face", support.faces);
    if (!("edges" in support) || support.edges === undefined) return { ...support, faces };
    return { ...support, faces, edges: many("support", support.id, support.name, null, "edge", support.edges) } as Support;
  });

  const loads = spec.loads.map((load): Load => {
    if ("faces" in load) return { ...load, faces: many("load", load.id, load.name, null, "face", load.faces) };
    if ("bodies" in load) return { ...load, bodies: many("load", load.id, load.name, null, "body", load.bodies) };
    return load;
  });

  // Mesh controls: the named meshes, or the one mesh of a setup without them. The chosen mesh is
  // a copy of one of the named meshes, so it is written from the same copy.
  const remapMesh = (mesh: MeshSettings, report: boolean): MeshSettings => {
    const meshId = mesh.id ?? "mesh";
    const take = report
      ? many
      : (_kind: Kind, _id: string, _name: string, _mesh: string | null, entity: "face" | "edge" | "body", tags: readonly number[]) =>
          unique(tags.flatMap((tag) => (found[entity].get(tag)?.status === "matched" ? (found[entity].get(tag)?.tags ?? []) : [])));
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
              note: "A vertex is a point in space and stays where it is; meshing says if the model has no vertex there.",
            });
          });
        }
        return item;
      }
      const entity = item.scope === "faces" ? "face" : item.scope === "edges" ? "edge" : "body";
      return { ...item, tags: take("localSize", item.id, item.name, meshId, entity, item.tags) };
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
    return {
      ...mesh,
      ...(local !== undefined && { local }),
      ...(divisions !== undefined && { divisions }),
      ...(gaps !== undefined && { gaps }),
    };
  };
  const meshes = spec.meshes?.map((mesh) => remapMesh(mesh, true)) as SimulationSpec["meshes"];
  const chosen = spec.mesh.id === undefined ? undefined : meshes?.find((m) => m.id === spec.mesh.id);
  const mesh = chosen ?? (meshes === undefined ? remapMesh(spec.mesh, true) : remapMesh(spec.mesh, false));

  // Bonds: the new preparation's candidates, each with the review of the bond it came from. A bond
  // the user reviewed is an item; a candidate no reviewed bond became is detected, so it is tied
  // and the setup asks for its review.
  let bonds: Bond[] | undefined;
  if (spec.bonds !== undefined) {
    const image = (tag: number) => {
      const row = found.face.get(tag);
      return new Set(row?.status === "matched" ? row.tags : []);
    };
    const candidates = topology.bonds ?? [];
    const review = new Map<string, BondStatus[]>();
    for (const bond of spec.bonds) {
      const [a, b] = bond.faces;
      if (a === undefined || b === undefined) continue;
      const [onA, onB] = [image(a), image(b)];
      const became = candidates.filter(
        (c) => (onA.has(c.faces[0]) && onB.has(c.faces[1])) || (onB.has(c.faces[0]) && onA.has(c.faces[1])),
      );
      for (const c of became) {
        const key = bondKey(c.faces);
        review.set(key, [...(review.get(key) ?? []), bond.status]);
      }
      if (bond.status === "detected") continue;
      const tags = unique(became.flatMap((c) => [c.faces[0], c.faces[1]]));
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
        ...(became.length > 0 && { note: `Kept as ${bond.status} on ${became.length === 1 ? "the bond" : `${became.length} bonds`} between faces ${tags.join(", ")}.` }),
      });
    }
    bonds = candidates.map((c) => {
      const statuses = unique(review.get(bondKey(c.faces)) ?? []);
      const status: BondStatus = statuses.length === 1 && statuses[0] !== undefined ? statuses[0] : "detected";
      return { faces: [c.faces[0], c.faces[1]], status };
    });
  }

  const moved: SimulationSpec = {
    ...spec,
    bodies,
    supports,
    loads,
    mesh,
    ...(meshes !== undefined && { meshes }),
    ...(bonds !== undefined && { bonds }),
  };
  return { items, spec: withFingerprints(moved, topology) };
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
