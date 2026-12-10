// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/examples.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/examples.schema.json";
import { validator } from "../validate";

/**
 * An example's id in the manifest (lower case, digits and hyphens), or a verification case's id such as V-01.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleId".
 */
export type ExampleId = string;
/**
 * An example of the manifest, or a verification case of verification/cases (M19.6d).
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleKind".
 */
export type ExampleKind = "example" | "verification";
/**
 * x, y, z in the definition's unit.
 *
 * @minItems 3
 * @maxItems 3
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExamplePoint".
 */
export type ExamplePoint = [number, number, number];
/**
 * @minItems 1
 * @maxItems 100
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleChecks".
 */
export type ExampleChecks = [ExampleCheckResult, ...ExampleCheckResult[]];

/**
 * The examples a server holds in its system space (SPEC 13.4, M19.6a, ADR-181): the manifest that defines them (packages/spec/samples/manifest.json), what the loader reports after running one through the platform, and the list of what the system space holds. Lengths in a definition are in its STEP file's unit; a view's are in metres. Each message is a definition under $defs.
 */
export interface Examples {
  [k: string]: unknown;
}
/**
 * An axis-aligned box in the definition's unit. A face is named by the one face of the geometry whose bounding box this is (within 0.01 of the unit); a check's box limits it to the part of its face inside.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleBox".
 */
export interface ExampleBox {
  min: ExamplePoint;
  max: ExamplePoint;
}
/**
 * A check's expected value as entered, in any unit of packages/spec/units.json for its quantity.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleReference".
 */
export interface ExampleReference {
  value: number;
  unit: string;
}
/**
 * A check the example's result must meet, read as a verification case's check is (verification/README.md): a quantity on a named face (optionally inside a box), or a support's reaction. A load whose checks are not all met keeps the stored run it had.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleDefinitionCheck".
 */
export interface ExampleDefinitionCheck {
  name: string;
  /**
   * A quantity of the verification harness, such as vonMises, displacement.x or reaction.x.
   */
  quantity: string;
  /**
   * The named face it is read on.
   */
  face?: string;
  /**
   * For a reaction or moment: the id of a support in spec.json.
   */
  support?: string;
  /**
   * For a heat flow: the id of a load in spec.json.
   */
  load?: string;
  /**
   * For a frequency or mode shape: the mode, from 1.
   */
  mode?: number;
  box?: ExampleBox;
  reference: ExampleReference;
  /**
   * The relative difference allowed, such as 0.01 for 1 percent.
   */
  tolerance: number;
  /**
   * The hand check behind the expected value, in one or two sentences.
   */
  why: string;
}
/**
 * One example: a STEP file, a setup with its mesh settings (spec.json in the folder, faces by the names below), a saved view, one line on what it shows, and the checks its result must meet. Made for this project.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleDefinition".
 */
export interface ExampleDefinition {
  id: ExampleId;
  title: string;
  /**
   * One line on what it shows.
   */
  summary: string;
  /**
   * Its folder beside the manifest.
   */
  folder: string;
  /**
   * Its STEP file in that folder.
   */
  step: string;
  /**
   * The length unit the STEP file declares, confirmed after the upload.
   */
  unit: string;
  /**
   * Each face the setup and the checks name, by its bounding box.
   */
  faces: {
    [k: string]: ExampleBox;
  };
  /**
   * Each edge a support names, by its bounding box (ADR-105).
   */
  edges?: {
    [k: string]: ExampleBox;
  };
  /**
   * The saved view of the example's result, a ViewSettings of view.schema.json; packages/spec/test/examples.test.ts checks it against that definition, and the API does again when the loader saves it.
   */
  view: {
    [k: string]: unknown;
  };
  /**
   * @minItems 1
   */
  checks: [ExampleDefinitionCheck, ...ExampleDefinitionCheck[]];
}
/**
 * packages/spec/samples/manifest.json.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleManifest".
 */
export interface ExampleManifest {
  version: 1;
  examples: ExampleDefinition[];
}
/**
 * One row of a load's result table, as the loader printed it: the expected and found values with their units, the difference and what was allowed.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleCheckResult".
 */
export interface ExampleCheckResult {
  name: string;
  expected: string;
  found: string;
  error: string;
  tolerance: string;
  ok: boolean;
}
/**
 * Body of POST /api/examples/{id}/loads, sent by the loader signed in as the system account: a succeeded run of the system space and how its checks came out. With every check met the run becomes the example's stored run; otherwise the stored run stays and the failure is kept beside it.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleLoadRequest".
 */
export interface ExampleLoadRequest {
  kind: ExampleKind;
  title: string;
  summary: string;
  /**
   * The definition's SHA-256 as the loader computed it, in hex: an unchanged definition is not loaded again.
   */
  fingerprint: string;
  runId: string;
  checks: ExampleChecks;
}
/**
 * The last load whose checks were not all met, kept beside the stored run it did not replace; null when the stored run is the last load.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleFailure".
 */
export interface ExampleFailure {
  at: string;
  fingerprint: string;
  runId: string;
  checks: ExampleChecks;
}
/**
 * What the system space holds for one definition: its stored run, the records it belongs to, and how its checks came out. Names and words come from the definition, never from a user's records.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "Example".
 */
export interface Example {
  id: ExampleId;
  kind: ExampleKind;
  title: string;
  summary: string;
  /**
   * The stored run's analysis type, as its spec names it.
   */
  analysis: string;
  fingerprint: string;
  projectId: string;
  simulationId: string;
  /**
   * The stored run.
   */
  runId: string;
  /**
   * The stored run's estimated solve time; null when it has none.
   */
  estimatedSeconds: number | null;
  /**
   * The solver time the stored run used, in whole seconds; null when not recorded.
   */
  usedSeconds: number | null;
  checks: ExampleChecks;
  /**
   * When the stored run became the example's.
   */
  loadedAt: string;
  lastFailure: ExampleFailure | null;
}
/**
 * Answer to GET /api/examples: every definition the system space holds a stored run for, by id.
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleListResponse".
 */
export interface ExampleListResponse {
  examples: Example[];
}
/**
 * Answer to POST /api/examples/{id}/loads: whether the run became the stored run, and what the system space now holds for the definition (null when a first load failed its checks).
 *
 * This interface was referenced by `Examples`'s JSON-Schema
 * via the `definition` "ExampleLoadResponse".
 */
export interface ExampleLoadResponse {
  stored: boolean;
  example: Example | null;
}

export const validateExampleId = validator<ExampleId>(schema, "ExampleId");
export const ExampleKindValues = ["example", "verification"] as const satisfies readonly ExampleKind[];
export const validateExampleKind = validator<ExampleKind>(schema, "ExampleKind");
export const validateExamplePoint = validator<ExamplePoint>(schema, "ExamplePoint");
export const validateExampleBox = validator<ExampleBox>(schema, "ExampleBox");
export const validateExampleReference = validator<ExampleReference>(schema, "ExampleReference");
export const validateExampleDefinitionCheck = validator<ExampleDefinitionCheck>(schema, "ExampleDefinitionCheck");
export const validateExampleDefinition = validator<ExampleDefinition>(schema, "ExampleDefinition");
export const validateExampleManifest = validator<ExampleManifest>(schema, "ExampleManifest");
export const validateExampleCheckResult = validator<ExampleCheckResult>(schema, "ExampleCheckResult");
export const validateExampleChecks = validator<ExampleChecks>(schema, "ExampleChecks");
export const validateExampleLoadRequest = validator<ExampleLoadRequest>(schema, "ExampleLoadRequest");
export const validateExampleFailure = validator<ExampleFailure>(schema, "ExampleFailure");
export const validateExample = validator<Example>(schema, "Example");
export const validateExampleListResponse = validator<ExampleListResponse>(schema, "ExampleListResponse");
export const validateExampleLoadResponse = validator<ExampleLoadResponse>(schema, "ExampleLoadResponse");
