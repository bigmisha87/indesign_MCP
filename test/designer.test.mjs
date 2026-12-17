// Offline tests: run_script guard rails and notes, French typography rules, alignment tools, text
// frame options, alignment lines in the review, page-map shadows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { runTool, parses } from './harness.mjs';
import { checkDocumentScript } from '../tools/script-tools.js';
import { RULES } from '../tools/typo-tools.js';
import { createImage } from '../lib/png.js';
import { groupShadow, fillRect } from '../lib/raster.js';
import { compareSnapshots } from '../lib/review.js';
import { drawGuideLines, guideColourOn, lineLabel, labelsFor } from '../lib/review-diff.js';

const scriptOf = async (name, args) => {
  const r = await runTool(name, args);
  if (r.error) throw r.error;
  return r.script;
};

test('run_script: document scripts pass, files / system / menus / saving / eval are refused', () => {
  for (const ok of ['var f = __findById(doc, 12); f.label = "x"; f.id', 'doc.pages[0].textFrames.length', 'var r = /a/.test("abc"); r']) {
    assert.doesNotThrow(() => checkDocumentScript(ok), ok);
  }
  for (const bad of ['File("/tmp/x").remove()', 'new Folder("~")', 'app.quit()', 'app["quit"]()', 'app.menuActions.itemByName("x").invoke()', 'doc.save()', 'doc.exportFile(1)', 'eval("app.quit()")', 'app.doScript("x")', 'system.callSystem("ls")', '$.evalFile("x")', '#include "x.jsx"', 'doc.close()']) {
    assert.throws(() => checkDocumentScript(bad), /document only/, bad);
  }
});

test('run_script wraps the code, keeps it a string, and writes a note', async () => {
  const notes = process.env.INDESIGN_NOTES_PATH;
  const before = fs.existsSync(notes) ? fs.readFileSync(notes, 'utf8') : '';
  const s = await scriptOf('run_script', { purpose: 'count frames', code: 'doc.textFrames.length', missing: 'a count in get_document_info' });
  assert.ok(parses(s).ok, parses(s).message);
  assert.match(s, /eval\("doc\.textFrames\.length"\)/);
  const after = fs.readFileSync(notes, 'utf8');
  assert.ok(after.length > before.length);
  assert.match(after, /workaround – count frames[\s\S]*Missing: a count in get_document_info[\s\S]*doc\.textFrames\.length/);
  assert.match((await runTool('run_script', { purpose: 'x', code: 'File("a")' })).error.message, /document only/);
});

test('French typography: every rule has steps, contextual rules are off, the choice of rules is checked', async () => {
  for (const [k, r] of Object.entries(RULES)) {
    assert.ok(r.steps.length && r.what, k);
    for (const st of r.steps) assert.ok(typeof st.find === 'string' && typeof st.change === 'string', k);
  }
  assert.equal(RULES.quotes.on, false);
  assert.equal(RULES.multiplication.on, false);
  assert.ok(RULES.ligatures.steps.some((s) => s.change === 'cœur'));
  const s = await scriptOf('french_typography', { frameId: 5, rules: { quotes: true, ordinals: false }, dryRun: true });
  assert.ok(parses(s).ok, parses(s).message);
  assert.match(s, /"quotes"/);
  assert.doesNotMatch(s, /"ordinals"/);
  const only = await scriptOf('french_typography', { allPages: true, only: ['apostrophe'] });
  assert.doesNotMatch(only, /"ligatures"/);
  assert.match((await runTool('french_typography', { frameId: 5, rules: { nope: true } })).error.message, /Unknown rule: nope/);
  assert.match((await runTool('french_typography', {})).error.message, /Say where/);
});

test('alignment tools: scripts parse; columns / rows are checked before any script', async () => {
  for (const [name, args] of [
    ['snap_to_grid', { ids: [1, 2], tolerance: 2, targets: ['column', 'guide'], mode: 'move', axis: 'x', dryRun: true }],
    ['fit_to_grid', { ids: [1], columns: [3, 6], rows: [1, 2], rowCount: 6, fit: 'center' }],
  ]) {
    const s = await scriptOf(name, args);
    assert.ok(parses(s).ok, `${name}: ${parses(s).message}`);
  }
  assert.match((await runTool('fit_to_grid', { ids: [1] })).error.message, /columns and\/or rows/);
  assert.match((await runTool('fit_to_grid', { ids: [1], columns: [6, 3] })).error.message, /first <= last/);
  assert.match((await runTool('fit_to_grid', { ids: [1], rows: [1, 2] })).error.message, /rowCount/);
  assert.match((await runTool('snap_to_grid', { ids: [1], targets: ['nowhere'] })).error.message, /expected one of margin/);
  assert.match((await runTool('snap_to_grid', { ids: [] })).error.message, /ids/);
});

test('text frame options: first baseline, no line breaks with width auto-size, one inset for rounded corners', async () => {
  const s = await scriptOf('set_text_frame_options', { id: 3, firstBaseline: 'cap_height', autosize: 'HEIGHT_AND_WIDTH', autosizeReference: 'top-right', insetTop: 1, insetLeft: 2, baselineGrid: 'custom', baselineGridIncrement: 14, baselineGridRelativeTo: 'frame', textWrapOffsets: [1, 2, 3, 4], textWrapSide: 'largest_area', columnRuleWeight: 0.5 });
  assert.ok(parses(s).ok, parses(s).message);
  assert.match(s, /FirstBaseline\.CAP_HEIGHT/);
  assert.match(s, /useNoLineBreaksForAutoSizing = true/);
  assert.match(s, /AutoSizingReferenceEnum\.TOP_RIGHT_POINT/);
  assert.match(s, /oneInset/);
  assert.match(s, /BaselineFrameGridRelativeOption\.TOP_OF_FRAME/);
  assert.match(s, /TextWrapSideOptions\.LARGEST_AREA/);
  const h = await scriptOf('set_text_frame_options', { id: 3, autosize: 'HEIGHT_ONLY' });
  assert.doesNotMatch(h, /useNoLineBreaksForAutoSizing = /);
  assert.match((await runTool('set_text_frame_options', { id: 3, textWrapOffsets: [1, 2] })).error.message, /top, left, bottom, right/);
});

test('review: the lines an object was aligned on are drawn and named, only the ones it still touches', async () => {
  const L = labelsFor('fr');
  assert.equal(lineLabel({ kind: 'column-end', n: 6 }, L), 'fin col. 6');
  assert.equal(lineLabel({ kind: 'guide', pos: 105 }, L), 'repère 105');
  const img = createImage(210, 297);
  const out = drawGuideLines(img, [{ o: 'v', pos: 105, kind: 'guide' }], 210);
  const px = (x, y) => Array.from(out.data.slice((y * 210 + x) * 4, (y * 210 + x) * 4 + 3));
  assert.notDeepEqual(px(105, 1), [255, 255, 255]);
  assert.deepEqual(px(50, 1), [255, 255, 255]);

  const page = (items) => ({ id: 1, index: 0, number: 1, name: '1', widthMm: 210, heightMm: 297, items });
  const doc = { name: 'D', pageCount: 1, allPageIds: [1] };
  const before = { document: doc, pages: [page([{ id: 7, type: 'Rectangle', bounds: [98, 52, 138, 112] }, { id: 8, type: 'Rectangle', bounds: [10, 10, 20, 20] }])] };
  const after = { document: doc, pages: [page([{ id: 7, type: 'Rectangle', bounds: [100, 49.8, 140, 109.8] }, { id: 8, type: 'Rectangle', bounds: [10, 12, 20, 22] }])] };
  const pageImg = () => { const i = createImage(210, 297); fillRect(i, 50, 100, 60, 40, [0, 0, 0]); return i; };
  const alignments = new Map([
    [7, { lines: [{ o: 'v', pos: 49.8, kind: 'column-start', n: 3 }, { o: 'h', pos: 100, kind: 'master-guide' }] }],
    [8, { lines: [{ o: 'v', pos: 30, kind: 'margin' }] }],   // moved on since: no longer on that line
  ]);
  const res = await compareSnapshots({ before, after, source: { pageImage: pageImg, locatePages: async () => [], addPages: async () => [], thumbnails: async () => new Map(), alignments: () => alignments } });
  const alignRows = res.rows.filter((r) => r.property === 'Alignement');
  assert.equal(alignRows.length, 1);
  assert.match(alignRows[0].after, /aligné sur début col\. 3, repère du gabarit/);
});

test('page shadows: one per spread, never on a page, no light row under the page edge', () => {
  const img = createImage(120, 80, [255, 255, 255, 255]);
  const a = { x: 10, y: 10, w: 40, h: 50 }, b = { x: 50, y: 10, w: 40, h: 50 };
  groupShadow(img, [a, b]);
  const px = (x, y) => img.data[(y * 120 + x) * 4];
  assert.equal(px(49, 30), 255);          // on a page: untouched
  assert.equal(px(50, 30), 255);
  assert.ok(px(30, 60) < 255);            // right under the page edge: shadow, no white row
  assert.ok(px(30, 60) <= px(30, 63));    // fading out
});

test('move_into_group and stacking by reference: scripts parse, arguments checked first', async () => {
  for (const [name, args] of [
    ['move_into_group', { ids: [5, 6], groupId: 9 }],
    ['move_into_group', { ids: [5], groupId: 9, index: 1 }],
    ['move_into_group', { ids: [5], groupId: 9, behind: 3 }],
    ['bring_to_front', { id: 5, inFrontOf: 3 }],
    ['send_to_back', { id: 5, behind: 3 }],
    ['paste_into', { ids: [5, 6], shapeId: 9, name: 'Collage' }],
  ]) {
    const s = await scriptOf(name, args);
    assert.ok(parses(s).ok, `${name}: ${parses(s).message}`);
  }
  assert.match(await scriptOf('bring_to_front', { id: 5, inFrontOf: 3 }), /it\.bringToFront\(ref\)/);
  assert.match(await scriptOf('send_to_back', { id: 5 }), /it\.sendToBack\(\);/);
  assert.match((await runTool('move_into_group', { ids: [5], groupId: 9, index: 1, behind: 3 })).error.message, /one of inFrontOf, behind, index/);
  assert.match((await runTool('move_into_group', { ids: [9], groupId: 9 })).error.message, /also in ids/);
  assert.match((await runTool('paste_into', { ids: [9], shapeId: 9 })).error.message, /also in ids/);
});

test('review: a line an object holds is solid, the rest of its column grid dashed, nothing filled', () => {
  const img = createImage(210, 297, [255, 255, 255, 255]);
  const grid = [{ o: 'v', pos: 20, kind: 'column-start', n: 1 }, { o: 'v', pos: 100, kind: 'column-end', n: 1 }, { o: 'v', pos: 110, kind: 'column-start', n: 2 }, { o: 'v', pos: 190, kind: 'column-end', n: 2 }];
  const out = drawGuideLines(img, [{ o: 'v', pos: 110, kind: 'column-start', n: 2 }], 210, grid);
  const inked = (x) => { let n = 0; for (let y = 0; y < 297; y++) if (out.data[(y * 210 + x) * 4] < 250) n++; return n; };
  assert.ok(inked(110) > 290, 'the line held: solid');
  assert.ok(inked(20) > 40 && inked(20) < 150, 'another grid line: dashed');
  assert.equal(inked(60), 0, 'inside a column: no fill');
});

test('review: a line held only before is solid before and dashed after, and named on the before side', async () => {
  const img = createImage(210, 297, [255, 255, 255, 255]);
  const held = [{ o: 'v', pos: 52, kind: 'column-start', n: 3 }];
  const inked = (out, x) => { let n = 0; for (let y = 0; y < 297; y++) if (out.data[(y * 210 + x) * 4] < 250) n++; return n; };
  assert.ok(inked(drawGuideLines(img, held, 210, []), 52) > 290, 'before: held, solid');
  const after = inked(drawGuideLines(img, [], 210, held), 52);
  assert.ok(after > 40 && after < 150, 'after: no longer held, dashed');

  const page = (items) => ({ id: 1, index: 0, number: 1, name: '1', widthMm: 210, heightMm: 297, items });
  const doc = { name: 'D', pageCount: 1, allPageIds: [1] };
  const snapB = { document: doc, pages: [page([{ id: 7, type: 'Rectangle', bounds: [98, 52, 138, 112] }])] };
  const snapA = { document: doc, pages: [page([{ id: 7, type: 'Rectangle', bounds: [98, 70, 138, 130] }])] };
  const alignments = new Map([[7, { lines: held }]]);
  const res = await compareSnapshots({ before: snapB, after: snapA, source: { pageImage: () => createImage(210, 297), locatePages: async () => [], addPages: async () => [], thumbnails: async () => new Map(), alignments: () => alignments } });
  const row = res.rows.find((r) => r.property === 'Alignement');
  assert.match(row.before, /aligné sur début col\. 3/);
  assert.equal(row.after, '—');
});

test('review: a guide line reads on any background, its colour turned for the pixels under it', () => {
  const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const cyan = [0, 160, 230];
  for (const bg of [[248, 248, 246], [10, 10, 14], [0, 150, 220], [130, 80, 230], [128, 128, 128], [255, 230, 0]]) {
    assert.ok(Math.abs(lum(guideColourOn(cyan, bg)) - lum(bg)) >= 0.38, `contrast on ${bg}`);
  }
  assert.deepEqual(guideColourOn(cyan, [248, 248, 246]), cyan, 'on paper: the InDesign colour as is');
  // half the page cyan: the line is drawn darker or lighter than each half, never in the same colour
  const img = createImage(100, 100, [248, 248, 246, 255]);
  fillRect(img, 0, 50, 100, 50, [0, 150, 220]);
  const out = drawGuideLines(img, [{ o: 'v', pos: 50, kind: 'guide' }], 100);
  const at = (y) => Array.from(out.data.slice((y * 100 + 50) * 4, (y * 100 + 50) * 4 + 3));
  assert.ok(Math.abs(lum(at(20)) - lum([248, 248, 246])) > 0.2);
  assert.ok(Math.abs(lum(at(80)) - lum([0, 150, 220])) > 0.2);
});

test('compare_pages: two renders laid over each other, zones in mm on the page, the objects under them', async () => {
  const { comparePageImages, zonesText } = await import('../lib/page-compare.js');
  const S = 3, bleed = [3, 3, 3, 3];
  const make = (rect) => {
    const img = createImage((30 + 6) * S, (40 + 6) * S, [255, 255, 255, 255]);
    if (rect) fillRect(img, (rect[0] + 3) * S, (rect[1] + 3) * S, rect[2] * S, rect[3] * S, [20, 20, 20]);
    return Object.assign(img, { bleed, trimWidthMm: 30, trimHeightMm: 40 });
  };
  const pageA = { widthMm: 30, heightMm: 40, items: [] };
  const pageB = { widthMm: 30, heightMm: 40, items: [{ id: 9, type: 'Rectangle', name: 'Box', bounds: [5, 10, 15, 20] }] };
  const same = comparePageImages({ imgA: make(), imgB: make(), pageA, pageB: pageA });
  assert.equal(same.identical, true);
  const cmp = comparePageImages({ imgA: make(), imgB: make([10, 5, 10, 10]), pageA, pageB });
  assert.equal(cmp.zones.length, 1);
  const z = cmp.zones[0];
  assert.ok(Math.abs(z.mm.x - 10) <= 1.5 && Math.abs(z.mm.y - 5) <= 1.5, JSON.stringify(z.mm));
  assert.ok(Math.abs(z.mm.w - 10) <= 3 && Math.abs(z.mm.h - 10) <= 3, JSON.stringify(z.mm));
  assert.ok(z.changedPct > 60);
  assert.deepEqual(z.objectsB, ['Rectangle #9 «Box»']);
  assert.match(zonesText(cmp.zones, { nameA: 'A', nameB: 'B' }), /^1\. x 1?\d/);
  // a page of another size: the trims meet top-left, the part only one page has differs
  const small = Object.assign(createImage((20 + 6) * S, (40 + 6) * S, [255, 255, 255, 255]), { bleed, trimWidthMm: 20, trimHeightMm: 40 });
  const other = comparePageImages({ imgA: make(), imgB: small, pageA, pageB: { widthMm: 20, heightMm: 40, items: [] } });
  assert.ok(other.zones.some((zz) => zz.mm.x >= 19), 'the strip beyond the smaller page differs');
});

test('ink coverage: colours and pixels brought under the limit, the grey part moved to K first', async () => {
  const ink = await import('../lib/ink.js');
  assert.deepEqual(ink.limitSwatch([100, 100, 100, 100], 300), [66.7, 66.7, 66.7, 100]);
  assert.deepEqual(ink.limitSwatch([0, 100, 100, 0], 250), [0, 100, 100, 0], 'under the limit: unchanged');
  const v = ink.limitSwatch([80, 70, 70, 60], 250);
  assert.ok(v.reduce((t, x) => t + x, 0) <= 250.05 && v[3] > 60, `K takes the grey part: ${v}`);
  // a 4 x 4 image: three rows at 400 %, the last at 100 %
  const data = new Uint8Array(64);
  for (let i = 0; i < 16; i++) data.set(i < 12 ? [255, 255, 255, 255] : [255, 0, 0, 0], i * 4);
  const img = { width: 4, height: 4, data };
  assert.ok(ink.coverageStats(img, 300).max > 300);
  ink.limitPixels(img, 300);
  for (let i = 0; i < 16; i++) assert.ok(data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] + data[i * 4 + 3] <= 765, `pixel ${i}`);
  assert.ok(ink.coverageStats(img, 300).max <= 300);
  // the TIFF written for InDesign reads back the same, at its resolution
  const back = ink.decodeCmykTiff(ink.encodeCmykTiff({ ...img, ppi: 300 }));
  assert.deepEqual(Array.from(back.data), Array.from(data));
  assert.equal(back.ppi, 300);
  // a single JPEG ringing point is averaged out: one point at 330 % among 250 % ones
  const ring = new Uint8Array(25 * 4);
  for (let i = 0; i < 25; i++) ring.set(i === 12 ? [255, 255, 186, 146] : [200, 200, 100, 137], i * 4);
  assert.equal(ink.coverageStats({ width: 5, height: 5, data: ring }, 260).overPixels, 0);
});

test('bleed: rendered pages map objects past the trim, the bleed darkened and the trim drawn', async () => {
  const { boundsToRect, decorateBleed, cropBleed, trimRect } = await import('../lib/review-diff.js');
  // a 30 x 40 mm page with 3 mm bleed at 2 px/mm
  const img = Object.assign(createImage(72, 92, [255, 255, 255, 255]), { bleed: [3, 3, 3, 3], trimWidthMm: 30, trimHeightMm: 40 });
  assert.deepEqual(boundsToRect([-3, -3, 10, 33], 30, img), { x: 0, y: 0, w: 72, h: 26 }, 'an object in the bleed reaches the image edge');
  assert.deepEqual(trimRect(img), { x: 6, y: 6, w: 60, h: 80 });
  const out = decorateBleed(img);
  const px = (x, y) => out.data[(y * 72 + x) * 4];
  assert.ok(px(2, 40) < 200, 'bleed darkened');
  assert.equal(px(36, 46), 255, 'page untouched');
  assert.ok(px(5, 46) < 255, 'trim drawn');
  const { img: c, dx } = cropBleed(img, { left: true });
  assert.equal(dx, 6);
  assert.equal(c.width, 66);
  assert.deepEqual(c.bleed, [3, 0, 3, 3]);
});
