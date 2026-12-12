-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0055 (files stored once, ADR-227) out of a database: the indexes and the six
-- columns go, which leaves the schema and every other value exactly as migration 0052 (or the
-- latest migration before 0055 on the database) left them. The last statement removes the
-- migration from wrangler's list of applied ones.
--
-- It stops, changing nothing, while any record names a file of another record: under earlier code
-- such a record has no files, and earlier code's purge of the trash would remove a file another
-- record names. Such records are made by a second upload of a file the server already holds, by
-- Duplicate and by Copy from an example; take them out (or give them their own copies by hand)
-- first. A project's thumbnail saved since the migration is at a key of its own in the project's
-- folder, which earlier code does not read: the project is shown without one until the workbench
-- saves its picture again, and the file stays in the project's folder until the project is
-- removed.
--
-- Only for a database that will run a commit from before M20.3e for good. To go back one deploy
-- while no record names another's files, this is not needed: the migration only adds. Run it
-- before the undo script of any earlier migration (0052's, then 0051's, then 0050's).
--
-- Run it with: wrangler d1 execute DB --file scripts/0055-files-stored-once-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/storedFiles.test.ts
-- runs it.

-- The refusal: the insert fails its check, and with it the whole file, while any name is held.
DROP TABLE IF EXISTS undo_0055_check;
CREATE TABLE undo_0055_check (
  records_naming_another_records_files INTEGER NOT NULL CHECK (records_naming_another_records_files = 0)
);
INSERT INTO undo_0055_check
SELECT (SELECT COUNT(*) FROM geometries WHERE step_key IS NOT NULL OR files_at IS NOT NULL)
     + (SELECT COUNT(*) FROM preparations WHERE files_at IS NOT NULL)
     + (SELECT COUNT(*) FROM meshes WHERE files_at IS NOT NULL)
     + (SELECT COUNT(*) FROM runs WHERE files_at IS NOT NULL)
     + (SELECT COUNT(*) FROM projects
         WHERE thumbnail_key IS NOT NULL
           AND substr(thumbnail_key, 1, length('owners/' || space_id || '/projects/' || id || '/'))
               <> 'owners/' || space_id || '/projects/' || id || '/');
DROP TABLE undo_0055_check;

-- A thumbnail at a key of its own is not read by earlier code: the project shows none.
UPDATE projects SET thumbnail_at = NULL WHERE thumbnail_key IS NOT NULL;

DROP INDEX projects_thumbnail_key;
DROP INDEX runs_files_at;
DROP INDEX meshes_files_at;
DROP INDEX preparations_files_at;
DROP INDEX geometries_files_at;
DROP INDEX geometries_step_key;
DROP INDEX geometries_sha256;

ALTER TABLE projects DROP COLUMN thumbnail_key;
ALTER TABLE runs DROP COLUMN files_at;
ALTER TABLE meshes DROP COLUMN files_at;
ALTER TABLE preparations DROP COLUMN files_at;
ALTER TABLE geometries DROP COLUMN files_at;
ALTER TABLE geometries DROP COLUMN step_key;

DELETE FROM d1_migrations WHERE name = '0055_files_stored_once.sql';
