-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0044 (the examples' table, ADR-181) out of a database: it drops the table and
-- removes the migration from the list of applied ones. The records of the system space the loader
-- made stay as they are, ordinary records that nobody but the system account reads. Only for a
-- database that goes back for good to code from before M19.6a; a deploy is rolled back without it,
-- since the code before it never reads the table. Run it before 0043-space-rules-undo.sql.
--
-- Run it with: wrangler d1 execute DB --file scripts/0044-examples-undo.sql (add --remote and the
-- production configuration for a deployed database). apps/api/test/examples.test.ts runs it.

DROP TABLE examples;

DELETE FROM d1_migrations WHERE name = '0044_examples.sql';
