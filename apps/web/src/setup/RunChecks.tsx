// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warnings and notes above the Run button (SPEC 1.4, 10.5; M21.8, ADR-310): every Warning in
// words, with what the user can do and a way to the tree item it concerns, and one box to tick for
// all of them, without which the run does not start; the notes stop nothing. The run records the
// Warnings acknowledged. Before M21.8 the mesh's Warnings (M20.29, ADR-254) stopped nothing.
// A value a scale of the model kept as typed (M20.55, ADR-311 item 6) can be kept as typed from its
// line, which ends its Warning.

import { keptKeyOf } from "@clearfea/spec";

/** A Warning or note about the next run, with the tree item it concerns and that item's name. */
export interface RunWarning {
  id: string;
  text: string;
  item: string;
  /** Warning unless it says otherwise: a note (Info) stops nothing and asks for no tick. */
  severity?: "warning" | "info";
  /** The tree item's name, for the button that opens it. */
  object?: string;
}

/** The words of the button that opens the tree item a line concerns. */
function openWords(warning: RunWarning): string {
  if (warning.item === "mesh") return "Open the mesh";
  if (warning.item === "supports") return "Open the supports";
  if (warning.item === "analysis") return "Open the analysis";
  return warning.object === undefined ? "Open it" : `Open ${warning.object}`;
}

function Lines({
  lines,
  onOpen,
  onKeep,
}: {
  lines: readonly RunWarning[];
  onOpen: (item: string) => void;
  onKeep?: ((key: string) => void) | undefined;
}) {
  return (
    <ul className="setup-notes setup-notes-incomplete">
      {lines.map((line) => {
        const kept = onKeep === undefined ? null : keptKeyOf(line.id);
        return (
          <li key={line.id}>
            {line.text}{" "}
            <button type="button" className="link-button" onClick={() => onOpen(line.item)}>
              {openWords(line)}
            </button>
            {kept !== null && (
              <>
                {" "}
                <button type="button" className="link-button" onClick={() => onKeep?.(kept)}>
                  Keep as typed
                </button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** True when the lines hold a Warning, which the run waits for until it is acknowledged. */
export function hasWarnings(lines: readonly RunWarning[]): boolean {
  return lines.some((line) => (line.severity ?? "warning") === "warning");
}

export function RunChecks({
  lines,
  acknowledged,
  onAcknowledge,
  onOpen,
  onKeep,
}: {
  lines: readonly RunWarning[];
  /** True once the box is ticked for the Warnings as they are now. */
  acknowledged: boolean;
  onAcknowledge: (yes: boolean) => void;
  onOpen: (item: string) => void;
  /** Keeps a value a scale kept as typed, by its record's key, which ends its Warning; absent where the setup cannot be changed. */
  onKeep?: ((key: string) => void) | undefined;
}) {
  const warnings = lines.filter((line) => (line.severity ?? "warning") === "warning");
  const notes = lines.filter((line) => line.severity === "info");
  const one = warnings.length === 1;
  return (
    <>
      {warnings.length > 0 && (
        <section className="run-warnings" aria-label="Warnings">
          <p className="field-hint">{one ? "Read this Warning before the run:" : `Read these ${warnings.length} Warnings before the run:`}</p>
          <Lines lines={warnings} onOpen={onOpen} onKeep={onKeep} />
          <label className="checkbox">
            <input type="checkbox" checked={acknowledged} onChange={(e) => onAcknowledge(e.target.checked)} />
            {one
              ? "I have read this Warning and run anyway. The run records it."
              : "I have read these Warnings and run anyway. The run records them."}
          </label>
        </section>
      )}
      {notes.length > 0 && (
        <section className="run-notes" aria-label="Notes before the run">
          <p className="field-hint">{notes.length === 1 ? "A note before the run, which stops nothing:" : "Notes before the run, which stop nothing:"}</p>
          <Lines lines={notes} onOpen={onOpen} />
        </section>
      )}
    </>
  );
}
