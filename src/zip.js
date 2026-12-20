// A small streaming ZIP writer (stored, no compression: JPEGs are already compressed).
// Files are written one after another, so a large archive never sits in memory.
// Limits: no ZIP64, so the whole export must stay under 4 GB and 65,535 files.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(crc, bytes) {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1);
  const date = ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  return { time, date };
}

class Bytes {
  constructor(n) { this.b = new Uint8Array(n); this.v = new DataView(this.b.buffer); this.o = 0; }
  u16(x) { this.v.setUint16(this.o, x, true); this.o += 2; return this; }
  u32(x) { this.v.setUint32(this.o, x >>> 0, true); this.o += 4; return this; }
  raw(a) { this.b.set(a, this.o); this.o += a.length; return this; }
}

// files: async iterable of {name, data: Uint8Array | ReadableStream}
// Returns a ReadableStream of the ZIP file.
export function zipStream(files) {
  const { readable, writable } = new TransformStream();
  (async () => {
    const w = writable.getWriter();
    const central = [];
    let offset = 0;
    const { time, date } = dosTime(new Date());
    try {
      for await (const f of files) {
        const name = new TextEncoder().encode(f.name);
        // Local header with the "data descriptor follows" flag (bit 3) and UTF-8 names (bit 11).
        const head = new Bytes(30 + name.length)
          .u32(0x04034b50).u16(20).u16(0x0808).u16(0).u16(time).u16(date)
          .u32(0).u32(0).u32(0).u16(name.length).u16(0).raw(name);
        await w.write(head.b);

        let crc = 0, size = 0;
        if (f.data instanceof Uint8Array) {
          crc = crc32(0, f.data); size = f.data.length;
          await w.write(f.data);
        } else {
          const reader = f.data.getReader();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
            crc = crc32(crc, chunk); size += chunk.length;
            await w.write(chunk);
          }
        }
        const desc = new Bytes(16).u32(0x08074b50).u32(crc).u32(size).u32(size);
        await w.write(desc.b);
        central.push({ name, crc, size, offset });
        offset += head.b.length + size + 16;
      }

      let cdSize = 0;
      for (const c of central) {
        const rec = new Bytes(46 + c.name.length)
          .u32(0x02014b50).u16(20).u16(20).u16(0x0808).u16(0).u16(time).u16(date)
          .u32(c.crc).u32(c.size).u32(c.size).u16(c.name.length).u16(0).u16(0).u16(0).u16(0)
          .u32(0).u32(c.offset).raw(c.name);
        await w.write(rec.b);
        cdSize += rec.b.length;
      }
      const end = new Bytes(22).u32(0x06054b50).u16(0).u16(0).u16(central.length).u16(central.length)
        .u32(cdSize).u32(offset).u16(0);
      await w.write(end.b);
      await w.close();
    } catch (e) {
      await w.abort(e);
    }
  })();
  return readable;
}
