// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning for a mesh with bodies meshed without proximity capture (M20.29, ADR-254). Its words
// are in @clearfea/spec since M21.8 (ADR-310), which the API holds a run to; it asks for an
// acknowledgement there like every Warning before a run.

export { bodiesWithoutProximity, thinWallWarning } from "@clearfea/spec";
