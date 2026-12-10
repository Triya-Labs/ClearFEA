-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Copies of examples (M19.7c, SPEC 13.4 visitor mode item 3, 14.3; ADR-184): a signed-in user's
-- copy of an example holds the example's stored run as a run of their own, copied without
-- solving. This column says which example such a run came from, as JSON
-- {"exampleId": "...", "title": "..."} (RunCopiedFrom in simulation.schema.json), written once
-- when the copy is made; it is null for every run solved in its own simulation. The id and title
-- are kept as they were, so the run still names its example after a refresh or after the example
-- is gone. It adds a column and changes nothing else, so the code before it runs on this database
-- unchanged; apps/api/scripts/0046-example-copies-undo.sql takes it out.

ALTER TABLE runs ADD COLUMN copied_from TEXT;
