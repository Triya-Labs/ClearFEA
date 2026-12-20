// SPDX-License-Identifier: AGPL-3.0-or-later
// The Warnings before a run (SPEC 1.4, 10.5; M21.8, ADR-310): every Warning in words, with a way to
// the tree item it concerns, and one box to tick for all of them, without which the run does not
// start; the notes stop nothing. The run records the Warnings acknowledged. Before M21.8 the mesh's
// Warnings (M20.29, ADR-254) stopped nothing. A value a scale of the model kept as typed (M20.55,
// ADR-311 item 6) can be kept as typed from its line, which ends its Warning.
//
// Since M25.6 (ADR-348 item 6) they are asked for in one dialog at Run, the Run of the Solver panel,
// the ribbon or the command search, with the mesh gate's own acknowledgement among them (M20.35,
// M20.36); the Solver panel shows their count. What is asked and sent is unchanged: "Accept and run"
// gives the acknowledgements the boxes under Solver gave.

import { keptKeyOf } from "@clearfea/spec";
import { Play, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { Button, Dialog, DialogItem, Tick } from "../ui";
import "./solve.css";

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

/** The words of the button that opens the tree item a line concerns, as they stood under Solver before M25.6. */
export function openWords(warning: Pick<RunWarning, "item" | "object">): string {
  if (warning.item === "mesh") return "Open the mesh";
  if (warning.item === "supports") return "Open the supports";
  if (warning.item === "analysis") return "Open the analysis";
  return warning.object === undefined ? "Open it" : `Open ${warning.object}`;
}

/** True when the lines hold a Warning, which the run waits for until it is acknowledged. */
export function hasWarnings(lines: readonly RunWarning[]): boolean {
  return lines.some((line) => (line.severity ?? "warning") === "warning");
}

/** The lines that are notes (Info), which stop nothing and ask for no tick. */
export function noteLines(lines: readonly RunWarning[]): RunWarning[] {
  return lines.filter((line) => line.severity === "info");
}

/** The lines that are Warnings, which wait for the tick; the rest are notes. */
export function warningLines(lines: readonly RunWarning[]): RunWarning[] {
  return lines.filter((line) => (line.severity ?? "warning") === "warning");
}

/**
 * The box's words, as the boxes under Solver said them before M25.6: the mesh gate's own where it
 * is the only Warning, else the checks'.
 */
function tickWords(warnings: readonly RunWarning[]): string {
  if (warnings.length > 0 && warnings.every((line) => line.id.endsWith(MESH_GATE))) {
    return "I have read these warnings and run on this mesh anyway. The run records it.";
  }
  return warnings.length === 1
    ? "I have read this Warning and run anyway. The run records it."
    : "I have read these Warnings and run anyway. The run records them.";
}

/** The end of the id of the mesh gate's own line in the dialog: `${meshId}:gate`. */
export const MESH_GATE = ":gate";

/**
 * The dialog at Run (ADR-348 item 6, SPEC 13.8): each Warning's words with the way to what it
 * names, one box, and "Accept and run", which stays greyed until the box is ticked. Cancel, Esc and
 * a press beside it run nothing.
 */
export function RunDialog({
  warnings,
  onOpen,
  onKeep,
  onCancel,
  onAccept,
}: {
  /** The Warnings to accept, the mesh gate's among them. */
  warnings: readonly RunWarning[];
  /** Closes the dialog and opens a tree item. */
  onOpen: (item: string) => void;
  /** Keeps a value a scale kept as typed, by its record's key, which ends its Warning; absent where the setup cannot be changed. */
  onKeep?: ((key: string) => void) | undefined;
  onCancel: () => void;
  /** Runs with the Warnings accepted. */
  onAccept: () => void;
}) {
  const [read, setRead] = useState(false);
  const listId = useId();
  const one = warnings.length === 1;
  return (
    <Dialog
      title={one ? "Run with 1 warning" : `Run with ${warnings.length} warnings`}
      tone="warn"
      icon={<TriangleAlert size={18} />}
      note="The setup can be solved. These points are unusual and are recorded with the run."
      details={listId}
      onClose={onCancel}
      foot={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button kind="main" disabled={!read} icon={<Play size={14} aria-hidden="true" />} onClick={() => read && onAccept()}>
            Accept and run
          </Button>
        </>
      }
    >
      {/* The keys start on the Warnings, so that they are read before the tick (the second read of M25.6). */}
      <ul id={listId} className="solve-warnings" tabIndex={-1} data-autofocus="" aria-label={one ? "Read this Warning before the run:" : `Read these ${warnings.length} Warnings before the run:`}>
        {warnings.map((line) => {
          const kept = onKeep === undefined ? null : keptKeyOf(line.id);
          return (
            <li key={line.id}>
              <DialogItem>
                <div className="solve-warning">
                  <div className="solve-warning-text">
                    <p>{line.text}</p>
                    {line.object !== undefined && <p className="solve-warning-where">{line.object}</p>}
                  </div>
                  <div className="solve-warning-actions">
                    <Button kind="quiet" title={openWords(line)} aria-label={openWords(line).replace(/^Open/, "Go to")} onClick={() => onOpen(line.item)}>
                      Go to
                    </Button>
                    {kept !== null && (
                      <Button kind="quiet" onClick={() => onKeep?.(kept)}>
                        Keep as typed
                      </Button>
                    )}
                  </div>
                </div>
              </DialogItem>
            </li>
          );
        })}
      </ul>
      <Tick checked={read} onChange={(event) => setRead(event.target.checked)}>
        {tickWords(warnings)}
      </Tick>
    </Dialog>
  );
}
