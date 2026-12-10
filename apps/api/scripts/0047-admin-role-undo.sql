-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0047 (the admin role, ADR-186) out of a database: it drops the column and
-- removes the migration from the list of applied ones. Who held the role is lost; the code before
-- M19.9 takes the admin from ADMIN_EMAIL again. Only for a database that goes back for good to code
-- from before M19.9; a deploy is rolled back without it, since the code before it never reads the
-- column. Run it before 0046-example-copies-undo.sql, if that is run too.
--
-- Run it with: wrangler d1 execute DB --file scripts/0047-admin-role-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/adminRole.test.ts runs it.

ALTER TABLE users DROP COLUMN role;

DELETE FROM d1_migrations WHERE name = '0047_admin_role.sql';
