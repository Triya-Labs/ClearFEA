// SPDX-License-Identifier: AGPL-3.0-or-later
// The ribbon drawn as the approved drawings set it (M25.3 follow-up, ADR-360): each large icon in
// one of two tones, a short label on one line, and the legend's bands beside its colours.

import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CAPABILITY_COMMANDS, COMMANDS } from "../src/commands/registry";
import { columnsOf, type SizedItem, twoLines } from "../src/commands/sizing";
import { SECOND_TONE, toneOf } from "../src/commands/tones";
import { Shell, STATIC_RUN } from "./ribbonStates";

afterEach(cleanup);

describe("the two tones", () => {
  it("names only commands of the registry", () => {
    const ids = new Set([...COMMANDS, ...CAPABILITY_COMMANDS.map(({ entry }) => entry)].map((entry) => entry.id));
    for (const id of SECOND_TONE) expect(ids.has(id.split(":")[0] as string), id).toBe(true);
  });

  it("draws a large command in the violet only where the list names it, and every small one in the blue", () => {
    const view = render(<Shell workspace="prepare" shown={{ selected: "mesh", width: 1280 }} result={null} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    within(ribbon).getByRole("tab", { name: "Mesh" }).click();
    const face = within(ribbon).getByRole("button", { name: "Face size" });
    expect(face.classList.contains("ribbon-large")).toBe(true);
    expect(face.classList.contains("ribbon-second")).toBe(true);
    expect(within(ribbon).getByRole("button", { name: "Body size" }).classList.contains("ribbon-second")).toBe(false);
    // Gap refinement takes the violet when large; at 1280 px it is a row, drawn in the blue.
    const gap = within(ribbon).getByRole("button", { name: "Gap refinement" });
    expect(gap.classList.contains("ribbon-small")).toBe(true);
    expect(gap.classList.contains("ribbon-second")).toBe(false);
    expect(toneOf("mesh.size.gap")).toBe("second");
    expect(toneOf("mesh.generate")).toBe("accent");
  });
});

describe("labels", () => {
  it("keeps a short name on one line and breaks a longer one between words", () => {
    expect(twoLines("Body size")).toEqual(["Body size"]);
    expect(twoLines("Section cut")).toEqual(["Section cut"]);
    expect(twoLines("Check model")).toEqual(["Check", "model"]);
    expect(twoLines("Sphere of influence")).toEqual(["Sphere of", "influence"]);
  });
});

describe("two lists in a row", () => {
  it("puts a list drawn beside the one before it in that list's row", () => {
    const items: SizedItem[] = [
      { id: "q", kind: "field", label: "Quantity", select: "wide" },
      { id: "c", kind: "field", label: "Colours", select: "narrow" },
      { id: "b", kind: "field", label: "Bands", select: "tiny", beside: true },
      { id: "l", kind: "button", label: "Log scale" },
    ];
    const [column, next] = columnsOf(items, new Set(), "medium");
    expect(column?.rows).toEqual([[0], [1, 2], [3]]);
    expect(column?.items).toEqual([0, 1, 2, 3]);
    expect(next).toBeUndefined();
  });

  it("draws the legend's bands beside its colours in the Results tab", () => {
    const view = render(<Shell workspace="results" shown={{ selected: "run", width: 1280 }} result={STATIC_RUN} />);
    const ribbon = within(view.container).getByRole("toolbar", { name: "Ribbon" });
    const bands = within(ribbon).getByLabelText("Bands").closest(".ribbon-beside");
    expect(bands).not.toBeNull();
    expect(within(bands as HTMLElement).getByLabelText("Colours")).toBeTruthy();
  });
});
