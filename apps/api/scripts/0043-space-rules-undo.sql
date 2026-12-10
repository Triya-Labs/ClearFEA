-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0043 (the rules of spaces, ADR-177) out of a database: it drops the eight
-- triggers and the four indexes the migration added and removes it from the list of applied
-- migrations. The repair the migration ran is not undone: it only gave records the space they
-- should have had. Only for a database that goes back for good to code from before M19.4b; a
-- deploy is rolled back without it (ADR-177 item 9). Run it before
-- apps/api/scripts/0042-spaces-undo.sql, which cannot drop the space column while these indexes
-- and triggers name it.
--
-- Run it with: wrangler d1 execute DB --file scripts/0043-space-rules-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/spaceRules.test.ts runs it.

DROP TRIGGER folders_parent_space_insert;
DROP TRIGGER folders_parent_space_update;
DROP TRIGGER projects_folder_space_insert;
DROP TRIGGER projects_folder_space_update;
DROP TRIGGER geometries_project_space_insert;
DROP TRIGGER geometries_project_space_update;
DROP TRIGGER simulations_geometry_space_insert;
DROP TRIGGER simulations_geometry_space_update;

DROP INDEX simulation_meshes_without_space;
DROP INDEX views_without_space;
DROP INDEX report_options_without_space;
DROP INDEX report_figures_without_space;

DELETE FROM d1_migrations WHERE name = '0043_space_rules.sql';
