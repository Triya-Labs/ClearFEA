-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Mapping reports (M20.3d, SPEC 3.4 rules 3 and 5, 3.8 rule 6; ADR-228). Data access: every line
-- is read by the maintainer.
--
-- A prepare job that makes a preparation maps every preparation its geometry's simulations are on
-- to the new one, and writes each mapping beside the new preparation's files. A simulation on one
-- of those preparations then has a mapping report to the new one, open until its user accepts it
-- (the simulation moves to the new preparation with its tags re-mapped) or keeps the simulation
-- where it is (SPEC 3.4 rule 5). The report's items are worked out from the mapping and the setup
-- when it is read, and stored with the time of the setup they were worked out against.
--
-- 1. A mapping_reports table, space-owned (SPEC 14.2), one row per simulation, preparation it is
--    on and preparation it may move to.
-- 2. The rules: a report is of its simulation's space and geometry, from the preparation the
--    simulation was on to another of the same geometry; only its status, items, basis and time of
--    decision ever change.
--
-- It changes no earlier column, row or rule. Code from before this migration never reads or
-- writes the table. Every reference is ON DELETE CASCADE, so removing a simulation, a preparation,
-- a geometry or an account removes its reports with it. To take the migration out:
-- apps/api/scripts/0056-mapping-reports-undo.sql.

-- 1. The reports.
CREATE TABLE mapping_reports (
  id TEXT PRIMARY KEY NOT NULL,
  -- The simulation's maker.
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The space it belongs to: always its simulation's (the rule below).
  space_id TEXT NOT NULL REFERENCES spaces (id),
  simulation_id TEXT NOT NULL REFERENCES simulations (id) ON DELETE CASCADE,
  geometry_id TEXT NOT NULL REFERENCES geometries (id) ON DELETE CASCADE,
  -- The preparation the simulation was on when the report was made, and the new one.
  from_preparation_id TEXT NOT NULL REFERENCES preparations (id) ON DELETE CASCADE,
  to_preparation_id TEXT NOT NULL REFERENCES preparations (id) ON DELETE CASCADE,
  -- The mapping's file in the new preparation's folder (mapping-<n>.json of its prepare job).
  mapping_file TEXT NOT NULL,
  -- open: waiting for the user; accepted: the simulation moved; kept: it stays where it is;
  -- superseded: it moved by another report, so this one no longer applies.
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'kept', 'superseded')),
  -- The report's items as JSON (MappingItem[]), null until it is first read.
  items TEXT,
  -- The simulation's updated_at the items were worked out against.
  basis TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_at TEXT,
  UNIQUE (simulation_id, from_preparation_id, to_preparation_id)
);

CREATE INDEX mapping_reports_space_simulation ON mapping_reports (space_id, simulation_id);

-- 2. The rules.
CREATE TRIGGER mapping_reports_insert BEFORE INSERT ON mapping_reports
WHEN NOT EXISTS (
       SELECT 1 FROM simulations s
        WHERE s.id = NEW.simulation_id AND s.space_id = NEW.space_id AND s.geometry_id = NEW.geometry_id)
  OR NOT EXISTS (
       SELECT 1 FROM preparations p
        WHERE p.id = NEW.from_preparation_id AND p.geometry_id = NEW.geometry_id AND p.space_id = NEW.space_id)
  OR NOT EXISTS (
       SELECT 1 FROM preparations p
        WHERE p.id = NEW.to_preparation_id AND p.geometry_id = NEW.geometry_id AND p.space_id = NEW.space_id)
  OR NEW.from_preparation_id = NEW.to_preparation_id
BEGIN
  SELECT RAISE(ABORT, 'a mapping report is of its simulation''s space and geometry, between two of its preparations');
END;

CREATE TRIGGER mapping_reports_update BEFORE UPDATE OF id, owner_id, space_id, simulation_id, geometry_id,
  from_preparation_id, to_preparation_id, mapping_file, created_at ON mapping_reports
BEGIN
  SELECT RAISE(ABORT, 'only a mapping report''s status, items, basis and time of decision change');
END;
