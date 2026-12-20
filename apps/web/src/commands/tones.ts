// SPDX-License-Identifier: AGPL-3.0-or-later
// The two tones of the ribbon's icons (M25.3, ADR-348 item 4, ADR-360). A large icon is drawn in
// one tone, the accent's blue or the second tone's violet, with its closed shapes filled lightly
// in the same tone; a small icon in a row is drawn in the blue. Which command takes the violet is
// a choice of look only, read from the approved drawings (`docs/images/interface-polish/`): the
// commands they draw in violet are listed here, and on the tabs they do not draw about one
// command in three takes it, never two side by side in a group. An id is an entry's, or an
// entry's part as `entry:part`.

export const SECOND_TONE: ReadonlySet<string> = new Set([
  // Prepare / Geometry (no drawing; one in three).
  "geometry.check",
  "geometry.mass",
  "geometry.reimport",
  "geometry.imprint",
  "geometry.defeature",
  "geometry.preparations",
  "geometry.cadnames",
  // Prepare / Mesh, as drawn.
  "mesh.size.faces",
  "mesh.size.divisions",
  "mesh.size.gap",
  "mesh.sweepable",
  "mesh.quality.worst",
  "mesh.quality.repair",
  // Model (Loads as drawn; the other tabs one in three).
  "materials.library",
  "connections.redetect",
  "supports.displacement",
  "supports.elastic",
  "loads.pressure",
  "loads.bearing",
  "loads.pressure_formula",
  "loads.acceleration",
  "loads.convection",
  "loads.heat_flow",
  "loads.radiation",
  "analysis.settings",
  // Solve, as drawn.
  "solve.check",
  "solve.cancel",
  "solve.log",
  // Results, as drawn; Report one in three.
  "results.legend:log",
  "results.animate:stop",
  "results.safety",
  "results.xy",
  "results.iso",
  "results.export.vtk",
  "report.title",
  // Tools (no drawing; one in three).
  "tools.new",
  "tools.duplicate",
  "tools.section",
  "tools.keys",
]);

/** The tone of a command's large icon: the accent's, or the second tone's. */
export function toneOf(id: string): "accent" | "second" {
  return SECOND_TONE.has(id) ? "second" : "accent";
}
