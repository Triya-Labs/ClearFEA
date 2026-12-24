-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0071 (the runs a user has deleted from a simulation, M22.18, ADR-397) out of a
-- database: it removes the column simulations.deleted_runs and the migration from the list of
-- applied ones. The runs after a deleted one are then counted without it, so their numbers go down
-- by one each. Code from before M22.18 never reads the column, so a deploy is rolled back without
-- this script. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0071-deleted-runs-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/deletions.test.ts runs it.

ALTER TABLE simulations DROP COLUMN deleted_runs;

DELETE FROM d1_migrations WHERE name = '0071_deleted_runs.sql';
