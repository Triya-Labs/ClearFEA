-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The first-run experience (M19.14a, SPEC 13.9, ADR-197): when the user was shown the guided
-- overlay of the tutorial example, or chose not to follow it. Null until then, and for every user
-- made before this migration, who are offered it once like a new user. It adds a column and
-- changes nothing else, so the code before it runs on this database unchanged;
-- apps/api/scripts/0049-first-run-undo.sql takes it out.

ALTER TABLE users ADD COLUMN first_run_seen_at TEXT;
