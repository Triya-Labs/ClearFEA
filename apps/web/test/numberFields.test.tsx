// SPDX-License-Identifier: AGPL-3.0-or-later
// A comma typed in each kind of number field, and what a refused text leaves behind (M24.35,
// ADR-402). The reading itself is held by units.test.ts and the panels by panelContract.test.tsx.

import type { PropertyTable, Quantity } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { PropertyTableField } from "../src/setup/PropertyTableField";
import { NumberField, QuantityField } from "../src/ui";
import { Discarding } from "../src/ui/refusedOnLeaving";
import { ToastProvider } from "../src/ui/Toasts";
import { QuantityInput } from "../src/units/QuantityInput";
import { UnitSystemProvider } from "../src/units/system";

const TWO_WAYS = "1,250 can be read two ways. Type 1250 if the comma marks thousands, or 1.250 if it marks decimals.";

afterEach(cleanup);

/** A field whose value follows what it reports, in a panel that keeps values; `shown` takes it off the screen. */
function Panel<T>({ initial, reports, draw, shown, keeps = true }: { initial: T; reports: T[]; draw: (value: T, onChange: (next: T) => void) => ReactNode; shown: boolean; keeps?: boolean }) {
  const [value, setValue] = useState(initial);
  const discarding = useRef(false);
  return (
    <ToastProvider>
      <UnitSystemProvider value="metric-mm">
        <Discarding.Provider value={keeps ? discarding : null}>
          {shown &&
            draw(value, (next) => {
              reports.push(next);
              setValue(next);
            })}
        </Discarding.Provider>
      </UnitSystemProvider>
    </ToastProvider>
  );
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
function typeOut(label: string, text: string) {
  fireEvent.focus(field(label));
  for (let k = 1; k <= text.length; k++) fireEvent.change(field(label), { target: { value: text.slice(0, k) } });
}
const said = () => [...document.querySelectorAll(".toast-text")].map((el) => el.textContent);

const FIVE: Quantity = { value: 5, unit: "mm" };
const QUANTITIES = [
  { name: "QuantityField", Field: QuantityField },
  { name: "QuantityInput", Field: QuantityInput },
] as const;

describe.each(QUANTITIES)("a comma in $name", ({ Field }) => {
  it("reports 12,5 as 12.5, says so while it is typed and shows it once the field is left", () => {
    const reports: (Quantity | null)[] = [];
    render(<Panel<Quantity | null> initial={FIVE} reports={reports} shown draw={(value, onChange) => <Field label="Size" kind="length" value={value} onChange={onChange} />} />);
    typeOut("Size", "12,5");
    expect(reports.at(-1)).toEqual({ value: 12.5, unit: "mm" });
    expect(screen.getByText("= 12.5 mm")).toBeTruthy();
    fireEvent.blur(field("Size"));
    expect(field("Size").value).toBe("12.5");
    expect(screen.queryByText("= 12.5 mm")).toBeNull();
  });

  it("gives back the value of before for 1,250, whatever it read on the way", () => {
    const reports: (Quantity | null)[] = [];
    render(<Panel<Quantity | null> initial={FIVE} reports={reports} shown draw={(value, onChange) => <Field label="Size" kind="length" value={value} onChange={onChange} />} />);
    typeOut("Size", "1,250");
    expect(reports).toContainEqual({ value: 1.25, unit: "mm" });
    expect(reports.at(-1)).toEqual(FIVE);
    expect(screen.getByText(TWO_WAYS)).toBeTruthy();
    fireEvent.blur(field("Size"));
    expect(field("Size").value).toBe("1,250");
  });
});

describe("a comma in NumberField", () => {
  const draw = (value: number | null, onChange: (next: number | null) => void) => (
    <NumberField label="Growth" within={{ min: 1, max: 3 }} value={value} onChange={onChange} />
  );

  it("reports 1,5 as 1.5, shows it with a point on Enter, and holds it to the field's bounds", () => {
    const reports: (number | null)[] = [];
    render(<Panel<number | null> initial={2} reports={reports} shown draw={draw} />);
    typeOut("Growth", "1,5");
    expect(reports.at(-1)).toBe(1.5);
    expect(screen.getByText("= 1.5")).toBeTruthy();
    fireEvent.keyDown(field("Growth"), { key: "Enter" });
    expect(field("Growth").value).toBe("1.5");
    // Enter stored 1.5, so that is what a refusal gives back.
    fireEvent.change(field("Growth"), { target: { value: "3,5" } });
    expect(screen.getByText("Enter a value from 1 to 3.")).toBeTruthy();
    fireEvent.change(field("Growth"), { target: { value: "2" } });
    fireEvent.change(field("Growth"), { target: { value: "1,250" } });
    expect(screen.getByText(TWO_WAYS)).toBeTruthy();
    expect(reports.at(-1)).toBe(1.5);
  });

  it("says what was not saved when the field goes, and that an empty field is still empty", () => {
    const reports: (number | null)[] = [];
    const { rerender } = render(<Panel<number | null> initial={null} reports={reports} shown draw={draw} />);
    typeOut("Growth", "2x");
    expect(said()).toEqual([]);
    rerender(<Panel<number | null> initial={null} reports={reports} shown={false} draw={draw} />);
    expect(said()).toEqual(["“2x” in Growth was not saved. Enter a number, for example 210 or 2.1e5. Growth is still empty."]);
    expect(reports).toEqual([2, null]);
  });

  it("says nothing where a panel keeps nothing until its own button takes it", () => {
    const reports: (number | null)[] = [];
    const { rerender } = render(<Panel<number | null> initial={2} reports={reports} shown keeps={false} draw={draw} />);
    typeOut("Growth", "2x");
    rerender(<Panel<number | null> initial={2} reports={reports} shown={false} keeps={false} draw={draw} />);
    expect(said()).toEqual([]);
  });

  it("says nothing of a stored value the field refuses by itself", () => {
    const { rerender } = render(<Panel<number | null> initial={7} reports={[]} shown draw={draw} />);
    expect(field("Growth").getAttribute("aria-invalid")).toBe("true");
    rerender(<Panel<number | null> initial={7} reports={[]} shown={false} draw={draw} />);
    expect(said()).toEqual([]);
  });
});

describe("a comma in a property table's cell", () => {
  const TABLE: PropertyTable = {
    temperatureUnit: "°C",
    unit: "GPa",
    rows: [
      { temperature: 20, value: 200 },
      { temperature: 100, value: 195 },
    ],
  };
  const draw = (value: PropertyTable | null, onChange: (next: PropertyTable | null) => void) => (
    <PropertyTableField label="Young's modulus" kind="pressure" table={value} onChange={onChange} />
  );
  const CELL = "Row 1 Young's modulus";

  it("reads 199,5, and refuses 1,250 with the reason under the cell and the value of before kept", () => {
    const reports: (PropertyTable | null)[] = [];
    render(<Panel<PropertyTable | null> initial={TABLE} reports={reports} shown draw={draw} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit the table of Young's modulus against temperature" }));
    typeOut(CELL, "199,5");
    expect(reports.at(-1)?.rows[0]).toEqual({ temperature: 20, value: 199.5 });
    fireEvent.blur(field(CELL));
    expect(field(CELL).value).toBe("199.5");
    typeOut(CELL, "1,250");
    expect(reports.at(-1)?.rows[0]).toEqual({ temperature: 20, value: 199.5 });
    expect(document.getElementById(field(CELL).getAttribute("aria-describedby") as string)?.textContent).toBe(TWO_WAYS);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(said()).toEqual([`“1,250” in ${CELL} was not saved. ${TWO_WAYS} ${CELL} is still 199.5.`]);
  });
});
