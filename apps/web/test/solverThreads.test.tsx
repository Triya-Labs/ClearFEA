// SPDX-License-Identifier: AGPL-3.0-or-later
// The solver's thread count, read-only (SPEC 2.2.1's L3 thread counts, 13.3's Threads (L3);
// M23.5b, ADR-378): the Solver panel's line says what the server runs each solver on, by the count
// the estimate's answer carries (M24.27, ADR-386), in Advanced mode only, and never offers a field; each run's record says the count it ran on (Setup.test.tsx).

import { emptySimulationSpec, estimateMesh, type LaneLimit, type RunLanes, type Solver, type Topology } from "@clearfea/spec";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeContext } from "../src/commands/modes";
import type { InterfaceMode } from "../src/commands/modes";
import { SimulationControlPanel, threadsText } from "../src/setup/RunPanel";
import type { EstimateState } from "../src/setup/useEstimate";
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

/** The estimate as a server answers it, with the threads it reports for each lane, or none. */
function estimated(lane: RunLanes["lane"], quick?: number, standard?: number): EstimateState {
  const limit = (name: LaneLimit["lane"], threads?: number): LaneLimit => ({
    lane: name,
    admitSeconds: 60,
    stopSeconds: 120,
    memoryBytes: 2 ** 33,
    dofs: 4300,
    elements: 1000,
    ...(threads === undefined ? {} : { threads }),
  });
  return {
    kind: "loaded",
    estimate: { ...estimateMesh(2000, 2, "pastix"), estimator: 1, nodes: 2000, sizes: [], recommended: "medium" },
    lanes: { lane, refusal: lane === null ? "Over." : null, expectedStartSeconds: lane === null ? null : 0, limits: [limit("quick", quick), limit("standard", standard)] },
  };
}

function panel(solver: Solver, mode: InterfaceMode = "advanced", estimate: EstimateState = { kind: "loading" }) {
  return render(
    <ModeContext.Provider value={mode}>
      <SimulationControlPanel
        currentSpec={{ ...emptySimulationSpec("00000000-0000-4000-8000-000000000001", TOPOLOGY), solver }}
        meshName="Mesh 1"
        hasRun={false}
        solving={false}
        blockers={[]}
        onOpen={vi.fn()}
        estimate={estimate}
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
  it("says the count the server reports for the run's slots, set by the server, with why behind its ? mark", () => {
    panel("pastix", "advanced", estimated("standard", 1, 2));
    expect(screen.getByTestId("run-threads").textContent).toBe("2, set by the server");
    expect(helpText("Threads")).toMatch(/^PaStiX runs on the threads its solver slot gives it: 2 in the slots a run of this mesh may go in now, the fewest where they differ\./);
    expect(helpText("Threads")).toMatch(/The run record says how many threads each run used\.$/);
  });

  it("says 1 on a server whose Standard slot runs one thread (M24.27)", () => {
    panel("pastix", "advanced", estimated("standard", 1, 1));
    expect(screen.getByTestId("run-threads").textContent).toBe("1, set by the server");
    expect(helpText("Threads")).toContain("gives it: 1 in the slots");
  });

  it("takes the count of the lane the run would go in, and the standard lane's when it is over both (M24.27)", () => {
    panel("pastix", "advanced", estimated("quick", 1, 2));
    expect(screen.getByTestId("run-threads").textContent).toBe("1, set by the server");
    cleanup();
    panel("pastix", "advanced", estimated(null, 1, 2));
    expect(screen.getByTestId("run-threads").textContent).toBe("2, set by the server");
  });

  it("gives no number before the estimate, from a server that sends none, or from one from before the lanes (M24.27)", () => {
    const older = estimated("standard");
    for (const estimate of [{ kind: "loading" }, { kind: "none" }, older, { ...older, lanes: null }] as EstimateState[]) {
      panel("pastix", "advanced", estimate);
      expect(screen.getByTestId("run-threads").textContent).toBe("Set by the server");
      expect(helpText("Threads")).toMatch(/^PaStiX runs on the threads its solver slot gives it\. The number is shown here once/);
      cleanup();
    }
  });

  it("says every other solver runs on one thread, and why", () => {
    panel("spooles");
    expect(screen.getByTestId("run-threads").textContent).toBe("1");
    expect(helpText("Threads")).toMatch(/^SPOOLES always runs on 1 thread: on more, its results are not always the same/);
    expect(threadsText("iterative_cholesky", 2).value).toBe("1");
    expect(threadsText("iterative_scaling", 2).hint).toMatch(/it was measured on 1, and is held to it\. PaStiX alone runs on more\.$/);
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
      for (const slotThreads of [2, null]) {
        const { value, hint } = threadsText(solver, slotThreads);
        expect(`${value} ${hint}`).not.toMatch(/\b(pass|fail|compliant|cost|price|charge|credit)\w*/i);
      }
    }
  });
});
