// SPDX-License-Identifier: AGPL-3.0-or-later
// The model sizes of docs/LIMITATIONS.md section 4 and docs/SELF_HOSTING.md (M24.34, ADR-398) are what the estimator gives:
// a refit of its laws, or another default of the standard lane, fails here until the page's rows
// are written again. The page's other figures are held by worker/tests/test_limitations_page.py.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { estimatorTable, largestModel, type RunKind, runSolvers, SOLVER_LABELS, SOLVERS, type Solver, solidBlock } from "@clearfea/spec";

const text = (name: string) => readFileSync(join(import.meta.dirname, "../../../docs", name), "utf8").replace(/\s+/g, " ");
const PAGE = text("LIMITATIONS.md");
const count = (n: number) => n.toLocaleString("en-US");
const memoryBytes = estimatorTable.limitMemoryBytes;
/** The standard lane's longest estimate, as the page gives it (the Python test holds it to the setting's default). */
const seconds = Number(/in the standard lane \(up to (\d+) s\)/.exec(PAGE)?.[1]);

function cell(solver: Solver, kind: RunKind): string {
  if (!runSolvers(kind).includes(solver)) return "Not offered";
  const { dofs, elements } = largestModel(solidBlock(solver, 2, kind), solver, kind, { seconds, memoryBytes });
  return `${count(dofs)} (${count(elements)})`;
}

describe("the sizes on the known limitations page", () => {
  it("are the largest solid block of each solver and analysis in the default standard lane", () => {
    expect(seconds).toBeGreaterThan(0);
    for (const solver of SOLVERS) {
      const name = solver === "pastix" ? `${SOLVER_LABELS[solver]} (the default)` : SOLVER_LABELS[solver];
      const cells = [cell(solver, { analysis: "linear_static" }), cell(solver, { analysis: "steady_thermal" }), cell(solver, { analysis: "modal", modes: 10 })];
      expect(PAGE).toContain(`| ${name} | ${cells.join(" | ")} |`);
    }
  });

  it("say the largest model each solver was measured to solve, whatever the memory", () => {
    const most = (solver: Solver) => count(largestModel(solidBlock(solver, 2), solver).dofs);
    expect(most("iterative_scaling")).toBe(most("iterative_cholesky"));
    expect(PAGE).toContain(
      `about ${most("pastix")} degrees of freedom with PaStiX, ${most("spooles")} with SPOOLES and ${most("iterative_cholesky")} with the iterative solvers`,
    );
  });
});

describe("the sizes in the self-hosting guide", () => {
  it("are the largest solid block of each solver and analysis in a 17 GB slot, by memory alone", () => {
    const guide = text("SELF_HOSTING.md");
    const size = (solver: Solver, kind: RunKind) => {
      const { dofs, elements } = largestModel(solidBlock(solver, 2, kind), solver, kind, { memoryBytes });
      return `${count(dofs)} (${count(elements)})`;
    };
    const both = (solver: Solver) => `${size(solver, { analysis: "linear_static" })} | ${size(solver, { analysis: "steady_thermal" })}`;
    expect(guide).toContain(`| PaStiX (default) | ${both("pastix")} |`);
    expect(guide).toContain(`| SPOOLES | ${both("spooles")} |`);
    expect(both("iterative_scaling")).toBe(both("iterative_cholesky"));
    expect(guide).toContain(`| Iterative Cholesky and iterative scaling | ${both("iterative_cholesky")} |`);
    for (const modes of [1, 100]) {
      expect(guide).toContain(`| SPOOLES, modal analysis (the only solver for modal) | ${size("spooles", { analysis: "modal", modes })} |`);
    }
  });
});
