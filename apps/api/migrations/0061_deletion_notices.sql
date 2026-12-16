-- SPDX-License-Identifier: AGPL-3.0-or-later
-- What a server's own records are told of an account's deletion (M24.12, SPEC 17.14 rule 7,
-- ADR-288). Sensitive: every line is read by the maintainer.
--
-- Each change of an account's deletion (asked for, cancelled, begun by the daily sweep, finished)
-- writes one row here, in the same batch as the change itself, so a row exists exactly when the
-- change was made, once. The row is then handed to `UsageHooks.onAccountDeletion` and deleted as
-- soon as the hook returns; with the open default, which does nothing, that is at once, so the
-- table is empty at rest. A hook that throws leaves the row for a later scheduled tick.
--
-- user_id      the account; its row in users is never deleted (ADR-278).
-- moment       which change: requested, cancelled, deleted (the sweep began the deletion and made
--              the row nameless) or purged (the deletion finished).
-- at           when the change was made, as the user's row records it.
-- email        on a 'deleted' row only: the address the account signed in with, which the same
--              batch takes off the user's row. Null for an account without one, and set to null
--              20 hours after `at` if the hook has not taken the row by then (ADR-288 item 5).
-- tries        how many times the hook threw on it.
-- next_try_at  when it may be handed to the hook: `at` when written; while the hook is being
--              called, the end of that call's claim; after a throw, the end of the wait.
--
-- One index, by account and order: a request's delivery reads its own account's notices, and each
-- notice asks whether an earlier one of its account is left. Code from before this migration never
-- reads the table; apps/api/scripts/0061-deletion-notices-undo.sql takes it out.

CREATE TABLE deletion_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users (id),
  moment TEXT NOT NULL CHECK (moment IN ('requested', 'cancelled', 'deleted', 'purged')),
  at TEXT NOT NULL,
  email TEXT CHECK (email IS NULL OR moment = 'deleted'),
  tries INTEGER NOT NULL DEFAULT 0 CHECK (tries >= 0),
  next_try_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX deletion_notices_account ON deletion_notices (user_id, id);
