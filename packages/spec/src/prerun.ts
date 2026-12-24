// SPDX-License-Identifier: AGPL-3.0-or-later
// Pre-run validation (M1.12, ADR-034): everything a saved setup still needs before a run may
// start, in plain language. A pure function over the spec and the geometry's topology, so the
// API refuses a run with exactly the list the web app shows beside the Run button, before any
// machine is used (DECISIONS.md, pricing: pre-run checks). The mesh's own state (made, current)
// is not part of the spec and is checked where the mesh is known. Whether the supports hold every
// rigid-body motion needs the mesh's face normals and is checked by the deck generator (ADR-039);
// a body of an assembly that no support or bond reaches at all is found here (M4.4).

import { isIterative, SOLVER_LABELS, specSolver } from "./estimator";
import { formulaProblem } from "./formula";
import { loadCaseProblems } from "./loadCases";
import type { Load, MeshGateRule, MeshQuality, SimulationSpec, Support } from "./generated/simulation";
import { sizingSetMissing } from "./meshSizing";
import { forceScope } from "./selections";
import {
  analysisKinds,
  analysisLoads,
  bodyLabels,
  bondCandidates,
  bondKey,
  chosenTwice,
  cylindricalDirections,
  displacementAxes,
  faceHeatConflicts,
  frequencyRangeProblem,
  hasBodyLoad,
  hasProperty,
  hasTemperatureChange,
  isModal,
  isThermal,
  loadHasFaces,
  loadKinds,
  loadsTaken,
  localScopes,
  materialTables,
  propertyTable,
  setsTemperature,
  type SpecProblem,
  simulationSpecProblems,
  solvedSetup,
  specBonds,
  supportEdges,
  supportKinds,
  type TableProperty,
  temperaturesByFormula,
  type TopologyTags,
  takesSupports,
  tableProblems,
  unheldBodies,
  unreachedBodies,
  usesTable,
} from "./simulation";

/** True when the setup moves something by itself: a prescribed displacement other than zero. */
export function movesByDisplacement(spec: SimulationSpec): boolean {
  return spec.supports.some(
    (s) =>
      s.type === "displacement" &&
      displacementAxes.some((axis) => {
        const c = s[axis];
        return c !== null && c !== "free" && c.value !== 0;
      }),
  );
}

/** A body as messages name it after "Body": its part name in quotes, or its tag (M4.1). */
function bodyName(tag: number, labels: ReadonlyMap<number, string>): string {
  const label = labels.get(tag);
  return label === undefined || label === `Body ${tag}` ? `${tag}` : `"${label}"`;
}

/** The bodies a bond the user removed would join. */
function removedBondBodies(spec: SimulationSpec, topology: TopologyTags): Set<number> {
  const candidates = bondCandidates(spec, topology);
  return new Set(
    specBonds(spec, topology)
      .filter((b) => b.status === "removed")
      .flatMap((b) => candidates.get(bondKey(b.faces)) ?? []),
  );
}

/**
 * One message for each face the setup names as the face that follows in two tied bonds or more
 * (chosenTwice; SPEC 7.1 UX item 3, M20.27, ADR-255): an Error that stops the run, said in the
 * Connections panel. A node can follow one face only, so the second bond would tie nothing where
 * the two other faces meet; the user chose both sides and can change either.
 */
export function followsTwiceMessages(spec: SimulationSpec, topology?: TopologyTags): string[] {
  const bodyOf = new Map((topology?.faces ?? []).map((f) => [f.tag, f.bodies?.[0]]));
  const labels = topology ? bodyLabels(topology, spec.bodies) : new Map<number, string>();
  const name = (face: number) => {
    const body = bodyOf.get(face);
    return body === undefined ? `Face ${face}` : `Face ${face} of body ${bodyName(body, labels)}`;
  };
  return [...chosenTwice(spec, topology)].map(([face, bonds]) => {
    const pairs = bonds.map((b) => `faces ${b.faces.join(" and ")}`).join(", ");
    return `${name(face)} is set to follow the other face in ${bonds.length} bonds (${pairs}). A face may follow one face only, since each of its nodes can be tied once. Under Connections, leave it following in one of these bonds: swap the sides of the others, set them back to Automatic, or remove them.`;
  });
}

/**
 * One message for each group of bodies no support holds (unheldBodies, M4.4): a body no bond
 * joins to a held body, or bodies bonded only to each other. Where a removed bond touches the
 * group, restoring it is offered as the other way to hold it.
 */
export function unheldBodyMessages(spec: SimulationSpec, topology?: TopologyTags): string[] {
  const groups = unheldBodies(spec, topology);
  if (topology === undefined || groups.length === 0) return [];
  const labels = bodyLabels(topology, spec.bodies);
  const removed = removedBondBodies(spec, topology);
  return groups.map((group) => {
    const names = group.map((tag) => bodyName(tag, labels));
    const one = group.length === 1;
    const what = one
      ? `Body ${names[0]} is not bonded to a held body and no support holds it, so it is free to move.`
      : `Bodies ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are bonded only to each other and no support holds them, so they are free to move.`;
    const restore = group.some((tag) => removed.has(tag))
      ? `, or restore a removed bond under Bonds that joins ${one ? "it" : "them"} to a held body`
      : "";
    return `${what} Add a support on ${one ? "one of its faces" : "a face of one of them"}${restore}.`;
  });
}

/**
 * Why a support or load does not belong to the setup's analysis type (M5.1, ADR-064), or null when
 * it does: supports and structural loads in a steady-state thermal analysis, a fixed temperature
 * in a linear static one, a uniform temperature change in a thermal stress one (M5.4, ADR-067),
 * whose temperatures come from its thermal step, a thermal load in a thermal stress one whose
 * temperatures are given by a formula (M21.14, ADR-293), and every load in a modal one (M6.1,
 * ADR-070). The words are the deck generator's.
 */
export function wrongAnalysisMessage(spec: SimulationSpec, item: Support | Load): string | null {
  const isSupport = (Object.keys(supportKinds) as string[]).includes(item.type);
  if (isSupport ? takesSupports(spec) : loadsTaken(spec.analysis, temperaturesByFormula(spec)).includes(item.type as Load["type"])) {
    return null;
  }
  const kind = isSupport ? supportKinds[item.type as Support["type"]] : loadKinds[item.type as Load["type"]];
  const byFormula = temperaturesByFormula(spec);
  if (byFormula && analysisLoads.thermal_stress.includes(item.type as Load["type"])) {
    return `${kind} "${item.name}" has no effect while the temperatures are given by a formula, which replaces the thermal step. Delete it, or let the thermal step solve the temperatures under Analysis.`;
  }
  // The analysis type that takes the item.
  const other = isSupport || analysisLoads.linear_static.includes(item.type as Load["type"]) ? "linear_static" : "steady_thermal";
  const why =
    spec.analysis === "thermal_stress"
      ? `, whose temperatures come from ${byFormula ? "a formula" : "its thermal step"}`
      : spec.analysis === "modal"
        ? ", which finds the natural frequencies of the bodies as they are held, without loads"
        : "";
  return `${kind} "${item.name}" has no effect in a ${analysisKinds[spec.analysis].toLowerCase()} analysis${why}. Delete it, or set the analysis type to ${analysisKinds[other].toLowerCase()}.`;
}

/**
 * What stops the bodies of a steady-state thermal or thermal stress analysis from having a
 * temperature (M5.1, ADR-064; M5.2, ADR-065): every body needs a fixed temperature, convection or
 * radiation on one of its faces, or a bond to a body that has one, since bonds carry heat (M5.6,
 * ADR-069). One message for each group of bonded bodies none reaches; where a removed bond
 * touches the group, restoring it is offered as the other way. Empty for a single body, before any
 * load sets a temperature (the setup asks for one then), or without the topology's face bodies.
 */
export function thermalBodyMessages(spec: SimulationSpec, topology?: TopologyTags): string[] {
  const reached = spec.loads.filter(setsTemperature).flatMap((l) => l.faces);
  const groups = unreachedBodies(spec, topology, reached);
  if (topology === undefined || groups.length === 0) return [];
  const labels = bodyLabels(topology, spec.bodies);
  const removed = removedBondBodies(spec, topology);
  return groups.map((group) => {
    const names = group.map((tag) => bodyName(tag, labels));
    const one = group.length === 1;
    const what = one
      ? `Body ${names[0]} has no fixed temperature, convection or radiation and is not bonded to a body that has one, so its temperature is not set.`
      : `Bodies ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are bonded only to each other and none has a fixed temperature, convection or radiation, so their temperatures are not set.`;
    const restore = group.some((tag) => removed.has(tag))
      ? `, or restore a removed bond under Bonds that joins ${one ? "it" : "them"} to a body that has one`
      : "";
    return `${what} Add one on ${one ? "one of its faces" : "a face of one of them"}${restore}.`;
  });
}

/**
 * The missing values and items of the thermal step of a steady-state thermal or thermal stress
 * setup, after the materials and bodies (M5.1, M5.2, M5.4): the bodies' temperatures, each
 * material's conductivity, supports a steady-state thermal analysis has no use for, a load that
 * sets the temperature. The loads' own values are thermalLoadProblems'.
 */
function thermalProblems(spec: SimulationSpec, topology: TopologyTags | undefined, add: (item: string, message: string) => void) {
  for (const message of thermalBodyMessages(spec, topology)) add("bodies", message);
  for (const material of spec.materials) {
    if (!hasProperty(spec, material, "thermalConductivity")) {
      add(material.id, `Material "${material.name}" has no thermal conductivity, which a thermal analysis needs. Enter it.`);
    }
  }
  for (const support of spec.supports) {
    const message = wrongAnalysisMessage(spec, support);
    if (message !== null) add(support.id, message);
  }
  if (!spec.loads.some(setsTemperature)) {
    add(
      "loads",
      "There is no fixed temperature, convection or radiation, so the temperatures are not set anywhere. Add one under Loads.",
    );
  }
}

/**
 * What a temperature formula still needs (M21.14, ADR-293), in the deck generator's words: text,
 * and text that reads. Whether it gives a temperature above absolute zero at every node is known
 * only on the mesh, when the deck is written.
 */
export function temperatureFormulaProblems(spec: SimulationSpec, add: (item: string, message: string) => void) {
  const expression = spec.temperatureField?.formula.expression;
  if (expression === undefined) return;
  if (/^[ \t\n\r]*$/.test(expression)) {
    add("analysis", "The temperature formula is empty. Enter it under Analysis.");
    return;
  }
  const problem = formulaProblem(expression);
  if (problem !== null) add("analysis", `The temperature formula cannot be read. ${problem} Correct it.`);
}

/** What a thermal load still needs (M5.1, M5.2); nothing for any other load. */
function thermalLoadProblems(load: Load, add: (item: string, message: string) => void) {
  const missing = (what: string) => add(load.id, `Load "${load.name}" has no ${what}. Enter it.`);
  if (load.type === "fixed_temperature") {
    if (load.temperature === null) missing("temperature");
  } else if (load.type === "heat_flux") {
    if (load.flux === null) missing("heat flux");
  } else if (load.type === "heat_flow") {
    if (load.flow === null) missing("heat flow");
  } else if (load.type === "convection") {
    if (load.coefficient === null) missing("convection coefficient");
    if (load.ambientTemperature === null) missing("ambient temperature");
  } else if (load.type === "radiation") {
    if (load.emissivity === null) missing("emissivity");
    if (load.ambientTemperature === null) missing("ambient temperature");
  } else if (load.type === "heat_generation") {
    if (load.bodies.length === 0) add(load.id, `Load "${load.name}" has no bodies. Pick the bodies that produce the heat.`);
    if (load.power === null) missing("heat generation");
  }
}

/**
 * The components a load along the axes still needs: one message while it has none (M22.21), then
 * one for each that is missing. The setup holds every component as a value, 0 for none.
 */
function componentProblems(load: Extract<Load, { type: "force" | "gravity" | "acceleration" | "bearing" | "line" }>, add: (item: string, message: string) => void) {
  const missing = displacementAxes.filter((axis) => load[axis] === null);
  if (missing.length === displacementAxes.length) {
    add(load.id, `Load "${load.name}" has no value. Enter at least one of its components.`);
    return;
  }
  for (const axis of missing) add(load.id, `Load "${load.name}" has no value for its ${axis} component. Enter one (0 for none).`);
}

/** The faces a load acts on, missing (M1.12). */
function loadFaceProblem(load: Load, add: (item: string, message: string) => void) {
  if (load.type === "force" && forceScope(load) !== "faces") return;
  if (loadHasFaces(load) && load.faces.length === 0) {
    const verb = load.type === "fixed_temperature" ? "holds" : "acts on";
    add(load.id, `Load "${load.name}" has no faces. Select the faces it ${verb} and add them to it.`);
  }
}

/**
 * What a force's place still needs (M21.9, ADR-312): edges or vertices when it acts on them, one
 * kind of entity, and every coordinate of each vertex. Its faces are loadFaceProblem's.
 */
function forceScopeProblems(load: Extract<Load, { type: "force" }>, add: (item: string, message: string) => void) {
  const scope = forceScope(load);
  const lists = { faces: load.faces.length, edges: (load.edges ?? []).length, vertices: (load.points ?? []).length };
  if (Object.entries(lists).some(([kind, count]) => kind !== scope && count > 0)) {
    add(load.id, `Load "${load.name}" acts on more than one kind of entity. A force acts on faces, edges or vertices; split it into one force for each.`);
  } else if (scope !== "faces" && lists[scope] === 0) {
    add(load.id, `Load "${load.name}" has no ${scope}. Select the ${scope} it acts on and add them to it.`);
  }
  (load.points ?? []).forEach((point, index) => {
    if (displacementAxes.some((axis) => point[axis] === null)) {
      add(load.id, `Vertex ${index + 1} of load "${load.name}" has no complete position. Pick it again.`);
    }
  });
}

/** What the supports still need (M1.12, M2.2, M2.6): faces (or edges, ADR-105), a stiffness, every component. */
function supportProblems(spec: SimulationSpec, add: (item: string, message: string) => void) {
  for (const support of spec.supports) {
    if (support.type === "fixed" || support.type === "displacement") {
      if (support.faces.length === 0 && supportEdges(support).length === 0) {
        const what = support.type === "fixed" ? "to fix" : "to move";
        add(support.id, `Support "${support.name}" has no faces or edges. Select the faces or edges ${what} and add them to it.`);
      }
    } else if (support.faces.length === 0) {
      const what = { frictionless: "it holds", symmetry: "it holds", elastic: "it supports", cylindrical: "it holds" }[support.type];
      add(support.id, `Support "${support.name}" has no faces. Select the faces ${what} and add them to it.`);
    }
    if (support.type === "cylindrical" && cylindricalDirections.every((direction) => support[direction] === "free")) {
      add(
        support.id,
        `Support "${support.name}" leaves the radial, tangential and axial directions free, so it holds nothing. Fix at least one of them.`,
      );
    }
    if (support.type === "elastic" && support.stiffness === null) {
      add(support.id, `Support "${support.name}" has no foundation stiffness. Enter it.`);
    }
    if (support.type === "displacement") {
      const missing = displacementAxes.filter((axis) => support[axis] === null);
      for (const axis of missing) {
        add(support.id, `Support "${support.name}" has no value for its ${axis} component. Enter one or set it free.`);
      }
      if (displacementAxes.every((axis) => support[axis] === "free")) {
        add(
          support.id,
          `Support "${support.name}" leaves every component free, so it holds nothing. Give at least one component a value (0 holds the faces in that direction).`,
        );
      }
    }
  }
}

/**
 * What a modal setup still needs (M6.1, ADR-070), after the materials and bodies: the number of
 * modes, SPOOLES as the equation solver (ADR-072), each material's stiffness and density (the mass), the
 * supports' own values, and no load. A body no support holds is not a problem: it vibrates
 * freely, and its six rigid-body modes come out at or near zero.
 */
function modalProblems(spec: SimulationSpec, add: (item: string, message: string) => void) {
  if ((spec.modes ?? null) === null) {
    add("analysis", "There is no number of modes. Enter how many natural frequencies to find under Analysis.");
  }
  const range = frequencyRangeProblem(spec);
  if (range !== null) add("analysis", range);
  const solver = specSolver(spec);
  if (isIterative(solver)) {
    add(
      "run",
      `${SOLVER_LABELS[solver]} cannot find natural frequencies: CalculiX's iterative solvers do not work in a modal analysis. Choose SPOOLES as the equation solver.`,
    );
  }
  // CalculiX's PaStiX interface corrupts memory on a frequency step and stopped on about one
  // run in three in the M6.3 benchmark (ADR-072); on a free body it also gave wrong
  // frequencies (ADR-070). SPOOLES solves both.
  if (solver === "pastix") {
    add(
      "run",
      "PaStiX is not used for modal analysis: in ClearFEA's solver benchmark it stopped with a memory error on about one modal run in three. Choose SPOOLES as the equation solver.",
    );
  }
  for (const material of spec.materials) {
    if ((material.youngsModulus ?? null) === null) add(material.id, `Material "${material.name}" has no Young's modulus. Enter it.`);
    if ((material.poissonsRatio ?? null) === null) add(material.id, `Material "${material.name}" has no Poisson's ratio. Enter it.`);
    if ((material.density ?? null) === null) {
      add(material.id, `Material "${material.name}" has no density, which a modal analysis needs for the mass. Enter it.`);
    }
  }
  supportProblems(spec, add);
  for (const support of spec.supports) {
    if (support.type !== "displacement") continue;
    const moving = displacementAxes.filter((axis) => {
      const c = support[axis];
      return c !== null && c !== "free" && c.value !== 0;
    });
    if (moving.length > 0) {
      add(
        support.id,
        `Support "${support.name}" moves its faces, which a modal analysis cannot do: it finds vibrations about the held position. Set its ${moving.join(", ")} ${moving.length === 1 ? "component" : "components"} to 0 or free.`,
      );
    }
  }
  for (const load of spec.loads) {
    const message = wrongAnalysisMessage(spec, load);
    if (message !== null) add(load.id, message);
  }
}

/**
 * SPEC 4.1, 5 and 10.5 row 10 (M20.13a, ADR-249): first-order elements (C3D4) are blocked for a
 * structural run, a linear static, modal or thermal stress analysis, and allowed for a pure
 * steady-state thermal one. Null when the setup may run on its element order. The verification
 * harness alone still runs first-order meshes (V-26, ADR-172); the API decides that. The pre-run
 * list gives it under the item "mesh".
 */
export function firstOrderProblem(spec: Pick<SimulationSpec, "analysis" | "mesh">): string | null {
  if (spec.mesh.order !== 1 || isThermal(spec)) return null;
  return (
    "Linear (first-order) elements are too stiff for a structural analysis: CalculiX's own manual " +
    "says four-node tetrahedra are too stiff and to use ten-node ones instead. Set the element " +
    "order to Second order under Mesh and generate the mesh again. Linear elements are allowed " +
    "for a steady-state thermal analysis only."
  );
}

/**
 * What stops the setup from being run, in the order of the setup tree, each with the item it
 * belongs to (as in SpecProblem); an empty list when the setup can be run. Problems that make
 * the spec wrong (checkSimulationSpec) come first, then what is still missing.
 */
export function preRunProblems(given: SimulationSpec, topology?: TopologyTags): SpecProblem[] {
  const problems: SpecProblem[] = simulationSpecProblems(given, topology);
  // A suppressed support or load is left out of the solve (M21.9, ADR-312): nothing it lacks stops a run.
  const spec = solvedSetup(given);
  const add = (item: string, message: string) => problems.push({ item, message });

  if (spec.materials.length === 0) {
    add("materials", "There is no material. Add a material under Materials.");
  } else {
    // Named bodies are quoted, others go by their tag: Bodies "Base plate", 3 have ... (M4.1).
    const labels = topology ? bodyLabels(topology, spec.bodies) : new Map<number, string>();
    const unassigned = spec.bodies
      .filter((b) => b.material === null)
      .map((b) => {
        const label = labels.get(b.tag);
        return label === undefined || label === `Body ${b.tag}` ? `${b.tag}` : `"${label}"`;
      });
    if (unassigned.length > 0) {
      add(
        "bodies",
        unassigned.length === 1
          ? `Body ${unassigned[0]} has no material. Pick one for it under Bodies.`
          : `Bodies ${unassigned.join(", ")} have no material. Pick one for each under Bodies.`,
      );
    }
  }
  // The rows of every table the analysis reads (M5.5, ADR-068); a steady-state thermal
  // analysis reads only conductivity.
  for (const material of spec.materials) {
    for (const t of materialTables) {
      if (isThermal(spec) && t.value !== "thermalConductivity") continue;
      // Nothing conducts heat where a formula gives the temperatures (M21.14, ADR-293).
      if (temperaturesByFormula(spec) && t.value === "thermalConductivity") continue;
      const table = propertyTable(material, t.value);
      if (table === null || !usesTable(spec, material, t.value)) continue;
      for (const message of tableProblems(table, t.value, `The ${t.label} table of material "${material.name}"`)) {
        add(material.id, message);
      }
    }
  }
  // Every coordinate system needs its origin and both directions (M16.1, ADR-138).
  for (const system of spec.coordinateSystems ?? []) {
    const missing = [
      ...displacementAxes.filter((axis) => system.origin[axis] === null).map((axis) => `the ${axis} coordinate of its origin`),
      ...(["xDirection", "xyDirection"] as const).flatMap((key) =>
        displacementAxes
          .filter((axis) => system[key][axis] === null)
          .map((axis) => `the ${axis} component of its ${key === "xDirection" ? "x direction" : "direction in the x-y plane"}`),
      ),
    ];
    for (const what of missing) add(system.id, `Coordinate system "${system.name}" has no value for ${what}. Enter it.`);
  }
  // A face the user set to follow in two bonds (SPEC 7.1 UX item 3, M20.27), in every analysis:
  // bonds tie displacements and temperatures alike.
  for (const message of followsTwiceMessages(spec, topology)) add("bonds", message);
  const firstOrder = firstOrderProblem(spec);
  if (firstOrder !== null) add("mesh", firstOrder);
  if (isModal(spec)) {
    modalProblems(spec, add);
    meshProblems(spec, add);
    return problems;
  }
  if (isThermal(spec)) {
    thermalProblems(spec, topology, add);
    for (const load of spec.loads) {
      const message = wrongAnalysisMessage(spec, load);
      if (message !== null) {
        add(load.id, message);
        continue;
      }
      loadFaceProblem(load, add);
      thermalLoadProblems(load, add);
    }
    for (const conflict of faceHeatConflicts(spec)) add(conflict.item, conflict.message);
    meshProblems(spec, add);
    return problems;
  }
  // A thermal stress analysis (M5.4, ADR-067) has a thermal step before its static step: it
  // needs what a steady-state thermal one does, the stress-free temperature, and every
  // material's thermal expansion.
  // With its temperatures given by a formula (M21.14, ADR-293) it has no thermal step: it needs
  // the formula, readable, instead of conductivities and thermal loads.
  const thermalStress = spec.analysis === "thermal_stress";
  if (thermalStress) {
    if (temperaturesByFormula(spec)) temperatureFormulaProblems(spec, add);
    else thermalProblems(spec, topology, add);
    if ((spec.stressFreeTemperature ?? null) === null) {
      add(
        "analysis",
        "There is no stress-free temperature, the temperature at which the bodies have no thermal strain. Enter it under Analysis.",
      );
    }
  }
  for (const message of unheldBodyMessages(spec, topology)) add("bodies", message);
  const bodyLoad = hasBodyLoad(spec);
  const temperatureChange = hasTemperatureChange(spec);
  for (const material of spec.materials) {
    // A table is read only where temperatures are solved (M5.5, ADR-068); a linear static
    // analysis asks for the single value even when one is there.
    const onlyTable = (property: TableProperty) =>
      propertyTable(material, property) === null ? "" : " A linear static analysis uses the single value, not the table.";
    if (!hasProperty(spec, material, "youngsModulus")) {
      add(material.id, `Material "${material.name}" has no Young's modulus. Enter it.${onlyTable("youngsModulus")}`);
    }
    if (!hasProperty(spec, material, "poissonsRatio")) {
      add(material.id, `Material "${material.name}" has no Poisson's ratio. Enter it.${onlyTable("poissonsRatio")}`);
    }
    if (bodyLoad && (material.density ?? null) === null) {
      add(material.id, `Material "${material.name}" has no density, which gravity, an acceleration and a rotational velocity need. Enter it.`);
    }
    if (thermalStress && !hasProperty(spec, material, "thermalExpansion")) {
      add(material.id, `Material "${material.name}" has no thermal expansion, which a thermal stress analysis needs. Enter it.`);
    } else if (temperatureChange && (material.thermalExpansion ?? null) === null) {
      add(
        material.id,
        `Material "${material.name}" has no thermal expansion, which a temperature change needs. Enter it.${onlyTable("thermalExpansion")}`,
      );
    }
  }

  if (spec.supports.length === 0) {
    add("supports", "There is no support, so the part is free to move. Add a support under Supports.");
  }
  supportProblems(spec, add);

  // A prescribed displacement other than zero loads the part by itself (ADR-034 item 3,
  // narrowed by ADR-039); so does the temperature of a thermal stress analysis.
  if (!thermalStress && spec.loads.length === 0 && !movesByDisplacement(spec)) {
    add(
      "loads",
      "There is no load, so every result would be zero. Add a load under Loads, or give a prescribed displacement a value other than zero.",
    );
  }
  // Load cases (M21.4, ADR-317): each solvable, every load in one, every combination of them.
  for (const problem of loadCaseProblems(spec, movesByDisplacement(spec))) add(problem.item, problem.message);
  for (const load of spec.loads) {
    const wrong = wrongAnalysisMessage(spec, load);
    if (wrong !== null) {
      add(load.id, wrong);
      continue;
    }
    loadFaceProblem(load, add);
    thermalLoadProblems(load, add);
    if (load.type === "pressure") {
      if (load.magnitude === null) add(load.id, `Load "${load.name}" has no pressure value. Enter it.`);
    } else if (load.type === "force" || load.type === "gravity" || load.type === "acceleration") {
      componentProblems(load, add);
      if (load.type === "force") forceScopeProblems(load, add);
    } else if (load.type === "remote") {
      if (displacementAxes.some((axis) => load.point[axis] === null)) {
        add(load.id, `Load "${load.name}" has no complete reference point. Enter x, y and z.`);
      }
      if (displacementAxes.every((axis) => load.force[axis] === null && load.moment[axis] === null)) {
        add(load.id, `Load "${load.name}" has no force and no moment. Enter at least one component of either.`);
        continue;
      }
      if (displacementAxes.some((axis) => load.force[axis] === null)) {
        add(load.id, `Load "${load.name}" has no complete force. Enter x, y and z (0 for none).`);
      }
      if (displacementAxes.some((axis) => load.moment[axis] === null)) {
        add(load.id, `Load "${load.name}" has no complete moment. Enter x, y and z (0 for none).`);
      }
    } else if (load.type === "hydrostatic") {
      if (load.fluidDensity === null) add(load.id, `Load "${load.name}" has no fluid density. Enter it.`);
      if (displacementAxes.some((axis) => load.gravity[axis] === null)) {
        add(load.id, `Load "${load.name}" has no complete gravity. Enter x, y and z (0 for none).`);
      }
      if (displacementAxes.some((axis) => load.freeSurface[axis] === null)) {
        add(load.id, `Load "${load.name}" has no complete point on the free surface. Enter x, y and z.`);
      }
    } else if (load.type === "pressure_formula") {
      // A pressure by formula (M21.3, ADR-296), in the deck generator's words.
      if (/^[ \t\n\r]*$/.test(load.formula.expression)) {
        add(load.id, `Load "${load.name}" has no formula. Enter the pressure as a formula.`);
      } else {
        const problem = formulaProblem(load.formula.expression);
        if (problem !== null) add(load.id, `The formula of load "${load.name}" cannot be read. ${problem} Correct it.`);
      }
    } else if (load.type === "bearing" || load.type === "line") {
      componentProblems(load, add);
      if (load.type === "line" && load.edges.length === 0) {
        add(load.id, `Load "${load.name}" has no edges. Select the edges it acts on and add them to it.`);
      }
    } else if (load.type === "temperature") {
      if (load.change === null) add(load.id, `Load "${load.name}" has no temperature change. Enter it (negative for cooling).`);
    } else if (load.type === "centrifugal") {
      if (load.angularVelocity === null) add(load.id, `Load "${load.name}" has no angular velocity. Enter it.`);
      if (displacementAxes.some((axis) => load.axisPoint[axis] === null)) {
        add(load.id, `Load "${load.name}" has no complete point on its axis. Enter x, y and z.`);
      }
      if (displacementAxes.some((axis) => load.axisDirection[axis] === null)) {
        add(load.id, `Load "${load.name}" has no complete axis direction. Enter x, y and z.`);
      }
    }
  }

  if (thermalStress) {
    for (const conflict of faceHeatConflicts(spec)) add(conflict.item, conflict.message);
  }
  meshProblems(spec, add);
  return problems;
}

/** What the mesh settings still need. */
function meshProblems(spec: SimulationSpec, add: (item: string, message: string) => void) {
  // With the sizing set (M20.4c), no size means the maximum that fineness gives.
  if (spec.mesh.size === null && spec.mesh.sizing === undefined) add("mesh", "There is no global mesh size. Enter one under Mesh.");
  for (const item of spec.mesh.local ?? []) {
    const { many } = localScopes[item.scope];
    const picked = item.scope === "vertices" ? (item.points ?? []).length : item.tags.length;
    if (picked === 0) {
      add(item.id, `Local mesh size "${item.name}" has no ${many}. Select the ${many} to refine and add them to it, or delete it.`);
    }
    if (item.scope === "vertices" && (item.points ?? []).some((p) => p.x === null || p.y === null || p.z === null)) {
      add(item.id, `Local mesh size "${item.name}" has a vertex without all three coordinates. Enter them, or pick the vertex again.`);
    }
    if (item.size === null) add(item.id, `Local mesh size "${item.name}" has no size. Enter it.`);
  }
  for (const missing of sizingSetMissing(spec.mesh)) add(missing.item, missing.message);
}

/** A row of the mesh's quality gate as messages say it: its words and its count. */
function gateRow(rule: MeshGateRule): string {
  return `${rule.label}: ${rule.count.toLocaleString("en")} ${rule.count === 1 ? rule.unit.replace(/s$/, "") : rule.unit}`;
}

/** The rows of the gate at one level that counted something. */
export function gateRows(quality: MeshQuality | null | undefined, level: MeshGateRule["level"]): MeshGateRule[] {
  return (quality?.gate?.rules ?? []).filter((r) => r.level === level && r.count > 0);
}

/**
 * The share of a mesh's elements outside a warning limit above which a run waits for its user's
 * acknowledgement (SPEC 4.3; M20.35, ADR-265): 0.2 percent. At or below it the warned elements are
 * counted and shown as before, and the run starts without the acknowledgement.
 */
export const WARNED_SHARE_ACKNOWLEDGED = 0.002;
/** The same share as whole elements in a thousand, which the rule compares by. */
const WARNED_IN_A_THOUSAND = 2;

/** A percentage to so many significant digits, as the messages write it: "0.012 %", "2.7 %", "100 %". */
function percentWords(percent: number, digits: number): string {
  return `${Number(percent.toPrecision(digits)).toString()} %`;
}

/** The share a run takes without asking, as the messages write it: "0.2 %". */
export const WARNED_SHARE_WORDS = percentWords(WARNED_SHARE_ACKNOWLEDGED * 100, 2);

/**
 * The share of a mesh's elements that are warned, as the messages write it: a percentage to two
 * significant digits ("0.012 %", "0.36 %", "2.7 %"), and to as many more as it takes to read above
 * the share a run asks from when it is above it (43 of 21,000 is "0.205 %", never "0.2 %"). A share
 * that would round to nothing is "under 0.001 %".
 */
export function warnedSharePercent(warned: number, elementCount: number): string {
  if (!(elementCount > 0) || warned <= 0) return "0 %";
  const percent = (warned / elementCount) * 100;
  if (percent < 0.001) return "under 0.001 %";
  const above = warned * 1000 > elementCount * WARNED_IN_A_THOUSAND;
  for (let digits = 2; digits < 9; digits++) {
    const words = percentWords(percent, digits);
    if (!above || words !== WARNED_SHARE_WORDS) return words;
  }
  return percentWords(percent, 9);
}

/**
 * The share of one body's elements outside a warning limit above which a run waits for its user's
 * acknowledgement, whatever the share of the whole mesh (SPEC 4.3; M20.36, ADR-266): 5 percent.
 * A share of the whole mesh cannot see one small body of an assembly warned through and through
 * (a thin pad with all 42 of its elements warned is 0.17 percent of its mesh); this one does.
 */
export const WARNED_BODY_SHARE_ACKNOWLEDGED = 0.05;
/** The same share as whole elements in a hundred, which the rule compares by. */
const WARNED_BODY_IN_A_HUNDRED = 5;
/** The body share as the messages write it: "5 %". */
export const WARNED_BODY_SHARE_WORDS = percentWords(WARNED_BODY_SHARE_ACKNOWLEDGED * 100, 2);

/** A body of a mesh with its warned elements and its elements (M20.36). */
export interface WarnedBody {
  tag: number;
  warned: number;
  elements: number;
}

/**
 * Why a run on a WARN mesh waits for its user's acknowledgement (SPEC 4.3; M20.35, ADR-265;
 * M20.36, ADR-266). `mesh`: more than WARNED_SHARE_ACKNOWLEDGED of the mesh's elements are warned,
 * or the share cannot be told. `bodies`: the bodies more than WARNED_BODY_SHARE_ACKNOWLEDGED of
 * whose own elements are warned, the largest share first. `bodiesUnknown`: the mesh has more than
 * one body, or does not list its bodies, and does not count each body's warned elements (a mesh
 * made before M20.36), so a body's share cannot be told.
 */
export interface MeshWarningsHeld {
  mesh: boolean;
  bodies: WarnedBody[];
  bodiesUnknown: boolean;
}

/** A share compared in whole numbers: more than `inA` in `per` of `elements`. */
function moreThan(warned: number, elements: number, inA: number, per: number): boolean {
  return warned * per > elements * inA;
}

/**
 * Each body of the mesh with its warned elements, as far as the record tells them: null when the
 * mesh lists no bodies, or has more than one and does not count each one's warned elements. A mesh
 * of one body counts its body's warned elements in the gate's, recorded per body or not.
 */
export function warnedBodies(quality: Pick<MeshQuality, "gate" | "bodies"> | null | undefined): WarnedBody[] | null {
  const gate = quality?.gate;
  const bodies = quality?.bodies;
  if (gate === undefined || bodies === undefined || bodies.length === 0) return null;
  const [only] = bodies;
  if (bodies.length === 1 && only !== undefined) {
    return [{ tag: only.tag, warned: only.warnedElements ?? gate.warnedElements, elements: only.elements }];
  }
  if (bodies.some((b) => b.warnedElements === undefined || !Number.isFinite(b.warnedElements))) return null;
  return bodies.map((b) => ({ tag: b.tag, warned: b.warnedElements ?? 0, elements: b.elements }));
}

/**
 * Whether, and why, a run on the mesh waits for its user's acknowledgement of the warned elements
 * (SPEC 4.3; M20.35, ADR-265; M20.36, ADR-266): null when it does not. It waits when the mesh's
 * verdict is warn and more than WARNED_SHARE_ACKNOWLEDGED of the mesh's elements, or more than
 * WARNED_BODY_SHARE_ACKNOWLEDGED of one body's, are outside a warning limit. What cannot be told
 * holds the run: a warned mesh whose element count is not known, or whose record's warned count is
 * not a number, and one of more than one body that does not count each body's warned elements (or
 * lists no bodies). The counts are compared in whole elements, so a mesh or a body exactly at its
 * share is not held on any machine.
 */
export function meshWarningsHeld(
  quality: Pick<MeshQuality, "gate" | "bodies"> | null | undefined,
  elementCount: number | null | undefined,
): MeshWarningsHeld | null {
  const gate = quality?.gate;
  if (gate === undefined || gate.verdict !== "warn") return null;
  // A damaged record, whose warned count is not a number, is held as an unknown element count is.
  const mesh =
    !Number.isFinite(gate.warnedElements) ||
    elementCount === null ||
    elementCount === undefined ||
    !(elementCount > 0) ||
    moreThan(gate.warnedElements, elementCount, WARNED_IN_A_THOUSAND, 1000);
  const counted = warnedBodies(quality);
  const bodies = (counted ?? [])
    .filter((b) => b.elements > 0 && moreThan(b.warned, b.elements, WARNED_BODY_IN_A_HUNDRED, 100))
    .sort((a, b) => b.warned / b.elements - a.warned / a.elements || a.tag - b.tag);
  const bodiesUnknown = counted === null;
  return mesh || bodies.length > 0 || bodiesUnknown ? { mesh, bodies, bodiesUnknown } : null;
}

/**
 * Whether a run on the mesh waits for its user's acknowledgement of the warned elements: by the
 * share of the mesh or of one body (meshWarningsHeld; M20.35, ADR-265; M20.36, ADR-266).
 */
export function meshWarningsNeedAcknowledgement(
  quality: Pick<MeshQuality, "gate" | "bodies"> | null | undefined,
  elementCount: number | null | undefined,
): boolean {
  return meshWarningsHeld(quality, elementCount) !== null;
}

/** A body's share of warned elements as the messages write it: "100 %", "17 %", "5.1 %". */
export function warnedBodyPercent(body: WarnedBody): string {
  return percentWords((body.warned / body.elements) * 100, 2);
}

/**
 * The bodies a run waits on, in one sentence (M20.36): 'Body "Pad" has 42 of its 42 elements
 * outside a warning limit (100 %), more than 5 % of the body.', or for several, each with its
 * count, up to `most` and the rest counted. `labels` names the bodies (bodyLabels); without them,
 * by tag.
 */
export function heldBodiesSentence(bodies: readonly WarnedBody[], labels?: ReadonlyMap<number, string>, most = 3): string {
  const name = (b: WarnedBody) => bodyName(b.tag, labels ?? new Map());
  const count = (n: number) => n.toLocaleString("en");
  const [first] = bodies;
  if (bodies.length === 1 && first !== undefined) {
    const b = first;
    return (
      `Body ${name(b)} has ${count(b.warned)} of its ${count(b.elements)} elements outside a warning limit ` +
      `(${warnedBodyPercent(b)}), more than ${WARNED_BODY_SHARE_WORDS} of the body.`
    );
  }
  const shown = bodies.slice(0, most).map((b) => `body ${name(b)} (${count(b.warned)} of its ${count(b.elements)} elements, ${warnedBodyPercent(b)})`);
  const rest = bodies.length - shown.length;
  const items = rest > 0 ? [...shown, `${rest} more ${rest === 1 ? "body" : "bodies"}`] : shown;
  const list = `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} each have more than ${WARNED_BODY_SHARE_WORDS} of their elements outside a warning limit.`;
}

/** A body as the words of the warned-share rule name it (M20.36): `body "Pad"`, or `body 2` unnamed. */
export function warnedBodyName(tag: number, labels?: ReadonlyMap<number, string>): string {
  return `body ${bodyName(tag, labels ?? new Map())}`;
}

/**
 * Why a run waits on a mesh made before warned elements were counted body by body (M20.36): said
 * only when nothing else holds it. Generating the mesh again counts them, so that is the way out it
 * names; refining would not tell more.
 */
export const BODIES_NOT_COUNTED_WORDS =
  "The mesh was made before ClearFEA counted warned elements body by body, and whether one of its bodies has more than " +
  `${WARNED_BODY_SHARE_WORDS} of its elements warned cannot be told until the mesh is generated again.`;

/**
 * The mesh's quality gate before a run (SPEC 4.3, 4.11 and 10.5 row 11; M20.9a, ADR-232; M20.35,
 * ADR-265; M20.36, ADR-266): null when the run may start on the mesh, else why not. A mesh whose
 * verdict is fail refuses every run and names the rows that failed; one whose verdict is warn
 * refuses a run until its user acknowledges the warned rows, when more than
 * WARNED_SHARE_ACKNOWLEDGED of its elements, or more than WARNED_BODY_SHARE_ACKNOWLEDGED of one
 * body's, are warned (meshWarningsHeld). A mesh made before the gate has no verdict and is not held
 * by it. The verdict is about the mesh, never the design. The API refuses with this text and the
 * browser shows it beside the Run button. `labels` names the bodies (bodyLabels); without them, by
 * tag.
 */
export function meshGateProblem(
  quality: MeshQuality | null | undefined,
  elementCount: number | null | undefined,
  acknowledged: boolean,
  labels?: ReadonlyMap<number, string>,
): string | null {
  const gate = quality?.gate;
  if (gate?.verdict === "fail") {
    const rows = gateRows(quality, "fail").map(gateRow).join("; ");
    return (
      `The mesh fails its quality gate, so it cannot be solved (${rows}). ` +
      "Refine the mesh where these are, with a smaller size there or a smaller global size, and mesh again."
    );
  }
  const held = gate === undefined || acknowledged ? null : meshWarningsHeld(quality, elementCount);
  if (gate !== undefined && held !== null) {
    const rows = gateRows(quality, "warn").map(gateRow).join("; ");
    const known = Number.isFinite(gate.warnedElements) && elementCount !== null && elementCount !== undefined && elementCount > 0;
    const whole = !Number.isFinite(gate.warnedElements)
      ? "some of its elements"
      : !known
        ? `${gate.warnedElements.toLocaleString("en")} of its elements`
        : `${gate.warnedElements.toLocaleString("en")} of its ${(elementCount as number).toLocaleString("en")} elements, ` +
          `${warnedSharePercent(gate.warnedElements, elementCount as number)}` +
          (held.mesh ? `, which is more than ${WARNED_SHARE_WORDS}` : "");
    const why = [
      held.bodies.length > 0 ? heldBodiesSentence(held.bodies, labels) : null,
      held.bodiesUnknown && !held.mesh ? BODIES_NOT_COUNTED_WORDS : null,
    ].filter((w) => w !== null);
    // Held only because its bodies were not counted: meshing again is what counts them.
    const uncountedOnly = !held.mesh && held.bodies.length === 0;
    return (
      `The mesh's quality gate warns about ${whole} (${rows}). ${why.map((w) => `${w} `).join("")}` +
      (uncountedOnly
        ? "Acknowledge the warnings to run on this mesh, or generate the mesh again."
        : // Not "refine the mesh": it may have been made coarser so that it can be solved (M22.34).
          "Acknowledge the warnings to run on this mesh, or set a smaller local size where these are and mesh again; the rest of the mesh can stay as it is.")
    );
  }
  return null;
}
