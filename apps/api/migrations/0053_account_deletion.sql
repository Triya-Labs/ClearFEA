-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Account deletion with a grace period (M24.4, SPEC 14.5, ADR-278). Three times on the user's row:
--
-- deletion_requested_at  when the user asked for their account to be deleted; null when they have
--                        not, or cancelled. For 30 days after it the account may read its work,
--                        download its data and change its profile, and nothing else.
-- deleted_at             when the daily sweep began deleting it, once the 30 days were over. From
--                        then the row holds nothing of the person (name, login, address, picture,
--                        settings and role are written over in the same statement), nobody signs
--                        in to it, and the deletion can no longer be cancelled.
-- purged_at              when every record of its space and every file no other record names
--                        were gone, which may take more than one sweep (a job still running).
--
-- The row itself stays, so that the jobs and ledger entries made by the account, the record of
-- the solver time used, keep the owner they name. It adds columns and an index and changes
-- nothing else, so the code before it runs on this database unchanged (a request made meanwhile
-- is then neither held nor carried out); apps/api/scripts/0053-account-deletion-undo.sql takes it
-- out. Numbered 0053, which M20.4c left unused, so a database that has 0054 to 0058 applies it
-- after them: it depends on none of them.

ALTER TABLE users ADD COLUMN deletion_requested_at TEXT;
ALTER TABLE users ADD COLUMN deleted_at TEXT;
ALTER TABLE users ADD COLUMN purged_at TEXT;

-- The daily sweep's question: which accounts are due, or begun and not yet finished.
CREATE INDEX users_deletion ON users (deletion_requested_at) WHERE deletion_requested_at IS NOT NULL AND purged_at IS NULL;
