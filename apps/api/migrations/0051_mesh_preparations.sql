-- SPDX-License-Identifier: AGPL-3.0-or-later
-- A mesh belongs to a preparation (M20.4b, SPEC 3.8 rule 5, 4.8, 14.2, 17.7 rule 1; ADR-210
-- reading 7, ADR-223). Sensitive: every line is read by the maintainer.
--
-- A mesh is made from one preparation of its geometry, the model the mesh job loads, and is
-- reused only by a request on the same preparation with the same mesh settings. A preparation
-- never changes (migration 0050), so its id is the preparation's half of the reuse key.
--
-- 1. meshes.preparation_id, the preparation the mesh was made from. When a preparation goes (a
--    first preparation that no simulation used, replaced by an import at another unit), its
--    meshes keep their files and lose the link, and are never reused again.
-- 2. Every existing mesh is given its geometry's first preparation, the only kind there is so far:
--    every mesh made before this migration was made from the model as imported.
-- 3. The rule: a mesh's preparation is one of its own geometry, so of its space too. A mesh
--    without one passes.
--
-- It changes no earlier column, row or rule. Code from before this migration still runs on the
-- database (17.7 rule 1): a mesh it makes has no preparation, which the rule lets pass, and is
-- never reused by the later code, which makes it again. To take the migration out:
-- apps/api/scripts/0051-mesh-preparations-undo.sql.

-- 1. The preparation a mesh was made from.
ALTER TABLE meshes ADD COLUMN preparation_id TEXT REFERENCES preparations (id) ON DELETE SET NULL;
CREATE INDEX meshes_preparation_id ON meshes (preparation_id);

-- 2. Every mesh so far was made from its geometry's model as imported.
UPDATE meshes
   SET preparation_id = (SELECT p.id FROM preparations p WHERE p.geometry_id = meshes.geometry_id AND p.number = 1)
 WHERE preparation_id IS NULL
   AND EXISTS (SELECT 1 FROM preparations p WHERE p.geometry_id = meshes.geometry_id AND p.number = 1);

-- 3. The rule. A mesh's preparation is one of its own geometry.
CREATE TRIGGER meshes_preparation_insert BEFORE INSERT ON meshes
WHEN NEW.preparation_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM preparations p WHERE p.id = NEW.preparation_id AND p.geometry_id = NEW.geometry_id)
BEGIN
  SELECT RAISE(ABORT, 'mesh must be made from a preparation of its own geometry');
END;

CREATE TRIGGER meshes_preparation_update BEFORE UPDATE OF preparation_id, geometry_id ON meshes
WHEN NEW.preparation_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM preparations p WHERE p.id = NEW.preparation_id AND p.geometry_id = NEW.geometry_id)
BEGIN
  SELECT RAISE(ABORT, 'mesh must be made from a preparation of its own geometry');
END;
