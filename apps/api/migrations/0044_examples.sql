-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The examples a server holds (M19.6a, SPEC 13.4, ADR-181): one row per definition of
-- packages/spec/samples/manifest.json (or verification case, M19.6d) that the system space holds a
-- stored run for. The records themselves (project, geometry, simulation, mesh, run, view) are
-- ordinary records of the system space, made by the system account through the ordinary routes;
-- this table only says which run is the definition's stored run and how its checks came out.
-- Only the system account writes it, through POST /api/examples/{id}/loads, and only with a run of
-- the system space. It adds a table and changes nothing else, so the code before it runs on this
-- database unchanged; apps/api/scripts/0044-examples-undo.sql takes it out.

CREATE TABLE examples (
  -- The definition's id in the manifest, or a verification case's id.
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('example', 'verification')),
  -- From the definition, never from a user's record.
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  -- The stored run's analysis type, from its frozen spec.
  analysis TEXT NOT NULL,
  -- The definition's SHA-256 when the stored run was made: an unchanged definition is not loaded again.
  fingerprint TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  simulation_id TEXT NOT NULL REFERENCES simulations (id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  estimated_seconds INTEGER,
  used_seconds INTEGER,
  -- The stored run's checks as the loader reported them (JSON, ExampleCheckResult[]).
  checks TEXT NOT NULL,
  loaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- The last load whose checks were not all met, kept beside the stored run (JSON, ExampleFailure), or null.
  last_failure TEXT
);
