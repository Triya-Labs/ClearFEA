// SPDX-License-Identifier: AGPL-3.0-or-later
// A .vtu file of the export (M3.8, ADR-057) read back by the offsets its XML head gives.

import { expect } from "vitest";

/** A .vtu file read back: its XML head, and each appended array by name. */
export async function readVtu(parts: BlobPart[]) {
  const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
  const marker = new TextEncoder().encode('<AppendedData encoding="raw">\n_');
  let start = -1;
  for (let i = 0; i + marker.length <= bytes.length && start < 0; i++) {
    if (marker.every((b, k) => bytes[i + k] === b)) start = i + marker.length;
  }
  expect(start).toBeGreaterThan(0);
  const head = new TextDecoder().decode(bytes.subarray(0, start));
  const view = new DataView(bytes.buffer);
  const arrays = new Map<string, { type: string; components: number; data: DataView; tag: string }>();
  for (const match of head.matchAll(/<DataArray ([^>]*)\/>/g)) {
    const tag = match[1] ?? "";
    const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
    const offset = Number(attr("offset"));
    const size = Number(view.getBigUint64(start + offset, true));
    arrays.set(attr("Name") ?? "", {
      type: attr("type") ?? "",
      components: Number(attr("NumberOfComponents") ?? 1),
      data: new DataView(bytes.buffer, start + offset + 8, size),
      tag,
    });
  }
  const tail = new TextDecoder().decode(bytes.subarray(bytes.length - 30));
  return { head, arrays, tail };
}
