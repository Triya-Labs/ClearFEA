-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0048 (a project's description, ADR-188) out of a database: it drops the column
-- and removes the migration from the list of applied ones. The descriptions given are lost; the
-- projects stay as they were otherwise. Only for a database that goes back for good to code from
-- before M19.5a; a deploy is rolled back without it, since the code before it never reads the
-- column.
--
-- Run it with: wrangler d1 execute DB --file scripts/0048-project-description-undo.sql (add --remote
-- and the production configuration for a deployed database). apps/api/test/projectsApi.test.ts
-- runs it.

ALTER TABLE projects DROP COLUMN description;

DELETE FROM d1_migrations WHERE name = '0048_project_description.sql';
