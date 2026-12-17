// SPDX-License-Identifier: AGPL-3.0-or-later
// The Supports and Loads worksheets (SPEC 8.2, 9.2; M21.9, ADR-312): one row per item of the
// group, with its kind, what it acts on, its values as entered and whether it is suppressed. The
// group's panel draws them as a table; a row opens its item. Phase 0 solves one step, so the
// worksheets have no steps column (SPEC 9.1's load steps are a Phase 1 item).

import {
  loadKinds,
  type Load,
  type SavedSelection,
  type SimulationSpec,
  type Support,
  savedSelections,
  supportKinds,
} from "@clearfea/spec";

export interface WorksheetRow {
  id: string;
  name: string;
  /** The item's kind, as the tree and the ribbon name it. */
  kind: string;
  /** What it acts on: a saved selection, or the count of faces, edges, vertices or bodies. */
  scope: string;
  /** Its values as entered, in the order of its panel; an empty value is a dash. */
  values: string;
  suppressed: boolean;
}

type Item = Support | Load;

/** Keys that say what an item acts on or who it is, not a value it has. */
const NOT_VALUES = new Set(["id", "type", "name", "suppressed", "selection", "faces", "edges", "points", "bodies", "coordinateSystem"]);

/** Words for a value's key where splitting the camel case would not do. */
const KEY_WORDS: Readonly<Record<string, string>> = {
  x: "x",
  y: "y",
  z: "z",
  change: "change",
  fluidDensity: "fluid density",
  freeSurface: "free surface at",
  axisPoint: "axis through",
  axisDirection: "axis along",
  angularVelocity: "angular velocity",
  ambientTemperature: "ambient temperature",
  flow: "heat flow",
  flux: "heat flux",
  power: "power per volume",
};

/** The rows of a group's worksheet, in the setup's order. */
export function worksheetRows(spec: SimulationSpec, group: "supports" | "loads"): WorksheetRow[] {
  const selections = new Map(savedSelections(spec).map((s) => [s.id, s]));
  const systems = new Map((spec.coordinateSystems ?? []).map((c) => [c.id, c.name]));
  const items: readonly Item[] = group === "supports" ? spec.supports : spec.loads;
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    kind: group === "supports" ? supportKinds[item.type as keyof typeof supportKinds] : loadKinds[item.type as keyof typeof loadKinds],
    scope: scopeText(item, selections),
    values: valuesText(item, systems),
    suppressed: item.suppressed === true,
  }));
}

/** What an item acts on, in words. */
export function scopeText(item: Item, selections: ReadonlyMap<string, SavedSelection>): string {
  const record = item as Partial<Record<"selection" | "faces" | "edges" | "points" | "bodies", unknown>>;
  const selection = typeof record.selection === "string" ? selections.get(record.selection) : undefined;
  const counted = (list: unknown, one: string, many: string) => {
    const n = Array.isArray(list) ? list.length : 0;
    return `${n} ${n === 1 ? one : many}`;
  };
  let entities: string;
  if (Array.isArray(record.points)) entities = counted(record.points, "vertex", "vertices");
  else if (Array.isArray(record.edges) && record.edges.length > 0 && !(Array.isArray(record.faces) && record.faces.length > 0)) {
    entities = counted(record.edges, "edge", "edges");
  } else if (Array.isArray(record.faces)) {
    entities = counted(record.faces, "face", "faces");
    if (Array.isArray(record.edges) && record.edges.length > 0) entities += `, ${counted(record.edges, "edge", "edges")}`;
  } else if (Array.isArray(record.edges)) entities = counted(record.edges, "edge", "edges");
  else if (Array.isArray(record.bodies)) entities = counted(record.bodies, "body", "bodies");
  else return "Every body";
  return selection === undefined ? entities : `Saved selection "${selection.name}" (${entities})`;
}

/** An item's values as entered, in words: its quantities with their units, a dash where one is
 * not entered, "free" where a component of a displacement or cylindrical support is left free,
 * and the coordinate system its components are in. */
export function valuesText(item: Item, systems: ReadonlyMap<string, string>): string {
  if (item.type === "fixed") return "Every direction held";
  if (item.type === "frictionless" || item.type === "symmetry") return "Held normal to the faces";
  if (item.type === "insulated") return "No heat crosses the faces";
  const empty = item.type === "displacement" || item.type === "cylindrical" ? "free" : "–";
  const parts: string[] = [];
  const record = item as unknown as Record<string, unknown>;
  const xyz = ["x", "y", "z"].every((k) => k in record);
  if (xyz) parts.push(`(${["x", "y", "z"].map((k) => quantityText(record[k], empty)).join(", ")})`);
  for (const [key, value] of Object.entries(record)) {
    if (NOT_VALUES.has(key) || (xyz && (key === "x" || key === "y" || key === "z"))) continue;
    parts.push(`${keyWords(key)} ${valueText(value, empty)}`);
  }
  const system = "coordinateSystem" in record && typeof record.coordinateSystem === "string" ? systems.get(record.coordinateSystem) : undefined;
  if (system !== undefined) parts.push(`in "${system}"`);
  return parts.join("; ");
}

function keyWords(key: string): string {
  return KEY_WORDS[key] ?? key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
}

function isQuantity(value: unknown): value is { value: number; unit: string } {
  return typeof value === "object" && value !== null && "value" in value && "unit" in value && typeof value.value === "number";
}

function quantityText(value: unknown, empty: string): string {
  if (value === null || value === undefined) return empty;
  if (isQuantity(value)) return `${value.value} ${value.unit}`;
  if (typeof value === "number") return String(value);
  return "–";
}

function valueText(value: unknown, empty: string): string {
  if (value === null || value === undefined) return empty;
  if (isQuantity(value) || typeof value === "number") return quantityText(value, empty);
  if (typeof value === "string") return value;
  if (typeof value === "object" && "expression" in value && typeof value.expression === "string") return value.expression;
  if (typeof value === "object" && "x" in value && "y" in value && "z" in value) {
    const v = value as Record<"x" | "y" | "z", unknown>;
    return `(${[v.x, v.y, v.z].map((c) => quantityText(c, "–")).join(", ")})`;
  }
  return "–";
}
