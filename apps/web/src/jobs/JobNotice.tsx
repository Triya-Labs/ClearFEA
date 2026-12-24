// SPDX-License-Identifier: AGPL-3.0-or-later
// What a panel says of the job it waits for, in one line with its Cancel (M24.36, ADR-404): a
// mesh, a preparation, a Re-import and a Re-detect. It says that the job waits while it waits and
// what it does only once a worker has it, so no panel says "Meshing" of a mesh in the queue. The
// note about a solver machine starting stays under it (M10.10).

import type { JobWait } from "@clearfea/spec";
import type { ReactNode } from "react";
import { heldProps, useHeld } from "../session/held";
import { Button, Notice } from "../ui";
import { MachineStartNote } from "./MachineStartNote";
import { jobPhase, waitingText } from "./waitWords";

export function JobNotice({
  wait,
  children,
  cancelLabel,
  cancelNote,
  asking = false,
  onCancel,
}: {
  /** How the job is getting on, as the API last answered. */
  wait: JobWait | null;
  /** What the job does once a worker has it: "Previewing the split…". */
  children: ReactNode;
  cancelLabel?: string;
  /** What cancelling does or counts, said on the button. */
  cancelNote?: string;
  /** True while the cancel is being asked for. */
  asking?: boolean;
  /** Cancels the job; absent where it cannot be cancelled from here. */
  onCancel?: () => void;
}) {
  const held = useHeld();
  const phase = jobPhase(wait);
  return (
    <>
      <Notice
        kind="info"
        action={
          onCancel !== undefined && (
            <Button kind="plain" onClick={onCancel} {...heldProps(held, asking || phase === "cancelling", cancelNote)}>
              {cancelLabel ?? "Cancel"}
            </Button>
          )
        }
      >
        {phase === "cancelling" ? "Cancelling: it stops within a few seconds…" : phase === "waiting" ? `${waitingText(wait)}.` : children}
      </Notice>
      <MachineStartNote wait={phase === "waiting" ? wait : null} />
    </>
  );
}
