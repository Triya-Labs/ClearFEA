-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Many named meshes per simulation (M15.2, ADR-115, ADR-135). Each named mesh of a simulation's
-- setup, by its id in the spec (mesh_key), points at the latest mesh made or reused for it.
-- simulations.mesh_id stays the latest mesh of any of them, as before.
CREATE TABLE simulation_meshes (
  simulation_id TEXT NOT NULL REFERENCES simulations (id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mesh_key TEXT NOT NULL,
  mesh_id TEXT NOT NULL REFERENCES meshes (id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (simulation_id, mesh_key)
);

CREATE INDEX simulation_meshes_mesh_id ON simulation_meshes (mesh_id);

-- Every setup until now had one mesh, which takes the first named mesh's id.
INSERT INTO simulation_meshes (simulation_id, owner_id, mesh_key, mesh_id)
  SELECT id, owner_id, COALESCE(json_extract(spec, '$.mesh.id'), 'mesh-1'), mesh_id
    FROM simulations WHERE mesh_id IS NOT NULL;
