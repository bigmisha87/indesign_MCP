// PNG export of pages, one round trip, for the tools that draw on pages (view-tools, composition-tools).
// jobsExpr: an ES3 expression giving [{ i: 0-based page index, f: file }]; bleed: the page with its
// bleed around it (decorateBleed then darkens it and draws the trim). Runs inside a script that has
// `doc` (the runtime's __exportShown shows a hidden spread for its export).
export const renderJs = (jobsExpr, resolution, bleed = false) => `
    var jobs = ${jobsExpr};
    var prefs = app.pngExportPreferences;
    prefs.exportResolution = ${resolution};
    try { prefs.transparentBackground = false; } catch (e) {}
    prefs.useDocumentBleeds = ${bleed ? 'true' : 'false'};
    prefs.pngExportRange = ExportRangeOrAllPages.EXPORT_RANGE;
    prefs.exportingSpread = false;
    for (var j = 0; j < jobs.length; j++) {
      prefs.pageString = "+" + (jobs[j].i + 1);
      __exportShown(doc, doc.pages[jobs[j].i], ExportFormat.PNG_FORMAT, File(jobs[j].f));
    }`;
