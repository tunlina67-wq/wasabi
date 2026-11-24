// utils/zip.ts
// A small ZIP writer that streams (files are "stored", not compressed: the photos are JPEGs, which don't shrink anyway).
// Each file is written as soon as it is added, so a whole exam's photos never sit in memory together.
// Limits: under 4 GB and 65,535 files per zip (plenty for one exam).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(data: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function dosTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}
const enc = new TextEncoder();

// a safe name inside the zip: no folders from user text, no odd characters
export const safeName = (s: string, max = 60) =>
  (s.normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || 'file');

export type ZipWriter = { add: (name: string, data: Uint8Array | string, when?: Date) => Promise<void>; close: () => Promise<void> };

// Returns the stream to send, and a writer to fill it. Call close() at the end (also after an error).
export function createZip(): { stream: ReadableStream<Uint8Array>; zip: ZipWriter } {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const w = writable.getWriter();
  const central: Uint8Array[] = [];
  const used = new Set<string>();
  let offset = 0;
  let count = 0;

  async function write(b: Uint8Array) { await w.write(b); offset += b.length; }

  const zip: ZipWriter = {
    async add(name, data, when = new Date()) {
      // the same name twice: add " (2)"
      let n = name, i = 2;
      while (used.has(n)) { const dot = name.lastIndexOf('.'); n = dot > 0 ? `${name.slice(0, dot)} (${i})${name.slice(dot)}` : `${name} (${i})`; i++; }
      used.add(n);
      const body = typeof data === 'string' ? enc.encode(data) : data;
      const fname = enc.encode(n);
      const crc = crc32(body);
      const { time, date } = dosTime(when);
      const start = offset;

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, date, true);
      local.setUint32(14, crc, true); local.setUint32(18, body.length, true); local.setUint32(22, body.length, true);
      local.setUint16(26, fname.length, true); local.setUint16(28, 0, true);
      await write(new Uint8Array(local.buffer)); await write(fname); await write(body);

      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
      cd.setUint16(10, 0, true); cd.setUint16(12, time, true); cd.setUint16(14, date, true);
      cd.setUint32(16, crc, true); cd.setUint32(20, body.length, true); cd.setUint32(24, body.length, true);
      cd.setUint16(28, fname.length, true); cd.setUint32(42, start, true);
      const entry = new Uint8Array(46 + fname.length);
      entry.set(new Uint8Array(cd.buffer), 0); entry.set(fname, 46);
      central.push(entry);
      count++;
    },
    async close() {
      const cdStart = offset;
      for (const e of central) await write(e);
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true);
      end.setUint32(12, offset - cdStart, true); end.setUint32(16, cdStart, true);
      await write(new Uint8Array(end.buffer));
      await w.close();
    },
  };
  return { stream: readable, zip };
}

// the download headers for a zip file
export const zipHeaders = (name: string) => ({
  'Content-Type': 'application/zip',
  // an ASCII name for old browsers, the real (possibly Thai) name for the rest
  'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  'Cache-Control': 'no-store',
});
