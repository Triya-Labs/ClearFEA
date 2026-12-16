// SPDX-License-Identifier: AGPL-3.0-or-later
// Export the mesh (M20.10h, ADR-273): the dialog writes the file of the format and unit chosen
// from the mesh it reads once, says what it saved or why it could not, and the Mesh file command
// opens it only when there is a mesh to export.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiResult } from "../src/api/request";
import { SETUP_COMMANDS } from "../src/commands/workbench";
import { fileSize, LENGTH_UNITS, MeshExport, type MeshExportProps } from "../src/layout/MeshExport";
import { readFixture } from "./fixtures";
import { readBdf, readMsh } from "./readMeshFiles";

const saved: { blob: Blob; name: string }[] = [];
vi.mock("../src/saveBlob", () => ({ saveBlob: (blob: Blob, name: string) => saved.push({ blob, name }) }));

beforeEach(() => {
  saved.length = 0;
});
afterEach(cleanup);

function dialog(over: Partial<MeshExportProps> = {}) {
  const read = vi.fn(async (): Promise<ApiResult<ArrayBuffer>> => ({ kind: "ok", value: readFixture("volume-mesh-v3-hex.bin") }));
  const props: MeshExportProps = {
    mesh: { id: "mesh-1", nodeCount: 25, elementCount: 2 },
    meshName: "Mesh",
    simulationName: "Static 1",
    read,
    bodyNames: new Map([
      [1, "Block"],
      [2, "Cap"],
    ]),
    unit: "mm",
    onSignedOut: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  render(<MeshExport {...props} />);
  return props;
}

const downloadButton = () => screen.getByRole("button", { name: /^Download / });

/** The text of the k-th file saved. */
function savedText(k: number): Promise<string> {
  const file = saved[k];
  if (file === undefined) throw new Error(`no file ${k} was saved`);
  return file.blob.text();
}

describe("the dialog", () => {
  it("offers the four formats, MSH first, and the project's length unit", () => {
    dialog();
    screen.getByRole("dialog", { name: "Export the mesh" });
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => r.value)).toEqual(["msh", "vtk", "unv", "bdf"]);
    expect(radios[0]?.checked).toBe(true);
    expect((screen.getByRole("combobox", { name: "Lengths in" }) as HTMLSelectElement).value).toBe("mm");
    expect(LENGTH_UNITS).toEqual(["m", "cm", "mm", "in", "ft"]);
    expect(downloadButton().textContent).toBe("Download static-1-mesh-mm.msh");
    screen.getByText(/25 nodes · 2 elements/);
  });

  it("writes the MSH file in millimetres, names the bodies, and says what it saved", async () => {
    const props = dialog();
    fireEvent.click(downloadButton());
    await screen.findByText(/^Saved static-1-mesh-mm\.msh/);
    expect(props.read).toHaveBeenCalledWith("mesh-1");
    expect(saved.map((s) => s.name)).toEqual(["static-1-mesh-mm.msh"]);
    const read = readMsh(await savedText(0));
    // Node 2 of the fixture is at x = 1 m.
    expect(read.nodes.get(2)).toEqual([1000, 0, 0]);
    expect(read.groups.filter((g) => g.dimension === 3).map((g) => g.name)).toEqual(["Block", "Cap"]);
    // Once read, the element kinds join the summary.
    screen.getByText(/20-node hexahedra and 10-node tetrahedra/);
  });

  it("writes the format and unit chosen, and reads the mesh once for two files", async () => {
    const props = dialog();
    fireEvent.click(screen.getByRole("radio", { name: /^BDF/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "Lengths in" }), { target: { value: "in" } });
    expect(downloadButton().textContent).toBe("Download static-1-mesh-in.bdf");
    fireEvent.click(downloadButton());
    await screen.findByText(/^Saved static-1-mesh-in\.bdf/);
    const bdf = readBdf(await savedText(0));
    expect(bdf.nodes.get(2)?.[0]).toBeCloseTo(1 / 0.0254, 7);
    expect(bdf.comments).toContain("Lengths in in. Nodes are numbered as in the solver deck.");
    fireEvent.click(screen.getByRole("radio", { name: /^VTK/ }));
    fireEvent.click(downloadButton());
    await screen.findByText(/^Saved static-1-mesh-in\.vtk/);
    expect(props.read).toHaveBeenCalledTimes(1);
    expect(saved.map((s) => s.name)).toEqual(["static-1-mesh-in.bdf", "static-1-mesh-in.vtk"]);
  });

  it("says why when the mesh cannot be read, and saves nothing", async () => {
    dialog({ read: async () => ({ kind: "error", problem: "The file of this mesh is missing from storage. Generate the mesh again." }) });
    fireEvent.click(downloadButton());
    expect((await screen.findByRole("alert")).textContent).toBe("The file of this mesh is missing from storage. Generate the mesh again.");
    expect(saved).toEqual([]);
  });

  it("says why when the file is damaged", async () => {
    dialog({ read: async () => ({ kind: "ok", value: new ArrayBuffer(8) }) });
    fireEvent.click(downloadButton());
    expect((await screen.findByRole("alert")).textContent).toMatch(/damaged/);
    expect(saved).toEqual([]);
  });

  it("hands a signed-out answer on", async () => {
    const props = dialog({ read: async () => ({ kind: "signedOut", problem: "Your session has ended." }) });
    fireEvent.click(downloadButton());
    await waitFor(() => expect(props.onSignedOut).toHaveBeenCalledWith("Your session has ended."));
  });

  it("closes with Esc and with Close", () => {
    const props = dialog();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it("gives the focus back to Download once the file is written, so that Esc still closes it", async () => {
    dialog();
    downloadButton().focus();
    fireEvent.click(downloadButton());
    // A browser moves the focus off a button that is disabled, as Download is while it works, to the
    // page itself (jsdom does not, so the focus is put there by hand).
    expect(downloadButton().hasAttribute("disabled")).toBe(true);
    const elsewhere = document.body.appendChild(document.createElement("button"));
    elsewhere.focus();
    elsewhere.remove();
    expect(document.activeElement).toBe(document.body);
    await screen.findByText(/^Saved /);
    expect(document.activeElement).toBe(downloadButton());
  });

  it("gives a file's size in words", () => {
    expect(fileSize(512)).toBe("512 bytes");
    expect(fileSize(2961)).toBe("2.96 kB");
    expect(fileSize(31_326_000)).toBe("31.3 MB");
  });
});

describe("the Mesh file command", () => {
  const entry = SETUP_COMMANDS.find((c) => c.id === "mesh.export");

  it("is an Advanced command of the Mesh tab's Export group", () => {
    expect(entry?.kind).toBe("action");
    expect(entry).toMatchObject({ workspace: "prepare", tab: "Mesh", group: "Export", level: 2 });
  });

  it("opens the dialog, or says why it cannot", () => {
    if (entry?.kind !== "action") throw new Error("not an action");
    const open = vi.fn();
    const context = (unavailable: string | null) => ({ meshExport: { unavailable, open } }) as never;
    expect(entry.state?.(context(null))).toEqual({});
    expect(entry.state?.(context("Generate the mesh first"))).toEqual({ disabled: true, tooltip: "Generate the mesh first" });
    entry.run(context(null));
    expect(open).toHaveBeenCalledTimes(1);
  });
});
