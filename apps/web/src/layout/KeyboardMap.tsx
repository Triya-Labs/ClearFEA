// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyboard map (SPEC 13.10, 18.6; M19.12a, ADR-203): every key of the workbench, by section,
// drawn from the entries that carry the keys (commands/keymap.ts), over the workbench. The Tools
// tab's Keyboard map and the Help menu open it; Esc or Close shuts it.

import { Keyboard, X } from "lucide-react";
import { Fragment, useEffect, useId, useRef } from "react";
import { keyboardMap } from "../commands/keymap";
import { useMode } from "../commands/modes";

/** One key as a chip, its parts joined by a thin "+" ("Ctrl" + "F9"). */
function Key({ name }: { name: string }) {
  const parts = name.split("+");
  return (
    <kbd className="keymap-key">
      {parts.map((part, index) => (
        <Fragment key={part}>
          {index > 0 && <span className="keymap-plus">+</span>}
          <span>{part}</span>
        </Fragment>
      ))}
    </kbd>
  );
}

export function KeyboardMap({ onClose }: { onClose: () => void }) {
  const mode = useMode();
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    close.current?.focus();
  }, []);
  return (
    <div className="home-dialog-backdrop">
      <div
        className="pane home-dialog keymap"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={box}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="keymap-head">
          <h2 id={titleId} className="home-dialog-title keymap-title">
            <Keyboard size={18} aria-hidden="true" />
            Keyboard map
          </h2>
          <button ref={close} type="button" className="keymap-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <p className="keymap-note">
          While you type in a field, only the keys of the settings panel work.
          {mode === "simple" && " Simple mode leaves out the keys of Advanced commands."}
        </p>
        <div className="keymap-sections">
          {keyboardMap(mode).map((section) =>
            section.rows.length === 0 ? null : (
              <section key={section.name} className="keymap-section" aria-label={section.name}>
                <h3 className="keymap-section-title">{section.name}</h3>
                <table className="keymap-table">
                  <tbody>
                    {section.rows.map((row) => (
                      <tr key={row.id} data-key-entry={row.id}>
                        <td className="keymap-keys">
                          {row.keys.map((key, index) => (
                            <Fragment key={key}>
                              {index > 0 && <span className="keymap-or">or</span>}
                              <Key name={key} />
                            </Fragment>
                          ))}
                        </td>
                        <th scope="row" className="keymap-name">
                          {row.name}
                        </th>
                        <td className="keymap-does">{row.tooltip}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ),
          )}
        </div>
      </div>
    </div>
  );
}
