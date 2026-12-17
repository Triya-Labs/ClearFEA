// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warning for a line load on edges of a body of 20-node hexahedra with reduced integration
// (M21.3, ADR-296). Its words are in @clearfea/spec since M21.8 (ADR-310), which the API holds a
// run to; it asks for an acknowledgement there like every Warning before a run.

export { type HourglassWarning, hourglassWarnings, lineLoadHourglass } from "@clearfea/spec";
