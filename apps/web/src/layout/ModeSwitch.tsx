// SPDX-License-Identifier: AGPL-3.0-or-later
// The Simple/Advanced switch at the top of the settings panel (SPEC 13.1, 0.6; M19.2d, ADR-183).
// It sets the open simulation's own mode, which overrides the user's; "Use my default" clears it
// so the simulation follows the user's mode from the profile again. Either way nothing of the
// setup changes: the mode is kept on the simulation's record, outside its spec. In an example
// opened read-only (M19.7b) the choice is kept in the page alone, and the switch says so.

import type { InterfaceMode } from "@clearfea/spec";
import { useState } from "react";

const LABELS: Record<InterfaceMode, string> = { simple: "Simple", advanced: "Advanced" };

export function ModeSwitch({
  mode,
  own,
  user,
  problem,
  onChange,
  pageOnly = false,
}: {
  /** The mode the workbench is drawn in now. */
  mode: InterfaceMode;
  /** The simulation's own mode, or null when it follows the user's. */
  own: InterfaceMode | null;
  /** The user's own mode, from the profile. */
  user: InterfaceMode;
  /** Why the last change was not saved, if it was not. */
  problem?: string;
  /** Sets the simulation's own mode, or clears it with null. */
  onChange: (own: InterfaceMode | null) => Promise<void>;
  /** Whether the choice is kept in the page alone, as in an example opened read-only. */
  pageOnly?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const change = async (next: InterfaceMode | null) => {
    setBusy(true);
    try {
      await onChange(next);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mode-switch">
      <fieldset className="mode-switch-buttons" disabled={busy}>
        <legend className="visually-hidden">Interface mode</legend>
        {(["simple", "advanced"] as const).map((option) => (
          <label
            key={option}
            className="mode-switch-button"
            title={
              option === "simple"
                ? "Show the essential commands and settings for this simulation"
                : "Show every command and setting for this simulation"
            }
          >
            <input
              type="radio"
              name="interface-mode-switch"
              value={option}
              checked={mode === option}
              onChange={() => {
                if (option !== mode) void change(option);
              }}
            />
            {LABELS[option]}
          </label>
        ))}
      </fieldset>
      <p className="field-hint mode-switch-hint">
        {own === null ? (
          pageOnly ? (
            "The default. A choice here is kept on this page only."
          ) : (
            "Your default, from your profile."
          )
        ) : (
          <>
            {pageOnly ? "On this page only." : "For this simulation only."}{" "}
            <button type="button" className="link-button" disabled={busy} onClick={() => void change(null)}>
              {pageOnly ? `Use the default (${LABELS[user]})` : `Use my default (${LABELS[user]})`}
            </button>
          </>
        )}
      </p>
      {problem && (
        <p className="form-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
