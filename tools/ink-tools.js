// Ink coverage for print: see where a page carries more ink than the printer accepts (total area
// coverage, C + M + Y + K, often 300 %), and bring it under that limit.
//
//   view_ink_coverage   pages exported as CMYK (InDesign's own colour conversion, overprint simulated),
//                       read pixel by pixel: the points above the limit in yellow -> red, zones with
//                       their highest coverage and the objects under them; colours above the limit
//   set_ink_limit       the document's limit (a label saved in the document; default 300 %)
//   limit_ink           process colours above the limit: grey component moved to K, then C, M, Y lowered
//   limit_image_ink     placed images above the limit: an ink-limited CMYK TIFF written next to each
//                       (never over it), and the link pointed at it
//
// Images go to $TMPDIR/indesign-mcp-review/ like the review images.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { encodePng } from '../lib/png.js';
import { decorateBleed, markZones, pageScale, titledImage, sideBySide } from '../lib/review-diff.js';
import { DEFAULT_INK_LIMIT, decodeCmykJpeg, coverageStats, coverageImage, overLimitRegions, maxCoverageIn, limitSwatch, limitPixels, encodeCmykTiff, heatColour, cmykPreview } from '../lib/ink.js';
import { inventoryScript, PAGES_SCRIPT, parsePageLines, resolvePageRefs } from './review-tools.js';
import { has } from '../lib/tool-context.js';

const LABEL = 'indesign-mcp-ink-limit';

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

// The coverage image of one page: the page as it is (preview, from the same CMYK export) beside its
// coverage under a dark header with the page and the limit (bleed darkened, trim drawn), with its
// zones and a legend of the colours
export function inkSheet({ heat, preview = null, title, limit, zones, fr, page = '' }) {
  const sheet = titledImage(markZones(decorateBleed(heat), zones), title, [
    { text: fr ? `${limit} % et moins : gris` : `${limit} % or less: grey` },
    { rgb: heatColour(1), text: '+1' }, { rgb: heatColour(20), text: '+20' }, { rgb: heatColour(40), text: fr ? '+40 % et plus' : '+40 % and more' },
  ]);
  if (!preview) return sheet;
  const original = titledImage(decorateBleed(preview), `${fr ? 'Original' : 'Original'}${page ? ` · page ${page}` : ''}`, [{ text: fr ? 'la page telle quelle' : 'the page as it is' }]);
  return sideBySide([original, sheet]);
}

export function createInkTools(ctx) {
  const { run, respond, jsStr, jsNum, jsJson } = ctx;

  const definitions = [
    {
      name: 'view_ink_coverage',
      modifies: false,
      description: 'Ink coverage for print (total area coverage: C + M + Y + K, in %). Exports the pages as CMYK with InDesign\'s own colour conversion and overprint simulated, then reads every point: the points above the limit are shown in yellow (just above) to red (+40 % and more) on the page in grey, as numbered zones with their highest coverage and the objects under them (images named by their link). Also lists the process colours whose values add up to more than the limit. limit: the document\'s limit (set_ink_limit), else 300 %; pass one to check another (e.g. 260 for uncoated paper). Returns the text and one image per page to show the user: the page as it is beside its coverage. Fix with limit_ink (colours) and limit_image_ink (placed images).',
      inputSchema: {
        type: 'object',
        properties: {
          pages: { type: 'array', items: {}, description: 'Pages (names as shown in InDesign, "+N", "Layout:page"); default: the page shown in InDesign' },
          limit: { type: 'number', description: 'Maximum coverage in % (default: the document\'s limit, else 300)' },
          resolution: { type: 'number', description: 'Render resolution (ppi, 36-300)', default: 72 },
          language: { type: 'string', enum: ['fr', 'en'], default: 'fr' },
        },
      },
    },
    {
      name: 'set_ink_limit',
      modifies: true,
      description: 'Set the document\'s maximum ink coverage (total of C + M + Y + K, in %), as the printer asks: 300 % by default, often 280-320 % on coated paper, 240-260 % on uncoated or newsprint. Saved in the document; view_ink_coverage, limit_ink and limit_image_ink use it when no limit is given.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number', description: 'Maximum coverage in % (150-400)' } }, required: ['limit'] },
    },
    {
      name: 'limit_ink',
      modifies: true,
      description: 'Bring process CMYK colours (swatches and unnamed colours) under the ink limit: the grey part of C, M and Y moves into K, then C, M and Y are lowered together if still needed (K is kept). E.g. 100/100/100/100 → 66.7/66.7/66.7/100 at 300 %. Every object using the colour follows. dryRun lists the colours and their new values first. Placed images are fixed by limit_image_ink; coverage that only comes from overprint or transparency stacking is not changed here.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Maximum coverage in % (default: the document\'s limit, else 300)' },
          swatches: { type: 'array', items: { type: 'string' }, description: 'Only these colours (default: every process CMYK colour above the limit)' },
          dryRun: { type: 'boolean', description: 'List the colours and their new values, change nothing', default: false },
        },
      },
    },
    {
      name: 'limit_image_ink',
      modifies: true,
      description: 'Bring placed raster images under the ink limit: each image is converted to CMYK with the document\'s CMYK profile (as InDesign prints it), every pixel above the limit gets its grey part moved to K then C, M, Y lowered, and the result is written as a CMYK TIFF next to the original ("photo_tac300.tif", never over it); the link then points at the new file, same size and crop. Images already under the limit are left as they are. Skipped: vector files (PDF, AI, EPS), missing or modified links, images using a clipping path or alpha channel from the file (force: true converts them anyway, transparency becomes white). dryRun measures each image\'s highest coverage and changes nothing.',
      inputSchema: {
        type: 'object',
        properties: {
          ids: { type: 'array', items: { type: 'number' }, description: 'Frames or images to fix' },
          pages: { type: 'array', items: {}, description: 'Or: every placed image on these pages' },
          limit: { type: 'number', description: 'Maximum coverage in % (default: the document\'s limit, else 300)' },
          dryRun: { type: 'boolean', description: 'Measure each image\'s highest coverage, change nothing', default: false },
          force: { type: 'boolean', description: 'Also convert images with a clipping path or alpha channel (their transparency becomes white)', default: false },
        },
      },
    },
  ];

  const outDir = (kind) => {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const dir = path.join(os.tmpdir(), 'indesign-mcp-review', `${stamp}_${kind}_${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const docLimit = async () => {
    const v = Number(String(await run(`var doc = __requireDoc(); doc.extractLabel(${jsStr(LABEL)}) || "";`)));
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_INK_LIMIT;
  };
  const limitFrom = async (args) => {
    const limit = has(args.limit) ? jsNum(args.limit, 'limit') : await docLimit();
    if (limit < 150 || limit > 400) throw new Error('limit must be 150-400 %');
    return limit;
  };
  // JPEG CMYK export of the scope pages (the inventory script's `pages`), bleed included
  const jpegJs = (dir, resolution) => `
      var __j = app.jpegExportPreferences;
      __j.exportResolution = ${resolution};
      __j.jpegColorSpace = JpegColorSpaceEnum.CMYK;
      __j.jpegQuality = JPEGOptionsQuality.MAXIMUM;
      try { __j.jpegRenderingStyle = JPEGOptionsFormat.BASELINE_ENCODING; } catch (e) {}
      try { __j.antiAlias = true; } catch (e) {}
      try { __j.simulateOverprint = true; } catch (e) {}
      __j.useDocumentBleeds = true;
      __j.jpegExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
      __j.exportingSpread = false;
      for (var __q = 0; __q < pages.length; __q++) {
        __j.pageString = "+" + (pages[__q].index + 1);
        __exportShown(doc, doc.pages[pages[__q].index], ExportFormat.JPG, File(${jsStr(dir + path.sep)} + "page-" + pages[__q].id + ".jpg"));
      }`;

  const handlers = {};

  handlers.set_ink_limit = async (args) => {
    const limit = jsNum(args.limit, 'limit');
    if (limit < 150 || limit > 400) throw new Error('limit must be 150-400 %');
    await run(`var doc = __requireDoc(); doc.insertLabel(${jsStr(LABEL)}, ${jsStr(String(limit))}); "ok";`);
    return respond(`ink limit of the document set to ${limit} % (view_ink_coverage, limit_ink and limit_image_ink use it).`, 'Set Ink Limit');
  };

  handlers.view_ink_coverage = async (args) => {
    const fr = args.language !== 'en';
    const limit = await limitFrom(args);
    const res = has(args.resolution) ? jsNum(args.resolution, 'resolution') : 72;
    if (res < 36 || res > 300) throw new Error('resolution must be 36-300 ppi');
    const all = parsePageLines(await run(PAGES_SCRIPT));
    let pages;
    if (Array.isArray(args.pages) && args.pages.length) pages = resolvePageRefs(args.pages, all);
    else {
      const id = Number(String(await run('var doc = __requireDoc(); var p = null; try { p = app.activeWindow.activePage; } catch (e) {} p ? p.id : doc.pages[0].id;')));
      pages = all.filter((p) => p.id === id);
    }
    if (!pages.length) throw new Error('No page');
    const dir = outDir('ink');
    // the colours above the limit, in the same round trip as the export
    const colorsJs = `
      var __over = [];
      for (var __c = 0; __c < doc.colors.length; __c++) {
        var col = doc.colors[__c];
        try {
          if (col.model !== ColorModel.PROCESS || col.space !== ColorSpace.CMYK) continue;
          var v = col.colorValue, t = v[0] + v[1] + v[2] + v[3];
          if (t > ${limit} + 0.05) __over.push((col.name || "(unnamed)") + "\\t" + v.join("/") + "\\t" + Math.round(t));
        } catch (e) {}
      }
      __inventory += "\\nCOLORS\\n" + __over.join("\\n");`;
    const raw = String(await run(inventoryScript(pages.map((p) => p.id), null, jpegJs(dir, res) + colorsJs))).split('\nNOIMAGE\n')[0];
    const inv = JSON.parse(raw.replace(/^INVENTORY\n/, '').split('\nCOLORS\n')[0]);
    const overColors = (raw.split('\nCOLORS\n')[1] || '').split('\n').filter(Boolean).map((l) => { const [name, values, total] = l.split('\t'); return { name, values, total: Number(total) }; });
    const byId = new Map(inv.pages.map((p) => [p.id, p]));
    const lines = [], content = [];
    const files = [];
    for (const p of pages) {
      const ip = byId.get(p.id);
      const file = path.join(dir, `page-${p.id}.jpg`);
      if (!ip || !fs.existsSync(file)) { lines.push(`${fr ? 'Page' : 'Page'} ${p.name}: ${fr ? 'pas d’export' : 'no export'}`); continue; }
      const cmyk = decodeCmykJpeg(fs.readFileSync(file));
      const st = coverageStats(cmyk, limit);
      const heat = Object.assign(coverageImage(cmyk, limit), { bleed: ip.bleed, trimWidthMm: ip.widthMm, trimHeightMm: ip.heightMm });
      const { s, ox, oy } = pageScale(heat, ip.widthMm);
      const rects = mergeNear(overLimitRegions(cmyk, limit), Math.max(3, Math.round(s * 2)))
        .filter((r) => r.w * r.h >= (s * 1.5) ** 2).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 30)
        .sort((a, b) => a.y - b.y || a.x - b.x);
      const zones = rects.map((r, i) => {
        const mm = { x: r1((r.x - ox) / s), y: r1((r.y - oy) / s), w: r1(r.w / s), h: r1(r.h / s) };
        const objs = (ip.items || []).filter((it) => Array.isArray(it.bounds) && it.bounds[1] < mm.x + mm.w && it.bounds[3] > mm.x && it.bounds[0] < mm.y + mm.h && it.bounds[2] > mm.y)
          .map((it) => `${it.type} #${it.id}${it.link ? ` (${it.link})` : it.name ? ` «${it.name}»` : ''}${it.fill && it.fill !== 'None' ? ` [${it.fill}]` : ''}`);
        return { n: i + 1, rect: r, mm, max: maxCoverageIn(cmyk, r), objs };
      });
      const title = `${fr ? 'Couverture d’encre' : 'Ink coverage'} · ${fr ? 'page' : 'page'} ${p.layout ? `${p.layout}:` : ''}${p.name} · ${fr ? 'limite' : 'limit'} ${limit} % · max ${st.max} %`;
      const preview = Object.assign(cmykPreview(cmyk), { bleed: ip.bleed, trimWidthMm: ip.widthMm, trimHeightMm: ip.heightMm });
      const sheet = inkSheet({ heat, preview, page: `${p.layout ? `${p.layout}:` : ''}${p.name}`, title, limit, fr, zones: zones.map((z) => ({ rect: z.rect, zone: z.n, kind: 'removed', notes: [{ icon: 'fill', text: `${z.max} %` }] })) });
      const png = encodePng(sheet);
      const out = path.join(dir, `ink-${String(p.index + 1).padStart(3, '0')}.png`);
      fs.writeFileSync(out, png);
      files.push(out);
      content.push({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
      lines.push(fr
        ? `Page ${p.name} : couverture max ${st.max} %, ${st.overPct} % de la page au-dessus de ${limit} %${zones.length ? ' :' : '.'}`
        : `Page ${p.name}: highest coverage ${st.max} %, ${st.overPct} % of the page above ${limit} %${zones.length ? ':' : '.'}`);
      for (const z of zones) lines.push(`  ${z.n}. x ${z.mm.x}–${r1(z.mm.x + z.mm.w)} · y ${z.mm.y}–${r1(z.mm.y + z.mm.h)} mm, max ${z.max} %${z.objs.length ? ` · ${z.objs.join(', ')}` : ''}`);
    }
    if (overColors.length) {
      lines.push(fr ? `Couleurs quadri au-dessus de ${limit} % (limit_ink les corrige) :` : `Process colours above ${limit} % (limit_ink fixes them):`);
      for (const c of overColors) lines.push(`  ${c.name}: ${c.values} = ${c.total} %`);
    }
    const anyOver = lines.some((l) => /^\s+\d+\./.test(l));
    if (anyOver) lines.push(fr
      ? 'Correction : limit_ink pour les couleurs, limit_image_ink pour les images placées ; une zone sans couleur ni image au-dessus de la limite vient d’une surimpression ou d’une transparence empilée.'
      : 'Fix: limit_ink for colours, limit_image_ink for placed images; a zone with no colour or image above the limit comes from overprint or stacked transparency.');
    lines.push(`${fr ? 'Images à montrer à l\'utilisateur (fichiers)' : 'Images to show the user (files)'}: ${files.join(' ; ')}`);
    return { content: [{ type: 'text', text: lines.join('\n') }, ...content] };
  };

  handlers.limit_ink = async (args) => {
    const limit = await limitFrom(args);
    const only = Array.isArray(args.swatches) && args.swatches.length ? args.swatches.map(String) : null;
    const list = String(await run(`
      var doc = __requireDoc(), out = [];
      for (var i = 0; i < doc.colors.length; i++) {
        var col = doc.colors[i];
        try {
          if (col.model !== ColorModel.PROCESS || col.space !== ColorSpace.CMYK) continue;
          out.push(col.id + "\\t" + (col.name || "") + "\\t" + col.colorValue.join("/"));
        } catch (e) {}
      }
      out.join("\\n");
    `)).split('\n').map((l) => l.split('\t')).filter((f) => f.length === 3).map(([id, name, v]) => ({ id: Number(id), name, values: v.split('/').map(Number) }));
    if (only) for (const n of only) if (!list.some((c) => c.name === n)) throw new Error(`Process CMYK colour not found: ${n}`);
    const todo = list.filter((c) => (!only || only.includes(c.name)) && c.values.reduce((t, v) => t + v, 0) > limit + 0.05)
      .map((c) => ({ ...c, next: limitSwatch(c.values, limit) }));
    const show = (c) => `${c.name || '(unnamed)'}: ${c.values.join('/')} (${Math.round(c.values.reduce((t, v) => t + v, 0))} %) → ${c.next.join('/')} (${Math.round(c.next.reduce((t, v) => t + v, 0))} %)`;
    if (!todo.length) return respond(`no process colour above ${limit} %${only ? ' among those named' : ''}.`, 'Limit Ink');
    if (args.dryRun) return respond(`${todo.length} colour(s) above ${limit} % (dry run, nothing changed):\n${todo.map(show).join('\n')}`, 'Limit Ink');
    await run(`
      var doc = __requireDoc(), todo = ${jsJson(todo.map((c) => ({ id: c.id, v: c.next })))};
      for (var i = 0; i < todo.length; i++) {
        var col = doc.colors.itemByID(todo[i].id);
        if (col.isValid) col.colorValue = todo[i].v;
      }
      "ok";
    `);
    return respond(`${todo.length} colour(s) brought under ${limit} % (objects using them follow):\n${todo.map(show).join('\n')}`, 'Limit Ink');
  };

  handlers.limit_image_ink = async (args) => {
    const limit = await limitFrom(args);
    const ids = Array.isArray(args.ids) ? args.ids.map((v) => jsNum(v, 'ids')) : [];
    let pageIds = [];
    if (Array.isArray(args.pages) && args.pages.length) pageIds = resolvePageRefs(args.pages, parsePageLines(await run(PAGES_SCRIPT))).map((p) => p.id);
    if (!ids.length && !pageIds.length) throw new Error('Say which images: ids (frames or images) or pages');
    const dir = outDir('ink-images');
    // 1. the images, each converted to CMYK in a scratch document sized to it (InDesign's conversion,
    // with the document's CMYK profile), exported as a JPEG at the image's own resolution
    const found = String(await run(`
      var doc = __requireDoc(), out = [], seen = {};
      var gs = [];
      var ids = ${jsJson(ids)}, pids = ${jsJson(pageIds)};
      function addFrom(it) { try { var a = it.allGraphics; for (var k = 0; k < a.length; k++) gs.push(a[k]); if (it.constructor.name === "Image" || it.constructor.name === "PDF" || it.constructor.name === "EPS" || it.constructor.name === "ImportedPage") gs.push(it); } catch (e) {} }
      for (var i = 0; i < ids.length; i++) { var it = __findById(doc, ids[i]); if (!it) throw new Error("Object not found: " + ids[i]); addFrom(it); }
      for (var p = 0; p < pids.length; p++) { var pg = doc.pages.itemByID(pids[p]); var all = pg.allPageItems; for (var q = 0; q < all.length; q++) if (all[q].constructor.name === "Image") gs.push(all[q]); }
      var cmyk = doc.cmykProfile, rgb = doc.rgbProfile;
      for (var g = 0; g < gs.length; g++) {
        var gr = gs[g];
        if (seen[gr.id]) continue;
        seen[gr.id] = 1;
        var kind = gr.constructor.name, lk = null, st = "", file = "", why = "";
        try { lk = gr.itemLink; } catch (e) {}
        if (!lk || !lk.isValid) why = "embedded";
        else { st = String(lk.status); file = lk.filePath; }
        if (!why && kind !== "Image") why = "vector";
        if (!why && st !== "NORMAL") why = "link " + st;
        var clip = false;
        try { clip = gr.clippingPath.clippingType !== ClippingPathType.NONE; } catch (e) {}
        if (!why && clip && !${args.force ? 'true' : 'false'}) why = "clipping";
        var ppi = 0;
        try { ppi = Math.round(gr.actualPpi[0]); } catch (e) {}
        var jpg = "";
        if (!why) {
          jpg = ${jsStr(dir + path.sep)} + "img-" + gr.id + ".jpg";
          var tmp = app.documents.add(false);
          try {
            try { tmp.cmykProfile = cmyk; tmp.rgbProfile = rgb; } catch (e) {}
            tmp.viewPreferences.horizontalMeasurementUnits = MeasurementUnits.POINTS;
            tmp.viewPreferences.verticalMeasurementUnits = MeasurementUnits.POINTS;
            tmp.documentPreferences.facingPages = false;
            var placed = tmp.pages[0].place(File(file))[0];
            var fr = placed.parent, gb = placed.geometricBounds;
            var w = gb[3] - gb[1], h = gb[2] - gb[0];
            tmp.documentPreferences.pageWidth = w; tmp.documentPreferences.pageHeight = h;
            tmp.marginPreferences.top = tmp.marginPreferences.left = tmp.marginPreferences.bottom = tmp.marginPreferences.right = 0;
            try { tmp.documentPreferences.documentBleedUniformSize = true; tmp.documentPreferences.documentBleedTopOffset = 0; } catch (e) {}
            fr.geometricBounds = [0, 0, h, w];
            placed.geometricBounds = [0, 0, h, w];
            var j = app.jpegExportPreferences;
            j.exportResolution = Math.max(36, Math.min(2400, ppi || 300));
            j.jpegColorSpace = JpegColorSpaceEnum.CMYK;
            j.jpegQuality = JPEGOptionsQuality.MAXIMUM;
            try { j.jpegRenderingStyle = JPEGOptionsFormat.BASELINE_ENCODING; } catch (e) {}
            try { j.antiAlias = false; } catch (e) {}
            j.useDocumentBleeds = false;
            j.jpegExportRange = ExportRangeOrAllPages.EXPORT_ALL;
            j.exportingSpread = false;
            tmp.exportFile(ExportFormat.JPG, File(jpg), false);
            ppi = j.exportResolution;
          } catch (e) { why = "conversion failed: " + e.message; }
          finally { tmp.close(SaveOptions.NO); }
        }
        out.push([gr.id, kind, file, why, ppi, jpg].join("\\t"));
      }
      out.join("\\n");
    `)).split('\n').filter(Boolean).map((l) => { const [id, kind, file, why, ppi, jpg] = l.split('\t'); return { id: Number(id), kind, file, why, ppi: Number(ppi), jpg }; });
    if (!found.length) throw new Error('No placed image found');
    // 2. each image measured, limited and written as a CMYK TIFF next to the original
    const done = [], skipped = [], within = [], relink = [];
    for (const im of found) {
      const name = im.file ? path.basename(im.file) : `#${im.id}`;
      if (im.why) { skipped.push(`${name} (#${im.id}): ${im.why}`); continue; }
      if (!fs.existsSync(im.jpg)) { skipped.push(`${name} (#${im.id}): no conversion`); continue; }
      const cmyk = decodeCmykJpeg(fs.readFileSync(im.jpg));
      const st = coverageStats(cmyk, limit);
      if (st.max <= limit) { within.push(`${name}: max ${st.max} %`); continue; }
      if (args.dryRun) { done.push(`${name} (#${im.id}): max ${st.max} %, ${st.overPct} % of the image above ${limit} %`); continue; }
      limitPixels(cmyk, limit);
      const ext = path.extname(im.file), base = path.join(path.dirname(im.file), `${path.basename(im.file, ext)}_tac${limit}`);
      let target = `${base}.tif`, k = 2;
      while (fs.existsSync(target)) target = `${base}-${k++}.tif`;
      const safe = ctx.resolvePath(target, 'image file');
      fs.writeFileSync(safe, encodeCmykTiff({ ...cmyk, ppi: im.ppi }));
      relink.push({ id: im.id, file: safe });
      done.push(`${name} (#${im.id}): max ${st.max} % → ${coverageStats(cmyk, limit).max} %, written ${safe}`);
    }
    // 3. the links point at the new files (same size and crop: same pixels per inch)
    if (relink.length) {
      const res = String(await run(`
        var doc = __requireDoc(), todo = ${jsJson(relink)}, out = [];
        for (var i = 0; i < todo.length; i++) {
          var gr = __findById(doc, todo[i].id);
          if (!gr) { out.push(todo[i].id + ": not found"); continue; }
          var b0 = gr.geometricBounds;
          gr.itemLink.relink(File(todo[i].file));
          try { gr = __findById(doc, todo[i].id) || gr; } catch (e) {}
          var b1 = null;
          try { b1 = doc.links.itemByName(File(todo[i].file).name).parent.geometricBounds; } catch (e) {}
          if (b1 && (Math.abs(b1[2] - b1[0] - (b0[2] - b0[0])) > 0.5 || Math.abs(b1[3] - b1[1] - (b0[3] - b0[1])) > 0.5)) out.push(todo[i].id + ": size changed, check the crop");
        }
        out.join("\\n");
      `));
      if (res.trim()) done.push(...res.trim().split('\n'));
    }
    const head = args.dryRun
      ? `${done.length} image(s) above ${limit} % (dry run, nothing changed)`
      : `${relink.length} image(s) brought under ${limit} % and relinked to the new files (the originals are unchanged)`;
    const parts = [`${head}:`, ...done.map((l) => `  ${l}`)];
    if (within.length) parts.push(`Already under ${limit} %: ${within.join(', ')}`);
    if (skipped.length) parts.push(`Skipped: ${skipped.join('; ')}${skipped.some((s) => /vector/.test(s)) ? ' (vector files: fix the colours in the source file, or export the PDF converted to a destination profile that has this limit)' : ''}${skipped.some((s) => /clipping/.test(s)) ? ' (force: true converts them; their transparency becomes white)' : ''}`);
    return respond(parts.join('\n'), 'Limit Image Ink');
  };

  return { definitions, handlers };
}
