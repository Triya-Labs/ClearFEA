// SPDX-License-Identifier: AGPL-3.0-or-later
// The solver's thread count, read-only (SPEC 2.2.1's L3 thread counts, 13.3's Threads (L3);
// M23.5b, ADR-378): the Solver panel's line says what the server runs each solver on, in Advanced
// mode only, and never offers a field; each run's record says the count it ran on (Setup.test.tsx).

import { emptySimulationSpec, type Solver, type Topology } from "@clearfea/spec";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeContext } from "../src/commands/modes";
import type { InterfaceMode } from "../src/commands/modes";
import { SimulationControlPanel, STANDARD_SLOT_THREADS, threadsText } from "../src/setup/RunPanel";
import { helpText } from "./rows";

afterEach(cleanup);

const TOPOLOGY = {
  version: 1,
  units: "m",
  bbox: [0, 0, 0, 0.2, 0.1, 0.1],
  bodies: [{ tag: 1, volume: 1e-3, faces: [1, 2, 3, 4, 5, 6] }],
  faces: [1, 2, 3, 4, 5, 6].map((tag) => ({ tag, area: 0.01, bodies: [1] })),
  edges: [{ tag: 1, length: 0.1, faces: [1, 2] }],
} as unknown as Topology;

function panel(solver: Solver, mode: InterfaceMode = "advanced") {
  return render(
    <ModeContext.Provider value={mode}>
      <SimulationControlPanel
        currentSpec={{ ...emptySimulationSpec("00000000-0000-4000-8000-000000000001", TOPOLOGY), solver }}
        meshName="Mesh 1"
        hasRun={false}
        solving={false}
        blockers={[]}
        onOpen={vi.fn()}
        estimate={{ kind: "loading" }}
        meshElements={900}
        solver={solver}
        meshOrder={2}
        onSolverChange={vi.fn()}
        requesting={false}
        onRun={vi.fn()}
      />
    </ModeContext.Provider>,
  );
}

describe("the Threads line", () => {
  it("says PaStiX runs on the standard slot's two threads, set by the server, with why behind its ? mark", () => {
    panel("pastix");
    expect(screen.getByTestId("run-threads").textContent).toBe("2, set by the server");
    expect(helpText("Threads")).toMatch(/^PaStiX runs on 2 threads in the server's solve slot, or on 1 in a slot with fewer processors\./);
    expect(helpText("Threads")).toMatch(/The run record says how many threads each run used\.$/);
    expect(STANDARD_SLOT_THREADS).toBe(2);
  });

  it("says every other solver runs on one thread, and why", () => {
    panel("spooles");
    expect(screen.getByTestId("run-threads").textContent).toBe("1");
    expect(helpText("Threads")).toMatch(/^SPOOLES always runs on 1 thread: on more, its results are not always the same/);
    expect(threadsText("iterative_cholesky").value).toBe("1");
    expect(threadsText("iterative_scaling").hint).toMatch(/it was measured on 1, and is held to it\. PaStiX alone runs on more\.$/);
  });

  it("is read-only: no field, no list, nothing to type", () => {
    panel("pastix");
    expect(screen.queryByRole("spinbutton", { name: /thread/i })).toBeNull();
    expect(screen.queryByRole("combobox", { name: /thread/i })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /thread/i })).toBeNull();
  });

  it("is an L3 line: shown in Advanced mode, not in Simple", () => {
    panel("pastix", "simple");
    expect(screen.queryByTestId("run-threads")).toBeNull();
  });

  it("carries no verdict and no money word", () => {
    for (const solver of ["pastix", "spooles", "iterative_cholesky", "iterative_scaling"] as const) {
      const { value, hint } = threadsText(solver);
      expect(`${value} ${hint}`).not.toMatch(/\b(pass|fail|compliant|cost|price|charge|credit)\w*/i);
    }
  });
});
