-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0056 (mapping reports, M20.3d, ADR-228) out of a database: it drops the table
-- and its rules, takes the fingerprints out of every saved setup, and removes the migration from
-- the list of applied ones. Every other row stays: a simulation already moved to another
-- preparation by an accepted report stays there, which the code before M20.3d reads as before (it
-- serves every simulation the geometry's own topology, so such a simulation's faces are named by
-- tags that code does not read right; undo 0052 next takes recipe preparations out, and stops while
-- a simulation uses one). Run it before the undo script of any earlier migration.
--
-- A deploy rolled back to code from before M20.3d needs the setups' part of it even when the table
-- stays: that code refuses a setup with fingerprints, so it could neither save nor copy one saved
-- since. The statement on simulations alone does that much (docs/DEPLOYMENT.md 7.2). A run's frozen
-- setup never carries fingerprints.
--
-- Run it with: wrangler d1 execute DB --file scripts/0056-mapping-reports-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/mappings.test.ts runs it.

UPDATE simulations SET spec = json_remove(spec, '$.fingerprints') WHERE json_type(spec, '$.fingerprints') IS NOT NULL;

DROP TRIGGER IF EXISTS mapping_reports_insert;
DROP TRIGGER IF EXISTS mapping_reports_update;
DROP INDEX IF EXISTS mapping_reports_space_simulation;
DROP TABLE IF EXISTS mapping_reports;

DELETE FROM d1_migrations WHERE name = '0056_mapping_reports.sql';
