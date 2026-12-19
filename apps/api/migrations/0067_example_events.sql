-- SPDX-License-Identifier: AGPL-3.0-or-later
-- An event when a load of an example or verification case does not meet its checks (M24.9,
-- SPEC 13.4, 19.6, ADR-338; ADR-181 item 5): the examples loader's refresh runs without a person
-- watching, and a refresh that fails its checks keeps the earlier stored run and raises an event,
-- which the admin dashboard's Events tab lists as "Example not stored".
--
-- An event's kinds are a CHECK constraint, which SQLite cannot change in place, so the table is
-- made again with 'example_not_stored' among them: every column as migration 0033 made it, in the
-- same order, with the same keys, every row put back unchanged with its id, and the three indexes
-- made again. The table's AUTOINCREMENT counter is carried over, so no id an event ever had is
-- given again. No table names an event, so dropping the old table deletes nothing else, and the
-- new one's references (a user, a job) are those every row already holds.
--
-- Code from before this migration still runs on the database (17.7 rule 1): it writes and reads
-- the kinds it knows, and its Events tab shows an event of the new kind under its code word. Before
-- going back to code from before this migration, take it out:
-- apps/api/scripts/0067-example-events-undo.sql.

CREATE TABLE events_0067 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind TEXT NOT NULL CHECK (kind IN (
    'sign_in', 'sign_in_refused',
    'job_failed', 'job_retried',
    'host_online', 'host_offline', 'manager_started',
    'admin_action',
    'example_not_stored'
  )),
  level TEXT NOT NULL CHECK (level IN ('info', 'warning', 'error')),
  -- The user the event is about: who signed in, whose job it was, the admin who acted, the
  -- system account whose load it was.
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
  host TEXT,
  -- One line for the admin, in plain words; never a project's name, model or results.
  message TEXT NOT NULL,
  -- The particulars as a JSON object, or NULL.
  detail TEXT
);

INSERT INTO events_0067 (id, at, kind, level, user_id, job_id, host, message, detail)
  SELECT id, at, kind, level, user_id, job_id, host, message, detail FROM events;

-- The counter of the old table, which may be past the largest id still held (an empty table
-- has no row of its own yet).
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'events_0067', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'events_0067');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'events'), 0))
 WHERE name = 'events_0067';

DROP TABLE events;

ALTER TABLE events_0067 RENAME TO events;

CREATE INDEX events_at ON events (at);
CREATE INDEX events_kind_at ON events (kind, at);
CREATE INDEX events_user_at ON events (user_id, at);
