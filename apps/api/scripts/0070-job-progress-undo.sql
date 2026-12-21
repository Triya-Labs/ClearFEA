-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0070 (a run's progress from the solver's status file, M23.2c, ADR-374) out of a
-- database: it removes the columns jobs.progress_steps and jobs.progress_steps_done and the
-- migration from the list of applied ones. Code from before M23.2c never reads them, so a deploy
-- is rolled back without it. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0070-job-progress-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/jobProgress.test.ts runs it.

ALTER TABLE jobs DROP COLUMN progress_steps_done;

ALTER TABLE jobs DROP COLUMN progress_steps;

DELETE FROM d1_migrations WHERE name = '0070_job_progress.sql';
