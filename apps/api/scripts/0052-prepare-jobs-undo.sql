-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0052 (prepare jobs and the preparations history, ADR-224) out of a database:
-- the two rules, the geometries' current preparation, every preparation a prepare job made with
-- the column and index that say where its files are, every prepare job, and `prepare` among the
-- job types go, which leaves the schema and every other row exactly as migration 0051 left them.
-- It stops, changing nothing, while a simulation is set up on a preparation a prepare job made:
-- the database refuses to remove that preparation. The files such preparations kept stay in
-- storage, below their geometry's, until the geometry is removed with its project.
-- The last statement removes the migration from wrangler's list of applied ones.
--
-- Only for a database that will run a commit from before M20.3c for good. To go back one deploy,
-- this is not needed: earlier code runs on the migrated database as it is, and never queues or
-- claims a prepare job.
-- Run it before the undo script of any earlier migration (0051's where it exists, then 0050's).
--
-- Run it with: wrangler d1 execute DB --file scripts/0052-prepare-jobs-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/prepareJobs.test.ts runs it.

PRAGMA defer_foreign_keys = on;

DROP TRIGGER preparations_never_replaced;
DROP TRIGGER geometries_current_preparation;

ALTER TABLE geometries DROP COLUMN current_preparation_id;

DELETE FROM preparations
 WHERE folder IS NOT NULL OR job_id IN (SELECT id FROM jobs WHERE type = 'prepare');
DROP INDEX preparations_job_id;
ALTER TABLE preparations DROP COLUMN folder;

-- The prepare jobs, with their logs and tries; an event about one keeps its line without the job.
DELETE FROM jobs WHERE type = 'prepare';

-- The jobs as migration 0042 left them, rebuilt as migration 0052 did, the other way.
CREATE TABLE jobs_0051 (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('noop', 'import', 'mesh', 'solve', 'report')),
  -- Id of the record the job works on (geometry, mesh, run); null for noop.
  target_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued', 'claimed', 'running', 'succeeded', 'failed', 'cancelled', 'stopped_at_limit'
    )
  ),
  stage TEXT,
  claimed_by TEXT,
  heartbeat_at TEXT,
  failure_category TEXT CHECK (failure_category IN ('user_fault', 'platform_fault')),
  failure_cause TEXT,
  -- Result summary posted by the worker, as JSON text.
  result TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  claimed_at TEXT,
  finished_at TEXT,
  params TEXT,
  failure_message TEXT,
  software TEXT,
  machine_size TEXT,
  rate_per_hour INTEGER,
  billable_ms INTEGER,
  billed_seconds INTEGER,
  cost INTEGER,
  stop_requested TEXT CHECK (stop_requested IN ('cancelled', 'stopped_at_limit')),
  stop_requested_at TEXT,
  stop_multiplier REAL,
  stop_after_seconds INTEGER CHECK (stop_after_seconds > 0),
  attempt INTEGER NOT NULL DEFAULT 1,
  peak_memory_bytes INTEGER,
  space_id TEXT REFERENCES spaces (id)
);

CREATE TABLE kept_0052_jobs AS SELECT * FROM jobs;
CREATE TABLE kept_0052_job_logs AS SELECT * FROM job_logs;
CREATE TABLE kept_0052_job_stats AS SELECT * FROM job_stats;
CREATE TABLE kept_0052_event_jobs AS SELECT id, job_id FROM events WHERE job_id IS NOT NULL;

DROP TABLE jobs;
ALTER TABLE jobs_0051 RENAME TO jobs;

CREATE INDEX jobs_owner_id ON jobs (owner_id);
CREATE INDEX jobs_queue ON jobs (status, created_at);
CREATE INDEX jobs_space_id ON jobs (space_id);

-- The jobs go in after the rename, so that the database finds again every row that names one.
INSERT INTO jobs (
  id, owner_id, type, target_id, status, stage, claimed_by, heartbeat_at, failure_category,
  failure_cause, result, created_at, claimed_at, finished_at, params, failure_message, software,
  machine_size, rate_per_hour, billable_ms, billed_seconds, cost, stop_requested, stop_requested_at,
  stop_multiplier, stop_after_seconds, attempt, peak_memory_bytes, space_id
)
SELECT
  id, owner_id, type, target_id, status, stage, claimed_by, heartbeat_at, failure_category,
  failure_cause, result, created_at, claimed_at, finished_at, params, failure_message, software,
  machine_size, rate_per_hour, billable_ms, billed_seconds, cost, stop_requested, stop_requested_at,
  stop_multiplier, stop_after_seconds, attempt, peak_memory_bytes, space_id
FROM kept_0052_jobs ORDER BY rowid;

DELETE FROM job_logs;
INSERT INTO job_logs SELECT * FROM kept_0052_job_logs;
DELETE FROM job_stats;
INSERT INTO job_stats SELECT * FROM kept_0052_job_stats;
UPDATE events
   SET job_id = (SELECT k.job_id FROM kept_0052_event_jobs k WHERE k.id = events.id)
 WHERE id IN (SELECT id FROM kept_0052_event_jobs);

DROP TABLE kept_0052_jobs;
DROP TABLE kept_0052_job_logs;
DROP TABLE kept_0052_job_stats;
DROP TABLE kept_0052_event_jobs;

DELETE FROM d1_migrations WHERE name = '0052_prepare_jobs.sql';
