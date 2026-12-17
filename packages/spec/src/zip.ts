// SPDX-License-Identifier: AGPL-3.0-or-later
// A ZIP archive written as it is sent (M24.4, SPEC 14.5, ADR-278): the data download's archive,
// whose files are streamed from the file store one after another, so that the Worker never holds
// more than a piece of one file. Kept here since M21.11 (ADR-307), where the API's run bundle and
// the browser's VTU bundle (apps/web/src/viewer/vtu.ts) write the same archives. Every entry is
// stored, not compressed (STEP files, meshes and results gain little, and compressing would cost
// the Worker's processor time); its CRC-32 is
// worked out as its bytes pass and written after them, in a data descriptor (APPNOTE 6.3.10,
// section 4.3.9), since a header is sent before its file's bytes are read. Sizes and offsets past
// 4 GiB, and more than 65,534 entries, take the ZIP64 records (section 4.3.14 to 4.3.16, 4.5.3),
// and only then, so that an archive of the usual size is a plain ZIP for every reader. Names are
// UTF-8 (general purpose flag bit 11). It needs the web's streams and text encoder, which the
// Worker's runtime and the browser both have (this package's own check reads the DOM's types).

/** One file of the archive. */
export interface ZipEntry {
  /** Its path in the archive, folders separated by "/". */
  path: string;
  /** When it was last changed; kept to two seconds, as UTC (the format has no time zone). */
  modified: Date;
  /** Its bytes, or a stream that gives exactly `size` bytes. */
  content: Uint8Array | { stream: ReadableStream<Uint8Array>; size: number };
}

/** The CRC-32 of ISO 3309 (the ZIP format's), eight tables of 256, for eight bytes a step. */
const CRC_TABLES = (() => {
  const tables = new Uint32Array(256 * 8);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tables[n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) {
    let c = tables[n] as number;
    for (let t = 1; t < 8; t++) {
      c = (tables[c & 0xff] as number) ^ (c >>> 8);
      tables[t * 256 + n] = c >>> 0;
    }
  }
  return tables;
})();

/** The CRC-32 of `bytes` carried on from `crc`, the CRC of what came before them (0 for none). */
export function crc32(crc: number, bytes: Uint8Array): number {
  const t = CRC_TABLES;
  let c = ~crc >>> 0;
  let i = 0;
  const n = bytes.length;
  for (; i + 8 <= n; i += 8) {
    const low = (c ^ ((bytes[i] as number) | ((bytes[i + 1] as number) << 8) | ((bytes[i + 2] as number) << 16) | ((bytes[i + 3] as number) << 24))) >>> 0;
    c =
      (t[1792 + (low & 0xff)] as number) ^
      (t[1536 + ((low >>> 8) & 0xff)] as number) ^
      (t[1280 + ((low >>> 16) & 0xff)] as number) ^
      (t[1024 + (low >>> 24)] as number) ^
      (t[768 + (bytes[i + 4] as number)] as number) ^
      (t[512 + (bytes[i + 5] as number)] as number) ^
      (t[256 + (bytes[i + 6] as number)] as number) ^
      (t[bytes[i + 7] as number] as number);
  }
  for (; i < n; i++) c = (t[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return ~c >>> 0;
}

const MAX_32 = 0xffffffff;
const MAX_16 = 0xffff;
/** Stored, not compressed. */
const STORED = 0;
/** Bit 3: sizes and CRC follow the data; bit 11: the name is UTF-8. */
const FLAGS = 0x0808;
/** 2.0 for a plain entry, 4.5 for one with ZIP64 fields (APPNOTE 4.4.3.2). */
const VERSION = 20;
const VERSION_64 = 45;
/** Made by: UNIX (3), version 4.5, so that the external attributes below are read as a mode. */
const MADE_BY = (3 << 8) | VERSION_64;
/** A regular file readable by everyone, writable by its owner (0100644), in the upper half. */
const FILE_MODE = (0o100644 << 16) >>> 0;

/** The MS-DOS time and date of an instant, as UTC, between 1980 and 2107. */
function dosTime(at: Date): { time: number; date: number } {
  const year = Math.min(Math.max(at.getUTCFullYear(), 1980), 2107);
  return {
    time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | Math.floor(at.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
  };
}

function block(size: number, write: (view: DataView) => void): Uint8Array {
  const bytes = new Uint8Array(size);
  write(new DataView(bytes.buffer));
  return bytes;
}

function joined(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** What the central directory says of an entry. */
interface Written {
  name: Uint8Array;
  time: number;
  date: number;
  crc: number;
  size: number;
  offset: number;
  zip64: boolean;
}

function localHeader(name: Uint8Array, time: number, date: number, zip64: boolean): Uint8Array {
  const extra = zip64 ? 20 : 0;
  return block(30 + name.length + extra, (v) => {
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, zip64 ? VERSION_64 : VERSION, true);
    v.setUint16(6, FLAGS, true);
    v.setUint16(8, STORED, true);
    v.setUint16(10, time, true);
    v.setUint16(12, date, true);
    // CRC and sizes are in the data descriptor; a ZIP64 entry marks its sizes as in its extra field.
    v.setUint32(14, 0, true);
    v.setUint32(18, zip64 ? MAX_32 : 0, true);
    v.setUint32(22, zip64 ? MAX_32 : 0, true);
    v.setUint16(26, name.length, true);
    v.setUint16(28, extra, true);
    new Uint8Array(v.buffer).set(name, 30);
    if (zip64) {
      // The ZIP64 extended information: sizes, zero here, given in the descriptor.
      v.setUint16(30 + name.length, 0x0001, true);
      v.setUint16(32 + name.length, 16, true);
    }
  });
}

function dataDescriptor(crc: number, size: number, zip64: boolean): Uint8Array {
  return block(zip64 ? 24 : 16, (v) => {
    v.setUint32(0, 0x08074b50, true);
    v.setUint32(4, crc, true);
    if (zip64) {
      v.setBigUint64(8, BigInt(size), true);
      v.setBigUint64(16, BigInt(size), true);
    } else {
      v.setUint32(8, size, true);
      v.setUint32(12, size, true);
    }
  });
}

function centralHeader(entry: Written): Uint8Array {
  const { name, zip64 } = entry;
  const extra = zip64 ? 28 : 0;
  return block(46 + name.length + extra, (v) => {
    v.setUint32(0, 0x02014b50, true);
    v.setUint16(4, MADE_BY, true);
    v.setUint16(6, zip64 ? VERSION_64 : VERSION, true);
    v.setUint16(8, FLAGS, true);
    v.setUint16(10, STORED, true);
    v.setUint16(12, entry.time, true);
    v.setUint16(14, entry.date, true);
    v.setUint32(16, entry.crc, true);
    v.setUint32(20, zip64 ? MAX_32 : entry.size, true);
    v.setUint32(24, zip64 ? MAX_32 : entry.size, true);
    v.setUint16(28, name.length, true);
    v.setUint16(30, extra, true);
    v.setUint16(32, 0, true);
    v.setUint16(34, 0, true);
    v.setUint16(36, 0, true);
    v.setUint32(38, FILE_MODE, true);
    v.setUint32(42, zip64 ? MAX_32 : entry.offset, true);
    new Uint8Array(v.buffer).set(name, 46);
    if (zip64) {
      // The three fields marked above, in the order APPNOTE 4.5.3 gives them.
      const at = 46 + name.length;
      v.setUint16(at, 0x0001, true);
      v.setUint16(at + 2, 24, true);
      v.setBigUint64(at + 4, BigInt(entry.size), true);
      v.setBigUint64(at + 12, BigInt(entry.size), true);
      v.setBigUint64(at + 20, BigInt(entry.offset), true);
    }
  });
}

function endRecords(count: number, directoryAt: number, directorySize: number): Uint8Array {
  const zip64 = count >= MAX_16 || directoryAt >= MAX_32 || directorySize >= MAX_32;
  const end = block(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, zip64 ? MAX_16 : count, true);
    v.setUint16(10, zip64 ? MAX_16 : count, true);
    v.setUint32(12, zip64 ? MAX_32 : directorySize, true);
    v.setUint32(16, zip64 ? MAX_32 : directoryAt, true);
  });
  if (!zip64) return end;
  const record = block(56, (v) => {
    v.setUint32(0, 0x06064b50, true);
    v.setBigUint64(4, 44n, true);
    v.setUint16(12, MADE_BY, true);
    v.setUint16(14, VERSION_64, true);
    v.setBigUint64(24, BigInt(count), true);
    v.setBigUint64(32, BigInt(count), true);
    v.setBigUint64(40, BigInt(directorySize), true);
    v.setBigUint64(48, BigInt(directoryAt), true);
  });
  const locator = block(20, (v) => {
    v.setUint32(0, 0x07064b50, true);
    v.setBigUint64(8, BigInt(directoryAt + directorySize), true);
    v.setUint32(16, 1, true);
  });
  return joined([record, locator, end]);
}

/** The archive's bytes, piece by piece: each entry's header, its bytes and its descriptor, then the directory. */
async function* zipPieces(entries: AsyncIterable<ZipEntry>): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  const written: Written[] = [];
  let offset = 0;
  for await (const entry of entries) {
    const name = encoder.encode(entry.path);
    // ArrayBuffer.isView, not instanceof: a page's bytes may come from another realm's Uint8Array.
    const size = ArrayBuffer.isView(entry.content) ? entry.content.length : entry.content.size;
    const zip64 = size >= MAX_32 || offset >= MAX_32;
    const { time, date } = dosTime(entry.modified);
    const header = localHeader(name, time, date, zip64);
    yield header;
    let crc = 0;
    let sent = 0;
    if (ArrayBuffer.isView(entry.content)) {
      crc = crc32(0, entry.content);
      sent = entry.content.length;
      if (sent > 0) yield entry.content;
    } else {
      const reader = entry.content.stream.getReader();
      let read = false;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          crc = crc32(crc, value);
          sent += value.length;
          yield value;
        }
        read = true;
      } finally {
        // A download stopped part way leaves the file's stream unread: let it go.
        if (!read) await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    }
    // A file that changed size while it was sent would make the archive lie about it: stop, so
    // that the download fails rather than saves a damaged archive.
    if (sent !== size) throw new Error(`${entry.path} gave ${sent} bytes where ${size} were expected.`);
    const descriptor = dataDescriptor(crc, size, zip64);
    yield descriptor;
    written.push({ name, time, date, crc, size, offset, zip64 });
    offset += header.length + size + descriptor.length;
  }
  const directoryAt = offset;
  let directorySize = 0;
  for (const entry of written) {
    const header = centralHeader(entry);
    directorySize += header.length;
    yield header;
  }
  yield endRecords(written.length, directoryAt, directorySize);
}

/**
 * A ZIP archive of the entries, read from them one at a time as the stream is read. An entry that
 * fails, or gives other than its size, ends the stream with that error.
 */
export function zipStream(entries: AsyncIterable<ZipEntry>): ReadableStream<Uint8Array> {
  const pieces = zipPieces(entries);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await pieces.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await pieces.return(undefined);
    },
  });
}
