-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The sizing set (M20.4c, SPEC 4.1 and 4.2, ADR-226): what a mesh was made with beside its global
-- size, element order and local sizes, as a JSON object of the parts used (sizing, divisions,
-- regions, gaps; MeshSizingSet of packages/spec/src/meshSizing.ts). Null for a mesh made without
-- them, and for every mesh made before this migration, which keeps its meaning. A mesh whose global
-- size fineness gives stores the size as JSON null in its size column, which the column takes as
-- text. It adds a column and changes nothing else, so the code before it runs on this database
-- unchanged; apps/api/scripts/0054-mesh-sizing-set-undo.sql takes it out.

ALTER TABLE meshes ADD COLUMN sizing_set TEXT;
