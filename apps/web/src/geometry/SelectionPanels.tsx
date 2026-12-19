// SPDX-License-Identifier: AGPL-3.0-or-later
// The saved selections panels (SPEC 3.3, 3.1, 2.1, 13.3; M20.10d, ADR-231): the Saved selections
// node lists every saved selection with what it holds, its total area, length or volume and
// whether it was made by hand or came from the CAD file's NS_ names; one selection's panel renames
// it, takes the viewer's selection in place of what it holds, shows it in the viewer, says what is
// scoped by it and deletes it. Saved selection (N) saves what the viewer has selected; From CAD
// names adds the file's NS_ names that the setup has not yet.

import { cadName, type SavedSelection, type SimulationSpec, selectionNouns, selectionUsers, type Topology } from "@clearfea/spec";
import { Bookmark, BookmarkPlus, Eye, Tags } from "lucide-react";
import { Button, FloatingCard, Group, PaneFoot, PropertyRow, ReadRow, TextField } from "../ui";
import { PanelNotes } from "./parts";
import { deleteSelection, type ItemStatus, updateSelection } from "../setup/spec";
import { type SizeUnits, useSizeUnits } from "../units/sizes";
import { type SelectionSize, selectionSize, tagList } from "./selections";

/** What a saved selection is called by where it came from (SPEC 3.3: "Type statistic Manual/Imported"). */
export const ORIGIN_NAMES: Readonly<Record<SavedSelection["origin"], string>> = { manual: "Manual", imported: "Imported" };

/** What a selection holds, in words: "3 faces", "1 body". */
export function heldText(selection: Pick<SavedSelection, "entity">, count: number): string {
  const noun = selectionNouns[selection.entity];
  return `${count} ${count === 1 ? noun.one : noun.many}`;
}

/** The total size in the project's units, or a dash when there is none. */
export function sizeText(size: SelectionSize, units: SizeUnits): string {
  if (size.total === null) return "–";
  return size.kind === "area" ? units.area(size.total) : size.kind === "length" ? units.length(size.total) : units.volume(size.total);
}

/** What the CAD file's NS_ names give, for From CAD names. */
export function cadNamesText(topology: Pick<Topology, "namedSelections">, spec: SimulationSpec): string {
  const named = topology.namedSelections;
  if (named === undefined) {
    return "This geometry was imported before NS_ names were read. Upload the STEP file again to read them.";
  }
  if (named.length === 0) return "The CAD file names no body or face NS_<name>, so it gives no saved selection.";
  const have = new Set((spec.selections ?? []).filter((s) => s.origin === "imported").map((s) => `${s.entity}:${s.name}`));
  const left = named.filter((n) => !have.has(`${n.entity}:${cadName(n.name)}`)).length;
  const names = `The CAD file names ${named.length === 1 ? "one selection" : `${named.length} selections`} with NS_`;
  return left === 0 ? `${names}; each is a saved selection already.` : `${names}; ${left === named.length ? "none is" : `${left} ${left === 1 ? "is" : "are"} not`} a saved selection yet.`;
}

export function SavedSelectionsPanel({
  spec,
  topology,
  status,
  toSave,
  onSave,
  onFromCad,
  onOpen,
}: {
  spec: SimulationSpec;
  topology: Topology;
  status: ItemStatus | undefined;
  /** What Save would save: the viewer's selection, or null when nothing a selection can hold is selected. */
  toSave: { entity: SavedSelection["entity"]; tags: readonly number[] } | null;
  onSave: () => void;
  onFromCad: () => void;
  onOpen: (id: string) => void;
}) {
  const units = useSizeUnits();
  const selections = spec.selections ?? [];
  const named = topology.namedSelections ?? [];
  const have = new Set(selections.filter((s) => s.origin === "imported").map((s) => `${s.entity}:${s.name}`));
  const fromCad = named.some((n) => !have.has(`${n.entity}:${cadName(n.name)}`));
  return (
    <FloatingCard
      className="prepare-card"
      title="Saved selections"
      icon={<Bookmark size={16} />}
      help="selections"
      hint={
        <>
          A saved selection names a set of faces, edges or bodies. Pick it as the scope of a support, a load or a local mesh size,
          and they follow it: change what it holds and they change with it. The mesh's Quality tab saves elements of a mesh the same
          way, to show them again.
        </>
      }
      foot={
        <PaneFoot>
          <Button
            disabled={!fromCad}
            onClick={onFromCad}
            title="A saved selection of each body and face the CAD file names NS_<name>"
            icon={<Tags size={14} aria-hidden="true" />}
          >
            From CAD names
          </Button>
          <Button
            kind="main"
            disabled={toSave === null}
            onClick={onSave}
            aria-keyshortcuts="N"
            title="Save what is selected in the viewer (N)"
            icon={<BookmarkPlus size={14} aria-hidden="true" />}
          >
            {toSave === null ? "Save the selection" : `Save the ${heldText(toSave, toSave.tags.length)} selected`}
          </Button>
        </PaneFoot>
      }
    >
      <PanelNotes status={status} />
      <Group
        title="Selections"
        count={selections.length}
        hint={selections.length === 0 ? "No saved selections yet. Select faces, edges or bodies in the viewer, then save them." : undefined}
      >
        {selections.length === 0 ? (
          <ReadRow name="Saved selections" muted>
            None yet
          </ReadRow>
        ) : (
          <div className="prepare-table">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Holds</th>
                  <th scope="col" className="ui-table-number">
                    Area, length or volume
                  </th>
                  <th scope="col">Type</th>
                </tr>
              </thead>
              <tbody>
                {selections.map((selection) => {
                  const size = selectionSize(selection, topology);
                  return (
                    <tr key={selection.id}>
                      <th scope="row">
                        <Button kind="quiet" onClick={() => onOpen(selection.id)}>
                          {selection.name}
                        </Button>
                      </th>
                      <td>{heldText(selection, size.count)}</td>
                      <td className="ui-table-number">{sizeText(size, units)}</td>
                      <td>{ORIGIN_NAMES[selection.origin]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ReadRow name="CAD names" hint={cadNamesText(topology, spec)} muted={!fromCad}>
          {named.length === 0 ? "None" : fromCad ? `${named.length} in the file, not all saved` : `${named.length} in the file, all saved`}
        </ReadRow>
      </Group>
    </FloatingCard>
  );
}

export function SavedSelectionPanel({
  spec,
  selection,
  topology,
  status,
  picked,
  onChange,
  onShow,
  onOpen,
  meshName = null,
}: {
  spec: SimulationSpec;
  selection: SavedSelection;
  topology: Topology;
  status: ItemStatus | undefined;
  /** The viewer's selection of what this selection holds. */
  picked: ReadonlySet<number>;
  onChange: (spec: SimulationSpec) => void;
  /** Selects what it holds in the viewer. */
  onShow: () => void;
  onOpen: (id: string) => void;
  /** For a selection of elements (M20.9c): the name of its mesh, or null once the simulation's meshes no longer include it. */
  meshName?: string | null;
}) {
  const units = useSizeUnits();
  const elements = selection.entity === "elements";
  const noun = selectionNouns[selection.entity];
  const size = selectionSize(selection, topology);
  const users = selectionUsers(spec, selection.id);
  const chosen = [...picked].sort((a, b) => a - b);
  const same = chosen.length === selection.tags.length && chosen.every((tag) => selection.tags.includes(tag));
  const set = (changes: Partial<SavedSelection>) => onChange(updateSelection(spec, { ...selection, ...changes }));
  return (
    <FloatingCard
      className="prepare-card"
      title={selection.name}
      label="Saved selection"
      tag="Saved selection"
      icon={<Bookmark size={16} />}
      names="wrap"
      foot={
        <PaneFoot>
          <Button danger onClick={() => onChange(deleteSelection(spec, selection.id))}>
            Delete saved selection
          </Button>
          <Button
            disabled={selection.tags.length === 0 || (elements && meshName === null)}
            onClick={onShow}
            icon={<Eye size={14} aria-hidden="true" />}
          >
            Show in the viewer
          </Button>
        </PaneFoot>
      }
    >
      <PanelNotes status={status} />
      <Group title="Definition">
        <TextField help="selections" label="Name" rename value={selection.name} onChange={(name) => set({ name })} />
        <ReadRow
          name="Type"
          hint={
            selection.origin === "imported"
              ? `Made from the name NS_${selection.name} in the CAD file. Changing it here changes this setup only.`
              : undefined
          }
        >
          {ORIGIN_NAMES[selection.origin]}
        </ReadRow>
      </Group>
      <section className="prepare-contents" aria-label="What it holds">
        <Group title="Scope">
          <PropertyRow
            name="Holds"
            hint={
              selection.tags.length === 0 ? (
                elements ? (
                  "None."
                ) : (
                  `None yet. Click ${noun.many} in the viewer, then use them here.`
                )
              ) : elements ? (
                <>
                  Elements of one mesh, by their numbers in it, made from the mesh's Quality tab. They scope nothing. A mesh made again
                  has elements of its own: make the selection again from it.
                </>
              ) : undefined
            }
            under={
              elements ? undefined : (
                <div className="ui-row-under">
                  <Button kind="quiet" disabled={chosen.length === 0 || same} onClick={() => set({ tags: chosen })}>
                    {chosen.length < 2 ? `Use the selected ${noun.one}` : `Use the ${chosen.length} selected ${noun.many}`}
                  </Button>
                </div>
              )
            }
          >
            <span className="ui-row-text ui-row-wrap">
              <span className="ui-figures">{heldText(selection, size.count)}</span>
              {selection.tags.length > 0 && (
                <span className="ui-row-muted ui-figures">
                  {" · "}
                  {noun.label} {tagList(elements ? selection.tags.map((e) => e + 1) : selection.tags)}
                </span>
              )}
            </span>
          </PropertyRow>
          {elements ? (
            <ReadRow name="Mesh">{meshName ?? "Not a mesh of this simulation now"}</ReadRow>
          ) : (
            <ReadRow name={size.kind === "area" ? "Area" : size.kind === "length" ? "Length" : "Volume"} figures>
              {sizeText(size, units)}
            </ReadRow>
          )}
          {users.length > 0 ? (
            <PropertyRow name="Scopes" hint={`Deleting it leaves them on the ${noun.many} they hold now.`}>
              <span className="prepare-actions">
                {users.map((user) => (
                  <Button key={user.id} kind="quiet" onClick={() => onOpen(user.id)}>
                    {user.name}
                  </Button>
                ))}
              </span>
            </PropertyRow>
          ) : elements ? null : (
            <ReadRow name="Scopes" muted hint="Nothing is scoped by it yet: pick it as the scope of a support, a load or a local mesh size.">
              Nothing yet
            </ReadRow>
          )}
        </Group>
      </section>
    </FloatingCard>
  );
}
