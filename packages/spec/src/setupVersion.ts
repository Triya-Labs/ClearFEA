// SPDX-License-Identifier: AGPL-3.0-or-later
// The version of a simulation's stored setup (M24.37, ADR-407): what a save names as the setup its
// edit started from, so that a setup changed meanwhile in another tab or window is not written
// over. It is worked out from the setup itself and the preparation its tags belong to, by the
// browser and by the API alike, and is stored nowhere: a rename or a mesh made on the simulation
// leaves it, whoever wrote the setup it follows, and a setup put back as it was has its version
// again. Pure: no storage.

import { type FingerprintTopology, withFingerprints } from "./fingerprints";
import type { SimulationSpec } from "./generated";
import { withSelections } from "./selections";
import { canonicalJson } from "./simulation";
import { crc32 } from "./zip";

/**
 * A setup as a save stores it: every item scoped by a saved selection holding its selection's tags
 * (ADR-231), and every tag with its fingerprint (SPEC 3.4 rule 1).
 */
export function storedSetup(spec: SimulationSpec, topology: FingerprintTopology): SimulationSpec {
  return withFingerprints(withSelections(spec), topology);
}

/**
 * The version of a setup as it is stored, on the preparation it is set up on: the CRC-32 and the
 * length of its JSON with the keys sorted. Two setups that differ have the same version about once
 * in four thousand million pairs of the same length, and a save is then taken as it was before.
 * A page opened before a release works it out as that release did: worked out in another way, every
 * page open then would be refused its next save as another tab's, until the page itself is loaded again.
 */
export function setupVersion(stored: SimulationSpec, preparationId: string | null | undefined): string {
  const bytes = new TextEncoder().encode(canonicalJson([preparationId ?? null, stored]));
  return `${crc32(0, bytes).toString(16).padStart(8, "0")}-${bytes.length}`;
}
