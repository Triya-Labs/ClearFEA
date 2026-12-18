-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Takes migration 0065 (slot classes on the server, M23.1a, ADR-325) out of a database: it drops
-- the hosts' slot tables and image tags, the tries' slot class, element counts per type, threads
-- and estimate, and the setting host_silent_seconds, and removes the migration from the list of
-- applied ones. Every other row stays. So run it only for a database that goes back for good to
-- the code before M23.1a; a deploy is rolled back without it, since that code never reads these
-- columns or the row. Run it before the undo script of any earlier migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0065-slot-classes-undo.sql (add --remote and
-- the production configuration for a deployed database).
-- apps/api/test/slotClasses.test.ts runs it.

ALTER TABLE hosts DROP COLUMN slots;
ALTER TABLE hosts DROP COLUMN image_tag;

ALTER TABLE job_stats DROP COLUMN slot_class;
ALTER TABLE job_stats DROP COLUMN element_types;
ALTER TABLE job_stats DROP COLUMN threads;
ALTER TABLE job_stats DROP COLUMN estimate_seconds;
ALTER TABLE job_stats DROP COLUMN estimate_memory_bytes;
ALTER TABLE job_stats DROP COLUMN estimator_version;

DELETE FROM settings WHERE name = 'host_silent_seconds';

DELETE FROM d1_migrations WHERE name = '0065_slot_classes.sql';
