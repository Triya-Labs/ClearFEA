// SPDX-License-Identifier: AGPL-3.0-or-later
// The space policy (M19.4b, SPEC 14.2, 17.7 rule 2 and 18.1; ADR-174, ADR-177): the one place
// where it is decided whether a user may read or change a record. Every space-owned record
// belongs to a space (ADR-174 item 2), and every statement the data-access layer runs for a user
// compares the record's space with the value `scope` gives, which asks `can`. Nothing here reads
// the database: the rule needs only the two ids.
//
// A visitor (M19.7a, SPEC 13.4 item 4) is a reader here too: `VISITOR_ID` stands for whoever
// reads the examples through the visitor routes, signed in or not. It may read the system space
// and nothing else, and write nowhere; whether a server lets visitors in at all is the
// `visitorExamples` capability, which the visitor routes' gate asks (session/visitor.ts).
//
// What does not come through here is the server's own work, where no user acts: a worker and the
// job it holds, the sweeps, the queue's counts, the admin dashboard's lists and a share link's
// token. Each such function is listed, with its reason, in apps/api/test/isolation.test.ts, which
// fails on any other query that names a space-owned table without asking this module.

import { personalSpaceId, SYSTEM_SPACE_ID } from "./users";

/** What a user does to a record. Today both are answered by the same rule. */
export type Action = "read" | "write";

/**
 * The system account (ADR-174 item 5): the one account that writes the system space, whose id
 * is the space's. It is no person's account: the examples loader signs in as it with the
 * server's own token (M19.6a), and no sign-in page reaches it.
 */
export const SYSTEM_ACCOUNT_ID = SYSTEM_SPACE_ID;

/**
 * Whoever reads the examples through the visitor routes (M19.7a, routes/visit.ts): a visitor who
 * is not signed in, or a signed-in user reading an example as a visitor does. It is no account:
 * no `users` row has this id (every user's id is a UUID, Better Auth's included), so no
 * session can name it, and its personal space would be a space that does not exist. The policy
 * lets it read the system space and nothing else, and write nowhere.
 */
export const VISITOR_ID = "visitor:examples";

/** What the policy needs of a record: the space it belongs to. */
export interface SpaceOwned {
  spaceId: string;
}

/**
 * Whether the user may do this to the record: today, whether the user is the owner of the
 * record's space (SPEC 14.2).
 *
 * - A personal space has its owner's id as its own (the `spaces` table checks it), so its owner
 *   is the user with that id and nobody else.
 * - The system space has no owner. No signed-in user reads or writes it here, the admin
 *   included; its one writer is the system account.
 * - The visitor (`VISITOR_ID`) reads the system space and nothing else, and writes nowhere
 *   (SPEC 14.2: "readable by anyone where visitor mode is on and writable by no one"). The
 *   visitor routes read as the visitor, for a signed-in user too (M19.7a).
 *
 * When shared spaces arrive (SPEC 14.6), membership and roles are decided here and nowhere else.
 */
export function can(user: { id: string }, action: Action, record: SpaceOwned): boolean {
  if (user.id === VISITOR_ID) return action === "read" && record.spaceId === SYSTEM_SPACE_ID;
  if (record.spaceId === SYSTEM_SPACE_ID) return user.id === SYSTEM_ACCOUNT_ID;
  return record.spaceId === personalSpaceId(user.id);
}

/**
 * Whether the admin dashboard's job controls (cancel, queue again; ADR-127) may do this to a
 * job. They reach the jobs of every user's space, because they act on the server's machines
 * and never on what a record holds, but they change no job of the system space: no signed-in
 * user writes it, the admin included (SPEC 14.2, ADR-177 item 5).
 */
export function adminCan(action: Action, job: SpaceOwned): boolean {
  return action === "read" || job.spaceId !== SYSTEM_SPACE_ID;
}

/**
 * The space a user acts in: where the records they make go and where the lists they read come
 * from. Today every user acts in one space, their personal one; the system account acts in the
 * system space, which has its id, and so does the visitor, who may only read it.
 */
export function actingSpace(userId: string): string {
  return userId === SYSTEM_ACCOUNT_ID || userId === VISITOR_ID ? SYSTEM_SPACE_ID : personalSpaceId(userId);
}

/** In place of a space where the policy refuses: no space has this id, so no record matches it and none can be made in it. */
export const NO_SPACE = "refused:no-space";

/**
 * The value a statement compares `space_id` with, and writes as the `space_id` of a new record:
 * the space the user acts in when the policy lets them do `action` there, and otherwise
 * NO_SPACE. Every statement run for a user takes its space from here.
 */
export function scope(userId: string, action: Action): string {
  const spaceId = actingSpace(userId);
  return can({ id: userId }, action, { spaceId }) ? spaceId : NO_SPACE;
}
