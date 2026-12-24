// SPDX-License-Identifier: AGPL-3.0-or-later
// The first-run overlay (SPEC 13.9, M19.14a, ADR-197): a new user who opens the tutorial example
// from its "start here" mark gets a copy of it in their projects and a short guided tour of it:
// look at the geometry, check the material, see the support and the load, press Run, read the
// result, make the report. Each step opens the tree item it talks about, so the panel on the right
// and the workspace are those of the step. What the steps say and when each lets the user go on
// are worked out here, without React, so that the unit tests can hold them.

import type { RunView, SimulationSpec } from "@clearfea/spec";

/** The steps of the tour, in order. */
export const FIRST_RUN_STEPS = ["geometry", "material", "setup", "run", "result", "report"] as const;

export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number];

/** Where the run the user started during the tour stands; "none" before they press Run. */
export type TourRun = "none" | "solving" | "succeeded" | "ended";

/** The run the user started during the tour: the newest run that was not there when it began. */
export function tourRunOf(runs: readonly RunView[], before: ReadonlySet<string>): RunView | null {
  return runs.find((run) => !before.has(run.id)) ?? null;
}

/** Where a run stands, for the tour. */
export function tourRunState(run: RunView | null): TourRun {
  if (run === null) return "none";
  if (run.status === "solving") return "solving";
  return run.status === "succeeded" ? "succeeded" : "ended";
}

/**
 * The tree item a step opens: the geometry, the first material, the first support (the setup step
 * shows the load from its card), the simulation control, the run, the report. Null when the
 * setup has no such item, and the step then opens nothing.
 */
export function stepItem(step: FirstRunStep, spec: SimulationSpec): string | null {
  switch (step) {
    case "geometry":
      return "geometry";
    case "material":
      return spec.materials[0]?.id ?? "materials";
    case "setup":
      return spec.supports[0]?.id ?? "supports";
    case "run":
      return "control";
    case "result":
      return "run";
    case "report":
      return "report";
  }
}

/** The load the setup step's card can show, when the setup has one. */
export function stepLoad(spec: SimulationSpec): string | null {
  return spec.loads[0]?.id ?? null;
}

export interface StepCard {
  title: string;
  /** What to look at or do, in a sentence or two. */
  text: string;
  /** Why the step cannot be left forward yet, or null when it can. */
  waiting: string | null;
}

/** What a step's card says, given where the tour's run stands. */
export function stepCard(step: FirstRunStep, run: TourRun): StepCard {
  switch (step) {
    case "geometry":
      return {
        title: "Look at the geometry",
        text: "This is the tutorial's model, a steel plate with a hole in the middle, now a project of your own. Drag in the viewer to turn it, scroll to zoom, and right-drag to move it.",
        waiting: null,
      };
    case "material":
      return {
        title: "Check the material",
        text: "The plate is carbon steel. A linear static run needs its Young's modulus and Poisson's ratio, shown on the right with the units they were entered in.",
        waiting: null,
      };
    case "setup":
      return {
        title: "See the support and the load",
        text: "One end of the plate is held fixed, and the other end is pulled along its length. The faces each one acts on are highlighted in the viewer.",
        waiting: null,
      };
    case "run":
      return {
        // The copy holds the example's run, so the Solver panel's button reads "Run again" (M22.24).
        title: "Press Run again",
        text: "Your copy already holds the example's run. The panel on the right gives the estimate of another: press Run again there to solve the plate on the server yourself; the tour waits for it. The panel may list a few elements outside the mesh's warning limits: they do not stop the run.",
        waiting: run === "none" ? "Press Run again on the right to go on." : null,
      };
    case "result":
      return run === "succeeded"
        ? {
            title: "Read the result",
            text: "The colours show the von Mises stress, highest at the sides of the hole: about three times the stress away from it. Min and max in the viewer's toolbar marks the largest value; Run results on the right lists it.",
            waiting: null,
          }
        : run === "ended"
          ? {
              title: "Read the result",
              text: "The run ended without results. Its panel on the right says why; you can go on to the report of the example's own results.",
              waiting: null,
            }
          : {
              title: "Read the result",
              text: "Your run is solving. Its progress shows on the right, and its result opens here when it has finished.",
              waiting: "The result opens when the run has finished.",
            };
    case "report":
      return {
        title: "Make the report",
        text: "Press Make the report on the right. It is drawn from the latest solved run and offered as a Word file and a PDF.",
        waiting: null,
      };
  }
}

/** The step after one, or null after the last. */
export function nextStep(step: FirstRunStep): FirstRunStep | null {
  return FIRST_RUN_STEPS[FIRST_RUN_STEPS.indexOf(step) + 1] ?? null;
}

/** The step before one, or null before the first. */
export function previousStep(step: FirstRunStep): FirstRunStep | null {
  const at = FIRST_RUN_STEPS.indexOf(step);
  return at <= 0 ? null : (FIRST_RUN_STEPS[at - 1] ?? null);
}

/**
 * The step the tour moves to by itself as the run goes on: pressing Run (in its panel or on the
 * ribbon) leaves the Run step for the result, once for each run (`movedFor` is the run it last
 * moved for), so Back from the result to the Run step stays there; otherwise the step stays.
 */
export function stepAfterRun(step: FirstRunStep, runId: string | null, movedFor: string | null): FirstRunStep {
  return step === "run" && runId !== null && runId !== movedFor ? "result" : step;
}
