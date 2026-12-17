// Text marked on a page image: the line problems find_line_problems finds and fix_line_problems
// fixes, and the word spaces measure_word_spacing finds wider than the maximum. The tools (in
// tools/composition-tools.js) and the README images (scripts/readme-screenshots.mjs) draw with
// these same functions, from boxes in mm on the page ({ x, y, w, h }, origin at the page's top-left).

import { roundRect, fillRect } from './raster.js';
import { boundsToRect, decorateBleed, guideColourOn, titledImage, trendOf } from './review-diff.js';

export const MARK_RGB = {
  weak_break: [255, 140, 40],
  short_last_line: [232, 60, 48],
  widow: [120, 60, 200],
  orphan: [120, 60, 200],
  split_word: [120, 60, 200],
  hyphen_ladder: [200, 60, 150],
  fixed: [16, 160, 90],
  lastResort: [40, 110, 220],
  over: [226, 30, 40],
};

const LABELS = {
  weak_break: ['weak break', 'coupure faible'],
  short_last_line: ['short last line', 'dernière ligne courte'],
  column: ['widow / orphan', 'veuve / orpheline'],
  split_word: ['word split across columns', 'mot coupé entre colonnes'],
  hyphen_ladder: ['hyphens in a row', 'coupures à la suite'],
};
const lab = (k, fr) => LABELS[k][fr ? 1 : 0];

// a box in mm onto the page image (rendered with its bleed, or not)
function toPx(img, widthMm, b) {
  return boundsToRect([b.y, b.x, b.y + b.h, b.x + b.w], widthMm, img);
}

// The background under a rectangle (pixels): the colour at 70 % of its pixels ordered by lightness,
// so the paper between the glyphs of a word counts, not the ink of its letters
function backgroundUnder(img, x, y, w, h) {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w)), y1 = Math.min(img.height, Math.ceil(y + h));
  const px = [];
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const k = (j * img.width + i) * 4; px.push([img.data[k], img.data[k + 1], img.data[k + 2]]); }
  if (!px.length) return [255, 255, 255];
  const L = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  px.sort((p, q) => L(p) - L(q));
  return px[Math.min(px.length - 1, Math.floor(px.length * 0.7))];
}

// A mark that reads on whatever lies under it. On paper its colour stays as the legend shows it,
// translucent; on any other colour its hue is kept, its lightness turned well away from the
// background's (lightened on a dark or saturated colour, darkened on a light one: a red mark on red
// reads light pink) and it is more opaque
const MARK_CONTRAST = 0.55;
export function markColourOn(rgb, alpha, bg) {
  if (Math.min(...bg) > 200) return { rgb, alpha };
  return { rgb: guideColourOn(rgb, bg, MARK_CONTRAST), alpha: Math.max(alpha, 0.8) };
}

// boxes: [{ box: { x, y, w, h } mm, rgb, alpha, bar }] drawn over the page (the text shows through),
// each in a colour that reads on the page under it (markColourOn); bar: a thin bar left of the box
// instead (a paragraph changed as a whole)
export function markBoxes(img, widthMm, boxes) {
  // colours chosen on the page as it was, so overlapping marks do not change each other's colour
  const plan = [];
  for (const { box, rgb, alpha = 0.38, bar, pad = 2 } of boxes) {
    const r = toPx(img, widthMm, box);
    if (!r) continue;
    const at = bar ? { x: Math.max(0, r.x - 7), y: r.y, w: 3, h: r.h } : !pad ? r : { x: r.x - pad, y: r.y, w: r.w + 2 * pad, h: r.h };
    const c = markColourOn(rgb, bar ? 0.9 : alpha, backgroundUnder(img, at.x, at.y, at.w, at.h));
    plan.push({ at, c, round: !bar && pad });
  }
  for (const { at, c, round } of plan) {
    if (round) roundRect(img, at.x, at.y, at.w, at.h, 3, c.rgb, c.alpha);
    else fillRect(img, at.x, at.y, at.w, at.h, c.rgb, c.alpha);
  }
  return img;
}

// The image of find_line_problems (fixed = null) or fix_line_problems: the page with each problem
// in its colour, and after a fix what was fixed in green (blue: tracking or glyph width, the last
// resort). problems: [{ kind, boxes }]; fixed: [{ boxes, lastResort, whole }] (whole: an option of
// the whole paragraph, drawn as a bar beside it); before: problems on the page before the fix
export function lineProblemsSheet({ img, widthMm, page, problems, fixed = null, before = null, fr = false }) {
  const boxes = [];
  if (fixed) for (const f of fixed) for (const box of f.boxes) boxes.push({ box, rgb: f.lastResort ? MARK_RGB.lastResort : MARK_RGB.fixed, alpha: 0.3, bar: !!f.whole });
  for (const p of problems) for (const box of p.boxes) boxes.push({ box, rgb: MARK_RGB[p.kind] || MARK_RGB.weak_break });
  const page2 = decorateBleed(markBoxes(img, widthMm, boxes));
  const n = (k) => problems.filter((p) => (k === 'column' ? p.kind === 'widow' || p.kind === 'orphan' : p.kind === k)).length;
  const kinds = ['weak_break', 'short_last_line', 'column', 'split_word', 'hyphen_ladder'];
  if (!fixed) {
    const legend = kinds.filter((k) => n(k)).map((k) => ({ rgb: MARK_RGB[k === 'column' ? 'widow' : k], text: `${lab(k, fr)} ${n(k)}` }));
    if (!legend.length) legend.push({ text: fr ? 'aucun problème de lignes' : 'no line problems' });
    const title = fr ? `Coupures · page ${page} · ${problems.length} problème(s) de lignes` : `Line breaks · page ${page} · ${problems.length} line problem(s)`;
    return titledImage(page2, title, legend);
  }
  const last = fixed.filter((f) => f.lastResort).length, plain = fixed.length - last;
  const legend = [
    ...(plain ? [{ rgb: MARK_RGB.fixed, text: fr ? `espace insécable, retour à la ligne ou lignes gardées ensemble ${plain}` : `no-break space, line break or lines kept together ${plain}` }] : []),
    ...(last ? [{ rgb: MARK_RGB.lastResort, text: fr ? `approche ou largeur des lettres (dernier recours) ${last}` : `tracking or glyph width (last resort) ${last}` }] : []),
    ...kinds.filter((k) => n(k)).map((k) => ({ rgb: MARK_RGB[k === 'column' ? 'widow' : k], text: `${lab(k, fr)} ${n(k)}` })),
  ];
  if (before !== null) legend.push({ text: fr ? `${problems.length} restant(s) sur ${before}` : `${problems.length} left of ${before}`, trend: trendOf(problems.length, before) });
  const title = fr ? `Coupures corrigées · page ${page} · ${fixed.length} corrigé(s)` : `Line breaks fixed · page ${page} · ${fixed.length} fixed`;
  return titledImage(page2, title, legend);
}

// Word-space statistics of measured spaces (% of a normal space): count, how many past their
// maximum, average, widest
export function spacingStats(spaces) {
  const n = spaces.length;
  if (!n) return { n: 0, over: 0, mean: 0, max: 0 };
  return {
    n,
    over: spaces.filter((s) => s.over).length,
    mean: Math.round(spaces.reduce((a, s) => a + s.pct, 0) / n),
    max: Math.round(Math.max(...spaces.map((s) => s.pct))),
  };
}

// The image of measure_word_spacing: the page with each space wider than its paragraph's maximum
// in red; the legend's values green when lower than the previous measure of the same page (prev),
// red when higher. spaces: [{ box, pct, over }]; limit: the maximum shown in the legend
export function spacingSheet({ img, widthMm, page, spaces, limit, prev = null, fr = false, settings = '' }) {
  const st = spacingStats(spaces);
  const page2 = decorateBleed(markBoxes(img, widthMm, spaces.filter((s) => s.over).map((s) => ({ box: s.box, rgb: MARK_RGB.over, alpha: 0.6, pad: 0 }))));
  const legend = [
    { rgb: MARK_RGB.over, text: fr ? `au-delà de ${limit} % : ${st.over} espace(s) sur ${st.n}` : `past ${limit} %: ${st.over} space(s) of ${st.n}`, trend: prev ? trendOf(st.over, prev.over) : undefined },
    { text: fr ? `moyenne ${st.mean} %` : `average ${st.mean} %`, trend: prev ? trendOf(st.mean, prev.mean) : undefined },
    { text: `max ${st.max} %`, trend: prev ? trendOf(st.max, prev.max) : undefined },
  ];
  const title = `${fr ? 'Espaces mesurés' : 'Word spaces measured'} · page ${page}${settings ? ` · ${settings}` : ''}`;
  return { img: titledImage(page2, title, legend), stats: st };
}
