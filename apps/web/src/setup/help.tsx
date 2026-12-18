// SPDX-License-Identifier: AGPL-3.0-or-later
// The help link of every field of a settings panel (SPEC 13.7; M19.12b, ADR-204): an icon at the
// end of the field's label line that opens the user guide at the heading about it. The headings
// are this one table, so the guide's rewrite (M19.14b) moves a link by changing a line here; a
// test holds every anchor to a heading of docs/USER_GUIDE.md.

import { CircleHelp } from "lucide-react";
import type { ReactNode } from "react";
import { USER_GUIDE_URL } from "../landing/content";

/** What a field is about, and the heading of the user guide that says it (GitHub's anchor). */
export const HELP_TOPICS = {
  analysis: "analysis-type",
  material: "materials",
  bodies: "bodies",
  support: "supports",
  load: "loads",
  scope: "9-model-supports-and-loads",
  suppressed: "suppressing-and-the-worksheets",
  loadCases: "load-cases-and-combinations",
  coordinates: "coordinate-systems",
  selections: "saved-selections",
  prepare: "split-imprint-and-suppress",
  share: "share-topology",
  defeature: "defeature-merge-faces-and-collapse-edges",
  mesh: "7-prepare-mesh",
  meshSettings: "mesh-settings",
  meshSize: "mesh-sizes",
  meshMethod: "mesh-method",
  meshQuality: "mesh-quality",
  meshExport: "mesh-export",
  solver: "11-solve",
  outputs: "output-requests",
  estimate: "the-estimate-card",
  report: "13-report",
  thermal: "steady-state-thermal",
  thermalStress: "thermal-stress",
  modal: "modal",
  bonds: "10-model-connections",
  units: "15-units",
} as const;

export type HelpTopic = keyof typeof HELP_TOPICS;

/** The guide's address at the heading of a topic. */
export function helpUrl(topic: HelpTopic): string {
  return `${USER_GUIDE_URL}#${HELP_TOPICS[topic]}`;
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
      title={`Help on ${label}: opens the user guide`}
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
