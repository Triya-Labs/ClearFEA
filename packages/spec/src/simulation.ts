// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks on a SimulationSpec that its JSON Schema cannot express (ADR-026): units of the right
// kind, positive sizes, unique ids, references between items, and tags that exist in the
// geometry. A spec that passes may still be incomplete; what is missing for a run is
// pre-run validation's job (preRunProblems in prerun.ts, M1.12).

import type {
  AnalysisType,
  Bond,
  BondDetection,
  BondStatus,
  ElementOrder,
  ExpansionTable,
  IsotropicMaterial,
  LocalMeshScope,
  LocalSizeParams,
  Load,
  MeshSettings,
  PropertyTable,
  Quantity,
  SimulationSpec,
  Support,
} from "./generated/simulation";
import type { Topology } from "./generated/geometry";
import { systemAxes } from "./coordinates";
import { lengthPoint, type MeshSizingSet, meshSizingSet, PRESET_SETTINGS } from "./meshSizing";
import { savedSelections, selectionProblems, withCadSelections } from "./selections";
import { unitsTable } from "./units";

/**
 * The bodies, faces and edges of a geometry, as topology.json lists them (a face's type when
 * known). Edges are absent for geometries imported before M2.8.
 */
export interface TopologyTags {
  /** name: the body's part name from the STEP file, when it has one (M4.1, ADR-058). */
  bodies: readonly { tag: number; name?: string }[];
  /** bodies: the body each face belongs to, as topology.json lists it (used by unheldBodies, M4.4). */
  faces: readonly { tag: number; type?: string; bodies?: readonly number[] }[];
  /** faces: the faces each edge bounds, as topology.json lists it (used by unheldBodies for supports on edges). */
  edges?: readonly { tag: number; faces?: readonly number[] }[];
  /**
   * Candidate bonds between touching faces of different bodies (M4.2, ADR-059), with the contact
   * area (m²) and largest gap (m) where known. Absent for geometries imported before M4.2.
   */
  bonds?: readonly TopologyBondTags[];
  /** The CAD file's NS_ names (SPEC 3.1; M20.10d, ADR-231), which a new setup starts with as saved selections. */
  namedSelections?: Topology["namedSelections"];
  /** The diagonal of the model's box in metres (topology.json), which bounds the bonds' detection tolerance. */
  size?: number;
  /** The tolerance (m) the preparation's bonds were detected within (topology.json); absent before M4.2. */
  bondTolerance?: number;
}

/** A candidate bond as topology.json lists it (M4.2): two faces, smaller tag first, and their bodies. */
export interface TopologyBondTags {
  faces: readonly [number, number];
  bodies: readonly [number, number];
  area?: number;
  gap?: number;
  /** The largest penetration (m) where one face lies inside the other's body (M20.13a). */
  overlap?: number;
}

/** The text a bond is told apart by: its two faces, smaller first ("6-11"). */
export function bondKey(faces: readonly number[]): string {
  return [...faces].sort((a, b) => a - b).join("-");
}

/**
 * Every candidate bond of the geometry with the user's review of it (M4.2, ADR-059): the spec's
 * own list, or, in a spec saved before M4.2, every candidate as detected.
 */
export function specBonds(spec: SimulationSpec, topology?: TopologyTags): Bond[] {
  if (spec.bonds !== undefined) return spec.bonds;
  return (topology?.bonds ?? []).map((b) => ({ faces: [b.faces[0], b.faces[1]], status: "detected" }));
}

/**
 * The bonds a run of the spec freezes and how they were found (M4.3, M20.13a): every candidate
 * with its review (specBonds), and the setup's Re-detect or else the preparation's own detection at
 * its topology's tolerance. The detection is left out for a setup on no preparation or a topology
 * without a tolerance (imported before M4.2), whose deck ties within the element's edge only. The
 * run route writes these into a run's spec, and the Run panel fills a setup with them before it
 * compares the setup with a run's (sameSpec), so a setup that was never given them is not taken
 * for a changed one.
 */
export function frozenBonds(
  spec: SimulationSpec,
  topology: TopologyTags | undefined,
  preparationId: string | null,
): Pick<SimulationSpec, "bonds" | "bondDetection"> {
  const bonds = specBonds(spec, topology);
  if (spec.bondDetection !== undefined) return { bonds, bondDetection: spec.bondDetection };
  if (preparationId === null || topology?.bondTolerance === undefined) return { bonds };
  return { bonds, bondDetection: { tolerance: lengthQuantity(topology.bondTolerance), preparationId, redetected: false } };
}

/**
 * The bodies each candidate bond joins, by bondKey: the preparation's candidates (topology.json),
 * or, after Re-detect (SPEC 7.1, M20.13a), the setup's own list, each bond on the bodies of its two
 * faces. A pair neither lists is no candidate and joins nothing.
 */
export function bondCandidates(spec: SimulationSpec, topology: TopologyTags | undefined): Map<string, readonly number[]> {
  if (spec.bondDetection?.redetected !== true) {
    return new Map((topology?.bonds ?? []).map((b) => [bondKey(b.faces), b.bodies]));
  }
  const bodyOf = new Map((topology?.faces ?? []).map((f) => [f.tag, f.bodies?.[0]]));
  const out = new Map<string, readonly number[]>();
  for (const bond of spec.bonds ?? []) {
    const [a, b] = [bodyOf.get(bond.faces[0]), bodyOf.get(bond.faces[1])];
    if (a !== undefined && b !== undefined) out.set(bondKey(bond.faces), [a, b]);
  }
  return out;
}

/** A length quantity in metres by the units table, or null when its unit is not a length's. */
export function lengthMetres(quantity: Quantity): number | null {
  const unit = unitsTable.kinds.length?.units[quantity.unit];
  return unit === undefined ? null : quantity.value * unit.factor;
}

/** A length in metres as a quantity in ``unit`` of the units table (millimetres unless named), to twelve digits. */
export function lengthQuantity(metres: number, unit = "mm"): Quantity {
  const factor = unitsTable.kinds.length?.units[unit]?.factor;
  if (factor === undefined) throw new Error(`No length unit ${unit}`);
  return { value: Number((metres / factor).toPrecision(12)), unit };
}

/**
 * The setup's bonds after Re-detect (SPEC 7.1 item 2, M20.13a): exactly the candidates found, in the
 * order found, each with its area, gap and overlap. A pair found again keeps its review; a pair found
 * for the first time is detected; a pair no longer found leaves the list. ``detection`` says the
 * tolerance and the preparation they were found on.
 */
export function redetectedBonds(
  spec: SimulationSpec,
  topology: TopologyTags | undefined,
  found: readonly { faces: readonly number[]; area: number; gap: number; overlap: number }[],
  detection: Omit<BondDetection, "redetected">,
): Pick<SimulationSpec, "bonds" | "bondDetection"> {
  const reviewed = new Map(specBonds(spec, topology).map((b) => [bondKey(b.faces), b]));
  const bonds: Bond[] = found.map((f) => {
    const [a, b] = [...f.faces].sort((x, y) => x - y) as [number, number];
    const before = reviewed.get(bondKey(f.faces));
    return {
      faces: [a, b],
      status: before?.status ?? "detected",
      area: f.area,
      gap: f.gap,
      overlap: f.overlap,
      // A pair found again keeps the side the user chose for it (M20.27), as it keeps its review.
      ...(before?.slave !== undefined && { slave: before.slave }),
    };
  });
  return { bonds, bondDetection: { ...detection, redetected: true } };
}

/**
 * The faces the setup names as the face that follows (Bond.slave: the user swapped the pair's
 * sides, M20.27, ADR-255) in more than one tied bond, each with those bonds in the setup's order
 * (SPEC 7.1 UX item 3: a face used as slave twice is an Error). A removed bond is not tied and
 * does not count; neither does a pair left to the finer-side rule, whose side only the mesh
 * decides: when the rule makes a face follow twice the run goes on and reports it (ADR-250 item 5).
 */
export function chosenTwice(spec: SimulationSpec, topology?: TopologyTags): Map<number, Bond[]> {
  const by = new Map<number, Bond[]>();
  for (const bond of specBonds(spec, topology)) {
    if (bond.slave === undefined || !bondIsTied(bond.status) || !bond.faces.includes(bond.slave)) continue;
    by.set(bond.slave, [...(by.get(bond.slave) ?? []), bond]);
  }
  return new Map([...by].filter(([, bonds]) => bonds.length > 1));
}

/** True when a bond with this review is tied in the solver deck: every bond the user has not removed. */
export function bondIsTied(status: BondStatus): boolean {
  return status !== "removed";
}

/**
 * The bodies no support holds (M4.4), as groups of body tags: bodies joined by tied bonds
 * (bondIsTied) are one piece, and a piece is held when a support has a face on one of its bodies.
 * Each group is sorted, groups in order of their smallest tag. Bodies are meshed apart and share
 * no nodes (ADR-058), so a body no bond joins to a held body is free to move whatever holds the
 * others. Empty for a single body, when no support has faces yet (the setup asks for a support
 * then), or when the topology does not say which body each face is on. Whether the supports hold
 * every rigid-body motion of a piece needs the mesh and is checked by the deck generator.
 */
export function unheldBodies(spec: SimulationSpec, topology?: TopologyTags): number[][] {
  // A support on edges (ADR-105) holds the bodies of the faces its edges bound.
  const edgeFaces = new Map((topology?.edges ?? []).map((e) => [e.tag, e.faces ?? []]));
  return unreachedBodies(
    spec,
    topology,
    spec.supports.flatMap((s) => [...s.faces, ...supportEdges(s).flatMap((e) => edgeFaces.get(e) ?? [])]),
  );
}

/** The edges a support holds (ADR-105): a fixed support's or a prescribed displacement's, else none. */
export function supportEdges(support: Support): readonly number[] {
  return (support.type === "fixed" || support.type === "displacement" ? support.edges : undefined) ?? [];
}

/** The edges a load acts on: a line load's (M21.3, ADR-296) or a force's on edges (M21.9, ADR-312), else none. */
export function loadEdges(load: Load): readonly number[] {
  if (load.type === "force") return load.edges ?? [];
  return load.type === "line" ? load.edges : [];
}

/**
 * The setup as the solver gets it (SPEC 8.2, 9.2; M21.9, ADR-312): without its suppressed supports
 * and loads, and its load cases (M21.4, ADR-317) without the suppressed loads they name. The
 * worker's deck generator leaves out the same items (deck.common.solved_setup).
 */
export function solvedSetup<T extends Pick<SimulationSpec, "supports" | "loads"> & Partial<Pick<SimulationSpec, "loadCases">>>(spec: T): T {
  if (!spec.supports.some((s) => s.suppressed === true) && !spec.loads.some((l) => l.suppressed === true)) return spec;
  const gone = new Set(spec.loads.filter((l) => l.suppressed === true).map((l) => l.id));
  return {
    ...spec,
    supports: spec.supports.filter((s) => s.suppressed !== true),
    loads: spec.loads.filter((l) => l.suppressed !== true),
    ...(spec.loadCases === undefined ? {} : { loadCases: spec.loadCases.map((c) => ({ ...c, loads: c.loads.filter((id) => !gone.has(id)) })) }),
  };
}

/** What a static step writes and a run of it keeps (SPEC 9.1; M21.9, ADR-312). */
export interface Outputs {
  stress: boolean;
  strain: boolean;
  reactions: boolean;
  errorEstimate: boolean;
}

/**
 * The setup's output requests as the run keeps them (M21.9, ADR-312): each on unless the setup
 * turns it off, every one without requests, and the error estimate only with the stress, whose
 * peak the run's summary places it at. The worker's twin is deck.common.outputs.
 */
export function outputsOf(spec: Pick<SimulationSpec, "outputRequests">): Outputs {
  const asked = spec.outputRequests ?? {};
  const stress = asked.stress !== false;
  return {
    stress,
    strain: asked.strain !== false,
    reactions: asked.reactions !== false,
    errorEstimate: stress && asked.errorEstimate !== false,
  };
}

/**
 * True when a support of the setup holds an edge (ADR-105) or a line load acts on one (M21.3,
 * ADR-296), which needs a mesh that keeps its edges.
 */
export function holdsEdges(spec: Pick<SimulationSpec, "supports" | "loads">): boolean {
  return spec.supports.some((s) => supportEdges(s).length > 0) || spec.loads.some((l) => loadEdges(l).length > 0);
}

/**
 * The bodies no face of ``reached`` is on, as groups of bodies joined by tied bonds or by a face
 * they share (M20.6b): a group is reached when one of the faces is on one of its bodies. Supports for unheldBodies; the faces of
 * loads that set the temperature for a thermal analysis, since bonds carry heat (M5.6). Empty for
 * a single body, without faces, or when the topology does not say which body each face is on.
 */
export function unreachedBodies(spec: SimulationSpec, topology: TopologyTags | undefined, reached: readonly number[]): number[][] {
  if (topology === undefined || topology.bodies.length < 2) return [];
  const bodiesOf = new Map<number, readonly number[]>();
  for (const face of topology.faces) if (face.bodies !== undefined) bodiesOf.set(face.tag, face.bodies);
  if (bodiesOf.size === 0 || reached.length === 0) return [];

  const parent = new Map<number, number>(topology.bodies.map((b) => [b.tag, b.tag]));
  const root = (tag: number): number => {
    let r = tag;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r) ?? r;
    return r;
  };
  const join = (first: number, second: number): void => {
    const [a, b] = [root(first), root(second)];
    if (a !== b && parent.has(a) && parent.has(b)) parent.set(Math.max(a, b), Math.min(a, b));
  };
  const candidates = bondCandidates(spec, topology);
  for (const bond of specBonds(spec, topology)) {
    const [first, second] = candidates.get(bondKey(bond.faces)) ?? [];
    if (!bondIsTied(bond.status) || first === undefined || second === undefined) continue;
    join(first, second);
  }
  // Bodies that share a face (share topology, M20.6b, SPEC 3.3) are meshed with common nodes on
  // it, so they are one piece without a bond.
  for (const owners of bodiesOf.values()) for (const other of owners.slice(1)) join(owners[0] as number, other);
  const held = new Set(reached.flatMap((f) => bodiesOf.get(f) ?? []).map(root));
  const groups = new Map<number, number[]>();
  for (const tag of topology.bodies.map((b) => b.tag).sort((a, b) => a - b)) {
    const r = root(tag);
    if (!held.has(r)) groups.set(r, [...(groups.get(r) ?? []), tag]);
  }
  // Groups are made in tag order, so they come out in order of their smallest tag.
  return [...groups.values()];
}

/**
 * What the setup calls each body (M4.1, ADR-058): the name the user gave it in the setup
 * (M20.10e, ADR-222), else its part name from the STEP file, or "Body <tag>" when it has neither.
 * A name several bodies share (a part used twice) gets the tag added, "Bolt (body 3)", so every
 * label is unique.
 */
export function bodyLabels(
  topology: TopologyTags,
  named: readonly { tag: number; name?: string | undefined }[] = [],
): Map<number, string> {
  const given = new Map(named.flatMap((b) => (b.name === undefined ? [] : [[b.tag, b.name] as const])));
  const names = topology.bodies.map((body) => ({ tag: body.tag, name: given.get(body.tag) ?? body.name }));
  const uses = new Map<string, number>();
  for (const { name } of names) {
    if (name !== undefined) uses.set(name, (uses.get(name) ?? 0) + 1);
  }
  return new Map(
    names.map(({ tag, name }) => {
      if (name === undefined) return [tag, `Body ${tag}`];
      return [tag, (uses.get(name) ?? 0) > 1 ? `${name} (body ${tag})` : name];
    }),
  );
}

/** The kind of a support as the setup and its messages name it. */
export const supportKinds = {
  fixed: "Fixed support",
  displacement: "Prescribed displacement",
  frictionless: "Frictionless support",
  symmetry: "Symmetry",
  elastic: "Elastic support",
  cylindrical: "Cylindrical support",
} as const;

/** The directions a cylindrical support holds or leaves free, in the order the setup shows them (M21.2). */
export const cylindricalDirections = ["radial", "tangential", "axial"] as const;

/** The global components of a prescribed displacement, a force, gravity or a point. */
export const displacementAxes = ["x", "y", "z"] as const;

/** The kind of a load as the setup and its messages name it. */
export const loadKinds = {
  pressure: "Pressure",
  force: "Force",
  remote: "Remote load",
  hydrostatic: "Hydrostatic pressure",
  pressure_formula: "Pressure by formula",
  bearing: "Bearing load",
  line: "Line load",
  gravity: "Gravity",
  acceleration: "Acceleration",
  centrifugal: "Rotational velocity",
  temperature: "Temperature change",
  fixed_temperature: "Fixed temperature",
  heat_flux: "Heat flux",
  heat_flow: "Heat flow",
  convection: "Convection",
  radiation: "Radiation",
  heat_generation: "Heat generation",
  insulated: "Perfectly insulated",
} as const;

/** The analysis types as the setup names them (M5.1, ADR-064). */
export const analysisKinds = {
  linear_static: "Linear static",
  steady_thermal: "Steady-state thermal",
  thermal_stress: "Thermal stress",
  modal: "Modal",
} as const;

const structuralLoads = [
  "pressure",
  "force",
  "remote",
  "hydrostatic",
  "pressure_formula",
  "bearing",
  "line",
  "gravity",
  "acceleration",
  "centrifugal",
] as const;
const thermalLoads = [
  "fixed_temperature",
  "heat_flux",
  "heat_flow",
  "convection",
  "radiation",
  "heat_generation",
  "insulated",
] as const;

/**
 * The load types each analysis type takes (M5.1, ADR-064; M5.2, ADR-065). A thermal stress
 * analysis (M5.4, ADR-067) takes both kinds but not a uniform temperature change, since its
 * temperatures come from its thermal step. Supports belong to the analyses with a static step
 * and to a modal one (M6.1).
 */
export const analysisLoads: Record<AnalysisType, readonly Load["type"][]> = {
  linear_static: [...structuralLoads, "temperature"],
  steady_thermal: thermalLoads,
  thermal_stress: [...structuralLoads, ...thermalLoads],
  // A modal analysis finds natural frequencies of the bodies as held, with no load (M6.1, ADR-070).
  modal: [],
};

/**
 * True for a thermal stress analysis whose temperatures are given by a formula (M21.14,
 * ADR-293): its static step takes each node's temperature from the formula, there is no thermal
 * step, and it takes no thermal load. Another analysis keeps the field unread.
 */
export function temperaturesByFormula(spec: Pick<SimulationSpec, "analysis" | "temperatureField">): boolean {
  return spec.analysis === "thermal_stress" && (spec.temperatureField ?? null) !== null;
}

/**
 * True when a setup's static step has temperatures, so that its run keeps the mechanical and
 * thermal strain beside the total (M21.7, ADR-303): a thermal stress analysis, from its thermal
 * step or a formula, or a linear static one with a temperature change. The worker's deck generator
 * and result reader ask the same (worker/clearfea_worker/deck/loads/thermal.py,
 * static_temperatures).
 */
export function staticTemperatures(spec: Pick<SimulationSpec, "analysis" | "loads">): boolean {
  if (spec.analysis === "thermal_stress") return true;
  return spec.analysis === "linear_static" && spec.loads.some((load) => load.type === "temperature");
}

/**
 * The load types a setup takes: its analysis type's (analysisLoads), without the thermal loads
 * when a formula gives a thermal stress analysis's temperatures (`byFormula`, which
 * temperaturesByFormula reads off a spec; M21.14, ADR-293).
 */
export function loadsTaken(analysis: AnalysisType, byFormula = false): readonly Load["type"][] {
  return byFormula && analysis === "thermal_stress" ? structuralLoads : analysisLoads[analysis];
}

/** True for an analysis that solves temperatures only, with no displacement or stress (M5.1). */
export function isThermal(spec: Pick<SimulationSpec, "analysis">): boolean {
  return spec.analysis === "steady_thermal";
}

/**
 * True for an analysis with a thermal step, which solves temperatures (M5.1, M5.4); not a thermal
 * stress analysis whose temperatures are given by a formula (M21.14, ADR-293).
 */
export function solvesTemperature(spec: Pick<SimulationSpec, "analysis" | "temperatureField">): boolean {
  return spec.analysis === "steady_thermal" || (spec.analysis === "thermal_stress" && !temperaturesByFormula(spec));
}

/**
 * True for an analysis that knows each node's temperature, solved or given by a formula (M5.5,
 * M21.14), and so can read a property's table at it.
 */
export function knowsTemperatures(spec: Pick<SimulationSpec, "analysis">): boolean {
  return spec.analysis === "steady_thermal" || spec.analysis === "thermal_stress";
}

/** True for an analysis with a static step, which takes supports and solves displacements and stresses (M5.4). */
export function solvesStress(spec: Pick<SimulationSpec, "analysis">): boolean {
  return spec.analysis === "linear_static" || spec.analysis === "thermal_stress";
}

/** True for a modal analysis (M6.1, ADR-070): natural frequencies of the bodies as held, no loads. */
export function isModal(spec: Pick<SimulationSpec, "analysis">): boolean {
  return spec.analysis === "modal";
}

/** True for an analysis that takes supports: those with a static step and a modal one (M6.1). */
export function takesSupports(spec: Pick<SimulationSpec, "analysis">): boolean {
  return spec.analysis !== "steady_thermal";
}

/** The number of modes the setup asks for when a modal analysis is chosen (M6.1). */
export const DEFAULT_MODES = 10;

/**
 * The material properties that may be given against temperature (M5.5, ADR-068): each table's
 * key, the single value it stands in for, what messages call it, and its unit kind (none for
 * Poisson's ratio).
 */
export const materialTables = [
  { key: "youngsModulusTable", value: "youngsModulus", label: "Young's modulus", kind: "pressure" },
  { key: "poissonsRatioTable", value: "poissonsRatio", label: "Poisson's ratio", kind: null },
  { key: "thermalExpansionTable", value: "thermalExpansion", label: "thermal expansion", kind: "thermalExpansion" },
  { key: "thermalConductivityTable", value: "thermalConductivity", label: "thermal conductivity", kind: "thermalConductivity" },
] as const;

/** A material property that may be given against temperature. */
export type TableProperty = (typeof materialTables)[number]["value"];

/** A material's table for a property, or null without one. */
export function propertyTable(material: IsotropicMaterial, property: TableProperty): PropertyTable | ExpansionTable | null {
  const entry = materialTables.find((t) => t.value === property);
  return entry === undefined ? null : (material[entry.key] ?? null);
}

/**
 * Whether the analysis uses a material's table in place of its single value: only analyses that
 * know the temperatures, solved or given by a formula, can read it there (M5.5, ADR-068; M21.14);
 * a linear static one uses the single value.
 */
export function usesTable(spec: Pick<SimulationSpec, "analysis">, material: IsotropicMaterial, property: TableProperty): boolean {
  return knowsTemperatures(spec) && propertyTable(material, property) !== null;
}

/** Whether a material has a property for the analysis: its table where the analysis uses it, else its single value. */
export function hasProperty(spec: Pick<SimulationSpec, "analysis">, material: IsotropicMaterial, property: TableProperty): boolean {
  return usesTable(spec, material, property) || (material[property] ?? null) !== null;
}

/**
 * What a table still needs before a run, in plain language (M5.5): at least two rows, every row
 * filled in, temperatures rising, values in range, and for thermal expansion the temperature its
 * mean coefficients are measured from. `what` names it ("The thermal conductivity table of
 * material "Steel"").
 */
export function tableProblems(table: PropertyTable | ExpansionTable, property: TableProperty, what: string): string[] {
  const problems: string[] = [];
  if (table.rows.length < 2) {
    problems.push(`${what} has ${table.rows.length === 1 ? "one row" : "no rows"}. Give at least two, or delete the table.`);
  }
  table.rows.forEach((row, k) => {
    if (row.temperature === null || row.value === null) {
      problems.push(`${what}: row ${k + 1} is not complete. Fill it in, or delete the row.`);
      return;
    }
    const before = table.rows[k - 1]?.temperature ?? null;
    // Every temperature unit rises with the kelvin, so rows rise in their own unit.
    if (before !== null && row.temperature <= before) {
      problems.push(`${what}: row ${k + 1} is not hotter than row ${k}. List the rows in rising temperature.`);
    }
    if (property === "poissonsRatio") {
      if (!(row.value > -1 && row.value < 0.5)) problems.push(`${what}: row ${k + 1} must be between -1 and 0.5.`);
    } else if (property !== "thermalExpansion" && !(row.value > 0)) {
      problems.push(`${what}: row ${k + 1} must be greater than zero.`);
    }
  });
  if (property === "thermalExpansion" && (table as ExpansionTable).referenceTemperature === null) {
    problems.push(`${what} has no reference temperature, the temperature its mean coefficients are measured from. Enter it.`);
  }
  return problems;
}

/** What a local mesh size applies to, as the setup and its messages name it (M2.8). */
export const localScopes = {
  faces: { label: "Faces", one: "face", many: "faces" },
  edges: { label: "Edges", one: "edge", many: "edges" },
  bodies: { label: "Bodies", one: "body", many: "bodies" },
  vertices: { label: "Vertices", one: "vertex", many: "vertices" },
} as const satisfies Record<LocalMeshScope, { label: string; one: string; many: string }>;

/** The id and name of the one mesh of a spec saved before M15.2, which has no meshes list. */
export const FIRST_MESH_ID = "mesh-1";
export const FIRST_MESH_NAME = "Mesh 1";

/** One of a simulation's named meshes (M15.2, ADR-115): its settings with its id and name. */
export type NamedMesh = MeshSettings & { id: string; name: string };

/**
 * The simulation's named meshes in the order the tree lists them: its meshes list, or for a spec
 * saved before M15.2 its one mesh as "Mesh 1".
 */
export function namedMeshes(spec: Pick<SimulationSpec, "mesh" | "meshes">): NamedMesh[] {
  if (spec.meshes !== undefined) {
    return spec.meshes.map((m, k) => ({ ...m, id: m.id ?? `${FIRST_MESH_ID}-${k}`, name: m.name ?? `Mesh ${k + 1}` }));
  }
  return [{ ...spec.mesh, id: spec.mesh.id ?? FIRST_MESH_ID, name: spec.mesh.name ?? FIRST_MESH_NAME }];
}

/** The id of the mesh a run of the setup uses: the one spec.mesh copies (M15.2). */
export function chosenMeshId(spec: Pick<SimulationSpec, "mesh">): string {
  return spec.mesh.id ?? FIRST_MESH_ID;
}

/** JSON text with object keys sorted, so two values compare by content, not key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The spec with its named meshes set to `meshes` and the mesh a run uses set to the one with id
 * `chosen` (the first when no mesh has that id). One mesh, unnamed and with the first id, is
 * written as a spec without a meshes list, as before M15.2.
 */
export function withMeshes(spec: SimulationSpec, meshes: readonly NamedMesh[], chosen: string): SimulationSpec {
  const pick = meshes.find((m) => m.id === chosen) ?? meshes[0];
  if (pick === undefined) throw new Error("A simulation has at least one mesh.");
  const { meshes: _, ...rest } = spec;
  if (meshes.length === 1 && pick.id === FIRST_MESH_ID && pick.name === FIRST_MESH_NAME) {
    const { id: _id, name: _name, ...settings } = pick;
    return { ...rest, mesh: settings };
  }
  const [first, ...others] = meshes.map((m) => ({ ...m }));
  if (first === undefined) throw new Error("A simulation has at least one mesh.");
  return { ...rest, mesh: { ...pick }, meshes: [first, ...others] };
}

/** The spec a run freezes (M15.2): without the named meshes, keeping the one it uses as mesh. */
export function runSpec(spec: SimulationSpec): SimulationSpec {
  // The fingerprints serve the re-mapping between preparations (M20.3d), not the solve; the
  // classification lines (M21.1, ADR-286) are read with any run of the simulation, as its saved
  // views are, and are no part of what is solved; the values kept across a scale (M20.55,
  // ADR-311) are what the run's acknowledgement was asked for, not what it solves.
  const { meshes: _, fingerprints: _fingerprints, classificationLines: _lines, scaledSetup: _scaled, ...rest } = spec;
  return rest;
}

/** The element order of meshes made for the spec: 2 unless set (specs saved before M2.8 have none). */
export function elementOrder(spec: SimulationSpec): ElementOrder {
  return spec.mesh.order ?? 2;
}

/**
 * The local sizes a mesh for the spec is made with: each complete one (tags picked, or for vertices
 * every point entered, and a size entered), tags sorted. Names and ids do not change a mesh, so
 * they are left out; so is a soft behaviour, the meaning of none (M20.4c).
 */
export function localSizeParams(spec: Pick<SimulationSpec, "mesh">): LocalSizeParams[] {
  return (spec.mesh.local ?? []).flatMap((item): LocalSizeParams[] => {
    if (item.size === null) return [];
    const hard = item.behaviour === "hard" ? { behaviour: "hard" as const } : {};
    if (item.scope === "vertices") {
      const points = (item.points ?? []).map(lengthPoint);
      if (points.length === 0 || points.some((p) => p === null)) return [];
      return [{ scope: item.scope, tags: [], points: points as NonNullable<(typeof points)[number]>[], size: { ...item.size }, ...hard }];
    }
    if (item.tags.length === 0) return [];
    return [{ scope: item.scope, tags: [...item.tags].sort((a, b) => a - b), size: { ...item.size }, ...hard }];
  });
}

/** The settings a mesh is made with, beside its geometry: what sameMeshSettings and the hash read. */
export type MeshMadeWith = {
  size: Quantity | null;
  order: ElementOrder;
  local: readonly LocalSizeParams[];
} & MeshSizingSet;

/** The settings of the spec's mesh in the form a mesh records them (M20.4c). */
export function meshMadeWith(spec: Pick<SimulationSpec, "mesh">): MeshMadeWith & { local: LocalSizeParams[] } {
  return {
    size: spec.mesh.size === null ? null : { ...spec.mesh.size },
    order: spec.mesh.order ?? 2,
    local: localSizeParams(spec),
    ...meshSizingSet(spec.mesh),
  };
}

/** The settings as the hash and the comparison read them: keys in a fixed order, absent parts left out. */
function madeWithValue(mesh: MeshMadeWith): Record<string, unknown> {
  const quantity = (q: Quantity) => ({ value: q.value, unit: q.unit });
  const point = (p: { x: Quantity; y: Quantity; z: Quantity }) => ({ x: quantity(p.x), y: quantity(p.y), z: quantity(p.z) });
  return {
    size: mesh.size === null ? null : quantity(mesh.size),
    order: mesh.order,
    local: mesh.local.map((l) => ({
      scope: l.scope,
      tags: [...l.tags].sort((a, b) => a - b),
      ...(l.points === undefined ? {} : { points: l.points.map(point) }),
      size: quantity(l.size),
      ...(l.behaviour === "hard" ? { behaviour: "hard" } : {}),
    })),
    ...(mesh.sizing === undefined ? {} : { sizing: JSON.parse(canonicalJson(mesh.sizing)) }),
    ...(mesh.divisions === undefined ? {} : { divisions: mesh.divisions.map((d) => ({ tags: [...d.tags].sort((a, b) => a - b), count: d.count })) }),
    ...(mesh.regions === undefined ? {} : { regions: mesh.regions.map((r) => JSON.parse(canonicalJson(r))) }),
    ...(mesh.gaps === undefined ? {} : { gaps: mesh.gaps.map((g) => ({ faces: [...g.faces], cellsAcross: g.cellsAcross })) }),
    // The method set (M20.8a), in the form meshMethodSet writes it.
    ...(mesh.method === undefined ? {} : { method: mesh.method }),
    ...(mesh.bodyMethods === undefined ? {} : { bodyMethods: mesh.bodyMethods.map((m) => JSON.parse(canonicalJson(m))) }),
    ...(mesh.throughThickness === undefined ? {} : { throughThickness: mesh.throughThickness }),
    // Blocks off (M20.8c), in the form meshMethodSet writes it; absent when on.
    ...(mesh.blocks === undefined ? {} : { blocks: mesh.blocks }),
    // Automatic repair (M20.9b), in the form meshRepairSet writes it; absent when repair is off.
    ...(mesh.repair === undefined
      ? {}
      : {
          repair: {
            mode: mesh.repair.mode,
            ...(mesh.repair.targetSicn === undefined ? {} : { targetSicn: mesh.repair.targetSicn }),
            ...(mesh.repair.targetEdgeRatio === undefined ? {} : { targetEdgeRatio: mesh.repair.targetEdgeRatio }),
          },
        }),
  };
}

/**
 * True when a mesh made with these settings is the one the spec asks for: the same global size,
 * order, local sizes and sizing set, as entered (a size typed in another unit is another mesh).
 */
export function sameMeshSettings(spec: Pick<SimulationSpec, "mesh">, mesh: MeshMadeWith): boolean {
  return JSON.stringify(madeWithValue(meshMadeWith(spec))) === JSON.stringify(madeWithValue(mesh));
}

/**
 * Bumped when the mesher changes what the same settings produce, so older meshes stop being reused.
 * 2: mesh.bin keeps the segments along each edge, which supports on edges need (ADR-105).
 * 3: meshes are made by the meshing engine through the adapter (M20.4b, ADR-223).
 * Not bumped by M20.4c: settings without the sizing set give the text, and the mesh, they gave.
 * Not bumped by M20.9b either: automatic repair adds its key to the text, so a mesh made before it
 * reads as one made with repair off, which is what it is.
 */
export const MESH_SETTINGS_VERSION = 3;

/**
 * The text the mesh-settings hash is taken of (M2.10, ADR-047): everything that decides a mesh,
 * which is the geometry, the scale it is imported at (its unit), the global size, the element
 * order, the local sizes and the sizing set (M20.4c), in the form sameMeshSettings compares them
 * (sizes as entered, items complete, tags sorted, in setup order). Keys are written in a fixed
 * order so equal settings always give equal text, and a part of the sizing set that is not used
 * writes nothing, so settings from before it give the text they gave.
 */
export function meshSettingsText(settings: { geometryId: string; scaling: number } & MeshMadeWith): string {
  const { size, order, local, ...set } = madeWithValue(settings);
  return JSON.stringify({
    version: MESH_SETTINGS_VERSION,
    geometryId: settings.geometryId,
    scaling: settings.scaling,
    size,
    order,
    local,
    ...set,
  });
}

/**
 * True when the load acts on faces the user picks (gravity, centrifugal and temperature act on every
 * body; heat generation on the bodies it lists).
 */
export function loadHasFaces(load: Load): load is Extract<Load, { faces: number[] }> {
  return (
    load.type === "pressure" ||
    load.type === "force" ||
    load.type === "remote" ||
    load.type === "hydrostatic" ||
    load.type === "pressure_formula" ||
    load.type === "bearing" ||
    load.type === "fixed_temperature" ||
    load.type === "heat_flux" ||
    load.type === "heat_flow" ||
    load.type === "convection" ||
    load.type === "radiation" ||
    load.type === "insulated"
  );
}

/**
 * True for a thermal load that ties the temperature to a value (M5.2, ADR-065): a fixed temperature,
 * convection or radiation, which bring their own or an ambient temperature. A body needs one;
 * a heat flux and heat generation only add heat.
 */
export function setsTemperature(
  load: Load,
): load is Extract<Load, { type: "fixed_temperature" | "convection" | "radiation" }> {
  return load.type === "fixed_temperature" || load.type === "convection" || load.type === "radiation";
}

/** True when the setup has a gravity, acceleration or centrifugal load, which need every material's density. */
export function hasBodyLoad(spec: SimulationSpec): boolean {
  return spec.loads.some((l) => l.type === "gravity" || l.type === "acceleration" || l.type === "centrifugal");
}

/** True when the setup has a temperature change, which needs every material's thermal expansion. */
export function hasTemperatureChange(spec: SimulationSpec): boolean {
  return spec.loads.some((l) => l.type === "temperature");
}

/** A new, empty spec for a geometry: every body and every candidate bond listed, nothing else set. */
export function emptySimulationSpec(geometryId: string, topology: TopologyTags): SimulationSpec {
  const spec: SimulationSpec = {
    version: 1,
    analysis: "linear_static",
    geometryId,
    bodies: topology.bodies.map((body) => ({ tag: body.tag, material: null })),
    materials: [],
    supports: [],
    loads: [],
    // SPEC 4.1 (M20.10f, ADR-237): fineness 5 on the Mechanical preset and the Automatic method, so a
    // linear static needs only the slider; a spec saved earlier keeps what it has. Automatic repair
    // (SPEC 4.2, 4.11) since the Mesh tab shows it (M20.9c, ADR-245, the maintainer's choice of
    // ADR-236 item 1); absent still means Off, so a spec saved earlier keeps its meshes.
    mesh: {
      size: null,
      order: 2,
      local: [],
      sizing: { preset: "mechanical", fineness: 5 },
      method: "automatic",
      repair: { mode: "automatic" },
    },
    solver: "pastix",
    // Every candidate bond starts tied and unreviewed (M4.2); geometries imported before M4.2 have none.
    ...(topology.bonds === undefined
      ? {}
      : { bonds: topology.bonds.map((b) => ({ faces: [b.faces[0], b.faces[1]], status: "detected" as const })) }),
  };
  // The CAD file's NS_ names become saved selections (SPEC 3.1; M20.10d, ADR-231).
  return withCadSelections(spec, topology).spec;
}

/** Each quantity kind a spec field uses, as a message names it ("not a length unit"). */
const kindNames = {
  length: "a length",
  pressure: "a pressure",
  force: "a force",
  moment: "a moment",
  forcePerLength: "a force per length",
  density: "a density",
  acceleration: "an acceleration",
  angularVelocity: "an angular velocity",
  foundationStiffness: "a foundation stiffness",
  temperatureDifference: "a temperature difference",
  thermalExpansion: "a thermal expansion",
  temperature: "a temperature",
  thermalConductivity: "a thermal conductivity",
  heatFlux: "a heat flux",
  heatTransferCoefficient: "a heat transfer coefficient",
  heatGeneration: "a heat generation",
  heatFlow: "a heat flow",
  frequency: "a frequency",
} as const;

function unitProblem(
  quantity: Quantity | null,
  kind: keyof typeof kindNames,
  what: string,
  positive: boolean,
): string | null {
  if (quantity === null) return null;
  const units = unitsTable.kinds[kind]?.units ?? {};
  if (!Object.hasOwn(units, quantity.unit)) {
    return `${what} is given in "${quantity.unit}", which is not ${kindNames[kind]} unit. Use one of: ${Object.keys(units).join(", ")}.`;
  }
  if (positive && !(quantity.value > 0)) {
    return `${what} must be greater than zero; it is ${quantity.value} ${quantity.unit}.`;
  }
  return null;
}

/** A unit named without a value (a formula's, M21.14) that is not of its kind, or null. */
function unitNameProblem(unit: string, kind: keyof typeof kindNames, what: string): string | null {
  const units = unitsTable.kinds[kind]?.units ?? {};
  if (Object.hasOwn(units, unit)) return null;
  return `${what} is "${unit}", which is not ${kindNames[kind]} unit. Use one of: ${Object.keys(units).join(", ")}.`;
}

/**
 * What is wrong in a mesh's sizing set (M20.4c): units, sizes of zero or less, a preset's setting
 * set by hand, a minimum above the maximum, items listed twice. Missing values are not wrong here.
 */
function sizingSetProblems(mesh: NamedMesh, add: (item: string, message: string | null) => void) {
  const sizing = mesh.sizing;
  if (sizing !== undefined) {
    const which = `mesh "${mesh.name}"`;
    if (sizing.preset !== "custom") {
      const set = PRESET_SETTINGS.filter((key) => sizing[key] != null);
      if (set.length > 0) {
        add(mesh.id, `The ${sizing.preset} preset of ${which} sets its own ${set.join(", ")}. Choose the custom preset to set ${set.length === 1 ? "it" : "them"} by hand.`);
      }
    }
    add(mesh.id, unitProblem(sizing.minSize ?? null, "length", `The minimum size of ${which}`, true));
    const min = sizing.minSize;
    if (min != null && mesh.size !== null && unitProblem(min, "length", "", true) === null && unitProblem(mesh.size, "length", "", true) === null) {
      if (toSi(min, "length") > toSi(mesh.size, "length") * (1 + 1e-9)) {
        add(mesh.id, `The minimum size of ${which} is larger than its maximum. Make it smaller.`);
      }
    }
  }
  for (const d of mesh.divisions ?? []) {
    const repeated = d.tags.filter((tag, k) => d.tags.indexOf(tag) !== k);
    if (repeated.length > 0) add(d.id, `Edge divisions "${d.name}" lists edge ${listTags(repeated)} more than once.`);
  }
  for (const r of mesh.regions ?? []) {
    for (const axis of ["x", "y", "z"] as const) {
      add(r.id, unitProblem(r.centre[axis], "length", `The centre's ${axis} of region "${r.name}"`, false));
      if (r.shape === "box") add(r.id, unitProblem(r.extents?.[axis] ?? null, "length", `The length in ${axis} of region "${r.name}"`, true));
    }
    if (r.shape === "sphere") add(r.id, unitProblem(r.radius ?? null, "length", `The radius of region "${r.name}"`, true));
    if (r.shape === "sphere" && r.extents !== undefined) add(r.id, `Region "${r.name}" is a sphere, which has a radius, not lengths along the axes.`);
    if (r.shape === "box" && r.radius !== undefined) add(r.id, `Region "${r.name}" is a box, which has lengths along the axes, not a radius.`);
    add(r.id, unitProblem(r.size, "length", `The element size of region "${r.name}"`, true));
  }
  for (const g of mesh.gaps ?? []) {
    if (g.faces.length === 2 && g.faces[0] === g.faces[1]) {
      add(g.id, `Gap refinement "${g.name}" names face ${g.faces[0]} twice. A gap is between two different faces.`);
    }
  }
  // The method per body (M20.8a): a source and a target belong to the sweep of one body.
  for (const m of mesh.bodyMethods ?? []) {
    const repeated = m.tags.filter((tag, k) => m.tags.indexOf(tag) !== k);
    if (repeated.length > 0) add(m.id, `Mesh method "${m.name}" lists body ${listTags(repeated)} more than once.`);
    const picked = m.source != null || m.target != null;
    if (picked && m.method !== "swept") {
      add(m.id, `Mesh method "${m.name}" gives tetrahedra, which have no source or target face. Choose swept hexahedra, or clear the faces.`);
    } else if (picked && m.tags.length > 1) {
      add(m.id, `Mesh method "${m.name}" picks a source or target face for ${m.tags.length} bodies. A source and a target belong to the sweep of one body: give each body its own.`);
    }
    if (m.source != null && m.source === m.target) {
      add(m.id, `Mesh method "${m.name}" picks face ${m.source} as both source and target. A sweep goes from one end face to the other.`);
    }
  }
}

/** A quantity in SI, by the units table. */
function toSi(quantity: Quantity, kind: keyof typeof kindNames): number {
  const unit = unitsTable.kinds[kind]?.units[quantity.unit];
  if (unit === undefined) throw new Error(`No unit ${quantity.unit}`);
  return quantity.value * unit.factor + (unit.offset ?? 0);
}

/**
 * What is wrong with a modal analysis's frequency range (M21.9, ADR-312), or null: a bound below
 * zero, a lower bound at or above the upper one, a range with neither bound.
 */
export function frequencyRangeProblem(spec: Pick<SimulationSpec, "frequencyRange">): string | null {
  const range = spec.frequencyRange ?? null;
  if (range === null) return null;
  const hz = (q: Quantity | null) => (q === null || !Object.hasOwn(unitsTable.kinds.frequency?.units ?? {}, q.unit) ? null : toSi(q, "frequency"));
  const lower = hz(range.lower);
  const upper = hz(range.upper);
  if (lower === null && upper === null) {
    return "The frequency range has no bounds. Enter a lower or an upper frequency under Analysis, or turn the range off.";
  }
  if (lower !== null && !(lower >= 0)) {
    return "The frequency range's lower bound is below zero. Frequencies are zero or more; enter a lower bound of 0 or more under Analysis.";
  }
  if (upper !== null && !(upper > 0)) {
    return "The frequency range's upper bound is not above zero. Enter an upper bound above 0 under Analysis.";
  }
  if (lower !== null && upper !== null && !(lower < upper)) {
    return "The frequency range's lower bound is not below its upper bound. Enter a lower bound below the upper one under Analysis.";
  }
  return null;
}

function listTags(tags: readonly number[]): string {
  return tags.join(", ");
}

/**
 * What is wrong with a material's values (units of the wrong kind, a modulus, density, yield or
 * tensile strength of zero or less), in plain language; empty when nothing is. Missing values are not wrong here.
 */
export function materialProblems(material: IsotropicMaterial): string[] {
  return [
    unitProblem(material.youngsModulus, "pressure", `Young's modulus of material "${material.name}"`, true),
    unitProblem(material.density ?? null, "density", `The density of material "${material.name}"`, true),
    unitProblem(material.thermalExpansion ?? null, "thermalExpansion", `The thermal expansion of material "${material.name}"`, false),
    unitProblem(material.yieldStrength ?? null, "pressure", `The yield strength of material "${material.name}"`, true),
    unitProblem(material.tensileStrength ?? null, "pressure", `The tensile strength of material "${material.name}"`, true),
    unitProblem(
      material.thermalConductivity ?? null,
      "thermalConductivity",
      `The thermal conductivity of material "${material.name}"`,
      true,
    ),
    // Tables against temperature (M5.5): units of the right kind; their rows are checked before a run.
    ...materialTables.flatMap((t) => {
      const table = material[t.key] ?? null;
      if (table === null) return [];
      const what = `The ${t.label} table of material "${material.name}"`;
      const temperatureUnits = unitsTable.kinds.temperature?.units ?? {};
      return [
        Object.hasOwn(temperatureUnits, table.temperatureUnit)
          ? null
          : `${what} gives temperatures in "${table.temperatureUnit}", which is not a temperature unit. Use one of: ${Object.keys(temperatureUnits).join(", ")}.`,
        t.kind === null
          ? table.unit === undefined
            ? null
            : `${what} has a unit, "${table.unit}"; Poisson's ratio has none. Remove it.`
          : unitProblem({ value: 1, unit: table.unit ?? "" }, t.kind, what, false),
        t.key === "thermalExpansionTable"
          ? unitProblem(material.thermalExpansionTable?.referenceTemperature ?? null, "temperature", `The reference temperature of the ${t.label} table of material "${material.name}"`, false)
          : null,
      ];
    }),
  ].filter((problem) => problem !== null);
}

/**
 * A problem with a spec and the item it belongs to: the id of a material, support or load,
 * "bodies" for the body list, "bonds" for the bond list, "mesh" for the mesh settings.
 */
export interface SpecProblem {
  item: string;
  message: string;
}

/**
 * Problems that make a spec unusable, in plain language; an empty list when there are none.
 * With the geometry's topology, also checks that every body is listed once and that every
 * face tag exists.
 */
export function checkSimulationSpec(spec: SimulationSpec, topology?: TopologyTags): string[] {
  return simulationSpecProblems(spec, topology).map((problem) => problem.message);
}

/** The problems of checkSimulationSpec, each with the item it belongs to, so the setup tree can mark it. */
export function simulationSpecProblems(spec: SimulationSpec, topology?: TopologyTags): SpecProblem[] {
  const problems: SpecProblem[] = [];
  const add = (item: string, problem: string | null) => {
    if (problem !== null) problems.push({ item, message: problem });
  };

  const ids = new Set<string>();
  const items: { id: string; label: string }[] = [
    ...spec.materials.map((m) => ({ id: m.id, label: `material "${m.name}"` })),
    ...spec.supports.map((s) => ({ id: s.id, label: `support "${s.name}"` })),
    ...spec.loads.map((l) => ({ id: l.id, label: `load "${l.name}"` })),
    ...(spec.coordinateSystems ?? []).map((c) => ({ id: c.id, label: `coordinate system "${c.name}"` })),
    ...(spec.meshes === undefined ? [] : namedMeshes(spec).map((m) => ({ id: m.id, label: `mesh "${m.name}"` }))),
    ...namedMeshes(spec).flatMap((m) => (m.local ?? []).map((l) => ({ id: l.id, label: `local mesh size "${l.name}"` }))),
    ...savedSelections(spec).map((s) => ({ id: s.id, label: `saved selection "${s.name}"` })),
    ...(spec.classificationLines ?? []).map((l) => ({ id: l.id, label: `classification line "${l.name}"` })),
    ...(spec.loadCases ?? []).map((c) => ({ id: c.id, label: `load case "${c.name}"` })),
    ...(spec.combinations ?? []).map((c) => ({ id: c.id, label: `combination "${c.name}"` })),
  ];
  for (const entry of items) {
    if (ids.has(entry.id)) add(entry.id, `The id "${entry.id}" of ${entry.label} is used by another item; ids must be unique.`);
    ids.add(entry.id);
  }

  // The bonds' detection tolerance (SPEC 7.1, M20.13a): a length greater than zero.
  if (spec.bondDetection !== undefined) {
    add("bonds", unitProblem(spec.bondDetection.tolerance, "length", "The bonds' detection tolerance", true));
  }

  const materialIds = new Set(spec.materials.map((m) => m.id));
  const bodyTags = new Set<number>();
  for (const body of spec.bodies) {
    if (bodyTags.has(body.tag)) add("bodies", `Body ${body.tag} is listed more than once.`);
    bodyTags.add(body.tag);
    if (body.material !== null && !materialIds.has(body.material)) {
      add("bodies", `Body ${body.tag} is assigned material "${body.material}", which is not in the simulation's materials.`);
    }
  }

  for (const material of spec.materials) {
    for (const problem of materialProblems(material)) add(material.id, problem);
  }
  // Local coordinate systems (M16.1, ADR-138): a length origin and two directions that give three
  // axes; an item names one the setup has.
  const systems = new Set<string>();
  for (const system of spec.coordinateSystems ?? []) {
    systems.add(system.id);
    for (const axis of displacementAxes) {
      add(system.id, unitProblem(system.origin[axis], "length", `The ${axis} coordinate of the origin of coordinate system "${system.name}"`, false));
    }
    const axes = systemAxes(system);
    if (typeof axes === "string" && axes !== "missing") add(system.id, axes);
  }
  for (const item of [...spec.supports, ...spec.loads]) {
    if (!("coordinateSystem" in item) || (item.coordinateSystem ?? null) === null) continue;
    if (!systems.has(item.coordinateSystem as string)) {
      add(
        item.id,
        `"${item.name}" is given in coordinate system "${item.coordinateSystem}", which the setup does not have. Pick one of its coordinate systems, or the global axes.`,
      );
    }
  }
  // Classification lines (SPEC 11.4; M21.1, ADR-286): length points, an odd number of samples,
  // a coordinate system the setup has, and stresses for the strengths. Missing values are not wrong.
  for (const line of spec.classificationLines ?? []) {
    const what = `classification line "${line.name}"`;
    for (const [end, point] of [
      ["start", line.start],
      ["end", line.end],
    ] as const) {
      for (const axis of displacementAxes) {
        add(line.id, unitProblem(point[axis], "length", `The ${axis} coordinate of the ${end} of ${what}`, false));
      }
    }
    if (line.samples % 2 === 0) {
      add(line.id, `The ${what} takes ${line.samples} points; take an odd number, so that one lies at its middle: ${line.samples - 1} or ${line.samples + 1}.`);
    }
    if (line.coordinateSystem !== null && !systems.has(line.coordinateSystem)) {
      add(
        line.id,
        `The ${what} takes its hoop direction from coordinate system "${line.coordinateSystem}", which the setup does not have. Pick one of its coordinate systems, or the automatic frame.`,
      );
    }
    add(line.id, unitProblem(line.allowable, "pressure", `The allowable stress of ${what}`, true));
    add(line.id, unitProblem(line.yieldStrength, "pressure", `The yield strength of ${what}`, true));
  }
  for (const support of spec.supports) {
    if (support.type === "elastic") {
      add(support.id, unitProblem(support.stiffness, "foundationStiffness", `The stiffness of support "${support.name}"`, true));
    }
    if (support.type !== "displacement") continue;
    for (const axis of displacementAxes) {
      const component = support[axis];
      if (component === "free") continue;
      add(support.id, unitProblem(component, "length", `The ${axis} component of support "${support.name}"`, false));
    }
  }
  let centrifugal = 0;
  let temperature = 0;
  for (const load of spec.loads) {
    if (load.type === "pressure") {
      add(load.id, unitProblem(load.magnitude, "pressure", `The magnitude of load "${load.name}"`, false));
    } else if (load.type === "force" || load.type === "gravity" || load.type === "acceleration") {
      const kind = load.type === "force" ? "force" : "acceleration";
      for (const axis of displacementAxes) {
        add(load.id, unitProblem(load[axis], kind, `The ${axis} component of load "${load.name}"`, false));
      }
      if (load.type === "force") {
        (load.points ?? []).forEach((point, index) => {
          for (const axis of displacementAxes) {
            add(load.id, unitProblem(point[axis], "length", `The ${axis} coordinate of vertex ${index + 1} of load "${load.name}"`, false));
          }
        });
      }
    } else if (load.type === "remote") {
      for (const axis of displacementAxes) {
        add(load.id, unitProblem(load.point[axis], "length", `The ${axis} coordinate of the reference point of load "${load.name}"`, false));
        add(load.id, unitProblem(load.force[axis], "force", `The ${axis} component of the force of load "${load.name}"`, false));
        add(load.id, unitProblem(load.moment[axis], "moment", `The ${axis} component of the moment of load "${load.name}"`, false));
      }
    } else if (load.type === "hydrostatic") {
      add(load.id, unitProblem(load.fluidDensity, "density", `The fluid density of load "${load.name}"`, true));
      for (const axis of displacementAxes) {
        add(load.id, unitProblem(load.gravity[axis], "acceleration", `The ${axis} component of the gravity of load "${load.name}"`, false));
        add(load.id, unitProblem(load.freeSurface[axis], "length", `The ${axis} coordinate of the free-surface point of load "${load.name}"`, false));
      }
      if (displacementAxes.every((axis) => load.gravity[axis]?.value === 0)) {
        add(load.id, `The gravity of load "${load.name}" is zero, so the fluid has no depth. Enter it, for example z = -1 g.`);
      }
    } else if (load.type === "pressure_formula") {
      // Its text is checked before a run (preRunProblems), as the temperature formula's is.
      add(load.id, unitNameProblem(load.formula.lengthUnit, "length", `The length unit of the formula of load "${load.name}"`));
      add(load.id, unitNameProblem(load.formula.unit, "pressure", `The unit of the formula of load "${load.name}"`));
    } else if (load.type === "bearing" || load.type === "line") {
      const kind = load.type === "bearing" ? "force" : "forcePerLength";
      for (const axis of displacementAxes) {
        add(load.id, unitProblem(load[axis], kind, `The ${axis} component of load "${load.name}"`, false));
      }
    } else if (load.type === "temperature") {
      add(load.id, unitProblem(load.change, "temperatureDifference", `The temperature change of load "${load.name}"`, false));
      // One uniform temperature field per setup (ADR-044).
      temperature += 1;
      if (temperature === 2) {
        add(load.id, `Load "${load.name}" is a second temperature change. A setup can have one; delete the other.`);
      }
    } else if (load.type === "fixed_temperature") {
      add(load.id, unitProblem(load.temperature, "temperature", `The temperature of load "${load.name}"`, false));
    } else if (load.type === "heat_flux") {
      add(load.id, unitProblem(load.flux, "heatFlux", `The heat flux of load "${load.name}"`, false));
    } else if (load.type === "heat_flow") {
      add(load.id, unitProblem(load.flow, "heatFlow", `The heat flow of load "${load.name}"`, false));
    } else if (load.type === "insulated") {
      // Faces only (M21.9, ADR-312).
    } else if (load.type === "convection") {
      add(load.id, unitProblem(load.coefficient, "heatTransferCoefficient", `The coefficient of load "${load.name}"`, true));
      add(load.id, unitProblem(load.ambientTemperature, "temperature", `The ambient temperature of load "${load.name}"`, false));
    } else if (load.type === "radiation") {
      add(load.id, unitProblem(load.ambientTemperature, "temperature", `The ambient temperature of load "${load.name}"`, false));
    } else if (load.type === "heat_generation") {
      add(load.id, unitProblem(load.power, "heatGeneration", `The heat generation of load "${load.name}"`, false));
    } else {
      add(load.id, unitProblem(load.angularVelocity, "angularVelocity", `The angular velocity of load "${load.name}"`, false));
      for (const axis of displacementAxes) {
        add(load.id, unitProblem(load.axisPoint[axis], "length", `The ${axis} coordinate of the axis point of load "${load.name}"`, false));
      }
      const d = load.axisDirection;
      if (displacementAxes.every((axis) => d[axis] === 0)) {
        add(load.id, `The axis direction of load "${load.name}" is zero. Give the axis a direction, for example z = 1.`);
      }
      // CalculiX takes one centrifugal load per body (ADR-040).
      centrifugal += 1;
      if (centrifugal === 2) {
        add(load.id, `Load "${load.name}" is a second rotational velocity. A setup can have one; delete the other.`);
      }
    }
  }
  add(
    "analysis",
    unitProblem(spec.stressFreeTemperature ?? null, "temperature", "The stress-free temperature", false),
  );
  // The frequency range of a modal analysis (M21.9, ADR-312).
  for (const bound of ["lower", "upper"] as const) {
    add("analysis", unitProblem(spec.frequencyRange?.[bound] ?? null, "frequency", `The ${bound} bound of the frequency range`, false));
  }
  // The temperature formula's units (M21.14, ADR-293). Its text is checked before a run
  // (preRunProblems): a formula being typed is not yet whole.
  const formula = spec.temperatureField?.formula;
  if (formula !== undefined) {
    add("analysis", unitNameProblem(formula.lengthUnit, "length", "The length unit of the temperature formula"));
    add("analysis", unitNameProblem(formula.unit, "temperature", "The unit of the temperature formula"));
  }
  add("mesh", unitProblem(spec.mesh.size, "length", "The global mesh size", true));
  if (spec.meshes !== undefined) {
    // The named meshes (M15.2): each has an id and a name, and the mesh a run uses is one of them.
    const chosen = spec.meshes.find((m) => m.id !== undefined && m.id === spec.mesh.id);
    if (spec.meshes.some((m) => m.id === undefined || m.name === undefined)) add("mesh", "Every mesh of the list needs an id and a name.");
    if (chosen === undefined || canonicalJson(chosen) !== canonicalJson(spec.mesh)) {
      add("mesh", "The mesh a run uses must be one of the simulation's meshes, with the same settings.");
    }
    for (const other of spec.meshes) {
      if (other === chosen || other.id === undefined) continue;
      add(other.id, unitProblem(other.size, "length", `The global size of mesh "${other.name ?? other.id}"`, true));
    }
  }
  const otherLocals = spec.meshes === undefined ? [] : namedMeshes(spec).filter((m) => m.id !== spec.mesh.id).flatMap((m) => m.local ?? []);
  for (const item of [...(spec.mesh.local ?? []), ...otherLocals]) {
    add(item.id, unitProblem(item.size, "length", `The size of local mesh size "${item.name}"`, true));
    const repeated = item.tags.filter((tag, k) => item.tags.indexOf(tag) !== k);
    if (repeated.length > 0) {
      add(item.id, `Local mesh size "${item.name}" lists ${localScopes[item.scope].one} ${listTags(repeated)} more than once.`);
    }
    if (item.scope === "vertices" && item.tags.length > 0) {
      add(item.id, `Local mesh size "${item.name}" is on vertices, which are given by where they are, not by tags.`);
    }
    if (item.scope !== "vertices" && item.points !== undefined) {
      add(item.id, `Local mesh size "${item.name}" is on ${localScopes[item.scope].many}, which are given by tags, not points.`);
    }
    for (const point of item.points ?? []) {
      for (const axis of ["x", "y", "z"] as const) {
        add(item.id, unitProblem(point[axis], "length", `A vertex's ${axis} of local mesh size "${item.name}"`, false));
      }
    }
  }
  for (const mesh of namedMeshes(spec)) sizingSetProblems(mesh, add);
  // Saved selections and the items they scope (M20.10d, ADR-231).
  for (const problem of selectionProblems(spec, topology)) add(problem.item, problem.message);

  const bondKeys = new Set<string>();
  for (const bond of spec.bonds ?? []) {
    const key = bondKey(bond.faces);
    if (bondKeys.has(key)) add("bonds", `The bond between faces ${bond.faces.join(" and ")} is listed more than once.`);
    bondKeys.add(key);
    // The face that follows, where the user chose it (M20.27), is one of the pair's two.
    if (bond.slave !== undefined && !bond.faces.includes(bond.slave)) {
      add(
        "bonds",
        `The bond between faces ${bond.faces.join(" and ")} names face ${bond.slave} as the face that follows, which is neither of its faces. Swap the bond's sides again under Connections.`,
      );
    }
  }

  if (topology !== undefined) {
    // The detection tolerance stays under 1 % of the model's size, as Re-detect asks it (M20.13a).
    const tolerance = spec.bondDetection === undefined ? null : lengthMetres(spec.bondDetection.tolerance);
    if (tolerance !== null && topology.size !== undefined && tolerance >= 0.01 * topology.size) {
      add("bonds", "The bonds' detection tolerance must be under 1% of the model's size (the diagonal of its box). Re-detect the bonds with a smaller one.");
    }
    // Bonds (M4.2): the spec reviews exactly the geometry's candidates; no bond can be made by hand.
    // After Re-detect (M20.13a) the candidates are the ones it found, which the setup lists: each
    // joins faces of two different bodies of the preparation.
    if (spec.bonds !== undefined && spec.bondDetection?.redetected === true) {
      const bodyOf = new Map(topology.faces.map((f) => [f.tag, f.bodies?.[0]]));
      for (const bond of spec.bonds) {
        const [a, b] = bond.faces.map((f) => bodyOf.get(f));
        if (!bodyOf.has(bond.faces[0]) || !bodyOf.has(bond.faces[1])) {
          add("bonds", `The bond between faces ${bond.faces.join(" and ")} names a face the geometry does not have. Re-detect the bonds.`);
        } else if (a !== undefined && a === b) {
          add("bonds", `The bond between faces ${bond.faces.join(" and ")} joins body ${a} to itself. Re-detect the bonds.`);
        }
      }
    } else if (spec.bonds !== undefined) {
      if (topology.bonds === undefined) {
        if (spec.bonds.length > 0) {
          add("bonds", "The setup lists bonds, but this geometry was imported before bonds were detected. Upload the STEP file again.");
        }
      } else {
        const candidates = new Set(topology.bonds.map((b) => bondKey(b.faces)));
        for (const bond of spec.bonds) {
          if (!candidates.has(bondKey(bond.faces))) {
            add("bonds", `The geometry has no bond between faces ${bond.faces.join(" and ")}.`);
          }
        }
        for (const bond of topology.bonds) {
          if (!bondKeys.has(bondKey(bond.faces))) {
            add("bonds", `The bond between faces ${bond.faces.join(" and ")} of the geometry is not listed in bonds.`);
          }
        }
      }
    }

    const known = new Set(topology.bodies.map((b) => b.tag));
    const unknownBodies = [...bodyTags].filter((tag) => !known.has(tag));
    const missingBodies = [...known].filter((tag) => !bodyTags.has(tag));
    if (unknownBodies.length > 0) add("bodies", `The geometry has no body ${listTags(unknownBodies)}.`);
    if (missingBodies.length > 0) add("bodies", `Body ${listTags(missingBodies)} of the geometry is not listed in bodies.`);

    const faces = new Set(topology.faces.map((f) => f.tag));
    const faceItems = [
      ...spec.supports.map((s) => ({ id: s.id, faces: s.faces, label: `Support "${s.name}"` })),
      ...spec.loads.filter(loadHasFaces).map((l) => ({ id: l.id, faces: l.faces, label: `Load "${l.name}"` })),
    ];
    for (const entry of faceItems) {
      const unknown = entry.faces.filter((tag) => !faces.has(tag));
      if (unknown.length > 0) {
        add(entry.id, `${entry.label} uses face ${listTags(unknown)}, which the geometry does not have.`);
      }
    }
    if (holdsEdges(spec)) {
      const edges = new Set((topology.edges ?? []).map((e) => e.tag));
      const edgeItems = [
        ...spec.supports.map((s) => ({ id: s.id, edges: supportEdges(s), label: `Support "${s.name}"`, verb: "hold" })),
        // A line load's edges (M21.3, ADR-296).
        ...spec.loads.map((l) => ({ id: l.id, edges: loadEdges(l), label: `Load "${l.name}"`, verb: "load" })),
      ];
      for (const item of edgeItems) {
        const unknown = item.edges.filter((tag) => !edges.has(tag));
        if (unknown.length === 0) continue;
        add(
          item.id,
          topology.edges === undefined
            ? `${item.label} uses edges, but this geometry was imported before edges could be picked. Upload the STEP file again to ${item.verb} its edges.`
            : `${item.label} uses edge ${listTags(unknown)}, which the geometry does not have.`,
        );
      }
    }
    for (const load of spec.loads) {
      if (load.type !== "heat_generation") continue;
      const unknown = load.bodies.filter((tag) => !known.has(tag));
      if (unknown.length > 0) add(load.id, `Load "${load.name}" uses body ${listTags(unknown)}, which the geometry does not have.`);
    }
    const tagsOf: Record<LocalMeshScope, ReadonlySet<number> | undefined> = {
      faces,
      bodies: known,
      edges: topology.edges === undefined ? undefined : new Set(topology.edges.map((e) => e.tag)),
      vertices: new Set(),
    };
    for (const mesh of namedMeshes(spec)) {
      // The sizing set's edges and faces (M20.4c).
      for (const d of mesh.divisions ?? []) {
        const unknown = d.tags.filter((tag) => tagsOf.edges !== undefined && !tagsOf.edges.has(tag));
        if (unknown.length > 0) add(d.id, `Edge divisions "${d.name}" uses edge ${listTags(unknown)}, which the geometry does not have.`);
        if (tagsOf.edges === undefined && d.tags.length > 0) {
          add(d.id, `Edge divisions "${d.name}" uses edges, but this geometry was imported before edges could be picked. Upload the STEP file again.`);
        }
      }
      for (const g of mesh.gaps ?? []) {
        const unknown = g.faces.filter((tag) => !faces.has(tag));
        if (unknown.length > 0) add(g.id, `Gap refinement "${g.name}" uses face ${listTags(unknown)}, which the geometry does not have.`);
      }
      // The method per body's bodies, and its source and target faces on that body (M20.8a).
      for (const m of mesh.bodyMethods ?? []) {
        const unknown = m.tags.filter((tag) => !known.has(tag));
        if (unknown.length > 0) add(m.id, `Mesh method "${m.name}" uses body ${listTags(unknown)}, which the geometry does not have.`);
        const [body] = m.tags;
        for (const [end, face] of [
          ["source", m.source],
          ["target", m.target],
        ] as const) {
          if (face == null || m.tags.length !== 1 || body === undefined || !known.has(body)) continue;
          const on = topology.faces.find((f) => f.tag === face);
          if (on === undefined) add(m.id, `Mesh method "${m.name}" picks face ${face} as its ${end}, which the geometry does not have.`);
          else if (on.bodies !== undefined && !on.bodies.includes(body)) {
            add(m.id, `Mesh method "${m.name}" picks face ${face} as its ${end}, which is not a face of body ${body}. Pick an end face of the body.`);
          }
        }
      }
    }
    for (const item of namedMeshes(spec).flatMap((m) => m.local ?? [])) {
      const tags = tagsOf[item.scope];
      if (tags === undefined) {
        if (item.tags.length > 0) {
          add(
            item.id,
            `Local mesh size "${item.name}" uses edges, but this geometry was imported before edges could be picked. Upload the STEP file again to size its edges.`,
          );
        }
        continue;
      }
      const unknown = item.tags.filter((tag) => !tags.has(tag));
      if (unknown.length > 0) {
        add(
          item.id,
          `Local mesh size "${item.name}" uses ${localScopes[item.scope].one} ${listTags(unknown)}, which the geometry does not have.`,
        );
      }
    }
    // A frictionless support holds flat faces only (DECISIONS.md); the deck generator checks
    // the mesh again.
    const type = new Map(topology.faces.map((f) => [f.tag, f.type]));
    for (const support of spec.supports) {
      if (support.type === "cylindrical") {
        // A cylindrical support holds cylindrical faces (M21.2, ADR-291). A face the import names
        // "other" may be a cylinder written as a spline surface, so only a flat face is refused
        // here; the deck generator finds each face's axis from the mesh and refuses one whose nodes
        // do not lie on a cylinder.
        const flat = support.faces.filter((tag) => type.get(tag) === "plane");
        if (flat.length > 0) {
          const which = flat.length === 1 ? `face ${flat[0]}, which is` : `faces ${listTags(flat)}, which are`;
          add(
            support.id,
            `Cylindrical support "${support.name}" uses ${which} flat. It holds cylindrical faces only; use a frictionless support or a prescribed displacement on flat faces.`,
          );
        }
        continue;
      }
      if (support.type !== "frictionless" && support.type !== "symmetry") continue;
      const curved = support.faces.filter((tag) => type.get(tag) !== undefined && type.get(tag) !== "plane");
      if (curved.length > 0) {
        const which = curved.length === 1 ? `face ${curved[0]}, which is` : `faces ${listTags(curved)}, which are`;
        const kind = supportKinds[support.type];
        add(
          support.id,
          `${kind} "${support.name}" uses ${which} not flat. It holds flat faces only; use a fixed support or a prescribed displacement on curved faces.`,
        );
      }
    }
  }
  return problems;
}

/**
 * Faces where two thermal loads cannot both act (M5.2, ADR-065): a heat flux, heat flow,
 * convection or radiation on a face a fixed temperature holds (the fixed temperature sets the
 * temperature there, so the load would have no effect), two convections or two radiations on one
 * face (the solver would keep one without saying which), and any thermal condition on a face a
 * perfectly insulated item names (M21.9, ADR-312: no heat crosses it). Heat fluxes and heat flows
 * on one face add up. Each message belongs to the later of the two loads, an insulated item's to
 * the item.
 */
export function faceHeatConflicts(spec: SimulationSpec): SpecProblem[] {
  const held = new Map<number, string>();
  for (const load of spec.loads) {
    if (load.type === "fixed_temperature") for (const face of load.faces) if (!held.has(face)) held.set(face, load.name);
  }
  const seen = new Map<string, string>();
  const out: SpecProblem[] = [];
  for (const load of spec.loads) {
    if (load.type !== "heat_flux" && load.type !== "heat_flow" && load.type !== "convection" && load.type !== "radiation") continue;
    const kind = loadKinds[load.type];
    for (const face of load.faces) {
      const fixed = held.get(face);
      if (fixed !== undefined) {
        out.push({
          item: load.id,
          message: `${kind} "${load.name}" acts on face ${face}, which fixed temperature "${fixed}" holds, so it would have no effect. Remove the face from one of them.`,
        });
        continue;
      }
      if (load.type === "heat_flux" || load.type === "heat_flow") continue;
      const key = `${load.type}:${face}`;
      const other = seen.get(key);
      if (other === undefined) {
        seen.set(key, load.name);
      } else {
        out.push({
          item: load.id,
          message: `${kind} "${other}" and "${load.name}" both act on face ${face}. Give each face one ${kind.toLowerCase()}; combine them into one if both are meant.`,
        });
      }
    }
  }
  for (const load of spec.loads) {
    if (load.type !== "insulated") continue;
    for (const face of load.faces) {
      // Heat crosses a face only by a thermal condition on it; a structural load there is no conflict.
      const other = spec.loads.find(
        (x) =>
          (x.type === "fixed_temperature" || x.type === "heat_flux" || x.type === "heat_flow" || x.type === "convection" || x.type === "radiation") &&
          x.faces.includes(face),
      );
      if (other === undefined) continue;
      const verb = other.type === "fixed_temperature" ? "holds" : "acts on";
      out.push({
        item: load.id,
        message: `Perfectly insulated "${load.name}" names face ${face}, which ${loadKinds[other.type].toLowerCase()} "${other.name}" ${verb}, so heat crosses it. Remove the face from one of them.`,
      });
    }
  }
  return out;
}
