-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Slot classes on the server (M23.1a, SPEC 10.4, 17.5, 17.8, ADR-321 readings 4 and 5, ADR-325).
--
-- hosts: a compute manager's check-in may carry its slot table (one entry per class: standard,
-- quick, light, with each slot's count, CPUs, CPU sets, memory and solver threads, as JSON) and
-- the tag of the worker image it runs. Both stay null for a manager that sends neither (one from
-- before M23.1b), which the server reads as table 1 of SPEC 10.4: one standard and one light slot.
--
-- job_stats: each try records the class of the slot that claimed it, the element counts per type
-- of the mesh it made or solved on (a JSON object such as {"C3D10": 41000, "C3D20R": 600}), the
-- solver threads it ran on, and, for a run, its estimate (time, memory) with the version of the
-- estimator that made it (SPEC 17.8's additions). Tries from before this migration keep nulls.
--
-- settings: host_silent_seconds, the seconds without a check-in after which the solver counts as
-- offline, 120 as the constant it replaces (HOST_SILENT_SECONDS). On a server any host has checked
-- in to, every route that queues a job then answers "the solver is offline" (ADR-321 reading 5).
--
-- Columns and a row are added; nothing is rebuilt, nothing is backfilled and no row changes, so
-- the code before it runs on this database unchanged. apps/api/scripts/0065-slot-classes-undo.sql
-- takes it out.

ALTER TABLE hosts ADD COLUMN slots TEXT;
ALTER TABLE hosts ADD COLUMN image_tag TEXT;

ALTER TABLE job_stats ADD COLUMN slot_class TEXT CHECK (slot_class IN ('standard', 'quick', 'light'));
ALTER TABLE job_stats ADD COLUMN element_types TEXT;
ALTER TABLE job_stats ADD COLUMN threads INTEGER CHECK (threads >= 1);
ALTER TABLE job_stats ADD COLUMN estimate_seconds INTEGER CHECK (estimate_seconds >= 0);
ALTER TABLE job_stats ADD COLUMN estimate_memory_bytes INTEGER CHECK (estimate_memory_bytes >= 0);
ALTER TABLE job_stats ADD COLUMN estimator_version INTEGER CHECK (estimator_version >= 1);

INSERT INTO settings (name, value) VALUES ('host_silent_seconds', 120);
