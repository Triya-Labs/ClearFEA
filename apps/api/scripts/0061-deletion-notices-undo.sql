-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0061 (what a server's own records are told of an account's deletion, ADR-288)
-- out of a database: it drops the table (and its index with it) and removes the migration from the
-- list of applied ones.
-- Every notice a server's hook has not yet taken is forgotten, so that server is never told of
-- those changes; with the open defaults the table is empty and nothing is lost. Only for a
-- database that goes back for good to code from before M24.12; a deploy is rolled back without it,
-- since the code before it never reads the table (docs/DEPLOYMENT.md 7.2). Run it before the undo
-- script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0061-deletion-notices-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/deletionNotices.test.ts
-- runs it.

DROP TABLE deletion_notices;

DELETE FROM d1_migrations WHERE name = '0061_deletion_notices.sql';
