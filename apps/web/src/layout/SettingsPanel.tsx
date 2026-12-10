// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";

/**
 * The settings of the item selected in the simulation tree, under the Simple/Advanced switch of
 * the open simulation (SPEC 13.1, M19.2d) when one is open.
 */
export function SettingsPanel({ modeSwitch, children }: { modeSwitch?: ReactNode; children?: ReactNode }) {
  return (
    <aside className="pane pane-settings" aria-label="Settings">
      {modeSwitch}
      {children}
    </aside>
  );
}
