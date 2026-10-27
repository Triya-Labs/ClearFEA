// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs the STEP preview (stepWorker.ts) for one file (M16.3, ADR-140): a worker per file, ended
// once it answers, so its OpenCASCADE memory is given back.

import { MAX_STEP_BYTES } from "./stepPreview";
import type { StepWorkerReply } from "./stepWorker";

/** Reads `file` in a web worker. A file over the API's limit is refused without reading it. */
export async function checkStep(file: File): Promise<StepWorkerReply> {
  if (file.size > MAX_STEP_BYTES) {
    return {
      kind: "refused",
      problem: `The file is larger than ${MAX_STEP_BYTES / 1e6} MB, the most ClearFEA accepts. Simplify the part or remove bodies you do not need, and export it again.`,
    };
  }
  if (typeof Worker === "undefined") return { kind: "unavailable", why: "This browser cannot run web workers." };
  const buffer = await file.arrayBuffer();
  const worker = new Worker(new URL("./stepWorker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise<StepWorkerReply>((resolve) => {
      worker.onmessage = (event: MessageEvent<StepWorkerReply>) => resolve(event.data);
      worker.onerror = (event) => resolve({ kind: "unavailable", why: event.message || "The STEP reader stopped." });
      worker.postMessage(buffer, [buffer]);
    });
  } finally {
    worker.terminate();
  }
}
