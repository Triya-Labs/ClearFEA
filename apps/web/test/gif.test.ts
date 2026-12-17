// SPDX-License-Identifier: AGPL-3.0-or-later
// The GIF writer (M21.11, ADR-307), read back with a decoder written here from the GIF89a
// specification (its LZW as appendix F gives it, the decoder widening its codes once its table
// fills the current width), so that the writer is not checked against itself.

import { describe, expect, it } from "vitest";
import { encodeGif, type GifFrame, paletteOf } from "../src/viewer/gif";

type Decoded = {
  width: number;
  height: number;
  palette: Uint8Array;
  loops: boolean;
  frames: { delay: number; indices: Uint8Array }[];
};

/** Decodes the GIFs the writer makes: a global colour table, any extensions, full frames. */
function decode(bytes: Uint8Array): Decoded {
  let at = 0;
  const byte = () => bytes[at++] as number;
  const word = () => byte() | (byte() << 8);
  const take = (n: number) => {
    const out = bytes.slice(at, at + n);
    at += n;
    return out;
  };
  const text = (n: number) => String.fromCharCode(...take(n));
  expect(text(6)).toBe("GIF89a");
  const width = word();
  const height = word();
  const flags = byte();
  byte();
  byte();
  expect(flags & 0x80).toBe(0x80);
  const size = 2 ** ((flags & 7) + 1);
  const palette = take(3 * size);
  const blocks = () => {
    const out: number[] = [];
    for (let n = byte(); n > 0; n = byte()) for (let i = 0; i < n; i++) out.push(byte());
    return out;
  };
  let loops = false;
  let delay = 0;
  const frames: Decoded["frames"] = [];
  for (;;) {
    const kind = byte();
    if (kind === 0x3b) break;
    if (kind === 0x21) {
      const label = byte();
      const data = blocks();
      if (label === 0xff && String.fromCharCode(...data.slice(0, 11)) === "NETSCAPE2.0") loops = true;
      if (label === 0xf9) delay = (data[1] as number) | ((data[2] as number) << 8);
      continue;
    }
    expect(kind).toBe(0x2c);
    expect([word(), word(), word(), word(), byte()]).toEqual([0, 0, width, height, 0]);
    const minimum = byte();
    const data = blocks();
    frames.push({ delay, indices: lzw(data, minimum, width * height) });
  }
  return { width, height, palette, loops, frames };
}

function lzw(data: number[], minimum: number, count: number): Uint8Array {
  const clear = 1 << minimum;
  const end = clear + 1;
  const out = new Uint8Array(count);
  let filled = 0;
  let table: number[][] = [];
  const reset = () => {
    table = Array.from({ length: clear }, (_, k) => [k]);
    table.push([], []);
  };
  reset();
  let width = minimum + 1;
  let previous: number[] | null = null;
  let bit = 0;
  for (;;) {
    let code = 0;
    for (let i = 0; i < width; i++, bit++) code |= (((data[bit >> 3] ?? 0) >> (bit & 7)) & 1) << i;
    if (code === clear) {
      reset();
      width = minimum + 1;
      previous = null;
      continue;
    }
    if (code === end) break;
    let entry: number[];
    if (code < table.length) entry = table[code] as number[];
    else if (code === table.length && previous !== null) entry = [...previous, previous[0] as number];
    else throw new Error(`code ${code} past the table of ${table.length}`);
    for (const k of entry) out[filled++] = k;
    if (previous !== null && table.length < 4096) table.push([...previous, entry[0] as number]);
    if (table.length === 1 << width && width < 12) width++;
    previous = entry;
  }
  expect(filled).toBe(count);
  return out;
}

function frame(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): GifFrame {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      rgba.set([r, g, b, 255], 4 * (y * width + x));
    }
  }
  return { width, height, rgba };
}

describe("the GIF writer", () => {
  it("keeps a picture of few colours exactly, frame by frame, looping", () => {
    const colours: [number, number, number][] = [
      [255, 255, 255],
      [68, 1, 84],
      [253, 231, 37],
      [33, 145, 140],
    ];
    const frames = [0, 1, 2].map((shift) => frame(37, 23, (x, y) => colours[(x + y + shift) % 4] as [number, number, number]));
    const gif = decode(encodeGif(frames, 8));
    expect([gif.width, gif.height, gif.loops, gif.frames.length]).toEqual([37, 23, true, 3]);
    expect(gif.frames.map((f) => f.delay)).toEqual([8, 8, 8]);
    gif.frames.forEach((f, k) => {
      for (let p = 0; p < f.indices.length; p++) {
        const i = f.indices[p] as number;
        const x = p % 37;
        const y = Math.floor(p / 37);
        const want = colours[(x + y + k) % 4] as number[];
        // A colour stands for its five-bit box, the mean of its pixels: exact here.
        expect([...gif.palette.slice(3 * i, 3 * i + 3)]).toEqual(want);
      }
    });
  });

  it("writes a picture of many colours past the table's 4096 codes, each pixel near its colour", () => {
    // A smooth gradient of 300 x 200 pixels: thousands of colours, codes of every width and
    // several clear codes.
    const frames = [frame(300, 200, (x, y) => [Math.round((255 * x) / 299), Math.round((255 * y) / 199), (x * y) % 256])];
    const gif = decode(encodeGif(frames, 1));
    // A delay of less than two hundredths reads as none in browsers: two at least.
    expect(gif.frames[0]?.delay).toBe(2);
    const { rgba } = frames[0] as GifFrame;
    let worst = 0;
    const indices = gif.frames[0]?.indices ?? new Uint8Array();
    for (let p = 0; p < indices.length; p++) {
      const i = indices[p] as number;
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs((gif.palette[3 * i + c] as number) - (rgba[4 * p + c] as number)));
    }
    // 256 colours for a cube of colours: no pixel more than a quarter of the range off.
    expect(worst).toBeLessThan(64);
  });

  it("gives each colour of a small picture its own entry", () => {
    const { palette, lookup } = paletteOf([frame(2, 1, (x) => (x === 0 ? [255, 0, 0] : [0, 0, 255]))]);
    const red = lookup[31 << 10] as number;
    const blue = lookup[31] as number;
    expect(red).not.toBe(blue);
    expect([...palette.slice(3 * red, 3 * red + 3)]).toEqual([255, 0, 0]);
    expect([...palette.slice(3 * blue, 3 * blue + 3)]).toEqual([0, 0, 255]);
  });

  it("refuses frames of different sizes", () => {
    expect(() => encodeGif([frame(2, 2, () => [0, 0, 0]), frame(3, 2, () => [0, 0, 0])], 8)).toThrow("size of the first");
    expect(() => encodeGif([], 8)).toThrow("at least one frame");
  });
});
