// SPDX-License-Identifier: AGPL-3.0-or-later
// What a test reads of a panel drawn from the shared controls (M25.4): a property row's value by
// the row's name, and a folded group opened, as a user would open it.

import { fireEvent, within as inside } from "@testing-library/react";

/** The rows of a panel whose name is `name`. */
function rowsNamed(name: string, root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(".ui-row")].filter((row) => row.querySelector(".ui-row-name")?.textContent === name);
}

/** The property row called `name`; it throws when there is none, or more than one. */
export function row(name: string, root: HTMLElement = document.body): HTMLElement {
  const rows = rowsNamed(name, root);
  if (rows.length !== 1) throw new Error(`${rows.length} rows are called "${name}"`);
  return rows[0] as HTMLElement;
}

/** The value of the property row called `name`, as text. */
export function rowValue(name: string, root: HTMLElement = document.body): string {
  return row(name, root).querySelector(".ui-row-value")?.textContent ?? "";
}

/** Whether a property row called `name` is drawn. */
export function hasRow(name: string, root: HTMLElement = document.body): boolean {
  return rowsNamed(name, root).length > 0;
}

/** Every row drawn, as "name: value". */
export function rowLines(root: HTMLElement = document.body): string[] {
  return [...root.querySelectorAll<HTMLElement>(".ui-row")].map(
    (r) => `${r.querySelector(".ui-row-name")?.textContent}: ${r.querySelector(".ui-row-value")?.textContent}`,
  );
}

/** Opens the folded group called `title`, if it is folded. */
export function unfold(title: string | RegExp, root: HTMLElement = document.body): void {
  const toggle = inside(root)
    .getAllByRole("button", { hidden: true })
    .find((b) => b.classList.contains("ui-group-toggle") && (typeof title === "string" ? b.textContent?.startsWith(title) : title.test(b.textContent ?? "")));
  if (toggle === undefined) throw new Error(`no group is called ${title}`);
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

/** The text behind the ? mark of the row, group or card called `label`, whether the mark is open or not. */
export function helpText(label: string, root: HTMLElement = document.body): string {
  const mark = [...root.querySelectorAll<HTMLElement>(".ui-help")].find((b) => b.textContent === `Help on ${label}`);
  if (mark === undefined) throw new Error(`nothing has a ? mark called ${label}`);
  return mark.parentElement?.querySelector("[data-help-text]")?.textContent ?? "";
}

/**
 * The result tile called `name` (M25.7a): its value with its unit ("0.12 mm"), where it is, and
 * the text behind its ? mark. It throws when there is none.
 */
export function tile(name: string, root: HTMLElement = document.body): { value: string; place: string; hint: string } {
  const found = [...root.querySelectorAll<HTMLElement>(".ui-tile")].filter((t) => t.getAttribute("aria-label") === name);
  if (found.length !== 1) throw new Error(`${found.length} tiles are called "${name}"`);
  const t = found[0] as HTMLElement;
  return {
    value: t.querySelector(".ui-tile-value")?.textContent ?? "",
    place: t.querySelector(".ui-tile-place")?.textContent ?? "",
    hint: t.querySelector("[data-help-text]")?.textContent ?? "",
  };
}

/** Whether a result tile called `name` is drawn. */
export function hasTile(name: string, root: HTMLElement = document.body): boolean {
  return [...root.querySelectorAll<HTMLElement>(".ui-tile")].some((t) => t.getAttribute("aria-label") === name);
}

/**
 * The values of the table row whose name is `name`, cell by cell, as text (a row's name is the
 * first text of its head, before any ? mark). It throws when no row, or more than one, has it.
 */
export function tableRow(name: string, root: HTMLElement = document.body): string[] {
  const rows = [...root.querySelectorAll<HTMLElement>("tbody tr")].filter((tr) => {
    const head = tr.querySelector("th");
    return head !== null && (head.firstChild?.firstChild ?? head.firstChild)?.textContent === name;
  });
  if (rows.length !== 1) throw new Error(`${rows.length} table rows are called "${name}"`);
  return [...(rows[0] as HTMLElement).querySelectorAll("td")].map((td) => td.textContent ?? "");
}

/** The headings of a table's columns, after the rows' names, each with its unit ("Fx(N)"). */
export function tableColumns(table: HTMLElement): string[] {
  return [...table.querySelectorAll("thead th")].slice(1).map((th) => th.textContent ?? "");
}
