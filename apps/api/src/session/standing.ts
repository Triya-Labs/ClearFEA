// SPDX-License-Identifier: AGPL-3.0-or-later
// An account's standing (M18.2, SPEC 17.14, ADR-166): asked of the extension seam when a session
// starts and on every signed-in request (`requireUser`). The open default answers active for
// everyone; a server's own rule may hold an account to reading (waiting, suspended) or shut it
// out (banned).

import type { Env } from "../env";
import type { Extensions, Standing } from "../extensions";

/**
 * What an account that is not active is told when the server's own rule gives no words of its
 * own (`Entitlements.standing`, SPEC 17.14).
 */
export const STANDING_MESSAGE: Record<Exclude<Standing, "active">, string> = {
  waiting:
    "Your account is waiting for access on this server, so you can open and read your work but not change it or start anything. You can still edit your profile, download your data and sign out. Ask whoever runs this server when your account will be let in.",
  suspended:
    "Your account is suspended on this server, so you can open and read your work but not change it or start anything. You can still edit your profile, download your data and sign out. Ask whoever runs this server why.",
  banned: "Your account is not allowed on this server, so you cannot sign in. Ask whoever runs this server why.",
};

/** An account's standing with the words it is told: the server's own, or this repository's. */
export interface AccountStanding {
  standing: Standing;
  /** Null for an active account. */
  message: string | null;
}

/** Asks the seam for the account's standing (SPEC 17.14). The open default answers active. */
export async function standingOf(ext: Extensions, env: Env, userId: string): Promise<AccountStanding> {
  const { standing, message } = await ext.entitlements.standing(env, userId);
  return { standing, message: standing === "active" ? null : (message ?? STANDING_MESSAGE[standing]) };
}
