-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The notice before raw solver output is removed (M23.5, SPEC 15.6, ADR-322): the days before the
-- daily sweep removes a run's raw output (results.frd, results.dat) that the start page and the
-- Usage page list it as going soon, so that its owner can pin the run first. Three, a few visits
-- inside the fourteen days the output is kept. Changed on the admin dashboard's Settings tab. It
-- adds a row and changes nothing else, so the code before it runs on this database unchanged;
-- apps/api/scripts/0064-raw-output-notice-undo.sql takes it out.

INSERT INTO settings (name, value) VALUES ('raw_output_notice_days', 3);
