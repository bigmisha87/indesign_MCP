// Output: PDF, images, EPUB, package, preflight.
//
// Moved out of index.js: each tool declares its schema, whether it modifies the document
// (`modifies`) and its handler in this one file. Handlers reach the tool context (run, respond,
// jsStr, jsNum, frameExpr…, lib/tool-context.js) through `this`.

import { has } from '../lib/tool-context.js';
import { PAGES_SCRIPT, parsePageLines, resolvePageRefs } from './review-tools.js';

export function createExportTools(ctx) {
  const definitions = [
    {
      name: 'export_pdf',
      modifies: false,
      paths: ['filePath'],
      overwrites: 'filePath',
      description: 'Export the active document as PDF. preset: Print/HighQualityPrint = [High Quality Print], Web/SmallestFileSize = [Smallest File Size], PressQuality = [Press Quality], PDFX1a/PDFX3/PDFX4 = the PDF/X presets, or the exact name of any PDF preset in InDesign. includeBleed uses the document bleed; includeSlug the slug. Overwriting an existing file needs confirmDestructive.',
      inputSchema: {
        type: 'object',
        properties: {
          openAfterExport: { type: 'boolean', description: 'Open the PDF in the viewer after exporting (only when the user asks)', default: false },
          filePath: { type: 'string', description: 'Output PDF file path' },
          preset: { type: 'string', description: 'Preset alias or exact PDF preset name', default: 'HighQualityPrint' },
          pageRange: { type: 'string', description: 'Pages, e.g. "1", "2-3", "1,3-5" or "all"', default: 'all' },
          layout: { type: 'string', description: 'Only the pages of this alternate layout (pageRange then counts within it: "1-2" = its first two pages)' },
          includeBleed: { type: 'boolean', description: 'Use the document bleed', default: false },
          includeSlug: { type: 'boolean', description: 'Include the slug area', default: false },
          includeHiddenSpreads: { type: 'boolean', description: 'Also export pages on spreads hidden in the Pages panel (shown for the export, hidden again); by default they are left out and listed', default: false },
          confirmDestructive: { type: 'boolean', description: 'Required only when the file already exists (it is overwritten)', default: false },
        },
        required: ['filePath'],
      },
    },
    {
      name: 'export_images',
      modifies: false,
      paths: ['folderPath'],
      overwrites: 'folderPath',
      description: 'Export pages as PNG or JPEG, one file per page: <folder>/<documentname>_page<N>.<ext>. The folder is created if missing. Returns the list of files written.',
      inputSchema: {
        type: 'object',
        properties: {
          folderPath: { type: 'string', description: 'Output folder path' },
          format: { type: 'string', enum: ['PNG', 'JPEG'], default: 'PNG' },
          resolution: { type: 'number', description: 'Export resolution in dpi (e.g. 72, 100, 300)', default: 300 },
          pageRange: { type: 'string', description: 'Pages, e.g. "1", "2-3", "1,3-5" or "all"', default: 'all' },
          layout: { type: 'string', description: 'Only the pages of this alternate layout (pageRange then counts within it)' },
          includeBleed: { type: 'boolean', description: 'Include the document bleed', default: false },
          includeHiddenSpreads: { type: 'boolean', description: 'Also export pages on spreads hidden in the Pages panel (shown for the export, hidden again); by default they are left out and listed', default: false },
          confirmDestructive: { type: 'boolean', description: 'Required only when the folder already holds files', default: false },
        },
        required: ['folderPath'],
      },
    },
    {
      name: 'export_epub',
      modifies: false,
      paths: ['filePath'],
      overwrites: 'filePath',
      description: 'Export document as EPUB',
      inputSchema: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Output EPUB file path' },
          version: { type: 'string', enum: ['EPUB2', 'EPUB3'], default: 'EPUB3' },
          imageFormat: { type: 'string', enum: ['AUTOMATIC', 'PNG', 'JPEG', 'GIF'], description: 'Image conversion', default: 'AUTOMATIC' },
          confirmDestructive: { type: 'boolean', description: 'Required only when the file already exists (it is overwritten)', default: false },
        },
        required: ['filePath'],
      },
    },
    {
      name: 'package_document',
      modifies: false,
      paths: ['folderPath'],
      overwrites: 'folderPath',
      description: 'Package document for print production',
      inputSchema: {
        type: 'object',
        properties: {
          folderPath: { type: 'string', description: 'Output folder path' },
          includeLinkedFiles: { type: 'boolean', description: 'Include linked files', default: true },
          includeFonts: { type: 'boolean', description: 'Include fonts', default: true },
          createReport: { type: 'boolean', description: 'Create packaging report', default: true },
          confirmDestructive: { type: 'boolean', description: 'Required only when the folder already holds files', default: false },
        },
        required: ['folderPath'],
      },
    },
    {
      name: 'preflight_document',
      modifies: false,
      description: 'Check the document before print: InDesign\'s preflight (profile, default the first one: missing fonts and links, overset text, resolution… with the page and the problem as InDesign words it), then by object with its id, for the fix: missing links (relink_graphic), modified links, overset text frames (how many characters), and filled frames or images that stop at the trim or just short of it instead of going into the bleed (set_object_geometry). pages: only those pages ("7", "+2", "Layout:3").',
      inputSchema: {
        type: 'object',
        properties: {
          profile: { type: 'string', description: 'Preflight profile name (default: the first profile, usually [Standard] / [Basic])' },
          pages: { type: 'array', items: { type: 'string' }, description: 'Only these pages (default: the whole document)' },
        },
      },
    },
  ];

  const self = Object.assign(Object.create(ctx), {
    // "1-3,5" / "all" -> array of 1-based page numbers, or null for all pages
    parsePageRange(pageRange) {
      if (pageRange === undefined || pageRange === null || String(pageRange).trim().toLowerCase() === 'all') return null;
      const pages = [];
      for (const part of String(pageRange).split(',')) {
        const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
        if (!m) throw new Error(`Invalid pageRange: ${pageRange} (use e.g. "1", "2-3", "1,3-5" or "all")`);
        const from = Number(m[1]);
        const to = m[2] ? Number(m[2]) : from;
        if (from < 1 || to < from) throw new Error(`Invalid pageRange: ${pageRange}`);
        for (let i = from; i <= to; i++) pages.push(i);
      }
      return pages;
    },

    // pageRange within an alternate layout -> 1-based positions in the document
    async layoutPositions(layout, pageRange) {
      const out = String(await this.run(`
        var doc = __requireDoc();
        var name = ${this.jsStr(layout)}, pos = [], names = {};
        for (var i = 0; i < doc.pages.length; i++) {
          var l = "";
          try { l = doc.pages[i].appliedAlternateLayout.alternateLayout; } catch (e) {}
          names[l] = 1;
          if (l === name) pos.push(i + 1);
        }
        if (!pos.length) { var ls = []; for (var k in names) ls.push(k); throw new Error("Layout not found: " + name + ". Layouts: " + ls.join(", ")); }
        pos.join(",");
      `));
      const all = out.split(',').map(Number);
      const wanted = this.parsePageRange(pageRange);
      if (!wanted) return all;
      return wanted.map((k) => {
        if (k > all.length) throw new Error(`Layout ${layout} has ${all.length} pages (pageRange ${pageRange})`);
        return all[k - 1];
      });
    },

    // [1,2,3,5] -> "+1-+3,+5"
    absoluteRange(positions) {
      const parts = [];
      let start = positions[0], prev = positions[0];
      for (const n of [...positions.slice(1), null]) {
        if (n !== null && n === prev + 1) { prev = n; continue; }
        parts.push(start === prev ? `+${start}` : `+${start}-+${prev}`);
        start = prev = n;
      }
      return parts.join(',');
    },

    async exportPDF(args) {
      const { filePath, preset = 'HighQualityPrint', pageRange = 'all', includeBleed = false, includeSlug = false } = args;

      const validatedPath = filePath;
      this.parsePageRange(pageRange); // validate early

      const aliases = {
        Print: '[High Quality Print]',
        HighQualityPrint: '[High Quality Print]',
        PressQuality: '[Press Quality]',
        Web: '[Smallest File Size]',
        SmallestFileSize: '[Smallest File Size]',
        PDFX1a: '[PDF/X-1a:2001]',
        PDFX3: '[PDF/X-3:2002]',
        PDFX4: '[PDF/X-4:2008]',
      };
      const presetName = aliases[preset] || preset;
      // Localised InDesign versions translate these three built-in preset names ("[Qualité supérieure]" ...),
      // so when the English name is missing they are recognised by their settings instead
      const fingerprints = {
        '[High Quality Print]': 'p.colorBitmapSamplingDPI >= 250 && p.pdfColorSpace === PDFColorSpace.UNCHANGED_COLOR_SPACE',
        '[Press Quality]': 'p.colorBitmapSamplingDPI >= 250 && p.pdfColorSpace === PDFColorSpace.REPURPOSE_CMYK',
        '[Smallest File Size]': 'p.colorBitmapSamplingDPI < 200',
      };
      const fingerprint = fingerprints[presetName];
      // Page numbers are positions in the document (1 = first page); they are sent to InDesign as absolute
      // page numbers ("+2-+3"), so custom numbering, sections and repeated page names cannot change the meaning.
      const positions = has(args.layout) ? await this.layoutPositions(args.layout, pageRange) : this.parsePageRange(pageRange);
      const rangeString = positions === null ? '' : this.absoluteRange(positions);

      const script = `
        var doc = __requireDoc();
        var base = app.pdfExportPresets.itemByName(${this.jsStr(presetName)});
        ${fingerprint ? `if (!base.isValid) {
          for (var j = 0; j < app.pdfExportPresets.length; j++) {
            var p = app.pdfExportPresets[j];
            if (p.name.charAt(0) !== "[" || p.standardsCompliance !== PDFXStandards.NONE) continue;
            if (${fingerprint}) { base = p; break; }
          }
        }` : ''}
        if (!base.isValid) {
          var names = [];
          for (var i = 0; i < app.pdfExportPresets.length; i++) names.push(app.pdfExportPresets[i].name);
          throw new Error("PDF preset not found: " + ${this.jsStr(presetName)} + ". Available: " + names.join(", "));
        }
      
        // A preset overrides the export preferences (including bleed and slug), so export with a
        // temporary copy of it that carries the bleed/slug settings. Page range is a preference.
        var TMP = "__indesign_mcp_tmp__";
        var old = app.pdfExportPresets.itemByName(TMP);
        if (old.isValid) old.remove();
        var tmp = app.pdfExportPresets.add({ name: TMP });
        var pdfFile = File(${this.jsStr(validatedPath)});
        if (!pdfFile.parent.exists) pdfFile.parent.create();
        // InDesign's "View PDF after Exporting" would open a PDF viewer on every export (Acrobat
        // stops at its limit of open files), and the viewer then locks the file for the next
        // export: off unless asked. It is an application setting, presets do not carry it; the
        // user's own setting is given back after the export
        var __view = null;
        try { __view = app.pdfExportPreferences.viewPDF; app.pdfExportPreferences.viewPDF = ${args.openAfterExport ? 'true' : 'false'}; } catch (e) { __view = null; }
        try {
          tmp.properties = base.properties;
          tmp.name = TMP;
          tmp.useDocumentBleedWithPDF = ${includeBleed ? 'true' : 'false'};
          tmp.includeSlugWithPDF = ${includeSlug ? 'true' : 'false'};
          ${rangeString ? `app.pdfExportPreferences.pageRange = ${this.jsStr(rangeString)};` : 'app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;'}
          // spreads hidden in the Pages panel are left out of the PDF unless includeHiddenSpreads
          var __hiddenNames = __hiddenPages(doc), __shown = [];
          ${args.includeHiddenSpreads ? 'for (var hs = 0; hs < doc.spreads.length; hs++) if (__spreadHidden(doc.spreads[hs])) { doc.spreads[hs].spreadHidden = false; __shown.push(doc.spreads[hs]); }' : ''}
          try { doc.exportFile(ExportFormat.PDF_TYPE, pdfFile, false, tmp); }
          finally { for (var hs2 = 0; hs2 < __shown.length; hs2++) { try { __shown[hs2].spreadHidden = true; } catch (e) {} } }
        } finally {
          try { tmp.remove(); } catch (e) {}
          if (__view !== null) { try { app.pdfExportPreferences.viewPDF = __view; } catch (e) {} }
        }
        if (!pdfFile.exists) throw new Error("PDF export did not create the file");
        "PDF exported: " + pdfFile.fsName + " (requested preset " + ${this.jsStr(preset)} + ", effective preset " + (base.name === ${this.jsStr(presetName)} ? base.name : ${this.jsStr(presetName)} + " = " + base.name) + ", pages " + ${this.jsStr(positions === null ? 'all' : (has(args.layout) ? `layout ${args.layout}, document positions ` + this.absoluteRange(positions).replace(/\+/g, '') : String(pageRange).replace(/\s+/g, '')))} + ", bleed " + ${includeBleed ? '"included"' : '"not included"'} + ", slug " + ${includeSlug ? '"included"' : '"not included"'} + ")" + (__hiddenNames.length ? (__shown.length ? "\\nPages on hidden spreads included: " : "\\nLeft out (spreads hidden in the Pages panel; includeHiddenSpreads: true exports them): pages ") + __hiddenNames.join(", ") : "");
      `;

      const result = await this.run(script);
      return this.respond(result, "Export PDF");
    },

    async exportImages(args) {
      const { folderPath, format = 'PNG', resolution = 300, pageRange = 'all', includeBleed = false } = args;

      const validatedPath = folderPath;
      const fmt = String(format).toUpperCase();
      if (!['PNG', 'JPEG', 'JPG'].includes(fmt)) throw new Error(`Invalid format: ${format} (use PNG or JPEG)`);
      const dpi = this.jsNum(resolution, 'resolution');
      if (dpi < 1 || dpi > 2400) throw new Error(`Invalid resolution: ${resolution} (1-2400 dpi)`);
      const pages = has(args.layout) ? await this.layoutPositions(args.layout, pageRange) : this.parsePageRange(pageRange);

      const script = `
        var doc = __requireDoc();
        var exportFolder = Folder(${this.jsStr(validatedPath)});
        if (!exportFolder.exists && !exportFolder.create()) throw new Error("Cannot create folder: " + exportFolder.fsName);
      
        var isPng = ${fmt === 'PNG' ? 'true' : 'false'};
        var prefs = isPng ? app.pngExportPreferences : app.jpegExportPreferences;
        prefs.exportResolution = ${dpi};
        prefs.useDocumentBleeds = ${includeBleed ? 'true' : 'false'};
        // pageString is ignored (all pages are exported every time) unless the range mode is EXPORT_RANGE
        prefs.exportingSpread = false;
        if (isPng) prefs.pngExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
        else prefs.jpegExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
        var ext = isPng ? ".png" : ".jpg";
        var base = doc.name.replace(/\\.indd$/i, "");
      
        var wanted = ${pages ? this.jsJson(pages) : 'null'};
        if (wanted === null) {
          wanted = [];
          for (var i = 0; i < doc.pages.length; i++) wanted.push(i + 1);
        }
        var written = [], skippedHidden = [];
        for (var k = 0; k < wanted.length; k++) {
          var n = wanted[k];
          if (n > doc.pages.length) throw new Error("Page " + n + " does not exist (document has " + doc.pages.length + " pages)");
          // "+N" = the Nth page of the document, whatever the page names are (numbering start, sections, repeated names)
          prefs.pageString = "+" + n;
          var out = File(exportFolder.fsName + "/" + base + "_page" + n + ext), __pg = doc.pages[n - 1];
          // a page on a hidden spread: skipped and listed, or shown for its export
          if (__spreadHidden(__pg.parent) && !${args.includeHiddenSpreads ? 'true' : 'false'}) { skippedHidden.push(__pg.name); continue; }
          if (!__exportShown(doc, __pg, isPng ? ExportFormat.PNG_FORMAT : ExportFormat.JPG, out)) throw new Error("Export did not create " + out.fsName);
          written.push(out.fsName);
        }
        "Exported " + written.length + " page(s) as ${fmt === 'PNG' ? 'PNG' : 'JPEG'} at ${dpi} dpi (pages: " + wanted.join(", ") + "):\\n" + written.join("\\n") + (skippedHidden.length ? "\\nLeft out (spreads hidden in the Pages panel; includeHiddenSpreads: true exports them): pages " + skippedHidden.join(", ") : "");
      `;

      const result = await this.run(script);
      return this.respond(result, "Export Images");
    },

    async exportEPUB(args) {
      const { filePath, version = 'EPUB3', imageFormat = 'AUTOMATIC' } = args;

      const validatedPath = filePath;
      if (!['EPUB2', 'EPUB3'].includes(version)) throw new Error(`Invalid version: ${version}`);
      if (!['AUTOMATIC', 'PNG', 'JPEG', 'GIF'].includes(imageFormat)) throw new Error(`Invalid imageFormat: ${imageFormat}`);

      const script = `
        var doc = __requireDoc();
        var epubFile = File(${this.jsStr(validatedPath)});
        if (!epubFile.parent.exists) epubFile.parent.create();
        var prefs = doc.epubExportPreferences;
        prefs.version = EpubVersion.${version};
        prefs.imageConversion = ImageConversion.${imageFormat};
        doc.exportFile(ExportFormat.EPUB, epubFile, false);
        if (!epubFile.exists) throw new Error("EPUB export did not create the file");
        "EPUB exported: " + epubFile.fsName + " (" + prefs.version + ", images: ${imageFormat})";
      `;

      const result = await this.run(script);
      return this.respond(result, "Export EPUB");
    },

    async packageDocument(args) {
      const { folderPath, includeLinkedFiles = true, includeFonts = true, createReport = true } = args;

      const validatedPath = folderPath;

      const script = `
        var doc = __requireDoc();
        if (!__hasFile(doc)) throw new Error("Document " + doc.name + " has never been saved. Save it first (save_document with a filePath).");
        var packageFolder = Folder(${this.jsStr(validatedPath)});
        if (!packageFolder.exists && !packageFolder.create()) throw new Error("Cannot create folder: " + packageFolder.fsName);
        // packageForPrint(to, copyingFonts, copyingLinkedGraphics, copyingProfiles, updatingGraphics,
        //                 includingHiddenLayers, ignorePreflightErrors, creatingReport, includeIdml, includePdf,
        //                 versionComments, forceSave)
        doc.packageForPrint(packageFolder, ${includeFonts ? 'true' : 'false'}, ${includeLinkedFiles ? 'true' : 'false'}, true, false, false, true, ${createReport ? 'true' : 'false'}, false, false, "Package created by InDesign MCP Server", false);
        "Document packaged to: " + packageFolder.fsName + " (" + packageFolder.getFiles().length + " items)";
      `;

      const result = await this.run(script);
      return this.respond(result, "Package Document");
    },

    async preflightDocument(args) {
      const { profile } = args;
      const pageIdx = Array.isArray(args.pages) && args.pages.length ? resolvePageRefs(args.pages, parsePageLines(await this.run(PAGES_SCRIPT))).map((p) => p.index) : null;
      const script = `
        var doc = __requireDoc(), onPages = ${this.jsJson(pageIdx)}, out = [], mine = [];
        function inScope(pg) { if (!pg) return false; if (!onPages) return true; for (var i = 0; i < onPages.length; i++) if (onPages[i] === pg.documentOffset) return true; return false; }
        function r1(v) { return Math.round(v * 10) / 10; }
        // InDesign's preflight: category > rule > item (page), the problem in InDesign's words
        var pf = ${profile ? `app.preflightProfiles.itemByName(${this.jsStr(profile)})` : 'app.preflightProfiles[0]'};
        if (!pf.isValid) throw new Error("No preflight profile " + ${this.jsStr(profile || '')} + " (profiles: " + app.preflightProfiles.everyItem().name.join(", ") + ")");
        var proc = app.preflightProcesses.add(doc, pf);
        proc.waitForProcess();
        var agg = proc.aggregatedResults, cat = "", rule = "", names = {};
        if (onPages) for (var q = 0; q < onPages.length; q++) names[doc.pages[onPages[q]].name] = 1;
        try {
          for (var i = 0; i < agg[2].length; i++) {
            var e = agg[2][i], lvl = Number(e[0]);
            if (lvl === 1) cat = String(e[1]).replace(/ \\(\\d+\\)$/, "");
            else if (lvl === 2) rule = String(e[1]).replace(/ \\(\\d+\\)$/, "");
            else {
              var pgName = String(e[2] || ""), info = String(e[3] || "").split("\\n")[0].replace(/^[^:]+:\\s*/, "");
              if (onPages && !names[pgName]) continue;
              out.push("  " + (pgName ? "p." + pgName + " " : "") + cat + " > " + rule + ": " + e[1] + (info ? " (" + info + ")" : ""));
            }
          }
        } finally { proc.remove(); }
        // by object, with the ids the fix needs
        function pageOf(o) { try { return o.parentPage; } catch (e) { return null; } }
        for (var l = 0; l < doc.links.length; l++) {
          var lk = doc.links[l], st = lk.status, g = lk.parent, fr = null;
          try { fr = g.parent; } catch (e) {}
          var pg = fr ? pageOf(fr) : null;
          if (!inScope(pg)) continue;
          // InDesign updates a link's status lazily: a file that is gone is missing now
          var gone = false; try { gone = st !== LinkStatus.LINK_EMBEDDED && !File(lk.filePath).exists; } catch (e) {}
          if (st === LinkStatus.LINK_MISSING || gone) mine.push("  p." + pg.name + " #" + fr.id + " missing link " + lk.name + ": relink_graphic (id + filePath, or folder)");
          else if (st === LinkStatus.LINK_OUT_OF_DATE) mine.push("  p." + pg.name + " #" + fr.id + " modified link " + lk.name + ": the file changed since it was placed (update it in the Links panel, or relink_graphic)");
        }
        var tfs = doc.textFrames.everyItem().getElements();
        for (var t = 0; t < tfs.length; t++) {
          var tf = tfs[t], pg2 = pageOf(tf);
          if (!tf.overflows || !inScope(pg2)) continue;
          var n = 0; try { var ps = tf.parentStory; n = ps.characters.length - (tf.endTextFrame.characters.length ? tf.endTextFrame.characters[-1].index + 1 : 0); } catch (e) {}
          if (tf.nextTextFrame) continue;
          mine.push("  p." + pg2.name + " #" + tf.id + " overset text" + (n > 0 ? ": " + n + " character(s) do not fit" : "") + ": enlarge the frame (set_object_geometry), thread it to another frame or shorten the text");
        }
        // objects with a fill or an image that stop at the trim, or less than 2 mm short of it,
        // on an edge that needs bleed (not the spine of facing pages)
        var dp = doc.documentPreferences, facing = dp.facingPages;
        for (var p = 0; p < doc.pages.length; p++) {
          var page = doc.pages[p];
          if (!inScope(page)) continue;
          var pb = page.bounds, W = pb[3] - pb[1], H = pb[2] - pb[0], side = String(page.side), spineL = facing && side === "RIGHT_HAND", spineR = facing && side === "LEFT_HAND";
          var bl = { top: dp.documentBleedTopOffset, bottom: dp.documentBleedBottomOffset, left: facing ? (spineL ? dp.documentBleedInsideOrLeftOffset : dp.documentBleedOutsideOrRightOffset) : dp.documentBleedInsideOrLeftOffset, right: facing ? (spineR ? dp.documentBleedInsideOrLeftOffset : dp.documentBleedOutsideOrRightOffset) : dp.documentBleedOutsideOrRightOffset };
          var items = page.pageItems.everyItem().getElements();
          for (var k = 0; k < items.length; k++) {
            var o = items[k], filled = false;
            try { filled = o.fillColor && o.fillColor.name !== "None"; } catch (e) {}
            try { if (!filled && o.allGraphics.length) filled = true; } catch (e) {}
            if (!filled || !o.visible) continue;
            var vb = o.visibleBounds, gaps = [];
            var edges = [["top", vb[0], vb[1] < W && vb[3] > 0], ["left", vb[1], vb[0] < H && vb[2] > 0], ["bottom", H - vb[2], vb[1] < W && vb[3] > 0], ["right", W - vb[3], vb[0] < H && vb[2] > 0]];
            for (var ei = 0; ei < 4; ei++) {
              var nm = edges[ei][0], d = edges[ei][1];
              if (!edges[ei][2] || (nm === "left" && spineL) || (nm === "right" && spineR)) continue;
              var b = bl[nm];
              if (d > 0.05 && d < 2) gaps.push(nm + " edge: " + r1(d) + " mm short of the trim");
              else if (d <= 0.05 && b > 0 && d > -b + 0.05) gaps.push(nm + " edge: " + (d > -0.05 ? "stops at the trim" : r1(-d) + " of the " + r1(b) + " mm bleed"));
            }
            if (gaps.length) mine.push("  p." + page.name + " #" + o.id + " " + (o.name || o.constructor.name) + ": " + gaps.join(", ") + ": extend it into the bleed (set_object_geometry)");
          }
        }
        var res = [];
        res.push("Preflight with profile " + pf.name + ": " + (out.length ? out.length + " problem(s)" : "no problem found") + (onPages ? " on the pages asked" : "") + (out.length ? ":" : "."));
        res = res.concat(out);
        res.push(mine.length ? "By object (ids for the fix):" : "By object: no missing or modified link, no overset text, nothing short of the bleed.");
        res = res.concat(mine);
        res.join("\\n");
      `;
      return this.respond(await this.run(script), 'Preflight Document');
    },
  });

  const handlers = {
    export_pdf: (args) => self.exportPDF(args),
    export_images: (args) => self.exportImages(args),
    export_epub: (args) => self.exportEPUB(args),
    package_document: (args) => self.packageDocument(args),
    preflight_document: (args) => self.preflightDocument(args),
  };

  return { definitions, handlers };
}
