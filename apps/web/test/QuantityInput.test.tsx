// SPDX-License-Identifier: AGPL-3.0-or-later
// The shared quantity input (M2.1, ADR-038): units of the field's kind only, the project
// system's unit offered first, a bare number reported in the unit shown; since M19.12c (ADR-206)
// a number typed with a unit of the field's kind is converted into the unit shown.

import type { Quantity } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuantityInput } from "../src/units/QuantityInput";
import { type QuantityKind, UnitSystemProvider } from "../src/units/system";

function Harness({
  system,
  kind,
  initial = null,
  onChange,
}: {
  system: string;
  kind: QuantityKind;
  initial?: Quantity | null;
  onChange: (value: Quantity | null) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <UnitSystemProvider value={system}>
      <QuantityInput
        label="Value"
        kind={kind}
        positive
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    </UnitSystemProvider>
  );
}

const unit = () => screen.getByLabelText("Value unit") as HTMLSelectElement;

afterEach(cleanup);

describe("quantity input", () => {
  it("lists only the units of its kind", () => {
    render(<Harness system="metric-mm" kind="temperatureDifference" onChange={() => {}} />);
    expect([...unit().options].map((o) => o.value)).toEqual(["K", "°C", "°F"]);
    expect(unit().value).toBe("°C");
  });

  it("reports the value with the unit shown, unconverted", () => {
    const onChange = vi.fn();
    render(<Harness system="us-in" kind="density" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "0.284" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 0.284, unit: "lb/in³" });
    fireEvent.change(unit(), { target: { value: "kg/m³" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 0.284, unit: "kg/m³" });
  });

  it("follows the system while empty, but keeps a unit the user picked", () => {
    const { rerender } = render(<Harness system="metric-mm" kind="length" onChange={() => {}} />);
    expect(unit().value).toBe("mm");
    rerender(<Harness system="si" kind="length" onChange={() => {}} />);
    expect(unit().value).toBe("m");
    fireEvent.change(unit(), { target: { value: "ft" } });
    rerender(<Harness system="us-in" kind="length" onChange={() => {}} />);
    expect(unit().value).toBe("ft");
  });

  it("keeps a stored value's unit whatever the system", () => {
    render(<Harness system="us-in" kind="pressure" initial={{ value: 200, unit: "GPa" }} onChange={() => {}} />);
    expect(unit().value).toBe("GPa");
    expect(screen.getByLabelText("Value")).toHaveProperty("value", "200");
  });

  it("keeps text that is not a positive number out of the value and says why", () => {
    const onChange = vi.fn();
    render(<Harness system="si" kind="force" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "1e" } });
    expect(screen.getByText("Enter a number, for example 210 or 2.1e5, or a number with its unit, for example 25 N.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "-3" } });
    expect(screen.getByText("Enter a value greater than 0.")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("converts a value typed with its unit into the unit shown, and shows it so on Enter", () => {
    const onChange = vi.fn();
    render(<Harness system="si" kind="length" onChange={onChange} />);
    const field = screen.getByLabelText("Value") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "25 mm" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 0.025, unit: "m" });
    expect(screen.getByText("= 0.025 m")).toBeTruthy();
    expect(field.value).toBe("25 mm");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.value).toBe("0.025");
    expect(screen.queryByText("= 0.025 m")).toBeNull();
    expect(unit().value).toBe("m");
    expect(onChange).toHaveBeenLastCalledWith({ value: 0.025, unit: "m" });
  });

  it("shows the converted value when the field is left", () => {
    const onChange = vi.fn();
    render(<Harness system="metric-mm" kind="pressure" onChange={onChange} />);
    const field = screen.getByLabelText("Value") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "3 ksi" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 20.684271879505, unit: "MPa" });
    fireEvent.blur(field);
    expect(field.value).toBe("20.684271879505");
  });

  it("converts into a unit picked after the value was typed", () => {
    const onChange = vi.fn();
    render(<Harness system="si" kind="length" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "1 ft" } });
    fireEvent.change(unit(), { target: { value: "in" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 12, unit: "in" });
  });

  it("refuses a unit of another quantity, marks the field and reports nothing", () => {
    const onChange = vi.fn();
    render(<Harness system="metric-mm" kind="pressure" onChange={onChange} />);
    const field = screen.getByLabelText("Value") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "25 mm" } });
    expect(screen.getByText("mm is a unit of length, not of pressure. Use Pa, kPa, MPa, GPa, bar, psi or ksi.")).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.value).toBe("25 mm");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("checks a typed value against the field's rule after converting it", () => {
    const onChange = vi.fn();
    render(<Harness system="si" kind="temperatureDifference" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "-5 °F" } });
    expect(screen.getByText("Enter a value greater than 0.")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps a bare number in the unit shown, unchanged on Enter", () => {
    const onChange = vi.fn();
    render(<Harness system="us-in" kind="length" onChange={onChange} />);
    const field = screen.getByLabelText("Value") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "25" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.value).toBe("25");
    expect(onChange).toHaveBeenLastCalledWith({ value: 25, unit: "in" });
  });

  it("gives back the value it held before the edit while the text is refused", () => {
    const onChange = vi.fn();
    render(<Harness system="metric-mm" kind="length" initial={{ value: 5, unit: "mm" }} onChange={onChange} />);
    const field = screen.getByLabelText("Value") as HTMLInputElement;
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "25 m" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 25000, unit: "mm" });
    fireEvent.change(field, { target: { value: "25 mx" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 5, unit: "mm" });
    fireEvent.change(field, { target: { value: "25 mm" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 25, unit: "mm" });
    // After Enter the value stored is the one given back on a later refusal.
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.change(field, { target: { value: "30 q" } });
    expect(onChange).toHaveBeenLastCalledWith({ value: 25, unit: "mm" });
  });

  it("refuses a value that overflows once converted, and reports nothing for it", () => {
    const onChange = vi.fn();
    render(<Harness system="metric-mm" kind="length" onChange={onChange} />);
    const field = screen.getByLabelText("Value") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "1e306 ft" } });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(onChange).not.toHaveBeenCalled();
  });
});
