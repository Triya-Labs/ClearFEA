// SPDX-License-Identifier: AGPL-3.0-or-later
// The Model info panel (SPEC 13.3, Tools / Model; M19.12d, ADR-208): the open model's bodies and
// faces, the nodes and elements of the mesh runs use, the analysis type and the unit system
// (setup/modelInfo.ts), over the workbench as the keyboard map is. The Tools tab's Model info
// opens it; Esc or Close shuts it. It only reads, so it opens in an example too.

import { Info, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import type { ModelInfoRow } from "../setup/modelInfo";

export function ModelInfo({ rows, onClose }: { rows: readonly ModelInfoRow[]; onClose: () => void }) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
  }, []);
  return (
    <div className="home-dialog-backdrop">
      <div
        className="pane home-dialog keymap model-info"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="keymap-head">
          <h2 id={titleId} className="home-dialog-title keymap-title">
            <Info size={18} aria-hidden="true" />
            Model info
          </h2>
          <button ref={close} type="button" className="keymap-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <table className="keymap-table model-info-table">
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row" className="keymap-name">
                  {row.name}
                </th>
                <td className="model-info-value">
                  <span>{row.value}</span>
                  {row.note !== undefined && <span className="model-info-note">{row.note}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
