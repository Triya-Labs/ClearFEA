-- SPDX-License-Identifier: AGPL-3.0-or-later
-- A project's description (M19.5a, SPEC 13.8 new-project dialog; ADR-188): the new-project
-- dialog asks for a title, a description, the default unit system and the starting point, and
-- the description is kept with the project. Null when none was given, and for every project made
-- before this migration. It adds a column and changes nothing else, so the code before it runs on
-- this database unchanged; apps/api/scripts/0048-project-description-undo.sql takes it out.

ALTER TABLE projects ADD COLUMN description TEXT;
