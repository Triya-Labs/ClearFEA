-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0057 (preparation names, M20.10b, ADR-233) out of a database: it drops the
-- table and its rules, and removes the migration from the list of applied ones. Every other row
-- stays; a preparation is then called by its number and its last step again, which is what code
-- from before M20.10b shows. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0057-preparation-names-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/preparationNames.test.ts
-- runs it.

DROP TRIGGER IF EXISTS preparation_names_insert;
DROP TRIGGER IF EXISTS preparation_names_update;
DROP INDEX IF EXISTS preparation_names_space;
DROP TABLE IF EXISTS preparation_names;

DELETE FROM d1_migrations WHERE name = '0057_preparation_names.sql';
