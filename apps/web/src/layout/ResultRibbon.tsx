// SPDX-License-Identifier: AGPL-3.0-or-later
// What the registry's commands of a finished run's results need of the run shown (M17.1,
// ADR-118; M19.1): its view, the file being prepared and the recording, with the screenshot, the
// video and the export files they start. The commands themselves are entries of the command
// registry (`../commands/results.tsx`, SPEC 13.3), which the ribbon draws in the Results
// workspace; this hook gives them their context while a run with results is shown (M19.2a).

import type { RunView } from "@clearfea/spec";
import { type MutableRefObject, useState } from "react";
import type { ResultContext } from "../commands/types";
import { saveBlob } from "../saveBlob";
import { type ExportKind, exportRun } from "../setup/RunExport";
import type { ResultChoice } from "../setup/RunPanel";
import { useToast } from "../ui/Toasts";
import type { ExportUnits } from "../viewer/resultExport";
import type { ResultPanel, ViewerCapture, ViewerTools } from "./Viewer";

/** A file name from what is drawn: lower case, words joined by hyphens. */
export function captureName(name: string, extension: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `clearfea-${slug === "" ? "result" : slug}.${extension}`;
}

/**
 * The context of the result commands for the run shown, or null when no run with results is
 * shown. What is being prepared or recorded is kept here, so it outlives a change of tab.
 */
export function useResultCommands({
  run,
  choice,
  onChange,
  panels,
  onPanelsChange,
  capture,
  tools,
  units,
}: {
  /** The run shown when it has results, else null. */
  run: RunView | null;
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
}): ResultContext | null {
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
  // One cycle of the moving shape as a GIF (SPEC 11.9; M21.11, ADR-307).
  const recordGif = async () => {
    const now = capture.current;
    if (now === null) return problem("Wait until the results are drawn, then save the GIF.");
    setRecording(true);
    const gif = await now.gif();
    setRecording(false);
    if (typeof gif === "string") return problem(gif);
    const file = captureName(now.name, "gif");
    saveBlob(gif, file);
    toast.show(`GIF saved as ${file}.`);
  };
  const save = (kind: ExportKind) => {
    const result = run?.result;
    if (run === null || result === null || result === undefined) return;
    setExporting(kind);
    exportRun(kind, run, result, units, choice.set)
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
  if (run === null) return null;
  return {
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
    gif: () => void recordGif(),
    save,
  };
}
