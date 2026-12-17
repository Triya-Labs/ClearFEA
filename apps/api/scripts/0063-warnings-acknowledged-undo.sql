-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0063 (the Warnings a run's user acknowledged before it started, M21.8, ADR-310)
-- out of a database: it drops the column and removes the migration from the list of applied ones.
-- Every row stays; the runs lose the record of the Warnings acknowledged. So run it only for a
-- database that goes back for good to the code before M21.8; a deploy is rolled back without it,
-- since that code never reads the column. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0063-warnings-acknowledged-undo.sql (add
-- --remote and the production configuration for a deployed database).
-- apps/api/test/runWarnings.test.ts runs it.

ALTER TABLE runs DROP COLUMN warnings_acknowledged;

DELETE FROM d1_migrations WHERE name = '0063_warnings_acknowledged.sql';
