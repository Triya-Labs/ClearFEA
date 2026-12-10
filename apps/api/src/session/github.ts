// SPDX-License-Identifier: AGPL-3.0-or-later
// Who a GitHub sign-in is (M19.8, ADR-192). GitHub's OAuth answer is an access token, not an ID
// token, so the account is read from GitHub's API: the profile (`GET /user`) for the account's
// stable id, name and picture, and the address list (`GET /user/emails`, the `user:email` scope)
// for the address. Only the address GitHub marks primary is used, with GitHub's own `verified`
// flag for it: the public profile address, which a person may set to any of their addresses, is
// never read. Better Auth's built-in GitHub reader prefers that public address, so the sign-in
// configuration hands it this one instead.

/** GitHub's API, as the sign-in reads it. */
export const GITHUB_API = "https://api.github.com";

/** The parts of GitHub's `GET /user` answer the sign-in uses. */
export interface GitHubProfile {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string | null;
  [field: string]: unknown;
}

/** One entry of GitHub's `GET /user/emails` answer. */
export interface GitHubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

/**
 * What Better Auth expects from a provider's `getUserInfo`: the user, and the profile, whose `id`
 * (GitHub's own account number, which never changes) keys the account.
 */
export interface GitHubUserInfo {
  user: { name: string; email: string | undefined; image: string | undefined; emailVerified: boolean };
  data: GitHubProfile;
}

/**
 * The primary address of a GitHub account and whether GitHub has verified it, from the address
 * list; null when the list names no primary address. The address is given as GitHub wrote it;
 * Better Auth stores it in lower case.
 */
export function primaryAddress(emails: unknown): { email: string; verified: boolean } | null {
  if (!Array.isArray(emails)) return null;
  const primary = emails.find(
    (entry): entry is GitHubEmail =>
      typeof entry === "object" && entry !== null && (entry as GitHubEmail).primary === true && typeof (entry as GitHubEmail).email === "string",
  );
  if (primary === undefined || primary.email.trim() === "") return null;
  return { email: primary.email.trim(), verified: primary.verified === true };
}

/**
 * Reads the signed-in GitHub account with its access token. Null when GitHub does not answer the
 * profile (Better Auth then sends the browser back with `unable_to_get_user_info`); an account
 * whose address list names no primary address comes back without an address, which Better Auth
 * refuses with `email_not_found`.
 */
export async function githubUserInfo(accessToken: string, fetcher: typeof fetch = fetch): Promise<GitHubUserInfo | null> {
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${accessToken}`,
    // GitHub's API refuses a request without one.
    "User-Agent": "ClearFEA",
  };
  const profileAnswer = await fetcher(`${GITHUB_API}/user`, { headers });
  if (!profileAnswer.ok) return null;
  const profile = (await profileAnswer.json().catch(() => null)) as GitHubProfile | null;
  if (profile === null || typeof profile.id !== "number" || typeof profile.login !== "string") return null;
  const emailsAnswer = await fetcher(`${GITHUB_API}/user/emails`, { headers });
  const primary = emailsAnswer.ok ? primaryAddress(await emailsAnswer.json().catch(() => null)) : null;
  return {
    user: {
      name: profile.name?.trim() || profile.login,
      email: primary?.email,
      image: profile.avatar_url ?? undefined,
      emailVerified: primary?.verified ?? false,
    },
    data: profile,
  };
}
