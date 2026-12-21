-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0069 (the lanes by estimate, M23.2a, ADR-368) out of a database: it removes the
-- four lane settings, the column jobs.lane and the migration from the list of applied ones. Code
-- from before M23.2a never reads them, so a deploy is rolled back without it; a job queued while
-- the migration was in then runs in the lane its type gives it, as before. Run it before the undo
-- script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0069-lanes-undo.sql (add --remote and the
-- production configuration for a deployed database). apps/api/test/lanes.test.ts runs it.

DELETE FROM settings
 WHERE name IN ('lane_quick_admit_seconds', 'lane_quick_stop_seconds', 'lane_standard_admit_seconds', 'lane_standard_stop_seconds');

ALTER TABLE jobs DROP COLUMN lane;

DELETE FROM d1_migrations WHERE name = '0069_lanes.sql';
