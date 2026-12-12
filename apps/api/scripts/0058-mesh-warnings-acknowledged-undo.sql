-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0058 (a run's acknowledgement of its mesh's quality warnings, M20.9a, ADR-232) out
-- of a database: it drops the column and removes the migration from the list of applied ones. Every
-- row stays; the runs lose the record that their user acknowledged the warnings. So run it only for
-- a database that goes back for good to the code before M20.9a; a deploy is rolled back without
-- it, since that code never reads the column. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0058-mesh-warnings-acknowledged-undo.sql (add
-- --remote and the production configuration for a deployed database). apps/api/test/meshGate.test.ts
-- runs it.

ALTER TABLE runs DROP COLUMN mesh_warnings_acknowledged;

DELETE FROM d1_migrations WHERE name = '0058_mesh_warnings_acknowledged.sql';
