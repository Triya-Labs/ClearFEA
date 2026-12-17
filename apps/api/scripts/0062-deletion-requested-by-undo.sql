-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0062 (who asked for an account's deletion, ADR-299) out of a database: it drops
-- the column and removes the migration from the list of applied ones. A deletion an admin asked
-- for and not yet begun stays asked for and is carried out as before, but it then reads as its
-- user's own: the Profile page says the user asked, and no admin can take it back (the user still
-- can). Only for a database that goes back for good to code from before M24.13; a deploy is rolled
-- back without it, since the code before it never reads the column (docs/DEPLOYMENT.md 7.2). Run it
-- before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0062-deletion-requested-by-undo.sql (add
-- --remote and the production configuration for a deployed database).
-- apps/api/test/adminAccountDeletion.test.ts runs it.

ALTER TABLE users DROP COLUMN deletion_requested_by;

DELETE FROM d1_migrations WHERE name = '0062_deletion_requested_by.sql';
