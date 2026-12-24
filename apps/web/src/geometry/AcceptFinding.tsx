// SPDX-License-Identifier: AGPL-3.0-or-later
// The question before a simulation is set up on a part that intersects itself (SPEC 3.2, M22.38,
// ADR-423): each place the geometry check found, with the way to it, what can go wrong there, one
// box to tick, and the person's own word to go on. Start setup and Create simulation ask it, each
// time: nothing of the answer is stored, and the part's check says the same as before.

import { TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { Button, Dialog, DialogItem, Tick } from "../ui";
import { useSizeUnits } from "../units/sizes";
import { type AskedFinding, showable, type Target } from "./check";
import "./prepare.css";

/** The most places the dialog lists; Check geometry lists them all. */
const LISTED = 4;

export function AcceptFindingDialog({
  findings,
  onShow,
  onCancel,
  onAccept,
}: {
  findings: readonly AskedFinding[];
  /** Closes the dialog and shows a finding on the model; absent where the viewer draws another model. */
  onShow?: ((target: Target) => void) | undefined;
  onCancel: () => void;
  onAccept: () => void;
}) {
  const [read, setRead] = useState(false);
  const units = useSizeUnits();
  const listId = useId();
  const listed = findings.slice(0, LISTED);
  const more = findings.length - listed.length;
  return (
    <Dialog
      title="This part intersects itself"
      tone="warn"
      icon={<TriangleAlert size={18} />}
      note="You can set up a simulation on it all the same, at your own risk. Read this first."
      details={listId}
      onClose={onCancel}
      foot={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button kind="main" disabled={!read} onClick={() => read && onAccept()}>
            Go on with this part
          </Button>
        </>
      }
    >
      {/* The keys start on the findings, so that they are read before the tick, as at Run. */}
      <ul id={listId} className="accept-findings" tabIndex={-1} data-autofocus="" aria-label="What the geometry check found:">
        {listed.map((finding, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: findings have no id; their order is the report's.
          <li key={i}>
            <DialogItem>
              <div className="accept-finding">
                <div>
                  <p>{finding.text}</p>
                  {finding.target.point !== undefined && <p className="prepare-list-muted">At {units.point(finding.target.point)}</p>}
                </div>
                {onShow !== undefined && showable(finding.target) && (
                  <Button kind="quiet" onClick={() => onShow(finding.target)}>
                    Show
                  </Button>
                )}
              </div>
            </DialogItem>
          </li>
        ))}
        {more > 0 && (
          <li className="prepare-list-muted">
            And {more} more, which Check geometry lists.
          </li>
        )}
      </ul>
      <p className="accept-risk">
        If the mesh is made, look at it there before you use a result: the stresses at such a place and close to it can be wrong. Faces or
        edges that touch there are not joined in the mesh and carry no load across. Where the part should be one piece there, its
        displacements and stresses can be wrong everywhere, and neither the mesh's quality nor its volume shows it. To be rid of the fault,
        repair the body in your CAD system and upload the file again, or try Heal under Check geometry.
      </p>
      <Tick checked={read} onChange={(event) => setRead(event.target.checked)}>
        I have read this and want to go on with the part as it is
      </Tick>
    </Dialog>
  );
}
