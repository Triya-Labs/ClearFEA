-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The standard size is the solver VPS's solve lane (M12.6, ADR-132): 6 vCPU and a container held
-- to 17 GiB, the memory the element limits are now worked out for (packages/spec/estimator.json,
-- limitMemoryBytes). With 16 GiB a mesh at a limit would not fit the size it runs on. The rate
-- stays 1 credit per hour (the maintainer, 2026-10-23); jobs already queued keep theirs.
UPDATE machine_sizes SET cores = 6, memory_bytes = 18253611008 WHERE name = 'medium';
