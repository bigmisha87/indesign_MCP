/**
 * Paragraph composition: the line classifier shared with InDesign (orphans, widows, short last
 * lines, hyphenation, weak breaks), the justification values, and the scripts of the tools.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { runTool, parses, loadServer } from './harness.mjs';
import { lineProblems, LINE_CHECK_JS, checkJustification, DEFAULT_JUSTIFICATION, checkHyphenation, RECOMMENDED_HYPHENATION } from '../lib/composition.js';
import { wantsLineFix } from '../tools/composition-tools.js';

// lines of one frame, one column: baselines going down
const col = (texts, f = 1, b0 = 0) => texts.map((t, i) => ({ t, f, b: b0 + i * 10 }));
const kinds = (pr) => pr.map((p) => p.k).sort();

test('a last line of one word or a few letters is a short last line; a forced line break before it is a choice', () => {
  assert.deepEqual(kinds(lineProblems(col(['Paper and inks are chosen with you ', 'there.\r']), { weak: false })), ['short_last_line']);
  assert.deepEqual(kinds(lineProblems(col(['Paper and inks are chosen with you ', 'at the press.\r']), { weak: false })), []);
  assert.deepEqual(lineProblems(col(['THE\n', 'STUDIO\r'])), []);
  assert.deepEqual(kinds(lineProblems(col(['Paper and inks are chosen with ', 'you, ok.\r']), { weak: false, minChars: 10 })), ['short_last_line']);
});

test('a first line alone at the bottom of a column is an orphan, a last line alone at the top a widow', () => {
  const orphan = [...col(['First line of the paragraph '], 1, 100), ...col(['goes on in the next column ', 'and ends here, well.\r'], 1, 10)];
  assert.deepEqual(kinds(lineProblems(orphan, { weak: false })), ['orphan']);
  const widow = [...col(['A paragraph that runs ', 'over three lines in the first '], 1, 90), ...col(['column, alone here.\r'], 2, 10)];
  assert.deepEqual(kinds(lineProblems(widow, { weak: false })), ['widow']);
  // overset lines (no frame) are not judged
  assert.deepEqual(lineProblems([...col(['A paragraph that runs '], 1, 100), { t: 'out of the frame.\r', f: 0, b: -1 }], { weak: false }), []);
});

test('a word hyphenated across columns and stacks of hyphens are found', () => {
  const split = [...col(['Small runs are the rule: fifty pos'], 1, 100), ...col(['ters, two hundred cards, one book.\r'], 2, 10)];
  assert.ok(kinds(lineProblems(split, { weak: false })).includes('split_word'));
  const ladder = col(['typographic consid', 'erations that are cer', 'tainly not unimpor', 'tant for the reader.\r']);
  const pr = lineProblems(ladder, { weak: false, ladder: 3 });
  assert.deepEqual(pr.filter((p) => p.k === 'hyphen_ladder').map((p) => p.n), [3]);
  assert.deepEqual(lineProblems(ladder, { weak: false, ladder: 4 }).filter((p) => p.k === 'hyphen_ladder'), []);
});

test('weak breaks: a determiner or preposition at the end of a line, a fixed group split, a number before its noun, a first name and a name', () => {
  const why = (a, b, lang) => (lineProblems(col([a, b]), { lang, minChars: 1 }).find((p) => p.k === 'weak_break') || {}).why;
  assert.equal(why('Nous avons choisi le ', 'papier recyclé.\r', 'fr'), 'word');
  assert.equal(why('Nous avons choisi pour ', 'la couverture.\r', 'fr'), undefined, 'a preposition of three letters ends a line well');
  assert.equal(why('Le papier est choisi à ', 'la main.\r', 'fr'), 'word');
  assert.equal(why('Une belle pomme ', 'de terre au four.\r', 'fr'), 'group');
  assert.equal(why('Il reste encore 12 ', 'pages à finir.\r', 'fr'), 'number');
  assert.equal(why('Relu ce matin par Jean ', 'Dupont, chef de projet.\r', 'fr'), 'name');
  assert.equal(why('We printed it on the ', 'quay last week.\r', 'en'), 'word');
  assert.equal(why('Mr. ', 'Smith came by.\r', 'en'), 'word');
  // a natural break after punctuation, a line ending inside a word, an English word in French text
  assert.equal(why('Nous avons fini. ', 'Le reste suit demain.\r', 'fr'), undefined);
  assert.equal(why('Nous avons choisi le pa', 'pier recyclé.\r', 'fr'), undefined);
  assert.equal(why('Ils ont imprimé the ', 'end, puis rien.\r', 'fr'), undefined);
  assert.equal(why('Nous avons choisi le ', 'papier recyclé.\r', 'fr').length > 0, true);
  // turned off
  assert.deepEqual(lineProblems(col(['Nous avons choisi le ', 'papier recyclé pour tous.\r']), { weak: false }), []);
});

test('the classifier run inside InDesign uses no chained ?: (ExtendScript evaluates it wrongly)', () => {
  assert.doesNotMatch(LINE_CHECK_JS, /\?[^?:;{}\n]*:[^;{}\n]*\?[^;{}\n]*:/);
  assert.ok(parses(`${LINE_CHECK_JS}; __lbProblems([], { minChars: 8, ladder: 3 });`).ok);
});

test('justification values: three numbers each, in range, minimum <= desired <= maximum', () => {
  assert.deepEqual(checkJustification(DEFAULT_JUSTIFICATION), DEFAULT_JUSTIFICATION);
  assert.deepEqual(checkJustification({ wordSpacing: [85, 100, 120] }), { wordSpacing: [85, 100, 120] });
  for (const bad of [{ wordSpacing: [100, 90, 133] }, { letterSpacing: [-2, 0] }, { glyphScaling: [40, 100, 102] }, { wordSpacing: ['80', 100, 133] }]) {
    assert.throws(() => checkJustification(bad), undefined, JSON.stringify(bad));
  }
});

test('placed text gets the automatic line pass from 300 characters or 3 paragraphs, unless fixLines: false', () => {
  assert.equal(wantsLineFix({}, 'A short title'), false);
  assert.equal(wantsLineFix({}, 'One\nTwo\nThree'), true);
  assert.equal(wantsLineFix({}, 'x'.repeat(300)), true);
  assert.equal(wantsLineFix({ fixLines: false }, 'x'.repeat(900)), false);
  assert.equal(wantsLineFix({ fixLines: true }, 'Title'), true);
});

test('the line and justification tools build ES3 scripts and refuse bad values', async () => {
  for (const [tool, args] of [['find_line_problems', { allPages: true }], ['find_line_problems', { frameId: 12, minChars: 5 }], ['get_justification', {}], ['set_justification', { wordSpacing: [90, 100, 125] }]]) {
    const { error, script } = await runTool(tool, args);
    assert.equal(error, null, `${tool}: ${error && error.message}`);
    assert.ok(parses(script).ok, `${tool}: ${parses(script).message}`);
  }
  const { server, captured } = await loadServer();
  const from = captured.length;
  await server.registry.call('set_justification', { wordSpacing: [90, 100, 125] });
  const set = captured.slice(from).find((c) => /minimumWordSpacing = v/.test(c));
  assert.ok(set && parses(set).ok, 'the script that sets the values');
  assert.match(set, /"wordSpacing":\[90,100,125\]/);
  assert.match(set, /"letterSpacing":\[-2,0,2\]/);
  assert.ok((await runTool('set_justification', { wordSpacing: [120, 100, 133] })).error);
  assert.ok((await runTool('find_line_problems', {})).error, 'a scope is required');
  assert.ok((await runTool('fix_line_problems', { allPages: true, kinds: ['typo'] })).error);
});

test('hyphenation: off by default recommendation, the recommended values on request, checked values', () => {
  assert.deepEqual(checkHyphenation(false), { on: false });
  assert.deepEqual(checkHyphenation(true), { on: true, ...RECOMMENDED_HYPHENATION });
  assert.equal(checkHyphenation(true).wordsLongerThan, 7);
  assert.equal(checkHyphenation(true).capitalized, false);
  assert.equal(checkHyphenation('indesign').wordsLongerThan, 5);
  assert.equal(checkHyphenation({ weight: 9 }).weight, 9);
  for (const bad of [{ weight: 11 }, { capitalized: 'no' }, { color: 1 }, 'some', 3]) assert.throws(() => checkHyphenation(bad), undefined, JSON.stringify(bad));
});

test('set_justification with hyphenation alone sets hyphenation and leaves the justification values', async () => {
  const { server, captured } = await loadServer();
  const from = captured.length;
  await server.registry.call('set_justification', { hyphenation: 'off' });
  const set = captured.slice(from).find((c) => /function hy\(o\)/.test(c));
  assert.ok(set && parses(set).ok);
  assert.match(set, /setJ = false/);
  assert.match(set, /H = \{"on":false\}/);
  const from2 = captured.length;
  await server.registry.call('set_justification', { hyphenation: 'recommended', wordSpacing: [90, 100, 125] });
  const set2 = captured.slice(from2).find((c) => /function hy\(o\)/.test(c));
  assert.match(set2, /setJ = true/);
  assert.match(set2, /"wordsLongerThan":7/);
  assert.ok((await runTool('set_justification', { hyphenationValues: { weight: 40 } })).error);
  assert.ok((await runTool('set_justification', { hyphenation: true })).error, 'a word, not a boolean');
});

test('the scripts InDesign runs see spaces as word gaps (an escape lost in a template turned \\s into s)', async () => {
  const { script } = await runTool('find_line_problems', { allPages: true });
  const line = script.split('\n').find((l) => l.startsWith('function __lbIsGap'));
  const isGap = new Function(`${line}; return __lbIsGap;`)();
  assert.equal(isGap(' '), true);
  assert.equal(isGap(' '), true);
  assert.equal(isGap('s'), false);
  assert.equal(isGap('u'), false);
  assert.equal(isGap(1397058884), true, 'a special character (no string) is a gap');
});

test('measure_word_spacing builds an ES3 script and checks its maximum', async () => {
  for (const args of [{ allPages: true }, { frameId: 12, maximum: 140 }]) {
    const { error, script } = await runTool('measure_word_spacing', args);
    assert.equal(error, null);
    assert.ok(parses(script).ok, parses(script).message);
  }
  assert.ok((await runTool('measure_word_spacing', { allPages: true, maximum: 50 })).error);
  assert.ok((await runTool('measure_word_spacing', {})).error, 'a scope is required');
});

test('page images: problems in their colour, fixes in green, spaces past the maximum in red, values compared with the last measure', async () => {
  const { lineProblemsSheet, spacingSheet, spacingStats, MARK_RGB } = await import('../lib/text-marks.js');
  const { TREND_RGB } = await import('../lib/review-diff.js');
  const page = () => Object.assign({ width: 444, height: 630, data: new Uint8ClampedArray(444 * 630 * 4).fill(255) }, { bleed: [3, 3, 3, 3], trimWidthMm: 148, trimHeightMm: 210 });
  const px = (img, xmm, ymm) => { const s = img.width / 154, i = (Math.round((ymm + 3) * s) * img.width + Math.round((xmm + 3) * s)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
  const marked = page();
  lineProblemsSheet({ img: marked, widthMm: 148, page: '1', problems: [{ kind: 'short_last_line', boxes: [{ x: 20, y: 40, w: 30, h: 4 }] }], fr: true });
  const red = px(marked, 35, 42);
  assert.ok(red[0] > red[1] + 40, `the short last line is tinted red: ${red}`);
  const sheet = lineProblemsSheet({ img: page(), widthMm: 148, page: '1', problems: [], fixed: [{ boxes: [{ x: 20, y: 40, w: 30, h: 4 }] }], before: 3, fr: false });
  assert.ok(sheet.width > 444 && sheet.height > 630);
  const spaces = [{ box: { x: 10, y: 10, w: 2, h: 4 }, pct: 150, over: true }, { box: { x: 20, y: 10, w: 1, h: 4 }, pct: 110, over: false }];
  assert.deepEqual(spacingStats(spaces), { n: 2, over: 1, mean: 130, max: 150 });
  const sp = spacingSheet({ img: page(), widthMm: 148, page: '1', spaces, limit: 133, prev: { n: 2, over: 2, mean: 140, max: 160 } });
  assert.equal(sp.stats.over, 1);
  // the legend's first value is drawn in the "better" green
  const d = sp.img.data, W = sp.img.width;
  let green = 0;
  for (let y = sp.img.height - 40; y < sp.img.height; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (d[i] < 40 && d[i + 1] > 110 && d[i + 2] < 90) green++; }
  assert.ok(green > 20, `legend values in green (${green} px)`);
  assert.deepEqual(MARK_RGB.over, [226, 30, 40]);
  assert.ok(TREND_RGB.better && TREND_RGB.worse);
});

test('marks read on any background: a red space on red is turned light, a mark on paper keeps its colour', async () => {
  const { markBoxes, markColourOn, MARK_RGB } = await import('../lib/text-marks.js');
  const W = 148 * 3, H = 210 * 3;
  const page = (rgb) => { const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }; for (let i = 0; i < W * H; i++) img.data.set([...rgb, 255], i * 4); return img; };
  const at = (img, xmm, ymm) => { const i = (Math.round(ymm * 3) * W + Math.round(xmm * 3)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const bg = MARK_RGB.over;
  const onRed = markBoxes(page(bg), 148, [{ box: { x: 20, y: 40, w: 4, h: 4 }, rgb: MARK_RGB.over, alpha: 0.6, pad: 0 }]);
  const c = at(onRed, 22, 42);
  assert.ok(dist(c, bg) > 80 && c[1] > bg[1] + 60, `a red mark on red is lightened: ${c}`);
  const dark = markBoxes(page([20, 20, 30]), 148, [{ box: { x: 20, y: 40, w: 30, h: 4 }, rgb: MARK_RGB.fixed, alpha: 0.3 }]);
  assert.ok(dist(at(dark, 35, 42), [20, 20, 30]) > 60, 'a green fix on near black is lightened');
  assert.deepEqual(markColourOn(MARK_RGB.over, 0.6, [255, 255, 255]), { rgb: MARK_RGB.over, alpha: 0.6 }, 'on paper the colour stays');
  assert.deepEqual(markColourOn(MARK_RGB.weak_break, 0.38, [250, 250, 248]).rgb, MARK_RGB.weak_break);
});

test('the ink sheet shows the page as it is beside its coverage', async () => {
  const { cmykPreview } = await import('../lib/ink.js');
  const prev = cmykPreview({ width: 1, height: 1, data: Uint8Array.from([255, 0, 0, 0]) });
  assert.deepEqual([...prev.data], [0, 255, 255, 255], 'full cyan reads as cyan');
});

test('every image the READMEs show is in assets/readme', async () => {
  const fs = await import('fs');
  for (const f of ['README.md', 'README.fr.md']) {
    const md = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const [, src] of md.matchAll(/(?:src="|\]\()(assets\/readme\/[^")]+)/g)) assert.ok(fs.existsSync(new URL(`../${src}`, import.meta.url)), `${f}: ${src}`);
  }
});
