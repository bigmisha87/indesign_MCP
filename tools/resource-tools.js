// Swatches and fonts: update / delete swatches, list swatches with values and usage, list fonts.

import { jsStr, jsJson, jsNum } from '../lib/script-runtime.js';
import { has } from '../lib/tool-context.js';
import { PAGES_SCRIPT, parsePageLines, resolvePageRefs } from './review-tools.js';


export function createResourceTools(ctx) {
  const { run, respond } = ctx;

  const definitions = [
    {
      name: 'update_color_swatch',
      modifies: true,
      description: 'Change an existing colour swatch in place (all objects using it follow): new values (colorValues CMYK 0-100 or RGB 0-255, or hex), spot/process, and/or a new name. RGB or hex values are converted to CMYK in print documents with the colour management of InDesign unless keepRgb is true. Built-in swatches (Black, Paper, Registration, None) cannot be changed.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name of the swatch to change' },
          newName: { type: 'string', description: 'Rename the swatch' },
          colorModel: { type: 'string', enum: ['CMYK', 'RGB'], description: 'Model of colorValues', default: 'CMYK' },
          colorValues: { type: 'array', items: { type: 'number' }, description: '[C,M,Y,K] 0-100 or [R,G,B] 0-255' },
          hex: { type: 'string', description: 'Alternative to colorValues: RGB hex such as #FF6600' },
          keepRgb: { type: 'boolean', description: 'Keep RGB values as RGB even in a print document', default: false },
          conversion: { type: 'string', enum: ['profile', 'simple'], description: 'RGB/hex to CMYK: profile = InDesign colour management (accurate, default); simple = formula without profile', default: 'profile' },
          spotColor: { type: 'boolean', description: 'true = spot colour, false = process colour' },
        },
        required: ['name'],
      },
    },
    {
      name: 'delete_color_swatch',
      modifies: true,
      destructive: 'deletes a swatch',
      description: 'Delete a swatch. If objects or styles use it you must say what replaces it (replaceWith: a swatch name, or "none"); the error lists how it is used.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name of the swatch to delete' },
          replaceWith: { type: 'string', description: 'Swatch that takes its place where it is used, or "none"' },
        },
        required: ['name'],
      },
    },
    {
      name: 'list_color_swatches',
      modifies: false,
      description: 'List all swatches with kind, model and values (colours), base colour and tint (tints), stops (gradients) and where each is used: number of fills, strokes and styles, plus the ids of up to 10 objects. Local text colour overrides inside stories are not counted.',
      inputSchema: {
        type: 'object',
        properties: {
          includeUsage: { type: 'boolean', description: 'Also count where each swatch is used (scans the whole document)', default: true },
        },
      },
    },
    {
      name: 'list_fonts',
      modifies: false,
      description: 'List installed font families with their styles (use them for fontFamily / fontStyle). Filter with search (substring of the family name) or family (exact name); limit caps the number of families shown.',
      inputSchema: {
        type: 'object',
        properties: {
          search: { type: 'string', description: 'Case-insensitive substring of the family name' },
          family: { type: 'string', description: 'Exact family name: list only its styles' },
          limit: { type: 'number', description: 'Maximum number of families (1-1000)', default: 60 },
        },
      },
    },
    {
      name: 'replace_swatches',
      modifies: true,
      description: 'Recolour pages swatch by swatch, without touching the swatches themselves: every use of each "from" swatch becomes its "to" swatch on the pages in scope (a layout, or pages): object fills and strokes, text colour and stroke, underlines, paragraph rules and shading, table cells and their text. includeMasters also recolours the masters used only by those pages. Use it to give one alternate layout its own colour set (RGB, CMYK, spot). Returns the counts per kind and the masters left alone because other pages use them.',
      inputSchema: {
        type: 'object',
        properties: {
          replacements: { type: 'array', items: { type: 'object' }, description: '[{ "from": "Ink blue", "to": "Ink blue RGB" }, …]' },
          layout: { type: 'string', description: 'Every page of this alternate layout' },
          pages: { type: 'array', items: {}, description: 'Or these pages (names, "+N", "Layout:page")' },
          includeMasters: { type: 'boolean', description: 'Also the masters applied only to these pages', default: true },
        },
        required: ['replacements'],
      },
    },
    {
      name: 'list_document_fonts',
      modifies: false,
      description: 'Fonts the document uses, as InDesign sees them (Type > Find/Replace Font): family and style, status (installed, missing, substituted…), where the font comes from (system or the "Document fonts" folder beside the .indd), how many characters use it and which paragraph / character styles name it. Flags a font InDesign reports missing while the same font is installed (a copy with the same PostScript name in "Document fonts" hides it). Check fonts here, not through the applied font of a text range.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'replace_fonts',
      modifies: true,
      description: 'Replace fonts everywhere, as Type > Find/Replace Font: text in every story (master pages, hidden and locked layers, locked stories, footnotes, table cells) and, with redefineStyles (default), the paragraph and character styles that name the font. Each pair maps { family, style } to { family, style }; the target must be installed. Returns the text ranges and styles changed per pair, and the status of each target afterwards. A document-wide change: prepare_edit({ allPages: true }) first for a review.',
      inputSchema: {
        type: 'object',
        properties: {
          replacements: {
            type: 'array',
            description: 'Pairs, e.g. [{ "from": { "family": "Brand Sans Pro", "style": "Bold" }, "to": { "family": "Brand Sans Next", "style": "Bold" } }]; a from without style replaces every style of the family by the same style name in the target family',
            items: { type: 'object' },
          },
          redefineStyles: { type: 'boolean', description: 'Also change the paragraph and character styles that name the font', default: true },
        },
        required: ['replacements'],
      },
    },
  ];

  const handlers = {};

  handlers.replace_swatches = async (args) => {
    const pairs = (Array.isArray(args.replacements) ? args.replacements : []).map((p, i) => {
      if (typeof p?.from !== 'string' || typeof p?.to !== 'string' || !p.from || !p.to) throw new Error(`replacements[${i}]: from and to are swatch names`);
      return [p.from, p.to];
    });
    if (!pairs.length) throw new Error('replacements: give at least one { from, to }');
    const pages = parsePageLines(await run(PAGES_SCRIPT));
    let scope;
    if (has(args.layout)) {
      scope = pages.filter((p) => p.layout === args.layout);
      if (!scope.length) throw new Error(`No page in layout "${args.layout}". Layouts: ${[...new Set(pages.map((p) => p.layout).filter(Boolean))].join(', ') || '(none)'}`);
    } else if (Array.isArray(args.pages) && args.pages.length) scope = resolvePageRefs(args.pages, pages);
    else throw new Error('Say where: layout, or pages');
    return respond(await run(`
      var doc = __requireDoc();
      var map = {}, pairs = ${jsJson(pairs)};
      for (var i = 0; i < pairs.length; i++) {
        var to = doc.swatches.itemByName(pairs[i][1]);
        if (!to.isValid) throw new Error("Swatch not found: " + pairs[i][1] + " (list_color_swatches)");
        if (!doc.swatches.itemByName(pairs[i][0]).isValid) throw new Error("Swatch not found: " + pairs[i][0] + " (list_color_swatches)");
        map[pairs[i][0]] = to;
      }
      function sw(c) { var n = ""; try { n = c.name; } catch (e) { return null; } return map.hasOwnProperty(n) ? map[n] : null; }
      var cnt = { objects: 0, text: 0, rules: 0, cells: 0 }, seen = {};
      function setProp(o, prop, key) { try { var v = sw(o[prop]); if (v) { o[prop] = v; cnt[key]++; } } catch (e) {} }
      function texts(ranges) { for (var k = 0; k < ranges.length; k++) { setProp(ranges[k], "fillColor", "text"); setProp(ranges[k], "strokeColor", "text"); setProp(ranges[k], "underlineColor", "rules"); setProp(ranges[k], "strikeThroughColor", "rules"); } }
      function story(st) {
        if (seen[st.id]) return; seen[st.id] = 1;
        texts(st.textStyleRanges.everyItem().getElements());
        var ps = st.paragraphs.everyItem().getElements();
        for (var k = 0; k < ps.length; k++) { setProp(ps[k], "ruleAboveColor", "rules"); setProp(ps[k], "ruleBelowColor", "rules"); setProp(ps[k], "paragraphShadingColor", "rules"); setProp(ps[k], "paragraphBorderColor", "rules"); }
        var tb = st.tables.everyItem().getElements();
        for (var t = 0; t < tb.length; t++) {
          var ce = tb[t].cells.everyItem().getElements();
          for (var c = 0; c < ce.length; c++) {
            var props = ["fillColor", "topEdgeStrokeColor", "bottomEdgeStrokeColor", "leftEdgeStrokeColor", "rightEdgeStrokeColor"];
            for (var z = 0; z < props.length; z++) setProp(ce[c], props[z], "cells");
            texts(ce[c].texts[0].textStyleRanges.everyItem().getElements());
          }
        }
      }
      function items(all) {
        for (var i = 0; i < all.length; i++) {
          setProp(all[i], "fillColor", "objects"); setProp(all[i], "strokeColor", "objects");
          try { if (all[i].constructor.name === "TextFrame") story(all[i].parentStory); } catch (e) {}
        }
      }
      var ids = ${jsJson(scope.map((p) => p.id))}, inScope = {}, masters = {}, names = [];
      for (var q = 0; q < ids.length; q++) inScope[ids[q]] = 1;
      for (var q2 = 0; q2 < ids.length; q2++) {
        var pg = doc.pages.itemByID(ids[q2]);
        items(pg.allPageItems);
        try { if (pg.appliedMaster && pg.appliedMaster.isValid) masters[pg.appliedMaster.name] = pg.appliedMaster; } catch (e) {}
      }
      var mDone = [], mShared = [];
      ${args.includeMasters === false ? '' : `
      for (var mn in masters) {
        var shared = false;
        for (var p = 0; p < doc.pages.length && !shared; p++) { try { if (!inScope[doc.pages[p].id] && doc.pages[p].appliedMaster && doc.pages[p].appliedMaster.name === mn) shared = true; } catch (e) {} }
        if (shared) { mShared.push(mn); continue; }
        items(masters[mn].allPageItems); mDone.push(mn);
      }`}
      "Recoloured " + ids.length + " page(s): objects " + cnt.objects + ", text ranges " + cnt.text + ", rules / shading / underlines " + cnt.rules + ", table cells " + cnt.cells +
        (mDone.length ? "\\nMasters recoloured: " + mDone.join(", ") : "") + (mShared.length ? "\\nMasters left as they are (other pages use them too): " + mShared.join(", ") : "");
    `), 'Replace Swatches');
  };

  handlers.list_document_fonts = async () => respond(await run(`
    var doc = __requireDoc();
    // characters per font (stories, table cells), from bulk property arrays
    var count = {};
    function __tally(fonts, texts) {
      if (!(fonts instanceof Array)) { fonts = [fonts]; texts = [texts]; }
      for (var i = 0; i < fonts.length; i++) { var n = __nm(fonts[i]); if (n) count[n] = (count[n] || 0) + String(texts[i]).length; }
    }
    function __nm(f) { try { return typeof f === "string" ? f : f.name; } catch (e) { return null; } }
    try { var r = doc.stories.everyItem().textStyleRanges.everyItem(); __tally(r.appliedFont, r.contents); } catch (e) {}
    try { var c = doc.stories.everyItem().tables.everyItem().cells.everyItem().texts.everyItem().textStyleRanges.everyItem(); __tally(c.appliedFont, c.contents); } catch (e) {}
    // styles naming each font
    var byStyle = {};
    function __styles(list, kind) {
      for (var s = 0; s < list.length; s++) {
        var st = list[s], fam = null, sty = "";
        try { var af = st.appliedFont; fam = typeof af === "string" ? af : af.fontFamily; } catch (e) {}
        try { sty = st.fontStyle; } catch (e) {}
        if (!fam) continue;
        var key = fam + "\\t" + (sty || "");
        (byStyle[key] = byStyle[key] || []).push(kind + " «" + st.name + "»");
      }
    }
    __styles(doc.allParagraphStyles, "paragraph"); __styles(doc.allCharacterStyles, "character");
    // the "Document fonts" folder beside the .indd
    var docFonts = {}, hasFolder = false;
    try {
      var dfo = Folder(doc.filePath.fsName + "/Document fonts");
      if (dfo.exists) { hasFolder = true; var fl = dfo.getFiles(); for (var q = 0; q < fl.length; q++) docFonts[decodeURI(fl[q].name).replace(/\\.[^.]+$/, "")] = 1; }
    } catch (e) {}
    var out = [], problems = [];
    for (var k = 0; k < doc.fonts.length; k++) {
      var f = doc.fonts[k], name = f.name, st = "", loc = "", ps = "";
      try { st = String(f.status); } catch (e) {}
      try { loc = f.location || ""; } catch (e) {}
      try { ps = f.postscriptName || ""; } catch (e) {}
      var fromDoc = loc.indexOf("Document fonts") >= 0 || (!!ps && !!docFonts[ps]);
      var styles = byStyle[name] || byStyle[f.fontFamily + "\\t" + f.fontStyleName] || [];
      out.push(name.replace("\\t", " ") + " – " + st.toLowerCase().replace(/_/g, " ") + (fromDoc ? ", from Document fonts" : (loc ? ", " + loc : "")) + " – " + (count[name] || 0) + " character(s)" + (styles.length ? " – styles: " + styles.join(", ") : ""));
      if (st !== "INSTALLED") {
        var sys = app.fonts.itemByName(name), sysOk = false, sysLoc = "";
        try { sysOk = sys.isValid && sys.status === FontStatus.INSTALLED; sysLoc = sys.location; } catch (e) {}
        if (sysOk && ps && docFonts[ps]) problems.push(name.replace("\\t", " ") + ": reported " + st.toLowerCase() + " but installed (" + sysLoc + "); a file named " + ps + " in Document fonts has the same PostScript name and hides it. Remove that copy from the Document fonts folder (with InDesign's document closed), then reopen.");
        else if (sysOk) problems.push(name.replace("\\t", " ") + ": reported " + st.toLowerCase() + " but installed (" + sysLoc + "): close and reopen the document, or replace_fonts to the installed font.");
        else problems.push(name.replace("\\t", " ") + ": not installed: install it, or replace_fonts to an installed font.");
      }
    }
    "=== DOCUMENT FONTS: " + doc.fonts.length + (hasFolder ? " (a Document fonts folder sits beside the document)" : "") + " ===\\n" + out.join("\\n") + (problems.length ? "\\n\\nTo fix:\\n" + problems.join("\\n") : "\\n\\nEvery font is installed.");
  `), 'Document Fonts');

  handlers.replace_fonts = async (args) => {
    const pairs = Array.isArray(args.replacements) ? args.replacements : [];
    if (!pairs.length) throw new Error('replacements: give at least one { from: { family, style }, to: { family, style } }');
    const clean = pairs.map((p, i) => {
      const from = p?.from || {}, to = p?.to || {};
      if (typeof from.family !== 'string' || !from.family.trim() || typeof to.family !== 'string' || !to.family.trim()) throw new Error(`replacements[${i}]: from.family and to.family are required`);
      for (const v of [from.style, to.style]) if (v !== undefined && typeof v !== 'string') throw new Error(`replacements[${i}]: style must be a string`);
      return { from: { family: from.family, style: from.style || '' }, to: { family: to.family, style: to.style || '' } };
    });
    return respond(await run(`
      var doc = __requireDoc();
      var pairs = ${jsJson(clean)}, out = [];
      // the from font's styles in the document (a from without style: every style of that family)
      function __fromStyles(fam, sty) {
        if (sty) return [sty];
        var list = [];
        for (var k = 0; k < doc.fonts.length; k++) { try { if (doc.fonts[k].fontFamily === fam) list.push(doc.fonts[k].fontStyleName); } catch (e) {} }
        return list;
      }
      var opts = app.findChangeTextOptions, saved = opts.properties;
      try {
        opts.includeMasterPages = true; opts.includeHiddenLayers = true; opts.includeLockedLayersForFind = true;
        opts.includeLockedStoriesForFind = true; opts.includeFootnotes = true; opts.caseSensitive = false; opts.wholeWord = false;
        for (var i = 0; i < pairs.length; i++) {
          var p = pairs[i], styles = __fromStyles(p.from.family, p.from.style);
          if (!styles.length) { out.push(p.from.family + ": not used in the document"); continue; }
          for (var j = 0; j < styles.length; j++) {
            var fs = styles[j], ts = p.to.style || fs;
            var target = app.fonts.itemByName(p.to.family + "\\t" + ts);
            if (!__fontOk(target)) throw new Error(__fontHelp(p.to.family, ts));
            app.findTextPreferences = NothingEnum.nothing; app.changeTextPreferences = NothingEnum.nothing;
            app.findTextPreferences.appliedFont = p.from.family;
            app.findTextPreferences.fontStyle = fs;
            app.changeTextPreferences.appliedFont = target;
            app.changeTextPreferences.fontStyle = ts;
            var n = doc.changeText().length;
            var sn = [];
            ${args.redefineStyles === false ? '' : `
            var lists = [doc.allParagraphStyles, doc.allCharacterStyles];
            for (var l = 0; l < lists.length; l++) for (var s = 0; s < lists[l].length; s++) {
              var st = lists[l][s], fam = null;
              try { var af = st.appliedFont; fam = typeof af === "string" ? af : af.fontFamily; } catch (e) {}
              var sty = ""; try { sty = st.fontStyle; } catch (e) {}
              if (fam !== p.from.family || (sty || "Regular") !== fs) continue;
              // root styles ([No Paragraph Style], [None]) cannot be redefined
              try { st.appliedFont = target; st.fontStyle = ts; sn.push(st.name); } catch (e) {}
            }`}
            // the document may name the font differently from app.fonts ("Avenir Next (TT)" on a Mac
            // with two fonts of that family): find it by its PostScript name, then by name
            var dst = "?"; try {
              var df = null, ps = ""; try { ps = target.postscriptName; } catch (e) {}
              for (var k = 0; ps && k < doc.fonts.length; k++) { try { if (doc.fonts[k].postscriptName === ps) { df = doc.fonts[k]; break; } } catch (e) {} }
              if (!df) { df = doc.fonts.itemByName(p.to.family + "\\t" + ts); if (!df.isValid) df = null; }
              dst = df ? String(df.status).toLowerCase().replace(/_/g, " ") : "not in the document yet";
            } catch (e) {}
            out.push(p.from.family + " " + fs + " -> " + p.to.family + " " + ts + ": " + n + " text range(s)" + (sn.length ? ", styles: " + sn.join(", ") : "") + " (target " + dst + ")");
          }
        }
      } finally {
        app.findTextPreferences = NothingEnum.nothing; app.changeTextPreferences = NothingEnum.nothing;
        try { opts.properties = saved; } catch (e) {}
      }
      out.join("\\n") + "\\nCheck with list_document_fonts (status as InDesign and preflight see it).";
    `), 'Replace Fonts');
  };

  handlers.update_color_swatch = async (args) => {
    let model = args.colorModel || 'CMYK';
    let values = args.colorValues;
    if (has(args.hex)) { model = 'RGB'; values = ctx.parseHex(args.hex); }
    if (!['CMYK', 'RGB'].includes(model)) throw new Error(`Invalid colorModel: ${model}`);
    if (has(values)) {
      if (!Array.isArray(values) || values.length !== (model === 'CMYK' ? 4 : 3) || values.some((v) => !Number.isFinite(Number(v)))) {
        throw new Error(`colorValues must be ${model === 'CMYK' ? '[C,M,Y,K] (0-100)' : '[R,G,B] (0-255)'}`);
      }
      values = values.map(Number);
    }
    if (has(args.conversion) && !['profile', 'simple'].includes(args.conversion)) throw new Error(`Invalid conversion: ${args.conversion}`);
    if (!has(values) && !has(args.newName) && !has(args.spotColor)) throw new Error('Nothing to change: pass colorValues / hex, newName and/or spotColor');
    const rgbToCmyk = has(values) && model === 'RGB' ? ctx.rgbToCmyk(...values) : [0, 0, 0, 0];

    const script = `
      var doc = __requireDoc();
      var color = doc.colors.itemByName(${jsStr(args.name)});
      if (!color.isValid) throw new Error("Swatch not found: " + ${jsStr(args.name)} + " (only colour swatches can be updated; gradients and tints are separate)");
      var usage = __usageMap(doc)[color.name] || { fills: 0, strokes: 0, styles: 0 };
      var note = "";
      try {
        ${has(values) ? `
          var model = ${jsStr(model)}, values = ${jsJson(values)};
          if (model === "RGB" && ${args.keepRgb ? 'false' : 'true'} && String(doc.documentPreferences.intent).indexOf("PRINT") === 0) {
            ${args.conversion === 'simple'
              ? `values = ${jsJson(rgbToCmyk)}; note = " (RGB converted to CMYK with the simple formula, no colour profile)";`
              : `values = __cmsCmyk(doc, values); note = " (RGB converted to CMYK with the document profile " + doc.cmykProfile + ")";`}
            model = "CMYK";
          }
          color.space = (model === "CMYK") ? ColorSpace.CMYK : ColorSpace.RGB;
          color.colorValue = values;
        ` : ''}
        ${has(args.spotColor) ? `color.model = ${args.spotColor ? 'ColorModel.SPOT' : 'ColorModel.PROCESS'};` : ''}
        ${has(args.newName) ? `
          if (doc.swatches.itemByName(${jsStr(args.newName)}).isValid) throw new Error("Swatch already exists: " + ${jsStr(args.newName)});
          color.name = ${jsStr(args.newName)};
        ` : ''}
      } catch (e) {
        if (e.number && e.number !== 1) throw new Error("The swatch " + ${jsStr(args.name)} + " cannot be modified (built-in swatches such as Black, Paper, Registration and None are read-only). InDesign error " + e.number);
        throw e;
      }
      var out = [];
      for (var i = 0; i < color.colorValue.length; i++) out.push(__r(color.colorValue[i]));
      "Swatch " + color.name + " updated: " + String(color.space) + " " + (String(color.model) === "SPOT" ? "spot" : "process") + " " + out.join(",") + note +
        ". Used by " + usage.fills + " fill(s), " + usage.strokes + " stroke(s), " + usage.styles + " style(s).";
    `;
    return respond(await run(script), 'Update Color Swatch');
  };

  handlers.delete_color_swatch = async (args) => {
    const script = `
      var doc = __requireDoc();
      var sw = doc.swatches.itemByName(${jsStr(args.name)});
      if (!sw.isValid) throw new Error("Swatch not found: " + ${jsStr(args.name)});
      var u = __usageMap(doc)[sw.name] || { fills: 0, strokes: 0, styles: 0, ids: [] };
      var used = u.fills + u.strokes + u.styles;
      ${has(args.replaceWith) ? `
        var rep = __swatchOrNone(doc, ${jsStr(args.replaceWith)});
        if (rep.name === sw.name) throw new Error("replaceWith must be a different swatch");
        try { sw.remove(rep); } catch (e) { throw new Error("The swatch " + ${jsStr(args.name)} + " cannot be deleted (built-in swatches are read-only). InDesign error " + e.number); }
      ` : `
        if (used > 0) throw new Error("Swatch " + ${jsStr(args.name)} + " is used by " + u.fills + " fill(s), " + u.strokes + " stroke(s) and " + u.styles + " style(s) (object ids: " + u.ids.join(", ") + "). Pass replaceWith (a swatch name, or 'none').");
        try { sw.remove(); } catch (e) { throw new Error("The swatch " + ${jsStr(args.name)} + " cannot be deleted (built-in swatches are read-only). InDesign error " + e.number); }
      `}
      "Swatch " + ${jsStr(args.name)} + " deleted" + (used > 0 ? " (" + used + " use(s) replaced)" : "") + ".";
    `;
    return respond(await run(script), 'Delete Color Swatch');
  };

  handlers.list_color_swatches = async (args) => {
    const usage = args.includeUsage !== false;
    const script = `
      var doc = __requireDoc();
      var usage = ${usage ? '__usageMap(doc)' : '{}'};
      var out = ["=== SWATCHES (" + doc.swatches.length + ") ==="];
      function vals(v) { var a = []; for (var i = 0; i < v.length; i++) a.push(__r(v[i])); return a.join(", "); }
      for (var i = 0; i < doc.swatches.length; i++) {
        var e = doc.swatches[i].getElements()[0];
        var kind = e.constructor.name, d = "";
        try {
          if (kind === "Color") {
            d = String(e.space) + " " + (String(e.model) === "SPOT" ? "spot" : String(e.model).toLowerCase()) + " [" + vals(e.colorValue) + "]";
          } else if (kind === "Tint") {
            d = e.tintValue + "% of " + e.baseColor.name;
          } else if (kind === "Gradient") {
            var stops = [];
            for (var g = 0; g < e.gradientStops.length; g++) stops.push(__r(e.gradientStops[g].location) + "% " + e.gradientStops[g].stopColor.name);
            d = String(e.type).toLowerCase() + ": " + stops.join(" | ");
          } else if (kind === "MixedInk" || kind === "MixedInkGroup") {
            d = "mixed ink";
          }
        } catch (err) {}
        var line = "\\u2022 " + e.name + "  (" + (kind === "Swatch" ? "built-in" : kind) + (d ? ", " + d : "") + ")";
        ${usage ? `
          var u = usage[e.name];
          line += "  used: " + (u ? u.fills + " fill(s), " + u.strokes + " stroke(s), " + u.styles + " style(s)" + (u.ids.length ? ", ids " + u.ids.join(",") : "") : "not used");` : ''}
        out.push(line);
      }
      out.join("\\n");
    `;
    return respond(await run(script), 'List Color Swatches');
  };

  handlers.list_fonts = async (args) => {
    const limit = Math.floor(has(args.limit) ? jsNum(args.limit, 'limit') : 60);
    if (limit < 1 || limit > 1000) throw new Error('limit must be 1-1000');
    const script = `
      var all = __fontFamilies();
      var search = ${has(args.search) ? jsStr(String(args.search).toLowerCase()) : 'null'};
      var exact = ${has(args.family) ? jsStr(args.family) : 'null'};
      var names = [];
      for (var i = 0; i < all.order.length; i++) {
        var f = all.order[i];
        // a family installed twice is named with its format ("Helvetica Neue (TT)", "... (OTF)"):
        // the plain name finds them all
        if (exact !== null && f !== exact && f.replace(/ \\((TT|OTF|T1)\\)$/, "") !== exact) continue;
        if (search !== null && f.toLowerCase().indexOf(search) === -1) continue;
        names.push(f);
      }
      if (exact !== null && names.length === 0) throw new Error(__fontHelp(exact, ""));
      var out = ["=== FONTS: " + names.length + " of " + all.order.length + " installed families ==="];
      for (var k = 0; k < names.length && k < ${limit}; k++) out.push(names[k] + ": " + all.map[names[k]].join(", "));
      if (names.length > ${limit}) out.push("... " + (names.length - ${limit}) + " more (narrow down with search, or raise limit)");
      out.push("Use fontFamily = the family and fontStyle = one of its styles.");
      out.join("\\n");
    `;
    return respond(await run(script), 'List Fonts');
  };

  return { definitions, handlers };
}
