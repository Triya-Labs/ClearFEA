// SPDX-License-Identifier: AGPL-3.0-or-later
// The note that a run's setup is no longer the simulation's, on the run's panel (M1.10) and on the
// Report panel, whose report is made of that run (M22.26).
import type { RunView, SimulationSpec } from "@clearfea/spec";
import { HelpMark, Notice } from "../ui";
import { type FrozenContext, sameSpec } from "./spec";

export function SetupChanged({ run, currentSpec, frozen }: { run: RunView; currentSpec: SimulationSpec; frozen: FrozenContext }) {
  if (sameSpec(run.spec, currentSpec, frozen)) return null;
  return (
    <Notice
      kind="info"
      role="note"
      label="Setup changed"
      action={
        <HelpMark
          label="Setup changed"
          text="The setup has changed since this run. Its record and results are for the setup as it was when it started; run again for the current setup."
        />
      }
    >
      Setup changed since this run
    </Notice>
  );
}
