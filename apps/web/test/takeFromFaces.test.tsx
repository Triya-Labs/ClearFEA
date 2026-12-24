// SPDX-License-Identifier: AGPL-3.0-or-later
// Taking a remote load's reference point and the axis of a rotational velocity from picked faces
// (M22.35, ADR-419), in the load's panel, on the import of worker/tests/test_shaft_and_pulley.py:
// a shaft whose end's centre is (73, -40, 74) mm, and a pulley about (200, -40, 60) mm along y.
import { type CentrifugalLoad, emptySimulationSpec, type Load, parseDisplayMesh, type RemoteLoad, type SimulationSpec, type Topology } from "@clearfea/spec";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { LoadPanel } from "../src/setup/ItemPanels";
import { addLoad, setupStatus } from "../src/setup/spec";
import { Discarding } from "../src/ui/refusedOnLeaving";
import { ToastProvider } from "../src/ui/Toasts";
import { UnitSystemProvider } from "../src/units/system";
import { readFixture } from "./fixtures";
import { row, rowValue } from "./rows";

afterEach(cleanup);

const imported = JSON.parse(new TextDecoder().decode(readFixture("shaft-and-pulley.json"))) as { topology: Topology; display: string };
const topology = imported.topology;
const display = parseDisplayMesh(Uint8Array.from(atob(imported.display), (c) => c.charCodeAt(0)).buffer);
// The faces as the import numbers them (faceAxis.test.ts finds each by its place).
const [END, BORE, SHAFT] = [4, 8, 1];

/** The panel of a load just added on `faces`, holding its setup as the app does. */
function Panel({ type, faces, selection, picked, onSpec, onTaken }: { type: "remote" | "centrifugal"; faces: number[]; selection: number[]; picked?: number[]; onSpec: (spec: SimulationSpec) => void; onTaken?: () => void }) {
  const [{ spec, id }, setSpec] = useState(() => addLoad(emptySimulationSpec("g1", topology), type, faces));
  const discarding = useRef(false);
  const load = spec.loads.find((l) => l.id === id);
  if (load === undefined) return null;
  return (
    <ToastProvider>
      <UnitSystemProvider value="metric-mm">
        <Discarding.Provider value={discarding}>
          <LoadPanel
            spec={spec}
            load={load}
            status={setupStatus(spec).get(id)}
            selection={new Set(selection)}
            topology={topology}
            display={display}
            pickedFaces={picked}
            onTaken={onTaken}
            onChange={(next) => {
              setSpec({ spec: next, id });
              onSpec(next);
            }}
          />
        </Discarding.Provider>
      </UnitSystemProvider>
    </ToastProvider>
  );
}

const mm = (value: number) => ({ value, unit: "mm" });
/** The setup's one load as it was last changed. */
const loadOf = <T extends Load>(sent: readonly SimulationSpec[]) => sent.at(-1)?.loads[0] as T | undefined;
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const field = (label: string, k = 0) => screen.getAllByLabelText(label)[k] as HTMLInputElement;
const said = () => [...document.querySelectorAll(".toast-text")].map((el) => el.textContent);

describe("a remote load's reference point", () => {
  it("is the centre of the faces selected, else of the load's own, at one press", () => {
    const sent: SimulationSpec[] = [];
    let taken = 0;
    const panel = (selection: number[]) => <Panel type="remote" faces={[END]} selection={selection} onSpec={(s) => sent.push(s)} onTaken={() => taken++} />;
    const { rerender } = render(panel([]));
    expect(button(`Centre of face ${END}`).title).toBe("x 73 mm, y -40 mm, z 74 mm");
    fireEvent.click(button(`Centre of face ${END}`));
    const point = () => loadOf<RemoteLoad>(sent)?.point;
    expect(point()).toEqual({ x: mm(73), y: mm(-40), z: mm(74) });
    expect([field("x").value, field("y").value, field("z").value]).toEqual(["73", "-40", "74"]);
    expect(taken).toBe(1);
    // It is there already, so there is nothing to take; another face selected gives its own centre.
    expect(button(`Centre of face ${END}`).disabled).toBe(true);
    rerender(panel([BORE]));
    expect(button(`Centre of face ${BORE}`).title).toBe("x 200 mm, y -40 mm, z 60 mm, on the axis");
    fireEvent.click(button(`Centre of face ${BORE}`));
    expect(point()).toEqual({ x: mm(200), y: mm(-40), z: mm(60) });
    // The load still acts on its own face.
    expect(loadOf<RemoteLoad>(sent)?.faces).toEqual([END]);
  });

  it("is written in the unit each field shows, and over a text a field refused, without a word of it", async () => {
    const sent: SimulationSpec[] = [];
    render(<Panel type="remote" faces={[END]} selection={[END]} onSpec={(s) => sent.push(s)} />);
    fireEvent.change(field("x"), { target: { value: "1 in" } });
    fireEvent.keyDown(field("x"), { key: "Enter" });
    fireEvent.change(field("x unit"), { target: { value: "in" } });
    fireEvent.change(field("y"), { target: { value: "1,250" } });
    expect(field("y").getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(button(`Centre of face ${END}`));
    // 73 / 25.4 = 2.8740157...: to the 0.00002 mm a coordinate of this model can be off.
    expect(loadOf<RemoteLoad>(sent)?.point).toEqual({ x: { value: 2.874016, unit: "in" }, y: mm(-40), z: mm(74) });
    expect([field("y").value, field("y").getAttribute("aria-invalid")]).toEqual(["-40", "false"]);
    expect(said()).toEqual([]);
  });

  it("asks for faces where there are none", () => {
    render(<Panel type="remote" faces={[]} selection={[]} onSpec={() => {}} />);
    expect(rowValue("From faces")).toBe("Click the faces");
  });
});

describe("the axis of a rotational velocity", () => {
  it("is that of the round faces selected: its point and its direction at one press", () => {
    const sent: SimulationSpec[] = [];
    let taken = 0;
    const panel = (selection: number[]) => <Panel type="centrifugal" faces={[]} selection={selection} onSpec={(s) => sent.push(s)} onTaken={() => taken++} />;
    const { rerender } = render(panel([]));
    expect(rowValue("From faces")).toBe("Click the faces");
    rerender(panel([BORE]));
    expect(button(`Axis of face ${BORE}`).title).toBe("Through x 200 mm, y -40 mm, z 60 mm, along 0, 1, 0");
    fireEvent.click(button(`Axis of face ${BORE}`));
    expect(loadOf<CentrifugalLoad>(sent)).toMatchObject({ axisPoint: { x: mm(200), y: mm(-40), z: mm(60) }, axisDirection: { x: 0, y: 1, z: 0 } } satisfies Partial<CentrifugalLoad>);
    expect(["x", "y", "z"].map((a) => field(a, 1).value)).toEqual(["0", "1", "0"]);
    expect(taken).toBe(1);
    expect(button(`Axis of face ${BORE}`).disabled).toBe(true);
    rerender(panel([SHAFT]));
    fireEvent.click(button(`Axis of face ${SHAFT}`));
    expect(loadOf<CentrifugalLoad>(sent)).toMatchObject({ axisPoint: { x: mm(48.4), y: mm(-40), z: mm(41.2) }, axisDirection: { x: 0.6, y: 0, z: 0.8 } });
  });

  it("reads the faces picked by hand, and passes over those the item open before left selected", () => {
    const panel = (selection: number[], picked: number[]) => <Panel type="centrifugal" faces={[]} selection={selection} picked={picked} onSpec={() => {}} />;
    const { rerender } = render(panel([END], []));
    expect(rowValue("From faces")).toBe("Click the faces");
    expect(row("From faces").textContent).not.toContain("neither cylindrical");
    rerender(panel([END, BORE], [BORE]));
    expect(button(`Axis of face ${BORE}`).disabled).toBe(false);
    // A saved selection's faces are not picked by hand, and have an axis.
    rerender(panel([SHAFT], []));
    expect(button(`Axis of face ${SHAFT}`).disabled).toBe(false);
  });

  it("is not offered for a flat face, or for faces about two axes, and the row says why", () => {
    const { rerender } = render(<Panel type="centrifugal" faces={[]} selection={[END]} onSpec={() => {}} />);
    expect(button(`Axis of face ${END}`).disabled).toBe(true);
    expect(row("From faces").textContent).toContain(`Face ${END} is neither cylindrical nor conical.`);
    rerender(<Panel type="centrifugal" faces={[]} selection={[SHAFT, BORE]} onSpec={() => {}} />);
    expect(button("Axis of 2 faces").disabled).toBe(true);
    expect(row("From faces").textContent).toContain("The faces do not share one axis: select faces about the same axis.");
  });
});
