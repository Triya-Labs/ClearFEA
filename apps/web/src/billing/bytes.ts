// SPDX-License-Identifier: AGPL-3.0-or-later
// Stored sizes on the Usage page (M8.6, ADR-086): binary units, as the storage limit is per GiB.
// The words are the shared ones (packages/spec/src/storage.ts, M23.5), which the API's refusal
// over the limit uses too.

export { sizeText as bytes } from "@clearfea/spec";
