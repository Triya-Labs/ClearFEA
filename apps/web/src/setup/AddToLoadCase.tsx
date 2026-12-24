// SPDX-License-Identifier: AGPL-3.0-or-later
// The way out of "is in no load case" (M22.35, ADR-419): a button for each load case that puts the
// loads into it, drawn where the error is, in the load's own panel and in the load cases' panel.

import type { SimulationSpec } from "@clearfea/spec";
import { Plus } from "lucide-react";
import { Button } from "../ui";
import { looseLoads, putInLoadCase } from "./spec";

export function AddToLoadCase({
  spec,
  load,
  onChange,
}: {
  spec: SimulationSpec;
  /** The one load to put in; every load in no load case without it. */
  load?: string;
  onChange: (spec: SimulationSpec) => void;
}) {
  const loose = looseLoads(spec).filter((l) => load === undefined || l.id === load);
  // Another analysis solves every load together, so a load in no load case is no error there.
  if (loose.length === 0 || spec.analysis !== "linear_static") return null;
  return (
    <div className="model-actions model-add-to">
      {(spec.loadCases ?? []).map((c) => (
        <Button
          key={c.id}
          kind="quiet"
          icon={<Plus size={14} aria-hidden="true" />}
          onClick={(event) => {
            // The buttons go with the error: the keys stay in the settings panel, where Enter saves.
            event.currentTarget.closest<HTMLElement>(".pane-settings")?.focus({ preventScroll: true });
            const loads = loose.map((l) => l.id);
            onChange(putInLoadCase(spec, c.id, loads));
          }}
        >
          {loose.length === 1 ? `Add to ${c.name}` : `Add all ${loose.length} to ${c.name}`}
        </Button>
      ))}
    </div>
  );
}
