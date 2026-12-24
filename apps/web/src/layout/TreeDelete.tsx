// SPDX-License-Identifier: AGPL-3.0-or-later
// Deleting from the tree (M22.18, ADR-397): what a right click on a row offers (treeMenu.ts), and
// the question before something that cannot be made again as it was. An item of the setup goes at
// once, as its panel's Delete takes it out. A generated mesh and a run ask first, in a dialog
// that says what goes and what stays, and that keeps the server's words when it refuses. Suppress
// body (M22.36) asks nothing: it opens its step's panel, which shows the change before it is applied.

import type { MeshView, RunView, SimulationSpec } from "@clearfea/spec";
import { EyeOff, Trash2 } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { runName } from "../setup/RunsPanel";
import { deleteNamedMesh } from "../setup/spec";
import { Button, type ContextMenuItem, Dialog, Notice } from "../ui";
import { type TreeAction, type TreeDeletion, treeCommands } from "./treeMenu";

type Asked = Exclude<TreeDeletion, { kind: "setup" }>;

/** The words of the question before a deletion that cannot be undone. */
export function questionOf(asked: Asked, runs: readonly RunView[]): { title: string; note: string; lines: string[]; button: string } {
  if (asked.kind === "run") {
    return {
      title: `Delete ${runName(asked.run)}?`,
      note: "Its results, its files and its report are deleted. This cannot be undone.",
      lines: [
        "A link that shares the run stops working.",
        "The setup and its meshes stay, and so do the other runs, with their numbers.",
        "The solver time the run used stays counted.",
      ],
      button: "Delete run",
    };
  }
  const { named, mesh, settings } = asked;
  const made = mesh?.status === "failed" || mesh?.status === "cancelled" ? mesh.status : "generated";
  const solved = mesh === null ? 0 : runs.filter((run) => run.meshId === mesh.id).length;
  return {
    title: settings ? `Delete ${named.name} and its settings?` : `Delete the ${made} mesh of ${named.name}?`,
    note: settings
      ? "The mesh, its sizes and its methods are deleted. This cannot be undone."
      : "Its settings stay, so it can be generated again. This cannot be undone.",
    lines: [
      ...(solved === 0 ? [] : [`${solved === 1 ? "The run" : `The ${solved} runs`} solved on it ${solved === 1 ? "keeps its" : "keep their"} results.`]),
      ...(made === "failed" ? [] : ["The solver time the mesh used stays counted."]),
    ],
    button: "Delete mesh",
  };
}

/**
 * What the tree's rows offer on a right click, and the dialog that asks. `onSetup` changes the
 * setup and stores it, with an Undo where the user was not asked first; `onRun` and `onMesh` delete at the server and give why it refused, or null.
 */
export function useTreeDelete({
  spec,
  runs,
  meshes,
  requesting,
  held,
  onReadOnly,
  onSetup,
  onMesh,
  onRun,
  onSuppress,
}: {
  spec: SimulationSpec | null;
  runs: readonly RunView[];
  meshes: ReadonlyMap<string, MeshView>;
  requesting: string | null;
  held: string | null;
  /** On an example, which is not changed: says so in place of deleting. */
  onReadOnly: (() => void) | null;
  onSetup: (without: (spec: SimulationSpec) => SimulationSpec, undoes: boolean) => void;
  onMesh: (meshId: string) => Promise<string | null>;
  onRun: (runId: string) => Promise<string | null>;
  /** Opens the Suppress body step on a body. */
  onSuppress: (body: number) => void;
}): {
  itemsOf: (id: string) => ContextMenuItem[];
  /** Deletes, asking first where it cannot be undone. */
  remove: (deletion: TreeDeletion) => void;
  dialog: ReactNode;
} {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The setup is changed after the server has answered, by when it may be another draft.
  const change = useRef(onSetup);
  change.current = onSetup;

  const withoutMesh = (id: string) => (was: SimulationSpec) => deleteNamedMesh(was, id);

  function remove(deletion: TreeDeletion) {
    if (onReadOnly !== null) return onReadOnly();
    if (deletion.kind === "setup") return change.current(deletion.without, true);
    // Settings from which nothing was generated go as any item of the setup does.
    if (deletion.kind === "mesh" && deletion.mesh === null) return change.current(withoutMesh(deletion.named.id), true);
    setProblem(null);
    setAsked(deletion);
  }

  async function confirm(deletion: Asked) {
    if (working) return;
    setWorking(true);
    setProblem(null);
    const refused = await (deletion.kind === "run" ? onRun(deletion.run.id) : onMesh(deletion.named.id));
    setWorking(false);
    if (refused !== null) return setProblem(refused);
    setAsked(null);
    if (deletion.kind === "mesh" && deletion.settings) change.current(withoutMesh(deletion.named.id), false);
  }

  const start = (action: TreeAction) => {
    if (action.kind !== "suppress") return remove(action);
    if (onReadOnly !== null) return onReadOnly();
    onSuppress(action.body);
  };
  const itemsOf = (id: string): ContextMenuItem[] =>
    treeCommands(id, { spec, runs, meshes, requesting, held }).map(({ label, reason, action }) => {
      const suppresses = action.kind === "suppress";
      return {
        label,
        reason,
        danger: !suppresses,
        icon: suppresses ? <EyeOff size={14} aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />,
        onSelect: () => start(action),
      };
    });

  const question = asked === null ? null : questionOf(asked, runs);
  const close = () => {
    if (!working) setAsked(null);
  };
  return {
    itemsOf,
    remove,
    dialog: asked !== null && question !== null && (
      <Dialog
        title={question.title}
        tone="error"
        icon={<Trash2 size={18} />}
        note={question.note}
        onClose={close}
        foot={
          <>
            <Button data-autofocus="" onClick={close}>
              Cancel
            </Button>
            {/* Not disabled while it works, which would take the keys out of the dialog. */}
            <Button danger aria-disabled={working || undefined} icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => void confirm(asked)}>
              {working ? "Deleting…" : question.button}
            </Button>
          </>
        }
      >
        {question.lines.length > 0 && (
          <ul className="ui-dialog-list">
            {question.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {problem !== null && <Notice kind="error">{problem}</Notice>}
      </Dialog>
    ),
  };
}
