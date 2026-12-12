-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0051 (a mesh belongs to a preparation, ADR-223) out of a database: the two
-- rules, the index and the column go, which leaves the schema and every other value exactly as
-- migration 0050 left them. Which preparation each mesh was made from is lost. The last statement
-- removes the migration from wrangler's list of applied ones.
--
-- Only for a database that will run a commit from before M20.4b for good. To go back one deploy,
-- this is not needed: the migration only adds, and the earlier code runs on the migrated database
-- as it is. Run it before 0050-preparations-undo.sql.
--
-- Run it with: wrangler d1 execute DB --file scripts/0051-mesh-preparations-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/meshPreparations.test.ts
-- runs it.

DROP TRIGGER meshes_preparation_update;
DROP TRIGGER meshes_preparation_insert;

DROP INDEX meshes_preparation_id;
ALTER TABLE meshes DROP COLUMN preparation_id;

DELETE FROM d1_migrations WHERE name = '0051_mesh_preparations.sql';
