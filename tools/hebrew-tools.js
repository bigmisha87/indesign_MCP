// Hebrew and right-to-left text: the layer none of the source servers had as a whole.
//
//   setup_hebrew_document  document defaults, [Basic Paragraph] (and optionally every paragraph
//                          style), page binding: new text frames come out right-to-left
//   set_rtl                right-to-left on chosen frames / paragraph styles / the whole document,
//                          optionally only on paragraphs that contain Hebrew
//   check_hebrew           read-only audit: every Hebrew paragraph that is not RTL, not on the
//                          World-Ready composer, not in Hebrew, aligned to the left, or set in a
//                          serif font
//
// A hook fixes Hebrew paragraphs automatically after the text tools write Hebrew, as part of the
// tool's own undo step (INDESIGN_AUTO_RTL=0 turns it off). Property names were checked live against InDesign 2027:
// composer "$ID/HL Composer Optyca" = Adobe World-Ready Paragraph Composer, language "Hebrew".

import { withPreviousStep } from '../lib/undo-context.js';

export const HEBREW_RE = /[֐-׿יִ-ﭏ]/;

const COMPOSERS = {
  paragraph: '$ID/HL Composer Optyca',          // Adobe World-Ready Paragraph Composer
  single_line: '$ID/HL Single Optyca',          // Adobe World-Ready Single-line Composer
};
const ALIGN = {
  right: 'RIGHT_ALIGN',
  justify: 'RIGHT_JUSTIFIED',                   // justified, last line on the right
  justify_all: 'FULLY_JUSTIFIED',
  center: 'CENTER_ALIGN',
  left: 'LEFT_ALIGN',
  keep: null,
};
const DIGITS = { default: 'DEFAULT_DIGITS', arabic: 'ARABIC_DIGITS', hindi: 'HINDI_DIGITS' };

// Fonts that read as serif, slab or serifed mono. Hebrew pages use sans only (the user's rule).
export const SERIF_FONT_RE = /serif(?!.*sans)|times|garamond|georgia|baskerville|caslon|minion|palatino|bodoni|didot|frank\s?ruhl|david|narkis|hadassah|miriam\s?mono|courier|plex\s?mono|slab|rockwell|cambria|book\s?antiqua|century|bookman|keter|shofar|taamey/i;
const isSansHint = (name) => /sans/i.test(name);

// ES3, runs inside InDesign: right-to-left on one paragraph (or any text object with these props)
const RTL_FN = `
function __rtl(p, o) {
  p.paragraphDirection = ParagraphDirectionOptions.RIGHT_TO_LEFT_DIRECTION;
  try { p.composer = o.composer; } catch (e) {}
  if (o.language) { try { p.appliedLanguage = o.language; } catch (e) {} }
  if (o.align) {
    var cur = String(p.justification);
    var leftish = (p.justification === Justification.LEFT_ALIGN || p.justification === Justification.LEFT_JUSTIFIED);
    if (o.forceAlign || leftish) p.justification = Justification[o.align];
  }
  if (o.digits) { try { p.digitsType = DigitsTypeOptions[o.digits]; } catch (e) {} }
  // Hebrew is not hyphenated: a word split with a hyphen reads as a mistake
  if (o.language === "Hebrew") { try { p.hyphenation = false; } catch (e) {} }
  try { p.characterDirection = CharacterDirectionOptions.DEFAULT_DIRECTION; } catch (e) {}
}
function __hasHebrew(s) { return /[\\u0590-\\u05FF\\uFB1D-\\uFB4F]/.test(s); }
function __storyRtl(story) { try { story.storyPreferences.storyDirection = StoryDirectionOptions.RIGHT_TO_LEFT_DIRECTION; } catch (e) {} }
`;

export function createHebrewTools(ctx) {
  const opts = (a) => ({
    composer: COMPOSERS[a.composer || 'paragraph'],
    language: a.language === undefined ? 'Hebrew' : a.language || null,
    align: ALIGN[a.alignment || 'right'],
    forceAlign: a.alignment !== undefined && a.alignment !== 'keep',
    digits: a.digits ? DIGITS[a.digits] : null,
  });

  const definitions = [
    {
      name: 'setup_hebrew_document',
      modifies: true,
      description: 'Make the active document a Hebrew (right-to-left) document: text defaults and [Basic Paragraph] become right-to-left, World-Ready Paragraph Composer, language Hebrew, aligned right; page binding right-to-left (the book opens from the right). New text frames then come out right-to-left by themselves. Run it once, right after create_document, for any Hebrew layout. Use set_rtl for text that already exists.',
      inputSchema: {
        type: 'object',
        properties: {
          allParagraphStyles: { type: 'boolean', description: 'Also make every existing paragraph style right-to-left', default: true },
          existingText: { type: 'boolean', description: 'Also make every paragraph that contains Hebrew right-to-left', default: true },
          bindingRightToLeft: { type: 'boolean', description: 'Page binding right-to-left (Hebrew books and magazines)', default: true },
          alignment: { type: 'string', enum: Object.keys(ALIGN), description: 'Default alignment for body text', default: 'right' },
          composer: { type: 'string', enum: Object.keys(COMPOSERS), description: 'World-Ready composer: paragraph (best) or single_line', default: 'paragraph' },
        },
      },
    },
    {
      name: 'set_rtl',
      modifies: true,
      description: 'Set text right-to-left for Hebrew: paragraph direction RTL, World-Ready Paragraph Composer, language Hebrew, story direction RTL, and right alignment where the text was aligned left (alignment forces one). Target frames (frameIds: the whole story of each), paragraph styles (styleNames), or the whole document (allStories). onlyHebrew leaves paragraphs without Hebrew letters as they are (mixed Hebrew / English documents).',
      inputSchema: {
        type: 'object',
        properties: {
          frameIds: { type: 'array', items: { type: 'number' }, description: 'Text frame ids: every paragraph of their stories' },
          styleNames: { type: 'array', items: { type: 'string' }, description: 'Paragraph style names to make right-to-left' },
          allStories: { type: 'boolean', description: 'Every story in the document', default: false },
          onlyHebrew: { type: 'boolean', description: 'Only paragraphs that contain Hebrew letters', default: true },
          alignment: { type: 'string', enum: Object.keys(ALIGN), description: 'right / justify (last line right) / justify_all / center / left / keep. Omitted: left-aligned paragraphs become right-aligned, others stay' },
          composer: { type: 'string', enum: Object.keys(COMPOSERS), default: 'paragraph' },
          language: { type: 'string', description: 'Dictionary language for spelling and hyphenation', default: 'Hebrew' },
          digits: { type: 'string', enum: Object.keys(DIGITS), description: 'Digit shapes (Hebrew uses default / arabic = 0-9)' },
        },
      },
    },
    {
      name: 'check_hebrew',
      modifies: false,
      description: 'Audit the Hebrew text of the active document (read-only). Lists every paragraph with Hebrew letters that is not right-to-left, not on a World-Ready composer, not in the Hebrew language, aligned to the left, or set in a serif font (Hebrew pages use sans-serif fonts only), with frame id, page and the first words. Fix with set_rtl (and apply a sans font). Run before export.',
      inputSchema: {
        type: 'object',
        properties: {
          maxItems: { type: 'number', description: 'Most problems listed', default: 40 },
        },
      },
    },
  ];

  const handlers = {
    async setup_hebrew_document(a) {
      const o = opts({ ...a, alignment: a.alignment || 'right' });
      o.forceAlign = true;
      const script = `${RTL_FN}
var doc = app.activeDocument, o = ${ctx.jsJson(o)}, n = { styles: 0, paras: 0, stories: 0 };
__rtl(doc.textDefaults, o);
__rtl(doc.paragraphStyles.itemByName("$ID/NormalParagraphStyle"), o); n.styles++;
${a.allParagraphStyles === false ? '' : `var ps = doc.allParagraphStyles;
for (var i = 0; i < ps.length; i++) { try { if (ps[i].name.charAt(0) !== "[") { __rtl(ps[i], o); n.styles++; } } catch (e) {} }`}
${a.existingText === false ? '' : `for (var s = 0; s < doc.stories.length; s++) {
  var st = doc.stories[s], any = false;
  for (var p = 0; p < st.paragraphs.length; p++) { var para = st.paragraphs[p]; if (__hasHebrew(para.contents)) { __rtl(para, o); n.paras++; any = true; } }
  if (any) { __storyRtl(st); n.stories++; }
}`}
${a.bindingRightToLeft === false ? '' : 'try { doc.documentPreferences.pageBinding = PageBindingOptions.RIGHT_TO_LEFT; } catch (e) {}'}
"styles " + n.styles + ", Hebrew paragraphs " + n.paras + " in " + n.stories + " stories" + (${a.bindingRightToLeft === false ? 'false' : 'true'} ? ", binding right-to-left" : "")`;
      return ctx.respond(`Hebrew document ready (right-to-left, World-Ready composer, language Hebrew): ${await ctx.run(script)}`, 'Setup Hebrew Document');
    },

    async set_rtl(a) {
      const ids = (a.frameIds || []).map((v) => ctx.jsNum(v, 'frameIds'));
      const styles = a.styleNames || [];
      if (!ids.length && !styles.length && !a.allStories) throw new Error('Give frameIds, styleNames or allStories: true');
      const o = opts(a);
      const only = a.onlyHebrew !== false;
      const script = `${RTL_FN}
var doc = app.activeDocument, o = ${ctx.jsJson(o)}, only = ${only}, n = { paras: 0, styles: 0, stories: 0 }, missing = [];
function __doStory(st) {
  var any = false;
  for (var p = 0; p < st.paragraphs.length; p++) { var para = st.paragraphs[p]; if (!only || __hasHebrew(para.contents)) { __rtl(para, o); n.paras++; any = true; } }
  if (any || !only) { __storyRtl(st); n.stories++; }
}
var ids = ${ctx.jsJson(ids)}, seen = {};
for (var i = 0; i < ids.length; i++) {
  var it = doc.pageItems.itemByID(ids[i]);
  if (!it.isValid || it.constructor.name !== "TextFrame") { missing.push(ids[i]); continue; }
  var st = it.parentStory; if (seen[st.id]) continue; seen[st.id] = true; __doStory(st);
}
var names = ${ctx.jsJson(styles)};
for (var k = 0; k < names.length; k++) {
  var ps = null, all = doc.allParagraphStyles;
  for (var j = 0; j < all.length; j++) if (all[j].name === names[k]) { ps = all[j]; break; }
  if (!ps) { missing.push("style " + names[k]); continue; }
  __rtl(ps, o); n.styles++;
}
${a.allStories ? 'for (var s = 0; s < doc.stories.length; s++) __doStory(doc.stories[s]);' : ''}
if (missing.length && !n.paras && !n.styles) throw new Error("Not found: " + missing.join(", "));
"paragraphs " + n.paras + ", stories " + n.stories + ", styles " + n.styles + (missing.length ? "; not found: " + missing.join(", ") : "")`;
      return ctx.respond(`Right-to-left set: ${await ctx.run(script)}`, 'Set RTL');
    },

    async check_hebrew(a) {
      const max = a.maxItems === undefined ? 40 : ctx.jsNum(a.maxItems, 'maxItems');
      const script = `
var doc = app.activeDocument, out = [], total = 0, hebParas = 0, fonts = {};
function __hasHebrew(s) { return /[\\u0590-\\u05FF\\uFB1D-\\uFB4F]/.test(s); }
for (var s = 0; s < doc.stories.length; s++) {
  var st = doc.stories[s], frame = st.textContainers.length ? st.textContainers[0] : null;
  for (var p = 0; p < st.paragraphs.length; p++) {
    var para = st.paragraphs[p], txt = para.contents;
    if (!__hasHebrew(txt)) continue;
    hebParas++;
    var issues = [];
    if (para.paragraphDirection !== ParagraphDirectionOptions.RIGHT_TO_LEFT_DIRECTION) issues.push("not RTL");
    if (!/Optyca/.test(String(para.composer)) && !/World-Ready/.test(String(para.composer))) issues.push("composer " + para.composer);
    try { if (!/hebrew/i.test(para.appliedLanguage.name)) issues.push("language " + para.appliedLanguage.name); } catch (e) {}
    if (para.justification === Justification.LEFT_ALIGN || para.justification === Justification.LEFT_JUSTIFIED) issues.push("aligned left");
    var fn = ""; try { fn = para.appliedFont.name.replace(/\\t/g, " "); } catch (e) {}
    fonts[fn] = (fonts[fn] || 0) + 1;
    out.push({ issues: issues, font: fn, frameId: frame ? frame.id : null, page: (frame && frame.parentPage) ? frame.parentPage.name : "-", text: String(txt).substr(0, 40) });
  }
}
var fl = []; for (var f in fonts) fl.push(f + "\\u0001" + fonts[f]);
var lines = [];
for (var i = 0; i < out.length; i++) {
  var r = out[i];
  lines.push(r.issues.join(", ") + "\\u0002" + r.font + "\\u0002" + r.frameId + "\\u0002" + r.page + "\\u0002" + r.text);
}
hebParas + "\\u0003" + fl.join("\\u0004") + "\\u0003" + lines.join("\\u0004")`;
      const raw = await ctx.run(script);
      const [countStr, fontStr, lineStr] = raw.split('\u0003');
      const fonts = fontStr ? fontStr.split('\u0004').map((x) => { const [name, n] = x.split('\u0001'); return { name, n: Number(n) }; }) : [];
      const serif = fonts.filter((f) => f.name && SERIF_FONT_RE.test(f.name) && !isSansHint(f.name)).map((f) => f.name);
      const problems = [];
      for (const l of lineStr ? lineStr.split('\u0004') : []) {
        const [issues, font, frameId, page, text] = l.split('\u0002');
        const list = issues ? issues.split(', ') : [];
        if (serif.includes(font)) list.push(`serif font ${font}`);
        if (list.length) problems.push(`- page ${page}, frame ${frameId}: ${list.join(', ')} | "${text}"`);
      }
      const count = Number(countStr) || 0;
      if (!count) return ctx.respond('No Hebrew text in the document.', 'Check Hebrew');
      const head = `${count} Hebrew paragraphs, ${problems.length} with problems. Fonts on Hebrew text: ${fonts.map((f) => `${f.name} (${f.n})`).join(', ') || 'none'}.`;
      const body = problems.length
        ? `\n${problems.slice(0, max).join('\n')}${problems.length > max ? `\n… ${problems.length - max} more` : ''}\nFix: set_rtl({ allStories: true }) for direction / composer / language / alignment${serif.length ? `; replace the serif fonts (${serif.join(', ')}) with a sans-serif Hebrew font (replace_fonts)` : ''}.`
        : '\nAll Hebrew paragraphs are right-to-left, on the World-Ready composer, in Hebrew, and in sans-serif fonts.';
      return ctx.respond(head + body, 'Check Hebrew');
    },
  };

  // After a text tool wrote Hebrew: make those paragraphs right-to-left. Part of the tool's own undo
  // step (withPreviousStep): one Ctrl+Z takes back the text and its direction together
  const TEXT_TOOLS = new Set(['create_text_frame', 'edit_text_frame', 'insert_markdown_text', 'find_replace_text', 'populate_table']);
  const hooks = {
    async afterModify(def, args) {
      if (process.env.INDESIGN_AUTO_RTL === '0' || !TEXT_TOOLS.has(def.name)) return null;
      const argText = JSON.stringify(args || {});
      // the mirror case: InDesign set up for Hebrew (Middle East editions) makes every new paragraph
      // right-to-left, so English comes out with its full stops at the start of the line
      let ltrNote = null;
      if (/[A-Za-z]{2,}/.test(argText.replace(/"[A-Za-z]+":/g, ''))) {
        const flipped = await withPreviousStep(() => ctx.run(`// auto-direction hook
var doc = app.activeDocument, n = 0, rtlRe = /[\\u0590-\\u05FF\\uFB1D-\\uFB4F\\u0600-\\u06FF]/;
for (var s = 0; s < doc.stories.length; s++) {
  var st = doc.stories[s], any = false;
  for (var p = 0; p < st.paragraphs.length; p++) {
    var para = st.paragraphs[p], c = para.contents;
    if (para.paragraphDirection === ParagraphDirectionOptions.RIGHT_TO_LEFT_DIRECTION && /[A-Za-z]/.test(c) && !rtlRe.test(c)) {
      para.paragraphDirection = ParagraphDirectionOptions.LEFT_TO_RIGHT_DIRECTION; n++; any = true;
    }
  }
  if (any) { var all = true; for (var q = 0; q < st.paragraphs.length; q++) if (rtlRe.test(st.paragraphs[q].contents)) { all = false; break; }
    if (all) { try { st.storyPreferences.storyDirection = StoryDirectionOptions.LEFT_TO_RIGHT_DIRECTION; } catch (e) {} } }
}
n`));
        if (Number(flipped)) ltrNote = `Latin text: ${flipped} paragraph(s) set left-to-right automatically (InDesign's default here is right-to-left).`;
      }
      if (!HEBREW_RE.test(argText)) return ltrNote;
      const fixed = await withPreviousStep(() => ctx.run(`// auto-direction hook
${RTL_FN}
var doc = app.activeDocument, o = ${ctx.jsJson(opts({}))}, n = 0;
for (var s = 0; s < doc.stories.length; s++) {
  var st = doc.stories[s], any = false;
  for (var p = 0; p < st.paragraphs.length; p++) {
    var para = st.paragraphs[p];
    if (__hasHebrew(para.contents) && para.paragraphDirection !== ParagraphDirectionOptions.RIGHT_TO_LEFT_DIRECTION) { __rtl(para, o); n++; any = true; }
  }
  if (any) __storyRtl(st);
}
n`));
      const heb = Number(fixed) ? `Hebrew: ${fixed} paragraph(s) set right-to-left automatically (World-Ready composer, language Hebrew).` : null;
      return [ltrNote, heb].filter(Boolean).join('\n') || null;
    },
  };

  return { definitions, handlers, hooks };
}
