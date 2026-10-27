-- SPDX-License-Identifier: AGPL-3.0-or-later
-- The profile page (M15.4, ADR-137): the unit system the user's new projects start with (a
-- units.json id; null starts them with the table's default) and when they stored a picture of
-- themselves (null without one; the picture is owners/<id>/profile/picture in R2).
ALTER TABLE users ADD COLUMN default_unit_system TEXT;
ALTER TABLE users ADD COLUMN picture_at TEXT;
-- The names a new report's title block starts with (DefaultTitleBlock), as JSON; null for none.
ALTER TABLE users ADD COLUMN title_block TEXT;
