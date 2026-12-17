// Paragraph composition: the line problems a typesetter fixes by hand (a word alone on the last
// line, a line alone at the top or bottom of a column, a word hyphenated across columns, stacks
// of hyphens) and the justification settings of the document.
//
// LINE_CHECK_JS is ES3 source run inside InDesign (tools/composition-tools.js) and evaluated in
// Node by the offline tests (lineProblems below): one classifier for both. A paragraph is read as
// its lines: { t: contents, f: text frame id (0 = overset), b: baseline }.
//
// Words, in this server: an orphan is the first line of a paragraph left alone at the bottom of a
// column (French "orpheline"), a widow its last line alone at the top of the next one ("veuve"),
// a short last line a last line of one word or fewer than minChars characters (often called an
// orphan word, "mot orphelin"), a weak break a line that ends where the words hold together
// (a determiner before its noun, a title before a name, a number before its unit, a fixed group).

export const LINE_CHECK_JS = String.raw`
function __lbIsLetter(c) { return /[A-Za-z0-9À-ɏЀ-ӿ]/.test(c); }
// a line that ends inside a word continued on the next line: hyphenation (or a compound split at its hyphen)
function __lbEndsInWord(a, b) {
  a = String(a).replace(/[­\-‐‑]$/, "x");
  b = String(b);
  return a.length > 0 && b.length > 0 && __lbIsLetter(a.charAt(a.length - 1)) && __lbIsLetter(b.charAt(0));
}
// Weak breaks: a line that ends on a word that leans on the next one (an article or determiner,
// a possessive, « à », « de », « en », a title, a number before its unit or noun), inside a fixed
// group of words, or between a first name and a name. Prepositions of three letters and more and
// conjunctions (« pour », « sur », « et », "with", "and") end a line well: they are left out.
// Lists per language ("" = both).
var __lbWeakWords = {
  fr: "le la les un une des du de au aux à en ce cet cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs quel quelle quels quelles chaque ne se y M. MM. Mme Mmes Mlle Mlles Dr Pr Me Mgr Saint Sainte St Ste n° N° p. pp. art. fig. chap. vol. §",
  en: "a an the my your his her its our their this that these those each every no Mr. Mrs. Ms. Dr. St. Mt. No. p. pp. fig. vol. ch. §"
};
var __lbGroups = {
  fr: ["pomme de terre", "pommes de terre", "chemin de fer", "mise en page", "mises en page", "mise en forme", "salle de bains", "salle à manger", "pied de page", "bas de page", "point de vue", "fond perdu", "fonds perdus", "tout à fait", "à peu près", "bien sûr", "au fur et à mesure", "chef de projet", "chefs de projet", "hôtel de ville", "mot de passe", "film plastique", "en tout cas", "par exemple", "c’est-à-dire"],
  en: ["New York", "per cent", "as well as", "such as", "of course", "at least", "in order to", "United States", "United Kingdom"]
};
var __lbMaps = {};
function __lbWeakMap(lang) {
  var key = lang || "all";
  if (__lbMaps[key]) return __lbMaps[key];
  var m = {}, src = lang ? __lbWeakWords[lang] || "" : __lbWeakWords.fr + " " + __lbWeakWords.en, w = src.split(" ");
  for (var i = 0; i < w.length; i++) m[w[i]] = 1;
  return (__lbMaps[key] = m);
}
function __lbWeakBreak(a, b, lang) {
  a = String(a); b = String(b);
  if (/\n$/.test(a) || !/[ \u2009]$/.test(a)) return "";
  var A = a.replace(/[ \u2009]+$/, "").split(/[ \u00A0\u2009]+/), B = b.replace(/^[ ]+/, "").split(/[ \u00A0\u2009\r]+/);
  var w = A[A.length - 1].replace(/^[«“"(\[]+/, ""), nx = B[0];
  if (!w || !nx) return "";
  var map = __lbWeakMap(lang);
  if (map[w] || map[w.toLowerCase()]) return "word";
  if (/[.!?…:;,»”)\]]$/.test(w)) return "";
  if (/^\d{1,4}([.,]\d+)?$/.test(w) && /^[A-Za-z\u00C0-\u024F€$£%°]/.test(nx)) return "number";
  var G = lang ? __lbGroups[lang] || [] : __lbGroups.fr.concat(__lbGroups.en);
  for (var g = 0; g < G.length; g++) {
    var gw = G[g].toLowerCase().split(" "), m = gw.length;
    for (var s = 1; s < m; s++) {
      if (A.length < s || B.length < m - s) continue;
      var ok = true, j;
      for (j = 0; j < s && ok; j++) if (A[A.length - s + j].toLowerCase() !== gw[j]) ok = false;
      for (j = s; j < m && ok; j++) if (B[j - s].toLowerCase().replace(/[,.;:!?…»)]+$/, "") !== gw[j]) ok = false;
      if (ok) return "group";
    }
  }
  if (A.length >= 2 && /^[A-Z\u00C0-\u00DD][a-z\u00E0-\u00FF]+$/.test(w) && /^[A-Z\u00C0-\u00DD][a-z\u00E0-\u00FF]+[,.;:]?$/.test(nx) && !/[.!?:…»]$/.test(A[A.length - 2])) return "name";
  return "";
}
function __lbProblems(L, o) {
  var out = [], n = L.length, i;
  if (n < 2) return out;
  for (i = 0; i < n - 1; i++) {
    if (!L[i].f || !L[i + 1].f) continue;
    if (!(L[i + 1].f != L[i].f || L[i + 1].b < L[i].b - 0.01)) continue;
    if (i === 0) out.push({ k: "orphan", l: 0 });
    else if (i === n - 2) out.push({ k: "widow", l: n - 1 });
    if (__lbEndsInWord(L[i].t, L[i + 1].t)) out.push({ k: "split_word", l: i });
  }
  if (L[n - 1].f && !/\n$/.test(String(L[n - 2].t))) {
    var last = String(L[n - 1].t).replace(/[\r\n\s        ]+$/, "").replace(/^\s+/, "");
    var words = last.split(/[     ]+/).length;
    if (last.length && (words < 2 || last.length < o.minChars)) out.push({ k: "short_last_line", l: n - 1, t: last });
  }
  if (o.weak !== false) for (i = 0; i < n - 1; i++) {
    if (!L[i].f) continue;
    var why = __lbWeakBreak(L[i].t, L[i + 1].t, o.lang || "");
    if (why) out.push({ k: "weak_break", l: i, why: why });
  }
  var start = -1, run = 0;
  for (i = 0; i <= n - 1; i++) {
    var hy = i < n - 1 && L[i].f && __lbEndsInWord(L[i].t, L[i + 1].t);
    if (hy) { if (!run) start = i; run++; }
    else { if (run >= o.ladder) out.push({ k: "hyphen_ladder", l: start, n: run }); run = 0; }
  }
  return out;
}
`;

export const LINE_KINDS = ['short_last_line', 'widow', 'orphan', 'split_word', 'hyphen_ladder', 'weak_break'];
export const LINE_DEFAULTS = { minChars: 8, ladder: 3 };

// The same classifier in Node, for tests and offline checks
export function lineProblems(lines, opts = {}) {
  // eslint-disable-next-line no-new-func
  const f = new Function(`${LINE_CHECK_JS}; return __lbProblems;`)();
  return f(lines, { ...LINE_DEFAULTS, ...opts });
}

// Justification (Paragraph > Justification): word spacing, letter spacing and glyph scaling,
// each [minimum, desired, maximum] in %. The house default the agent proposes to the user.
export const DEFAULT_JUSTIFICATION = { wordSpacing: [100, 100, 133], letterSpacing: [-2, 0, 2], glyphScaling: [98, 100, 102] };
export const INDESIGN_JUSTIFICATION = { wordSpacing: [80, 100, 133], letterSpacing: [0, 0, 0], glyphScaling: [100, 100, 100] };
const LIMITS = { wordSpacing: [0, 1000], letterSpacing: [-100, 500], glyphScaling: [50, 200] };

// Checked values: each a triple of numbers in InDesign's range with minimum <= desired <= maximum
export function checkJustification(values) {
  const out = {};
  for (const key of Object.keys(LIMITS)) {
    const v = values[key];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.length !== 3 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new Error(`${key}: [minimum, desired, maximum] in %, e.g. ${JSON.stringify(DEFAULT_JUSTIFICATION[key])}`);
    const [lo, hi] = LIMITS[key];
    if (v.some((x) => x < lo || x > hi)) throw new Error(`${key}: values between ${lo} and ${hi} %`);
    if (!(v[0] <= v[1] && v[1] <= v[2])) throw new Error(`${key}: minimum <= desired <= maximum (got ${v.join(' / ')})`);
    out[key] = v;
  }
  return out;
}

export const formatJustification = (j) => `word spacing ${j.wordSpacing.join(' / ')} %, letter spacing ${j.letterSpacing.join(' / ')} %, glyph scaling ${j.glyphScaling.join(' / ')} %`;

// Hyphenation (Paragraph > Hyphenation). The house recommendation is no hyphenation; when the user
// wants it, RECOMMENDED_HYPHENATION (fewer, longer-word hyphens) rather than InDesign's default.
// weight: the "Better spacing — Fewer hyphens" slider, 0 to 10; zoneMm: the hyphenation zone.
export const RECOMMENDED_HYPHENATION = { wordsLongerThan: 7, afterFirst: 2, beforeLast: 2, ladderLimit: 3, zoneMm: 12.7, weight: 7, capitalized: false, lastWord: false, acrossColumns: true };
export const INDESIGN_HYPHENATION = { wordsLongerThan: 5, afterFirst: 2, beforeLast: 2, ladderLimit: 3, zoneMm: 12.7, weight: 5, capitalized: true, lastWord: true, acrossColumns: true };
const HYPH_LIMITS = { wordsLongerThan: [3, 25], afterFirst: [1, 15], beforeLast: [1, 15], ladderLimit: [0, 25], zoneMm: [0, 100], weight: [0, 10] };
const HYPH_FLAGS = ['capitalized', 'lastWord', 'acrossColumns'];

// false = off; true or "recommended" = the recommended values; "indesign" = InDesign's default;
// an object = the recommended values with these changed. Returns { on: false } or { on: true, ...values }
export function checkHyphenation(h) {
  if (h === false || h === 'off' || h === 'false') return { on: false };
  if (h === true || h === 'recommended' || h === 'true') return { on: true, ...RECOMMENDED_HYPHENATION };
  if (h === 'indesign') return { on: true, ...INDESIGN_HYPHENATION };
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw new Error('hyphenation: false, true ("recommended"), "indesign", or { wordsLongerThan, afterFirst, beforeLast, ladderLimit, zoneMm, weight, capitalized, lastWord, acrossColumns }');
  const out = { on: true, ...RECOMMENDED_HYPHENATION };
  for (const [k, v] of Object.entries(h)) {
    if (HYPH_LIMITS[k]) {
      const [lo, hi] = HYPH_LIMITS[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`hyphenation.${k}: a number from ${lo} to ${hi}`);
      out[k] = v;
    } else if (HYPH_FLAGS.includes(k)) {
      if (typeof v !== 'boolean') throw new Error(`hyphenation.${k}: true or false`);
      out[k] = v;
    } else throw new Error(`hyphenation.${k}: unknown (${[...Object.keys(HYPH_LIMITS), ...HYPH_FLAGS].join(', ')})`);
  }
  return out;
}

export const formatHyphenation = (h) => (!h.on ? 'no hyphenation' : `hyphenation: words of ${h.wordsLongerThan}+ letters, ${h.afterFirst} after first / ${h.beforeLast} before last, ${h.ladderLimit} in a row at most, zone ${h.zoneMm} mm, slider ${h.weight}/10 toward fewer hyphens, capitalised words ${h.capitalized ? 'yes' : 'no'}, last word ${h.lastWord ? 'yes' : 'no'}, across columns ${h.acrossColumns ? 'yes' : 'no'}`);
