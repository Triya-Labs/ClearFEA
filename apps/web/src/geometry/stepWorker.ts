// SPDX-License-Identifier: AGPL-3.0-or-later
// Web worker that reads a STEP file with OpenCASCADE compiled to WebAssembly (occt-import-js
// 0.0.23, LGPL-2.1, pinned; M16.3, ADR-117, ADR-140), so a large file does not hold up the page.
// It answers one message, the file's bytes, with the preview (stepPreview.ts) or the reason the
// file is refused; the wasm file is fetched once per worker from the app's own assets.

import occtimportjs from "occt-import-js";
import wasmUrl from "occt-import-js/dist/occt-import-js.wasm?url";
import { headerUnit, looksLikeStep, type OcctResult, previewOf, type StepPreview } from "./stepPreview";

/** The preview, the reason the file is refused, or why the browser could not read it at all
 * (too little memory, say), which leaves the verdict to the server's import. */
export type StepWorkerReply =
  | { kind: "preview"; preview: StepPreview }
  | { kind: "refused"; problem: string }
  | { kind: "unavailable"; why: string };

type Occt = { ReadStepFile: (content: Uint8Array, params: Record<string, unknown> | null) => OcctResult };

let occt: Promise<Occt> | null = null;

function load(): Promise<Occt> {
  occt ??= occtimportjs({
    // Fetched and compiled here: the module's own loader does not know a module worker.
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) {
      void WebAssembly.instantiateStreaming(fetch(wasmUrl), imports).then((compiled) => done(compiled.instance));
      return {};
    },
  }) as Promise<Occt>;
  return occt;
}

function reply(message: StepWorkerReply, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(message, transfer);
}

self.onmessage = async (event: MessageEvent<ArrayBuffer>) => {
  const bytes = new Uint8Array(event.data);
  // The header and the unit are read from the text; a binary file is refused as the API refuses it.
  const text = new TextDecoder("latin1").decode(bytes);
  if (!looksLikeStep(text.slice(0, 256))) {
    reply({
      kind: "refused",
      problem: "This is not a STEP file: it does not start with ISO-10303-21. Export the part from your CAD system as STEP (.step or .stp).",
    });
    return;
  }
  try {
    const result = (await load()).ReadStepFile(bytes, { linearUnit: "meter" });
    const preview = previewOf(result, headerUnit(text));
    if (typeof preview === "string") reply({ kind: "refused", problem: preview });
    else reply({ kind: "preview", preview }, [preview.mesh.positions.buffer, preview.mesh.indices.buffer]);
  } catch (error) {
    reply({ kind: "unavailable", why: String(error) });
  }
};
