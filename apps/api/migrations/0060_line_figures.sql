-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The graph of a classification line among a run's report figures (M21.1, SPEC 11.4 and 12.2
-- section 17; ADR-286). Sensitive: every line is read by the maintainer.
--
-- A report figure's kinds are a CHECK constraint, which SQLite cannot change in place, so the
-- table is made again with 'line' among them: every column as migrations 0016 and 0042 left it,
-- in the same order, with the same keys, every row put back unchanged, and migration 0043's index
-- of the figures without a space made again. No table names a report figure, so dropping the old
-- table deletes nothing else, and the new one's references (a run, a user, a space) are those
-- every row already holds.
--
-- Code from before this migration still runs on the database (17.7 rule 1): it writes and reads
-- the three kinds it knows, and never meets a line's figure unless code from after it wrote one.
-- It cannot take such a figure: its API hands it to the report job with the loads' and supports'
-- figures, and its worker refuses the kind, so a report of that run fails. Before going back to
-- code from before this migration, take it out: apps/api/scripts/0060-line-figures-undo.sql.

CREATE TABLE report_figures_0060 (
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('support', 'load', 'view', 'line')),
  -- The support's or load's id in the run's spec, the saved view's id, or the classification
  -- line's id in the simulation's setup.
  item TEXT NOT NULL,
  caption TEXT NOT NULL,
  position INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  space_id TEXT REFERENCES spaces (id),
  PRIMARY KEY (run_id, kind, item)
);

INSERT INTO report_figures_0060 (run_id, owner_id, kind, item, caption, position, width, height, size_bytes, created_at, space_id)
  SELECT run_id, owner_id, kind, item, caption, position, width, height, size_bytes, created_at, space_id FROM report_figures;

DROP TABLE report_figures;

ALTER TABLE report_figures_0060 RENAME TO report_figures;

CREATE INDEX report_figures_without_space ON report_figures (owner_id) WHERE space_id IS NULL;
