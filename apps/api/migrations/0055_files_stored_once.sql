-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Files stored once (M20.3e, SPEC 17.6, 14.3; ADR-210 reading 12, ADR-227). Sensitive: every line
-- is read by the maintainer.
--
-- A record whose files are another record's names them here instead of holding a copy: a second
-- upload of a STEP file the server already holds (matched by the SHA-256 taken at upload), and
-- every copy (Duplicate, Copy from an example). Null in every column below means what it meant
-- before: the record's files are in its own folder, under its own space. A file is removed only
-- when no record names it (db/storedFiles.ts); a user reaches one only through a record the space
-- policy lets them read, and never sees these columns.
--
-- 1. geometries.step_key: the storage key of its STEP file when that is another geometry's.
-- 2. geometries.files_at, preparations.files_at, meshes.files_at, runs.files_at: the folder whose
--    files (those directly in it, not in a folder below it) are the record's, when they are
--    another record's. For a run these are its own files (input, log, results), never the
--    reports and figures it is given later, which stay in its own folder.
-- 3. projects.thumbnail_key: the key of its thumbnail; null for the one at thumbnail.png in its
--    own folder, which a project stored before this migration has.
-- 4. Indexes for the questions the server asks: which geometry already holds a file with this
--    hash, and whether any record still names a file or folder.
--
-- It changes no earlier column, row or rule, and no row is written: every record keeps its files
-- where they are. Code from before this migration runs on the database (17.7 rule 1) until this
-- code names another record's files; from then a record that names them has none under earlier
-- code, and earlier code's purge of the trash removes a file another record names. To take the
-- migration out while no record names another's files: apps/api/scripts/0055-files-stored-once-undo.sql.

-- 1 and 2. Where a geometry's files are when they are another's.
ALTER TABLE geometries ADD COLUMN step_key TEXT;
ALTER TABLE geometries ADD COLUMN files_at TEXT;

-- 2. Where a preparation's, a mesh's and a run's files are when they are another's.
ALTER TABLE preparations ADD COLUMN files_at TEXT;
ALTER TABLE meshes ADD COLUMN files_at TEXT;
ALTER TABLE runs ADD COLUMN files_at TEXT;

-- 3. The key of a project's thumbnail.
ALTER TABLE projects ADD COLUMN thumbnail_key TEXT;

-- 4. The questions asked of them.
CREATE INDEX geometries_sha256 ON geometries (sha256) WHERE sha256 IS NOT NULL;
CREATE INDEX geometries_step_key ON geometries (step_key) WHERE step_key IS NOT NULL;
CREATE INDEX geometries_files_at ON geometries (files_at) WHERE files_at IS NOT NULL;
CREATE INDEX preparations_files_at ON preparations (files_at) WHERE files_at IS NOT NULL;
CREATE INDEX meshes_files_at ON meshes (files_at) WHERE files_at IS NOT NULL;
CREATE INDEX runs_files_at ON runs (files_at) WHERE files_at IS NOT NULL;
CREATE INDEX projects_thumbnail_key ON projects (thumbnail_key) WHERE thumbnail_key IS NOT NULL;
