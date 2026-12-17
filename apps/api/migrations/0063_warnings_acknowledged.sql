-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The Warnings before a run (M21.8, SPEC 1.4 and 10.5, ADR-310): a run started after its user
-- acknowledged one or more of them records each one's id and words, as a JSON array of
-- {"id", "message"} in the order the Solver panel listed them; null for a run started with none and
-- for every run made before this migration. A rerun copies its run's. The mesh quality gate's own
-- acknowledgement stays mesh_warnings_acknowledged (migration 0058). It adds a column and changes
-- nothing else, so the code before it runs on this database unchanged;
-- apps/api/scripts/0063-warnings-acknowledged-undo.sql takes it out.

ALTER TABLE runs ADD COLUMN warnings_acknowledged TEXT CHECK (warnings_acknowledged IS NULL OR json_valid(warnings_acknowledged));
