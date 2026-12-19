-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0067 (the event of a load of an example or verification case that did not meet
-- its checks, M24.9, ADR-338) out of a database: it deletes the events of the kind
-- 'example_not_stored', makes the table again with the kinds of before, every other row put back
-- unchanged with its id and the counter carried over, and removes the migration from the list of
-- applied ones. What such an event said is still in the examples' list as each one's last failure.
-- Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0067-example-events-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/exampleEvents.test.ts runs it.

DELETE FROM events WHERE kind = 'example_not_stored';

CREATE TABLE events_undo_0067 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  kind TEXT NOT NULL CHECK (kind IN (
    'sign_in', 'sign_in_refused',
    'job_failed', 'job_retried',
    'host_online', 'host_offline', 'manager_started',
    'admin_action'
  )),
  level TEXT NOT NULL CHECK (level IN ('info', 'warning', 'error')),
  -- The user the event is about: who signed in, whose job it was, the admin who acted.
  user_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
  host TEXT,
  -- One line for the admin, in plain words; never a project's name, model or results.
  message TEXT NOT NULL,
  -- The particulars as a JSON object, or NULL.
  detail TEXT
);

INSERT INTO events_undo_0067 (id, at, kind, level, user_id, job_id, host, message, detail)
  SELECT id, at, kind, level, user_id, job_id, host, message, detail FROM events;

INSERT INTO sqlite_sequence (name, seq)
  SELECT 'events_undo_0067', 0 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'events_undo_0067');
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'events'), 0))
 WHERE name = 'events_undo_0067';

DROP TABLE events;

ALTER TABLE events_undo_0067 RENAME TO events;

CREATE INDEX events_at ON events (at);
CREATE INDEX events_kind_at ON events (kind, at);
CREATE INDEX events_user_at ON events (user_id, at);

DELETE FROM d1_migrations WHERE name = '0067_example_events.sql';
