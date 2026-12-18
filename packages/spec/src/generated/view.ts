// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/view.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/view.schema.json";
import { validator } from "../validate";

/**
 * x, y, z in metres, in the geometry's axes.
 *
 * @minItems 3
 * @maxItems 3
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewPoint".
 */
export type ViewPoint = [number, number, number];
/**
 * A quantity the result view can colour the model by (apps/web/src/viewer/resultFields.ts); temperature for a steady-state thermal run (M5.1), and its heat flux magnitude and components (M5.3); a modal run's mode shape (M6.2), whose mode a view keeps in mode; the displacement's components (M16.2); the Tresca and maximum shear stress, the equivalent strain, the mechanical and thermal strain of a static step with temperatures, and CalculiX's error estimate (M21.7, ADR-303).
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ResultQuantity".
 */
export type ResultQuantity =
  | "displacement"
  | "displacementX"
  | "displacementY"
  | "displacementZ"
  | "vonMises"
  | "principal1"
  | "principal2"
  | "principal3"
  | "stressXX"
  | "stressYY"
  | "stressZZ"
  | "stressXY"
  | "stressYZ"
  | "stressZX"
  | "strainXX"
  | "strainYY"
  | "strainZZ"
  | "strainXY"
  | "strainYZ"
  | "strainZX"
  | "safetyFactor"
  | "tresca"
  | "maxShear"
  | "equivalentStrain"
  | "mechanicalStrainXX"
  | "mechanicalStrainYY"
  | "mechanicalStrainZZ"
  | "mechanicalStrainXY"
  | "mechanicalStrainYZ"
  | "mechanicalStrainZX"
  | "thermalStrainXX"
  | "thermalStrainYY"
  | "thermalStrainZZ"
  | "thermalStrainXY"
  | "thermalStrainYZ"
  | "thermalStrainZX"
  | "stressError"
  | "temperature"
  | "heatFlux"
  | "heatFluxX"
  | "heatFluxY"
  | "heatFluxZ"
  | "modeShape";
/**
 * How the result view draws the shape: undeformed, at true scale, or exaggerated to be seen.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "Deformation".
 */
export type Deformation = "undeformed" | "true" | "auto";
/**
 * The colours of the result bands from the smallest value to the largest (M17.1, ADR-118): rainbow (blue to red, the default), cool to warm (blue through white to red), viridis (purple through green to yellow) or greyscale (black to white).
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ColourMap".
 */
export type ColourMap = "rainbow" | "coolWarm" | "viridis" | "greyscale";
/**
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewName".
 */
export type ViewName = string;

/**
 * Saved views of a simulation (M3.6, ADR-055): where the camera is, which bodies are hidden and, for views saved on results, what the result view shows. The report (M7) draws its pictures from them. Lengths are in metres. Each message is a definition under $defs.
 */
export interface View {
  [k: string]: unknown;
}
/**
 * The camera looks from position at target, with the y axis up on screen (the viewer orbits about y). Its field of view is the viewer's own.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewCamera".
 */
export interface ViewCamera {
  position: ViewPoint;
  target: ViewPoint;
}
/**
 * The components a vector or tensor quantity is shown in (M16.2, ADR-139): along the axes of one of the run's coordinate systems (cartesian), or radial, hoop and axial about its z axis through its origin (cylindrical). Null or left out: global axes. Display only; the run's fields stay in global components.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ResultComponents".
 */
export interface ResultComponents {
  /**
   * The id of a coordinate system in the run's spec.
   */
  system: string;
  kind: "cartesian" | "cylindrical";
}
/**
 * A cut plane across one axis (M3.4): at is where along the model it lies, 0 at the smallest coordinate and 1 at the largest; it cuts away the larger coordinates unless flipped.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewCut".
 */
export interface ViewCut {
  axis: 0 | 1 | 2;
  at: number;
  flipped: boolean;
}
/**
 * How the result bands are drawn (M17.1, ADR-118): how many bands, in which colours, and over the values drawn (range null) or a fixed range in SI units, values beyond it taking the end colours. Display only: no value is computed differently.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewLegend".
 */
export interface ViewLegend {
  /**
   * How many bands; with continuous colours, how many steps the legend's values are written at.
   */
  bands: number;
  colourMap: ColourMap;
  /**
   * How values are placed between the ends (M21.11, ADR-307): linear, or logarithmic, which needs values above zero (where the values drawn reach zero or below, the scale starts at the smallest value above zero, at most six decades below the largest, and values at or below it take the lowest colour; with none above zero the view is drawn linear and says so). Left out for linear.
   */
  scale?: "linear" | "log";
  /**
   * True for colours that change smoothly with the value in place of bands of one colour each (M21.11, ADR-307). Left out for bands.
   */
  continuous?: boolean;
  range: {
    min: number;
    max: number;
  } | null;
}
/**
 * The safety factor tool's settings (SPEC 11.5; M21.11, ADR-307): a field worked out in the browser from the run's nodal stresses, by a theory (von Mises, Tresca, maximum principal stress or Mohr-Coulomb) against a limit (each material's yield strength, its ultimate tensile strength or a limit typed in), drawn as a safety factor, a safety margin (factor minus one) or a stress ratio. Display only. Limits typed in are in pascals: tension for a limit typed in, compression for Mohr-Coulomb's compressive limit (left out or null: the tensile limit).
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewSafety".
 */
export interface ViewSafety {
  theory: "vonMises" | "tresca" | "maxPrincipal" | "mohrCoulomb";
  limit: "yield" | "ultimate" | "custom";
  output: "factor" | "margin" | "ratio";
  tension?: number | null;
  compression?: number | null;
}
/**
 * What a view saved on results shows. Probes are not kept: they belong to one run's mesh.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewResult".
 */
export interface ViewResult {
  quantity: ResultQuantity;
  deformation: Deformation;
  /**
   * Whether the min and max markers are drawn.
   */
  extremes: boolean;
  /**
   * The mode a view of a modal run's mode shape shows, from 1 (M6.2); left out for other quantities.
   */
  mode?: number;
  /**
   * The load case or combination a view of a run with load cases shows, by its id in the setup (M21.4, ADR-317); left out for the first load case and for runs without load cases. A run without that id shows its first.
   */
  resultSet?: string;
  cut: ViewCut | null;
  /**
   * The components the quantity is shown in (M16.2); left out or null for global axes.
   */
  components?: ResultComponents | null;
  /**
   * The legend's bands, colours and range (M17.1); left out or null for 9 rainbow bands over the values drawn.
   */
  legend?: ViewLegend | null;
  /**
   * The safety factor tool's settings when the view shows safetyFactor (M21.11); left out or null for the run's stored safety factor against yield.
   */
  safety?: ViewSafety | null;
}
/**
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewSettings".
 */
export interface ViewSettings {
  camera: ViewCamera;
  /**
   * Tags (topology.json) of the bodies not drawn. At least one body of the geometry stays shown.
   */
  hiddenBodies: number[];
  /**
   * Null for a view saved on the geometry or the mesh.
   */
  result: ViewResult | null;
}
/**
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "SavedView".
 */
export interface SavedView {
  id: string;
  name: ViewName;
  settings: ViewSettings;
  updatedAt: string;
}
/**
 * Body of POST /api/simulations/:id/views. A view of the same name in the simulation is replaced.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "SaveViewRequest".
 */
export interface SaveViewRequest {
  name: ViewName;
  settings: ViewSettings;
}
/**
 * Answer to POST /api/simulations/:id/views.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewResponse".
 */
export interface ViewResponse {
  view: SavedView;
}
/**
 * Answer to GET /api/simulations/:id/views: the simulation's views by name.
 *
 * This interface was referenced by `View`'s JSON-Schema
 * via the `definition` "ViewListResponse".
 */
export interface ViewListResponse {
  views: SavedView[];
}

export const validateViewPoint = validator<ViewPoint>(schema, "ViewPoint");
export const validateViewCamera = validator<ViewCamera>(schema, "ViewCamera");
export const ResultQuantityValues = ["displacement", "displacementX", "displacementY", "displacementZ", "vonMises", "principal1", "principal2", "principal3", "stressXX", "stressYY", "stressZZ", "stressXY", "stressYZ", "stressZX", "strainXX", "strainYY", "strainZZ", "strainXY", "strainYZ", "strainZX", "safetyFactor", "tresca", "maxShear", "equivalentStrain", "mechanicalStrainXX", "mechanicalStrainYY", "mechanicalStrainZZ", "mechanicalStrainXY", "mechanicalStrainYZ", "mechanicalStrainZX", "thermalStrainXX", "thermalStrainYY", "thermalStrainZZ", "thermalStrainXY", "thermalStrainYZ", "thermalStrainZX", "stressError", "temperature", "heatFlux", "heatFluxX", "heatFluxY", "heatFluxZ", "modeShape"] as const satisfies readonly ResultQuantity[];
export const validateResultQuantity = validator<ResultQuantity>(schema, "ResultQuantity");
export const validateResultComponents = validator<ResultComponents>(schema, "ResultComponents");
export const DeformationValues = ["undeformed", "true", "auto"] as const satisfies readonly Deformation[];
export const validateDeformation = validator<Deformation>(schema, "Deformation");
export const validateViewCut = validator<ViewCut>(schema, "ViewCut");
export const ColourMapValues = ["rainbow", "coolWarm", "viridis", "greyscale"] as const satisfies readonly ColourMap[];
export const validateColourMap = validator<ColourMap>(schema, "ColourMap");
export const validateViewLegend = validator<ViewLegend>(schema, "ViewLegend");
export const validateViewSafety = validator<ViewSafety>(schema, "ViewSafety");
export const validateViewResult = validator<ViewResult>(schema, "ViewResult");
export const validateViewSettings = validator<ViewSettings>(schema, "ViewSettings");
export const validateViewName = validator<ViewName>(schema, "ViewName");
export const validateSavedView = validator<SavedView>(schema, "SavedView");
export const validateSaveViewRequest = validator<SaveViewRequest>(schema, "SaveViewRequest");
export const validateViewResponse = validator<ViewResponse>(schema, "ViewResponse");
export const validateViewListResponse = validator<ViewListResponse>(schema, "ViewListResponse");
