-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The SHA-256 of each uploaded STEP file on its geometry record (M18.2, SPEC 17.6 and 18.4,
-- ADR-166): 64 lower-case hexadecimal digits, taken while the upload is stored. NULL for a
-- geometry uploaded before this migration, whose file was not hashed.
ALTER TABLE geometries ADD COLUMN sha256 TEXT;
