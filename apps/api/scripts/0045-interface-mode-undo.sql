-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0045 (the interface mode of a user and of a simulation, ADR-183) out of a
-- database: it drops the two columns and removes the migration from the list of applied ones. The
-- modes users and simulations chose are lost; every other value stays. Only for a database that
-- goes back for good to code from before M19.2d; a deploy is rolled back without it, since the
-- code before it never reads the columns. Run it before 0044-examples-undo.sql.
--
-- Run it with: wrangler d1 execute DB --file scripts/0045-interface-mode-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/interfaceMode.test.ts
-- runs it.

ALTER TABLE simulations DROP COLUMN interface_mode;

ALTER TABLE users DROP COLUMN interface_mode;

DELETE FROM d1_migrations WHERE name = '0045_interface_mode.sql';
