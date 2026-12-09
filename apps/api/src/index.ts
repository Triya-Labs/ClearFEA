// SPDX-License-Identifier: AGPL-3.0-or-later
// The Worker's main module (wrangler.jsonc): this repository's own build, which runs with the
// open defaults of the extension seam (SPEC 17.14, ADR-165). The routes and the scheduled handler
// are in ./buildWorker.
//
// workerd takes every named export of the main module as a handler, so nothing more is exported
// from here: `buildWorker`, the seam's types and the open defaults are exported from
// ./buildWorker, the package's entry.
import { buildApp, buildWorker } from "./buildWorker";
import { openDefaults } from "./extensions";

/**
 * The open build's routes, which the tests call directly. Built by the same function as the
 * Worker's own on the last line; building only registers routes and holds no state.
 */
export const app = buildApp(openDefaults);

export default buildWorker(openDefaults);
