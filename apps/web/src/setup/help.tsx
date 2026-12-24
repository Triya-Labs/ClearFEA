// SPDX-License-Identifier: AGPL-3.0-or-later
// The help link of every field of a settings panel (SPEC 13.7; M19.12b, ADR-204): an icon at the
// end of the field's label line that opens the documentation at the heading about it, on the docs
// page this server serves (M24.29, ADR-391). The places are this one table, so a rewrite of the
// guide moves a link by changing a line here; a test holds each to a heading of docs/USER_GUIDE.md.

import { CircleHelp } from "lucide-react";
import type { ReactNode } from "react";
import { docsPath } from "../docs/address";

/** What a field is about, and the chapter of the documentation, with its heading, that says it. */
export const HELP_TOPICS = {
  analysis: "analysis-types#analysis-type",
  material: "materials",
  bodies: "geometry#bodies",
  support: "supports",
  load: "loads",
  scope: "selection-and-view#selection-filter",
  suppressed: "loads#suppressed-items-and-worksheets",
  loadCases: "loads#load-cases-and-combinations",
  coordinates: "geometry#coordinate-systems",
  selections: "geometry#saved-selections",
  prepare: "preparations",
  share: "preparations#share-topology",
  defeature: "preparations#defeature",
  mesh: "mesh",
  meshSettings: "mesh#mesh-settings",
  meshSize: "mesh#local-sizes",
  meshMethod: "mesh#mesh-method",
  meshQuality: "mesh#mesh-quality",
  meshExport: "mesh#mesh-export",
  solver: "solve",
  outputs: "analysis-types#output-requests",
  estimate: "solve#the-estimate-card",
  report: "report",
  linearisation: "results#stress-linearisation",
  thermal: "analysis-types#steady-state-thermal",
  thermalStress: "analysis-types#thermal-stress",
  modal: "analysis-types#modal",
  bonds: "connections",
  units: "units",
} as const;

export type HelpTopic = keyof typeof HELP_TOPICS;

/** The address of a topic's heading on the docs page. */
export function helpUrl(topic: HelpTopic): string {
  return docsPath(HELP_TOPICS[topic]);
}

/**
 * The help icon of one field, named after the field for a screen reader. The name is the link's
 * own hidden text, not an `aria-label`, so the link is not a second label of its field.
 */
export function HelpLink({ topic, label }: { topic: HelpTopic; label: string }) {
  return (
    <a
      className="help-link"
      href={helpUrl(topic)}
      target="_blank"
      rel="noreferrer"
      title={`Help on ${label}: opens the documentation`}
      data-help={topic}
    >
      <CircleHelp size={14} aria-hidden="true" />
      <span className="visually-hidden">Help on {label}</span>
    </a>
  );
}

/** A field, or a group of choices, with its help link at the end of its label line. */
export function WithHelp({ topic, label, children }: { topic: HelpTopic; label: string; children: ReactNode }) {
  return (
    <div className="field-help">
      {children}
      <HelpLink topic={topic} label={label} />
    </div>
  );
}
