'use strict';

/**
 * Tray icon (F1) — a tiny PNG generated in original code, no asset file.
 *
 * The app ships no icon asset, and a tray icon needs real image data:
 * `nativeImage.createEmpty()` produces a blank/invisible entry on
 * Windows. So this module builds a 16x16 PNG from raw RGBA pixels
 * with Node's built-in `zlib` (a solid indigo rounded square with a
 * lighter inner square, suggesting a window) and hands the bytes to
 * `nativeImage.createFromBuffer`. Pure Node, no dependency.
 */

const zlib = require('zlib');

// CRC-32 (IEEE) table, built once.
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

/**
 * Build a 16x16 tray icon: indigo rounded square, lighter inner
 * square. Returns a Buffer of PNG bytes.
 */
function buildTrayIconPng() {
  const size = 16;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  // Indigo #4f46e5, inner #a5b4fc, on a transparent background.
  const outer = [79, 70, 229, 255];
  const inner = [165, 180, 252, 255];
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const corner = (x < 2 || x >= size - 2) && (y < 2 || y >= size - 2);
      const isInner = x >= 5 && x < 11 && y >= 5 && y < 11;
      const px = corner ? [0, 0, 0, 0] : isInner ? inner : outer;
      const off = rowStart + 1 + x * 4;
      raw[off] = px[0];
      raw[off + 1] = px[1];
      raw[off + 2] = px[2];
      raw[off + 3] = px[3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = { buildTrayIconPng };
