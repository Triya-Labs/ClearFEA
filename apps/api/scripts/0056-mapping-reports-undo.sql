-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0056 (mapping reports, M20.3d, ADR-228) out of a database: it drops the table
-- and its rules and removes the migration from the list of applied ones. Every other row stays: a
-- simulation already moved to another preparation by an accepted report stays there, which the
-- code before M20.3d reads as before (it serves every simulation the geometry's own topology, so
-- such a simulation's faces are named by tags that code does not read right; undo 0052 next takes
-- recipe preparations out, and stops while a simulation uses one). A deploy is rolled back without
-- this script, since the code before it never reads the table. Run it before the undo script of
-- any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0056-mapping-reports-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/mappings.test.ts runs it.

DROP TRIGGER IF EXISTS mapping_reports_insert;
DROP TRIGGER IF EXISTS mapping_reports_update;
DROP INDEX IF EXISTS mapping_reports_space_simulation;
DROP TABLE IF EXISTS mapping_reports;

DELETE FROM d1_migrations WHERE name = '0056_mapping_reports.sql';
