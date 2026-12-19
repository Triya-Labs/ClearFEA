// SPDX-License-Identifier: AGPL-3.0-or-later
// How the ribbon sizes itself to the window (SPEC 13.1; M25.3, ADR-348 item 4). A group has three
// sizes: every command large in one row; its lead commands large with the others as small
// icon-and-label rows, three to a column; and folded to one drop-down button that opens the
// group. On a wide window every group is large. As the window narrows the groups of a tab step
// down, in the tab's order, and then fold, in the same order, until the tab fits. A tab never
// scrolls sideways.
//
// Everything here is pure, and it is the ribbon's only source of widths: the ribbon gives every
// button, row and column the width worked out here, so what is drawn is as wide as what was
// fitted, whatever the typeface the browser found. A label that the typeface makes wider than
// its estimate is cut with an ellipsis and keeps its tooltip; the estimate is on the wide side,
// so that does not happen with the typefaces the workbench names.

/** The three sizes of a group. */
export type GroupSize = "large" | "medium" | "folded";

/** What a group draws, as far as its width goes: a button, or a list with its label beside it. */
export type SizedItem =
  | { id: string; kind: "button"; label: string }
  | { id: string; kind: "field"; label: string; select: "wide" | "narrow" | "tiny"; beside?: boolean };

/**
 * One column of a group: a large button alone, or up to three rows. `items` are its items in
 * order, `rows` the same items by row: a list drawn beside the one before it shares its row.
 */
export type Column = { width: number; large: boolean; items: readonly number[]; rows: readonly (readonly number[])[] };

/** A group as the fit sees it: its name, what it draws, and the commands that stay large. */
export type SizedGroup = { name: string; items: readonly SizedItem[]; leads: ReadonlySet<string> };

/** The rows of a column, and so the height of a group's body in rows. */
export const ROWS = 3;

/** Lengths in px. The stylesheet (`layout/ribbon.css`) draws with the same ones. */
export const METRICS = {
  /** The type size of a command's label and of a list. */
  text: 12,
  /** The type size of a group's name. */
  groupText: 10.5,
  /** The least width of a large button, and the room beside its label. */
  largeMin: 52,
  largePad: 12,
  /** The widest label a large button keeps on one line; a wider one breaks between words. */
  oneLine: 72,
  /** A small row: the room left of its icon, the icon, the gap to the label, the room right of it. */
  smallLead: 5,
  smallIcon: 15,
  smallGap: 5,
  smallTrail: 7,
  /** A list: the gap between its label and its menu, and the menu's two widths. */
  fieldGap: 6,
  wide: 130,
  narrow: 84,
  tiny: 48,
  /** Between two lists that share a row. */
  besideGap: 8,
  /** Between two columns of a group. */
  columnGap: 2,
  /** Left and right of a group's body, and the line between two groups. */
  groupPad: 6,
  groupLine: 1,
  /** Left and right of the tab's groups. */
  panelPad: 6,
  /** A folded group's button: the room for its chevron. */
  chevron: 14,
  /** What stands between the window's edge and the ribbon's groups: its margin and border. */
  frame: 18,
} as const;

/** The widths of Inter's letters, in em, a little on the wide side. */
function em(char: string): number {
  if ("ijl.,:;'|!".includes(char)) return 0.29;
  if ("ftr()-I ".includes(char)) return 0.38;
  if ("mw".includes(char)) return 0.9;
  if ("MW".includes(char)) return 0.95;
  if (char >= "A" && char <= "Z") return 0.71;
  if (char >= "0" && char <= "9") return 0.64;
  if ("…×".includes(char)) return 0.8;
  return 0.61;
}

/** The width of a text in one line at a type size, in px, rounded up. */
export function textWidth(text: string, size: number = METRICS.text): number {
  let width = 0;
  for (const char of text) width += em(char);
  return Math.ceil(width * size);
}

/**
 * A label in at most two lines: on one while it is no wider than `oneLine`, as the approved
 * drawings set a short name, else split between words where the longer line is shortest.
 */
export function twoLines(label: string): readonly string[] {
  const words = label.split(" ");
  if (words.length === 1 || textWidth(label) <= METRICS.oneLine) return [label];
  let best: readonly string[] = [label];
  let least = Number.POSITIVE_INFINITY;
  for (let cut = 1; cut < words.length; cut++) {
    const lines = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")];
    const longer = Math.max(...lines.map((line) => textWidth(line)));
    if (longer < least) {
      least = longer;
      best = lines;
    }
  }
  return best;
}

/** The width of a command drawn large: its icon over its label in up to two lines. */
export function largeWidth(label: string): number {
  return Math.max(METRICS.largeMin, Math.max(...twoLines(label).map((line) => textWidth(line))) + METRICS.largePad);
}

/** The width of an item drawn as a row: a small button, or a list with its label. */
export function rowWidth(item: SizedItem): number {
  if (item.kind === "button") return METRICS.smallLead + METRICS.smallIcon + METRICS.smallGap + textWidth(item.label) + METRICS.smallTrail;
  return textWidth(item.label) + METRICS.fieldGap + METRICS[item.select];
}

/** The width of a folded group's button: the group's name with a chevron under an icon. */
export function foldedWidth(name: string): number {
  return Math.max(METRICS.largeMin, textWidth(name) + METRICS.chevron + METRICS.largePad);
}

/**
 * The columns of a group at a size, in the order of its items. Large: every button is a column
 * of its own. Medium: only the lead buttons are. Whatever is not large stands as a row, and
 * rows that follow each other fill columns of three. A list is always a row.
 */
export function columnsOf(items: readonly SizedItem[], leads: ReadonlySet<string>, size: Exclude<GroupSize, "folded">): Column[] {
  const columns: Column[] = [];
  let rows: number[][] = [];
  const width = (row: readonly number[]) =>
    row.reduce((sum, k) => sum + rowWidth(items[k] as SizedItem), 0) + METRICS.besideGap * (row.length - 1);
  const close = () => {
    for (let at = 0; at < rows.length; at += ROWS) {
      const taken = rows.slice(at, at + ROWS);
      columns.push({ large: false, items: taken.flat(), rows: taken, width: Math.max(...taken.map(width)) });
    }
    rows = [];
  };
  items.forEach((item, k) => {
    const last = rows.at(-1);
    if (item.kind === "button" && (size === "large" || leads.has(item.id))) {
      close();
      columns.push({ large: true, items: [k], rows: [[k]], width: largeWidth(item.label) });
    } else if (item.kind === "field" && item.beside === true && last !== undefined && items[last.at(-1) as number]?.kind === "field") {
      last.push(k);
    } else rows.push([k]);
  });
  close();
  return columns;
}

/** The width a group takes in a tab at a size, with the room and the line beside it. */
export function groupWidth(group: SizedGroup, size: GroupSize): number {
  const columns = size === "folded" ? [] : columnsOf(group.items, group.leads, size);
  const body =
    size === "folded"
      ? foldedWidth(group.name)
      : columns.reduce((sum, column) => sum + column.width, 0) + METRICS.columnGap * Math.max(0, columns.length - 1);
  return Math.max(body, textWidth(group.name, METRICS.groupText)) + 2 * METRICS.groupPad + METRICS.groupLine;
}

/** The lead commands of a group: those its tab names, or its first button where it names none. */
export function leadsOf(items: readonly SizedItem[], named: readonly string[] | undefined): ReadonlySet<string> {
  const drawn = (named ?? []).filter((id) => items.some((item) => item.id === id));
  if (drawn.length > 0) return new Set(drawn);
  const first = items.find((item) => item.kind === "button");
  return new Set(first === undefined ? [] : [first.id]);
}

/** The width of a tab whose groups have these sizes, between the edges of the ribbon's panel. */
export function tabWidth(groups: readonly SizedGroup[], sizes: Readonly<Record<string, GroupSize>>): number {
  return groups.reduce((sum, group) => sum + groupWidth(group, sizes[group.name] ?? "large"), 0) + 2 * METRICS.panelPad;
}

/**
 * The size of each group of a tab in a panel of a width. Every group starts large; while the tab
 * is wider than the panel, the groups step down to medium one at a time in `order`, and once all
 * have, fold one at a time in the same order. A group `order` leaves out comes after those it
 * names, the rightmost first. A step that would not make its group narrower is not taken: a
 * group of one or two commands is as narrow large as in rows, and a button is not folded into a
 * wider one. So the order alone decides the sizes at a width, and a narrower window never gives
 * a group more room.
 */
export function fitTab(
  groups: readonly SizedGroup[],
  order: readonly string[],
  width: number,
): { sizes: Record<string, GroupSize>; width: number } {
  const sizes: Record<string, GroupSize> = Object.fromEntries(groups.map(({ name }) => [name, "large" as GroupSize]));
  const names = groups.map(({ name }) => name);
  const sequence = [...order.filter((name) => names.includes(name)), ...names.filter((name) => !order.includes(name)).reverse()];
  const steps: { name: string; to: GroupSize }[] = [
    ...sequence.map((name) => ({ name, to: "medium" as const })),
    ...sequence.map((name) => ({ name, to: "folded" as const })),
  ];
  let now = tabWidth(groups, sizes);
  for (const step of steps) {
    if (now <= width) break;
    const group = groups.find(({ name }) => name === step.name) as SizedGroup;
    if (groupWidth(group, step.to) >= groupWidth(group, sizes[step.name] ?? "large")) continue;
    sizes[step.name] = step.to;
    now = tabWidth(groups, sizes);
  }
  return { sizes, width: now };
}

/** The width of the ribbon's panel in a window of a width. */
export function panelWidth(window: number): number {
  return window - METRICS.frame;
}
