-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The nightly export of the database to the file store (M24.8, SPEC 17.7 rule 6, ADR-280): the
-- days an export (database-exports/<day>.sql and its description) is kept before the export of a
-- later night removes it. Thirty, as long as D1's own Time Travel goes back on Workers Paid.
-- Changed on the admin dashboard's Settings tab. It adds a row and changes nothing else, so the
-- code before it runs on this database unchanged; apps/api/scripts/0059-database-exports-undo.sql
-- takes it out.

INSERT INTO settings (name, value) VALUES ('database_export_days', 30);
