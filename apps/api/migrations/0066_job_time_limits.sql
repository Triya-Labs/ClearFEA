-- SPDX-License-Identifier: AGPL-3.0-or-later
-- A time limit for every job (M24.17, SPEC 17.9 item 2, 18.3; ADR-345): the seconds an import, a
-- preparation, a mesh and a report may each have their machine, counted from the claim. A job of
-- these types is given its type's value as its stop_after_seconds when it is claimed, as a run's
-- solve job has had one since migration 0020: the heartbeat's answer asks it to stop there, and
-- the compute manager ends whatever still goes on a grace period later. Before this, only a solve
-- had a limit, and a STEP file that kept a parser busy held its host's Light slot for 13 hours.
--
-- Each value is three times the slowest job of its type that the project's records hold and that
-- ran to its end, rounded up to whole minutes, and at least ten minutes (ADR-345 names each
-- record): 13 minutes for an import and for a preparation, 18 for a mesh, 10 for a report, whose
-- conversion to PDF is stopped after 300 s by itself. Changed on the admin dashboard's Settings
-- tab, each from 1 s to 12 hours, the longest a solve may run.
--
-- It adds four rows and changes nothing else, so the code before it runs on this database
-- unchanged; apps/api/scripts/0066-job-time-limits-undo.sql takes it out.

INSERT INTO settings (name, value) VALUES
  ('import_max_seconds', 780),
  ('prepare_max_seconds', 780),
  ('mesh_max_seconds', 1080),
  ('report_max_seconds', 600);
