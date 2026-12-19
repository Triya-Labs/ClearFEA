-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0066 (the time limits of imports, preparations, meshes and reports, M24.17,
-- ADR-345) out of a database: it removes the four settings' rows and the migration from the list
-- of applied ones. A deploy is rolled back without it, since code from before M24.17 never reads
-- the rows. A job claimed while the migration was in keeps the limit it was given, which that
-- code honours as it honours a solve's. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0066-job-time-limits-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/jobTimeLimits.test.ts
-- runs it.

DELETE FROM settings
 WHERE name IN ('import_max_seconds', 'prepare_max_seconds', 'mesh_max_seconds', 'report_max_seconds');

DELETE FROM d1_migrations WHERE name = '0066_job_time_limits.sql';
