-- SPDX-License-Identifier: AGPL-3.0-or-later
-- A preparation's own name (M20.10b, SPEC 3.8, 13.1; ADR-210 reading 2, ADR-233). Data access:
-- every line is read by the maintainer.
--
-- A preparation is called by its number and its last step ("Preparation 2 · Split by plane"), and
-- F2 renames one. A preparation never changes (SPEC 3.8's table; the rule preparations_never_change
-- of migration 0050), so the name a user gives one is kept beside it, in a table of its own: the
-- preparation's row, recipe and result stay as they were made.
--
-- 1. A preparation_names table, space-owned (SPEC 14.2): at most one name per preparation.
-- 2. The rule: a name is of its preparation's space.
--
-- It changes no earlier column, row or rule. Code from before this migration never reads or
-- writes the table, and a preparation without a row here is called by its number and last step.
-- Every reference is ON DELETE CASCADE, so removing a preparation, a space or an account removes
-- its name with it. To take the migration out: apps/api/scripts/0057-preparation-names-undo.sql.

-- 1. The names.
CREATE TABLE preparation_names (
  preparation_id TEXT PRIMARY KEY NOT NULL REFERENCES preparations (id) ON DELETE CASCADE,
  -- The user who named it first.
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The space it belongs to: always its preparation's (the rule below).
  space_id TEXT NOT NULL REFERENCES spaces (id),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX preparation_names_space ON preparation_names (space_id);

-- 2. The rule.
CREATE TRIGGER preparation_names_insert BEFORE INSERT ON preparation_names
WHEN NOT EXISTS (SELECT 1 FROM preparations p WHERE p.id = NEW.preparation_id AND p.space_id = NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'a preparation''s name is of its preparation''s space');
END;

CREATE TRIGGER preparation_names_update BEFORE UPDATE OF preparation_id, owner_id, space_id ON preparation_names
BEGIN
  SELECT RAISE(ABORT, 'only a preparation''s name changes');
END;
