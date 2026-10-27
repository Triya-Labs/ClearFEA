// SPDX-License-Identifier: AGPL-3.0-or-later
// The part of occt-import-js 0.0.23 (an Emscripten module, no types of its own) that
// stepWorker.ts calls (M16.3).
declare module "occt-import-js" {
  /** Module overrides; stepWorker.ts gives instantiateWasm to load the wasm file itself. */
  type Overrides = {
    instantiateWasm?: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => object;
  };
  const occtimportjs: (overrides?: Overrides) => Promise<unknown>;
  export default occtimportjs;
}
