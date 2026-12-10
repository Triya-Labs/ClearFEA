// SPDX-License-Identifier: AGPL-3.0-or-later
// The Results tab's own groups (M17.1, ADR-118): what the result view shows (the quantity, its
// components and the shape, or a modal run's mode and shape), the legend (colours, number of
// bands and the range panel), the animation, capture, the viewer's cut plane, saved views and
// probes, the result tools (statistics, iso-surface, threshold) and the run's export files
// (ADR-118). They change only what is drawn: the run's values stay as solved.
//
// Since M19.1 the commands and lists are entries of the command registry (`../commands/`,
// SPEC 13.3). This component holds what they need of the run shown (its view, the file being
// prepared, the recording) and draws the run's groups from the registry through the layout table.

import type { RunView } from "@clearfea/spec";
import { type MutableRefObject, useState } from "react";
import { RIBBON_LAYOUT } from "../commands/layout";
import { command, needsRun } from "../commands/registry";
import type { ResultContext } from "../commands/types";
import { saveBlob } from "../saveBlob";
import { type ExportKind, exportRun } from "../setup/RunExport";
import type { ResultChoice } from "../setup/RunPanel";
import { useToast } from "../ui/Toasts";
import type { ExportUnits } from "../viewer/resultExport";
import { CommandGroup } from "./Ribbon";
import type { ResultPanel, ViewerCapture, ViewerTools } from "./Viewer";

/** The groups of the run shown, in the layout table's order, with the registry's entries of each. */
const GROUPS = RIBBON_LAYOUT.flatMap((tab) => tab.groups).flatMap((group) => {
  const entries = group.commands.map(command);
  return needsRun(entries) ? [{ label: group.label, entries }] : [];
});

/** A file name from what is drawn: lower case, words joined by hyphens. */
export function captureName(name: string, extension: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `clearfea-${slug === "" ? "result" : slug}.${extension}`;
}

export function ResultRibbon({
  run,
  choice,
  onChange,
  panels,
  onPanelsChange,
  capture,
  tools,
  units,
}: {
  run: RunView;
  /** The choice as the run can show it (runChoice). */
  choice: ResultChoice;
  onChange: (next: Partial<ResultChoice>) => void;
  panels: ReadonlySet<ResultPanel>;
  onPanelsChange: (next: Set<ResultPanel>) => void;
  /** The viewer's capture of what it draws (M17.2). */
  capture: MutableRefObject<ViewerCapture | null>;
  /** The viewer's cut plane, saved views and probes (close of M17). */
  tools: MutableRefObject<ViewerTools | null>;
  /** The units the results are shown in, for the CSV files. */
  units: ExportUnits;
}) {
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [recording, setRecording] = useState(false);
  const toast = useToast();
  const problem = (text: string) => toast.show(text, "problem");
  const takeScreenshot = async () => {
    const now = capture.current;
    if (now === null) return problem("Wait until the results are drawn, then take the screenshot.");
    try {
      const file = captureName(now.name, "png");
      saveBlob(await now.screenshot(), file);
      toast.show(`Screenshot saved as ${file}.`);
    } catch (error) {
      problem(error instanceof Error ? error.message : "The browser could not make the screenshot. Try again.");
    }
  };
  const recordVideo = async () => {
    const now = capture.current;
    if (now === null) return problem("Wait until the results are drawn, then record the video.");
    setRecording(true);
    const video = await now.record();
    setRecording(false);
    if (typeof video === "string") return problem(video);
    const file = captureName(now.name, "webm");
    saveBlob(video, file);
    toast.show(`Video saved as ${file}.`);
  };
  const save = (kind: ExportKind) => {
    const result = run.result;
    if (result === null || result === undefined) return;
    setExporting(kind);
    exportRun(kind, run, result, units)
      .then((file) => toast.show(`Saved ${file}.`))
      .catch((error: unknown) => problem(error instanceof Error ? error.message : String(error)))
      .finally(() => setExporting(null));
  };
  const toggle = (panel: ResultPanel) => {
    const next = new Set(panels);
    if (next.has(panel)) next.delete(panel);
    else next.add(panel);
    onPanelsChange(next);
  };
  const context: ResultContext = {
    run,
    choice,
    onChange,
    panels,
    toggle,
    tools,
    exporting,
    recording,
    screenshot: () => void takeScreenshot(),
    record: () => void recordVideo(),
    save,
  };
  return (
    <>
      {GROUPS.map((group) => (
        <CommandGroup key={group.label} label={group.label} entries={group.entries} context={context} />
      ))}
    </>
  );
}
