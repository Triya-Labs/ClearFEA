-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Simple and Advanced modes (M19.2d, SPEC 0.6 and 13.2 rule 5, ADR-183). Two nullable columns,
-- added and nothing else: no table is rebuilt, no row is written, so every existing row reads
-- NULL in both, which the code takes as "as before".
--
-- The mode a user's simulations open in: 'simple' (the L1 commands and fields) or 'advanced'
-- (every level); NULL until the user chooses on the profile page, read as advanced.
ALTER TABLE users ADD COLUMN interface_mode TEXT CHECK (interface_mode IN ('simple', 'advanced'));
-- A simulation's own mode, overriding its owner's; NULL follows the owner's. It sits on the
-- simulation's record and outside its spec, so a run never freezes it and changing it is not a
-- change of the setup.
ALTER TABLE simulations ADD COLUMN interface_mode TEXT CHECK (interface_mode IN ('simple', 'advanced'));
