-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Who asked for an account's deletion (M24.13, SPEC 14.5, ADR-299). One column on the user's row,
-- beside migration 0053's three times:
--
-- deletion_requested_by  the id of the admin who set the account to be deleted from the dashboard's
--                        Users tab, for a person who asked the server's operator and cannot sign in
--                        to ask themselves; null when the user asked from their Profile page, or no
--                        deletion is asked for. Read only while deletion_requested_at is set. The
--                        deletion is the same either way (the 30 days, the hold, the sweep, the
--                        notices); the column decides only the words the user is shown and that an
--                        admin may take back a deletion an admin asked for and never one its user
--                        asked for.
--
-- No key to users: the rows of users are never deleted (ADR-278), and an admin's own deletion
-- leaves the id naming a nameless row. It adds a column and changes nothing else, so the code
-- before it runs on this database unchanged; apps/api/scripts/0062-deletion-requested-by-undo.sql
-- takes it out.

ALTER TABLE users ADD COLUMN deletion_requested_by TEXT;
