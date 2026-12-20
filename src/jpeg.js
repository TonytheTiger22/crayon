// Removes metadata from a JPEG: EXIF (camera, GPS location, dates), XMP, IPTC and comments.
// The browser already re-encodes every image before upload, which drops this data;
// this is the second, server-side pass so nothing slips through from other clients.
//
// Keeps APP0 (JFIF), APP2 (ICC colour profile) and APP14 (Adobe colour transform),
// which are needed to show colours correctly and carry nothing about the person.

const KEEP_APP = new Set([0xe0, 0xe2, 0xee]);

export function isJpeg(bytes) {
  return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

// Returns {bytes, width, height} or throws if the file is not a readable JPEG.
export function stripJpeg(input) {
  const b = input;
  if (!isJpeg(b)) throw new Error('not a JPEG');
  const out = [b.subarray(0, 2)];
  let i = 2, width = 0, height = 0;

  while (i < b.length) {
    if (b[i] !== 0xff) throw new Error('bad JPEG marker');
    let marker = b[i + 1];
    // Fill bytes.
    if (marker === 0xff) { i++; continue; }
    // Markers without a length.
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(b.subarray(i, i + 2)); i += 2; continue;
    }
    if (marker === 0xd9) { out.push(b.subarray(i, i + 2)); break; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) throw new Error('truncated JPEG');
    const end = i + 2 + len;

    // Start of frame: read the image size.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      height = (b[i + 5] << 8) | b[i + 6];
      width = (b[i + 7] << 8) | b[i + 8];
    }

    const isApp = marker >= 0xe0 && marker <= 0xef;
    const drop = (isApp && !KEEP_APP.has(marker)) || marker === 0xfe;
    if (!drop) out.push(b.subarray(i, end));

    // Start of scan: the rest is image data, copied as it is.
    if (marker === 0xda) { out.push(b.subarray(end)); break; }
    i = end;
  }

  if (!width || !height) throw new Error('JPEG has no size');
  const total = out.reduce((n, p) => n + p.length, 0);
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const p of out) { bytes.set(p, o); o += p.length; }
  return { bytes, width, height };
}
