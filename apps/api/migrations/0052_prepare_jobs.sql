-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Prepare jobs and the preparations history (M20.3c, SPEC 3.8 rules 4 and 8, 17.4, 10.7; ADR-224).
-- Sensitive: every line is read by the maintainer.
--
-- 1. The jobs table is rebuilt with `prepare` among its types. The types are a CHECK constraint,
--    which SQLite cannot change in place, so the table is made again with every column as it was,
--    in the same order, and every row put back unchanged. The checks of foreign keys are deferred
--    to the end of the migration, and the rows go into the new table only after it has taken the
--    old one's name: the database counts each reference the old table's drop leaves without its
--    job, and only rows put into a table named `jobs` count them back. Dropping the old table
--    also deletes the rows that name a job with ON DELETE CASCADE (job_logs, job_stats) and
--    empties events.job_id (ON DELETE SET NULL), even with the checks deferred, so those are kept
--    aside first and put back after, exactly as they were. Every other table that names a job
--    (geometries, meshes, runs, preparations, the usage ledger) keeps its rows. A table that is not
--    the workbench's does not: if a server has its own table that names a job with ON DELETE
--    CASCADE, this migration deletes every row of it, and with ON DELETE SET NULL it empties every
--    job id in it. A server's own migrations run after this one and cannot wrap it, so such a
--    server copies those rows aside before it deploys this migration and puts them back after
--    (a table that names a job with no ON DELETE action keeps its rows).
-- 2. preparations.folder: where a preparation a prepare job made keeps its own files, below its
--    geometry's (`preparations/<the job's id>`); null for a first preparation, whose files are its
--    geometry's own. A copy keeps its original's folder, since a duplicate copies the geometry's
--    files whole.
-- 3. geometries.current_preparation_id: the geometry's current preparation, the one its user works
--    from (SPEC 3.8 rule 8, "go back to a preparation"). Null means the first, which is never named
--    here, since a new import may replace it (ADR-211); a preparation a prepare job made goes only
--    with its geometry. The rule below holds it to the geometry's own preparations; a foreign key
--    would keep the undo script from taking the column out again.
-- 4. The rules: a geometry's current preparation is one of its own, and a preparation is never
--    written over by an insert that reuses its id or its number (ADR-211, its second reading's
--    first note).
--
-- Code from before this migration still runs on the database (17.7 rule 1): it never queues a
-- prepare job, never reads the new columns, and a simulation it makes takes the first
-- preparation, as before. To take the migration out: apps/api/scripts/0052-prepare-jobs-undo.sql.

PRAGMA defer_foreign_keys = on;

-- 1. The jobs, with `prepare` among the types. Every column as migrations 0002 to 0042 left it.
CREATE TABLE jobs_0052 (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('noop', 'import', 'prepare', 'mesh', 'solve', 'report')),
  -- Id of the record the job works on (geometry, mesh, run); null for noop. A prepare job's is
  -- its geometry.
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

-- The rows the old table's drop would delete or change, kept aside.
CREATE TABLE kept_0052_jobs AS SELECT * FROM jobs;
CREATE TABLE kept_0052_job_logs AS SELECT * FROM job_logs;
CREATE TABLE kept_0052_job_stats AS SELECT * FROM job_stats;
CREATE TABLE kept_0052_event_jobs AS SELECT id, job_id FROM events WHERE job_id IS NOT NULL;

DROP TABLE jobs;
ALTER TABLE jobs_0052 RENAME TO jobs;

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

-- Put back exactly as they were.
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

-- 2. Where a preparation a prepare job made keeps its own files.
ALTER TABLE preparations ADD COLUMN folder TEXT;
CREATE INDEX preparations_job_id ON preparations (job_id);

-- 3. The geometry's current preparation.
ALTER TABLE geometries ADD COLUMN current_preparation_id TEXT;

-- 4. The rules.
CREATE TRIGGER geometries_current_preparation BEFORE UPDATE OF current_preparation_id ON geometries
WHEN NEW.current_preparation_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM preparations p
                   WHERE p.id = NEW.current_preparation_id AND p.geometry_id = NEW.id AND p.number > 1)
BEGIN
  SELECT RAISE(ABORT, 'a geometry''s current preparation must be one of its own that a recipe made; the first is named by none');
END;

CREATE TRIGGER preparations_never_replaced BEFORE INSERT ON preparations
WHEN EXISTS (SELECT 1 FROM preparations p
              WHERE p.id = NEW.id OR (p.geometry_id = NEW.geometry_id AND p.number = NEW.number))
BEGIN
  SELECT RAISE(ABORT, 'a preparation is never written over; a changed recipe makes a new preparation');
END;
