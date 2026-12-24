-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The runs a user has deleted from a simulation (M22.18, SPEC 13.1, ADR-397). Data access: every
-- line is read by the maintainer.
--
-- A run is called by its number in its simulation, which is counted, never stored: how many of the
-- simulation's runs were started up to it (db/runs.ts, runNumberSql). Since a user may delete a
-- run, that count would give the runs after it another number, though their reports, shared links
-- and notes already say the first one. So the deletion leaves here when the run was started, and
-- the count takes it in: Run 3 stays Run 3, and a deleted run's number is never given again.
--
-- simulations.deleted_runs  a JSON list of the deleted runs' start times (runs.created_at), in the
--                           order they were deleted; null while none was. Nothing else of a
--                           deleted run is kept but its jobs and its ledger entry, which are the
--                           record of the solver time used.
--
-- One column is added; nothing is rebuilt and no row changes, so the code before it runs on this
-- database unchanged. apps/api/scripts/0071-deleted-runs-undo.sql takes it out.

ALTER TABLE simulations ADD COLUMN deleted_runs TEXT CHECK (deleted_runs IS NULL OR json_type(deleted_runs) = 'array');
