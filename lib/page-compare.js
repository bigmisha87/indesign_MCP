// Two page renders laid over each other: the pixels that differ grouped into zones, each zone
// measured in mm on the page (trims aligned top-left), with how much of it differs and the
// objects of each page under it. Used by compare_pages (tools/view-tools.js); pure, tested offline.
//
//   comparePageImages({ imgA, imgB, pageA, pageB, threshold, minAreaMm2 })
//     imgA / imgB: decoded renders, with img.bleed = [t, l, b, r] mm when rendered with bleed
//     pageA / pageB: inventory pages ({ widthMm, heightMm, items: [{ id, type, name, text, bounds }] })
//   -> { zones: [{ n, rect (px on the aligned canvas), mm: { x, y, w, h }, areaMm2, changedPct, meanDiff, objectsA, objectsB }],
//        canvasA, canvasB (aligned renders), showA, showB (the same, bleed shown), overlay, pxPerMm, identical }

import { createImage } from './png.js';
import { blit } from './raster.js';
import { pixelDiffRegions, pageScale, guideColourOn, markZones, decorateBleed, buildPageComposite, titledImage, labelsFor } from './review-diff.js';

const PAD_RGB = [150, 150, 150];   // outside a page: neither paper nor ink

const mergeNear = (rects, pad) => {
  const out = rects.map((r) => ({ ...r }));
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      if (a.x - pad < b.x + b.w && b.x - pad < a.x + a.w && a.y - pad < b.y + b.h && b.y - pad < a.y + a.h) {
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        out[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
        out.splice(j, 1);
        j = i;
      }
    }
  }
  return out;
};

const r1 = (v) => Math.round(v * 10) / 10;
const objectName = (it) => `${it.type} #${it.id}${it.name ? ` «${it.name}»` : it.text ? ` «${String(it.text).slice(0, 28)}${String(it.text).length > 28 ? '…' : ''}»` : ''}`;

export function comparePageImages({ imgA, imgB, pageA, pageB, threshold = 40, minAreaMm2 = 4, maxZones = 40 }) {
  const a = pageScale(imgA, pageA.widthMm), b = pageScale(imgB, pageB.widthMm);
  const s = a.s;                                  // px per mm (both pages rendered at one resolution)
  // the trims meet at (L, T) on a canvas holding both pages with their bleed
  const L = Math.round(Math.max(a.ox, b.ox)), T = Math.round(Math.max(a.oy, b.oy));
  const ax = L - Math.round(a.ox), ay = T - Math.round(a.oy), bx = L - Math.round(b.ox), by = T - Math.round(b.oy);
  const W = Math.max(ax + imgA.width, bx + imgB.width), H = Math.max(ay + imgA.height, by + imgB.height);
  const canvasA = createImage(W, H, [...PAD_RGB, 255]), canvasB = createImage(W, H, [...PAD_RGB, 255]);
  blit(imgA, canvasA, ax, ay);
  blit(imgB, canvasB, bx, by);

  const cell = 4;
  const regions = pixelDiffRegions(canvasA, canvasB, { cell, threshold, minPixels: 3, gap: 1 });
  const merged = mergeNear(regions, Math.max(4, Math.round(s * 2)));   // 2 mm apart: one zone
  const toMm = (r) => ({ x: r1((r.x - L) / s), y: r1((r.y - T) / s), w: r1(r.w / s), h: r1(r.h / s) });
  const stats = (r) => {
    let changed = 0, sum = 0;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      const i = (y * W + x) * 4;
      const d = Math.max(Math.abs(canvasA.data[i] - canvasB.data[i]), Math.abs(canvasA.data[i + 1] - canvasB.data[i + 1]), Math.abs(canvasA.data[i + 2] - canvasB.data[i + 2]));
      if (d > threshold) { changed++; sum += d; }
    }
    return { changedPct: Math.round((100 * changed) / Math.max(1, r.w * r.h)), meanDiff: changed ? Math.round(sum / changed) : 0 };
  };
  const under = (page, mm) => (page.items || []).filter((it) => {
    const bd = it.bounds;
    return Array.isArray(bd) && bd[1] < mm.x + mm.w && bd[3] > mm.x && bd[0] < mm.y + mm.h && bd[2] > mm.y;
  }).map(objectName);
  const zones = merged
    .map((rect) => ({ rect, mm: toMm(rect) }))
    .map((z) => ({ ...z, areaMm2: Math.round(z.mm.w * z.mm.h) }))
    .filter((z) => z.areaMm2 >= minAreaMm2)
    .sort((p, q) => q.areaMm2 - p.areaMm2)
    .slice(0, maxZones)
    .sort((p, q) => p.rect.y - q.rect.y || p.rect.x - q.rect.x)
    .map((z, i) => ({ n: i + 1, ...z, ...stats(z.rect), objectsA: under(pageA, z.mm), objectsB: under(pageB, z.mm) }));

  // Overlay: page A faded, the pixels that differ in magenta (stronger where they differ more),
  // each page's trim as a line that stays visible on any background
  const overlay = createImage(W, H);
  for (let i = 0; i < W * H * 4; i += 4) {
    const d = Math.max(Math.abs(canvasA.data[i] - canvasB.data[i]), Math.abs(canvasA.data[i + 1] - canvasB.data[i + 1]), Math.abs(canvasA.data[i + 2] - canvasB.data[i + 2]));
    const g = (canvasA.data[i] * 0.3 + canvasA.data[i + 1] * 0.59 + canvasA.data[i + 2] * 0.11) * 0.35 + 255 * 0.65;
    if (d > threshold) {
      const k = 0.55 + 0.45 * Math.min(1, d / 255);
      overlay.data[i] = Math.round(g * (1 - k) + 226 * k); overlay.data[i + 1] = Math.round(g * (1 - k) + 0 * k); overlay.data[i + 2] = Math.round(g * (1 - k) + 122 * k);
    } else { overlay.data[i] = overlay.data[i + 1] = overlay.data[i + 2] = Math.round(g); }
    overlay.data[i + 3] = 255;
  }
  const trim = (page, x0, y0) => {
    const w = Math.round(page.widthMm * s), h = Math.round(page.heightMm * s);
    const plot = (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const i = (y * W + x) * 4;
      const c = guideColourOn([120, 120, 120], [overlay.data[i], overlay.data[i + 1], overlay.data[i + 2]]);
      overlay.data[i] = c[0]; overlay.data[i + 1] = c[1]; overlay.data[i + 2] = c[2];
    };
    for (let x = x0 - 1; x <= x0 + w; x++) { plot(x, y0 - 1); plot(x, y0 + h); }
    for (let y = y0 - 1; y <= y0 + h; y++) { plot(x0 - 1, y); plot(x0 + w, y); }
  };
  trim(pageA, L, T);
  if (Math.abs(pageA.widthMm - pageB.widthMm) > 0.1 || Math.abs(pageA.heightMm - pageB.heightMm) > 0.1) trim(pageB, L, T);
  const marked = markZones(overlay, zones.map((z) => ({ rect: z.rect, zone: z.n, kind: 'modified' })));
  // to show: each page with its bleed darkened and its trim drawn, on the same canvas
  const showA = createImage(W, H, [...PAD_RGB, 255]), showB = createImage(W, H, [...PAD_RGB, 255]);
  blit(decorateBleed(imgA), showA, ax, ay);
  blit(decorateBleed(imgB), showB, bx, by);
  return { zones, canvasA, canvasB, showA, showB, overlay: marked, pxPerMm: s, origin: { x: L, y: T }, identical: !zones.length };
}

// The zones as text: one line each, in mm on page A's trim (top-left origin)
export function zonesText(zones, { nameA, nameB, fr = false }) {
  if (!zones.length) return fr ? `Aucune différence au-delà du seuil entre ${nameA} et ${nameB}.` : `No difference above the threshold between ${nameA} and ${nameB}.`;
  return zones.map((z) => {
    const where = `x ${z.mm.x}–${r1(z.mm.x + z.mm.w)} · y ${z.mm.y}–${r1(z.mm.y + z.mm.h)} mm (${z.areaMm2} mm²)`;
    const how = fr ? `${z.changedPct} % des pixels diffèrent (écart moyen ${z.meanDiff}/255)` : `${z.changedPct}% of pixels differ (mean difference ${z.meanDiff}/255)`;
    const objs = [z.objectsA.length ? `${nameA}: ${z.objectsA.join(', ')}` : '', z.objectsB.length ? `${nameB}: ${z.objectsB.join(', ')}` : ''].filter(Boolean).join(' · ');
    return `${z.n}. ${where}, ${how}${objs ? ` · ${objs}` : ''}`;
  }).join('\n');
}

// The two images compare_pages returns, from comparePageImages' result: the pages side by side with
// the zones on both, and the overlay (page A faded, differences in magenta). pa / pb: { name, layout }
export function comparePagesSheets({ cmp, pa, pb, threshold = 40, language = 'fr' }) {
  const fr = language !== 'en';
  const L0 = labelsFor(language);
  const nameOf = (p) => (p.layout ? `${p.layout}:${p.name}` : `${L0.page} ${p.name}`);
  let nameA = nameOf(pa), nameB = nameOf(pb);
  if (nameA === nameB) { nameA += ' (A)'; nameB += ' (B)'; }
  const zonesOn = cmp.zones.map((z) => ({ rect: z.rect, zone: z.n, kind: 'modified' }));
  // each header: the layout (or A / B) then the page name
  const L = { ...L0, before: pa.layout || 'A', after: pb.layout || 'B', legend: { modified: fr ? 'Différent' : 'Differs', moved: L0.legend.moved, removed: L0.legend.removed, added: L0.legend.added } };
  const side = buildPageComposite({ before: cmp.showA, after: cmp.showB, beforeZones: zonesOn, afterZones: zonesOn, L, beforeName: pa.name, afterName: pb.name, beforeBadge: pa.layout || null, afterBadge: pb.layout || null });
  const overlay = titledImage(cmp.overlay, fr ? `Superposition · ${nameA} sous ${nameB}` : `Overlay · ${nameA} under ${nameB}`, [
    { rgb: [226, 0, 122], text: fr ? `diffère (seuil ${threshold}/255)` : `differs (threshold ${threshold}/255)` },
    { text: fr ? `gris : ${nameA}, identique` : `grey: ${nameA}, same` },
  ]);
  return { side, overlay, nameA, nameB };
}
