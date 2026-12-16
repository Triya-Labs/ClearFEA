-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0053 (account deletion with a grace period, ADR-278) out of a database: it drops
-- the index and the three columns and removes the migration from the list of applied ones. Every
-- deletion asked for and not yet begun is forgotten: those accounts are active again, so tell their
-- owners, or let the daily sweep carry them out first. An account whose deletion began stays as it
-- is, a row named "Deleted account" with nothing of the person and nothing to sign in with; what
-- the sweep had not yet removed of its records and files stays until it is removed by hand. Only
-- for a database that goes back for good to code from before M24.4; a deploy is rolled back without
-- it, since the code before it never reads the columns (docs/DEPLOYMENT.md 7.2). Run it before the
-- undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0053-account-deletion-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/accountDeletion.test.ts runs it.

DROP INDEX users_deletion;

ALTER TABLE users DROP COLUMN deletion_requested_at;
ALTER TABLE users DROP COLUMN deleted_at;
ALTER TABLE users DROP COLUMN purged_at;

DELETE FROM d1_migrations WHERE name = '0053_account_deletion.sql';
