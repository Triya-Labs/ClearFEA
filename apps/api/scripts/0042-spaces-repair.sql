-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The repair for migration 0042 (spaces, ADR-174 item 11): gives every space-owned record that
-- has no space its owner's personal space. A record has none only when code from before the
-- migration made it, which happens when a deploy is rolled back to such a commit and the
-- database is left as it is.
--
-- Safe to run at any time and any number of times: on a healthy database it changes nothing.
-- Right for as long as every space is a personal space or the system space (a record's space
-- is then always its owner's id); M19.4b repeats these statements at the top of its migration.
--
-- Run it with: wrangler d1 execute DB --file scripts/0042-spaces-repair.sql (add --remote and
-- the production configuration for a deployed database), or paste it into the database's
-- console on the Cloudflare dashboard. apps/api/test/spaces.test.ts runs it.

UPDATE projects SET space_id = owner_id WHERE space_id IS NULL;
UPDATE folders SET space_id = owner_id WHERE space_id IS NULL;
UPDATE geometries SET space_id = owner_id WHERE space_id IS NULL;
UPDATE simulations SET space_id = owner_id WHERE space_id IS NULL;
UPDATE meshes SET space_id = owner_id WHERE space_id IS NULL;
UPDATE simulation_meshes SET space_id = owner_id WHERE space_id IS NULL;
UPDATE runs SET space_id = owner_id WHERE space_id IS NULL;
UPDATE materials SET space_id = owner_id WHERE space_id IS NULL;
UPDATE views SET space_id = owner_id WHERE space_id IS NULL;
UPDATE report_options SET space_id = owner_id WHERE space_id IS NULL;
UPDATE report_branding SET space_id = owner_id WHERE space_id IS NULL;
UPDATE report_figures SET space_id = owner_id WHERE space_id IS NULL;
UPDATE share_links SET space_id = owner_id WHERE space_id IS NULL;
UPDATE jobs SET space_id = owner_id WHERE space_id IS NULL;
