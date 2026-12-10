-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0046 (where a copied run came from, ADR-184) out of a database: it drops the
-- column and removes the migration from the list of applied ones. Copies already made stay as
-- ordinary runs of their owners, which then no longer say which example they came from. Only for a
-- database that goes back for good to code from before M19.7c; a deploy is rolled back without it,
-- since the code before it never reads the column.
--
-- Run it with: wrangler d1 execute DB --file scripts/0046-example-copies-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/exampleCopy.test.ts runs it.

ALTER TABLE runs DROP COLUMN copied_from;

DELETE FROM d1_migrations WHERE name = '0046_example_copies.sql';
