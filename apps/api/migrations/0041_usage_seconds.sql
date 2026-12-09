-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The ledger counts whole seconds of solver time (M18.4, SPEC 15.7, ADR-168). Physics-critical
-- grade: every line is read by the maintainer.
--
-- 1. Storage charges (ADR-086) leave the ledger: each is kept, with the time of its ledger entry,
--    in retired_storage_charges, which nothing reads; storage_charges, the only table that
--    referred to the ledger, is dropped.
-- 2. The ledger is rebuilt with a kind, whole seconds and an actor in place of an amount in
--    micro-credits and a running balance. One micro-credit was 0.0036 s (one credit was one
--    hour), so an amount becomes floor((|amount| * 9 + 1250) / 2500) seconds: the nearest whole
--    second, a half rounded up, in integer arithmetic. Every entry keeps its seq and its time.
-- 3. The settings of the retired sign-up grant and storage charge are deleted, and the storage
--    allowance and retention take the specification's starting values where they still hold the
--    old ones (ADR-164).

CREATE TABLE retired_storage_charges (
  owner_id TEXT NOT NULL,
  -- YYYY-MM-DD, UTC.
  day TEXT NOT NULL,
  used_bytes INTEGER NOT NULL,
  free_bytes INTEGER NOT NULL,
  rate_per_gib_day INTEGER NOT NULL,
  -- The amount in micro-credits, as charged.
  amount INTEGER NOT NULL,
  -- The seq and time of the ledger entry that was removed.
  ledger_seq INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, day)
);

INSERT INTO retired_storage_charges
       (owner_id, day, used_bytes, free_bytes, rate_per_gib_day, amount, ledger_seq, created_at)
SELECT sc.owner_id, sc.day, sc.used_bytes, sc.free_bytes, sc.rate_per_gib_day, sc.amount, sc.ledger_seq, l.created_at
  FROM storage_charges sc JOIN ledger_entries l ON l.seq = sc.ledger_seq;

DROP TABLE storage_charges;

CREATE TABLE ledger_entries_seconds (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL REFERENCES users (id),
  -- use: a mesh or solve job's counted time; return: time given back for a job whose failure
  -- was reclassified; grant: time given by an admin or a server's own rule.
  kind TEXT NOT NULL CHECK (kind IN ('use', 'return', 'grant')),
  -- For a use, the job type; otherwise the stated reason.
  reason TEXT NOT NULL,
  -- Whole seconds of solver time; the kind says which way they count.
  seconds INTEGER NOT NULL CHECK (seconds >= 0),
  job_id TEXT REFERENCES jobs (id),
  -- Who wrote a return or a grant: an admin's user id, or the name of a rule. NULL for a use.
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- One use and at most one return per job: a retried or re-queued job never counts twice.
  UNIQUE (job_id, kind),
  CHECK (kind <> 'use' OR (job_id IS NOT NULL AND actor IS NULL AND reason IN ('mesh', 'solve'))),
  CHECK (kind <> 'return' OR (job_id IS NOT NULL AND actor IS NOT NULL AND actor <> '')),
  CHECK (kind <> 'grant' OR (job_id IS NULL AND actor IS NOT NULL AND actor <> ''))
);

INSERT INTO ledger_entries_seconds (seq, owner_id, kind, reason, seconds, job_id, actor, created_at)
SELECT seq, owner_id,
       CASE reason WHEN 'grant' THEN 'grant' ELSE 'use' END,
       CASE reason WHEN 'grant' THEN 'signup' ELSE reason END,
       (abs(amount) * 9 + 1250) / 2500,
       job_id,
       CASE reason WHEN 'grant' THEN 'system' ELSE NULL END,
       created_at
  FROM ledger_entries
 WHERE reason <> 'storage'
 ORDER BY seq;

DROP TABLE ledger_entries;

ALTER TABLE ledger_entries_seconds RENAME TO ledger_entries;

CREATE INDEX ledger_entries_owner ON ledger_entries (owner_id, seq);

DELETE FROM settings WHERE name IN ('signup_grant_micro_credits', 'storage_rate_per_gib_day');

-- 2 GiB, from 5 GiB; 14 days, from 30.
UPDATE settings SET value = 2147483648 WHERE name = 'storage_free_bytes' AND value = 5368709120;
UPDATE settings SET value = 14 WHERE name = 'raw_output_retention_days' AND value = 30;
