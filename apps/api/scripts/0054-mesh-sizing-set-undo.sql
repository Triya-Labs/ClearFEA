-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0054 (the sizing set a mesh was made with, M20.4c, ADR-226) out of a database:
-- it drops the column and removes the migration from the list of applied ones. Every row stays. A
-- mesh made with the sizing set then reads as a mesh of its global size alone, and one whose size
-- fineness gave has none; a simulation whose spec holds the sizing set is not one the code before
-- M20.4c can read either. So run it only for a database that goes back for good to that code, once
-- no setup uses the sizing set; a deploy is rolled back without it, since the code before it never
-- reads the column. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0054-mesh-sizing-set-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/meshSizing.test.ts runs it.

ALTER TABLE meshes DROP COLUMN sizing_set;

DELETE FROM d1_migrations WHERE name = '0054_mesh_sizing_set.sql';
