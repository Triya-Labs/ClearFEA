// SPDX-License-Identifier: AGPL-3.0-or-later
// The bond review list's facts (SPEC 7.1 UX items 1 to 3; M20.13b, ADR-250), pure: each pair's
// bodies, area and gap or penetration, as the preparation's import or the setup's Re-detect found
// them (M20.13a, ADR-249); what the last run tied of each bond, which side followed and how many
// of its nodes stayed unmatched; the face that followed in two bonds; the summary the Connections
// node shows; and what a Re-detect changed in the list. Since M20.27 (ADR-255) a pair may name the
// face that follows (Swap sides): which face a row says follows, what a swap makes of it, and the
// rows whose chosen face follows in another bond too, which is an Error before the run.

import {
  type Bond,
  type BondNodes,
  type BondStatus,
  bondIsTied,
  bondKey,
  chosenTwice,
  lengthMetres,
  type RunView,
  type SimulationSpec,
  specBonds,
  type Topology,
} from "@clearfea/spec";

/** A detection tolerance must stay under this share of the model's size (ADR-249 item 2). */
export const DETECTION_LIMIT = 0.01;

/** One row of the review list. Lengths in metres, areas in square metres. */
export type BondRow = {
  key: string;
  faces: [number, number];
  /** The body of each face, in the order of faces; null when neither list names the pair. */
  bodies: [number, number] | null;
  status: BondStatus;
  area: number | null;
  /** Largest stand-off between the faces; null when not known. */
  gap: number | null;
  /** Largest penetration; null when the pair was found before penetrations were measured. */
  overlap: number | null;
  /** The face the user chose to follow the other (Swap sides, M20.27); null while the finer-side rule decides. */
  slave: number | null;
};

/**
 * The rows of the review list, in the setup's order: after a Re-detect the setup's own pairs with
 * their facts (the bodies from the faces' own), otherwise the preparation's candidates
 * (topology.json) with the user's review of each.
 */
export function bondRows(spec: SimulationSpec, topology: Topology): BondRow[] {
  const redetected = spec.bondDetection?.redetected === true;
  const candidates = new Map((topology.bonds ?? []).map((b) => [bondKey(b.faces), b]));
  const bodyOf = new Map(topology.faces.map((f) => [f.tag, f.bodies?.[0]]));
  return specBonds(spec, topology).map((bond: Bond): BondRow => {
    const key = bondKey(bond.faces);
    const faces: [number, number] = [bond.faces[0] as number, bond.faces[1] as number];
    if (redetected) {
      const [a, b] = [bodyOf.get(faces[0]), bodyOf.get(faces[1])];
      return {
        key,
        faces,
        bodies: a === undefined || b === undefined ? null : [a, b],
        status: bond.status,
        area: bond.area ?? null,
        gap: bond.gap ?? null,
        overlap: bond.overlap ?? null,
        slave: bond.slave ?? null,
      };
    }
    const candidate = candidates.get(key);
    const facesFirst = candidate !== undefined && candidate.faces[0] === faces[0];
    return {
      key,
      faces,
      bodies:
        candidate === undefined
          ? null
          : facesFirst
            ? [candidate.bodies[0], candidate.bodies[1]]
            : [candidate.bodies[1], candidate.bodies[0]],
      status: bond.status,
      area: candidate?.area ?? null,
      gap: candidate?.gap ?? null,
      overlap: candidate?.overlap ?? null,
      slave: bond.slave ?? null,
    };
  });
}

/**
 * How far apart the two faces are, in words: "touching", "a gap of 0.05 mm", "a penetration of
 * 0.02 mm", both where the faces cross, or "up to 0.01 mm apart" for a pair found before
 * penetrations were measured. Empty when nothing is known.
 */
export function separationText(row: Pick<BondRow, "gap" | "overlap">, length: (metres: number) => string): string {
  const { gap, overlap } = row;
  if (gap === null) return "";
  if (overlap === null) return gap > 0 ? `up to ${length(gap)} apart` : "touching";
  const parts = [...(gap > 0 ? [`a gap of ${length(gap)}`] : []), ...(overlap > 0 ? [`a penetration of ${length(overlap)}`] : [])];
  return parts.length === 0 ? "touching" : parts.join(" and ");
}

/** The detection tolerance the setup's bonds were found at, in metres: its Re-detect's, else the preparation's. */
export function detectionTolerance(spec: SimulationSpec, topology: Topology): number | null {
  if (spec.bondDetection?.redetected === true) return lengthMetres(spec.bondDetection.tolerance);
  return topology.bondTolerance ?? null;
}

/**
 * Why a Re-detect tolerance cannot be used, as the API would say it, or null: it must be a
 * length greater than zero and under 1 % of the model's size (ADR-249 item 2).
 */
export function toleranceProblem(metres: number | null, topology: Topology, length: (metres: number) => string): string | null {
  if (metres === null) return "Enter the detection tolerance, for example 0.1 mm.";
  if (!(metres > 0)) return "The detection tolerance must be greater than zero.";
  const limit = DETECTION_LIMIT * topology.size;
  if (metres >= limit) {
    return `The detection tolerance must be under ${length(limit)}, 1% of the model's size: at that size faces of the bodies' own features would be taken for bonds. Lower it.`;
  }
  return null;
}

/**
 * "n interfaces found within 0.1 mm, all bonded" (SPEC 7.1 UX item 1), with how many are removed
 * or wait for review, and whether Re-detect found them.
 */
export function bondSummary(rows: readonly BondRow[], tolerance: number | null, redetected: boolean, length: (metres: number) => string): string {
  const n = rows.length;
  const within = tolerance === null ? "" : ` within ${length(tolerance)}`;
  const how = redetected ? " by Re-detect" : "";
  if (n === 0) return `No interfaces found${within}${how}.`;
  const found = `${n} ${n === 1 ? "interface" : "interfaces"} found${within}${how}`;
  const removed = rows.filter((r) => !bondIsTied(r.status)).length;
  const waiting = rows.filter((r) => r.status === "detected").length;
  const tied = n - removed;
  const state =
    removed === 0 ? (n === 1 ? "bonded" : "all bonded") : tied === 0 ? "none bonded" : `${tied} bonded, ${removed} removed`;
  const review = waiting === 0 ? "" : `; ${waiting} to review`;
  return `${found}, ${state}${review}.`;
}

/** What the last finished run tied of the setup's bonds (M20.13a's `SolveResult.bonds`). */
export type RunBonds = {
  run: RunView;
  /** Each tied bond's counts, by bondKey. */
  nodes: ReadonlyMap<string, BondNodes>;
};

/**
 * The newest succeeded run of the setup whose bonds were counted (runs newest first), on the
 * preparation the setup is on now: a run on another preparation names other faces. Null when
 * there is none.
 */
export function lastRunBonds(runs: readonly RunView[], preparationId: string | null): RunBonds | null {
  for (const run of runs) {
    if (run.status !== "succeeded" || run.result?.bonds === undefined) continue;
    if (run.spec.bondDetection?.preparationId !== preparationId) return null;
    return { run, nodes: new Map(run.result.bonds.map((b) => [bondKey(b.faces), b])) };
  }
  return null;
}

/**
 * The faces that followed in more than one bond of the run, each with those bonds (SPEC 7.1 UX
 * item 3: a face used as slave twice). A node can follow one face only, so where the two masters
 * meet some of its nodes are left to the first bond.
 */
export function followingTwice(nodes: ReadonlyMap<string, BondNodes>): Map<number, string[]> {
  const by = new Map<number, string[]>();
  for (const [key, bond] of nodes) by.set(bond.slave, [...(by.get(bond.slave) ?? []), key]);
  return new Map([...by].filter(([, keys]) => keys.length > 1));
}

/** The face of the pair that followed the other in the run, or null when the run did not tie it. */
export function followingFace(row: Pick<BondRow, "key">, run: RunBonds | null): number | null {
  return run?.nodes.get(row.key)?.slave ?? null;
}

/**
 * Which face of a pair follows the other, as far as it is known before the next run (SPEC 7.1 UX
 * items 2 and 3; M20.27, ADR-255): the face the user chose ("choice"), else the one the finer-side
 * rule picked in the last run on this preparation ("run"), else null: the rule decides on the mesh
 * when the run starts, and nothing says yet which face that will be.
 */
export function bondSide(row: Pick<BondRow, "key" | "faces" | "slave">, run: RunBonds | null): { face: number; by: "choice" | "run" } | null {
  if (row.slave !== null && row.faces.includes(row.slave)) return { face: row.slave, by: "choice" };
  const followed = followingFace(row, run);
  return followed !== null && row.faces.includes(followed) ? { face: followed, by: "run" } : null;
}

/** The face of a pair drawn pink when the pair is shown: the one that follows (bondSide), else its second. */
export function pinkFace(row: Pick<BondRow, "key" | "faces" | "slave">, run: RunBonds | null): number {
  return bondSide(row, run)?.face ?? row.faces[1];
}

/**
 * The face Swap sides makes follow: the other one than the pair's pink face, so the two colours
 * change places. Before a first run of a pair left to the rule that is the pair's first face, and
 * the row then names it as the user's choice.
 */
export function swappedFace(row: Pick<BondRow, "key" | "faces" | "slave">, run: RunBonds | null): number {
  return row.faces[0] === pinkFace(row, run) ? row.faces[1] : row.faces[0];
}

/**
 * The rows whose chosen face follows in another tied bond too, by bondKey, each with that face
 * (SPEC 7.1 UX item 3: a face used as slave twice is an Error; the pre-run check refuses the run).
 */
export function rowsFollowingTwice(spec: SimulationSpec, topology: Topology): Map<string, number> {
  const out = new Map<string, number>();
  for (const [face, bonds] of chosenTwice(spec, topology)) for (const bond of bonds) out.set(bondKey(bond.faces), face);
  return out;
}

/**
 * The Warning for a bond whose nodes stayed unmatched in the run (SPEC 7.1 "Deck": the count of
 * unmatched slave nodes, reported as a Warning with highlight), or null when every node was tied.
 * Where the faces only partly overlap the nodes past the other face's edge have nothing to follow,
 * so the count is expected there (ADR-249, the second reading).
 */
export function unmatchedWarning(nodes: BondNodes, faceName: (tag: number) => string): string | null {
  if (nodes.unmatched === 0) return null;
  const of = `${nodes.unmatched} of ${nodes.nodes} ${nodes.nodes === 1 ? "node" : "nodes"}`;
  const master = nodes.faces[0] === nodes.slave ? nodes.faces[1] : nodes.faces[0];
  return (
    `${of} of ${faceName(nodes.slave)} found no point of ${faceName(master ?? nodes.slave)} within the tolerance and were not tied. ` +
    "Where the two faces only partly overlap this is expected: the nodes past the other face's edge have nothing to follow. " +
    "Otherwise the faces are farther apart than the tolerance there: Re-detect with a wider tolerance, or close the gap in the CAD model."
  );
}

/**
 * The Warning for a bond whose coarser face followed in the run because the setup chose it (SPEC
 * 7.1 UX item 3: the slave is the finer face, and a conflict is explained in the panel; M20.27,
 * ADR-255), or null: the bond was left to the rule, the chosen face was the finer one, the two
 * faces were meshed alike (the run then names no finer face), or the setup no longer names that
 * face, so the next run is not the one warned of.
 */
export function coarserWarning(nodes: BondNodes, row: Pick<BondRow, "slave">, faceName: (tag: number) => string): string | null {
  if (nodes.finer === undefined || nodes.finer === nodes.slave || row.slave !== nodes.slave) return null;
  return (
    `${faceName(nodes.slave)} followed by your choice, though the mesh was finer on ${faceName(nodes.finer)}, which the automatic rule would have made follow. ` +
    "With the coarser face following, the bond is softer than it should be and carries less heat: displacements beyond the bond, the heat through it and the stresses near it are less accurate. " +
    `Press Automatic to give the side back to the rule, or refine the mesh on ${faceName(nodes.slave)} with a Face size on the Mesh tab and run again.`
  );
}

/** What a Re-detect changed in the list: pairs found again (their reviews kept), new ones, and those no longer found. */
export function redetectChanges(before: readonly Bond[], after: readonly Bond[]): { again: number; added: number; gone: number } {
  const was = new Set(before.map((b) => bondKey(b.faces)));
  const now = new Set(after.map((b) => bondKey(b.faces)));
  const again = [...now].filter((k) => was.has(k)).length;
  return { again, added: now.size - again, gone: [...was].filter((k) => !now.has(k)).length };
}

/** The same change in words, after "Re-detect within 0.5 mm found …". */
export function redetectText(found: number, changes: { again: number; added: number; gone: number }): string {
  const pairs = (n: number) => `${n} ${n === 1 ? "pair" : "pairs"}`;
  const parts: string[] = [];
  if (changes.added > 0) parts.push(`${changes.added} new`);
  if (changes.again > 0) parts.push(`${changes.again} found before, ${changes.again === 1 ? "its" : "their"} review kept`);
  if (changes.gone > 0) parts.push(`${pairs(changes.gone)} no longer found and taken off the list`);
  return `${pairs(found)}${parts.length === 0 ? "" : `: ${parts.join("; ")}`}.`;
}
