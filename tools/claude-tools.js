// INDESIGN.CLAUDE.MCP additions, the same ideas as AE.CLAUDE.MCP:
//
//   check_bridge  is InDesign reachable, which version, which documents are open
//   see_page      the page as an image plus what is wrong on it (overset text, empty frames,
//                 items off the page), to check work by eye
//   batch         many tool calls in one round trip, with a per-step report that says exactly
//                 which step failed
//   undo          undo the last N steps this server made (only steps named "Claude: ...")

import { UNDO_PREFIX, withoutUndoGroup } from '../lib/undo-context.js';
import { TOOL_PREFIX } from '../lib/prefix.js';

const strip = (name) => (name.startsWith(TOOL_PREFIX) ? name.slice(TOOL_PREFIX.length) : name);

export function createClaudeTools(ctx) {
  const definitions = [
    {
      name: 'check_bridge',
      modifies: false,
      description: 'Run first. Checks that InDesign answers: its name and version, the open documents (name, pages, saved or not), how long a call takes, and whether a dialog is blocking it.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'see_page',
      modifies: false,
      description: 'Look at a page: returns the page as an image plus a short list of what is wrong on it (overset text, empty frames, items outside the page and bleed). Use it after every visual change: wrong colours, clipped text and broken Hebrew show only in the image.',
      inputSchema: {
        type: 'object',
        properties: {
          pageIndex: { type: 'number', description: 'Page index (0-based)', default: 0 },
          resolution: { type: 'number', description: 'Resolution in dpi (10-600). 100 reads body text; 150 for small print', default: 100 },
          includeBleed: { type: 'boolean', description: 'Show the bleed around the page', default: false },
        },
      },
    },
    {
      name: 'batch',
      modifies: false,
      description: 'Run several tool calls in one go, in order. Each step is { tool, args } with any tool name of this server (with or without the indclaude_ prefix). Returns one line per step (ok / failed with the reason) and every image the steps produced. Stops at the first failure unless continueOnError. Each modifying step is its own step in Edit > Undo; undo({ steps }) takes several back.',
      inputSchema: {
        type: 'object',
        properties: {
          steps: {
            type: 'array',
            description: 'The calls, in order',
            items: { type: 'object', properties: { tool: { type: 'string' }, args: { type: 'object' } }, required: ['tool'] },
          },
          continueOnError: { type: 'boolean', description: 'Keep going after a failed step', default: false },
        },
        required: ['steps'],
      },
    },
    {
      name: 'undo',
      modifies: false,
      description: 'Undo the last steps this server made in the active document (Edit > Undo). Only undoes steps named "Claude: ..."; stops at the first step someone else made, so the user\'s own work is never undone.',
      inputSchema: {
        type: 'object',
        properties: {
          steps: { type: 'number', description: 'How many steps to undo (1-50)', default: 1 },
        },
      },
    },
    {
      name: 'create_outlines',
      modifies: true,
      description: 'Turn a text frame into vector shapes (Type > Create Outlines): the text becomes one compound shape, which can then hold a photo (place_image_in_shape: "image inside the letters") or take a fill, stroke or gradient. The text is no longer editable afterwards. Optional x/y/width/height (mm) stretch the shape to an exact box, e.g. to match a reference layout. Returns the new shape id.',
      inputSchema: {
        type: 'object',
        properties: {
          frameId: { type: 'number', description: 'Id of the text frame to outline' },
          keepText: { type: 'boolean', description: 'Keep the original text frame as well (hidden behind the shapes)', default: false },
          x: { type: 'number', description: 'Left edge of the outlines in mm (with y, width, height)' },
          y: { type: 'number', description: 'Top edge in mm' },
          width: { type: 'number', description: 'Width in mm' },
          height: { type: 'number', description: 'Height in mm' },
        },
        required: ['frameId'],
      },
    },
  ];

  const handlers = {
    async check_bridge() {
      const t = Date.now();
      const raw = await ctx.run(`
var o = [app.name + " " + app.version, "documents: " + app.documents.length];
for (var i = 0; i < app.documents.length; i++) {
  var d = app.documents[i];
  o.push("- " + d.name + ": " + d.pages.length + " pages" + (d.saved ? "" : ", not saved yet") + (d.modified ? ", unsaved changes" : "") + (d === app.activeDocument ? " (active)" : ""));
}
o.join("\\n")`);
      return ctx.respond(`InDesign answers (${Date.now() - t} ms):\n${raw}`, 'Check Bridge');
    },

    async see_page(a) {
      const pageIndex = a.pageIndex === undefined ? 0 : ctx.jsNum(a.pageIndex, 'pageIndex');
      const resolution = a.resolution === undefined ? 100 : a.resolution;
      const img = await ctx.tools.call('render_preview', { pageIndex, resolution, includeBleed: !!a.includeBleed });
      const report = await ctx.run(`
var doc = app.activeDocument, pg = doc.pages[${pageIndex}];
if (!pg || !pg.isValid) throw new Error("No page with index ${pageIndex} (the document has " + doc.pages.length + " pages)");
var b = pg.bounds, bl = doc.documentPreferences.documentBleedTopOffset || 0, out = [], items = pg.allPageItems;
for (var i = 0; i < items.length; i++) {
  var it = items[i], nm = it.constructor.name + " " + it.id;
  try {
    if (nm.indexOf("TextFrame") === 0) {
      if (it.overflows) out.push("overset text: " + nm);
      else if (it.parentStory.contents === "" ) out.push("empty text frame: " + nm);
    }
    if ((nm.indexOf("Rectangle") === 0 || nm.indexOf("Oval") === 0 || nm.indexOf("Polygon") === 0) && it.allGraphics.length === 0 && it.contentType === ContentType.GRAPHIC_TYPE) out.push("empty graphic frame: " + nm);
    var g = it.geometricBounds;
    if (it.parent.constructor.name === "Spread" || it.parent.constructor.name === "Page") {
      if (g[2] < b[0] - bl || g[0] > b[2] + bl || g[3] < b[1] - bl || g[1] > b[3] + bl) out.push("outside page and bleed: " + nm);
    }
  } catch (e) {}
}
"page " + pg.name + " of " + doc.pages.length + ", " + items.length + " items" + (out.length ? "\\n" + out.join("\\n") : "\\nno overset text, empty frames or stray items")`);
      return { content: [...(img.content || []), { type: 'text', text: `See Page: ${report}` }] };
    },

    async batch(a) {
      if (!Array.isArray(a.steps) || !a.steps.length) throw new Error('steps is empty');
      if (a.steps.length > 100) throw new Error('At most 100 steps per batch');
      const lines = [], images = [];
      let failed = 0;
      for (let i = 0; i < a.steps.length; i++) {
        const step = a.steps[i] || {};
        const name = strip(String(step.tool || ''));
        if (name === 'batch') { lines.push(`${i + 1}. batch: a batch cannot hold another batch`); failed++; if (!a.continueOnError) break; continue; }
        try {
          const r = await ctx.tools.call(name, step.args || {});
          const text = (r?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join(' ').replace(/\s+/g, ' ');
          for (const c of r?.content || []) if (c.type === 'image') images.push(c);
          if (r?.isError) throw new Error(text);
          lines.push(`${i + 1}. ${name}: ok — ${text.slice(0, 400)}`);
        } catch (e) {
          failed++;
          lines.push(`${i + 1}. ${name}: FAILED — ${e.message}`);
          if (!a.continueOnError) { lines.push(`Stopped at step ${i + 1}; steps ${i + 2}-${a.steps.length} did not run.`); break; }
        }
      }
      const head = failed ? `${failed} step(s) failed.` : `All ${a.steps.length} steps ok.`;
      return { content: [{ type: 'text', text: `Batch: ${head}\n${lines.join('\n')}` }, ...images], ...(failed ? { isError: true } : {}) };
    },

    async create_outlines(a) {
      const id = ctx.jsNum(a.frameId, 'frameId');
      const box = ['x', 'y', 'width', 'height'].filter((k) => a[k] !== undefined);
      if (box.length && box.length !== 4) throw new Error('Give all of x, y, width and height (mm), or none');
      const gb = box.length ? [ctx.jsNum(a.y, 'y'), ctx.jsNum(a.x, 'x'), ctx.jsNum(a.y, 'y') + ctx.jsNum(a.height, 'height'), ctx.jsNum(a.x, 'x') + ctx.jsNum(a.width, 'width')] : null;
      if (gb && (gb[2] <= gb[0] || gb[3] <= gb[1])) throw new Error('width and height must be positive');
      const raw = await ctx.run(`
var doc = __requireDoc();
var f = doc.pageItems.itemByID(${id});
if (!f.isValid) throw new Error("No object with id ${id}");
f = f.getElements()[0];
if (f.constructor.name !== "TextFrame") throw new Error("Object ${id} is a " + f.constructor.name + ", not a text frame");
if (f.overflows) throw new Error("Text frame ${id} has overset text: make it fit first, or the hidden text would be lost");
var r = f.createOutlines(${a.keepText ? 'false' : 'true'});
if (!r.length) throw new Error("The frame had no text to outline");
var shape = r[0];
if (r.length > 1) { var g = []; for (var i = 0; i < r.length; i++) g.push(r[i]); shape = doc.groups.add(g); }
${gb ? `shape.geometricBounds = ${ctx.jsJson(gb)};` : ''}
var b = shape.geometricBounds;
"Outlines created: id=" + shape.id + " (" + shape.constructor.name + ", " + (shape.paths ? shape.paths.length + " path(s)" : r.length + " shapes grouped") + ") at x " + __r(b[1]) + " y " + __r(b[0]) + " mm, " + __r(b[3] - b[1]) + " x " + __r(b[2] - b[0]) + " mm. The text is now shapes: place_image_in_shape({ shapeId: " + shape.id + " }) puts a photo inside the letters."`);
      return ctx.respond(raw, 'Create Outlines');
    },

    async undo(a) {
      const steps = a.steps === undefined ? 1 : ctx.jsNum(a.steps, 'steps');
      if (steps < 1 || steps > 50) throw new Error('steps must be 1-50');
      const raw = await withoutUndoGroup(() => ctx.run(`
var doc = app.activeDocument, done = [], stop = "";
for (var i = 0; i < ${steps}; i++) {
  var name = doc.undoName;
  if (!name) { stop = "nothing left to undo"; break; }
  if (name.indexOf(${ctx.jsStr(UNDO_PREFIX)}) !== 0) { stop = "next step is not ours: \\"" + name + "\\""; break; }
  doc.undo(); done.push(name);
}
done.length + " undone" + (done.length ? ": " + done.join(", ") : "") + (stop ? "; stopped: " + stop : "")`));
      return ctx.respond(raw, 'Undo');
    },
  };

  return { definitions, handlers };
}
