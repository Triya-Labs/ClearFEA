-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0050 (preparations, ADR-211) out of a database: the four rules, the index and
-- column the simulations gained, and the preparations table go, which leaves the schema and every
-- other value exactly as migration 0049 left them. The preparations themselves are lost; a first
-- preparation is made again from its geometry's import result if the migration is applied again.
-- The last statement removes the migration from wrangler's list of applied ones.
--
-- Only for a database that will run a commit from before M20.3a for good. To go back one deploy,
-- this is not needed: the migration only adds, and the earlier code runs on the migrated database
-- as it is (a simulation it makes has no preparation until the next tick of the later code).
-- Run it before 0049-first-run-undo.sql.
--
-- Run it with: wrangler d1 execute DB --file scripts/0050-preparations-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/preparations.test.ts runs it.

DROP TRIGGER simulations_preparation_update;
DROP TRIGGER simulations_preparation_insert;
DROP TRIGGER preparations_never_change;
DROP TRIGGER preparations_geometry_space;

DROP INDEX simulations_preparation_id;
ALTER TABLE simulations DROP COLUMN preparation_id;

DROP INDEX preparations_space_id;
DROP INDEX preparations_geometry_number;
DROP TABLE preparations;

DELETE FROM d1_migrations WHERE name = '0050_preparations.sql';
