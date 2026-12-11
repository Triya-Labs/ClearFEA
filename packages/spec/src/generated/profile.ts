// SPDX-License-Identifier: AGPL-3.0-or-later
// Generated from packages/spec/schemas/profile.schema.json by packages/spec/scripts/generate.mjs.
// Do not edit by hand; change the schema and run `make spec`.

import schema from "../../schemas/profile.schema.json";
import { validator } from "../validate";

/**
 * How much of the workbench a user sees (SPEC 0.6, 13.2 rule 5; M19.2d, ADR-183): simple shows the L1 commands and fields, advanced every level. A simulation may override it (SimulationView.mode in simulation.schema.json).
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "InterfaceMode".
 */
export type InterfaceMode = "simple" | "advanced";

/**
 * Wire shapes of the profile routes (M15.4, ADR-137): the signed-in user's name and picture, the unit system new projects start with, the names their new reports' title blocks start with, the interface mode their simulations open in (M19.2d), whether they have been shown the first-run overlay (M19.14a), their sign-in sessions and a download of their data. Each message is a definition under $defs.
 */
export interface Profile {
  [k: string]: unknown;
}
/**
 * The names a simulation's report title block starts with until its report options are saved (ReportOptions in report.schema.json); empty fields stay empty.
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "DefaultTitleBlock".
 */
export interface DefaultTitleBlock {
  preparedBy: string;
  checkedBy: string;
  approvedBy: string;
}
/**
 * The signed-in user as their profile page shows them.
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "UserProfile".
 */
export interface UserProfile {
  id: string;
  login: string;
  name: string;
  /**
   * The address they sign in with; null for the local test users.
   */
  email: string | null;
  /**
   * When the picture they uploaded was stored, to tell the browser a new one apart; null without one.
   */
  picture: string | null;
  /**
   * The unit system id (packages/spec/units.json) new projects start with. A project keeps its own once made.
   */
  defaultUnitSystem: string;
  titleBlock: DefaultTitleBlock;
  /**
   * The mode the user's simulations open in unless one says otherwise; advanced until the user chooses (ADR-183).
   */
  interfaceMode: "simple" | "advanced";
  /**
   * When the user was shown the first-run overlay of the tutorial example, or chose not to follow it (SPEC 13.9, ADR-197); null until then, while the start page marks the tutorial "start here".
   */
  firstRunSeenAt: string | null;
  /**
   * How this site signs people in (ADR-097).
   */
  signIn: "password" | "google";
  createdAt: string;
}
/**
 * Answer to GET and PATCH /api/profile, and to PUT and DELETE /api/profile/picture.
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "ProfileResponse".
 */
export interface ProfileResponse {
  profile: UserProfile;
}
/**
 * Body of PATCH /api/profile: what changes; a field left out stays.
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "ProfileChange".
 */
export interface ProfileChange {
  name?: string;
  defaultUnitSystem?: string;
  titleBlock?: DefaultTitleBlock;
  interfaceMode?: InterfaceMode;
  /**
   * Records that the user has been shown the first-run overlay, or chose not to follow it (ADR-197). Only the first time is kept; it cannot be taken back.
   */
  firstRunSeen?: true;
}
/**
 * One signed-in browser of the user (Google sign-in only).
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "SignInSession".
 */
export interface SignInSession {
  id: string;
  createdAt: string;
  /**
   * When the session was last renewed.
   */
  lastActiveAt: string;
  expiresAt: string;
  /**
   * The browser's user agent, as it sent it.
   */
  browser: string | null;
  /**
   * True for the session that asked.
   */
  current: boolean;
}
/**
 * Answer to GET /api/profile/sessions. With password sign-in (the local test users) sessions are signed cookies that are not stored, so none are listed and `listed` is false.
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "SignInSessionListResponse".
 */
export interface SignInSessionListResponse {
  listed: boolean;
  sessions: SignInSession[];
}
/**
 * Answer to POST /api/profile/sessions/sign-out-others: how many other sessions were ended.
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "SignOutOthersResponse".
 */
export interface SignOutOthersResponse {
  ended: number;
}
/**
 * The file GET /api/profile/export downloads: everything ClearFEA keeps about the user as records, in SI units as stored. Stored files (STEP files, meshes, results, reports) are listed by name with their size, not included; each is downloaded from its own page.
 *
 * This interface was referenced by `Profile`'s JSON-Schema
 * via the `definition` "DataExport".
 */
export interface DataExport {
  /**
   * The layout of this file; raised when it changes.
   */
  format: 1;
  exportedAt: string;
  profile: UserProfile;
  folders: {}[];
  projects: {}[];
  geometries: {}[];
  simulations: {}[];
  meshes: {}[];
  runs: {}[];
  ledger: {}[];
  files: {
    key: string;
    bytes: number;
  }[];
}

export const InterfaceModeValues = ["simple", "advanced"] as const satisfies readonly InterfaceMode[];
export const validateInterfaceMode = validator<InterfaceMode>(schema, "InterfaceMode");
export const validateDefaultTitleBlock = validator<DefaultTitleBlock>(schema, "DefaultTitleBlock");
export const validateUserProfile = validator<UserProfile>(schema, "UserProfile");
export const validateProfileResponse = validator<ProfileResponse>(schema, "ProfileResponse");
export const validateProfileChange = validator<ProfileChange>(schema, "ProfileChange");
export const validateSignInSession = validator<SignInSession>(schema, "SignInSession");
export const validateSignInSessionListResponse = validator<SignInSessionListResponse>(schema, "SignInSessionListResponse");
export const validateSignOutOthersResponse = validator<SignOutOthersResponse>(schema, "SignOutOthersResponse");
export const validateDataExport = validator<DataExport>(schema, "DataExport");
