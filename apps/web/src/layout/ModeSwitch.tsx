// SPDX-License-Identifier: AGPL-3.0-or-later
// The Simple/Advanced switch at the top of the settings panel (SPEC 13.1, 0.6; M19.2d, ADR-183).
// It sets the open simulation's own mode, which overrides the user's; "Use my default" clears it
// so the simulation follows the user's mode from the profile again. Either way nothing of the
// setup changes: the mode is kept on the simulation's record, outside its spec.

import type { InterfaceMode } from "@clearfea/spec";
import { useState } from "react";

const LABELS: Record<InterfaceMode, string> = { simple: "Simple", advanced: "Advanced" };

export function ModeSwitch({
  mode,
  own,
  user,
  problem,
  onChange,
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
          "Your default, from your profile."
        ) : (
          <>
            For this simulation only.{" "}
            <button type="button" className="link-button" disabled={busy} onClick={() => void change(null)}>
              Use my default ({LABELS[user]})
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
