-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Lanes by estimate (M23.2a, SPEC 10.4, 10.6, 10.7, 17.5; ADR-321 readings 3 and 7, ADR-368).
--
-- jobs.lane: the lane a job is queued in, written when it is queued: a run's solve job in the
-- quick or the standard lane by its estimate, every other job in the light lane. A row from before
-- this migration keeps null, which the code reads by the job's type as the two lanes it was queued
-- in: a solve in the standard lane (the solve lane as built ran in what is now a Standard slot),
-- every other job in the light lane. Nothing is backfilled.
--
-- settings: the four starting values of SPEC 10.4's lanes, in seconds of the estimated solve time.
-- A run estimated at up to lane_quick_admit_seconds is quick and is stopped at
-- lane_quick_stop_seconds at the latest; one up to lane_standard_admit_seconds is standard and is
-- stopped at lane_standard_stop_seconds at the latest; a longer one is refused before it is
-- queued. Changed on the admin dashboard's Settings tab.
--
-- A column and four rows are added; nothing is rebuilt and no row changes, so the code before it
-- runs on this database unchanged. apps/api/scripts/0069-lanes-undo.sql takes it out.

ALTER TABLE jobs ADD COLUMN lane TEXT CHECK (lane IN ('quick', 'standard', 'light'));

INSERT INTO settings (name, value) VALUES
  ('lane_quick_admit_seconds', 60),
  ('lane_quick_stop_seconds', 120),
  ('lane_standard_admit_seconds', 300),
  ('lane_standard_stop_seconds', 450);
