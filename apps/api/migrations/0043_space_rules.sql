-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The rules of spaces (M19.4b, SPEC 14.2 and 17.7 rules 1 to 3, ADR-174 items 11 and 13, ADR-177).
-- Sensitive: every line is read by the maintainer. From this migration's release on, every
-- statement the API runs for a user compares a record's space, not its owner (db/policy.ts).
-- This migration changes no row of a healthy database and no column; it adds three things.
--
-- 1. The repair of apps/api/scripts/0042-spaces-repair.sql, so that the switch meets no record
--    without a space: a record has none only when code from before migration 0042 made it.
-- 2. An index of the records without a space on the four space-owned tables that migration
--    0042 gave no index that starts with the space (simulation_meshes, views, report_options,
--    report_figures). It is empty on a healthy database. The API runs the same repair on every
--    scheduled tick (db/spaces.ts), for the records that code from before migration 0042 makes
--    while a deploy is under way or after one is rolled back; with these indexes and migration
--    0042's the repair reads no table through when there is nothing to do.
-- 3. The rule that a folder and its parent, a project and its folder, a geometry and its
--    project, and a simulation and its geometry are of one space, beside migration 0029's rule
--    that they are of one owner. A record without a space passes, so that code from before
--    migration 0042 still runs on this database; the repair then gives it its owner's space.
--
-- To take it out: apps/api/scripts/0043-space-rules-undo.sql.

-- 1. The repair: every record without a space gets its owner's personal space.
UPDATE projects SET space_id = owner_id WHERE space_id IS NULL;
UPDATE folders SET space_id = owner_id WHERE space_id IS NULL;
UPDATE geometries SET space_id = owner_id WHERE space_id IS NULL;
UPDATE simulations SET space_id = owner_id WHERE space_id IS NULL;
UPDATE meshes SET space_id = owner_id WHERE space_id IS NULL;
UPDATE simulation_meshes SET space_id = owner_id WHERE space_id IS NULL;
UPDATE runs SET space_id = owner_id WHERE space_id IS NULL;
UPDATE materials SET space_id = owner_id WHERE space_id IS NULL;
UPDATE views SET space_id = owner_id WHERE space_id IS NULL;
UPDATE report_options SET space_id = owner_id WHERE space_id IS NULL;
UPDATE report_branding SET space_id = owner_id WHERE space_id IS NULL;
UPDATE report_figures SET space_id = owner_id WHERE space_id IS NULL;
UPDATE share_links SET space_id = owner_id WHERE space_id IS NULL;
UPDATE jobs SET space_id = owner_id WHERE space_id IS NULL;

-- 2. The records without a space, where no index of migration 0042 finds them: empty unless older code wrote one.
CREATE INDEX simulation_meshes_without_space ON simulation_meshes (owner_id) WHERE space_id IS NULL;
CREATE INDEX views_without_space ON views (owner_id) WHERE space_id IS NULL;
CREATE INDEX report_options_without_space ON report_options (owner_id) WHERE space_id IS NULL;
CREATE INDEX report_figures_without_space ON report_figures (owner_id) WHERE space_id IS NULL;

-- 3. One space for a record and what it is placed in. Each rule is checked when the record is
--    made and when its place or its space changes.

CREATE TRIGGER folders_parent_space_insert BEFORE INSERT ON folders
WHEN NEW.parent_id IS NOT NULL AND NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM folders f WHERE f.id = NEW.parent_id AND f.space_id IS NOT NULL AND f.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'folder parent must be a folder of the same space');
END;

CREATE TRIGGER folders_parent_space_update BEFORE UPDATE OF parent_id, space_id ON folders
WHEN NEW.parent_id IS NOT NULL AND NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM folders f WHERE f.id = NEW.parent_id AND f.space_id IS NOT NULL AND f.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'folder parent must be a folder of the same space');
END;

CREATE TRIGGER projects_folder_space_insert BEFORE INSERT ON projects
WHEN NEW.folder_id IS NOT NULL AND NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM folders f WHERE f.id = NEW.folder_id AND f.space_id IS NOT NULL AND f.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'project folder must be a folder of the same space');
END;

CREATE TRIGGER projects_folder_space_update BEFORE UPDATE OF folder_id, space_id ON projects
WHEN NEW.folder_id IS NOT NULL AND NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM folders f WHERE f.id = NEW.folder_id AND f.space_id IS NOT NULL AND f.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'project folder must be a folder of the same space');
END;

CREATE TRIGGER geometries_project_space_insert BEFORE INSERT ON geometries
WHEN NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.space_id IS NOT NULL AND p.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'geometry must belong to a project of the same space');
END;

CREATE TRIGGER geometries_project_space_update BEFORE UPDATE OF project_id, space_id ON geometries
WHEN NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM projects p WHERE p.id = NEW.project_id AND p.space_id IS NOT NULL AND p.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'geometry must belong to a project of the same space');
END;

CREATE TRIGGER simulations_geometry_space_insert BEFORE INSERT ON simulations
WHEN NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM geometries g WHERE g.id = NEW.geometry_id AND g.space_id IS NOT NULL AND g.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'simulation must belong to the space of its geometry');
END;

CREATE TRIGGER simulations_geometry_space_update BEFORE UPDATE OF geometry_id, space_id ON simulations
WHEN NEW.space_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM geometries g WHERE g.id = NEW.geometry_id AND g.space_id IS NOT NULL AND g.space_id <> NEW.space_id)
BEGIN
  SELECT RAISE(ABORT, 'simulation must belong to the space of its geometry');
END;
