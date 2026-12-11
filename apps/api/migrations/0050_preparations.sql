-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Preparations (M20.3a, SPEC 3.8 rule 1, 14.2, 17.7 rules 1 and 3; ADR-210 reading 7, ADR-211).
-- Sensitive: every line is read by the maintainer.
--
-- A preparation is a geometry's model as it is meshed and loaded: a prep recipe and its result.
-- Every geometry has a first preparation, made by its import: its recipe holds only the import's
-- healing options and its result is the model as imported, which is the geometry's own import
-- result and files. A simulation points at one preparation of its own geometry. Nothing a user
-- sees changes: a user who never prepares anything works as before.
--
-- 1. A preparations table, space-owned (SPEC 14.2), one row per preparation, numbered within its
--    geometry from 1. A preparation never changes (SPEC 3.8); the database refuses an update.
-- 2. simulations.preparation_id, the preparation a simulation is set up on.
-- 3. The first preparation of every geometry whose import succeeded (or that a simulation uses),
--    from its stored import result, and every simulation pointed at its geometry's first one.
-- 4. The rules: a preparation is of its geometry's space, and a simulation's preparation is one of
--    its own geometry.
--
-- It changes no earlier column, row or rule. Code from before this migration still runs on the
-- database (17.7 rule 1): it never writes a preparation, and a simulation it makes has none,
-- which the rules let pass; the API gives such a simulation its geometry's first preparation on
-- the next scheduled tick (repairPreparations, apps/api/src/db/preparations.ts). To take the
-- migration out: apps/api/scripts/0050-preparations-undo.sql.

-- 1. The preparations.
CREATE TABLE preparations (
  id TEXT PRIMARY KEY NOT NULL,
  -- The user who made it: for a first preparation, the geometry's maker.
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The space it belongs to: always its geometry's (the rule below). Never null, since no code
  -- from before this migration writes a preparation.
  space_id TEXT NOT NULL REFERENCES spaces (id),
  geometry_id TEXT NOT NULL REFERENCES geometries (id) ON DELETE CASCADE,
  -- 1 for the import's, then 2, 3, ... in the order they are made (SPEC 3.8 rule 8).
  number INTEGER NOT NULL CHECK (number >= 1),
  -- The prep recipe as JSON (SPEC 3.8 rules 2 and 3; its schema arrives with M20.3b). Null for a
  -- first preparation: its recipe is the import's own, the healing options the import job took,
  -- with no steps.
  recipe TEXT,
  -- The job whose result it is: the import job for a first preparation; null for a copy made by
  -- a duplicate or a copy of an example, which no job of its space made.
  job_id TEXT REFERENCES jobs (id),
  -- What the result holds, as the geometry's own counts do for its import.
  body_count INTEGER,
  face_count INTEGER,
  size REAL,
  -- JSON array: xmin, ymin, zmin, xmax, ymax, zmax.
  bbox TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE UNIQUE INDEX preparations_geometry_number ON preparations (geometry_id, number);
CREATE INDEX preparations_space_id ON preparations (space_id, geometry_id);

-- 2. The preparation a simulation is set up on. Null only for a simulation that code from before
--    this migration made, until the next tick gives it one.
ALTER TABLE simulations ADD COLUMN preparation_id TEXT REFERENCES preparations (id);
CREATE INDEX simulations_preparation_id ON simulations (preparation_id);

-- 3. The first preparation of every geometry with a stored import result: one whose latest import
--    succeeded (it waits for its unit or is ready), or one a simulation uses. A geometry that is
--    importing or whose import failed gets its first preparation when an import of it succeeds.
--    The id is a random version 4 UUID, as migration 0029 makes them; the time is when the
--    import finished.
INSERT INTO preparations (id, owner_id, space_id, geometry_id, number, recipe, job_id, body_count, face_count, size, bbox, created_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2)
         || '-' || substr('89ab', 1 + abs(random()) % 4, 1) || substr(lower(hex(randomblob(2))), 2)
         || '-' || lower(hex(randomblob(6))),
       g.owner_id, g.space_id, g.id, 1, NULL, g.import_job_id, g.body_count, g.face_count, g.size, g.bbox,
       COALESCE((SELECT j.finished_at FROM jobs j WHERE j.id = g.import_job_id), g.updated_at)
  FROM geometries g
 WHERE g.space_id IS NOT NULL
   AND (g.status IN ('needs_unit', 'unconfirmed', 'ready') OR EXISTS (SELECT 1 FROM simulations s WHERE s.geometry_id = g.id));

UPDATE simulations
   SET preparation_id = (SELECT p.id FROM preparations p WHERE p.geometry_id = simulations.geometry_id AND p.number = 1)
 WHERE preparation_id IS NULL
   AND EXISTS (SELECT 1 FROM preparations p WHERE p.geometry_id = simulations.geometry_id AND p.number = 1);

-- 4. The rules. A preparation is of its geometry's space, and never changes once made; a
--    simulation's preparation is one of its own geometry, so of its space too (migration 0043's
--    rule puts a simulation in its geometry's space). A simulation without a preparation passes.

CREATE TRIGGER preparations_geometry_space BEFORE INSERT ON preparations
WHEN NOT EXISTS (SELECT 1 FROM geometries g WHERE g.id = NEW.geometry_id AND g.space_id = NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'preparation must belong to the space of its geometry');
END;

CREATE TRIGGER preparations_never_change BEFORE UPDATE ON preparations
BEGIN
  SELECT RAISE(ABORT, 'a preparation never changes; a changed recipe makes a new preparation');
END;

CREATE TRIGGER simulations_preparation_insert BEFORE INSERT ON simulations
WHEN NEW.preparation_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM preparations p WHERE p.id = NEW.preparation_id AND p.geometry_id = NEW.geometry_id)
BEGIN
  SELECT RAISE(ABORT, 'simulation must use a preparation of its own geometry');
END;

CREATE TRIGGER simulations_preparation_update BEFORE UPDATE OF preparation_id, geometry_id ON simulations
WHEN NEW.preparation_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM preparations p WHERE p.id = NEW.preparation_id AND p.geometry_id = NEW.geometry_id)
BEGIN
  SELECT RAISE(ABORT, 'simulation must use a preparation of its own geometry');
END;
