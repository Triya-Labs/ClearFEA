// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/storage.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/storage.schema.json";
import { validator } from "../validate";

/**
 * What stored files are: geometry (the STEP file, topology and display mesh), mesh (volume and display meshes), results (a run's solver input, log and viewer files, kept permanently), rawOutput (a run's results.frd and results.dat, kept for the retention period unless the run is pinned), report (reports, report figures, the report logo and the profile picture).
 *
 * This interface was referenced by `Storage`'s JSON-Schema
 * via the `definition` "StorageKind".
 */
export type StorageKind = "geometry" | "mesh" | "results" | "rawOutput" | "report";

/**
 * Wire shapes of the storage route (M8.6, ADR-086; docs/ARCHITECTURE.md section 4). Sizes are in bytes. Each message is a definition under $defs.
 */
export interface Storage {
  [k: string]: unknown;
}
/**
 * The bytes and number of files of one kind.
 *
 * This interface was referenced by `Storage`'s JSON-Schema
 * via the `definition` "StoragePart".
 */
export interface StoragePart {
  kind: StorageKind;
  bytes: number;
  files: number;
}
/**
 * A run that holds raw solver output, with its size and what happens to it.
 *
 * This interface was referenced by `Storage`'s JSON-Schema
 * via the `definition` "StorageRun".
 */
export interface StorageRun {
  id: string;
  simulationId: string;
  simulationName: string;
  startedAt: string;
  bytes: number;
  pinned: boolean;
  /**
   * When the retention period ends; null when the run is pinned.
   */
  keptUntil: string | null;
}
/**
 * The signed-in user's storage: every file kept for them, by kind, against the storage limit, and the runs that hold raw solver output, newest first. The daily sweep removes raw output past its retention period. Storage is never charged (SPEC 15.6, ADR-169); while what is outside the trash is at or over the limit, new uploads and runs are refused (M23.5, ADR-322).
 *
 * This interface was referenced by `Storage`'s JSON-Schema
 * via the `definition` "StorageView".
 */
export interface StorageView {
  /**
   * Every file the user's records name, the trash's included, less the files the system space holds, which copies of examples and verification cases name and which count against no one.
   */
  usedBytes: number;
  /**
   * The part of usedBytes that records in projects in the trash name. It does not count against the limit, and goes for good when the trash is purged.
   */
  trashBytes: number;
  /**
   * The storage limit per user (the setting storage_free_bytes): new uploads and runs are refused while usedBytes less trashBytes is at or over it.
   */
  freeBytes: number;
  /**
   * Days raw solver output is kept after a run ends unless the run is pinned.
   */
  retentionDays: number;
  /**
   * Days before its removal that a run's raw solver output is listed as going soon (the setting raw_output_notice_days).
   */
  noticeDays: number;
  /**
   * One entry per kind, in the order of StorageKind.
   */
  parts: StoragePart[];
  runs: StorageRun[];
}
/**
 * Answer to GET /api/storage.
 *
 * This interface was referenced by `Storage`'s JSON-Schema
 * via the `definition` "StorageResponse".
 */
export interface StorageResponse {
  storage: StorageView;
}

export const StorageKindValues = ["geometry", "mesh", "results", "rawOutput", "report"] as const satisfies readonly StorageKind[];
export const validateStorageKind = validator<StorageKind>(schema, "StorageKind");
export const validateStoragePart = validator<StoragePart>(schema, "StoragePart");
export const validateStorageRun = validator<StorageRun>(schema, "StorageRun");
export const validateStorageView = validator<StorageView>(schema, "StorageView");
export const validateStorageResponse = validator<StorageResponse>(schema, "StorageResponse");
