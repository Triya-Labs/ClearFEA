-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0060 (classification lines' graphs among the report figures, M21.1, ADR-286)
-- out of a database: it deletes the figures of the kind 'line', makes the table again with the
-- three kinds of before, every other row put back unchanged, and removes the migration from the
-- list of applied ones. The deleted figures' PNGs stay in the file store, under their run's
-- figures, until the run's figures are drawn again or the run goes; a report made after this
-- prints its linearisation tables without their graphs. Run it before the undo script of any
-- earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0060-line-figures-undo.sql (add --remote and
-- the production configuration for a deployed database). apps/api/test/lineFigures.test.ts runs it.

DELETE FROM report_figures WHERE kind = 'line';

CREATE TABLE report_figures_undo_0060 (
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('support', 'load', 'view')),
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

INSERT INTO report_figures_undo_0060 (run_id, owner_id, kind, item, caption, position, width, height, size_bytes, created_at, space_id)
  SELECT run_id, owner_id, kind, item, caption, position, width, height, size_bytes, created_at, space_id FROM report_figures;

DROP TABLE report_figures;

ALTER TABLE report_figures_undo_0060 RENAME TO report_figures;

CREATE INDEX report_figures_without_space ON report_figures (owner_id) WHERE space_id IS NULL;

DELETE FROM d1_migrations WHERE name = '0060_line_figures.sql';
