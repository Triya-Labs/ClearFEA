-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0064 (the days of notice before raw solver output is removed, M23.5, ADR-322)
-- out of a database: it removes the setting's row and the migration from the list of applied
-- ones. A deploy is rolled back without it, since code from before M23.5 never reads the row. Run
-- it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0064-raw-output-notice-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/backups.test.ts runs it.

DELETE FROM settings WHERE name = 'raw_output_notice_days';

DELETE FROM d1_migrations WHERE name = '0064_raw_output_notice.sql';
