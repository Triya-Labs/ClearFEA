// SPDX-License-Identifier: AGPL-3.0-or-later
// The keyboard and the mouse in a panel's fields (M22.32, ADR-416): Tab from value to value, the
// keys of a value's unit list and of its ? mark, and the number a click marks. jsdom moves no focus
// on Tab by itself, so `tab` does what the browser does with a press that nothing took: it goes to
// the next stop of the page. The browser test of the same is e2e/e20-typed-load.e2e.ts.

import type { PropertyTable, Quantity } from "@clearfea/spec";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { PropertyTableField } from "../src/setup/PropertyTableField";
import { Dialog, FloatingCard, Group, NumberField, PropertyRow, QuantityField, RowText, SelectField } from "../src/ui";
import { UnitSystemProvider } from "../src/units/system";

afterEach(cleanup);

/** What has the keys, by the group it is in and its name. */
function at(): string {
  const element = document.activeElement as HTMLElement;
  const name = element.getAttribute("aria-label") ?? (element as HTMLInputElement).labels?.[0]?.textContent ?? element.textContent;
  const group = element.closest(".ui-group-body")?.getAttribute("aria-label");
  return group === null || group === undefined ? `${name}` : `${group}/${name}`;
}

/** Tab, or Shift+Tab, as the browser takes it. */
function tab(shiftKey = false): string {
  const from = document.activeElement as HTMLElement;
  const press = createEvent.keyDown(from, { key: "Tab", shiftKey });
  fireEvent(from, press);
  if (press.defaultPrevented) return at();
  const stops = [...document.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea")].filter(
    (element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.closest("[hidden]") === null,
  );
  // From something Tab does not stop at (a unit list), the browser goes on from its place in the page.
  const after = stops.filter((element) => (from.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  const before = stops.filter((element) => (from.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING) !== 0);
  (shiftKey ? before.at(-1) : after[0])?.focus();
  return at();
}

const N = (value: number): Quantity => ({ value, unit: "N" });

/** x, y and z, as a force's panel draws them; `stored` holds what they report. */
function Vector({ kind = "force", stored }: { kind?: "force" | "length"; stored?: Record<string, Quantity | null> }) {
  const [values, setValues] = useState<Record<string, Quantity | null>>({ x: null, y: null, z: null });
  return ["x", "y", "z"].map((axis) => (
    <QuantityField
      key={axis}
      label={axis}
      kind={kind}
      help="load"
      hint={`Along ${axis}.`}
      value={values[axis] ?? null}
      onChange={(value) => {
        if (stored !== undefined) stored[axis] = value;
        setValues((was) => ({ ...was, [axis]: value }));
      }}
    />
  ));
}

const Panel = ({ children }: { children: ReactNode }) => (
  <UnitSystemProvider value="metric-mm">
    <FloatingCard title="Remote force">{children}</FloatingCard>
  </UnitSystemProvider>
);

const input = (label: string) => screen.getAllByLabelText(label).find((element) => element.matches("input")) as HTMLInputElement;

/** Types into whatever has the keys, which must be a field: a button would lose it. */
function typeHere(text: string) {
  const field = document.activeElement as HTMLInputElement;
  expect(field.tagName, `“${text}” is typed into ${at()}`).toBe("INPUT");
  fireEvent.change(field, { target: { value: text } });
}

describe("Tab in a panel's fields", () => {
  it("types a force as 200, Tab, 0, Tab, -500: each lands in its value", () => {
    const stored: Record<string, Quantity | null> = {};
    render(
      <Panel>
        <Group title="Force">
          <Vector stored={stored} />
        </Group>
      </Panel>,
    );
    input("x").focus();
    typeHere("200");
    expect(tab()).toBe("Force/y");
    typeHere("0");
    expect(tab()).toBe("Force/z");
    typeHere("-500");
    expect(stored).toEqual({ x: N(200), y: N(0), z: N(-500) });
    expect(tab(true)).toBe("Force/y");
    expect(tab(true)).toBe("Force/x");
  });

  it("goes on over what lies between two triples: a row that is only read and the next open heading", () => {
    render(
      <Panel>
        <Group title="Reference point">
          <Vector kind="length" />
        </Group>
        <Group title="Force">
          <Vector />
          <PropertyRow name="Resultant" hint="The size of the vector.">
            <RowText>Needs x, y or z</RowText>
          </PropertyRow>
        </Group>
        <Group title="Moment">
          <SelectField label="Axes" value="a" onChange={() => {}} options={[{ value: "a", label: "Global" }]} help="load" />
        </Group>
      </Panel>,
    );
    input("x").focus();
    const way = ["y", "z"].map(() => tab());
    expect([...way, tab(), tab(), tab(), tab()]).toEqual(["Reference point/y", "Reference point/z", "Force/x", "Force/y", "Force/z", "Moment/Axes"]);
    // Going back stops at each, so that the ? mark of a row without a field and a heading can be reached.
    expect([tab(true), tab(true), tab(true)]).toEqual(["Moment", "Force/Help on Resultant", "Force/z"]);
  });

  it("stops at a folded heading, whose fields are not on the page, and at a button", () => {
    render(
      <Panel>
        <NumberField label="Modes" value={10} onChange={() => {}} help="modal" />
        <Group title="Advanced" defaultOpen={false}>
          <Vector />
        </Group>
        <button type="button">Generate</button>
      </Panel>,
    );
    input("Modes").focus();
    expect([tab(), tab()]).toEqual(["Advanced", "Generate"]);
  });

  it("marks the number it comes to, as the browser's own Tab does", () => {
    render(
      <Panel>
        <NumberField label="A" value={1} onChange={() => {}} />
        <PropertyRow name="Read" hint="Only read.">
          <RowText>5</RowText>
        </PropertyRow>
        <NumberField label="B" value={250} onChange={() => {}} />
      </Panel>,
    );
    input("A").focus();
    expect(tab()).toBe("B");
    expect([input("B").selectionStart, input("B").selectionEnd]).toEqual([0, 3]);
  });

  it("goes from cell to cell of a table, over the row's Remove button but not the last row's, and stays in the dialog", () => {
    const table: PropertyTable = { temperatureUnit: "°C", unit: "GPa", rows: [1, 2].map((k) => ({ temperature: 20 * k, value: 200 })) };
    render(
      <UnitSystemProvider value="metric-mm">
        <PropertyTableField label="Young's modulus" kind="pressure" table={table} onChange={() => {}} />
      </UnitSystemProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Edit the table/ }));
    input("Row 1 temperature").focus();
    expect([tab(), tab(), tab(), tab()]).toEqual(["Row 1 Young's modulus", "Row 2 temperature", "Row 2 Young's modulus", "Remove row 2"]);
  });

  it("works in a dialog, which keeps Tab inside itself", () => {
    render(
      <UnitSystemProvider value="metric-mm">
        <Dialog title="Size" onClose={() => {}} foot={<button type="button">Done</button>}>
          <Vector />
        </Dialog>
      </UnitSystemProvider>,
    );
    // The dialog opens with the keys in its first field, not on that field's ? mark.
    expect(at()).toBe("x");
    expect([tab(), tab(), tab(), tab()]).toEqual(["y", "z", "Done", "x"]);
    expect([tab(true), tab(true)]).toEqual(["Done", "z"]);
  });
});

describe("the keys of a value's unit list and ? mark", () => {
  it("goes to the unit list with Alt+Down, and Tab goes on from there to the next value", () => {
    render(
      <Panel>
        <Vector />
      </Panel>,
    );
    const unit = screen.getByLabelText("x unit") as HTMLSelectElement;
    expect(unit.tabIndex).toBe(-1);
    expect(unit.title).toBe("Unit (Alt+Down in the value)");
    expect(input("x").getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowDown");
    input("x").focus();
    // The arrow alone is the field's.
    expect(fireEvent.keyDown(input("x"), { key: "ArrowDown" })).toBe(true);
    expect(at()).toBe("x");
    expect(fireEvent.keyDown(input("x"), { key: "ArrowDown", altKey: true })).toBe(false);
    expect(document.activeElement).toBe(unit);
    expect(tab()).toBe("y");
    fireEvent.keyDown(input("y"), { key: "ArrowDown", altKey: true });
    expect(tab(true)).toBe("y");
  });

  it("opens the mark with F1 in the field or in its unit list, and Esc gives the keys back to the field", () => {
    render(
      <Panel>
        <Vector />
      </Panel>,
    );
    for (const from of [input("y"), screen.getByLabelText("y unit")]) {
      from.focus();
      expect(fireEvent.keyDown(from, { key: "F1" })).toBe(false);
      const card = screen.getByRole("dialog", { name: "Help on y" });
      // F1 again, now in the pop-over, does not open the browser's help and leaves it open.
      expect(fireEvent.keyDown(document.activeElement as Element, { key: "F1" })).toBe(false);
      expect(screen.getByRole("dialog", { name: "Help on y" })).toBe(card);
      fireEvent.keyDown(card, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(at()).toBe("y");
    }
  });

  it("leaves F1 to the browser in a row without a mark", () => {
    render(
      <Panel>
        <NumberField label="Modes" value={10} onChange={() => {}} />
      </Panel>,
    );
    expect(fireEvent.keyDown(input("Modes"), { key: "F1" })).toBe(true);
  });

  it("keeps the mark a stop of Tab where no field of its row takes the keys", () => {
    render(
      <Panel>
        <PropertyRow name="Off" htmlFor="off" hint="Why it is off.">
          <input id="off" disabled />
        </PropertyRow>
        <PropertyRow name="Read" hint="Only read.">
          <RowText>5</RowText>
        </PropertyRow>
      </Panel>,
    );
    for (const name of ["Off", "Read"]) {
      const mark = screen.getByRole("button", { name: `Help on ${name}` });
      expect(mark.tabIndex, name).toBe(0);
      expect(mark.title, name).toBe(`Help on ${name}`);
      mark.focus();
      fireEvent.click(mark);
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(document.activeElement, name).toBe(mark);
    }
  });
});

describe("a click into a number", () => {
  /** A press of the mouse in a field, which brings it the keys and leaves the caret or a marked part. */
  function click(field: HTMLInputElement, start: number, end = start) {
    fireEvent.mouseDown(field);
    if (document.activeElement !== field) field.focus();
    field.setSelectionRange(start, end);
    fireEvent.mouseUp(field);
    fireEvent.click(field);
  }
  const marked = (field: HTMLInputElement) => field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);

  it.each([
    ["QuantityField", <QuantityField key="q" label="Value" kind="force" value={N(0)} onChange={() => {}} />, "0"],
    ["NumberField", <NumberField key="n" label="Value" value={200} onChange={() => {}} />, "200"],
  ])("marks the number of a %s, and the next click puts the caret where it is", (_name, field, text) => {
    render(<Panel>{field}</Panel>);
    click(input("Value"), text.length);
    expect(marked(input("Value"))).toBe(text);
    click(input("Value"), text.length);
    expect(marked(input("Value"))).toBe("");
    // Left and come back to: marked again.
    input("Value").blur();
    click(input("Value"), 0);
    expect(marked(input("Value"))).toBe(text);
  });

  it("keeps the part that was marked by dragging", () => {
    render(
      <Panel>
        <NumberField label="Value" value={1250} onChange={() => {}} />
      </Panel>,
    );
    click(input("Value"), 0, 2);
    expect(marked(input("Value"))).toBe("12");
  });

  it("marks it when the click was on the field's name", () => {
    render(
      <Panel>
        <NumberField label="Value" value={1250} onChange={() => {}} />
      </Panel>,
    );
    // The browser gives the field the keys and then a click of its own, without a press in it.
    input("Value").focus();
    input("Value").setSelectionRange(4, 4);
    fireEvent.click(input("Value"));
    expect(marked(input("Value"))).toBe("1250");
  });
});
