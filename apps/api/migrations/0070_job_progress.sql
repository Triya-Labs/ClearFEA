-- SPDX-License-Identifier: AGPL-3.0-or-later
-- A run's progress from the solver's status file (M23.2c, SPEC 10.6, 17.5; ADR-321 reading 10,
-- ADR-374).
--
-- jobs.progress_steps and jobs.progress_steps_done: a solve of several steps (a run of load cases,
-- a thermal stress run's heat and stress steps) says how many steps its deck has and how many the
-- solver has finished, read from CalculiX's status file and carried by the heartbeat. Both stay
-- null for a run of one step, which says nothing until it ends, for every other job, and for a
-- worker from before this change, whose heartbeat carries no progress. A job queued again after a
-- machine fault has them cleared with its stage.
--
-- Two columns are added; nothing is rebuilt and no row changes, so the code before it runs on this
-- database unchanged. apps/api/scripts/0070-job-progress-undo.sql takes it out.

ALTER TABLE jobs ADD COLUMN progress_steps INTEGER CHECK (progress_steps >= 2);
ALTER TABLE jobs ADD COLUMN progress_steps_done INTEGER
  CHECK (progress_steps_done >= 0 AND progress_steps_done <= progress_steps);
