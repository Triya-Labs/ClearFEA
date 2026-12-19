// SPDX-License-Identifier: AGPL-3.0-or-later
// A panel whose fields and buttons all change something, for an account held to reading (M22.2,
// ADR-339, ADR-323 reading 4): every one is greyed, and the reason, the words of the line under
// the title bar, is the tooltip. A link stays a link, so what the panel offers to read or
// download still opens. For any other account the panel is drawn as it is.

import type { ReactNode } from "react";
import { useHeld } from "./held";

export function HeldFields({ children }: { children: ReactNode }) {
  const held = useHeld();
  if (held === null) return children;
  return (
    <fieldset className="held-fields" disabled title={held} aria-label="Read only">
      {children}
    </fieldset>
  );
}
