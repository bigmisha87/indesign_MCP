// Ink coverage (total area coverage, TAC): the sum of the C, M, Y and K percentages of a point.
// Printers ask for a maximum (often 300 %, 280 % or less on uncoated paper); above it ink sets
// off, dries badly or the paper cockles. Used by tools/ink-tools.js:
//
//   decodeCmykJpeg(buffer)          an InDesign CMYK JPEG export -> { width, height, data } (C, M, Y, K bytes, 0-255 = 0-100 %)
//   coverageStats(cmyk, limit)      the highest coverage and the share of pixels above the limit
//   coverageImage(cmyk, limit)      the page in grey, the points above the limit in yellow -> red
//   overLimitRegions(cmyk, limit)   the areas above the limit, as px rects
//   limitPixels(cmyk, limit)        brings every pixel under the limit (grey component moved to K, then C, M, Y lowered)
//   limitSwatch([c, m, y, k], limit) the same for one colour, in %
//   encodeCmykTiff({ width, height, data, ppi })  an uncompressed-size-safe CMYK TIFF (PackBits)

import { JpegImage } from 'pdfjs-dist/image_decoders/pdf.image_decoders.mjs';
import { createImage } from './png.js';
import { pixelDiffRegions } from './review-diff.js';

export const DEFAULT_INK_LIMIT = 300;

export function decodeCmykJpeg(buffer) {
  const jpg = new JpegImage();
  jpg.parse(new Uint8Array(buffer));
  if (jpg.numComponents !== 4) throw new Error(`Not a CMYK JPEG (${jpg.numComponents} components)`);
  const data = jpg.getData({ width: jpg.width, height: jpg.height, forceRGB: false, isSourcePDF: false });
  return { width: jpg.width, height: jpg.height, data: Uint8Array.from(data) };
}

// coverage of pixel i, in % (0-400)
const tac = (d, o) => ((d[o] + d[o + 1] + d[o + 2] + d[o + 3]) * 100) / 255;

// A rendered page is read as a JPEG: its compression rings around sharp edges, single points a few
// % above their neighbours. Coverage is measured on the 3 x 3 average of each point, and a point
// counts as above the limit from limit + TOLERANCE.
export const TOLERANCE = 2;
export function coverageMap({ width, height, data }) {
  const raw = new Float32Array(width * height);
  for (let i = 0, o = 0; i < raw.length; i++, o += 4) raw[i] = tac(data, o);
  const out = new Float32Array(raw.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < width) { sum += raw[yy * width + xx]; n++; } }
    }
    out[y * width + x] = sum / n;
  }
  return out;
}
const mapOf = (img) => img.map || (img.map = coverageMap(img));

export function coverageStats(img, limit = DEFAULT_INK_LIMIT) {
  const m = mapOf(img);
  let max = 0, over = 0;
  for (let i = 0; i < m.length; i++) {
    if (m[i] > max) max = m[i];
    if (m[i] > limit + TOLERANCE) over++;
  }
  return { max: Math.round(max), overPct: Math.round((1000 * over) / m.length) / 10, overPixels: over };
}

// The colour of a point above the limit: yellow just above, orange at +20 %, red from +40 %
export function heatColour(excess) {
  const k = Math.max(0, Math.min(1, excess / 40));
  return k < 0.5 ? [255, Math.round(214 - 120 * (k / 0.5)), 0] : [Math.round(255 - 35 * ((k - 0.5) / 0.5)), Math.round(94 - 94 * ((k - 0.5) / 0.5)), Math.round(40 * ((k - 0.5) / 0.5))];
}

export function coverageImage(img, limit = DEFAULT_INK_LIMIT) {
  const { width, height, data } = img, m = mapOf(img);
  const out = createImage(width, height);
  for (let i = 0, o = 0; i < width * height; i++, o += 4) {
    const t = m[i];
    if (t > limit + TOLERANCE) {
      const c = heatColour(t - limit);
      out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2];
    } else {
      // the page in grey, light enough for the colours to stand out
      const c = data[o] / 255, m = data[o + 1] / 255, y = data[o + 2] / 255, k = data[o + 3] / 255;
      const lum = 0.3 * (1 - c) * (1 - k) + 0.59 * (1 - m) * (1 - k) + 0.11 * (1 - y) * (1 - k);
      const g = Math.round(255 * (0.45 + 0.55 * lum));
      out.data[o] = out.data[o + 1] = out.data[o + 2] = g;
    }
    out.data[o + 3] = 255;
  }
  return out;
}

export function overLimitRegions(img, limit = DEFAULT_INK_LIMIT) {
  const { width, height } = img, m = mapOf(img);
  const blank = createImage(width, height, [0, 0, 0, 255]);
  const mask = createImage(width, height, [0, 0, 0, 255]);
  for (let i = 0; i < m.length; i++) if (m[i] > limit + TOLERANCE) mask.data[i * 4] = 255;
  return pixelDiffRegions(blank, mask, { cell: 4, threshold: 128, minPixels: 2, gap: 1 });
}

// Highest coverage inside a px rect
export function maxCoverageIn(img, r) {
  const m = mapOf(img);
  let max = 0;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const t = m[y * img.width + x];
    if (t > max) max = t;
  }
  return Math.round(max);
}

// One colour (%), under the limit: the grey component of C, M and Y moves into K (each point of
// grey taken from the three inks adds one point of K: the colour stays, the coverage drops by two),
// then C, M and Y are lowered together if it is still above. K alone is never lowered.
export function limitSwatch([c, m, y, k], limit = DEFAULT_INK_LIMIT) {
  let total = c + m + y + k;
  if (total <= limit) return [c, m, y, k];
  const g = Math.min(c, m, y);
  const r = Math.max(0, Math.min(g, 100 - k, (total - limit) / 2));
  c -= r; m -= r; y -= r; k += r;
  total = c + m + y + k;
  if (total > limit) {
    const cmy = c + m + y, room = Math.max(0, limit - k);
    const f = cmy > 0 ? room / cmy : 0;
    c *= f; m *= f; y *= f;
  }
  const r1 = (v) => Math.round(v * 10) / 10;
  return [r1(c), r1(m), r1(y), r1(k)];
}

// Every pixel of a CMYK image (bytes) under the limit, in place; returns how many changed
export function limitPixels(img, limit = DEFAULT_INK_LIMIT) {
  const { width, height, data } = img;
  const L = (limit * 255) / 100;
  let changed = 0;
  for (let o = 0; o < width * height * 4; o += 4) {
    let c = data[o], m = data[o + 1], y = data[o + 2], k = data[o + 3];
    let total = c + m + y + k;
    if (total <= L) continue;
    const g = Math.min(c, m, y);
    const r = Math.max(0, Math.min(g, 255 - k, (total - L) / 2));
    c -= r; m -= r; y -= r; k += r;
    total = c + m + y + k;
    if (total > L) {
      const cmy = c + m + y, f = cmy > 0 ? Math.max(0, L - k) / cmy : 0;
      c *= f; m *= f; y *= f;
    }
    // rounding down keeps the sum at or under the limit
    data[o] = Math.floor(c); data[o + 1] = Math.floor(m); data[o + 2] = Math.floor(y); data[o + 3] = Math.min(255, Math.round(k));
    changed++;
  }
  delete img.map;   // the coverage map is read again from the new pixels
  return changed;
}

// PackBits (TIFF compression 32773) of one row
function packBits(row) {
  const out = [];
  let i = 0;
  while (i < row.length) {
    let run = 1;
    while (i + run < row.length && run < 128 && row[i + run] === row[i]) run++;
    if (run > 1) { out.push(257 - run, row[i]); i += run; continue; }
    let lit = 1;
    while (i + lit < row.length && lit < 128 && !(i + lit + 1 < row.length && row[i + lit] === row[i + lit + 1])) lit++;
    out.push(lit - 1);
    for (let k = 0; k < lit; k++) out.push(row[i + k]);
    i += lit;
  }
  return out;
}

// A CMYK TIFF (8 bits, PackBits, one strip per row), at ppi
export function encodeCmykTiff({ width, height, data, ppi = 300 }) {
  const strips = [];
  for (let y = 0; y < height; y++) strips.push(Buffer.from(packBits(data.subarray(y * width * 4, (y + 1) * width * 4))));
  const entries = 13;
  const ifdSize = 2 + entries * 12 + 4;
  const header = 8;
  const bpsOff = header + ifdSize, resOff = bpsOff + 8;
  const offsetsOff = resOff + 16, countsOff = offsetsOff + height * 4;
  let dataOff = countsOff + height * 4;
  const buf = Buffer.alloc(dataOff + strips.reduce((t, s) => t + s.length, 0));
  buf.write('II', 0); buf.writeUInt16LE(42, 2); buf.writeUInt32LE(header, 4);
  let p = header;
  buf.writeUInt16LE(entries, p); p += 2;
  const tag = (id, type, count, value) => {
    buf.writeUInt16LE(id, p); buf.writeUInt16LE(type, p + 2); buf.writeUInt32LE(count, p + 4);
    if (type === 3 && count === 1) buf.writeUInt16LE(value, p + 8); else buf.writeUInt32LE(value, p + 8);
    p += 12;
  };
  tag(256, 4, 1, width);            // ImageWidth
  tag(257, 4, 1, height);           // ImageLength
  tag(258, 3, 4, bpsOff);           // BitsPerSample 8,8,8,8
  tag(259, 3, 1, 32773);            // PackBits
  tag(262, 3, 1, 5);                // Photometric: separated (CMYK)
  tag(273, 4, height, offsetsOff);  // StripOffsets
  tag(277, 3, 1, 4);                // SamplesPerPixel
  tag(278, 4, 1, 1);                // RowsPerStrip
  tag(279, 4, height, countsOff);   // StripByteCounts
  tag(282, 5, 1, resOff);           // XResolution
  tag(283, 5, 1, resOff + 8);       // YResolution
  tag(296, 3, 1, 2);                // inches
  tag(332, 3, 1, 1);                // InkSet: CMYK
  buf.writeUInt32LE(0, p);
  for (let k = 0; k < 4; k++) buf.writeUInt16LE(8, bpsOff + k * 2);
  const den = 100;
  buf.writeUInt32LE(Math.round(ppi * den), resOff); buf.writeUInt32LE(den, resOff + 4);
  buf.writeUInt32LE(Math.round(ppi * den), resOff + 8); buf.writeUInt32LE(den, resOff + 12);
  strips.forEach((s, y) => {
    buf.writeUInt32LE(dataOff, offsetsOff + y * 4);
    buf.writeUInt32LE(s.length, countsOff + y * 4);
    s.copy(buf, dataOff);
    dataOff += s.length;
  });
  return buf;
}

// Reads back what encodeCmykTiff wrote (tests)
export function decodeCmykTiff(buf) {
  const n = buf.readUInt16LE(8);
  const tags = {};
  for (let i = 0; i < n; i++) {
    const p = 10 + i * 12, id = buf.readUInt16LE(p), type = buf.readUInt16LE(p + 2), count = buf.readUInt32LE(p + 4);
    tags[id] = { type, count, value: type === 3 && count === 1 ? buf.readUInt16LE(p + 8) : buf.readUInt32LE(p + 8) };
  }
  const width = tags[256].value, height = tags[257].value;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    let off = buf.readUInt32LE(tags[273].value + y * 4);
    const end = off + buf.readUInt32LE(tags[279].value + y * 4);
    let o = y * width * 4;
    while (off < end) {
      const h = buf.readInt8(off++);
      if (h >= 0) { for (let k = 0; k <= h; k++) data[o++] = buf[off++]; } else if (h !== -128) { const v = buf[off++]; for (let k = 0; k < 1 - h; k++) data[o++] = v; }
    }
  }
  return { width, height, data, ppi: buf.readUInt32LE(tags[282].value) / buf.readUInt32LE(tags[282].value + 4) };
}

// A CMYK page as RGB for the screen (simple conversion: each ink darkens its own primary), to show
// the page as it is beside its coverage
export function cmykPreview({ width, height, data }) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const c = data[i * 4] / 255, m = data[i * 4 + 1] / 255, y = data[i * 4 + 2] / 255, k = data[i * 4 + 3] / 255;
    out[i * 4] = Math.round(255 * (1 - c) * (1 - k));
    out[i * 4 + 1] = Math.round(255 * (1 - m) * (1 - k));
    out[i * 4 + 2] = Math.round(255 * (1 - y) * (1 - k));
    out[i * 4 + 3] = 255;
  }
  return { width, height, data: out };
}
