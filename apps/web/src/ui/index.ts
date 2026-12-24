// SPDX-License-Identifier: AGPL-3.0-or-later
// The shared controls (M25.2, ADR-348 items 1 and 2; SPEC 13.7, 13.11). Every panel, dialog and
// floating list of the workbench is drawn from what this file names, with the spacing, type sizes
// and colours of ./ui.css (the `--ui-` tokens, both themes). A task that lacks a control adds it
// here, in the same pull request, and names it there; no panel styles a control of its own.
//
// How a panel is put together:
//
//   <FloatingCard title="Pull" tag="Force" foot={<PaneFoot note="Saved"><Button kind="main">…</Button></PaneFoot>}>
//     <Group title="Definition">
//       <TextField label="Name" … />
//       <QuantityField label="X component" kind="force" hint="…" help="load" … />
//     </Group>
//     <Group title="Advanced" defaultOpen={false}>…</Group>
//   </FloatingCard>
//
// - A property is one row: `PropertyRow`, or one of the fields, which draw their own row. A
//   field's sentence given as `hint` is behind
//   the row's ? mark, word for word, with the manual link of its `help` topic. A text that belongs
//   to a group or to the whole panel is the `hint` of the `Group` or of the `FloatingCard`.
// - A value that is only read is `<ReadRow name="Type">Force</ReadRow>`, and several of them
//   with numbers are a `ValueTable`. A run's answers are `Tile`s, two to a row in `Tiles` (M25.7a).
// - A row is marked only when its value fails a check: `state` and a short `reason`. What a
//   panel has to say that is no row's (a Warning of the mesh, a job at work) is a `Notice`: one
//   line, with the way to the detail as its `action`.
// - A panel has one `main` button, in its `PaneFoot`; other actions are `plain`, and a small
//   action inside a row is `quiet`.
// - A question before the work goes on is a `Dialog`; a note beside a control is a `Popover`; what
//   a right click offers is a `ContextMenu` (M22.18).
// - Several things ticked from a list, such as a model's bodies, are a `TickList`: a long one has
//   All and None and scrolls in its own box (M22.36).
// - A list too long to open and read is a `SearchList`, always open under its search; files dropped
//   anywhere on a page are taken by a `FileDrop` (M22.24).
//
// ./Gallery.tsx draws every control once, and test/ui.test.tsx holds each to its keys and names.

export {
  Button,
  type ButtonKind,
  Choices,
  type CodeLine,
  CodeLines,
  FileButton,
  FloatingCard,
  Group,
  HelpMark,
  Notice,
  type NoticeKind,
  PaneFoot,
  PropertyRow,
  ReadRow,
  type RowState,
  RowText,
  Tick,
  Tile,
  Tiles,
  type ValueColumn,
  ValueTable,
} from "./controls";
export { ContextMenu, type ContextMenuItem, contextMenuPlace } from "./ContextMenu";
export { Dialog, DialogItem } from "./Dialog";
export {
  AxesField,
  BodiesField,
  FacesField,
  FormulaField,
  NumberField,
  QuantityField,
  type Scoping,
  SelectField,
  SliderField,
  type SelectOption,
  scopingOf,
  TagsField,
  TextField,
  TickField,
  UnitField,
} from "./fields";
export { FileDrop, FileDropNote } from "./FileDrop";
export { Popover, popoverPlace } from "./Popover";
export { type SearchGroup, SearchList, type SearchOption, searchFinds } from "./SearchList";
export { PLAIN_TICKS, TickList, type TickRow } from "./TickList";
