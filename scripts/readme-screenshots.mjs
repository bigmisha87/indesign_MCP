#!/usr/bin/env node
/**
 * README screenshots: review_compare images rendered from fixture pages, no InDesign needed.
 * The pages are set here like real print jobs for one fictional magazine, Dummy N° 12, "the
 * harbour issue": a poster-like opener (giant cropped type, a photo overprinted on it), a shop
 * page built on one big figure, a text page, a French spread on a Swiss grid, a cover on a
 * grained colour mesh. Type: Inter / Inter Display from scripts/fixture-type-atlas.js. Photos:
 * procedural scenes with print treatments (gradient map with grain, risograph, line screen,
 * halftone, colour mesh). Their inventories are written beside them, and the real
 * compareSnapshots builds the images.
 *
 *   npm run screenshots            -> assets/readme/*.png
 *   node scripts/readme-screenshots.mjs <dir>
 *
 * The images made only by InDesign (line breaks, word spacing, ink coverage) and the results of
 * french_typography and snap_to_grid come from scripts/readme-live.mjs (npm run screenshots:live),
 * which drives the real tools; the scenarios below read those results from readme-live.json.
 *
 * Scenarios and a legend:
 *   review-objects.png   move, resize, rotation, fx effect, fill, opacity (zone label icons)
 *   review-text.png      text edit, object added, object removed
 *   review-move.png      an object moved to another page
 *   review-pages.png     page map: a page moved and a page added
 *   review-spread.png    a whole spread: a band across the fold, a no-break space and a forced line break
 *   document-map.png     view_page_map: two alternate layouts, a hidden spread
 *   compare-layouts.png  compare_layouts: the same page in the RGB and CMYK layouts
 *   label-legend.png     what each symbol of a zone label means
 *   job-grid.png         snap_to_grid (as InDesign did it, readme-live.json): two photos on the margin, columns and baseline grid
 *   job-swatches.png     replace_swatches: one swatch replaced everywhere, the swatch list
 *   job-type.png         replace_fonts and one paragraph style change, the frames that follow it
 *   job-repair.png       a page fixed for print: bleed, overset text, a missing link
 *   job-paste-into.png   paste_into: a photo pasted into letter outlines
 *   compare-pages.png    compare_pages: two versions of a page laid over each other (compare-pages-side.png: side by side)
 *   job-french.png       french_typography (as InDesign did it, readme-live.json): « », ’, –, …, no-break spaces
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { createImage, fillRect, roundRect, strokeRoundRect, blendPixel, shadow, scaleImage, line, drawString, textWidth, blit } from '../lib/raster.js';
import { compareSnapshots } from '../lib/review.js';
import { buildOverviewMap, buildPageComposite, boundsToRect, labelsFor, markZones, GUIDE_RGB } from '../lib/review-diff.js';
import { compareLayoutPages } from '../lib/layout-compare.js';
import { encodePng } from '../lib/png.js';
import { comparePageImages, comparePagesSheets } from '../lib/page-compare.js';
import { FIXTURE_TYPE } from './fixture-type-atlas.js';
import { lineProblems } from '../lib/composition.js';

// What InDesign made of two examples, recorded by scripts/readme-live.mjs (npm run screenshots:live):
// french_typography on the French texts, snap_to_grid on the grid example
const LIVE = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'readme-live.json'), 'utf8'));

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PX = 3;                       // pixels per mm
const W = 148, H = 210;             // A5, mm
const M = 12;                       // margins, mm

// paper is paper: a neutral white; colour comes from flat inks and images
const C = {
  paper: [248, 248, 246], white: [255, 255, 255], ink: [20, 20, 22], grey: [112, 112, 116], rule: [20, 20, 22],
  signal: [232, 60, 48], blue: [36, 92, 196], navy: [14, 22, 52], yellow: [248, 210, 24], dullBlue: [70, 96, 150],
  pink: [255, 40, 150], cyan: [40, 170, 255], lime: [150, 255, 90], orange: [255, 140, 40], violet: [120, 60, 200],
};

// ---------------------------------------------------------------------------------------------
// Type: faces of the fixture atlas, tracking, hard (\n) and soft wrapping, drop caps, justification

const decoded = new Map();
function typeFace(name, size) {
  const sizes = Object.keys(FIXTURE_TYPE[name]).map(Number);
  const s = sizes.reduce((best, v) => (Math.abs(v - size) < Math.abs(best - size) ? v : best), sizes[0]);
  const key = `${name}:${s}`;
  if (!decoded.has(key)) {
    const f = FIXTURE_TYPE[name][s];
    decoded.set(key, { ...f, bytes: zlib.inflateSync(Buffer.from(f.data, 'base64')) });
  }
  return decoded.get(key);
}
const glyph = (f, ch) => {
  const g = f.glyphs[ch] || (/\s/.test(ch) ? f.glyphs[' '] : null) || f.glyphs['?'] || f.glyphs[' '];
  // the narrow no-break space (U+202F) set at half a word space, as InDesign's thin spaces read
  return ch === '\u202F' ? [...g.slice(0, 5), g[5] * 0.5] : g;
};

const STYLES = {
  poster: { face: 'poster', size: 230, leading: 176, track: -8, upper: true },
  posterLight: { face: 'posterLight', size: 96, leading: 84, track: -4 },
  huge: { face: 'display', size: 84, leading: 74, track: -3 },
  display: { face: 'display', size: 62, leading: 58, track: -1.6 },
  title: { face: 'display', size: 46, leading: 44, track: -1 },
  head: { face: 'display', size: 34, leading: 34, track: -0.6 },
  lead: { face: 'displayLight', size: 26, leading: 30, track: -0.3 },
  sub: { face: 'bold', size: 16, leading: 21 },
  small: { face: 'bold', size: 11, leading: 15 },
  body: { face: 'regular', size: 11, leading: 16 },
  dropcap: { face: 'regular', size: 11, leading: 16, dropCap: { face: 'display', size: 46, lines: 3 } },
  italic: { face: 'italic', size: 11, leading: 16 },
  label: { face: 'bold', size: 9, leading: 12, track: 1.2, upper: true },
  spaced: { face: 'bold', size: 11, leading: 15, track: 7, upper: true },
  pill: { face: 'bold', size: 13, leading: 16, track: 0.4, upper: true },
};

const styleOf = (s) => (typeof s === 'string' ? STYLES[s] : { ...STYLES[s.base || 'body'], ...s });
function measure(text, st) {
  const f = typeFace(st.face, st.size);
  let w = 0;
  for (const ch of text) w += glyph(f, ch)[5] + (st.track || 0);
  return w - (st.track || 0);
}

// Lines of text: \n breaks, regular spaces wrap, special spaces hold words together.
// widthAt(i): the measure of line i (narrower beside a drop cap). Each line knows if it ends its paragraph.
function wrap(text, st, widthAt) {
  const out = [];
  for (const para of String(st.upper ? text.toUpperCase() : text).split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, st) > widthAt(out.length)) { out.push({ text: line }); line = word; } else line = next;
    }
    out.push({ text: line, last: true });
  }
  return out;
}

function drawRun(img, f, st, text, x, top, rgb, wordGap = 0) {
  let cx = x;
  for (const ch of text) {
    const [off, w, h, gx, gy, adv] = glyph(f, ch);
    const ox = Math.round(cx + gx), oy = Math.round(top + gy);
    for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) {
      const cov = f.bytes[off + j * w + k];
      if (cov) blendPixel(img, ox + k, oy + j, rgb, cov / 255);
    }
    // a no-break space stretches with the word spaces in justified text (InDesign's does)
    cx += adv + (st.track || 0) + (ch === ' ' || ch === '\u00A0' ? wordGap : 0);
  }
}

function setText(img, text, x, y, width, style, rgb, align = 'left') {
  const st = styleOf(style);
  const f = typeFace(st.face, st.size);
  let body = String(text), indent = 0, capLines = 0;
  if (st.dropCap) {
    const dc = { ...st.dropCap, track: 0 };
    const cap = body[0];
    body = body.slice(1);
    indent = measure(cap, dc) + 6;
    capLines = dc.lines;
    drawRun(img, typeFace(dc.face, dc.size), dc, cap, x, y - 2, rgb);
  }
  const lines = wrap(body, st, (i) => (i < capLines ? width - indent : width));
  lines.forEach((ln, i) => {
    const lw = measure(ln.text, st), room = width - (i < capLines ? indent : 0);
    const lx = x + (i < capLines ? indent : 0);
    const spaces = (ln.text.match(/[ \u00A0]/g) || []).length;
    const gap = align === 'justify' && !ln.last && spaces ? (room - lw) / spaces : 0;
    const dx = align === 'center' ? (room - lw) / 2 : align === 'right' ? room - lw : 0;
    drawRun(img, f, st, ln.text, lx + dx, y + i * st.leading, rgb, gap);
  });
  return lines.length * st.leading;
}

// ---------------------------------------------------------------------------------------------
// Photos: a scene gives the light (0 dark - 1 bright) at (u, v) for an image of aspect a = w / h;
// a print treatment turns it into pixels

const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const hash = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s); };
const disc = (u, v, a, cx, cy, r, soft = 0.008) => 1 - smooth(r - soft, r + soft, Math.hypot((u - cx) * a, v - cy));
const box = (u, v, x0, y0, x1, y1, soft = 0.004) => smooth(x0 - soft, x0 + soft, u) * (1 - smooth(x1 - soft, x1 + soft, u)) * smooth(y0 - soft, y0 + soft, v) * (1 - smooth(y1 - soft, y1 + soft, v));

const SCENES = {
  // dusk over a harbour: sky glow, a crane and a moored boat, the sun's road on the water
  harbour: (u, v, a) => {
    const horizon = 0.58;
    const glow = Math.exp(-(((u - 0.64) * a) ** 2 + (v - 0.46) ** 2) / 0.02);
    let L = v < horizon ? 0.35 + 0.5 * (v / horizon) + 0.35 * glow : 0.22 + 0.2 * (1 - (v - horizon) / (1 - horizon));
    if (v >= horizon) {
      const road = Math.exp(-(((u - 0.64) * a) ** 2) / 0.012) * (Math.sin(v * 160 + Math.sin(u * 40) * 2) > 0.1 ? 1 : 0.3);
      L += 0.55 * road * (1 - (v - horizon) * 1.2);
    }
    L += 0.5 * disc(u, v, a, 0.64, 0.5, 0.07);
    const crane = box(u, v, 0.82, 0.16, 0.835, horizon) + box(u, v, 0.66, 0.16, 0.97, 0.18) + box(u, v, 0.74, 0.18, 0.745, 0.32);
    const hull = box(u, v, 0.1, 0.54, 0.38, 0.6) + box(u, v, 0.2, 0.46, 0.3, 0.54) + box(u, v, 0.245, 0.2, 0.252, 0.46);
    L *= 1 - Math.min(1, crane + hull) * 0.92;
    return Math.min(1, L);
  },
  // a workshop table: bowls with round shading, their shadows, a bright wall
  stilllife: (u, v, a) => {
    const table = 0.62;
    let L = v < table ? 0.78 - 0.25 * v : 0.48 - 0.18 * (v - table);
    const shade = (cx, cy, r) => {
      const dx = ((u - cx) * a) / r, dy = (v - cy) / r, d = dx * dx + dy * dy;
      return d < 1 ? 0.18 + 0.75 * Math.max(0, -dx * 0.6 - dy * 0.5 + Math.sqrt(1 - d) * 0.6) : null;
    };
    L *= 1 - 0.45 * disc(u, v * 2.2, a / 2.2, 0.44, table * 2.2 + 0.08, 0.32, 0.05);
    for (const [cx, cy, r] of [[0.32, 0.6, 0.17], [0.62, 0.5, 0.13], [0.62, 0.32, 0.07], [0.82, 0.62, 0.09]]) {
      const s = shade(cx, cy, r);
      if (s !== null) L = s;
    }
    return Math.max(0, Math.min(1, L));
  },
  // ridges fading into the haze
  hills: (u, v) => {
    let L = 0.92 - 0.25 * v;
    for (let i = 0; i < 4; i++) {
      const ridge = 0.38 + 0.15 * i + 0.05 * Math.sin(u * (3 + i * 2.3) + i * 1.7) + 0.02 * Math.sin(u * 17 + i);
      if (v > ridge) L = 0.78 - 0.19 * i - 0.08 * (v - ridge);
    }
    return Math.max(0, L);
  },
  // a modernist block in raking light: ribbon windows, a stair tower, a sharp shadow
  facade: (u, v, a) => {
    if (v < 0.12) return 0.92 - v;
    let L = 0.7;
    const fv = (v * 10) % 1, fu = (u * 14) % 1;
    if (u > 0.18 && fv > 0.35 && fv < 0.85) L = fu < 0.08 ? 0.75 : 0.12 + 0.25 * fv;
    if (u < 0.18) L = box(u, v, 0.05, 0.2, 0.13, 0.95) > 0.5 ? 0.25 + 0.4 * ((v * 30) % 1 > 0.5) : 0.55;
    if (v > 0.12 + (1 - u) * 0.25 * a) L *= 0.6;
    return L;
  },
  // a portrait in profile against a soft light
  profile: (u, v, a) => {
    const L = 0.92 - 0.4 * Math.hypot((u - 0.3) * a * 0.5, v - 0.3);
    const head = disc(u, v, a, 0.52, 0.4, 0.2, 0.01);
    const nose = box(u, v, 0.66, 0.38, 0.72, 0.45, 0.01);
    const neck = box(u, v, 0.45, 0.52, 0.6, 0.8, 0.01);
    const body = disc(u, v * 0.7, a / 0.7, 0.5, 1.02 * 0.7, 0.38, 0.01);
    const sil = Math.min(1, head + nose + neck + body);
    return L * (1 - sil) + (0.08 + 0.35 * smooth(0.25, 0.75, u) * (1 - v)) * sil;
  },
};

// Treatments: gradient map with grain, two-ink risograph (posterised, slightly off register),
// line screen, halftone dots, and a grained colour mesh (no scene)
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function ramp(colors, t) {
  const k = Math.max(0, Math.min(0.9999, t)) * (colors.length - 1), i = Math.floor(k);
  return lerp(colors[i], colors[i + 1], k - i);
}

function renderPhoto(img, wpx, hpx, p) {
  const fx = p.fx || 'gradient', a = wpx / hpx;
  if (fx === 'mesh') {
    // blobs [u, v, radius, rgb] melted over a base colour, then grain
    for (let y = 0; y < hpx; y++) for (let x = 0; x < wpx; x++) {
      const u = (x + 0.5) / wpx, v = (y + 0.5) / hpx;
      let c = p.base;
      for (const [bu, bv, r, rgb] of p.blobs) c = lerp(c, rgb, Math.exp(-(((u - bu) * a) ** 2 + (v - bv) ** 2) / (r * r)));
      const g = (hash(x, y) - 0.5) * (p.grain ?? 10);
      blendPixel(img, x, y, c.map((ch) => Math.max(0, Math.min(255, ch + g))), 1);
    }
    return;
  }
  const scene = SCENES[p.scene];
  const L = new Float32Array(wpx * hpx);
  for (let y = 0; y < hpx; y++) for (let x = 0; x < wpx; x++) L[y * wpx + x] = scene((x + 0.5) / wpx, (y + 0.5) / hpx, a);
  const at = (x, y) => L[Math.min(hpx - 1, Math.max(0, y)) * wpx + Math.min(wpx - 1, Math.max(0, x))];
  for (let y = 0; y < hpx; y++) for (let x = 0; x < wpx; x++) {
    const l = at(x, y), n = hash(x + (p.seed || 0), y);
    if (fx === 'gradient') {
      blendPixel(img, x, y, ramp(p.ramp, l + (n - 0.5) * (p.grain ?? 0.08) * 0.35), 1);
    } else if (fx === 'riso') {
      // ink 2 (the colour) is printed first and lands 2 px off; ink 1 (dark) posterised in 4 steps
      blendPixel(img, x, y, p.paper, 1);
      const c2 = Math.max(0, Math.min(1, (0.9 - at(x - 2, y - 1)) * 1.5));
      if (c2 > 0) blendPixel(img, x, y, p.ink2, Math.min(1, c2 * (0.94 + 0.06 * n)));
      const c1 = Math.round(Math.max(0, Math.min(1, (0.62 - l) * 2)) * 4) / 4;
      if (c1 > 0) blendPixel(img, x, y, p.ink, c1 * (0.92 + 0.08 * hash(y, x)));
    } else if (fx === 'lines') {
      const pitch = p.pitch || 4, t = (1 - l) * pitch * 0.95, d = Math.abs(((y + x * 0.18) % pitch) - pitch / 2);
      blendPixel(img, x, y, p.paper, 1);
      blendPixel(img, x, y, p.ink, Math.max(0, Math.min(1, t / 2 - d + 0.5)));
    } else {
      const pitch = p.pitch || 5, r45 = Math.SQRT1_2;
      const sx = ((x + 0.5) * r45 + (y + 0.5) * r45) / pitch, sy = (-(x + 0.5) * r45 + (y + 0.5) * r45) / pitch;
      const cx = Math.round(sx), cy = Math.round(sy);
      const ix = Math.round((cx * r45 - cy * r45) * pitch), iy = Math.round((cx * r45 + cy * r45) * pitch);
      const r = pitch * 0.72 * Math.sqrt(Math.max(0, 1 - at(ix, iy)));
      blendPixel(img, x, y, p.paper, 1);
      blendPixel(img, x, y, p.ink, Math.max(0, Math.min(1, r - Math.hypot((sx - cx) * pitch, (sy - cy) * pitch) + 0.5)));
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Fixture objects: { id, x, y, w, h (mm), rotation, rgb, swatch, shape, photo, mark, text, style,
// ink, align, blend, opacity, effects } drawn on a page and described in the inventory the way
// review-tools.js captures it

function corners(o) {
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2, a = -((o.rotation || 0) * Math.PI) / 180;   // InDesign: + turns left
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const dx = (sx * o.w) / 2, dy = (sy * o.h) / 2;
    return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
  });
}

function bounds(o) {
  const pts = corners(o);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)].map((v) => Math.round(v * 1000) / 1000);
}

// The object alone, unrotated, on a transparent image of its own size
function renderObject(o) {
  const wpx = Math.round(o.w * PX), hpx = Math.round(o.h * PX);
  const img = createImage(wpx, hpx, [0, 0, 0, 0]);
  if (o.missing) {
    // InDesign's empty / missing graphic frame: a grey box crossed corner to corner
    fillRect(img, 0, 0, wpx, hpx, [226, 226, 226]);
    line(img, 0, 0, wpx, hpx, 1.2, [150, 150, 150]);
    line(img, wpx, 0, 0, hpx, 1.2, [150, 150, 150]);
    setText(img, o.missing, 6, hpx - 20, wpx - 12, 'label', [120, 120, 120]);
  } else if (o.photo) renderPhoto(img, wpx, hpx, o.photo);
  else if (o.outline) {
    const mask = typeMask(o.outline, wpx, hpx);
    for (let y = 1; y < hpx - 1; y++) for (let x = 1; x < wpx - 1; x++) {
      const m = mask[y * wpx + x] > 0.5;
      const edge = m && [mask[y * wpx + x - 1], mask[y * wpx + x + 1], mask[(y - 1) * wpx + x], mask[(y + 1) * wpx + x]].some((v) => v <= 0.5);
      if (edge) blendPixel(img, x, y, o.rgb || C.ink, 1);
    }
  } else if (o.shape === 'circle') roundRect(img, 0, 0, wpx, hpx, wpx / 2, o.rgb);
  else if (o.shape === 'ring') strokeRoundRect(img, 1, 1, wpx - 2, hpx - 2, (wpx - 2) / 2, 1, o.rgb);
  else if (o.rgb && o.round) roundRect(img, 0, 0, wpx, hpx, o.round * PX, o.rgb);
  else if (o.rgb) fillRect(img, 0, 0, wpx, hpx, o.rgb);
  if (o.clip) {
    // a photo pasted into letter outlines: only the inside of the letters keeps it
    const mask = typeMask(o.clip, wpx, hpx);
    for (let i = 0; i < wpx * hpx; i++) img.data[i * 4 + 3] = Math.round(img.data[i * 4 + 3] * mask[i]);
  }
  if (o.overset) {
    // the red overset marker at the bottom right of the frame
    const s = 3.2 * PX, x0 = wpx - s - 1, y0 = hpx - s - 1;
    fillRect(img, x0, y0, s, s, C.white);
    fillRect(img, x0, y0, s, 1.5, [230, 0, 0]); fillRect(img, x0, y0 + s - 1.5, s, 1.5, [230, 0, 0]);
    fillRect(img, x0, y0, 1.5, s, [230, 0, 0]); fillRect(img, x0 + s - 1.5, y0, 1.5, s, [230, 0, 0]);
    fillRect(img, x0 + s / 2 - 1, y0 + 3, 2, s - 6, [230, 0, 0]); fillRect(img, x0 + 3, y0 + s / 2 - 1, s - 6, 2, [230, 0, 0]);
  }
  if (o.mark) {
    const st = styleOf(o.mark.style), n = o.mark.text.split('\n').length;
    setText(img, o.mark.text, 0, (hpx - n * st.leading) / 2, wpx, o.mark.style, o.mark.ink, 'center');
  }
  if (o.text) {
    const st = styleOf(o.style || 'body');
    const pad = o.rgb && !o.round ? (o.inset ?? 3) * PX : 0;
    const top = o.round ? (hpx - st.leading) / 2 + 1 : pad;
    setText(img, o.text, pad, top, wpx - 2 * pad, o.style || 'body', o.ink || C.ink, o.round ? 'center' : o.align);
  }
  return img;
}

// Coverage (0-1) of text set at the top left of a w x h image: the outlines of letters
function typeMask({ text, style, x = 0, y = 0 }, w, h) {
  const img = createImage(w, h, [0, 0, 0, 0]);
  setText(img, text, x * PX, y * PX, w * 4, style, C.ink);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = img.data[i * 4 + 3] / 255;
  return out;
}

// Composite src (the object) onto img: rotation about its centre, opacity, multiply, bilinear sampling
function place(img, src, o) {
  const alpha = (o.opacity ?? 100) / 100, multiply = o.blend === 'multiply';
  const cx = (o.x + o.w / 2) * PX, cy = (o.y + o.h / 2) * PX;
  const a = ((o.rotation || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const pts = corners(o).map(([x, y]) => [x * PX, y * PX]);
  const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0])))), x1 = Math.min(img.width, Math.ceil(Math.max(...pts.map((p) => p[0]))));
  const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])))), y1 = Math.min(img.height, Math.ceil(Math.max(...pts.map((p) => p[1]))));
  const at = (x, y) => (x < 0 || y < 0 || x >= src.width || y >= src.height ? null : (y * src.width + x) * 4);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    // back into the object's own pixels (InDesign rotation: + turns left)
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
    const sx = dx * ca - dy * sa + src.width / 2 - 0.5, sy = dx * sa + dy * ca + src.height / 2 - 0.5;
    const fx = Math.floor(sx), fy = Math.floor(sy), tx = sx - fx, ty = sy - fy;
    let r = 0, g = 0, b = 0, cov = 0;
    for (const [ox, oy, k] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
      const o4 = at(fx + ox, fy + oy);
      if (o4 === null || !k) continue;
      const pa = (src.data[o4 + 3] / 255) * k;
      r += src.data[o4] * pa; g += src.data[o4 + 1] * pa; b += src.data[o4 + 2] * pa; cov += pa;
    }
    if (cov <= 0.002) continue;
    let rgb = [r / cov, g / cov, b / cov];
    if (multiply) { const d = (y * img.width + x) * 4; rgb = rgb.map((v, i) => (v * img.data[d + i]) / 255); }
    blendPixel(img, x, y, rgb, cov * alpha);
  }
}

function drawObject(img, o) {
  if ((o.effects || []).includes('drop shadow')) {
    shadow(img, { x: o.x * PX, y: o.y * PX, w: o.w * PX, h: o.h * PX }, { blur: 14, alpha: 0.32, dy: 7, radius: 2 });
  }
  place(img, renderObject(o), o);
}

function inventoryItem(o, pageId) {
  const type = o.type || (o.text ? 'TextFrame' : o.shape ? 'Oval' : 'Rectangle');
  const it = { id: o.id, type, pageId, bounds: bounds(o), rotation: o.rotation || 0, fill: o.swatch || (o.rgb ? 'Swatch' : 'None') };
  it.opacity = o.opacity ?? 100;
  if (o.effects) it.effects = o.effects;
  if (o.text) it.text = o.keepBreaks ? o.text : o.text.replace(/\n/g, ' ');
  if (o.name) it.name = o.name;
  return { ...it, ...(o.inv || {}) };
}

// The master: running head and folio (same before and after); none on full-bleed pages
function master(img, folio, { head = 'Dummy N° 12 · a fictional magazine', side = 'right', bare = false, ink = C.ink, bg = C.paper } = {}) {
  fillRect(img, 0, 0, img.width, img.height, bg);
  if (bare) return;
  if (head) setText(img, head, M * PX, 4 * PX, 90 * PX, 'label', ink);
  setText(img, 'The harbour issue', (W - M - 60) * PX, 4 * PX, 60 * PX, 'label', ink, 'right');
  const fx = side === 'left' ? M * PX : (W - M - 20) * PX;
  setText(img, String(folio).padStart(2, '0'), fx, (H - 7) * PX, 20 * PX, 'label', ink, side === 'left' ? 'left' : 'right');
}

// A page rendered with its 3 mm bleed (as the review exports pages): objects that reach the trim
// run on into the bleed, as a layout made for print does (noBleed: an object that stops at the
// trim, the mistake job-repair fixes). bleed: false renders the trimmed page alone.
const BLEED = 3;
const intoBleed = (o) => {
  if (o.noBleed) return o;
  const e = 0.05, x1 = o.x + o.w, y1 = o.y + o.h;
  const x = o.x <= e ? o.x - BLEED : o.x, y = o.y <= e ? o.y - BLEED : o.y;
  return { ...o, x, y, w: (x1 >= W - e ? x1 + BLEED : x1) - x, h: (y1 >= H - e ? y1 + BLEED : y1) - y };
};
const pageImage = (objects, folio, opts = {}) => {
  if (opts.bleed === false) {
    const img = createImage(W * PX, H * PX, [...C.paper, 255]);
    master(img, folio, opts);
    objects.forEach((o) => drawObject(img, o));
    return img;
  }
  const B = BLEED * PX;
  const img = createImage((W + 2 * BLEED) * PX, (H + 2 * BLEED) * PX, [...C.paper, 255]);
  const trim = createImage(W * PX, H * PX, [...C.paper, 255]);
  master(trim, folio, opts);
  // the master's background colour fills the bleed too, its type stays on the page
  fillRect(img, 0, 0, img.width, img.height, opts.bg || C.paper);
  blit(trim, img, B, B);
  const shift = (o) => ({ ...o, x: o.x + BLEED, y: o.y + BLEED });
  objects.forEach((o) => drawObject(img, shift(intoBleed(o))));
  return img;
};

const page = (id, number, objects) => ({ id, index: number - 1, number, name: String(number), widthMm: W, heightMm: H, bleed: [BLEED, BLEED, BLEED, BLEED], items: objects.map((o) => inventoryItem(o, id)) });
const inventory = (pages, allPages) => ({
  document: { name: 'Dummy-12.indd', pageCount: allPages.length, allPageIds: allPages.map((p) => p.id), allPages },
  pages, pageIds: pages.map((p) => p.id), resolution: PX * 25.4,
});

const hline = (id, x, y, w, rgb = C.rule) => ({ id, x, y, w, h: 0.35, rgb, swatch: 'Black', name: 'Rule' });
const vline = (id, x, y, h, rgb = C.rule) => ({ id, x, y, w: 0.35, h, rgb, swatch: 'Black', name: 'Rule' });

// ---------------------------------------------------------------------------------------------
// Scenario 1, the feature. Page 1, a poster-like opener: HARBOUR in giant red type running off
// the page, a portrait overprinted on it. The client's round: the issue block goes black, the
// "Free entry" tag is turned, the portrait is enlarged and softened, the small photo is set on
// the margin, the dates card gets a shadow.
// Page 2, the shop on one big figure: the price is corrected (39 → 45 €, two → three colours),
// "New" removed, "-20 %" added, the hero photo moved on to page 3.

const issue = (swatch, rgb) => ({ id: 11, x: M, y: 12, w: 24, h: 24, rgb, swatch, name: 'Issue block', mark: { text: 'DUMMY\nN° 12', style: 'small', ink: C.white } });
const intro = { id: 14, x: 42, y: 12, w: 70, h: 26, text: 'The harbour workshops\nSix halls, forty makers, one quay\nOpen days, 17 to 19 April', style: 'small', ink: C.blue };
const giant = { id: 12, x: 4, y: 26, w: 220, h: 150, text: 'Har\nbour', style: 'poster', ink: C.signal };
const portrait = { id: 23, x: 44, y: 58, w: 64, h: 104, photo: { scene: 'profile', fx: 'gradient', ramp: [C.blue, [120, 160, 230], C.white], grain: 0.1 }, swatch: 'None', blend: 'multiply', name: 'Portrait' };
const credits = { id: 15, x: 112, y: 64, w: 26, h: 60, text: 'Printers\nBinders\nGlaziers\nTypefounders\nPhotographers', style: 'small', ink: C.blue, align: 'right' };
const tag = { id: 21, x: 106, y: 140, w: 30, h: 13, rgb: C.ink, swatch: 'Black', name: 'Free entry tag', mark: { text: 'FREE ENTRY', style: 'small', ink: C.white } };
const thumb = { id: 22, x: 15, y: 176, w: 34, h: 22, photo: { scene: 'harbour', fx: 'gradient', ramp: [C.navy, C.blue, [250, 190, 160], C.white] }, swatch: 'None', name: 'Small photo' };
const datesCard = { id: 24, x: 92, y: 176, w: 44, h: 22, rgb: C.white, swatch: 'Paper', inset: 3, text: '17–19 April\n1 Example Quay, Sampletown', style: 'small', ink: C.blue, name: 'Dates card' };
const opener = { id: 25, x: 54, y: 176, w: 34, h: 22, text: 'Feature, page 4. Photographs by the makers themselves.', style: 'italic', ink: C.grey };

const page1Before = [issue('Ink blue', C.blue), intro, giant, portrait, credits, tag, thumb, opener, datesCard];
const page1After = [
  issue('Black', C.ink), intro, giant,                                                             // fill
  { ...portrait, x: W / 2 - 36, y: 52, w: 72, h: 116, opacity: 80 }, credits, { ...tag, rotation: 12 },     // resize + opacity, rotation
  { ...thumb, x: M }, opener, { ...datesCard, effects: ['drop shadow'] },                          // move, fx
];

const shopBar = { id: 50, x: 24, y: 0, w: 22, h: 150, rgb: C.yellow, swatch: 'Yellow', name: 'Bar' };
const priceBefore = { id: 31, x: 6, y: 10, w: 200, h: 84, text: '39 €', style: 'poster', ink: C.ink };
const priceAfter = { ...priceBefore, text: '45 €' };
const whatBefore = { id: 37, x: 52, y: 92, w: 84, h: 34, text: 'In two colours: a risograph poster, A3, signed by hand.', style: 'sub' };
const whatAfter = { ...whatBefore, text: 'In three colours: a risograph poster, A3, signed by hand.' };
const shopNote = { id: 36, x: 52, y: 124, w: 70, h: 24, text: 'Pulled in hall 3 in runs of fifty. Free shipping from 50 euros, collection at the quay on Saturdays.', style: 'italic', ink: C.grey };
const sticker = { id: 32, x: 108, y: 80, w: 26, h: 10, rgb: C.signal, swatch: 'Signal', round: 5, text: 'New', style: 'pill', ink: C.white };
const badge = { id: 33, x: 108, y: 80, w: 28, h: 10, rgb: C.ink, swatch: 'Black', round: 5, text: '-20 %', style: 'pill', ink: C.yellow };
const crossA = { id: 51, x: 128, y: 120, w: 8, h: 8, text: '+', style: 'sub', ink: C.grey };
const photo = { id: 34, x: 0, y: 150, w: W, h: 60, photo: { scene: 'facade', fx: 'gradient', ramp: [C.ink, [90, 90, 96], [214, 214, 210], C.white], grain: 0.1 }, swatch: 'None', name: 'Hero photo' };
const photoMoved = { ...photo, x: 0, y: 108, w: 66, h: 102 };

const studio = { id: 41, x: M, y: 14, w: 124, h: 55, text: 'THE\nSTUDIO', style: 'huge' };
const studioLabel = { id: 43, x: M, y: 70, w: 124, h: 6, text: 'Open daily 10 to 7', style: 'spaced' };
const studioRule = vline(47, 72, 84, 114);
const studioBody = { id: 42, x: 78, y: 84, w: 58, h: 114, align: 'justify', style: 'body', text: 'Bring a file, leave with a proof. Paper, inks and bindings are chosen with you at the press, and every sheet is checked by hand before it leaves the hall.\nSmall runs are the rule: fifty posters, two hundred cards, a single book. A correction stays a correction: one word changes, and nothing else moves on the page.\nThe studio keeps every proof. Ask for the one before, it is in the drawer.' };
const studioPull = { id: 44, x: M, y: 84, w: 54, h: 20, text: 'Hall 3, 1 Example Quay, Sampletown (a place that does not exist).', style: 'small' };

// The language of the review labels: English, then French for the images README.fr.md shows in French
let LANG = 'en';

const P = (n, side, spread) => ({ id: n, name: String(n), spread, side });

async function scenarioEdits() {
  const all = [P(1, 'single', 1), P(2, 'single', 2), P(3, 'single', 3)];
  const shop = [shopBar, shopNote, crossA];
  const p2b = [...shop, priceBefore, whatBefore, sticker, photo], p2a = [...shop, priceAfter, whatAfter, badge];
  const p3 = [studio, studioLabel, studioRule, studioBody, studioPull];
  const p3b = p3, p3a = [...p3, photoMoved];
  const before = inventory([page(1, 1, page1Before), page(2, 2, p2b), page(3, 3, p3b)], all);
  const after = inventory([page(1, 1, page1After), page(2, 2, p2a), page(3, 3, p3a)], all);
  const images = {
    'before:1': pageImage(page1Before, 1, { bare: true }), 'after:1': pageImage(page1After, 1, { bare: true }),
    'before:2': pageImage(p2b, 2, { head: null }), 'after:2': pageImage(p2a, 2, { head: null }),
    'before:3': pageImage(p3b, 3), 'after:3': pageImage(p3a, 3),
  };
  // align_objects centred the portrait on the page: the review draws the page centre and names it
  const alignments = new Map([[23, { lines: [{ o: 'v', pos: W / 2, kind: 'page-center' }] }]]);
  return compareSnapshots({ before, after, source: memorySource(images, { alignments }), language: LANG, crop: false });
}

// ---------------------------------------------------------------------------------------------
// Scenario 2: page map of the facing-pages magazine, page 6 moved after page 2 and a page added.
// Eight pages, each its own kind of page.

const NEON = { base: C.blue, blobs: [[0.2, 0.3, 0.45, C.pink], [0.55, 0.62, 0.3, C.lime], [0.75, 0.2, 0.35, C.cyan], [0.3, 0.85, 0.35, C.orange]] };
const DUSKMESH = { base: [255, 110, 70], blobs: [[0.15, 0.1, 0.45, C.pink], [0.95, 0.25, 0.35, C.violet], [0.5, 0.95, 0.4, C.orange]], grain: 26 };
const NIGHT = { base: C.navy, blobs: [[0.1, 1, 0.5, [190, 210, 240]], [0.9, 0.1, 0.4, [10, 14, 30]]], grain: 18 };
const grid = (ids, rgb) => [...[30, 60, 90, 120, 150, 180].map((y, i) => hline(ids + i, 0, y, W, rgb)), ...[37, 74, 111].map((x, i) => vline(ids + 10 + i, x, 0, H, rgb))];
const TEMPLATES = [
  // 1 cover: a neon mesh and one giant letter
  () => [{ id: 1, x: 0, y: 0, w: W, h: H, photo: { fx: 'mesh', ...NEON } }, { id: 2, x: -6, y: 40, w: 200, h: 180, text: 'A', style: { base: 'poster', size: 230, leading: 176 }, ink: C.pink }, { id: 3, x: 80, y: 12, w: 56, h: 30, text: 'Dummy\nN° 12', style: 'head', ink: C.white }, { id: 4, x: 80, y: 60, w: 56, h: 40, text: 'The harbour issue. Six halls, forty makers, one quay.', style: 'small', ink: C.white }],
  // 2 opener: giant type, a portrait overprinted
  () => [{ id: 1, x: 4, y: 26, w: 220, h: 150, text: 'Har\nbour', style: 'poster', ink: C.signal }, { id: 2, x: 44, y: 58, w: 64, h: 104, photo: { scene: 'profile', fx: 'gradient', ramp: [C.blue, [120, 160, 230], C.white] }, blend: 'multiply' }],
  // 3 a night gradient, light type on a visible grid
  () => [{ id: 1, x: 0, y: 0, w: W, h: H, photo: { fx: 'mesh', ...NIGHT } }, ...grid(10, [150, 170, 210]), { id: 2, x: 6, y: 24, w: 140, h: 180, text: 'think\nless,\nprint\nmore', style: 'posterLight', ink: [200, 215, 245] }],
  // 4 Swiss: lowercase title, red circle, black-and-white photo
  () => [{ id: 1, x: M, y: 12, w: 80, h: 60, text: 'six\nhalls', style: 'huge' }, { id: 2, x: 30, y: 80, w: 70, h: 70, shape: 'circle', rgb: C.signal }, { id: 3, x: 74, y: 70, w: 74, h: 140, photo: { scene: 'facade', fx: 'gradient', ramp: [C.ink, [214, 214, 210], C.white] } }],
  // 5 type specimen: black, construction circles, one letter
  () => [{ id: 1, x: 0, y: 0, w: W, h: H, rgb: C.ink }, ...grid(10, [70, 70, 74]), { id: 2, x: 14, y: 50, w: 120, h: 120, shape: 'ring', rgb: [150, 150, 154] }, { id: 3, x: 34, y: 40, w: 120, h: 160, text: 'R', style: 'poster', ink: C.white }],
  // 6 one figure on a yellow bar
  () => [{ id: 1, x: 24, y: 0, w: 22, h: 150, rgb: C.yellow }, { id: 2, x: 8, y: 14, w: 140, h: 62, text: '84%', style: { base: 'poster', size: 160, leading: 124, track: -5 } }, { id: 3, x: 52, y: 96, w: 84, h: 40, text: 'of the sheets printed on the quay are recycled paper.', style: 'sub' }],
  // 7 text page
  () => [studio, studioLabel, studioRule, studioBody, studioPull],
  // 8 back cover: a warm mesh, light type
  () => [{ id: 1, x: 0, y: 0, w: W, h: H, photo: { fx: 'mesh', ...DUSKMESH } }, { id: 2, x: M, y: 50, w: 130, h: 100, text: 'See you\nin June.', style: 'posterLight', ink: C.white }, { id: 3, x: M, y: 190, w: 124, h: 8, text: 'Dummy N° 13 · the paper issue', style: 'small', ink: C.white }],
];
const BARE = new Set([1, 3, 5, 8]);
const thumbPage = (n, tint = null) => {
  let objs = TEMPLATES[(n - 1) % TEMPLATES.length]();
  if (tint) objs = objs.map((o) => tint(o));
  return pageImage(objs, n, { side: n % 2 ? 'right' : 'left', bare: BARE.has(n), bleed: false });
};

async function scenarioPages() {
  // spreads: [1] [2 3] [4 5] [6 7]   ->   [1] [2 6] [3 4] [5 8] [7]   (6 moved after 2, 8 added)
  const facing = (ids) => ids.map((id, i) => ({ id, name: String(i + 1), spread: Math.floor((i + 1) / 2), side: i === 0 || i % 2 === 0 ? 'RIGHT_HAND' : 'LEFT_HAND' }));   // as InDesign names them
  const before = inventory([], facing([1, 2, 3, 4, 5, 6, 7]));
  const after = inventory([], facing([1, 2, 6, 3, 4, 5, 8, 7]));
  before.pageIds = []; after.pageIds = [];
  const source = memorySource({});
  source.thumbnails = async (list) => new Map(list.map((p) => [p.id, thumbPage(p.id)]));
  source.pageImage = (side, id) => thumbPage(id);
  return compareSnapshots({ before, after, source, language: LANG });
}

// ---------------------------------------------------------------------------------------------
// Scenario 3: the French edition's spread, on a Swiss grid. The band across the fold is widened
// and turns red; the slogan loses a forced line break and the opening hours get their no-break
// space (the table names both).

const frTitle = { id: 62, x: M, y: 14, w: 130, h: 26, text: 'l’atelier', style: 'display' };
const sloganBefore = { id: 63, x: M, y: 46, w: 92, h: 24, text: 'Un papier recyclé, \nimprimé près de chez vous.', style: 'sub', keepBreaks: true };
const sloganAfter = { ...sloganBefore, text: 'Un papier recyclé, imprimé près de chez vous.' };
const circle = { id: 70, x: 58, y: 84, w: 90, h: 90, shape: 'circle', rgb: C.signal, swatch: 'Signal', name: 'Circle' };
const makers = { id: 71, x: M, y: 124, w: 46, h: 50, text: 'Imprimerie Fictive\nAtelier Exemple\nVerre Factice\nPapiers Témoin\nStudio Maquette\nFonderie Factice', style: 'small' };
const frRule = hline(72, M, 120, 46);
const spreadBand = (x, rgb, swatch) => ({ id: 61, x, y: 190, w: 2 * W - x, h: 20, rgb, swatch, name: 'Banner' });
const frPhoto = { id: 66, x: 0, y: 0, w: 76, h: 190, photo: { scene: 'facade', fx: 'gradient', ramp: [C.ink, [96, 96, 100], [222, 222, 218], C.white], grain: 0.1, seed: 3 }, swatch: 'None', name: 'Photo' };
const frWhere = { id: 73, x: 82, y: 12, w: 54, h: 22, text: 'maison fictive du livre\n1 quai de l’Exemple\nVillefictive', style: 'small' };
const frDate = { id: 74, x: 82, y: 40, w: 54, h: 60, text: '17\n04', style: 'huge', align: 'right' };
const frDateRule = hline(75, 82, 102, 54);
const hoursBefore = { id: 64, x: 82, y: 106, w: 38, h: 16, text: 'Horaires d’ouverture : de 9 h à 19 h', style: 'small' };
const hoursAfter = { ...hoursBefore, text: 'Horaires d’ouverture : de 9 h à 19 h' };
const frBody = { id: 65, x: 82, y: 128, w: 54, h: 58, align: 'justify', style: 'body', text: 'Chaque correction est faite à l’endroit demandé, puis comparée planche par planche avant l’enregistrement. Rien d’autre ne bouge sur la page : ni les styles, ni les blocs voisins.' };
const bandText = { id: 67, x: 82, y: 196, w: 54, h: 8, text: 'Entrée libre', style: 'spaced', ink: C.white };

async function scenarioSpread() {
  const all = [P(2, 'left', 9), P(3, 'right', 9)];
  // the band spans both pages: each page shows its own part
  const bandOn = (b, pageX) => ({ ...b, x: b.x - pageX });
  const before = spreadBand(70, C.ink, 'Black'), after = spreadBand(40, C.signal, 'Signal');
  const leftB = [frTitle, sloganBefore, circle, frRule, makers, bandOn(before, 0)];
  const leftA = [frTitle, sloganAfter, circle, frRule, makers, bandOn(after, 0)];
  const rightB = [frPhoto, frWhere, frDate, frDateRule, hoursBefore, frBody, bandOn(before, W), bandText];
  const rightA = [frPhoto, frWhere, frDate, frDateRule, hoursAfter, frBody, bandOn(after, W), bandText];
  const inv = (l, r) => {
    const out = inventory([page(2, 2, l), page(3, 3, r.filter((o) => o.id !== 61))], all);
    out.unit = 'spread';
    return out;
  };
  const opts = { bare: true };
  const images = { 'before:2': pageImage(leftB, 2, opts), 'after:2': pageImage(leftA, 2, opts), 'before:3': pageImage(rightB, 3, opts), 'after:3': pageImage(rightA, 3, opts) };
  return compareSnapshots({ before: inv(leftB, rightB), after: inv(leftA, rightA), source: memorySource(images), language: LANG, crop: false });
}

// ---------------------------------------------------------------------------------------------
// Scenario 4: the document from above (view_page_map), two layouts and a hidden spread

// the print layout: the same pages in CMYK, where neon and deep blues fall back
const dull = (rgb) => rgb.map((v) => Math.round(v * 0.72 + 40));
const dullPhoto = (p) => p && { ...p, base: p.base && dull(p.base), blobs: p.blobs && p.blobs.map(([u, v, r, c]) => [u, v, r, dull(c)]), ramp: p.ramp && p.ramp.map(dull) };
const printTint = (o) => ({ ...o, rgb: o.rgb && dull(o.rgb), ink: o.ink && dull(o.ink), photo: dullPhoto(o.photo) });

function documentMap() {
  const TH = 120;
  const pages = [];
  let id = 1;
  for (const layout of ['Web RGB', 'Print CMYK']) {
    for (let n = 1; n <= 8; n++) {
      const img = thumbPage(n, layout === 'Print CMYK' ? printTint : null);
      const thumb = scaleImage(img, Math.round((img.width * TH) / img.height), TH);
      const hidden = layout === 'Web RGB' && (n === 6 || n === 7);
      pages.push({ id: id++, name: String(n), hidden, spread: `${layout}-${Math.floor(n / 2)}`, side: n === 1 ? 'right' : n % 2 ? 'right' : 'left', layout, thumb, sizeLabel: '148 × 210 mm' });
    }
  }
  return { file: 'document-map.png', caption: 'Page map – 2 layouts, a hidden spread', png: encodePng(buildOverviewMap({ pages, title: 'Dummy-12.indd · 16 pages · 2 layouts' })) };
}

// ---------------------------------------------------------------------------------------------
// Scenario 5: compare_layouts, the cover in the web and the print layouts (each named in a white
// box): the neon mesh cannot print in CMYK, the swatches differ, the print version adds a mark

function layoutComparison() {
  const L0 = labelsFor('en');
  const L = { ...L0, before: 'Web RGB', after: 'Print CMYK', legend: { modified: 'Differs', moved: L0.legend.moved, removed: 'Only Web RGB', added: 'Only Print CMYK' } };
  const make = (base, cmyk) => [
    { id: base + 3, x: 0, y: 0, w: W, h: H, photo: { fx: 'mesh', ...(cmyk ? dullPhoto(NEON) : NEON) }, swatch: 'None', name: 'Cover mesh' },
    { id: base + 2, x: 8, y: 20, w: 140, h: 100, text: 'Our\nservices', style: 'posterLight', ink: C.white },
    { id: base + 1, x: M, y: 128, w: 124, h: 1.2, rgb: cmyk ? C.dullBlue : C.white, swatch: cmyk ? 'Ink blue CMYK' : 'White RGB', name: 'Rule' },
    { id: base + 4, x: M, y: cmyk ? 146 : 134, w: 90, h: 30, text: 'Proofs, paper and binding, chosen with you at the press. Small runs, signed sheets.', style: 'sub', ink: C.white },
    ...(cmyk ? [{ id: base + 5, x: M, y: 182, w: 26, h: 10, rgb: C.white, swatch: 'Paper CMYK', round: 5, text: 'CMYK', style: 'pill', ink: C.ink }] : []),
  ];
  const a = make(70, false), b = make(80, true);
  const pa = page(1, 1, a), pb = page(2, 1, b);
  const { rows } = compareLayoutPages(pa, pb, L);
  const imgA = pageImage(a, 1, { bare: true, bleed: false }), imgB = pageImage(b, 1, { bare: true, bleed: false });
  const zonesA = [], zonesB = [], seen = new Set();
  for (const r of rows) {
    if (seen.has(r.zone)) continue;
    seen.add(r.zone);
    const ra = r.a && boundsToRect(r.a.bounds, W, imgA), rb = r.b && boundsToRect(r.b.bounds, W, imgB);
    if (ra) zonesA.push({ rect: ra, zone: r.zone, kind: r.kind });
    if (rb) zonesB.push({ rect: rb, zone: r.zone, kind: r.kind });
  }
  return { file: 'compare-layouts.png', caption: 'Layouts compared – page 1', png: encodePng(buildPageComposite({ before: imgA, after: imgB, beforeZones: zonesA, afterZones: zonesB, L, beforeName: '1', afterName: '1', beforeBadge: 'Web RGB', afterBadge: 'Print CMYK' })) };
}

// ---------------------------------------------------------------------------------------------
// The critical jobs, one page each, as the agent does them on a real document

const one = (n, objects) => [page(n, n, objects)];
const single = (n) => [P(n, 'single', n)];
async function review(n, beforeObjs, afterObjs, opts = {}, extra = {}) {
  const before = inventory(one(n, beforeObjs), single(n)), after = inventory(one(n, afterObjs), single(n));
  if (extra.docBefore) Object.assign(before.document, extra.docBefore);
  if (extra.docAfter) Object.assign(after.document, extra.docAfter);
  const images = { [`before:${n}`]: pageImage(beforeObjs, n, opts), [`after:${n}`]: pageImage(afterObjs, n, opts) };
  return compareSnapshots({ before, after, source: memorySource(images, extra), language: LANG, crop: false });
}

// Grid: "put page 4 back on the grid". snap_to_grid moves each block onto the 6-column grid and
// the master guide; the review draws the lines each block now holds.
const COL6 = (n) => M + (n - 1) * (124 + 4) / 6;            // column n starts here (gutter 4 mm)
const COL6END = (n) => COL6(n) + (124 - 5 * 4) / 6;
function gridPages() {
  const title = { id: 100, x: M, y: 14, w: 124, h: 56, text: 'six halls,\none order', style: 'huge' };
  const p1 = (x, y, w, h) => ({ id: 101, x, y, w, h, photo: { scene: 'profile', fx: 'gradient', ramp: [C.blue, [120, 160, 230], C.white], grain: 0.04 }, swatch: 'None', name: 'Portrait' });
  const p2 = (x, y, w, h) => ({ id: 102, x, y, w, h, photo: { scene: 'facade', fx: 'gradient', ramp: [C.ink, [110, 110, 116], [226, 226, 222], C.white] }, swatch: 'None', name: 'Facade' });
  const capA = { id: 104, x: M, y: 130, w: 56, h: 10, text: 'Hall 1, the binders at work.', style: 'italic', ink: C.grey };
  const capB = { id: 105, x: COL6(4), y: 188, w: 60, h: 10, text: 'Hall 4, seen from the quay.', style: 'italic', ink: C.grey };
  // where snap_to_grid put the two photos in InDesign (tolerance 5 mm), and the lines it used
  const G = LIVE.grid, at = (o) => [o.x, o.y, o.w, o.h];
  const before = [title, p1(...at(G.portrait.before)), p2(...at(G.facade.before)), capA, capB];
  const after = [title, p1(...at(G.portrait.after)), p2(...at(G.facade.after)), capA, capB];
  const alignments = new Map([[101, { lines: G.portrait.lines, grid: G.portrait.grid }], [102, { lines: G.facade.lines, grid: G.facade.grid }]]);
  return { before, after, alignments };
}
async function scenarioGrid() {
  const { before, after, alignments } = gridPages();
  return review(4, before, after, {}, { alignments });
}

// Swatches: "the brand violet is now our signal red". replace_swatches recolours every object
// using the old swatch and the swatch list follows; the table folds the four identical rows.
async function scenarioSwatches() {
  const ink = (rgb, swatch) => [
    { id: 110, x: 0, y: 0, w: 20, h: H, rgb, swatch, name: 'Side bar' },
    { id: 111, x: 46, y: 92, w: 96, h: 96, shape: 'circle', rgb, swatch, name: 'Moon' },
    { id: 112, x: 26, y: 182, w: 122, h: 28, rgb, swatch, name: 'Foot band' },
    { id: 113, x: 104, y: 14, w: 30, h: 30, shape: 'circle', rgb, swatch, name: 'Dot' },
  ];
  const type = [
    { id: 114, x: 26, y: 14, w: 120, h: 90, text: 'night\nof the\npresses', style: 'huge' },
    { id: 115, x: 26, y: 104, w: 54, h: 40, text: 'Every press of the quay running from 8 pm to 2 am. Bring paper, leave with a print.', style: 'small' },
    { id: 116, x: 30, y: 188, w: 110, h: 14, text: 'Saturday 18 April · Halls 1 to 6', style: 'spaced', ink: C.white },
  ];
  const swatches = (name, value) => [{ name: 'Black', value: 'CMYK 0/0/0/100' }, { name, value }];
  return review(5, [...ink(C.violet, 'Violet'), ...type], [...ink(C.signal, 'Signal'), ...type], { bare: true }, {
    docBefore: { swatches: swatches('Violet', 'CMYK 65/85/0/0') }, docAfter: { swatches: swatches('Signal', 'CMYK 0/85/80/0') },
  });
}

// Type: "one family for the headings, body at 9/12". replace_fonts moves the headings to the brand
// family; one change to the Body paragraph style resets the three columns at once.
async function scenarioType() {
  const head = (light) => [
    { id: 120, x: M, y: 12, w: 124, h: 62, text: 'reading\nthe quay', style: light ? 'posterLight' : 'huge', inv: { fonts: [light ? 'Display Light' : 'Brand Sans Black'] } },
    { id: 121, x: M, y: 76, w: 124, h: 10, text: 'Notes from six halls', style: light ? 'lead' : 'sub', inv: { fonts: [light ? 'Display Light' : 'Brand Sans Bold'] } },
  ];
  const body = (style) => [
    { id: 122, x: M, y: 94, w: 38, h: 104, text: 'Typographic clarity comes in two flavours: legibility and readability. The first is the letter, the second is the page. A legible face can still make a tiring column, when its size and leading change from one story to the next.', style, align: 'justify', inv: { paragraphStyles: ['Body'] } },
    { id: 123, x: 55, y: 94, w: 38, h: 104, text: 'A column set at one size and one leading reads like a calm voice. Three sizes in one story read like an argument. The fix is never frame by frame: it is the style, defined once, applied everywhere.', style, align: 'justify', inv: { paragraphStyles: ['Body'] } },
    { id: 124, x: 98, y: 94, w: 38, h: 104, text: 'So the style changes once, and every frame that uses it follows: the review names the style, not each line. Headings move to one family, the body to nine on twelve, and nothing else on the page moves.', style, align: 'justify', inv: { paragraphStyles: ['Body'] } },
  ];
  const rules = [hline(125, M, 90, 124), vline(126, 52.5, 94, 100), vline(127, 95.5, 94, 100)];
  const styleDef = (size, leading) => ({ paragraphStyles: [{ name: 'Body', value: { font: 'Brand Sans Regular', size, leading } }] });
  return review(6, [...head(true), ...rules, ...body({ base: 'body', leading: 20 })], [...head(false), ...rules, ...body('body')], {}, {
    docBefore: styleDef(9.3, 13), docAfter: styleDef(9, 12),
  });
}

// Repair: "fix page 7 before it goes to print". preflight_document names each problem by id; the
// opener photo goes into the bleed and the overset story gets the room it needs
// (set_object_geometry), the missing photo is relinked (relink_graphic). Link statuses as InDesign
// reports them.
async function scenarioRepair() {
  const title = { id: 131, x: M, y: 86, w: 124, h: 52, text: 'the north\nhall', style: 'huge' };
  const story = 'Nine o’clock, and the north hall is already loud. Two presses, one guillotine, a table of proofs drying under the skylight. The binders arrive at ten and the glaziers at noon, when the light turns. Nothing here is fast, and that is the point.';
  const before = [
    { id: 130, x: 0, y: 0, w: 146.6, h: 80, noBleed: true, photo: { scene: 'harbour', fx: 'gradient', ramp: [C.navy, C.blue, [140, 180, 230], C.white] }, swatch: 'None', name: 'Opener photo', inv: { link: 'quay-dawn.tif', linkStatus: 'NORMAL' } },
    title,
    { id: 132, x: M, y: 142, w: 70, h: 30, text: story, style: 'dropcap', overset: true, inv: { overflows: true } },
    { id: 133, x: 88, y: 142, w: 48, h: 44, missing: 'press-room.tif', swatch: 'None', inv: { link: 'press-room.tif', linkStatus: 'LINK_MISSING' } },
  ];
  const after = [
    { ...before[0], x: -3, y: -3, w: 154, h: 86 },
    title,
    { ...before[2], h: 58, overset: false, inv: { overflows: false } },
    { id: 133, x: 88, y: 142, w: 48, h: 44, photo: { scene: 'stilllife', fx: 'gradient', ramp: [C.ink, [120, 110, 100], [235, 225, 210], C.white] }, swatch: 'None', inv: { link: 'press-room.tif', linkStatus: 'NORMAL' } },
  ];
  return review(7, before, after);
}

// Paste into: "put the harbour photo inside the letters". paste_into re-creates the photo inside
// the letter outlines; the review follows it under its new id, "moved into" the outlines.
async function scenarioPasteInto() {
  const letters = { text: 'SEA', style: { base: 'poster', track: -14 }, x: -2, y: 30 };
  const outlines = { id: 140, x: 0, y: 0, w: W, h: 130, outline: letters, rgb: C.ink, swatch: 'None', name: 'Letter outlines', type: 'Polygon' };
  const intro = { id: 141, x: M, y: 136, w: 124, h: 30, text: 'The sea, inside the letters: one photograph pasted into the outlines of the word.', style: 'lead' };
  const credits = { id: 142, x: M, y: 178, w: 80, h: 20, text: 'Dummy N° 12 · Cover story\nPhotograph: an imaginary quay at dusk', style: 'small' };
  const dusk = { scene: 'harbour', fx: 'gradient', ramp: [C.navy, [92, 46, 84], C.signal, C.orange, [255, 236, 200]], grain: 0.1 };
  const loose = { id: 143, x: 96, y: 168, w: 40, h: 30, photo: dusk, swatch: 'None', name: 'Dusk photo', inv: { link: 'quay-dusk.tif' } };
  const inside = { id: 144, x: 0, y: 0, w: W, h: 130, photo: dusk, clip: letters, swatch: 'None', name: 'Dusk photo', inv: { link: 'quay-dusk.tif' } };
  const idMoves = new Map([[143, { id: 144, into: { type: 'Polygon', id: 140, name: 'Letter outlines' } }]]);
  return review(8, [outlines, intro, credits, loose], [inside, outlines, intro, credits], { bare: true }, { idMoves });
}

// French typography: "apply the French rules to page 9". french_typography sets « » with their
// spaces, the typographic apostrophe, dashes in incises, the ellipsis, the no-break spaces before
// : ; ! ? and in numbers; the review frames each changed line and names the special spaces.
async function scenarioFrench() {
  const kicker = { id: 150, x: M, y: 12, w: 124, h: 5, text: 'Programme · une édition fictive', style: 'label', ink: C.grey };
  const title = { id: 151, x: M, y: 18, w: 124, h: 60, text: 'salon\ndu livre', style: 'huge', ink: C.signal };
  const quote = (t) => ({ id: 152, x: M, y: 84, w: 124, h: 30, text: t, style: 'lead', name: 'Exergue' });
  const rule = hline(153, M, 118, 124);
  const body = (t) => ({ id: 154, x: M, y: 128, w: 72, h: 60, text: t, style: 'body', align: 'justify', name: 'Chapô' });
  const box = vline(155, 90, 128, 56);
  const hours = (t) => ({ id: 156, x: 95, y: 128, w: 41, h: 60, text: t, style: 'small', name: 'Horaires' });
  // the texts as typed, then as french_typography left them in InDesign
  const F = LIVE.french;
  const before = [kicker, title, quote(F.quote.before), rule, body(F.body.before), box, hours(F.hours.before)];
  const after = [kicker, title, quote(F.quote.after), rule, body(F.body.after), box, hours(F.hours.after)];
  return review(9, before, after, { head: null });
}

// ---------------------------------------------------------------------------------------------
// compare_pages: page 4 before and after it went back on the grid, laid over each other
// A paragraph with its weak breaks and short last line fixed by no-break spaces, as fix_line_problems
// does (the fixture's own wrapping, the server's classifier)
function nbspFixed(text, style, widthPx) {
  const st = styleOf(style);
  const linesOf = (t) => wrap(t, st, () => widthPx);
  const probs = (t) => lineProblems(linesOf(t).map((l, i) => ({ t: l.text + (l.last ? '\r' : ' '), f: 1, b: i * 10 })), { lang: LANG })
    .filter((x) => x.k === 'weak_break' || x.k === 'short_last_line');
  let words = text.split(' ');
  const tried = new Set();
  for (let round = 0; round < 12; round++) {
    const t = words.join(' '), P = probs(t).filter((x) => !tried.has(x.k + x.l));
    if (!P.length) break;
    const pr = P[0], L = linesOf(t);
    tried.add(pr.k + pr.l);
    const at = pr.k === 'weak_break' ? L.slice(0, pr.l + 1).reduce((n, l) => n + l.text.split(' ').length, 0) - 1 : words.length - 2;
    const before = probs(t).length, keep = words;
    for (let J2 = 0; J2 < 3 && at - J2 >= 0 && at + 1 < keep.length; J2++) {
      words = [...keep.slice(0, at - J2), keep.slice(at - J2, at + 2).join('\u00A0'), ...keep.slice(at + 2)];
      const t2 = words.join(' ');
      if (probs(t2).length < before && linesOf(t2).length <= L.length) break;
      words = keep;
    }
  }
  return words.join(' ');
}
const HALL_TEXT = {
  en: 'Hall 1 is home to the binders. Each section is folded by hand, sewn at the table in the back, then pressed for a whole night before the cover goes on and the last page of the book is checked by the team.',
  fr: 'Le hall 1 accueille les relieurs. Chaque cahier est plié à la main, cousu sur la table du fond, puis pressé une nuit entière avant la pose de la couverture et le contrôle de la dernière page du livre.',
};

function pagesCompareExample() {
  const fr = LANG === 'fr';
  const g = gridPages();
  // the original: the second line of the title tracked looser, a paragraph with weak breaks;
  // the corrected copy: the title tracked as its first line, the breaks fixed
  const title1 = { id: 100, x: M, y: 14, w: 124, h: 28, text: 'six halls,', style: 'huge' };
  const title2 = (track) => ({ id: 106, x: M, y: 14 + 74 / PX, w: W - M, h: 30, text: 'one order', style: { base: 'huge', track } });
  const paraW = COL6END(6) - COL6(4);
  const para = (text) => ({ id: 107, x: COL6(4), y: 82, w: paraW, h: 52, text, style: 'body', align: 'justify', name: 'Hall 1' });
  const before = [title1, title2(0), ...g.before.filter((o) => o.id !== 100), para(HALL_TEXT[LANG])];
  const after = [title1, title2(-3), ...g.after.filter((o) => o.id !== 100), para(nbspFixed(HALL_TEXT[LANG], 'body', paraW * PX))];
  const imgA = Object.assign(pageImage(before, 4), { bleed: [BLEED, BLEED, BLEED, BLEED], trimWidthMm: W, trimHeightMm: H });
  const imgB = Object.assign(pageImage(after, 4), { bleed: [BLEED, BLEED, BLEED, BLEED], trimWidthMm: W, trimHeightMm: H });
  const cmp = comparePageImages({ imgA, imgB, pageA: page(4, 4, before), pageB: page(4, 4, after), threshold: 40, minAreaMm2: 4 });
  // the two images compare_pages returns: the pages side by side with the zones, then the overlay
  const { side, overlay } = comparePagesSheets({ cmp, pa: { name: '4' }, pb: { name: '5' }, threshold: 40, language: LANG });
  return [{ file: 'compare-pages.png', caption: 'Pages compared', png: encodePng(overlay) }, { file: 'compare-pages-side.png', caption: 'The two pages compared', png: encodePng(side) }];
}

// ---------------------------------------------------------------------------------------------
// The zone labels explained: each symbol on a real label (drawn by markZones, as in a review)

const LEGEND = [
  ['modified', [], 'Zone number', 'The row of the change table, and the bar beside the page.'],
  ['modified', [{ icon: 'move', text: 'x 76' }], 'Moved', 'New position in mm: only the coordinate that changed.'],
  ['modified', [{ icon: 'resize', text: '72 × 116' }], 'Resized', 'New width × height in mm.'],
  ['modified', [{ icon: 'rotate', text: '12°' }], 'Rotated', 'New angle; the arrow turns the way the object did.'],
  ['modified', [{ icon: 'fill', text: 'Signal' }], 'New fill', 'The swatch the object is filled with now.'],
  ['modified', [{ icon: 'stroke', text: 'Black 0.5 pt' }], 'New stroke', 'Stroke swatch and weight.'],
  ['modified', [{ icon: 'opacity', text: '50 %' }], 'Opacity', 'The new opacity of the object.'],
  ['modified', [{ icon: 'fx', text: 'drop shadow' }], 'Effects', 'The effects applied now (none: —).'],
  ['modified', [{ icon: 'text', text: '' }], 'Text', 'Words, font, size or style: the changed lines are framed.'],
  ['moved', [{ icon: 'move', text: '→ page 3' }], 'Changed page', 'Where it went (← where it came from), shown in the move image too.'],
  ['modified', [{ icon: 'align-left', row: 0, text: 'col. start 1' }], 'Aligned: one edge', 'Left edge on a line; turned for top, right and bottom.'],
  ['modified', [{ icon: 'align-hcenter', row: 0, text: 'page centre' }], 'Aligned: centre', 'Centred on a line, across or down the page.'],
  ['modified', [{ icon: 'align-hspan', row: 0, text: 'col. start 1 – col. end 3' }], 'Aligned: both edges', 'Spans from one line to another.'],
  ['added', [], 'Added / removed', 'Green: a new object. Red: an object removed (on the before side).'],
];
const LEGEND_FR = [
  ['modified', [], 'Numéro de zone', 'La ligne du tableau des changements, et la barre à côté de la page.'],
  ['modified', [{ icon: 'move', text: 'x 76' }], 'Déplacé', 'Nouvelle position en mm : seule la coordonnée qui a changé.'],
  ['modified', [{ icon: 'resize', text: '72 × 116' }], 'Redimensionné', 'Nouvelle largeur × hauteur en mm.'],
  ['modified', [{ icon: 'rotate', text: '12°' }], 'Pivoté', 'Nouvel angle ; la flèche tourne dans le sens de l’objet.'],
  ['modified', [{ icon: 'fill', text: 'Signal' }], 'Nouveau fond', 'La nuance qui remplit l’objet maintenant.'],
  ['modified', [{ icon: 'stroke', text: 'Noir 0,5 pt' }], 'Nouveau contour', 'Nuance et épaisseur du contour.'],
  ['modified', [{ icon: 'opacity', text: '50 %' }], 'Opacité', 'La nouvelle opacité de l’objet.'],
  ['modified', [{ icon: 'fx', text: 'ombre portée' }], 'Effets', 'Les effets appliqués maintenant (aucun : —).'],
  ['modified', [{ icon: 'text', text: '' }], 'Texte', 'Mots, police, corps ou style : les lignes changées sont encadrées.'],
  ['moved', [{ icon: 'move', text: '→ page 3' }], 'Changé de page', 'Où il est allé (← d’où il vient), montré aussi dans l’image du déplacement.'],
  ['modified', [{ icon: 'align-left', row: 0, text: 'début col. 1' }], 'Aligné : un bord', 'Bord gauche sur une ligne ; tourné pour le haut, la droite et le bas.'],
  ['modified', [{ icon: 'align-hcenter', row: 0, text: 'milieu de page' }], 'Aligné : centre', 'Centré sur une ligne, en largeur ou en hauteur.'],
  ['modified', [{ icon: 'align-hspan', row: 0, text: 'début col. 1 – fin col. 3' }], 'Aligné : deux bords', 'S’étend d’une ligne à une autre.'],
  ['added', [], 'Ajouté / supprimé', 'Vert : un nouvel objet. Rouge : un objet supprimé (côté avant).'],
];
const LEGEND_TEXT = {
  en: { title: 'Zone labels: what each symbol means', lines: 'Lines: solid on the side where the object sits on them, dashed on the other side and for the rest of its grid', colours: 'Colours:', names: ['guide', 'margin', 'column', 'baseline', 'page edge / centre', 'bleed'] },
  fr: { title: 'Étiquettes des zones : ce que veut dire chaque symbole', lines: 'Lignes : pleines du côté où l’objet s’y appuie, en tirets de l’autre côté et pour le reste de sa grille', colours: 'Couleurs :', names: ['repère', 'marge', 'colonne', 'ligne de base', 'bord / milieu de page', 'fond perdu'] },
};

function wrapPx(text, size, width) {
  const out = [];
  let line = '';
  for (const w of text.split(' ')) {
    const next = line ? `${line} ${w}` : w;
    if (line && textWidth(next, size) > width) { out.push(line); line = w; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

function labelLegend() {
  const LEGEND_ROWS = LANG === 'fr' ? LEGEND_FR : LEGEND, T = LEGEND_TEXT[LANG];
  const Wd = 990, pad = 10, headH = 28, rowH = 74, colW = (Wd - 2 * pad - 20) / 2, rows = Math.ceil(LEGEND_ROWS.length / 2);
  const linesY = pad + headH + 18 + rows * rowH;
  const Hd = linesY + 56;
  let img = createImage(Wd, Hd, [255, 255, 255, 255]);
  roundRect(img, pad, pad, Wd - 2 * pad, headH, 6, [31, 41, 55]);
  drawString(img, T.title, pad + 10, pad + 7, 13, C.white);
  const zones = [], texts = [];
  LEGEND_ROWS.forEach(([kind, notes, title, detail], i) => {
    const x = pad + (i % 2) * (colW + 20), y = pad + headH + 18 + Math.floor(i / 2) * rowH;
    zones.push({ rect: { x: x + 4, y: y + 26, w: 170, h: 30 }, zone: kind === 'modified' && !notes.length ? 3 : 1 + (i % 9), kind, notes });
    texts.push([x + 196, y + 14, title, detail]);
  });
  // a removed object beside the added one
  zones.push({ rect: { x: zones[13].rect.x + 92, y: zones[13].rect.y, w: 78, h: 30 }, zone: 2, kind: 'removed', notes: [] });
  zones[13].rect.w = 78;
  img = markZones(img, zones);
  for (const [x, y, title, detail] of texts) {
    drawString(img, title, x, y, 13, [31, 41, 55]);
    wrapPx(detail, 11, colW - 200).forEach((ln, k) => drawString(img, ln, x, y + 20 + k * 15, 11, [107, 114, 128]));
  }
  // the reference lines drawn for alignments, in InDesign's colours
  fillRect(img, pad, linesY - 8, Wd - 2 * pad, 1, [229, 231, 235]);
  drawString(img, T.lines, pad + 4, linesY - 2, 11, [31, 41, 55]);
  drawString(img, T.colours, pad + 4, linesY + 14, 11, [31, 41, 55]);
  let lx = pad + 4 + textWidth(T.colours, 11) + 16;
  for (const [kind, name] of ['guide', 'margin', 'column-start', 'baseline', 'page-center', 'bleed'].map((k, i) => [k, T.names[i]])) {
    line(img, lx, linesY + 21, lx + 34, linesY + 21, 1, GUIDE_RGB[kind], 0.85);
    drawString(img, name, lx + 42, linesY + 14, 11, [107, 114, 128]);
    lx += 42 + textWidth(name, 11) + 26;
  }
  return { file: 'label-legend.png', caption: 'Zone labels', png: encodePng(img) };
}

function memorySource(images, { alignments = new Map(), idMoves = new Map() } = {}) {
  return {
    alignments: () => alignments,
    idMoves: () => idMoves,
    pageImage: (side, id) => images[`${side}:${id}`] || null,
    locatePages: async () => [],
    addPages: async () => [],
    thumbnails: async () => new Map(),
  };
}

// ---------------------------------------------------------------------------------------------

// Each scenario's review images, renamed for the README
// [run, English names, French names: only the images whose words the reader needs]
const RUNS = [
  [scenarioEdits, { 'review-page-001.png': 'review-objects.png', 'review-page-002.png': 'review-text.png', 'review-move-002-to-003.png': 'review-move.png' }, { 'review-page-001.png': 'review-objects.fr.png' }],
  [scenarioPages, { 'review-pages.png': 'review-pages.png' }],
  [scenarioSpread, { 'review-spread-002.png': 'review-spread.png' }, { 'review-spread-002.png': 'review-spread.fr.png' }],
  [async () => ({ images: [documentMap(), layoutComparison(), labelLegend()], table: '' }), { 'document-map.png': 'document-map.png', 'compare-layouts.png': 'compare-layouts.png', 'label-legend.png': 'label-legend.png' }],
  [async () => ({ images: [labelLegend()], table: '' }), {}, { 'label-legend.png': 'label-legend.fr.png' }],
  [scenarioGrid, { 'review-page-004.png': 'job-grid.png' }, { 'review-page-004.png': 'job-grid.fr.png' }],
  [scenarioSwatches, { 'review-page-005.png': 'job-swatches.png' }],
  [scenarioType, { 'review-page-006.png': 'job-type.png' }],
  [scenarioRepair, { 'review-page-007.png': 'job-repair.png' }],
  [scenarioPasteInto, { 'review-page-008.png': 'job-paste-into.png' }],
  [scenarioFrench, { 'review-page-009.png': 'job-french.png' }, { 'review-page-009.png': 'job-french.fr.png' }],
  [async () => ({ images: pagesCompareExample(), table: '' }), { 'compare-pages.png': 'compare-pages.png', 'compare-pages-side.png': 'compare-pages-side.png' }, { 'compare-pages.png': 'compare-pages.fr.png', 'compare-pages-side.png': 'compare-pages-side.fr.png' }],
];
export const SCREENSHOTS = RUNS.flatMap(([, en, fr = {}]) => [...Object.values(en), ...Object.values(fr)]);

// Renders the README images into dir; returns [{ file, caption }] and the review tables
export async function renderReadmeScreenshots(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const written = [], tables = [], tablesFr = [];
  for (const lang of ['en', 'fr']) {
    LANG = lang;
    for (const [run, en, fr = {}] of RUNS) {
      const names = lang === 'fr' ? fr : en;
      if (!Object.keys(names).length) continue;
      const out = await run();
      (lang === 'en' ? tables : tablesFr).push(out.table);
      for (const img of out.images) {
        const name = names[img.file];
        if (!name) continue;
        fs.writeFileSync(path.join(dir, name), img.png);
        written.push({ file: name, caption: img.caption });
      }
    }
  }
  LANG = 'en';
  return { written, tables, tablesFr };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] || path.join(ROOT, 'assets', 'readme'));
  const { written, tables } = await renderReadmeScreenshots(dir);
  for (const w of written) console.log(`${path.relative(process.cwd(), path.join(dir, w.file))}  (${w.caption})`);
  if (process.env.SHOW_TABLES) console.log('\n' + tables.join('\n\n'));
}
