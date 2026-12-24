// SPDX-License-Identifier: AGPL-3.0-or-later
// Pure helpers for the setup tree (M1.5): adding, changing and removing SimulationSpec items,
// and the complete / incomplete / error mark of each tree item. The marks say what an item
// still needs in plain language; the full pre-run list beside the Run button is preRunProblems
// in packages/spec (M1.12).

import {
  type AxisPoint,
  specSolver,
  type AnalysisType,
  nextSelectionId,
  type SavedSelection,
  savedSelections,
  type SelectionEntity,
  selectionNouns,
  withoutSelection,
  withSelections,
  type BondStatus,
  type Axes,
  type CoordinateSystem,
  type Formula,
  bodyLabels,
  bondKey,
  cylindricalDirections,
  displacementAxes,
  followsTwiceMessages,
  hasBodyLoad,
  hasProperty,
  faceHeatConflicts,
  hasTemperatureChange,
  type IsotropicMaterial,
  isModal,
  isThermal,
  DEFAULT_MODES,
  DEFAULT_SOLVER,
  type Load,
  type LocalMeshScope,
  type LocalMeshSize,
  forceScope,
  loadHasFaces,
  loadKinds,
  localScopes,
  sizingSetMissing,
  type JobWait,
  type MeshView,
  movesByDisplacement,
  chosenMeshId,
  type MeshSettings,
  type NamedMesh,
  namedMeshes,
  withMeshes,
  type Quantity,
  type RunView,
  type SimulationSpec,
  type Support,
  sameMeshSettings,
  supportEdges,
  holdsEdges,
  setsTemperature,
  simulationSpecProblems,
  systemAxes,
  solvesTemperature,
  frozenBonds,
  specBonds,
  temperatureFormulaProblems,
  temperaturesByFormula,
  supportKinds,
  type TopologyTags,
  thermalBodyMessages,
  unheldBodies,
  unreachedBodies,
  unheldBodyMessages,
  wrongAnalysisMessage,
  materialTables,
  propertyTable,
  tableProblems,
  usesTable,
  solvedSetup,
  loadCaseProblems,
  type LoadCase,
  type LoadCombination,
} from "@clearfea/spec";
import { type JobPhase, jobPhase, waitingText } from "../jobs/waitWords";
import { toSi } from "../units/convert";
import { controlsOf, freeNumber, hasGlobalSize, withoutControl } from "./meshControls";

/**
 * The types of support the setup offers (M1.5 fixed; M2.2 prescribed displacement, frictionless;
 * M2.6 elastic; M21.2 cylindrical).
 */
export type SupportType = Support["type"];

/**
 * The types of load the setup offers (M1.5 pressure; M2.3 force, gravity, centrifugal; M2.4 remote;
 * M2.5 hydrostatic; M2.7 temperature change; M5.1 fixed temperature; M5.2 heat flux, convection,
 * radiation, heat generation).
 */
export type LoadType = Load["type"];

/**
 * A tree item's status mark (SPEC 13.6): complete, required input missing, an error, or suppressed:
 * left out of the mesh and the solve (M19.12d, ADR-208), which is no problem and so never the
 * worst of a group's marks.
 */
export type Mark = "complete" | "incomplete" | "error" | "suppressed";

/** A tree item's mark and the reasons for it, worst first. */
export interface ItemStatus {
  mark: Mark;
  notes: string[];
}

/** The groups of the setup tree. Items are addressed by their spec id. */
export type Group = "materials" | "supports" | "loads";

/**
 * The fixed nodes of an open simulation's tree, by the id their panel opens with (M19.15,
 * ADR-187). The ids are the ones the panels, marks and commands already use; only the order and
 * the names follow SPEC 2.1.
 */
export type TreeNodeId =
  | "analysis"
  | "bodies"
  | "selections"
  | "bonds"
  | "meshes"
  | "materials"
  | "supports"
  | "loads"
  | "control"
  | "outputs"
  | "runs"
  | "report";

/** What SPEC 2.1 calls each fixed node. Report is not in 2.1's list and keeps its name (ADR-187). */
export const TREE_NAMES: Readonly<Record<TreeNodeId, string>> = {
  analysis: "Analysis settings",
  bodies: "Geometry",
  selections: "Saved selections",
  bonds: "Connections",
  meshes: "Mesh",
  materials: "Materials",
  supports: "Supports",
  loads: "Loads",
  control: "Solver",
  outputs: "Output requests",
  runs: "Runs",
  report: "Report",
};

/** The order of the fixed nodes (SPEC 2.1), with Report last. */
export const TREE_ORDER: readonly TreeNodeId[] = [
  "analysis",
  "bodies",
  "selections",
  "bonds",
  "meshes",
  "materials",
  "supports",
  "loads",
  "control",
  "outputs",
  "runs",
  "report",
];

/** What a steady-state thermal analysis calls its loads node (SPEC 2.1). */
export const THERMAL_CONDITIONS = "Thermal conditions";

/** A fixed node of the open simulation's tree, as the tree draws it. */
export interface TreeNode {
  id: TreeNodeId;
  name: string;
}

/**
 * The open simulation's fixed nodes in SPEC 2.1's order: Analysis settings, Geometry, Saved
 * selections (M20.10d), Connections, Mesh, Materials, Supports, Loads, Solver, Output requests, Runs, then Report. The tree shows only the
 * nodes the analysis type uses (2.1): Connections with more than one body; no Supports in a
 * steady-state thermal analysis and no Loads in a modal one, unless items are left to delete; a
 * steady-state thermal analysis calls its loads Thermal conditions. Output requests (M21.9,
 * ADR-312) follow Solver for the analyses with a static step, whose results they choose;
 * preparations join with the task that builds them (M20.10b).
 */
export function treeNodes(spec: SimulationSpec): TreeNode[] {
  const shown: Record<TreeNodeId, boolean> = {
    analysis: true,
    bodies: true,
    selections: true,
    bonds: spec.bodies.length > 1,
    meshes: true,
    materials: true,
    supports: !isThermal(spec) || spec.supports.length > 0,
    loads: !isModal(spec) || spec.loads.length > 0,
    control: true,
    outputs: spec.analysis === "linear_static" || spec.analysis === "thermal_stress",
    runs: true,
    report: true,
  };
  return TREE_ORDER.filter((id) => shown[id])
    .map((id) => ({ id, name: treeName(id, spec) ?? TREE_NAMES[id] }));
}

/** The name the tree gives a fixed node, or null when the id names none. */
export function treeName(id: string, spec: Pick<SimulationSpec, "analysis"> | null): string | null {
  if (!Object.hasOwn(TREE_NAMES, id)) return null;
  if (id === "loads" && spec !== null && isThermal(spec)) return THERMAL_CONDITIONS;
  return TREE_NAMES[id as TreeNodeId];
}

/**
 * Whether the tree shows Coordinate systems under Geometry (SPEC 2.1): not for a steady-state
 * thermal analysis, which has no directions, unless it still lists some.
 */
export function showsCoordinateSystems(spec: SimulationSpec): boolean {
  return !isThermal(spec) || (spec.coordinateSystems ?? []).length > 0;
}

/**
 * The tree item of a body (M4.1). Bodies are not spec items with ids; a colon cannot appear in a
 * spec id, so these never clash with one.
 */
export function bodyItem(tag: number): string {
  return `body:${tag}`;
}

/** The body tag of a tree item from bodyItem, or null. */
export function bodyOf(item: string): number | null {
  const match = /^body:(\d+)$/.exec(item);
  return match ? Number(match[1]) : null;
}

// A suppressed item ranks below a complete one: it neither stops a run nor marks its group.
const rank: Record<Mark, number> = { suppressed: -1, complete: 0, incomplete: 1, error: 2 };

/**
 * The worst of several marks, with the notes of those that have it: a group's mark from its items'.
 * Suppressed items count for nothing, so a group of them alone is complete.
 */
export function worst(statuses: readonly ItemStatus[]): ItemStatus {
  let mark: Mark = "complete";
  for (const status of statuses) if (rank[status.mark] > rank[mark]) mark = status.mark;
  return { mark, notes: statuses.filter((s) => s.mark === mark).flatMap((s) => s.notes) };
}

function status(errors: readonly string[], missing: readonly string[]): ItemStatus {
  if (errors.length > 0) return { mark: "error", notes: [...errors] };
  if (missing.length > 0) return { mark: "incomplete", notes: [...missing] };
  return { mark: "complete", notes: [] };
}

/** What a suppressed body's row says (SPEC 13.6, M19.12d). */
export const SUPPRESSED_NOTE = "Suppressed: left out of the mesh and the solve.";

/** What a suppressed support's or load's row says (SPEC 8.2, 9.2; M21.9, ADR-312). */
export const SUPPRESSED_ITEM_NOTE = "Suppressed: left out of the solve.";

/** The mark of a suppressed support or load (M21.9): it counts for nothing in its group, as a suppressed body. */
export const SUPPRESSED_ITEM_STATUS: ItemStatus = { mark: "suppressed", notes: [SUPPRESSED_ITEM_NOTE] };

/** The mark of a suppressed body's row (SPEC 13.6): struck through, counting for nothing in its group. */
export const SUPPRESSED_STATUS: ItemStatus = { mark: "suppressed", notes: [SUPPRESSED_NOTE] };

/**
 * The bodies of the setup left out of the mesh and the solve (SPEC 3.1 "suppress", 13.6; M19.12d,
 * ADR-208): the bodies whose rows carry the suppressed mark. Suppress body (M20.10c) is a step of
 * the preparation's recipe (SPEC 3.8 rule 2), which takes the body out of the model, so a setup on
 * that preparation does not list it and no body of a setup is left out: the tree's suppressed rows
 * come from the recipe (`suppressedBodies` in geometry/prepSteps.ts) with SUPPRESSED_STATUS. The
 * set stays for a caller that names bodies, as the tests do.
 */
export function bodiesLeftOut(_spec: SimulationSpec): ReadonlySet<number> {
  return new Set();
}

/**
 * Marks for every item and group of the tree, keyed by item id or group name. `leftOut` names the
 * bodies left out of the mesh and the solve (bodiesLeftOut): their rows are suppressed, and they
 * are not asked for a material.
 */
export function setupStatus(
  spec: SimulationSpec,
  topology?: TopologyTags,
  leftOut: ReadonlySet<number> = bodiesLeftOut(spec),
): Map<string, ItemStatus> {
  const errors = new Map<string, string[]>();
  for (const problem of simulationSpecProblems(spec, topology)) {
    errors.set(problem.item, [...(errors.get(problem.item) ?? []), problem.message]);
  }
  // Thermal loads on a face that cannot take them (M5.2) are errors of the later load; a
  // suppressed one is not solved, so it meets no other (M21.9), as the checks before a run read it.
  if (solvesTemperature(spec)) {
    for (const problem of faceHeatConflicts(solvedSetup(spec))) errors.set(problem.item, [...(errors.get(problem.item) ?? []), problem.message]);
  }
  // Load cases (M21.4, ADR-317): what stops them being solved marks the load case, the
  // combination or the load it is about, in the deck generator's words, as the checks before a
  // run read them (a suppressed load is in no load case's way).
  for (const problem of loadCaseProblems(solvedSetup(spec), movesByDisplacement(spec))) {
    errors.set(problem.item, [...(errors.get(problem.item) ?? []), problem.message]);
  }
  const errorsOf = (item: string) => errors.get(item) ?? [];
  const result = new Map<string, ItemStatus>();
  // The analysis type (M5.1) always has one of its values; a thermal stress analysis (M5.4)
  // needs its stress-free temperature, and with its temperatures given by a formula (M21.14,
  // ADR-293) the formula, which must read.
  const thermalStress = spec.analysis === "thermal_stress";
  const byFormula = temperaturesByFormula(spec);
  // A modal analysis (M6.1, ADR-070) needs its number of modes.
  const modal = isModal(spec);
  const formulaEmpty = byFormula && /^[ \t\n\r]*$/.test(spec.temperatureField?.formula.expression ?? "");
  const formulaErrors: string[] = [];
  if (byFormula && !formulaEmpty) temperatureFormulaProblems(spec, (_, message) => formulaErrors.push(message));
  result.set(
    "analysis",
    status(
      [...errorsOf("analysis"), ...formulaErrors],
      [
        ...(thermalStress && (spec.stressFreeTemperature ?? null) === null ? ["Enter the stress-free temperature."] : []),
        ...(formulaEmpty ? ["Enter the temperature formula."] : []),
        ...(modal && (spec.modes ?? null) === null ? ["Enter the number of modes."] : []),
      ],
    ),
  );
  result.set("outputs", status(errorsOf("outputs"), []));
  // A steady-state thermal analysis (M5.1, ADR-064) needs conductivities and fixed temperatures;
  // supports and structural loads have no effect in it, as preRunProblems says. A thermal stress
  // analysis needs what both steps need.
  const thermal = isThermal(spec);

  const bodyLoad = hasBodyLoad(spec);
  const temperatureChange = hasTemperatureChange(spec);
  const materials = spec.materials.map((m) => {
    const missing: string[] = [];
    // A table stands in for the single value where temperatures are solved (M5.5, ADR-068).
    if (thermal) {
      if (!hasProperty(spec, m, "thermalConductivity")) {
        missing.push("Enter the thermal conductivity; a steady-state thermal analysis needs it.");
      }
    } else if (modal) {
      // Single values only: tables are read where temperatures are solved (ADR-068).
      if ((m.youngsModulus ?? null) === null) missing.push("Enter Young's modulus.");
      if ((m.poissonsRatio ?? null) === null) missing.push("Enter Poisson's ratio.");
      if ((m.density ?? null) === null) missing.push("Enter the density; a modal analysis needs it for the mass.");
    } else {
      // A formula's temperatures conduct no heat (M21.14, ADR-293).
      if (thermalStress && !byFormula && !hasProperty(spec, m, "thermalConductivity")) {
        missing.push("Enter the thermal conductivity; a thermal stress analysis needs it.");
      }
      if (!hasProperty(spec, m, "youngsModulus")) missing.push("Enter Young's modulus.");
      if (!hasProperty(spec, m, "poissonsRatio")) missing.push("Enter Poisson's ratio.");
      if (bodyLoad && (m.density ?? null) === null) missing.push("Enter the density; gravity, an acceleration and a rotational velocity need it.");
      if (thermalStress && !hasProperty(spec, m, "thermalExpansion")) {
        missing.push("Enter the thermal expansion; a thermal stress analysis needs it.");
      } else if (temperatureChange && (m.thermalExpansion ?? null) === null) {
        missing.push("Enter the thermal expansion; the temperature change needs it.");
      }
    }
    for (const t of materialTables) {
      const table = propertyTable(m, t.value);
      if (table === null || !usesTable(spec, m, t.value) || (thermal && t.value !== "thermalConductivity")) continue;
      if (byFormula && t.value === "thermalConductivity") continue;
      missing.push(...tableProblems(table, t.value, `The ${t.label} table`));
    }
    const s = status(errorsOf(m.id), missing);
    result.set(m.id, s);
    return s;
  });
  // Bodies (M4.1): each body's row is incomplete until it has a material; problems with the body
  // list (an unknown material, a body listed twice) mark the group.
  // A body no support or bond reaches (M4.4) is incomplete too, and so is the group.
  const labels = topology ? bodyLabels(topology, spec.bodies) : new Map<number, string>();
  // A thermal analysis has no supports, so no body is "unheld"; its body messages are its own.
  // A body no support holds in a modal analysis vibrates freely (ADR-070).
  const unheld = new Set(thermal || modal ? [] : unheldBodies(spec, topology).flat());
  // A body no load sets the temperature of, directly or through bonds (M5.6), in an analysis
  // that solves temperatures.
  const unset = new Set(
    solvesTemperature(spec) ? unreachedBodies(spec, topology, spec.loads.filter(setsTemperature).flatMap((l) => l.faces)).flat() : [],
  );
  for (const b of spec.bodies) {
    if (leftOut.has(b.tag)) {
      result.set(bodyItem(b.tag), { mark: "suppressed", notes: [SUPPRESSED_NOTE] });
      continue;
    }
    const missing =
      b.material !== null
        ? []
        : spec.materials.length === 0
          ? ["Add a material under Materials, then pick it here."]
          : ["Pick its material."];
    if (unheld.has(b.tag)) {
      missing.push("No support holds it and no bond joins it to a held body. Add a support on one of its faces.");
    }
    if (unset.has(b.tag)) {
      missing.push(
        "No fixed temperature, convection or radiation sets its temperature and no bond joins it to a body that has one. Add one on one of its faces.",
      );
    }
    result.set(bodyItem(b.tag), status([], missing));
  }
  const unassigned = spec.bodies.filter((b) => b.material === null && !leftOut.has(b.tag)).map((b) => labels.get(b.tag) ?? `Body ${b.tag}`);
  const bodiesMissing =
    unassigned.length === 0
      ? []
      : spec.materials.length === 0
        ? ["Add a material under Materials, then pick each body's material here."]
        : [`Pick a material for ${unassigned.join(", ")}.`];
  const bodyMessages = thermal
    ? thermalBodyMessages(spec, topology)
    : modal
      ? []
      : [...(thermalStress ? thermalBodyMessages(spec, topology) : []), ...unheldBodyMessages(spec, topology)];
  result.set("bodies", status(errorsOf("bodies"), [...bodiesMissing, ...bodyMessages]));
  // Bonds (M4.2): incomplete while a detected bond awaits review. Detected bonds are tied all the
  // same, so this is a reminder, not something a run waits for.
  // A face the user set to follow in two bonds is an Error that stops the run (SPEC 7.1 UX item 3, M20.27).
  const unreviewed = specBonds(spec, topology).filter((b) => b.status === "detected").length;
  result.set(
    "bonds",
    status(
      [...errorsOf("bonds"), ...followsTwiceMessages(spec, topology)],
      unreviewed === 0
        ? []
        : [`Review ${unreviewed === 1 ? "the detected bond" : `${unreviewed} detected bonds`}: accept or remove each. Bonds not removed are tied.`],
    ),
  );
  result.set("materials", worst([status([], spec.materials.length === 0 ? ["Add a material."] : []), ...materials]));

  // Coordinate systems (M16.1, ADR-138): each needs its origin and both directions. The group
  // is complete without any; items along the global axes need none.
  const systems = (spec.coordinateSystems ?? []).map((c) => {
    const missing = [
      ...(displacementAxes.some((axis) => c.origin[axis] === null) ? ["Enter the origin."] : []),
      ...(displacementAxes.some((axis) => c.xDirection[axis] === null) ? ["Enter the x direction."] : []),
      ...(displacementAxes.some((axis) => c.xyDirection[axis] === null) ? ["Enter the direction in the x-y plane."] : []),
    ];
    const s = status(errorsOf(c.id), missing);
    result.set(c.id, s);
    return s;
  });
  result.set("coordinates", worst([status([], []), ...systems]));

  // Load cases and combinations (M21.4): one node for them all, marked by the worst of them.
  const caseStatuses = [...(spec.loadCases ?? []), ...(spec.combinations ?? [])].map((c) => {
    const s = status(errorsOf(c.id), []);
    result.set(c.id, s);
    return s;
  });
  result.set("loadCases", worst([status(errorsOf("loadCases"), []), ...caseStatuses]));

  // Saved selections (M20.10d, ADR-231): each needs what it holds. The group is complete without any.
  const selections = savedSelections(spec).map((s) => {
    const item = status(errorsOf(s.id), s.tags.length === 0 ? [`Pick the ${selectionNouns[s.entity].many} it holds.`] : []);
    result.set(s.id, item);
    return item;
  });
  result.set("selections", worst([status([], []), ...selections]));

  const supports = spec.supports.map((s) => {
    const missing: string[] = [];
    // A fixed support or prescribed displacement may hold edges instead of faces (ADR-105).
    if (s.faces.length === 0 && supportEdges(s).length === 0) {
      missing.push(
        {
          fixed: "Pick the faces or edges to fix.",
          displacement: "Pick the faces or edges to move.",
          frictionless: "Pick the flat faces it holds.",
          symmetry: "Pick the flat faces of the plane of symmetry.",
          elastic: "Pick the faces it supports.",
          cylindrical: "Pick the cylindrical faces it holds.",
        }[s.type],
      );
    }
    if (s.type === "elastic" && s.stiffness === null) missing.push("Enter the foundation stiffness.");
    if (s.type === "cylindrical" && cylindricalDirections.every((direction) => s[direction] === "free")) {
      missing.push("Fix at least one direction; the radial, tangential and axial are all free.");
    }
    if (s.type === "displacement") {
      for (const axis of displacementAxes) {
        if (s[axis] === null) missing.push(`Enter the ${axis} displacement or set it free.`);
      }
      const moving = displacementAxes.filter((axis) => {
        const c = s[axis];
        return c !== null && c !== "free" && c.value !== 0;
      });
      if (modal && moving.length > 0) {
        missing.push("A modal analysis holds the faces where they are: set every component to 0 or free.");
      }
      if (displacementAxes.every((axis) => s[axis] === "free")) {
        missing.push("Give at least one component a value; every one is free.");
      }
    }
    // Supports belong to a linear static analysis; as preRunProblems does, wrongAnalysisMessage
    // is asked about them only in a thermal one. A suppressed support is left out of the solve
    // (M21.9, ADR-312): it shows its own mark, and an error of its values still shows.
    const item =
      s.suppressed === true && errorsOf(s.id).length === 0
        ? SUPPRESSED_ITEM_STATUS
        : status(thermal ? withWrongAnalysis(spec, s, errorsOf(s.id)) : errorsOf(s.id), missing);
    result.set(s.id, item);
    return item;
  });
  // A modal analysis runs without supports too: the bodies vibrate freely (ADR-070).
  const needsSupport = !thermal && !modal && !spec.supports.some((s) => s.suppressed !== true);
  result.set("supports", worst([status([], needsSupport ? ["Add a support."] : []), ...supports]));

  const loads = spec.loads.map((l) => {
    const item =
      l.suppressed === true && errorsOf(l.id).length === 0
        ? SUPPRESSED_ITEM_STATUS
        : status(withWrongAnalysis(spec, l, errorsOf(l.id)), loadMissing(l));
    result.set(l.id, item);
    return item;
  });
  // A prescribed displacement other than zero loads the part by itself (ADR-039).
  // A thermal setup needs a load that sets the temperature (M5.2, ADR-065).
  const temperatures = solvesTemperature(spec);
  // A modal analysis has no loads (ADR-070); the formula's temperatures load the part by
  // themselves (M21.14).
  const solved = solvedSetup(spec);
  const needsLoad = modal || byFormula
    ? false
    : temperatures
      ? !solved.loads.some(setsTemperature)
      : solved.loads.length === 0 && !movesByDisplacement(solved);
  const addLoadNote = temperatures ? "Add a fixed temperature, convection or radiation." : "Add a load.";
  result.set("loads", worst([status([], needsLoad ? [addLoadNote] : []), ...loads]));

  // Each named mesh (M15.2) by its id; the one runs use also as "mesh", and the Meshes group
  // takes its mark, since the others do not stop a run.
  const chosen = chosenMeshId(spec);
  for (const mesh of namedMeshes(spec)) {
    // What the sizing set's items still miss (M20.4c), on the item that misses it (M20.10f).
    const missingOf = new Map<string, string[]>();
    for (const m of sizingSetMissing(mesh)) missingOf.set(m.item, [...(missingOf.get(m.item) ?? []), m.message]);
    const settings = status(
      errorsOf(mesh.id === chosen ? "mesh" : mesh.id),
      // With the sizing set (M20.4c), no size means the maximum that fineness gives.
      hasGlobalSize(mesh) ? [] : ["Enter a global mesh size."],
    );
    const global = mesh.size;
    const items = controlsOf(mesh).map((control) => {
      const item = control.item;
      const missing: string[] = [...(missingOf.get(item.id) ?? [])];
      const errors = errorsOf(item.id);
      if (control.kind === "local") {
        const local = control.item;
        const picked = local.scope === "vertices" ? (local.points ?? []).length : local.tags.length;
        if (picked === 0) missing.push(`Pick the ${localScopes[local.scope].many} to refine.`);
        if (local.size === null) missing.push("Enter the local size.");
        // Local sizes make the mesh finer (ADR-045); the worker refuses a larger one too.
        if (errors.length === 0 && local.size !== null && global !== null && larger(local.size, global)) {
          errors.push("The local size is larger than the global size. Enter one no larger, or make the global size larger.");
        }
      }
      if (control.kind === "region" && errors.length === 0 && control.item.size !== null && global !== null && larger(control.item.size, global)) {
        errors.push("The size inside the region is larger than the global size. Enter one no larger, or make the global size larger.");
      }
      const s = status(errors, missing);
      result.set(item.id, s);
      return s;
    });
    const s = worst([settings, ...items]);
    result.set(mesh.id, s);
    if (mesh.id === chosen) result.set("mesh", s);
  }
  result.set("meshes", result.get("mesh") ?? { mark: "incomplete", notes: [] });
  return result;
}

/** An item's errors, with why it does not belong to the analysis type when it does not (M5.1). */
function withWrongAnalysis(spec: SimulationSpec, item: Support | Load, errors: readonly string[]): string[] {
  const wrong = wrongAnalysisMessage(spec, item);
  return wrong === null ? [...errors] : [...errors, wrong];
}

/** Where a thermal stress analysis takes its temperatures (M21.14, ADR-293). */
export type TemperatureSource = "thermal_step" | "formula";

/**
 * The setup with its temperatures solved by the thermal step (no field) or given by `formula`, a
 * formula entered before or a new empty one in the given units (M21.14, ADR-293). The loads stay:
 * a thermal load the formula makes useless is marked until deleted, as after a change of analysis.
 */
export function setTemperatureSource(spec: SimulationSpec, source: TemperatureSource, formula: Formula): SimulationSpec {
  return { ...spec, temperatureField: source === "formula" ? { type: "formula", formula } : null };
}

/**
 * Sets the analysis type (M5.1). Items that do not belong to it stay, marked, until deleted.
 *
 * The equation solver follows the type where nobody picked it (M22.28, ADR-410). A modal analysis
 * cannot use PaStiX, the other types' default: the setup then names no solver, which reads as
 * SPOOLES (`specSolver`), until the type changes again or the user picks one. So a solver the
 * setup names in a modal analysis is one somebody picked, and it is kept through any change: an
 * iterative one too, which the checks before a run say a modal analysis cannot use.
 */
export function setAnalysis(spec: SimulationSpec, analysis: AnalysisType): SimulationSpec {
  const { solver: named, ...rest } = spec;
  if (analysis === "modal") {
    // The default number of modes to start with (M6.1); it stays when the type changes.
    const modal = { ...rest, analysis, modes: spec.modes ?? DEFAULT_MODES };
    return named === undefined || named === DEFAULT_SOLVER ? modal : { ...modal, solver: named };
  }
  const solver = named ?? (spec.analysis === "modal" ? DEFAULT_SOLVER : undefined);
  return solver === undefined ? { ...rest, analysis } : { ...rest, analysis, solver };
}

/** True when length a is larger than length b; false when either unit is unknown. */
function larger(a: Quantity, b: Quantity): boolean {
  try {
    return toSi(a.value, a.unit, "length") > toSi(b.value, b.unit, "length") * (1 + 1e-9);
  } catch {
    return false;
  }
}

/** How a load is named in "Pick the faces the … acts on." */
const loadNoun: Record<LoadType, string> = {
  pressure: "pressure",
  force: "force",
  remote: "remote load",
  hydrostatic: "hydrostatic pressure",
  pressure_formula: "pressure",
  bearing: "bearing load",
  line: "line load",
  gravity: "gravity",
  acceleration: "acceleration",
  centrifugal: "rotational velocity",
  temperature: "temperature change",
  fixed_temperature: "fixed temperature",
  heat_flux: "heat flux",
  heat_flow: "heat flow",
  convection: "convection",
  radiation: "radiation",
  heat_generation: "heat generation",
  insulated: "insulation",
};

/** The three components of a load along the axes, each a value or not entered yet. */
export type Components = Record<(typeof displacementAxes)[number], Quantity | null>;

const NONE_REFUSED: ReadonlySet<keyof Components> = new Set();

/** Whether a component is entered and is not 0. */
const acts = (q: Quantity | null) => q !== null && q.value !== 0;

/**
 * What entering one component of a vector changes (M22.21, ADR-400): the component, and, once one
 * of the three has a value other than 0, every empty one, which is then 0 and is stored so: the
 * solver's input is written from the setup alone. A component emptied while another has a value
 * is 0 too. A 0 typed by itself fills in nothing, since it may be the first of three. `unit` is
 * the unit of a component that never had one. A component of `refused` shows a text that is no
 * value ("1,250"): it is not empty, so it stays without a value and the load incomplete.
 */
export function componentChanges(
  values: Components,
  axis: keyof Components,
  value: Quantity | null,
  unit: string,
  refused: ReadonlySet<keyof Components> = NONE_REFUSED,
): Partial<Components> {
  const next: Components = { x: values.x, y: values.y, z: values.z, [axis]: value };
  const changes: Partial<Components> = { [axis]: value };
  if (!displacementAxes.some((a) => acts(next[a]))) return changes;
  for (const a of displacementAxes) if (next[a] === null && !refused.has(a)) changes[a] = { value: 0, unit: values[a]?.unit ?? unit };
  return changes;
}

/**
 * The other of a remote load's two vectors once this one has a value (M22.21): a force entered
 * alone has a moment of 0, and a moment a force of 0. Null where the other is entered already.
 * A component of the other in `refused` stays without a value, as in `componentChanges`.
 */
export function otherVector(
  changed: Components,
  other: Components,
  unit: string,
  refused: ReadonlySet<keyof Components> = NONE_REFUSED,
): Components | null {
  if (!displacementAxes.some((a) => acts(changed[a])) || displacementAxes.some((a) => other[a] !== null)) return null;
  const zero = (axis: keyof Components) => (refused.has(axis) ? null : { value: 0, unit });
  return { x: zero("x"), y: zero("y"), z: zero("z") };
}

/** What a vector entered by components still needs, as one note; `what` names it ("the force"). */
function componentsMissing(values: Components, what: string): string[] {
  const missing = displacementAxes.filter((axis) => values[axis] === null);
  if (missing.length === 0) return [];
  if (missing.length === displacementAxes.length) return [`Enter ${what}: at least one component.`];
  return [`Enter the ${missing.join(" and ")} ${missing.length === 1 ? "component" : "components"} (0 for none).`];
}

/** What a load still needs before a run, as the tree item's notes. */
function loadMissing(load: Load): string[] {
  const missing: string[] = [];
  if (load.type === "fixed_temperature") {
    if (load.faces.length === 0) missing.push("Pick the faces to hold at the temperature.");
    if (load.temperature === null) missing.push("Enter the temperature.");
    return missing;
  }
  if (load.type === "insulated") {
    if (load.faces.length === 0) missing.push("Pick the faces no heat crosses.");
    return missing;
  }
  if (load.type === "force" && forceScope(load) !== "faces") {
    const scope = forceScope(load);
    if ((scope === "edges" ? (load.edges ?? []) : (load.points ?? [])).length === 0) {
      missing.push(`Pick the ${scope} the force acts on.`);
    }
  } else if (loadHasFaces(load) && load.faces.length === 0) {
    missing.push(`Pick the faces the ${loadNoun[load.type]} acts on.`);
  }
  if (load.type === "pressure") {
    if (load.magnitude === null) missing.push("Enter the pressure.");
  } else if (load.type === "force" || load.type === "gravity" || load.type === "acceleration") {
    missing.push(...componentsMissing(load, load.type === "force" ? "the force" : "the acceleration"));
  } else if (load.type === "remote") {
    if (displacementAxes.some((axis) => load.point[axis] === null)) missing.push("Enter the reference point.");
    if (displacementAxes.every((axis) => load.force[axis] === null && load.moment[axis] === null)) {
      missing.push("Enter the force or the moment: at least one component.");
    } else {
      if (displacementAxes.some((axis) => load.force[axis] === null)) missing.push("Enter the force (0 for none).");
      if (displacementAxes.some((axis) => load.moment[axis] === null)) missing.push("Enter the moment (0 for none).");
    }
  } else if (load.type === "hydrostatic") {
    if (load.fluidDensity === null) missing.push("Enter the fluid density.");
    if (displacementAxes.some((axis) => load.gravity[axis] === null)) missing.push("Enter the gravity (0 for none).");
    if (displacementAxes.some((axis) => load.freeSurface[axis] === null)) missing.push("Enter a point on the free surface.");
  } else if (load.type === "pressure_formula") {
    if (/^[ \t\n\r]*$/.test(load.formula.expression)) missing.push("Enter the pressure formula.");
  } else if (load.type === "bearing" || load.type === "line") {
    if (load.type === "line" && load.edges.length === 0) missing.push("Pick the edges the line load acts on.");
    missing.push(...componentsMissing(load, load.type === "line" ? "the force per length" : "the force"));
  } else if (load.type === "temperature") {
    if (load.change === null) missing.push("Enter the temperature change (negative for cooling).");
  } else if (load.type === "heat_flux") {
    if (load.flux === null) missing.push("Enter the heat flux (negative for heat leaving).");
  } else if (load.type === "heat_flow") {
    if (load.flow === null) missing.push("Enter the heat flow (negative for heat leaving).");
  } else if (load.type === "convection") {
    if (load.coefficient === null) missing.push("Enter the convection coefficient.");
    if (load.ambientTemperature === null) missing.push("Enter the ambient temperature.");
  } else if (load.type === "radiation") {
    if (load.emissivity === null) missing.push("Enter the emissivity.");
    if (load.ambientTemperature === null) missing.push("Enter the ambient temperature.");
  } else if (load.type === "heat_generation") {
    if (load.bodies.length === 0) missing.push("Pick the bodies that produce the heat.");
    if (load.power === null) missing.push("Enter the heat generation.");
  } else if (load.type === "centrifugal") {
    if (load.angularVelocity === null) missing.push("Enter the angular velocity.");
    if (displacementAxes.some((axis) => load.axisPoint[axis] === null)) missing.push("Enter a point on the axis.");
    if (displacementAxes.some((axis) => load.axisDirection[axis] === null)) missing.push("Enter the axis direction.");
  }
  return missing;
}

/** Why a mesh made before supports on edges cannot be used by one (ADR-105), or by a line load (M21.3). */
export const EDGES_NOT_KEPT =
  "A support holds an edge or a line load acts on one, and this mesh was made before ClearFEA kept edges. Generate the mesh again.";

/** What the Mesh item says of a mesh being made with other settings than the panel's (M24.36). */
const CHANGED_WHILE_MESHING =
  "The mesh settings changed after this mesh was started. Wait for it to finish or cancel it, then generate the mesh again.";

const MAKING_NOTES: Record<JobPhase, (wait: JobWait | null) => string> = {
  waiting: (wait) => `The mesh is not started yet. ${waitingText(wait)}.`,
  working: () => "The mesh is being made.",
  cancelling: () => "The mesh is being cancelled.",
};

/** True when the mesh was made with the spec's current mesh settings (size, order, local sizes). */
export function meshIsCurrent(spec: SimulationSpec, mesh: MeshView | null): boolean {
  // A support on edges needs a mesh that keeps its edges (ADR-105); an older mesh is made again.
  return mesh !== null && sameMeshSettings(spec, mesh) && (mesh.edgesKept || !holdsEdges(spec));
}

/**
 * The Mesh item's mark once the simulation's mesh is known: its settings' mark from
 * setupStatus, then whether a mesh exists for those settings. While the mesh is being made, `wait`
 * says whether it waits, is meshed or is being cancelled (M24.36).
 */
export function meshStatus(settings: ItemStatus, spec: SimulationSpec, mesh: MeshView | null, wait: JobWait | null = null): ItemStatus {
  if (settings.mark !== "complete") return settings;
  // A cancelled mesh is no mesh: what is left to do is to generate one.
  if (mesh === null || mesh.status === "cancelled") return { mark: "incomplete", notes: ["Generate the mesh."] };
  if (mesh.status === "meshing" && !meshIsCurrent(spec, mesh)) return { mark: "incomplete", notes: [CHANGED_WHILE_MESHING] };
  if (!sameMeshSettings(spec, mesh)) {
    return { mark: "incomplete", notes: ["The mesh settings changed after the mesh was made. Generate the mesh again."] };
  }
  if (!meshIsCurrent(spec, mesh)) {
    return { mark: "incomplete", notes: [EDGES_NOT_KEPT] };
  }
  if (mesh.status === "meshing") return { mark: "incomplete", notes: [MAKING_NOTES[jobPhase(wait)](wait)] };
  if (mesh.status === "failed") return { mark: "error", notes: [mesh.problem ?? "Meshing failed."] };
  return settings;
}

/** The smallest n for which `${prefix}-${n}` is not an id in the spec. */
function nextNumber(spec: SimulationSpec, prefix: string): number {
  return freeNumber(spec, prefix);
}

/**
 * Adds a local coordinate system (M16.1, ADR-138), starting as the global axes at the origin, with
 * the origin's coordinates in `lengthUnit` (the project's), so only what differs needs entering.
 */
export function addCoordinateSystem(spec: SimulationSpec, lengthUnit: string): { spec: SimulationSpec; id: string } {
  const n = nextNumber(spec, "cs");
  const zero = { value: 0, unit: lengthUnit };
  const system: CoordinateSystem = {
    id: `cs-${n}`,
    type: "cartesian",
    name: `Coordinate system ${n}`,
    origin: { x: zero, y: zero, z: zero },
    xDirection: { x: 1, y: 0, z: 0 },
    xyDirection: { x: 0, y: 1, z: 0 },
  };
  return { id: system.id, spec: { ...spec, coordinateSystems: [...(spec.coordinateSystems ?? []), system] } };
}

/**
 * The coordinate system to draw in the viewer while `selected` is open (M16.1): the system itself,
 * or the one a support's or load's components are along; its origin in metres. Null when there
 * is none, or while a value of it is missing or wrong.
 */
export function shownTriad(spec: SimulationSpec, selected: string): { origin: [number, number, number]; axes: Axes } | null {
  const items: { id: string; coordinateSystem?: string | null }[] = [...spec.supports, ...spec.loads];
  const ref = items.find((item) => item.id === selected)?.coordinateSystem ?? selected;
  const system = (spec.coordinateSystems ?? []).find((c) => c.id === ref);
  if (system === undefined) return null;
  const axes = systemAxes(system);
  const o = system.origin;
  if (typeof axes === "string" || o.x === null || o.y === null || o.z === null) return null;
  try {
    return { origin: [toSi(o.x.value, o.x.unit, "length"), toSi(o.y.value, o.y.unit, "length"), toSi(o.z.value, o.z.unit, "length")], axes };
  } catch {
    return null;
  }
}

export function updateCoordinateSystem(spec: SimulationSpec, system: CoordinateSystem): SimulationSpec {
  return { ...spec, coordinateSystems: (spec.coordinateSystems ?? []).map((c) => (c.id === system.id ? system : c)) };
}

/**
 * Adds a material: empty, or a copy of a library or saved material (M2.9) under a new id, so
 * the simulation keeps its own values. If it is the only one, every body without a material gets it.
 */
export function addMaterial(spec: SimulationSpec, from?: IsotropicMaterial): { spec: SimulationSpec; id: string } {
  const n = nextNumber(spec, "material");
  const material: IsotropicMaterial = from
    ? { ...from, id: `material-${n}` }
    : {
        id: `material-${n}`,
        name: `Material ${n}`,
        model: "isotropic_elastic",
        youngsModulus: null,
        poissonsRatio: null,
        density: null,
        thermalExpansion: null,
        yieldStrength: null,
      };
  const first = spec.materials.length === 0;
  return {
    id: material.id,
    spec: {
      ...spec,
      materials: [...spec.materials, material],
      bodies: spec.bodies.map((b) => (first && b.material === null ? { ...b, material: material.id } : b)),
    },
  };
}

/**
 * Adds a support of the given type. A prescribed displacement starts with every component
 * free, so the user gives a value only to the ones it holds; a cylindrical support starts
 * holding the radial direction only, as SPEC 8.1 sets. A fixed support and a prescribed
 * displacement take the given edges too (ADR-105).
 */
export function addSupport(
  spec: SimulationSpec,
  type: SupportType,
  faces: readonly number[],
  edges: readonly number[] = [],
): { spec: SimulationSpec; id: string } {
  const n = nextNumber(spec, type);
  const base = { id: `${type}-${n}`, name: `${supportKinds[type]} ${n}`, faces: [...faces] };
  const onEdges = edges.length === 0 ? {} : { edges: [...edges] };
  const support: Support =
    type === "displacement"
      ? { ...base, ...onEdges, type, x: "free", y: "free", z: "free" }
      : type === "frictionless" || type === "symmetry"
        ? { ...base, type }
        : type === "elastic"
          ? { ...base, type, stiffness: null }
          : type === "cylindrical"
            ? { ...base, type, radial: "fixed", tangential: "free", axial: "free" }
            : { ...base, ...onEdges, type: "fixed" };
  return { id: support.id, spec: { ...spec, supports: [...spec.supports, support] } };
}

export function addFixedSupport(spec: SimulationSpec, faces: readonly number[]): { spec: SimulationSpec; id: string } {
  return addSupport(spec, "fixed", faces);
}

/**
 * Adds a load of the given type, with every value still to enter. A pressure, force, remote load,
 * hydrostatic pressure, pressure by formula, bearing load, fixed temperature, heat flux,
 * convection or radiation takes the given faces, a line load the given edges (M21.3, ADR-296);
 * gravity, a centrifugal load and a temperature change act on every body and have none; heat
 * generation starts on every body (M5.2), to untick the ones that make none. A pressure by
 * formula starts with no formula, in `units` (the project's length and pressure units). A force
 * takes the edges or the vertices' points instead of faces while the viewer picks those (M21.9).
 */
export function addLoad(
  spec: SimulationSpec,
  type: LoadType,
  faces: readonly number[],
  edges: readonly number[] = [],
  units: { length: string; pressure: string } = { length: "mm", pressure: "MPa" },
  vertices: { picking: "faces" | "edges" | "vertices"; points: readonly AxisPoint[] } = { picking: "faces", points: [] },
): { spec: SimulationSpec; id: string } {
  const n = nextNumber(spec, type);
  const base = { id: `${type}-${n}`, name: `${loadKinds[type]} ${n}` };
  const empty = { x: null, y: null, z: null };
  const load = ((): Load => {
    switch (type) {
      case "pressure":
        return { ...base, type, faces: [...faces], magnitude: null };
      case "force":
        // On the edges or vertices picked when the viewer picks them (M21.9, ADR-312), else on faces.
        if (vertices.picking === "vertices") return { ...base, type, faces: [], points: [...vertices.points], ...empty };
        if (vertices.picking === "edges") return { ...base, type, faces: [], edges: [...edges], ...empty };
        return { ...base, type, faces: [...faces], ...empty };
      case "remote":
        return { ...base, type, faces: [...faces], point: { ...empty }, force: { ...empty }, moment: { ...empty } };
      case "hydrostatic":
        return { ...base, type, faces: [...faces], fluidDensity: null, gravity: { ...empty }, freeSurface: { ...empty } };
      case "pressure_formula":
        return { ...base, type, faces: [...faces], formula: { expression: "", lengthUnit: units.length, unit: units.pressure } };
      case "bearing":
        return { ...base, type, faces: [...faces], ...empty };
      case "line":
        return { ...base, type, edges: [...edges], ...empty };
      case "gravity":
      case "acceleration":
        return { ...base, type, ...empty };
      case "temperature":
        return { ...base, type, change: null };
      case "fixed_temperature":
        return { ...base, type, faces: [...faces], temperature: null };
      case "heat_flux":
        return { ...base, type, faces: [...faces], flux: null };
      case "heat_flow":
        return { ...base, type, faces: [...faces], flow: null };
      case "insulated":
        return { ...base, type, faces: [...faces] };
      case "convection":
        return { ...base, type, faces: [...faces], coefficient: null, ambientTemperature: null };
      case "radiation":
        return { ...base, type, faces: [...faces], emissivity: null, ambientTemperature: null };
      case "heat_generation":
        return { ...base, type, bodies: spec.bodies.map((b) => b.tag), power: null };
      case "centrifugal":
        return { ...base, type, angularVelocity: null, axisPoint: { ...empty }, axisDirection: { ...empty } };
    }
  })();
  return { id: load.id, spec: { ...spec, loads: [...spec.loads, load] } };
}

export function addPressure(spec: SimulationSpec, faces: readonly number[]): { spec: SimulationSpec; id: string } {
  return addLoad(spec, "pressure", faces);
}

/** Adds a local mesh size on faces, edges or bodies, with the given tags and no size yet (M2.8). */
export function addLocalSize(
  spec: SimulationSpec,
  scope: LocalMeshScope,
  tags: readonly number[],
  meshId: string = chosenMeshId(spec),
): { spec: SimulationSpec; id: string } {
  const n = nextNumber(spec, "local");
  const item: LocalMeshSize = { id: `local-${n}`, name: `Local size ${n}`, scope, tags: [...tags], size: null };
  const meshes = namedMeshes(spec).map((m) => (m.id === meshId ? { ...m, local: [...(m.local ?? []), item] } : m));
  return { id: item.id, spec: withMeshes(spec, meshes, chosenMeshId(spec)) };
}

/** Replaces a local size, in whichever named mesh holds it. */
export function updateLocalSize(spec: SimulationSpec, item: LocalMeshSize): SimulationSpec {
  const meshes = namedMeshes(spec).map((m) =>
    m.local === undefined ? m : { ...m, local: m.local.map((l) => (l.id === item.id ? item : l)) },
  );
  return withMeshes(spec, meshes, chosenMeshId(spec));
}

/**
 * Changes a material's name or values. A changed value drops the material's source (M2.9), since
 * the values no longer match it.
 */
export function editMaterial(spec: SimulationSpec, material: IsotropicMaterial, changes: Partial<IsotropicMaterial>): SimulationSpec {
  const next: IsotropicMaterial = { ...material, ...changes };
  const values = [
    "youngsModulus",
    "poissonsRatio",
    "density",
    "thermalExpansion",
    "thermalConductivity",
    "yieldStrength",
    "tensileStrength",
    "youngsModulusTable",
    "poissonsRatioTable",
    "thermalExpansionTable",
    "thermalConductivityTable",
  ] as const;
  if (values.some((key) => key in changes && changes[key] !== material[key])) delete next.source;
  return updateMaterial(spec, next);
}

export function updateMaterial(spec: SimulationSpec, material: IsotropicMaterial): SimulationSpec {
  return { ...spec, materials: spec.materials.map((m) => (m.id === material.id ? material : m)) };
}

export function updateSupport(spec: SimulationSpec, support: Support): SimulationSpec {
  return { ...spec, supports: spec.supports.map((s) => (s.id === support.id ? support : s)) };
}

export function updateLoad(spec: SimulationSpec, load: Load): SimulationSpec {
  return { ...spec, loads: spec.loads.map((l) => (l.id === load.id ? load : l)) };
}

/** Assigns a material to a body, or takes it off (null). */
export function assignMaterial(spec: SimulationSpec, body: number, material: string | null): SimulationSpec {
  return { ...spec, bodies: spec.bodies.map((b) => (b.tag === body ? { ...b, material } : b)) };
}

/**
 * Names a body in the setup (M20.10e, ADR-222); an empty name, or the file's own, takes the
 * setup's name away so the body goes by the file's again.
 */
export function renameBody(spec: SimulationSpec, body: number, name: string, fileName: string | undefined): SimulationSpec {
  const trimmed = name.trim().slice(0, 100);
  return {
    ...spec,
    bodies: spec.bodies.map((b) => {
      if (b.tag !== body) return b;
      const { name: _old, ...rest } = b;
      return trimmed === "" || trimmed === fileName ? rest : { ...rest, name: trimmed };
    }),
  };
}

/** Colours a body in the viewer (M20.10e, ADR-222): "#rrggbb", or null for the viewer's grey. */
export function colourBody(spec: SimulationSpec, body: number, colour: string | null): SimulationSpec {
  return {
    ...spec,
    bodies: spec.bodies.map((b) => {
      if (b.tag !== body) return b;
      const { colour: _old, ...rest } = b;
      return colour === null ? rest : { ...rest, colour: colour.toLowerCase() };
    }),
  };
}

/** A body's density in kg/m³ from its material (M20.10e), or null when it has none. */
export function densityOf(spec: SimulationSpec, body: number): number | null {
  const id = spec.bodies.find((b) => b.tag === body)?.material ?? null;
  const density = spec.materials.find((m) => m.id === id)?.density ?? null;
  if (density === null || density === undefined) return null;
  try {
    const value = toSi(density.value, density.unit, "density");
    return value > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Sets the review of bonds (M4.2): every bond whose faces are listed in `keys` (bondKey) gets
 * `status`. A spec saved before M4.2 gets its own bond list first.
 */
export function setBondStatus(
  spec: SimulationSpec,
  topology: TopologyTags | undefined,
  keys: readonly string[],
  status: BondStatus,
): SimulationSpec {
  const which = new Set(keys);
  return {
    ...spec,
    bonds: specBonds(spec, topology).map((b) => (which.has(bondKey(b.faces)) ? { ...b, status } : b)),
  };
}

/**
 * Sets which face follows in bonds (Swap sides, SPEC 7.1 UX item 2; M20.27, ADR-255): every bond
 * whose key (bondKey) is in `sides` names that face as its slave, or, for null, names none again
 * and is left to the finer-side rule. A face that is not one of the bond's two changes nothing. A
 * spec saved before M4.2 gets its own bond list first.
 */
export function setBondSides(
  spec: SimulationSpec,
  topology: TopologyTags | undefined,
  sides: ReadonlyMap<string, number | null>,
): SimulationSpec {
  return {
    ...spec,
    bonds: specBonds(spec, topology).map((b) => {
      const side = sides.get(bondKey(b.faces));
      if (side === undefined || (side !== null && !b.faces.includes(side))) return b;
      const { slave: _before, ...rest } = b;
      return side === null ? rest : { ...rest, slave: side };
    }),
  };
}

/**
 * Removes a material, support, load, item of a mesh's Size or Method group, coordinate system or
 * classification line (ADR-286); bodies that used a
 * removed material are left without one. The panels offer to remove a coordinate system only when
 * no item is given in it.
 */
export function removeItem(spec: SimulationSpec, id: string): SimulationSpec {
  // Any item of a mesh's Size or Method group (M20.10f).
  const meshes = namedMeshes(spec).map((m) => withoutControl(m, id));
  return {
    ...withMeshes(spec, meshes, chosenMeshId(spec)),
    materials: spec.materials.filter((m) => m.id !== id),
    supports: spec.supports.filter((s) => s.id !== id),
    loads: spec.loads.filter((l) => l.id !== id),
    bodies: spec.bodies.map((b) => (b.material === id ? { ...b, material: null } : b)),
    ...(spec.coordinateSystems === undefined
      ? {}
      : { coordinateSystems: spec.coordinateSystems.filter((c) => c.id !== id) }),
    ...(spec.classificationLines === undefined
      ? {}
      : { classificationLines: spec.classificationLines.filter((l) => l.id !== id) }),
    // A load deleted leaves its load cases (M21.4); a load case deleted leaves its combinations.
    ...(spec.loadCases === undefined
      ? {}
      : { loadCases: spec.loadCases.filter((c) => c.id !== id).map((c) => (c.loads.includes(id) ? { ...c, loads: c.loads.filter((l) => l !== id) } : c)) }),
    ...(spec.combinations === undefined
      ? {}
      : {
          combinations: spec.combinations
            .filter((c) => c.id !== id)
            .map((c) => (c.terms.some((t) => t.loadCase === id) ? { ...c, terms: c.terms.filter((t) => t.loadCase !== id) } : c)),
        }),
  };
}

/** What the tree and the ribbon call the load cases' node and panel (SPEC 13.3; M21.4). */
export const LOAD_CASES_NAME = "Load cases and combinations";

/**
 * Whether the tree shows Load cases and combinations under Loads (M21.4, ADR-317): in a linear
 * static analysis that has any; the ribbon's command opens the panel to add the first.
 */
export function showsLoadCases(spec: Pick<SimulationSpec, "analysis" | "loadCases" | "combinations">): boolean {
  return spec.analysis === "linear_static" && (spec.loadCases?.length ?? 0) + (spec.combinations?.length ?? 0) > 0;
}

/** A name "<base> n" no other item of `names` has, n from 1. */
function freeName(names: readonly string[], base: string): string {
  let n = 1;
  while (names.includes(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

/**
 * Adds a load case (M21.4, ADR-317). The first holds every load of the setup, so the setup solves
 * as before until loads are moved to others; a later one holds none until loads are ticked in it.
 */
export function addLoadCase(spec: SimulationSpec): { spec: SimulationSpec; id: string } {
  const cases = spec.loadCases ?? [];
  const added: LoadCase = {
    id: `lc-${freeNumber(spec, "lc")}`,
    name: freeName(
      cases.map((c) => c.name),
      "Load case",
    ),
    loads: cases.length === 0 ? spec.loads.map((l) => l.id) : [],
  };
  return { id: added.id, spec: { ...spec, loadCases: [...cases, added] } };
}

/** The loads no load case holds, which a run of load cases refuses: none without load cases, and never a suppressed one. */
export function looseLoads(spec: SimulationSpec): Load[] {
  const cases = spec.loadCases ?? [];
  if (cases.length === 0) return [];
  const held = new Set(cases.flatMap((c) => c.loads));
  return spec.loads.filter((l) => l.suppressed !== true && !held.has(l.id));
}

/** Puts loads into a load case beside those it holds, in the order of the setup's loads, as the deck writes them (M22.35). */
export function putInLoadCase(spec: SimulationSpec, loadCase: string, loads: readonly string[]): SimulationSpec {
  return {
    ...spec,
    loadCases: (spec.loadCases ?? []).map((c) =>
      c.id === loadCase ? { ...c, loads: spec.loads.map((l) => l.id).filter((id) => c.loads.includes(id) || loads.includes(id)) } : c,
    ),
  };
}

/** Adds a combination of every load case with the factor 1, their plain sum (M21.4). */
export function addCombination(spec: SimulationSpec): { spec: SimulationSpec; id: string } {
  const combinations = spec.combinations ?? [];
  const added: LoadCombination = {
    id: `co-${freeNumber(spec, "co")}`,
    name: freeName(
      combinations.map((c) => c.name),
      "Combination",
    ),
    terms: (spec.loadCases ?? []).map((c) => ({ loadCase: c.id, factor: 1 })),
  };
  return { id: added.id, spec: { ...spec, combinations: [...combinations, added] } };
}

/**
 * The setup without its load cases and combinations (M21.4): every load solved together in one
 * step again, as a setup that never had any.
 */
export function withoutLoadCases(spec: SimulationSpec): SimulationSpec {
  const { loadCases: _cases, combinations: _combinations, ...rest } = spec;
  return rest;
}

/**
 * Saves a selection of the viewer as a new saved selection (SPEC 3.3; M20.10d, ADR-231): manual,
 * named "Selection N" after the first number no other saved selection's name has.
 */
export function addSelection(
  spec: SimulationSpec,
  entity: SelectionEntity,
  tags: Iterable<number>,
): { spec: SimulationSpec; id: string } {
  const names = new Set(savedSelections(spec).map((s) => s.name));
  let n = 1;
  while (names.has(`Selection ${n}`)) n += 1;
  const selection: SavedSelection = {
    id: nextSelectionId(spec),
    name: `Selection ${n}`,
    entity,
    tags: [...new Set(tags)].sort((a, b) => a - b),
    origin: "manual",
  };
  return { id: selection.id, spec: { ...spec, selections: [...savedSelections(spec), selection] } };
}

/**
 * Adds a saved selection of a mesh's elements (SPEC 4.4, M20.9c, ADR-245), by their index in the
 * mesh's mesh.bin, under the name given, numbered when the setup has that name already.
 */
export function addElementSelection(
  spec: SimulationSpec,
  name: string,
  elements: Iterable<number>,
  meshId: string,
): { spec: SimulationSpec; id: string } {
  const names = new Set(savedSelections(spec).map((s) => s.name));
  let unique = name;
  for (let n = 2; names.has(unique); n++) unique = `${name} ${n}`;
  const selection: SavedSelection = {
    id: nextSelectionId(spec),
    name: unique,
    entity: "elements",
    tags: [...new Set(elements)].sort((a, b) => a - b),
    origin: "manual",
    mesh: meshId,
  };
  return { id: selection.id, spec: { ...spec, selections: [...savedSelections(spec), selection] } };
}

/**
 * Replaces a saved selection with its changed copy, and writes its tags into every item it scopes,
 * so a load scoped by it follows at once.
 */
export function updateSelection(spec: SimulationSpec, selection: SavedSelection): SimulationSpec {
  const tags = [...new Set(selection.tags)].sort((a, b) => a - b);
  return withSelections({
    ...spec,
    selections: savedSelections(spec).map((s) => (s.id === selection.id ? { ...selection, tags } : s)),
  });
}

/** Deletes a saved selection: the items it scoped keep its tags and are picked in the viewer from then on. */
export function deleteSelection(spec: SimulationSpec, id: string): SimulationSpec {
  return withoutSelection(spec, id);
}

/** The saved selection with this id, or undefined. */
export function selectionOf(spec: SimulationSpec, id: string): SavedSelection | undefined {
  return savedSelections(spec).find((s) => s.id === id);
}

/**
 * Scopes an item by a saved selection, or by picking in the viewer again (null): the item takes the
 * selection's tags at once; scoped by picking again, it keeps the tags it has.
 */
export function scopeItem<T extends Support | Load | LocalMeshSize>(spec: SimulationSpec, item: T, selection: string | null): T {
  const { selection: _, ...rest } = item as T & { selection?: string };
  const next = (selection === null ? rest : { ...rest, selection }) as T;
  if (selection === null) return next;
  const chosen = savedSelections(spec).find((s) => s.id === selection);
  if (chosen === undefined) return next;
  const tags = [...chosen.tags].sort((a, b) => a - b);
  if ("scope" in next) return { ...next, tags };
  return { ...next, [chosen.entity]: tags };
}

/**
 * The faces of a support, load or local mesh size on faces, or null when the id names none of
 * them or a load without faces.
 */
export function facesOf(spec: SimulationSpec, id: string): number[] | null {
  const local = localSizeOf(spec, id);
  if (local !== undefined && local.scope !== "faces") return null;
  if (local) return local.tags;
  return [...spec.supports, ...spec.loads.filter(loadHasFaces)].find((item) => item.id === id)?.faces ?? null;
}

/** The local mesh size with this id, or undefined. */
export function localSizeOf(spec: SimulationSpec, id: string): LocalMeshSize | undefined {
  return namedMeshes(spec)
    .flatMap((m) => m.local ?? [])
    .find((l) => l.id === id);
}

/** The named mesh a local size belongs to (M15.2), or undefined when the id names none. */
export function localSizeMesh(spec: SimulationSpec, id: string): NamedMesh | undefined {
  return namedMeshes(spec).find((m) => (m.local ?? []).some((l) => l.id === id));
}

/** The named mesh with this id (M15.2), or undefined. */
export function namedMeshOf(spec: SimulationSpec, id: string): NamedMesh | undefined {
  return namedMeshes(spec).find((m) => m.id === id);
}

/**
 * The spec as the panels of one named mesh see it (M15.2): that mesh as spec.mesh, so the mesh
 * and local size panels and checks work on it as on the mesh a run uses.
 */
export function meshView(spec: SimulationSpec, mesh: NamedMesh): SimulationSpec {
  return { ...spec, mesh };
}

/** The spec with a named mesh's settings replaced, keeping its id and name and which mesh runs use. */
export function updateNamedMesh(spec: SimulationSpec, id: string, settings: MeshSettings): SimulationSpec {
  const meshes = namedMeshes(spec).map((m) => (m.id === id ? { ...settings, id: m.id, name: m.name } : m));
  return withMeshes(spec, meshes, chosenMeshId(spec));
}

/** Renames a named mesh. */
export function renameNamedMesh(spec: SimulationSpec, id: string, name: string): SimulationSpec {
  return withMeshes(
    spec,
    namedMeshes(spec).map((m) => (m.id === id ? { ...m, name } : m)),
    chosenMeshId(spec),
  );
}

/** Makes a named mesh the one runs use (M15.2). */
export function chooseMesh(spec: SimulationSpec, id: string): SimulationSpec {
  return withMeshes(spec, namedMeshes(spec), id);
}

/**
 * Adds a named mesh with the global size and order of the mesh runs use and no local sizes, so
 * a finer or coarser mesh is one change away.
 */
export function addNamedMesh(spec: SimulationSpec): { spec: SimulationSpec; id: string } {
  const n = nextNumber(spec, "mesh");
  const id = `mesh-${n}`;
  const { size, order } = spec.mesh;
  const added: NamedMesh = { id, name: `Mesh ${n}`, size, ...(order === undefined ? {} : { order }), local: [] };
  return { id, spec: withMeshes(spec, [...namedMeshes(spec), added], chosenMeshId(spec)) };
}

/** Deletes a named mesh; the last one stays. When runs used it, they use the first one left. */
export function deleteNamedMesh(spec: SimulationSpec, id: string): SimulationSpec {
  const left = namedMeshes(spec).filter((m) => m.id !== id);
  if (left.length === 0) return spec;
  return withMeshes(spec, left, chosenMeshId(spec) === id ? (left[0]?.id ?? "") : chosenMeshId(spec));
}

/** The Run item's mark from the simulation's latest run, or null before the first run. */
export function runStatus(run: RunView | null): ItemStatus {
  if (run === null) return { mark: "incomplete", notes: ["Run the simulation to get results."] };
  // A run whose solve job no worker has taken yet waits in its lane (M23.2b): it is not solved yet.
  if (run.status === "solving") {
    const started = run.progress !== null && run.progress.elapsedMs !== null;
    return { mark: "incomplete", notes: [started ? "The simulation is being solved." : "The run is waiting for the solver."] };
  }
  if (run.status === "failed") return { mark: "error", notes: [run.problem ?? "The run failed."] };
  if (run.status === "cancelled") return { mark: "incomplete", notes: [run.problem ?? "The run was cancelled."] };
  if (run.status === "stopped") return { mark: "incomplete", notes: [run.problem ?? "The run reached its stop limit."] };
  return { mark: "complete", notes: [] };
}

/** The report (M7.1) is made from a solved run; its options can be set before. */
export function reportStatus(run: RunView | null): ItemStatus {
  if (run?.status === "succeeded") return { mark: "complete", notes: [] };
  return { mark: "incomplete", notes: ["A report is made from a solved run. Its options can be set now."] };
}

/** JSON text with object keys sorted, so two specs compare by content, not key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Whether two values parsed from JSON are equal, whatever the order of their keys. */
export function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/**
 * What a setup's comparison with a run needs besides the two setups: the topology of the
 * preparation the setup is on and that preparation's id, which a run's frozen bonds and their
 * detection are made from (frozenBonds).
 */
export interface FrozenContext {
  topology: TopologyTags | undefined;
  preparationId: string | null;
}

/**
 * Whether the setup is still the one a run froze (M1.10). A run's spec without a solver was
 * solved with SPOOLES, a setup without one would be solved with PaStiX (ADR-063). A run's spec
 * always lists its bonds and how they were found, which a setup whose bonds were never reviewed
 * or re-detected holds none of: both sides are given them as a run would freeze them now
 * (frozenBonds), so only a real difference counts. A run from before M20.13a, which names no
 * detection, is given the setup's own.
 */
export function sameSpec(run: SimulationSpec, current: SimulationSpec, context: FrozenContext): boolean {
  // A body's colour in the viewer (ADR-222) is no part of what was solved: painting a body does
  // not make the run's setup a different one.
  // Nor are the fingerprints of the entities it names (ADR-228): a saved setup carries them and a
  // run's frozen setup never does.
  // Nor are the saved selections and which of them scopes an item (ADR-231): the items hold the
  // selections' tags, which are what is solved.
  // Nor are the classification lines (ADR-286): they are read on a run's results, never solved,
  // and a run's frozen setup never carries them. Nor is the record of values kept across a scale
  // (ADR-311): it asks for a run's acknowledgement and is no part of what is solved.
  const unscoped = <T,>(item: T): T => {
    const { selection: _selection, ...rest } = item as T & { selection?: string };
    return rest as T;
  };
  const unmeshed = <M extends MeshSettings>(mesh: M): M => (mesh.local === undefined ? mesh : { ...mesh, local: mesh.local.map(unscoped) });
  const uncoloured = ({
    fingerprints: _fingerprints,
    selections: _selections,
    classificationLines: _lines,
    scaledSetup: _scaled,
    ...spec
  }: SimulationSpec): SimulationSpec => ({
    ...spec,
    bodies: spec.bodies.map(({ colour: _colour, ...body }) => body),
    supports: spec.supports.map(unscoped),
    loads: spec.loads.map(unscoped),
    mesh: unmeshed(spec.mesh),
    ...(spec.meshes !== undefined && { meshes: spec.meshes.map(unmeshed) as SimulationSpec["meshes"] }),
  });
  const bonded = (spec: SimulationSpec): SimulationSpec => ({ ...spec, ...frozenBonds(spec, context.topology, context.preparationId) });
  return (
    canonical({ ...uncoloured(bonded(run)), solver: run.solver ?? "spooles" }) ===
    canonical({ ...uncoloured(bonded(current)), solver: specSolver(current) })
  );
}
