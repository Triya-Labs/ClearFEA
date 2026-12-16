-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0059 (the days a nightly export of the database is kept, M24.8, ADR-280) out of
-- a database: it removes the setting's row and the migration from the list of applied ones. The
-- exports already written stay in the file store, under database-exports/, until removed by hand.
-- A deploy is rolled back without it, since code from before M24.8 never reads the row. Run it
-- before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0059-database-exports-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/backups.test.ts runs it.

DELETE FROM settings WHERE name = 'database_export_days';

DELETE FROM d1_migrations WHERE name = '0059_database_exports.sql';
