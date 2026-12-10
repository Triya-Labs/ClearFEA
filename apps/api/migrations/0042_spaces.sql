-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Spaces (M19.4a, SPEC 14.2 and 17.7 rules 1 and 3, ADR-174). Sensitive: every line is read by
-- the maintainer. This is the first of two steps: it adds and fills; M19.4b switches the reads.
--
-- 1. A spaces table. Every user gets a personal space whose id is the user's id, so no stored
--    file moves (files are under owners/<id>/). One system space, owned by no user, will hold
--    the examples and verification cases.
-- 2. From now on the database makes a new user's personal space in the statement that makes
--    the user row.
-- 3. Each of the fourteen space-owned tables gains a space_id, filled from owner_id, and an
--    index on it beside each index that starts with owner_id today.
--
-- It changes no other column, removes nothing and leaves the usage ledger alone (ADR-169).
-- Nothing reads space_id yet. To repair or to take it out: apps/api/scripts/0042-spaces-repair.sql
-- and 0042-spaces-undo.sql (ADR-174 item 11).

CREATE TABLE spaces (
  id TEXT PRIMARY KEY NOT NULL,
  -- personal: one user's own space. system: the server's, for examples and verification cases.
  -- The list is not closed here, so that a shared space (SPEC 14.6) is a new row, not a rebuild.
  kind TEXT NOT NULL,
  -- The user a personal space belongs to; null for the system space.
  owner_id TEXT REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- A personal space has its owner's id as its own, so a user has at most one.
  CHECK (kind <> 'personal' OR (owner_id IS NOT NULL AND owner_id = id)),
  CHECK (kind <> 'system' OR owner_id IS NULL)
);

CREATE INDEX spaces_owner_id ON spaces (owner_id);
-- At most one system space.
CREATE UNIQUE INDEX spaces_one_system ON spaces (kind) WHERE kind = 'system';

-- A personal space for every user there is, made when the user was.
INSERT INTO spaces (id, kind, owner_id, created_at)
SELECT id, 'personal', id, created_at FROM users;

-- The system space (SYSTEM_SPACE_ID in apps/api/src/db/users.ts). No user row is made for it here.
INSERT INTO spaces (id, kind, owner_id) VALUES ('00000000-0000-4000-8000-0000005957e3', 'system', NULL);

-- A new user's personal space. Skipped when a space with the user's id exists: that is the
-- system account, whose one space is the system space (ADR-174 item 5).
CREATE TRIGGER users_personal_space AFTER INSERT ON users
WHEN NOT EXISTS (SELECT 1 FROM spaces s WHERE s.id = NEW.id)
BEGIN
  INSERT INTO spaces (id, kind, owner_id) VALUES (NEW.id, 'personal', NEW.id);
END;

-- The space of every space-owned record: its owner's personal space. The column can be null
-- in the schema because SQLite cannot add a NOT NULL column without a default; the
-- data-access layer writes it at every insert (ADR-174 items 8 and 9).

-- A project.
ALTER TABLE projects ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE projects SET space_id = owner_id;
CREATE INDEX projects_space_id ON projects (space_id);
CREATE INDEX projects_space_folder ON projects (space_id, folder_id);

-- A folder of the home page.
ALTER TABLE folders ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE folders SET space_id = owner_id;
CREATE INDEX folders_space_parent ON folders (space_id, parent_id);

-- A geometry.
ALTER TABLE geometries ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE geometries SET space_id = owner_id;
CREATE INDEX geometries_space_id ON geometries (space_id, created_at);

-- A simulation.
ALTER TABLE simulations ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE simulations SET space_id = owner_id;
CREATE INDEX simulations_space_id ON simulations (space_id, created_at);

-- A mesh.
ALTER TABLE meshes ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE meshes SET space_id = owner_id;
CREATE INDEX meshes_space_id ON meshes (space_id, created_at);
CREATE INDEX meshes_space_settings_hash ON meshes (space_id, settings_hash);

-- The mesh a simulation uses under each of its mesh keys.
ALTER TABLE simulation_meshes ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE simulation_meshes SET space_id = owner_id;

-- A run.
ALTER TABLE runs ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE runs SET space_id = owner_id;
CREATE INDEX runs_space_id ON runs (space_id, created_at);

-- A material of the space's own.
ALTER TABLE materials ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE materials SET space_id = owner_id;
CREATE INDEX materials_space_name ON materials (space_id, name);

-- A saved view.
ALTER TABLE views ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE views SET space_id = owner_id;

-- A simulation's report options.
ALTER TABLE report_options ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE report_options SET space_id = owner_id;

-- The company name and logo on reports.
ALTER TABLE report_branding ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE report_branding SET space_id = owner_id;
CREATE INDEX report_branding_space_id ON report_branding (space_id);

-- A run's report figure.
ALTER TABLE report_figures ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE report_figures SET space_id = owner_id;

-- A share link.
ALTER TABLE share_links ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE share_links SET space_id = owner_id;
CREATE INDEX share_links_space_id ON share_links (space_id);

-- A job: an import, a mesh, a solve or a report (a report is a report job).
ALTER TABLE jobs ADD COLUMN space_id TEXT REFERENCES spaces (id);
UPDATE jobs SET space_id = owner_id;
CREATE INDEX jobs_space_id ON jobs (space_id);
