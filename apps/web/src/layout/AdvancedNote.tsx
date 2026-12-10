// SPDX-License-Identifier: AGPL-3.0-or-later
// In Simple mode, the line at the top of an item's settings that says which of its L2 or L3
// settings are not their defaults (SPEC 0.6, M19.2d, ADR-183): Simple mode hides the controls,
// never what they are set to.

import { SlidersHorizontal } from "lucide-react";

export function AdvancedNote({ changes }: { changes: readonly string[] }) {
  return (
    <p className="advanced-note" role="note" aria-label="Advanced settings changed">
      <SlidersHorizontal size={14} aria-hidden="true" />
      <span>
        <strong>Advanced settings changed.</strong> {changes.join(" ")} Switch to Advanced to see or change them.
      </span>
    </p>
  );
}
