// Paragraph composition, as a typesetter checks it before print:
//
//   find_line_problems   short last lines (one word, or a few letters), orphans and widows (a line
//                        alone at the bottom / top of a column), words hyphenated across columns,
//                        stacks of hyphens; headings marked, since a short line there is often wanted
//   fix_line_problems    each problem fixed by the lightest means that works, tried in order and
//                        kept only when the problem is gone, no line is added and nothing overflows:
//                        no-break spaces, ragged lines balanced or broken by hand (forced line break,
//                        never a new paragraph: paragraph spacing stays as it is), paragraph keep and
//                        hyphenation options; tracking and glyph width as the last resort, reported
//   get_justification    the justification settings of every paragraph style, local overrides counted
//   set_justification    word spacing, letter spacing and glyph scaling on the styles (house default
//                        100/100/133, -2/0/2, 98/100/102), and hyphenation (house default: none;
//                        when wanted, RECOMMENDED_HYPHENATION), confirmed with the user first
//
// The classifier (lib/composition.js) runs inside InDesign; the fix tries each means and measures the
// paragraph again, one script per story (chunks of 40 paragraphs, 45 s at most each).

import fs from 'fs';
import os from 'os';
import path from 'path';
import { PAGES_SCRIPT, parsePageLines, resolvePageRefs, inventoryScript } from './review-tools.js';
import { renderJs } from '../lib/page-render.js';
import { decodePng, encodePng } from '../lib/png.js';
import { lineProblemsSheet, spacingSheet, spacingStats } from '../lib/text-marks.js';
import { has } from '../lib/tool-context.js';
import { LINE_CHECK_JS, LINE_KINDS, LINE_DEFAULTS, DEFAULT_JUSTIFICATION, INDESIGN_JUSTIFICATION, checkJustification, formatJustification, RECOMMENDED_HYPHENATION, INDESIGN_HYPHENATION, checkHyphenation, formatHyphenation } from '../lib/composition.js';

const HEADING_RE = 'titre|title|head|heading|h[1-6]\\b|chap|sous|subtitle|intertitre|kicker|surtitre|exergue|citation|quote|accroche|légende|caption';
const KIND_NAMES = {
  short_last_line: ['short last line', 'dernière ligne courte'],
  widow: ['widow (last line alone at the top of a column)', 'veuve (dernière ligne seule en haut de colonne)'],
  orphan: ['orphan (first line alone at the bottom of a column)', 'orpheline (première ligne seule en bas de colonne)'],
  split_word: ['word hyphenated across columns', 'mot coupé d’une colonne à l’autre'],
  hyphen_ladder: ['hyphens on consecutive lines', 'coupures sur des lignes consécutives'],
  weak_break: ['weak break (a line ending on a word that belongs with the next)', 'coupure faible (ligne finie par un mot qui va avec le suivant)'],
};
const kindName = (k, fr) => (KIND_NAMES[k] || [k, k])[fr ? 1 : 0];
const FIX_ORDER = ['split_word', 'hyphen_ladder', 'short_last_line', 'widow', 'orphan', 'weak_break'];
// kinds fixed in headings too: a heading broken after « de » or inside a name is never a choice
const HEADING_KINDS = new Set(['weak_break']);

// ES3 shared by the audit and the fix
const HELPERS_JS = `
${LINE_CHECK_JS}
function __lbClean(s) { return String(s).replace(/[\\t\\r\\n\\u2028]+/g, " ").replace(/\\s+$/, "").substr(0, 60); }
function __lbStyle(p) { try { return p.appliedParagraphStyle.name; } catch (e) { return ""; } }
function __lbSize(p) { try { var s = p.pointSize; return typeof s === "number" ? s : 0; } catch (e) { return 0; } }
function __lbJustified(p) { try { return /JUSTIFIED/.test(String(p.justification)); } catch (e) { return false; } }
function __lbLang(p) { var n = ""; try { n = String(p.appliedLanguage.name); } catch (e) {} if (/fran|french/i.test(n)) return "fr"; if (/engl|anglais/i.test(n)) return "en"; return ""; }
// the language of the words themselves (a French text tagged English is common), else InDesign's
function __lbGuess(t) {
  var fr = { le: 1, la: 1, les: 1, des: 1, du: 1, et: 1, est: 1, une: 1, pour: 1, dans: 1, que: 1, qui: 1, sur: 1, avec: 1, au: 1, aux: 1, ce: 1, cette: 1, sont: 1, nous: 1, vous: 1, pas: 1 };
  var en = { the: 1, and: 1, of: 1, to: 1, is: 1, "for": 1, "with": 1, that: 1, on: 1, are: 1, "this": 1, from: 1, by: 1, it: 1, was: 1, we: 1, you: 1, not: 1 };
  var w = String(t).toLowerCase().split(/[^a-z\\u00E0-\\u00FF]+/), a = 0, b = 0;
  for (var i = 0; i < w.length; i++) { if (fr[w[i]] === 1) a++; if (en[w[i]] === 1) b++; }
  // (ExtendScript gets chained ?: wrong: if / else only)
  if (a >= 2 && a > b * 2) return "fr";
  if (b >= 2 && b > a * 2) return "en";
  return "";
}
function __lbOpts(O, p) { var c = ""; try { c = String(p.contents); } catch (e) {} return { minChars: O.minChars, ladder: O.ladder, weak: O.weak, lang: __lbGuess(c) || __lbLang(p) }; }
function __lbHeading(p, body, re) { return re.test(__lbStyle(p)) || __lbSize(p) >= body * 1.25; }
function __lbWhere(p) {
  try { var tf = p.parentTextFrames[0]; var pg = tf.parentPage; return { page: pg ? pg.name : "pasteboard", off: pg ? pg.documentOffset : -1, frame: tf.id }; }
  catch (e) { return { page: "overset", off: -1, frame: 0 }; }
}
// the lines of a paragraph or story as { t, f, b }; overset lines have no frame (f = 0) and no
// baseline, which makes the bulk read throw: then line by line
function __lbRead(L) {
  var out = [], T, B, F, i;
  if (!L.length) return out;
  try {
    T = L.everyItem().contents; B = L.everyItem().baseline; F = L.everyItem().parentTextFrames;
    if (!(T instanceof Array)) { T = [T]; B = [B]; F = [F]; }
  } catch (e) {
    T = []; B = []; F = [];
    for (i = 0; i < L.length; i++) { var ln = L[i]; T.push(ln.contents); var fr = []; try { fr = ln.parentTextFrames; } catch (e2) {} F.push(fr); var b = -1; if (fr.length) { try { b = ln.baseline; } catch (e3) {} } B.push(b); }
  }
  for (i = 0; i < T.length; i++) { var f = 0; try { if (F[i] && F[i].length) f = F[i][0].id; } catch (e) {} out.push({ t: String(T[i]), f: f, b: B[i] }); }
  return out;
}
function __lbLinesOf(p) { return __lbRead(p.lines); }
// Boxes in mm on the page (origin at its top-left), for the images: "pageId,x,y,w,h"
function __lbR2(v) { return Math.round(v * 100) / 100; }
function __lbIsGap(c) { return typeof c !== "string" || /^[\\s\\u00A0\\u2009\\u202F]$/.test(c); }
function __lbBoxStr(pg, x0, x1, ln) { return pg.id + "," + __lbR2(x0) + "," + __lbR2(ln.baseline - ln.ascent) + "," + __lbR2(x1 - x0) + "," + __lbR2(ln.ascent + ln.descent); }
// a line, or its last word (from the last gap to the end of the text)
function __lbBox(ln, lastWord) {
  try {
    var tf = ln.parentTextFrames[0]; if (!tf) return "";
    var pg = tf.parentPage; if (!pg) return "";
    var ch = ln.characters, e = ch.length - 1, s = 0;
    while (e > 0 && __lbIsGap(ch[e].contents)) e--;
    if (lastWord) { s = e; while (s > 0 && !__lbIsGap(ch[s - 1].contents)) s--; }
    return __lbBoxStr(pg, ch[s].horizontalOffset, ch[e].endHorizontalOffset, ln);
  } catch (e2) { return ""; }
}
// characters a..b of a story, one box per line ("|" between); word: widened to whole words
function __lbRangeBoxes(st, a, b, word) {
  var out = [], n = st.characters.length;
  try {
    if (word) { while (a > 0 && !__lbIsGap(st.characters[a - 1].contents)) a--; while (b < n - 2 && !__lbIsGap(st.characters[b + 1].contents)) b++; }
    var C = st.characters.itemByRange(a, b).characters.everyItem();
    var X = C.horizontalOffset, E = C.endHorizontalOffset, B = C.baseline, K = C.contents, AS = C.ascent, DS = C.descent;
    if (!(X instanceof Array)) { X = [X]; E = [E]; B = [B]; K = [K]; AS = [AS]; DS = [DS]; }
    // runs of characters on one baseline, gaps trimmed at both ends
    var i = 0;
    while (i < X.length) {
      var j = i;
      while (j + 1 < X.length && Math.abs(B[j + 1] - B[i]) < 0.01 && X[j + 1] >= X[j] - 0.01) j++;
      var s = i, e = j;
      while (e > s && __lbIsGap(K[e])) e--;
      while (s < e && __lbIsGap(K[s])) s++;
      if (!__lbIsGap(K[s])) {
        var tf = st.characters[a + s].parentTextFrames[0];
        if (tf && tf.parentPage) out.push(tf.parentPage.id + "," + __lbR2(X[s]) + "," + __lbR2(B[i] - AS[s]) + "," + __lbR2(E[e] - X[s]) + "," + __lbR2(AS[s] + DS[s]));
      }
      i = j + 1;
    }
  } catch (e3) {}
  return out.join("|");
}
`;

export function createCompositionTools(ctx) {
  const { run, respond, jsStr, jsNum, jsJson } = ctx;

  const scopeOf = async (args) => {
    if (has(args.frameId)) {
      const id = jsNum(args.frameId, 'frameId');
      return { js: `(function () { var f = __findById(doc, ${id}); if (!f || f.constructor.name !== "TextFrame") throw new Error("No text frame with id " + ${id}); return [f.parentStory]; })()`, pages: null };
    }
    if (Array.isArray(args.pages) && args.pages.length) {
      const idx = resolvePageRefs(args.pages, parsePageLines(await run(PAGES_SCRIPT))).map((p) => p.index);
      return { js: `(function () { var out = [], seen = {}, idx = ${jsJson(idx)}; for (var i = 0; i < idx.length; i++) { var tfs = doc.pages[idx[i]].textFrames; for (var k = 0; k < tfs.length; k++) { var s = tfs[k].parentStory; if (!seen[s.id]) { seen[s.id] = 1; out.push(s); } } } return out; })()`, pages: idx };
    }
    if (args.allPages) return { js: '(function () { var out = []; for (var i = 0; i < doc.stories.length; i++) out.push(doc.stories[i]); return out; })()', pages: null };
    throw new Error('Say where: frameId, pages, or allPages: true');
  };
  // "pageId,x,y,w,h|…" -> [{ pageId, box }]
  const parseBoxes = (str) => String(str || '').split('|').filter(Boolean).map((b) => {
    const [pageId, x, y, w, h] = b.split(',').map(Number);
    return { pageId, box: { x, y, w, h } };
  }).filter((b) => Number.isFinite(b.pageId) && b.box.w >= 0);
  const optsOf = (args) => ({
    minChars: has(args.minChars) ? Math.max(1, Math.min(40, Number(args.minChars))) : LINE_DEFAULTS.minChars,
    ladder: has(args.maxHyphens) ? Math.max(1, Math.min(9, Number(args.maxHyphens))) + 1 : LINE_DEFAULTS.ladder,
    weak: !(Array.isArray(args.kinds) && args.kinds.length && !args.kinds.includes('weak_break')),
  });

  // One row per problem: story, paragraph index, kind, page, frame, heading, justified, style, excerpt
  const audit = async (args, { boxes = false } = {}) => {
    const scope = await scopeOf(args);
    const O = { ...optsOf(args), boxes };
    const out = String(await run(`
      var doc = __requireDoc();
      ${HELPERS_JS}
      var stories = ${scope.js}, O = ${jsJson(O)}, onPages = ${jsJson(scope.pages)}, re = new RegExp(${jsStr(HEADING_RE)}, "i"), rows = [];
      var by = {}, best = 0, body = 10;
      for (var s = 0; s < stories.length; s++) {
        var ps = stories[s].paragraphs;
        if (!ps.length) continue;
        var SZ = ps.everyItem().pointSize, TX = ps.everyItem().contents;
        if (!(SZ instanceof Array)) { SZ = [SZ]; TX = [TX]; }
        for (var j = 0; j < SZ.length; j++) if (typeof SZ[j] === "number") { by[SZ[j]] = (by[SZ[j]] || 0) + String(TX[j]).length; if (by[SZ[j]] > best) { best = by[SZ[j]]; body = SZ[j]; } }
      }
      // French text: ordinary spaces where French typography wants a no-break one (before : ; ! ? »,
      // after «): the same pass should fix them, or line breaks and spacing disagree
      var frSpaces = 0;
      for (var s = 0; s < stories.length; s++) {
        var c = ""; try { c = String(stories[s].contents); } catch (e) {}
        if (__lbGuess(c.substr(0, 4000)) !== "fr") continue;
        var m = c.match(/ [:;!?\u00BB]|\u00AB /g);
        if (m) frSpaces += m.length;
      }
      function inScope(w) { if (!onPages) return true; for (var i = 0; i < onPages.length; i++) if (onPages[i] === w.off) return true; return false; }
      for (var s = 0; s < stories.length; s++) {
        var st = stories[s], R = __lbRead(st.lines);
        if (!R.length) continue;
        var para = [], pi = 0;
        for (var i = 0; i < R.length; i++) {
          para.push(R[i]);
          if (/\\r$/.test(R[i].t) || i === R.length - 1) {
            var pr = __lbProblems(para, O), p = null, l0 = i - para.length + 1;
            for (var q0 = 0; q0 < pr.length; q0++) if (pr[q0].k === "weak_break") { p = st.paragraphs[pi]; pr = __lbProblems(para, __lbOpts(O, p)); break; }
            if (pr.length) {
              if (!p) p = st.paragraphs[pi];
              var w = __lbWhere(p);
              if (inScope(w)) {
                var hd = __lbHeading(p, body, re) ? 1 : 0, ju = __lbJustified(p) ? 1 : 0, sty = __lbStyle(p);
                for (var q = 0; q < pr.length; q++) {
                  var l = pr[q].l, ex = para[l].t;
                  if (pr[q].k === "weak_break") ex = "…" + para[l].t.replace(/\\s+$/, "").substr(-22) + " | " + para[l + 1].t.substr(0, 16) + "… (" + pr[q].why + ")";
                  else if (pr[q].k === "split_word") ex = para[l].t.substr(-18) + "|" + para[l + 1].t.substr(0, 18);
                  else if (pr[q].k === "hyphen_ladder") ex = pr[q].n + " lines from «" + para[l].t.substr(0, 30) + "»";
                  var bx = "";
                  if (O.boxes) {
                    var lnObj = st.lines[l0 + l];
                    bx = __lbBox(lnObj, pr[q].k === "weak_break");
                    if (pr[q].k === "hyphen_ladder") { var b2 = __lbBox(st.lines[l0 + l + pr[q].n - 1], false); if (b2) bx += "|" + b2; }
                  }
                  rows.push([st.id, pi, pr[q].k, w.page, w.frame, hd, ju, __lbClean(sty), __lbClean(ex), l + 1, bx].join("\\t"));
                }
              }
            }
            para = []; pi++;
          }
        }
      }
      rows.push("FR\\t" + frSpaces);
      rows.join("\\n");
    `));
    const fr = /(?:^|\n)FR\t(\d+)/.exec(out);
    const rows = out.split('\n').filter((l) => l.split('\t').length >= 10).map((l) => {
      const [story, para, kind, page, frame, heading, justified, style, text, line, boxes] = l.split('\t');
      return { id: `s${story}:p${para}`, story: Number(story), para: Number(para), kind, page, frame: Number(frame), heading: heading === '1', justified: justified === '1', style, text, line: Number(line), boxes: parseBoxes(boxes) };
    });
    rows.frSpaces = fr ? Number(fr[1]) : 0;
    return rows;
  };
  const frSpacesLine = (n, fr) => (n ? (fr ? `Texte français : ${n} espace(s) ordinaire(s) avant : ; ! ? » ou après « : passez french_typography (dryRun d’abord) sur la même portée, pour que coupures et espaces concordent.` : `French text: ${n} ordinary space(s) before : ; ! ? » or after «: run french_typography (dryRun first) on the same scope, so line breaks and French spacing agree.`) : '');

  // One story: each paragraph (last first, so indexes stay put), each kind, the means in order
  const fixStory = async (story, targets, O) => String(await run(`
    var doc = __requireDoc();
    ${HELPERS_JS}
    var st = doc.stories.itemByID(${jsNum(story, 'story')});
    if (!st.isValid) throw new Error("No story with id " + ${jsNum(story, 'story')});
    var targets = ${jsJson(targets)}, O = ${jsJson(O)}, out = [], undos = [], t0 = new Date().getTime();
    function para(k) { return st.paragraphs[k]; }
    function win(k) {
      var n = st.paragraphs.length, a = Math.max(0, k - 1), b = Math.min(n - 1, k + 3), tot = 0, mine = [];
      for (var j = a; j <= b; j++) { var pj = st.paragraphs[j], pr = __lbProblems(__lbLinesOf(pj), __lbOpts(O, pj)); tot += pr.length; if (j === k) mine = pr; }
      return { tot: tot, mine: mine, over: st.overflows, n: st.paragraphs[k].lines.length, wide: widest(k) };
    }
    // the widest word space of a justified paragraph (mm, last line left out): a fix that widens it
    // opens a gap in the text and is refused
    function widest(k) {
      var p = st.paragraphs[k];
      if (!__lbJustified(p)) return 0;
      var L = p.lines, w = 0;
      for (var i = 0; i < L.length - 1; i++) {
        var X, T;
        try { var C = L[i].characters.everyItem(); X = C.horizontalOffset; T = C.contents; } catch (e) { continue; }
        if (!(X instanceof Array)) continue;
        for (var j = 0; j < X.length - 1; j++) if (T[j] === " " && X[j + 1] - X[j] > w) w = X[j + 1] - X[j];
      }
      return w;
    }
    function __lbNum(v) { if (v instanceof Array) v = v[0]; return Number(v); }
    function count(pr, kind) { var c = 0; for (var i = 0; i < pr.length; i++) if (pr[i].k === kind) c++; return c; }
    function lastChar(p) { var b = p.characters[-1].index; return String(p.characters[-1].contents) === "\\r" ? b - 1 : b; }
    function nbsp(k, J) {
      return { how: "no-break space: last " + (J + 1) + " words kept together", apply: function () {
        var p = para(k), body = String(p.contents).replace(/\\r$/, ""), start = p.characters[0].index, idx = [], e = body.length;
        while (e > 0 && body.charAt(e - 1) === " ") e--;
        for (var i = e - 1; i >= 0 && idx.length < J; i--) { var c = body.charAt(i); if (c === " ") idx.push(start + i); else if (c === "\\n") break; }
        if (idx.length < J || start + e - idx[idx.length - 1] > 32) return null;
        for (i = 0; i < idx.length; i++) st.characters[idx[i]].contents = SpecialCharacters.NONBREAKING_SPACE;
        this.mk = [idx[idx.length - 1], idx[0], 0];
        return function () { for (var i = 0; i < idx.length; i++) st.characters[idx[i]].contents = " "; };
      } };
    }
    // the whole paragraph k as a mark (an option of the paragraph changed)
    function whole(o, k) { var p = para(k); o.mk = [p.characters[0].index, lastChar(p), 1]; }
    function balance(k) {
      return { how: "ragged lines balanced", apply: function () {
        var p = para(k), was;
        if (__lbJustified(p)) return null;
        try { was = p.balanceRaggedLines; } catch (e) { return null; }
        if (was === true || (/BALANCED/.test(String(was)) && !/NO_/.test(String(was)))) return null;
        try { p.balanceRaggedLines = true; } catch (e) { try { p.balanceRaggedLines = BalanceLinesStyle.FULLY_BALANCED; } catch (e2) { return null; } }
        whole(this, k);
        return function () { para(k).balanceRaggedLines = was; };
      } };
    }
    function forced(k, c) {
      return { how: "forced line break before the last " + c + " word" + (c > 1 ? "s" : "") + " of the line before", apply: function () {
        var p = para(k);
        if (__lbJustified(p)) return null;
        var L = p.lines, n = L.length;
        if (n < 2) return null;
        var pl = L[n - 2], txt = String(pl.contents), s0 = pl.characters[0].index, e = txt.length, cnt = 0, pos = -1;
        while (e > 0 && (txt.charAt(e - 1) === " " || txt.charAt(e - 1) === "\\n")) e--;
        for (var i = e - 1; i > 0; i--) if (txt.charAt(i) === " ") { cnt++; if (cnt === c) { pos = i; break; } }
        if (pos < 0) return null;
        var ix = s0 + pos;
        st.characters[ix].contents = SpecialCharacters.FORCED_LINE_BREAK;
        this.mk = [ix, ix, 0];
        return function () { st.characters[ix].contents = " "; };
      } };
    }
    function adj(k, dT, sc, where) {
      var how = "";
      if (dT) how = "tracking " + (dT > 0 ? "+" + dT : String(dT));
      if (sc) how += (how ? ", " : "") + "glyph width " + sc + " %";
      how += " on the last " + O.trackLines + " lines";
      if (where) how += " of the " + where;
      return { how: how, last: true, apply: function () {
        var p = para(k), L = p.lines, n = L.length;
        if (!n) return null;
        var a = L[Math.max(0, n - O.trackLines)].characters[0].index, b = lastChar(p);
        if (b < a) return null;
        var runs = st.characters.itemByRange(a, b).textStyleRanges, saved = [];
        for (var i = 0; i < runs.length; i++) {
          var ra = Math.max(a, runs[i].characters[0].index), rb = Math.min(b, runs[i].characters[-1].index);
          // a run of a range can report its values as one-item arrays: read them as numbers
          if (rb >= ra) saved.push([ra, rb, __lbNum(runs[i].tracking), __lbNum(runs[i].horizontalScale)]);
        }
        // each property restored on its own, so one failing never leaves the other changed
        function restore() {
          for (var i = 0; i < saved.length; i++) {
            var r = st.characters.itemByRange(saved[i][0], saved[i][1]);
            if (dT) try { r.tracking = saved[i][2]; } catch (e) {}
            if (sc) try { r.horizontalScale = saved[i][3]; } catch (e) {}
          }
        }
        try {
          for (i = 0; i < saved.length; i++) {
            var r = st.characters.itemByRange(saved[i][0], saved[i][1]);
            if (dT) r.tracking = saved[i][2] + dT;
            if (sc) r.horizontalScale = saved[i][3] * sc / 100;
          }
        } catch (e) { restore(); return null; }
        this.mk = [a, b, 1];
        return restore;
      } };
    }
    function keep(k, prop, how) {
      return { how: how, apply: function () {
        var p = para(k), was = p[prop], wasTog = p.keepLinesTogether, wasAll = p.keepAllLinesTogether;
        if (wasTog && was >= 2) return null;
        p.keepAllLinesTogether = false; p.keepLinesTogether = true; p[prop] = 2;
        var L = p.lines, n = L.length;
        if (prop === "keepFirstLines") this.mk = [L[0].characters[0].index, L[Math.min(1, n - 1)].characters[-1].index, 1];
        else this.mk = [L[Math.max(0, n - 2)].characters[0].index, lastChar(p), 1];
        return function () { var q = para(k); q[prop] = was; q.keepLinesTogether = wasTog; q.keepAllLinesTogether = wasAll; };
      } };
    }
    function prop(k, name, value, how) {
      return { how: how, apply: function () {
        var p = para(k), was = p[name];
        if (was === value) return null;
        p[name] = value;
        whole(this, k);
        return function () { para(k)[name] = was; };
      } };
    }
    // a weak break: the space ending line l made no-break, with the J - 1 spaces before it, so the words move down together
    function weak(k, l, J) {
      var at = { how: "", apply: function () {
        var p = para(k), L = p.lines;
        if (l >= L.length - 1) return null;
        var ln = L[l], txt = String(ln.contents), s0 = ln.characters[0].index, e = txt.length, idx = [];
        if (txt.charAt(e - 1) !== " ") return null;
        for (var i = e - 1; i >= 0 && idx.length < J; i--) if (txt.charAt(i) === " " && (i === e - 1 || txt.charAt(i + 1) !== " ")) idx.push(s0 + i);
        if (idx.length < J) return null;
        var W = txt.replace(/\\s+$/, "").split(/[ \\u00A0]+/);
        if (__lbJustified(p) && W.length - J < 5) return null;   // a justified line left with a few words would gape
        at.how = "no-break space after «" + W.slice(-J).join(" ") + "»";
        for (i = 0; i < idx.length; i++) st.characters[idx[i]].contents = SpecialCharacters.NONBREAKING_SPACE;
        at.mk = [idx[idx.length - 1], idx[0], 0];
        return function () { for (var i = 0; i < idx.length; i++) st.characters[idx[i]].contents = " "; };
      } };
      return at;
    }
    function squeeze(k, A, loosen, where) {
      var t, s;
      if (O.allowTracking) {
        for (t = 2; t <= O.maxTracking; t += 2) A.push(adj(k, -t, 0, where));
        if (loosen) for (t = 2; t <= Math.min(O.maxTracking, 6); t += 2) A.push(adj(k, t, 0, where));
      }
      if (O.allowScaling) for (s = 99; s >= O.minScale; s--) { A.push(adj(k, 0, s, where)); if (O.allowTracking) A.push(adj(k, -O.maxTracking, s, where)); }
    }
    function attempts(kind, k, pb) {
      var A = [];
      if (kind === "split_word") A.push(prop(k, "hyphenateAcrossColumns", false, "no hyphenation across columns in this paragraph"));
      if (kind === "hyphen_ladder") A.push(prop(k, "hyphenateLadderLimit", O.ladder - 1, "at most " + (O.ladder - 1) + " hyphens in a row in this paragraph"));
      if (kind === "short_last_line") { A.push(nbsp(k, 1), nbsp(k, 2), balance(k), forced(k, 1), forced(k, 2)); squeeze(k, A, true); }
      // keep options before tracking and glyph width, the last resort
      if (kind === "widow") { A.push(keep(k, "keepLastLines", "keep options: last 2 lines together")); squeeze(k, A, false); }
      if (kind === "orphan") { A.push(keep(k, "keepFirstLines", "keep options: first 2 lines together")); if (k > 0) squeeze(k - 1, A, false, "previous paragraph"); }
      if (kind === "weak_break" && pb) A.push(weak(k, pb.l, 1), weak(k, pb.l, 2), weak(k, pb.l, 3));
      return A;
    }
    var order = ${jsJson(FIX_ORDER)}, stopped = false;
    for (var ti = 0; ti < targets.length; ti++) {
      var k = targets[ti].k, kinds = targets[ti].kinds;
      if (k >= st.paragraphs.length) continue;
      for (var oi = 0; oi < order.length; oi++) {
        var kind = order[oi];
        if (("," + kinds.join(",") + ",").indexOf("," + kind + ",") < 0) continue;
        // rounds: a paragraph can hold several weak breaks; each round takes the first one not tried yet
        var tried = {};
        for (var round = 0; round < 8; round++) {
          if (new Date().getTime() - t0 > 45000) { stopped = true; out.push([k, kind, "later", "", 0, "", ""].join("\\t")); break; }
          var base = win(k), pb = null;
          if (!count(base.mine, kind)) { if (!round) out.push([k, kind, "gone", "", 0, "", ""].join("\\t")); break; }
          if (kind === "weak_break") {
            for (var bi = 0; bi < base.mine.length; bi++) if (base.mine[bi].k === kind && !tried[base.mine[bi].l]) { pb = base.mine[bi]; break; }
            if (!pb) break;
            tried[pb.l] = 1;
          }
          var A = attempts(kind, k, pb), ok = null;
          for (var ai = 0; ai < A.length && !ok; ai++) {
            var u = null;
            try { u = A[ai].apply(); } catch (e) { u = null; }
            if (!u) continue;
            var now = win(k);
            if (count(now.mine, kind) < count(base.mine, kind) && now.tot < base.tot && (!now.over || base.over) && now.n <= base.n && now.wide <= base.wide * 1.08 + 0.01) { ok = A[ai]; undos.push(u); }
            else { try { u(); } catch (e) {} }
          }
          var w = __lbWhere(para(k));
          out.push([k, kind, ok ? "fixed" : "failed", ok ? ok.how : "", ok && ok.last ? 1 : 0, w.page, __lbClean(String(para(k).contents).substr(0, 40)), ok && ok.mk ? ok.mk.join(",") : ""].join("\\t"));
          if (kind !== "weak_break" && !ok) break;
        }
      }
    }
    if (O.dry) for (var d = undos.length - 1; d >= 0; d--) { try { undos[d](); } catch (e) {} }
    out.join("\\n");
  `));

  const definitions = [
    {
      name: 'find_line_problems',
      modifies: false,
      description: 'Typesetting check of the line breaks (orphans, widows and others): short last lines (a last line of one word or fewer than minChars characters), orphans (first line of a paragraph alone at the bottom of a column or frame), widows (last line alone at the top of the next one), words hyphenated across columns or frames, and more than maxHyphens hyphenated lines in a row. Each problem: page, frame, paragraph id (s<story>:p<paragraph>), the line, and whether the paragraph is a heading (style name or type size): a short line in a title is often wanted, so ask the user before fixing those. Returns an image per page (up to maxImages) with each problem marked in its colour, to show the user. Fix with fix_line_problems.',
      inputSchema: {
        type: 'object',
        properties: {
          frameId: { type: 'number', description: 'The story of this text frame' },
          pages: { type: 'array', items: {}, description: 'Paragraphs that start on these pages' },
          allPages: { type: 'boolean', description: 'The whole document', default: false },
          minChars: { type: 'number', description: 'A last line shorter than this is a problem (one word always is)', default: 8 },
          maxHyphens: { type: 'number', description: 'Hyphenated lines in a row allowed', default: 2 },
          images: { type: 'boolean', description: 'Page images with the problems marked (to show the user)', default: true },
          maxImages: { type: 'number', description: 'Pages drawn at most', default: 4 },
          format: { type: 'string', enum: ['text', 'json'], default: 'text' },
          language: { type: 'string', enum: ['en', 'fr'], description: 'Language of the problem names', default: 'en' },
        },
      },
    },
    {
      name: 'fix_line_problems',
      modifies: true,
      description: 'Fix the line problems find_line_problems lists, each by the lightest means that works, kept only when the problem is gone, the paragraph has no more lines than before, the problems around it went down and the story does not overflow. In order: hyphenation options of the paragraph (across columns, hyphens in a row); for a short last line, no-break spaces between the last words, then for ragged text (not justified) balanced lines or a forced line break (never a new paragraph: paragraph spacing stays as it is); for a widow or an orphan, keep options (2 lines together). Last resort, reported with ⚠ so you tell the user: tracking (up to -maxTracking / +6, on the last lines of the paragraph, or of the previous paragraph for an orphan) and glyph width (down to minScale %). Headings are left out unless includeHeadings or named in ids: check with the user first, a short line in a title is often wanted. dryRun tries everything and puts it back, to report what would work. Returns an image per page (up to maxImages): what was fixed in green (blue: tracking or glyph width), what is left in its colour, and how many are left of how many.',
      inputSchema: {
        type: 'object',
        properties: {
          frameId: { type: 'number', description: 'The story of this text frame' },
          pages: { type: 'array', items: {}, description: 'Paragraphs that start on these pages' },
          allPages: { type: 'boolean', description: 'The whole document', default: false },
          ids: { type: 'array', items: { type: 'string' }, description: 'Only these paragraphs (ids from find_line_problems, e.g. "s245:p4"); headings included' },
          skip: { type: 'array', items: { type: 'string' }, description: 'Leave these paragraphs as they are (ids from find_line_problems)' },
          kinds: { type: 'array', items: { type: 'string', enum: LINE_KINDS }, description: 'Only these problems (default: all)' },
          includeHeadings: { type: 'boolean', description: 'Fix headings too (after the user agreed)', default: false },
          allowTracking: { type: 'boolean', description: 'Last resort: tracking on the last lines', default: true },
          maxTracking: { type: 'number', description: 'Largest tracking change (1/1000 em)', default: 10 },
          allowScaling: { type: 'boolean', description: 'Last resort: narrower glyphs (horizontal scale)', default: true },
          minScale: { type: 'number', description: 'Narrowest glyph width, % (InDesign justification usually allows 98)', default: 98 },
          minChars: { type: 'number', description: 'A last line shorter than this is a problem', default: 8 },
          maxHyphens: { type: 'number', description: 'Hyphenated lines in a row allowed', default: 2 },
          images: { type: 'boolean', description: 'Page images after the fix: what was fixed in green (blue: tracking or glyph width), what is left in its colour (to show the user)', default: true },
          maxImages: { type: 'number', description: 'Pages drawn at most', default: 4 },
          dryRun: { type: 'boolean', description: 'Try each fix and put everything back: what would work', default: false },
          language: { type: 'string', enum: ['en', 'fr'], default: 'en' },
        },
      },
    },
    {
      name: 'measure_word_spacing',
      modifies: false,
      description: 'Measure the word spaces of justified text as InDesign set them: each space\'s width as a % of a normal space of its font and size (read on lines set at the desired spacing: last lines of paragraphs, ragged text). A space wider than its paragraph\'s maximum word spacing (Justification settings, 133 % by default) plus its maximum letter spacing (the letter spacing InDesign may add after the space) is one to reduce; up to it is fine. Returns per page the count past the maximum, the average and the widest space, the loosest lines, and an image per page with each space past the maximum in red. The values are compared with the previous measure of the same page in this session (green: lower, red: higher), so measure, change the settings (set_justification), measure again. maximum: one limit for every paragraph instead of each paragraph\'s own. ',
      inputSchema: {
        type: 'object',
        properties: {
          frameId: { type: 'number', description: 'The story of this text frame' },
          pages: { type: 'array', items: {}, description: 'Lines on these pages' },
          allPages: { type: 'boolean', description: 'The whole document', default: false },
          maximum: { type: 'number', description: 'Widest space allowed, % (default: each paragraph\'s maximum word spacing)' },
          images: { type: 'boolean', description: 'Page images with the spaces past the maximum in red', default: true },
          maxImages: { type: 'number', description: 'Pages drawn at most', default: 4 },
          format: { type: 'string', enum: ['text', 'json'], default: 'text' },
          language: { type: 'string', enum: ['en', 'fr'], default: 'en' },
        },
      },
    },
    {
      name: 'get_justification',
      modifies: false,
      description: `Justification and hyphenation settings of every paragraph style: word spacing, letter spacing and glyph scaling (minimum / desired / maximum %), alignment, composer and hyphenation, with the number of paragraphs that carry their own values (local overrides). Also gives the house default to propose: ${formatJustification(DEFAULT_JUSTIFICATION)} (InDesign's own: ${formatJustification(INDESIGN_JUSTIFICATION)}). Set them with set_justification once the user confirms.`,
      inputSchema: { type: 'object', properties: { styles: { type: 'array', items: { type: 'string' }, description: 'Only these paragraph styles (default: all)' } } },
    },
    {
      name: 'set_justification',
      modifies: true,
      description: `Set the justification settings (word spacing, letter spacing, glyph scaling: [minimum, desired, maximum] in %) and hyphenation on paragraph styles, so every paragraph using them follows. Values left out take the house default: ${formatJustification(DEFAULT_JUSTIFICATION)}. hyphenation (given alone, it leaves the justification as it is): "off" (the house recommendation), "recommended" (${formatHyphenation({ on: true, ...RECOMMENDED_HYPHENATION })}), "indesign" (InDesign's default), or hyphenationValues to change some of the recommended values. Ask the user to confirm the values before calling it (get_justification shows the current ones). styles: the styles to change; default: every paragraph style ([Basic Paragraph] included). clearOverrides: paragraphs of those styles with their own values take the new ones too. composer: "paragraph" (Adobe Paragraph Composer, best for justified text) or "single".`,
      inputSchema: {
        type: 'object',
        properties: {
          wordSpacing: { type: 'array', items: { type: 'number' }, description: '[minimum, desired, maximum] %, default [100, 100, 133]' },
          letterSpacing: { type: 'array', items: { type: 'number' }, description: '[minimum, desired, maximum] %, default [-2, 0, 2]' },
          glyphScaling: { type: 'array', items: { type: 'number' }, description: '[minimum, desired, maximum] %, default [98, 100, 102]' },
          styles: { type: 'array', items: { type: 'string' }, description: 'Paragraph style names (default: every style)' },
          clearOverrides: { type: 'boolean', description: 'Paragraphs of those styles with their own values take the new ones', default: false },
          composer: { type: 'string', enum: ['paragraph', 'single'], description: 'Adobe Paragraph Composer or Single-line Composer' },
          hyphenation: { type: 'string', enum: ['off', 'recommended', 'indesign'], description: 'off (no hyphenation: the house recommendation), recommended (the recommended settings), indesign (InDesign\'s default)' },
          hyphenationValues: { type: 'object', description: 'Hyphenation on, the recommended settings with these changed: { wordsLongerThan, afterFirst, beforeLast, ladderLimit, zoneMm, weight (0 better spacing … 10 fewer hyphens), capitalized, lastWord, acrossColumns }' },
        },
      },
    },
  ];

  const handlers = {};

  handlers.find_line_problems = async (args) => {
    const fr = args.language === 'fr';
    const wantImages = args.format !== 'json' && maxImagesOf(args) > 0 && args.images !== false;
    const rows = await audit(args, { boxes: wantImages || args.format === 'json' });
    if (args.format === 'json') return { content: [{ type: 'text', text: JSON.stringify({ problems: rows, frenchSpaces: rows.frSpaces }) }] };
    if (!rows.length) return respond([fr ? 'Aucun problème de lignes (dernières lignes courtes, veuves, orphelines, coupures) dans cette sélection.' : 'No line problems (short last lines, widows, orphans, hyphenation) in this scope.', frSpacesLine(rows.frSpaces, fr)].filter(Boolean).join('\n'), 'Line Problems');
    const counts = {};
    rows.forEach((r) => { counts[r.kind] = (counts[r.kind] || 0) + 1; });
    const heads = rows.filter((r) => r.heading).length;
    const text = [
      `${rows.length} ${fr ? 'problème(s)' : 'problem(s)'}: ${Object.entries(counts).map(([k, n]) => `${kindName(k, fr).split(' (')[0]} ${n}`).join(', ')}`,
      ...rows.map((r) => `  p.${r.page} #${r.frame} [${r.id}]${r.heading ? (fr ? ' TITRE' : ' HEADING') : ''} ${kindName(r.kind, fr).split(' (')[0]}: «${r.text}»${r.style ? ` (${r.style})` : ''}`),
      heads ? (fr ? `${heads} dans des titres : souvent voulu, demandez à l’utilisateur avant de corriger (fix_line_problems avec ids ou includeHeadings).` : `${heads} in headings: often wanted, ask the user before fixing them (fix_line_problems with ids or includeHeadings).`) : '',
      fr ? 'Correction : fix_line_problems (dryRun: true d’abord), même portée.' : 'Fix: fix_line_problems (dryRun: true first), same scope.',
      frSpacesLine(rows.frSpaces, fr),
    ].filter(Boolean);
    const result = respond(text.join('\n'), 'Line Problems');
    if (wantImages) {
      const marks = problemMarks(rows);
      const ids = [...new Set(marks.map((m) => m.pageId))].slice(0, maxImagesOf(args));
      const pages = await renderPagesById(ids);
      for (const id of ids) {
        const pg = pages.get(id);
        if (!pg) continue;
        const sheet = lineProblemsSheet({ img: pg.img, widthMm: pg.widthMm, page: pg.name, problems: marks.filter((m) => m.pageId === id), fr });
        result.content.push(imageContent(sheet, pg.dir, `line-problems-${pg.index + 1}.png`));
      }
    }
    return result;
  };

  // the fix itself, shared by fix_line_problems and the automatic pass after text is placed
  const runFix = async (args) => {
    const O = {
      ...optsOf(args),
      allowTracking: args.allowTracking !== false,
      maxTracking: has(args.maxTracking) ? Math.max(1, Math.min(50, Math.round(Number(args.maxTracking)))) : 10,
      allowScaling: args.allowScaling !== false,
      minScale: has(args.minScale) ? Math.max(90, Math.min(99, Math.round(Number(args.minScale)))) : 98,
      trackLines: 3,
      dry: !!args.dryRun,
    };
    if (Array.isArray(args.kinds)) for (const k of args.kinds) if (!LINE_KINDS.includes(k)) throw new Error(`kinds: ${LINE_KINDS.join(', ')}`);
    const kinds = new Set(args.kinds && args.kinds.length ? args.kinds : LINE_KINDS);
    const only = Array.isArray(args.ids) && args.ids.length ? new Set(args.ids) : null;
    const skip = new Set(args.skip || []);
    const rows = await audit(args, { boxes: !!args.images });
    const headingOk = (r) => !r.heading || args.includeHeadings || HEADING_KINDS.has(r.kind);
    const chosen = rows.filter((r) => kinds.has(r.kind) && !skip.has(r.id) && (only ? only.has(r.id) : headingOk(r)));
    const headingsLeft = only ? [] : rows.filter((r) => !headingOk(r) && kinds.has(r.kind) && !skip.has(r.id));
    if (!chosen.length) return { O, rows, chosen, headingsLeft, results: [] };
    // per story, paragraphs last first; 40 paragraphs per script
    const byStory = new Map();
    for (const r of chosen) {
      if (!byStory.has(r.story)) byStory.set(r.story, new Map());
      const m = byStory.get(r.story);
      if (!m.has(r.para)) m.set(r.para, new Set());
      m.get(r.para).add(r.kind);
    }
    const results = [];
    for (const [story, paras] of byStory) {
      const targets = [...paras.entries()].sort((a, b) => b[0] - a[0]).map(([k, ks]) => ({ k, kinds: [...ks] }));
      for (let i = 0; i < targets.length; i += 40) {
        const out = await fixStory(story, targets.slice(i, i + 40), O);
        for (const l of out.split('\n')) {
          const f = l.split('\t');
          if (f.length < 7) continue;
          const mk = (f[7] || '').split(',').map(Number);
          results.push({ id: `s${story}:p${f[0]}`, story, kind: f[1], status: f[2], how: f[3], lastResort: f[4] === '1', page: f[5], text: f[6], mark: mk.length === 3 && mk.every(Number.isFinite) ? { a: mk[0], b: mk[1], whole: mk[2] === 1 } : null });
        }
      }
    }
    // where each fix went, for the image (not after a dry run: everything is back)
    if (!O.dry && args.images) {
      const marks = results.filter((r) => r.status === 'fixed' && r.mark);
      const byS = new Map();
      marks.forEach((r, i) => { if (!byS.has(r.story)) byS.set(r.story, []); byS.get(r.story).push([i, r.mark.a, r.mark.b, r.mark.whole ? 1 : 0]); });
      for (const [story, list] of byS) {
        const out = String(await run(`
          var doc = __requireDoc();
          ${HELPERS_JS}
          var st = doc.stories.itemByID(${jsNum(story, 'story')}), L = ${jsJson(list)}, out = [];
          for (var i = 0; i < L.length; i++) out.push(L[i][0] + "\\t" + __lbRangeBoxes(st, L[i][1], L[i][2], !L[i][3]));
          out.join("\\n");
        `));
        for (const l of out.split('\n')) { const [i, bx] = l.split('\t'); if (marks[Number(i)]) marks[Number(i)].boxes = parseBoxes(bx); }
      }
    }
    return { O, rows, chosen, headingsLeft, results };
  };

  // The pages (by id) rendered with their bleed, with their width: Map id -> { img, widthMm, name }
  const IMG_RES = 100;
  const renderPagesById = async (ids) => {
    const pages = parsePageLines(await run(PAGES_SCRIPT)).filter((p) => ids.includes(p.id));
    if (!pages.length) return new Map();
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const dir = path.join(os.tmpdir(), 'indesign-mcp-review', `${stamp}_text_${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(dir, { recursive: true });
    const jobs = pages.map((p) => ({ i: p.index, f: path.join(dir, `page-${p.id}.png`) }));
    const inv = JSON.parse(String(await run(inventoryScript(pages.map((p) => p.id), null, renderJs(jsJson(jobs), IMG_RES, true)))).replace(/^INVENTORY\n/, '').split('\nNOIMAGE\n')[0]);
    const info = new Map(inv.pages.map((p) => [p.id, p]));
    const out = new Map();
    for (const p of pages) {
      const f = path.join(dir, `page-${p.id}.png`), ip = info.get(p.id);
      if (!ip || !fs.existsSync(f)) continue;
      const img = decodePng(fs.readFileSync(f));
      if (ip.bleed?.some((v) => v > 0)) Object.assign(img, { bleed: ip.bleed, trimWidthMm: ip.widthMm, trimHeightMm: ip.heightMm });
      out.set(p.id, { img, widthMm: ip.widthMm, name: p.layout ? `${p.layout}:${p.name}` : p.name, index: p.index, dir });
    }
    return out;
  };
  const imageContent = (sheet, dir, name) => {
    const png = encodePng(sheet);
    fs.writeFileSync(path.join(dir, name), png);
    return { type: 'image', data: png.toString('base64'), mimeType: 'image/png' };
  };
  const maxImagesOf = (args) => (has(args.maxImages) ? Math.max(0, Math.min(20, Math.round(Number(args.maxImages)))) : 4);
  // problems as image marks, on the page of their first box: [{ pageId, kind, boxes }]
  const problemMarks = (rows) => rows.filter((r) => r.boxes.length).map((r) => ({ pageId: r.boxes[0].pageId, kind: r.kind, boxes: r.boxes.filter((b) => b.pageId === r.boxes[0].pageId).map((b) => b.box) }));

  handlers.fix_line_problems = async (args) => {
    const fr = args.language === 'fr';
    const wantImages = !args.dryRun && maxImagesOf(args) > 0 && args.images !== false;
    const { O, rows, chosen, headingsLeft, results } = await runFix({ ...args, images: wantImages });
    if (!chosen.length) {
      const msg = rows.length ? (fr ? 'Rien à corriger dans cette sélection (titres et paragraphes exclus laissés tels quels).' : 'Nothing to fix in this scope (headings and skipped paragraphs left as they are).') : (fr ? 'Aucun problème de lignes dans cette sélection.' : 'No line problems in this scope.');
      return respond([msg, ...headingsLeft.map((r) => `  p.${r.page} [${r.id}] ${fr ? 'TITRE' : 'HEADING'} ${kindName(r.kind, fr).split(' (')[0]}: «${r.text}»`)].join('\n'), 'Fix Line Problems');
    }
    const fixed = results.filter((r) => r.status === 'fixed'), failed = results.filter((r) => r.status === 'failed'), later = results.filter((r) => r.status === 'later');
    const last = fixed.filter((r) => r.lastResort);
    const line = (r) => `  p.${r.page} [${r.id}] ${kindName(r.kind, fr).split(' (')[0]}${r.how ? ` → ${r.how}` : ''}${r.lastResort ? ' ⚠' : ''} «${r.text}…»`;
    const text = [
      O.dry ? (fr ? 'Essai (rien n’a changé) : ce qui marcherait.' : 'Dry run (nothing changed): what would work.') : '',
      `${fixed.length} ${fr ? 'corrigé(s)' : 'fixed'}, ${failed.length} ${fr ? 'sans solution' : 'not solved'}${later.length ? `, ${later.length} ${fr ? 'non atteints (relancez)' : 'not reached (run again)'}` : ''}.`,
      ...fixed.map(line),
      last.length ? (fr ? `⚠ ${last.length} correction(s) en dernier recours (approche ou largeur des lettres) : dites-le à l’utilisateur, avec les pages.` : `⚠ ${last.length} fixed as a last resort (tracking or glyph width): tell the user, with the pages.`) : '',
      failed.length ? (fr ? 'Sans solution, à proposer à l’utilisateur (reformuler un mot, élargir le bloc, changer la coupure) :' : 'Not solved, to put to the user (reword, widen the frame, change the break):') : '',
      ...failed.map(line),
      headingsLeft.length ? (fr ? 'Titres laissés tels quels (souvent voulu, demandez à l’utilisateur) :' : 'Headings left as they are (often wanted, ask the user):') : '',
      ...headingsLeft.map((r) => `  p.${r.page} [${r.id}] ${kindName(r.kind, fr).split(' (')[0]}: «${r.text}»`),
    ].filter(Boolean);
    const result = respond(text.join('\n'), 'Fix Line Problems');
    if (wantImages) {
      // the pages again: what is left (problems in their colour), what was fixed (green, blue for the last resort)
      const left = problemMarks(await audit(args, { boxes: true }));
      // one mark per fix and page (a fix can run over two columns)
      const done = fixed.flatMap((r) => [...new Set((r.boxes || []).map((b) => b.pageId))].map((pageId) => ({ pageId, boxes: r.boxes.filter((b) => b.pageId === pageId).map((b) => b.box), lastResort: r.lastResort, whole: r.mark && r.mark.whole })));
      const beforeRows = problemMarks(rows);
      const ids = [...new Set([...done, ...left].map((m) => m.pageId))].slice(0, maxImagesOf(args));
      const pages = await renderPagesById(ids);
      for (const id of ids) {
        const pg = pages.get(id);
        if (!pg) continue;
        const before = beforeRows.filter((m) => m.pageId === id).length;
        const sheet = lineProblemsSheet({ img: pg.img, widthMm: pg.widthMm, page: pg.name, problems: left.filter((m) => m.pageId === id), fixed: done.filter((m) => m.pageId === id), before, fr });
        result.content.push(imageContent(sheet, pg.dir, `line-fixes-${pg.index + 1}.png`));
      }
    }
    return result;
  };

  // Word spaces of justified lines, measured: each space's advance (from its own position to the
  // next character's) against a normal space of the same font, size, tracking and width, read on
  // lines set at the desired spacing (last lines, ragged text: advance = normal × (desired word +
  // desired letter spacing) / 100); when none is found for a font, a scratch frame measures it
  const measureJs = (scope, maximum) => `
    var doc = __requireDoc();
    ${HELPERS_JS}
    var stories = ${scope.js}, onPages = ${jsJson(scope.pages)}, fixedMax = ${maximum === null ? 'null' : maximum};
    var samples = {}, fonts = {}, spaces = [], loose = [], settings = {};
    function inScope(pg) { if (!onPages) return true; for (var i = 0; i < onPages.length; i++) if (onPages[i] === pg.documentOffset) return true; return false; }
    function keyOf(p, size, tr, hs) { var f = ""; try { f = p.appliedFont.name; } catch (e) {} fonts[f] = p.appliedFont; return f + "|" + size + "|" + tr + "|" + hs; }
    for (var s = 0; s < stories.length; s++) {
      var ps = stories[s].paragraphs;
      for (var pi = 0; pi < ps.length; pi++) {
        var p = ps[pi], ju = __lbJustified(p), L = p.lines, n = L.length;
        var dws = p.desiredWordSpacing, dls = p.desiredLetterSpacing, mx = fixedMax === null ? p.maximumWordSpacing : fixedMax;
        for (var li = 0; li < n; li++) {
          var ln = L[li], tf = null;
          try { tf = ln.parentTextFrames[0]; } catch (e) {}
          if (!tf || !tf.parentPage) continue;
          var C = ln.characters.everyItem(), X, T, Z, TR, HS;
          try { X = C.horizontalOffset; T = C.contents; Z = C.pointSize; TR = C.tracking; HS = C.horizontalScale; } catch (e) { continue; }
          if (!(X instanceof Array)) continue;
          var sample = !ju || (li === n - 1 && !/FULLY/.test(String(p.justification))), pg = tf.parentPage, here = inScope(pg), lineSp = [];
          for (var k = 0; k < X.length - 1; k++) {
            if (T[k] !== " ") continue;
            var adv = X[k + 1] - X[k];
            if (!(adv > 0)) continue;
            var key = keyOf(p, Z[k], TR[k], HS[k]);
            if (sample) { if (!samples[key]) samples[key] = []; samples[key].push(adv * 100 / (dws + dls)); continue; }
            if (!here) continue;
            lineSp.push(spaces.length);
            spaces.push({ key: key, adv: adv, x: X[k], mx: mx, ml: Math.max(0, p.maximumLetterSpacing), pg: pg.id, y: ln.baseline - ln.ascent, h: ln.ascent + ln.descent });
          }
          if (!sample && here && lineSp.length) {
            loose.push({ first: lineSp[0], last: lineSp[lineSp.length - 1], page: pg.name, t: __lbClean(String(ln.contents)) });
            var sk = pg.id + "|" + Math.round(p.minimumWordSpacing) + "/" + Math.round(dws) + "/" + Math.round(p.maximumWordSpacing) + "|" + Math.round(p.minimumLetterSpacing) + "/" + Math.round(dls) + "/" + Math.round(p.maximumLetterSpacing) + "|" + Math.round(p.minimumGlyphScaling) + "/" + Math.round(p.desiredGlyphScaling) + "/" + Math.round(p.maximumGlyphScaling);
            settings[sk] = (settings[sk] || 0) + lineSp.length;
          }
        }
      }
    }
    // a normal space per font, size, tracking and width: the median of the samples, else a scratch frame
    var normal = {};
    function median(a) { a.sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; }
    function scratch(key) {
      var parts = key.split("|"), f = fonts[parts[0]], tf = null, w = 0;
      try {
        tf = doc.pages[0].textFrames.add({ geometricBounds: [0, -300, 40, -100] });
        tf.contents = "x x";
        var t = tf.parentStory.texts[0];
        try { t.appliedFont = f; } catch (e) {}
        t.pointSize = Number(parts[1]); t.tracking = Number(parts[2]); t.horizontalScale = Number(parts[3]);
        t.justification = Justification.LEFT_ALIGN; t.desiredWordSpacing = 100; t.desiredLetterSpacing = 0;
        var ch = tf.parentStory.characters;
        w = ch[2].horizontalOffset - ch[1].horizontalOffset;
      } catch (e) {}
      try { if (tf) tf.remove(); } catch (e) {}
      return w;
    }
    var out = [];
    for (var i = 0; i < spaces.length; i++) {
      var sp = spaces[i];
      if (normal[sp.key] === undefined) normal[sp.key] = samples[sp.key] ? median(samples[sp.key]) : scratch(sp.key);
      var nw = normal[sp.key], pct = nw > 0 ? sp.adv / nw * 100 : 0;
      out.push(["S", sp.pg, __lbR2(sp.x), __lbR2(sp.y), __lbR2(sp.adv), __lbR2(sp.h), Math.round(pct * 10) / 10, sp.mx, sp.ml].join("\\t"));
    }
    for (i = 0; i < loose.length; i++) out.push(["L", loose[i].first, loose[i].last, loose[i].page, loose[i].t].join("\\t"));
    for (var sk2 in settings) out.push(["J", sk2, settings[sk2]].join("\\t"));
    out.join("\\n");`;
  const lastMeasure = new Map();   // "<document>|<page id>" -> stats of the last measure
  handlers.measure_word_spacing = async (args) => {
    const fr = args.language === 'fr';
    const scope = await scopeOf(args);
    const maximum = has(args.maximum) ? jsNum(args.maximum, 'maximum') : null;
    if (maximum !== null && (maximum < 100 || maximum > 1000)) throw new Error('maximum: 100 to 1000 %');
    const raw = String(await run(measureJs(scope, maximum)));
    const spaces = [], loose = [], sets = new Map();
    for (const l of raw.split('\n')) {
      const f = l.split('\t');
      if (f[0] === 'S') { const pct = Number(f[6]), mx = Number(f[7]), ml = Number(f[8]) || 0; spaces.push({ pageId: Number(f[1]), box: { x: Number(f[2]), y: Number(f[3]), w: Number(f[4]), h: Number(f[5]) }, pct, max: mx, over: pct > mx + ml + 0.5 }); }
      else if (f[0] === 'L') loose.push({ first: Number(f[1]), last: Number(f[2]), page: f[3], text: f[4] });
      else if (f[0] === 'J') { const [pid, ws, ls, gs] = f[1].split('|'); const k = Number(pid); if (!sets.has(k) || sets.get(k).n < Number(f[2])) sets.set(k, { n: Number(f[2]), label: fr ? `mots ${ws}, lettres ${ls}, glyphes ${gs}` : `words ${ws}, letters ${ls}, glyphs ${gs}` }); }
    }
    const docName = String(await run('var doc = __requireDoc(); doc.name;'));
    const ids = [...new Set(spaces.map((s) => s.pageId))];
    const pageNames = new Map(parsePageLines(await run(PAGES_SCRIPT)).map((p) => [p.id, p.layout ? `${p.layout}:${p.name}` : p.name]));
    const perPage = ids.map((id) => {
      const sp = spaces.filter((s) => s.pageId === id), st = spacingStats(sp), prev = lastMeasure.get(`${docName}|${id}`) || null;
      return { id, name: pageNames.get(id) || String(id), sp, st, prev, limit: [...new Set(sp.map((s) => s.max))].join('/') };
    });
    if (args.format === 'json') {
      for (const p of perPage) lastMeasure.set(`${docName}|${p.id}`, p.st);
      return { content: [{ type: 'text', text: JSON.stringify({ pages: perPage.map((p) => ({ page: p.name, ...p.st, previous: p.prev, maximum: p.limit })) }) }] };
    }
    if (!spaces.length) return respond(fr ? 'Aucune ligne justifiée à mesurer dans cette sélection (les dernières lignes et le texte en drapeau gardent l’espacement souhaité).' : 'No justified line to measure in this scope (last lines and ragged text keep the desired spacing).', 'Word Spacing');
    const sign = (now, before) => (before === undefined || now === before ? '' : now < before ? ` (${fr ? 'avant' : 'was'} ${before}, ${fr ? 'mieux' : 'better'})` : ` (${fr ? 'avant' : 'was'} ${before}, ${fr ? 'moins bien' : 'worse'})`);
    const worst = loose.map((l) => ({ ...l, w: Math.max(...spaces.slice(l.first, l.last + 1).map((s) => s.pct)) })).filter((l) => spaces.slice(l.first, l.last + 1).some((s) => s.over)).sort((a, b) => b.w - a.w).slice(0, 8);
    const text = [
      ...perPage.map((p) => `${fr ? 'Page' : 'Page'} ${p.name}: ${p.st.over} ${fr ? 'espace(s) au-delà de' : 'space(s) past'} ${p.limit} %${sign(p.st.over, p.prev?.over)} ${fr ? 'sur' : 'of'} ${p.st.n}, ${fr ? 'moyenne' : 'average'} ${p.st.mean} %${sign(p.st.mean, p.prev?.mean)}, max ${p.st.max} %${sign(p.st.max, p.prev?.max)}`),
      worst.length ? (fr ? 'Lignes les plus lâches :' : 'Loosest lines:') : '',
      ...worst.map((l) => `  p.${l.page} ${Math.round(l.w)} % «${l.text}»`),
      fr ? 'Pour réduire : réglages de justification (set_justification, avec l’accord de l’utilisateur), césure, ou reformulation ; puis mesurez à nouveau.' : 'To reduce them: justification settings (set_justification, with the user\'s agreement), hyphenation, or rewording; then measure again.',
    ].filter(Boolean);
    const result = respond(text.join('\n'), 'Word Spacing');
    if (args.images !== false && maxImagesOf(args) > 0) {
      const draw = ids.slice(0, maxImagesOf(args));
      const pages = await renderPagesById(draw);
      for (const p of perPage.filter((x) => draw.includes(x.id))) {
        const pg = pages.get(p.id);
        if (!pg) continue;
        const { img } = spacingSheet({ img: pg.img, widthMm: pg.widthMm, page: pg.name, spaces: p.sp, limit: p.limit, prev: p.prev, fr, settings: sets.get(p.id)?.label || '' });
        result.content.push(imageContent(img, pg.dir, `word-spacing-${pg.index + 1}.png`));
      }
    }
    for (const p of perPage) lastMeasure.set(`${docName}|${p.id}`, p.st);
    return result;
  };

  const PROPS = [['wordSpacing', 'WordSpacing'], ['letterSpacing', 'LetterSpacing'], ['glyphScaling', 'GlyphScaling']];
  const readStylesJs = (names) => `
    var doc = __requireDoc(), names = ${jsJson(names || null)}, rows = [], local = {};
    var st = doc.allParagraphStyles;
    function want(s) { if (s.id === doc.paragraphStyles[0].id) return false; if (!names) return true; for (var i = 0; i < names.length; i++) if (names[i] === s.name) return true; return false; }
    // paragraphs whose values differ from their style's
    if (doc.stories.length) {
      var P = doc.stories.everyItem().paragraphs.everyItem();
      var keys = ${jsJson(PROPS.flatMap(([, k]) => ['minimum' + k, 'desired' + k, 'maximum' + k]))}, V = {}, S;
      try {
        S = P.appliedParagraphStyle;
        for (var k = 0; k < keys.length; k++) V[keys[k]] = P[keys[k]];
        if (!(S instanceof Array)) { S = [S]; for (k = 0; k < keys.length; k++) V[keys[k]] = [V[keys[k]]]; }
        for (var i = 0; i < S.length; i++) {
          var sid = S[i].id;
          for (k = 0; k < keys.length; k++) if (Math.abs(V[keys[k]][i] - S[i][keys[k]]) > 0.01) { local[sid] = (local[sid] || 0) + 1; break; }
        }
      } catch (e) {}
    }
    for (var i = 0; i < st.length; i++) {
      var s = st[i];
      if (!want(s)) continue;
      rows.push([s.name, String(s.justification), s.minimumWordSpacing, s.desiredWordSpacing, s.maximumWordSpacing, s.minimumLetterSpacing, s.desiredLetterSpacing, s.maximumLetterSpacing, s.minimumGlyphScaling, s.desiredGlyphScaling, s.maximumGlyphScaling, String(s.composer), local[s.id] || 0,
        s.hyphenation ? 1 : 0, s.hyphenateWordsLongerThan, s.hyphenateAfterFirst, s.hyphenateBeforeLast, s.hyphenateLadderLimit, s.hyphenationZone, s.hyphenWeight, s.hyphenateCapitalizedWords ? 1 : 0, s.hyphenateLastWord ? 1 : 0, s.hyphenateAcrossColumns ? 1 : 0].join("\\t"));
    }
    rows.join("\\n");`;
  const parseStyles = (out) => String(out).split('\n').map((l) => l.split('\t')).filter((f) => f.length >= 13).map((f) => ({
    name: f[0], justified: /JUSTIFIED/.test(f[1]), wordSpacing: f.slice(2, 5).map(Number), letterSpacing: f.slice(5, 8).map(Number), glyphScaling: f.slice(8, 11).map(Number),
    composer: /Single/i.test(f[11]) ? 'single' : 'paragraph', overrides: Number(f[12]),
    hyph: f.length >= 23 ? (f[13] === '1' ? { on: true, wordsLongerThan: Number(f[14]), afterFirst: Number(f[15]), beforeLast: Number(f[16]), ladderLimit: Number(f[17]), zoneMm: Math.round(Number(f[18]) * 10) / 10, weight: Number(f[19]), capitalized: f[20] === '1', lastWord: f[21] === '1', acrossColumns: f[22] === '1' } : { on: false }) : null,
  }));
  const hyphShort = (h) => (!h ? '' : !h.on ? ' · no hyphenation' : ` · hyphenation ${h.wordsLongerThan}/${h.afterFirst}/${h.beforeLast}, ${h.ladderLimit} in a row, zone ${h.zoneMm} mm, slider ${h.weight}/10, capitals ${h.capitalized ? 'yes' : 'no'}, last word ${h.lastWord ? 'yes' : 'no'}, across columns ${h.acrossColumns ? 'yes' : 'no'}`);
  const r2 = (v) => Math.round(v * 100) / 100;
  const styleLine = (s) => `  ${s.name}${s.justified ? ' (justified)' : ''}: word ${s.wordSpacing.map(r2).join('/')} · letter ${s.letterSpacing.map(r2).join('/')} · glyph ${s.glyphScaling.map(r2).join('/')} · ${s.composer === 'single' ? 'single-line' : 'paragraph'} composer${hyphShort(s.hyph)}${s.overrides ? ` · ${s.overrides} paragraph(s) with their own values` : ''}`;

  handlers.get_justification = async (args) => {
    const styles = parseStyles(await run(readStylesJs(args.styles)));
    if (args.styles && !styles.length) throw new Error(`No paragraph style named ${args.styles.join(', ')} (list_styles gives the names)`);
    const same = (s) => PROPS.every(([k]) => s[k].every((v, i) => Math.abs(v - DEFAULT_JUSTIFICATION[k][i]) < 0.01));
    const text = [
      'Justification of the paragraph styles (minimum/desired/maximum %):',
      ...styles.map(styleLine),
      `House default to propose: ${formatJustification(DEFAULT_JUSTIFICATION)}. ${styles.every(same) ? 'Every style already uses it.' : `${styles.filter((s) => !same(s)).length} style(s) differ: ask the user to confirm, then set_justification.`}`,
      `Hyphenation: the house recommends none (hyphenation: "off"). When the user wants it, propose ${formatHyphenation({ on: true, ...RECOMMENDED_HYPHENATION })} (InDesign's own: ${formatHyphenation({ on: true, ...INDESIGN_HYPHENATION })}).${styles.some((s) => s.hyph && s.hyph.on) ? ` ${styles.filter((s) => s.hyph && s.hyph.on).length} style(s) hyphenate now.` : ''}`,
    ];
    return respond(text.join('\n'), 'Justification');
  };

  handlers.set_justification = async (args) => {
    const given = checkJustification(args);
    const values = { ...DEFAULT_JUSTIFICATION, ...given };
    // hyphenation alone leaves the justification values as they are
    const hyph = has(args.hyphenationValues) ? checkHyphenation(args.hyphenationValues) : has(args.hyphenation) ? checkHyphenation(args.hyphenation) : null;
    const setJ = !hyph || Object.keys(given).length > 0 || has(args.composer);
    if (has(args.composer) && !['paragraph', 'single'].includes(args.composer)) throw new Error('composer: paragraph or single');
    const before = parseStyles(await run(readStylesJs(args.styles)));
    if (args.styles && !before.length) throw new Error(`No paragraph style named ${args.styles.join(', ')} (list_styles gives the names)`);
    const out = String(await run(`
      var doc = __requireDoc(), names = ${jsJson(args.styles || null)}, v = ${jsJson(values)}, setJ = ${setJ ? 'true' : 'false'}, H = ${jsJson(hyph)}, composer = ${jsStr(args.composer || '')}, clear = ${args.clearOverrides ? 'true' : 'false'}, n = 0, cleared = 0, ids = {};
      var st = doc.allParagraphStyles;
      function want(s) { if (s.id === doc.paragraphStyles[0].id) return false; if (!names) return true; for (var i = 0; i < names.length; i++) if (names[i] === s.name) return true; return false; }
      function hy(o) {
        if (!H) return;
        o.hyphenation = H.on;
        if (!H.on) return;
        o.hyphenateWordsLongerThan = H.wordsLongerThan; o.hyphenateAfterFirst = H.afterFirst; o.hyphenateBeforeLast = H.beforeLast;
        o.hyphenateLadderLimit = H.ladderLimit; o.hyphenationZone = H.zoneMm + "mm"; o.hyphenWeight = H.weight;
        o.hyphenateCapitalizedWords = H.capitalized; o.hyphenateLastWord = H.lastWord; o.hyphenateAcrossColumns = H.acrossColumns;
      }
      function put(o) {
        hy(o);
        if (!setJ) return;
        o.minimumWordSpacing = v.wordSpacing[0]; o.maximumWordSpacing = v.wordSpacing[2]; o.desiredWordSpacing = v.wordSpacing[1];
        o.minimumLetterSpacing = v.letterSpacing[0]; o.maximumLetterSpacing = v.letterSpacing[2]; o.desiredLetterSpacing = v.letterSpacing[1];
        o.minimumGlyphScaling = v.glyphScaling[0]; o.maximumGlyphScaling = v.glyphScaling[2]; o.desiredGlyphScaling = v.glyphScaling[1];
        if (composer) o.composer = composer === "single" ? "$ID/HL Single" : "$ID/HL Composer";
      }
      for (var i = 0; i < st.length; i++) if (want(st[i])) { put(st[i]); ids[st[i].id] = 1; n++; }
      if (clear) for (var s = 0; s < doc.stories.length; s++) {
        var ps = doc.stories[s].paragraphs;
        for (var p = 0; p < ps.length; p++) {
          var q = ps[p];
          if (!ids[q.appliedParagraphStyle.id]) continue;
          if ((H && q.hyphenation !== H.on) || q.minimumWordSpacing !== v.wordSpacing[0] || q.desiredWordSpacing !== v.wordSpacing[1] || q.maximumWordSpacing !== v.wordSpacing[2] || q.minimumLetterSpacing !== v.letterSpacing[0] || q.desiredLetterSpacing !== v.letterSpacing[1] || q.maximumLetterSpacing !== v.letterSpacing[2] || q.minimumGlyphScaling !== v.glyphScaling[0] || q.desiredGlyphScaling !== v.glyphScaling[1] || q.maximumGlyphScaling !== v.glyphScaling[2]) { put(q); cleared++; }
        }
      }
      n + "\\t" + cleared;
    `));
    const [n, cleared] = out.split('\t').map(Number);
    const after = parseStyles(await run(readStylesJs(args.styles)));
    const text = [
      setJ ? `Justification set on ${n} paragraph style(s): ${formatJustification(values)}${args.composer ? `, ${args.composer === 'single' ? 'single-line' : 'paragraph'} composer` : ''}.` : '',
      hyph ? `${setJ ? 'And' : `On ${n} paragraph style(s):`} ${formatHyphenation(hyph)}.` : '',
      'Before:', ...before.map(styleLine),
      'After:', ...after.map(styleLine),
      args.clearOverrides ? `${cleared} paragraph(s) with their own values now follow the new ones.` : (after.some((s) => s.overrides) ? 'Some paragraphs keep their own values: clearOverrides: true makes them follow (ask the user).' : ''),
      'The text reflows: run find_line_problems on the pages that matter, then review_compare.',
    ].filter(Boolean);
    return respond(text.join('\n'), 'Set Justification');
  };

  // After a block of text is placed (create_text_frame, edit_text_frame, insert_markdown_text): the
  // same fix on that story, summed up in one line for the tool's result
  const autoFix = async (frameId) => {
    try {
      const { results, headingsLeft, rows } = await runFix({ frameId });
      const fixed = results.filter((r) => r.status === 'fixed'), failed = results.filter((r) => r.status === 'failed');
      const spaces = rows.frSpaces ? ` ${frSpacesLine(rows.frSpaces, false)}` : '';
      if (!fixed.length && !failed.length && !headingsLeft.length) return `Line breaks checked: no orphan, widow, short last line or weak break.${spaces}`;
      const cats = {};
      const cat = (how) => (/tracking|glyph/.test(how) ? 'tracking or glyph width' : /no-break/.test(how) ? 'no-break spaces' : /keep/.test(how) ? 'keep options' : /hyphen/.test(how) ? 'hyphenation' : how.replace(/ (on|after|before) .*/, ''));
      for (const r of fixed) { const c = cat(r.how); cats[c] = (cats[c] || 0) + 1; }
      const last = fixed.filter((r) => r.lastResort);
      return [
        `Line breaks fixed automatically: ${fixed.length}${fixed.length ? ` (${Object.entries(cats).map(([c, n]) => `${c} ${n}`).join(', ')})` : ''}`,
        last.length ? `⚠ ${last.length} by tracking or glyph width, the last resort: tell the user (${last.map((r) => `p.${r.page} ${r.how}`).join('; ')})` : '',
        failed.length ? `${failed.length} left (find_line_problems lists them)` : '',
        headingsLeft.length ? `${headingsLeft.length} in headings left as they are: ask the user` : '',
      ].filter(Boolean).join('; ') + `. fixLines: false places text without this pass.${spaces}`;
    } catch (e) {
      return `Line breaks: the automatic check did not run (${e.message}).`;
    }
  };

  return { definitions, handlers, autoFix };
}

// The automatic line pass for other modules (text-tools.js)
export const createLineFixer = (ctx) => createCompositionTools(ctx).autoFix;

// Placed text worth the pass: fixLines true, or (unless false) 300 characters or 3 paragraphs and more
export function wantsLineFix(args, text) {
  if (args.fixLines === false) return false;
  if (args.fixLines === true) return true;
  const t = String(text || '');
  return t.length >= 300 || t.split(/\n+/).filter((l) => l.trim()).length >= 3;
}
