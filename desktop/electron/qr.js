'use strict';

/**
 * Minimal dependency-free QR Code encoder (F28 phone pairing).
 *
 * Byte mode, error-correction level L, versions 1–5 only. That covers
 * pairing URLs up to 106 bytes — the phone-mirror URL is ~45 bytes —
 * and keeps the implementation to a single data block (no block
 * interleaving), which is the part of the spec most likely to be
 * implemented wrong in a from-scratch encoder.
 *
 * If a URL ever exceeds 106 bytes, `encodeQr` throws and the caller
 * falls back to showing the URL as plain text (see phoneMirror.js).
 *
 * Written from the QR spec (ISO/IEC 18004) in original code: Galois
 * field arithmetic, Reed-Solomon error correction, mask evaluation
 * with the four standard penalty rules, and BCH format information.
 * Verified by decoding the output with OpenCV's QRCodeDetector
 * (see the smoke test in the phase-2 report).
 *
 * API: encodeQr(text) -> { version, size, modules }
 *   modules is a size x size array of 0/1 (row-major), 1 = dark.
 *   Render it as SVG rects or a canvas — no image dependency needed.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d; // primitive polynomial x^8 + x^4 + x^3 + x^2 + 1
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

// Version table (level L, single block): total codewords, EC codewords
// per block, data codewords, byte-mode character capacity.
const VERSIONS = [
  { version: 1, total: 26, ec: 7, data: 19, capacity: 17, align: [] },
  { version: 2, total: 44, ec: 10, data: 34, capacity: 32, align: [6, 18] },
  { version: 3, total: 70, ec: 15, data: 55, capacity: 53, align: [6, 22] },
  { version: 4, total: 100, ec: 20, data: 80, capacity: 78, align: [6, 26] },
  { version: 5, total: 134, ec: 26, data: 108, capacity: 106, align: [6, 30] },
];

function pickVersion(byteLength) {
  for (const v of VERSIONS) {
    if (byteLength <= v.capacity) return v;
  }
  throw new Error(`QR payload of ${byteLength} bytes exceeds the 106-byte version-5 limit`);
}

/** Reed-Solomon generator polynomial of degree `degree`. */
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gfMul(poly[j], GF_EXP[i]);
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly;
}

/** EC codewords for `data` (array of bytes) with `degree` parity bytes. */
function rsRemainder(data, degree) {
  const gen = rsGenerator(degree); // ascending: [g0, ..., g_{n-1}, 1]
  const result = new Array(degree).fill(0); // descending: [r_{n-1}, ..., r0]
  for (const byte of data) {
    const factor = byte ^ result[0];
    result.shift();
    result.push(0);
    // Generator coefficients excluding the leading 1, in descending
    // order: gen[n-1], gen[n-2], ..., gen[0].
    for (let i = 0; i < degree; i++) {
      result[i] ^= gfMul(gen[degree - 1 - i], factor);
    }
  }
  return result;
}

/** Encode the payload bytes into the full codeword sequence. */
function buildCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  pushBits(0b0100, 4); // byte mode indicator
  pushBits(bytes.length, 8); // character count (8 bits, versions 1–9)
  for (const b of bytes) pushBits(b, 8);
  const capacityBits = spec.data * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    data.push(byte);
  }
  let pad = 0xec;
  while (data.length < spec.data) {
    data.push(pad);
    pad = pad === 0xec ? 0x11 : 0xec;
  }
  return data.concat(rsRemainder(data, spec.ec));
}

function emptyMatrix(size) {
  const modules = [];
  const reserved = [];
  for (let r = 0; r < size; r++) {
    modules.push(new Array(size).fill(null));
    reserved.push(new Array(size).fill(false));
  }
  return { modules, reserved };
}

function setModule(matrix, r, c, value) {
  matrix.modules[r][c] = value;
  matrix.reserved[r][c] = true;
}

function drawFinder(matrix, row, col) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || c < 0 || r >= matrix.modules.length || c >= matrix.modules.length) continue;
      const edge = dr === -1 || dr === 7 || dc === -1 || dc === 7;
      const dark = !edge && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      setModule(matrix, r, c, dark ? 1 : 0);
    }
  }
}

function drawFunctionPatterns(matrix, spec) {
  const size = matrix.modules.length;
  drawFinder(matrix, 0, 0);
  drawFinder(matrix, 0, size - 7);
  drawFinder(matrix, size - 7, 0);
  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    const v = i % 2 === 0 ? 1 : 0;
    setModule(matrix, 6, i, v);
    setModule(matrix, i, 6, v);
  }
  // Alignment patterns.
  const centers = spec.align;
  for (const r of centers) {
    for (const c of centers) {
      // Skip the three finder corners.
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setModule(matrix, r + dr, c + dc, dark ? 1 : 0);
        }
      }
    }
  }
  // Dark module.
  setModule(matrix, size - 8, 8, 1);
  // Reserve the format-information areas (filled in later).
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      matrix.reserved[8][i] = true;
      matrix.reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 7; i++) {
    // Vertical second copy: 7 cells, rows size-1..size-7.
    matrix.reserved[size - 1 - i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    // Horizontal second copy: 8 cells, cols size-1..size-8.
    // (8, size-8) IS format info — the dark module is (size-8, 8).
    matrix.reserved[8][size - 1 - i] = true;
  }
  matrix.reserved[size - 8][8] = true;
}

function maskApplies(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function placeData(matrix, codewords, mask) {
  const size = matrix.modules.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--; // skip the vertical timing column
    for (let i = 0; i < size; i++) {
      const row = upward ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (matrix.reserved[row][c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (codewords[Math.floor(bitIndex / 8)] >> (7 - (bitIndex % 8))) & 1;
          bitIndex++;
        }
        matrix.modules[row][c] = maskApplies(mask, row, c) ? bit ^ 1 : bit;
      }
    }
    upward = !upward;
  }
}

/** 15-bit format information for EC level L (01) and the given mask. */
function formatBits(mask) {
  const data = (0b01 << 3) | mask; // EC level L = 01
  let value = data << 10;
  const generator = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((value >> i) & 1) value ^= generator << (i - 10);
  }
  return ((data << 10) | value) ^ 0x5412;
}

function drawFormat(matrix, mask) {
  const size = matrix.modules.length;
  const bits = formatBits(mask);
  const bit = (i) => (bits >> i) & 1;
  // Vertical strip: bits 0-5 at (0..5, 8); bits 6,7 at (7,8),(8,8);
  // bits 8-14 at (size-7..size-1, 8). Horizontal strip: bits 0-7 at
  // (8, size-1..size-8); bit 8 at (8,7); bits 9-14 at (8, 5..0).
  // (Strip sizes verified against a reference encoder: the horizontal
  // second copy is 8 cells, the vertical second copy is 7 — the dark
  // module sits at (size-8, 8), not in either strip.)
  for (let i = 0; i < 6; i++) setModule(matrix, i, 8, bit(i));
  setModule(matrix, 7, 8, bit(6));
  setModule(matrix, 8, 8, bit(7));
  for (let i = 8; i < 15; i++) setModule(matrix, size - 15 + i, 8, bit(i));
  for (let i = 0; i < 8; i++) setModule(matrix, 8, size - 1 - i, bit(i));
  setModule(matrix, 8, 7, bit(8));
  for (let i = 9; i < 15; i++) setModule(matrix, 8, 15 - i - 1, bit(i));
  setModule(matrix, size - 8, 8, 1); // dark module
}

/** Penalty score for a finished matrix (lower is better). */
function penaltyScore(modules) {
  const size = modules.length;
  let score = 0;
  // Rule 1: runs of 5+ same-colour modules in rows and columns.
  const runPenalty = (line) => {
    let run = 1;
    let penalty = 0;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    return penalty;
  };
  for (let r = 0; r < size; r++) score += runPenalty(modules[r]);
  for (let c = 0; c < size; c++) {
    score += runPenalty(modules.map((row) => row[c]));
  }
  // Rule 2: 2x2 blocks of the same colour.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 3: finder-like patterns 10111010000 / 00001011101.
  const pattern1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const pattern2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const matchesAt = (line, at, pattern) => {
    for (let i = 0; i < pattern.length; i++) {
      if (line[at + i] !== pattern[i]) return false;
    }
    return true;
  };
  for (let r = 0; r < size; r++) {
    for (let c = 0; c <= size - 11; c++) {
      if (matchesAt(modules[r], c, pattern1) || matchesAt(modules[r], c, pattern2)) score += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    const col = modules.map((row) => row[c]);
    for (let r = 0; r <= size - 11; r++) {
      if (matchesAt(col, r, pattern1) || matchesAt(col, r, pattern2)) score += 40;
    }
  }
  // Rule 4: imbalance of dark modules.
  let dark = 0;
  for (const row of modules) for (const v of row) dark += v;
  const total = size * size;
  const percent = (dark * 100) / total;
  const deviation = Math.floor(Math.abs(percent - 50) / 5);
  score += deviation * 10;
  return score;
}

function encodeQr(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  const spec = pickVersion(bytes.length);
  const codewords = buildCodewords(bytes, spec);
  const size = 21 + (spec.version - 1) * 4;
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const matrix = emptyMatrix(size);
    drawFunctionPatterns(matrix, spec);
    placeData(matrix, codewords, mask);
    drawFormat(matrix, mask);
    const score = penaltyScore(matrix.modules);
    if (!best || score < best.score) best = { mask, score, modules: matrix.modules };
  }
  return { version: spec.version, size, mask: best.mask, modules: best.modules };
}

/** Render the modules as a standalone SVG string (quiet zone included). */
function qrToSvg(qr, { moduleSize = 4, foreground = '#000000', background = '#ffffff' } = {}) {
  const quiet = 4;
  const cells = qr.size + quiet * 2;
  const dimension = cells * moduleSize;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${dimension}" height="${dimension}" viewBox="0 0 ${dimension} ${dimension}">`,
    `<rect width="${dimension}" height="${dimension}" fill="${background}"/>`,
  ];
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        parts.push(
          `<rect x="${(c + quiet) * moduleSize}" y="${(r + quiet) * moduleSize}" ` +
            `width="${moduleSize}" height="${moduleSize}" fill="${foreground}"/>`
        );
      }
    }
  }
  parts.push('</svg>');
  return parts.join('');
}

module.exports = { encodeQr, qrToSvg };
