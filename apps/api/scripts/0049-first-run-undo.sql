-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0049 (when a user was shown the first-run overlay, ADR-197) out of a database:
-- it drops the column and removes the migration from the list of applied ones. Who has seen the
-- overlay is lost; every other value stays. Only for a database that goes back for good to code
-- from before M19.14a; a deploy is rolled back without it, since the code before it never reads
-- the column. Run it before 0048-project-description-undo.sql.
--
-- Run it with: wrangler d1 execute DB --file scripts/0049-first-run-undo.sql (add --remote and the
-- production configuration for a deployed database). apps/api/test/firstRun.test.ts runs it.

ALTER TABLE users DROP COLUMN first_run_seen_at;

DELETE FROM d1_migrations WHERE name = '0049_first_run.sql';
