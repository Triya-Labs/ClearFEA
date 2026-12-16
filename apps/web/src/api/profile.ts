// SPDX-License-Identifier: AGPL-3.0-or-later
// Client for /api/profile (M15.4, ADR-137): the signed-in user's name, picture, defaults for new
// projects and reports, sign-in sessions, data download, and the deletion of their account with its
// grace period (M24.4, ADR-278). Shapes: packages/spec/schemas/profile.schema.json.

import {
  type ProfileChange,
  type SignInSessionListResponse,
  type SignOutOthersResponse,
  type UserProfile,
  validateProfileResponse,
  validateSignInSessionListResponse,
  validateSignOutOthersResponse,
} from "@clearfea/spec";
import { type ApiResult, apiDownload, apiRequest, apiUpload, type Download } from "./request";

/** Where the user's picture is served; a version query makes the browser fetch a replaced one. */
export const picturePath = (storedAt: string) => `/api/profile/picture?v=${encodeURIComponent(storedAt)}`;

function profile(result: ApiResult<{ profile: UserProfile }>): ApiResult<UserProfile> {
  return result.kind === "ok" ? { kind: "ok", value: result.value.profile } : result;
}

export async function fetchProfile(): Promise<ApiResult<UserProfile>> {
  return profile(await apiRequest("GET", "/api/profile", validateProfileResponse));
}

export async function saveProfile(change: ProfileChange): Promise<ApiResult<UserProfile>> {
  return profile(await apiRequest("PATCH", "/api/profile", validateProfileResponse, change));
}

export async function uploadPicture(file: Blob): Promise<ApiResult<UserProfile>> {
  return profile(await apiUpload("/api/profile/picture", validateProfileResponse, file, "PUT"));
}

export async function deletePicture(): Promise<ApiResult<UserProfile>> {
  return profile(await apiRequest("DELETE", "/api/profile/picture", validateProfileResponse));
}

export function fetchSessions(): Promise<ApiResult<SignInSessionListResponse>> {
  return apiRequest("GET", "/api/profile/sessions", validateSignInSessionListResponse);
}

export function signOutOthers(): Promise<ApiResult<SignOutOthersResponse>> {
  return apiRequest("POST", "/api/profile/sessions/sign-out-others", validateSignOutOthersResponse);
}

/** Every record ClearFEA keeps about the user, as one JSON file to save. */
export function downloadData(): Promise<ApiResult<Download>> {
  return apiDownload("/api/profile/export", "clearfea-data.json");
}

/**
 * Where the archive of everything the user owns is served, records and files (M24.4): opened as a
 * link, so the browser saves it as it arrives, however large, and never holds it whole.
 */
export const DATA_ARCHIVE_PATH = "/api/profile/export/archive";

/** Sets the account to be deleted after the grace period, given the address it signs in with again. */
export async function requestDeletion(confirm: string): Promise<ApiResult<UserProfile>> {
  return profile(await apiRequest("POST", "/api/profile/deletion", validateProfileResponse, { confirm }));
}

/** Takes back the deletion asked for, while the grace period lasts. */
export async function cancelDeletion(): Promise<ApiResult<UserProfile>> {
  return profile(await apiRequest("DELETE", "/api/profile/deletion", validateProfileResponse));
}
