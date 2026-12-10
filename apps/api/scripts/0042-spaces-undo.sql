-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0042 (spaces, ADR-174 item 11) out of a database: the trigger, the indexes,
-- the fourteen space_id columns and the spaces table go, which leaves the schema and every
-- other value exactly as migration 0041 left them. The last statement removes the migration
-- from wrangler's list of applied ones, so that a later, corrected one applies.
--
-- Only for a database that will run a commit from before the migration for good. To go back
-- one deploy, this is not needed: the migration only adds, and the earlier code runs on the
-- migrated database as it is (docs/DEPLOYMENT.md section 7). Do not run it once M19.4b is
-- deployed: from then on the space columns are what the queries read. On a database that has
-- migration 0043, run apps/api/scripts/0043-space-rules-undo.sql first: its indexes and rules
-- name the space column.
--
-- Run it with: wrangler d1 execute DB --file scripts/0042-spaces-undo.sql (add --remote and the
-- production configuration for a deployed database), or paste it into the database's console
-- on the Cloudflare dashboard. apps/api/test/spaces.test.ts runs it and compares the result
-- with the database before the migration.

DROP TRIGGER users_personal_space;

DROP INDEX projects_space_id;
DROP INDEX projects_space_folder;
DROP INDEX folders_space_parent;
DROP INDEX geometries_space_id;
DROP INDEX simulations_space_id;
DROP INDEX meshes_space_id;
DROP INDEX meshes_space_settings_hash;
DROP INDEX runs_space_id;
DROP INDEX materials_space_name;
DROP INDEX report_branding_space_id;
DROP INDEX share_links_space_id;
DROP INDEX jobs_space_id;

ALTER TABLE projects DROP COLUMN space_id;
ALTER TABLE folders DROP COLUMN space_id;
ALTER TABLE geometries DROP COLUMN space_id;
ALTER TABLE simulations DROP COLUMN space_id;
ALTER TABLE meshes DROP COLUMN space_id;
ALTER TABLE simulation_meshes DROP COLUMN space_id;
ALTER TABLE runs DROP COLUMN space_id;
ALTER TABLE materials DROP COLUMN space_id;
ALTER TABLE views DROP COLUMN space_id;
ALTER TABLE report_options DROP COLUMN space_id;
ALTER TABLE report_branding DROP COLUMN space_id;
ALTER TABLE report_figures DROP COLUMN space_id;
ALTER TABLE share_links DROP COLUMN space_id;
ALTER TABLE jobs DROP COLUMN space_id;

DROP TABLE spaces;

DELETE FROM d1_migrations WHERE name = '0042_spaces.sql';
