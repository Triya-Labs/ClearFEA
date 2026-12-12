-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The mesh quality gate (M20.9a, SPEC 4.3 and 4.11, ADR-232): a run started on a mesh whose verdict
-- is warn records that its user acknowledged the warned rows, as 1; null for every other run and
-- for every run made before this migration. The verdict itself is the mesh's (its quality summary)
-- and meshes do not change once ready, so the run does not copy it. It adds a column and changes
-- nothing else, so the code before it runs on this database unchanged;
-- apps/api/scripts/0058-mesh-warnings-acknowledged-undo.sql takes it out.

ALTER TABLE runs ADD COLUMN mesh_warnings_acknowledged INTEGER CHECK (mesh_warnings_acknowledged IS NULL OR mesh_warnings_acknowledged = 1);
