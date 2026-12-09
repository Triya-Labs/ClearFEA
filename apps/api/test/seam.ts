// SPDX-License-Identifier: AGPL-3.0-or-later
// The seam a test passes where it calls a function directly: the open defaults, with nothing
// deferred, so a hook has run when the call returns.
import { openDefaults } from "../src/extensions";
import type { Seam } from "../src/seam";

export const OPEN: Seam = { ext: openDefaults, waitUntil: null };

/** Nobody in particular: what the checks are told of a request that says nothing. */
export const NO_META = { ip: null, country: null, userAgent: null };
