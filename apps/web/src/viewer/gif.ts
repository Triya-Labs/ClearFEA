// SPDX-License-Identifier: AGPL-3.0-or-later
// An animated GIF of the result view's moving shape (SPEC 11.9; M21.11, ADR-307), written in the
// browser: GIF89a (the format's 1990 specification), one palette of 256 colours for every frame
// so that a band keeps its colour from frame to frame, LZW-compressed frames, and the NETSCAPE2.0
// application extension that makes viewers play it in a loop. Nothing leaves the browser.
//
// The palette is made by median cut (Heckbert, "Color image quantization for frame buffer
// display", 1982) over the colours of every frame counted at five bits a channel: the box of
// colours with the most pixels along its longest side is split at its median until there are
// 256 boxes, and each box's colour is the mean of its pixels. A picture of 256 colours or fewer
// keeps them exactly.

/** One frame: its pixels as RGBA, row by row from the top left, as a canvas gives them. */
export type GifFrame = { width: number; height: number; rgba: Uint8ClampedArray | Uint8Array };

/** A 15-bit colour: five bits of red, green and blue. */
const bin = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

type Box = { bins: number[]; count: number };

/** The palette and, for each 15-bit colour, its entry in the palette. */
export function paletteOf(frames: readonly GifFrame[], size = 256): { palette: Uint8Array; lookup: Uint8Array } {
  const counts = new Uint32Array(32768);
  const sums = new Float64Array(32768 * 3);
  for (const { rgba } of frames) {
    for (let i = 0; i < rgba.length; i += 4) {
      const r = rgba[i] ?? 0;
      const g = rgba[i + 1] ?? 0;
      const b = rgba[i + 2] ?? 0;
      const k = bin(r, g, b);
      counts[k] = (counts[k] ?? 0) + 1;
      sums[3 * k] = (sums[3 * k] ?? 0) + r;
      sums[3 * k + 1] = (sums[3 * k + 1] ?? 0) + g;
      sums[3 * k + 2] = (sums[3 * k + 2] ?? 0) + b;
    }
  }
  const used: number[] = [];
  for (let k = 0; k < counts.length; k++) if ((counts[k] ?? 0) > 0) used.push(k);
  const channel = (k: number, c: number) => (k >> (10 - 5 * c)) & 31;
  const boxes: Box[] = [{ bins: used, count: used.reduce((sum, k) => sum + (counts[k] ?? 0), 0) }];
  while (boxes.length < size) {
    // The box with the most pixels that can still be split.
    let pick = -1;
    for (let b = 0; b < boxes.length; b++) {
      const box = boxes[b] as Box;
      if (box.bins.length > 1 && (pick < 0 || box.count > (boxes[pick] as Box).count)) pick = b;
    }
    if (pick < 0) break;
    const box = boxes[pick] as Box;
    let widest = 0;
    let spread = -1;
    for (let c = 0; c < 3; c++) {
      let lo = 31;
      let hi = 0;
      for (const k of box.bins) {
        const v = channel(k, c);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (hi - lo > spread) {
        spread = hi - lo;
        widest = c;
      }
    }
    box.bins.sort((a, b) => channel(a, widest) - channel(b, widest) || a - b);
    // Split where half the box's pixels lie on each side, never leaving a side empty.
    let seen = 0;
    let at = 1;
    for (let i = 0; i < box.bins.length - 1; i++) {
      seen += counts[box.bins[i] as number] ?? 0;
      at = i + 1;
      if (seen * 2 >= box.count) break;
    }
    const low = box.bins.slice(0, at);
    const high = box.bins.slice(at);
    const tally = (bins: number[]) => bins.reduce((sum, k) => sum + (counts[k] ?? 0), 0);
    boxes.splice(pick, 1, { bins: low, count: tally(low) }, { bins: high, count: tally(high) });
  }
  const palette = new Uint8Array(size * 3);
  const lookup = new Uint8Array(32768);
  boxes.forEach((box, entry) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const k of box.bins) {
      r += sums[3 * k] ?? 0;
      g += sums[3 * k + 1] ?? 0;
      b += sums[3 * k + 2] ?? 0;
      lookup[k] = entry;
    }
    const n = Math.max(1, box.count);
    palette[3 * entry] = Math.round(r / n);
    palette[3 * entry + 1] = Math.round(g / n);
    palette[3 * entry + 2] = Math.round(b / n);
  });
  return { palette, lookup };
}

/** Bytes written as they come, in pieces. */
class Bytes {
  private parts: Uint8Array[] = [];
  private buffer = new Uint8Array(65536);
  private length = 0;
  byte(value: number): void {
    if (this.length === this.buffer.length) this.flush();
    this.buffer[this.length++] = value & 255;
  }
  word(value: number): void {
    this.byte(value);
    this.byte(value >> 8);
  }
  bytes(values: ArrayLike<number>): void {
    for (let i = 0; i < values.length; i++) this.byte(values[i] ?? 0);
  }
  text(value: string): void {
    for (let i = 0; i < value.length; i++) this.byte(value.charCodeAt(i));
  }
  private flush(): void {
    this.parts.push(this.buffer.slice(0, this.length));
    this.length = 0;
  }
  done(): Uint8Array<ArrayBuffer> {
    this.flush();
    const out = new Uint8Array(this.parts.reduce((sum, p) => sum + p.length, 0));
    let at = 0;
    for (const part of this.parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
}

/** A frame's palette indices compressed by GIF's LZW (specification, appendix F) with 8-bit
 * codes to start with, in data sub-blocks of at most 255 bytes, ended by an empty one. */
function writeLzw(out: Bytes, indices: Uint8Array): void {
  const minimum = 8;
  const clear = 1 << minimum;
  const end = clear + 1;
  out.byte(minimum);
  let block: number[] = [];
  let bits = 0;
  let pending = 0;
  const emit = (code: number, width: number) => {
    pending |= code << bits;
    bits += width;
    while (bits >= 8) {
      block.push(pending & 255);
      pending >>>= 8;
      bits -= 8;
      if (block.length === 255) {
        out.byte(255);
        out.bytes(block);
        block = [];
      }
    }
  };
  // The table maps (prefix code << 8 | next index) to a code.
  let table = new Map<number, number>();
  let next = end + 1;
  let width = minimum + 1;
  emit(clear, width);
  let prefix = indices.length > 0 ? (indices[0] as number) : -1;
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i] as number;
    const key = (prefix << 8) | k;
    const found = table.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix, width);
    if (next < 4096) {
      table.set(key, next);
      // A decoder widens its codes one code later than the table's size says (it adds each
      // entry a step behind), so the encoder widens once the code just added needs the bits.
      if (next === 1 << width && width < 12) width++;
      next++;
    } else {
      emit(clear, width);
      table = new Map();
      next = end + 1;
      width = minimum + 1;
    }
    prefix = k;
  }
  if (prefix >= 0) emit(prefix, width);
  emit(end, width);
  if (bits > 0) block.push(pending & 255);
  for (let i = 0; i < block.length; i += 255) {
    const piece = block.slice(i, i + 255);
    out.byte(piece.length);
    out.bytes(piece);
  }
  out.byte(0);
}

/**
 * The frames as one looping GIF, each shown for `delay` hundredths of a second. Every frame must
 * be the size of the first.
 */
export function encodeGif(frames: readonly GifFrame[], delay: number): Uint8Array<ArrayBuffer> {
  const first = frames[0];
  if (first === undefined) throw new Error("A GIF needs at least one frame.");
  const { width, height } = first;
  if (frames.some((f) => f.width !== width || f.height !== height || f.rgba.length !== width * height * 4)) {
    throw new Error("Every frame of a GIF must be the size of the first.");
  }
  const { palette, lookup } = paletteOf(frames);
  const out = new Bytes();
  out.text("GIF89a");
  out.word(width);
  out.word(height);
  // A global colour table of 2^(7+1) = 256 entries, 8 bits a channel.
  out.byte(0b1111_0111);
  out.byte(0);
  out.byte(0);
  out.bytes(palette);
  // Loop for ever (NETSCAPE2.0, a loop count of 0).
  out.bytes([0x21, 0xff, 11]);
  out.text("NETSCAPE2.0");
  out.bytes([3, 1, 0, 0, 0]);
  const indices = new Uint8Array(width * height);
  for (const { rgba } of frames) {
    // Graphic control extension: each frame replaces the last (disposal 1), shown for `delay`.
    out.bytes([0x21, 0xf9, 4, 0b0000_0100]);
    out.word(Math.max(2, Math.round(delay)));
    out.bytes([0, 0]);
    // Image descriptor: the whole picture, no colour table of its own, not interlaced.
    out.byte(0x2c);
    out.word(0);
    out.word(0);
    out.word(width);
    out.word(height);
    out.byte(0);
    for (let p = 0; p < indices.length; p++) {
      indices[p] = lookup[bin(rgba[4 * p] ?? 0, rgba[4 * p + 1] ?? 0, rgba[4 * p + 2] ?? 0)] ?? 0;
    }
    writeLzw(out, indices);
  }
  out.byte(0x3b);
  return out.done();
}
