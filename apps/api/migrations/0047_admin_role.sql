-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The admin role (M19.9, SPEC 16.1 item 1, ADR-186). One column, added and nothing else: no table
-- is rebuilt and no row is written, so every existing user reads 'user'. Who is an admin is this
-- column alone; ADMIN_EMAIL only makes the first admin, at that address's sign-in while no user
-- holds the role (apps/api/src/db/users.ts, makeFirstAdmin). It is not filled from ADMIN_EMAIL
-- here, since configuration is not in the database: the admin of a server that already runs is
-- made at their next sign-in.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));
