// Review comparison: BEFORE and AFTER snapshots of the same pages -> what changed, as a table,
// a summary and review images. One interface, no InDesign and no files:
//
//   const out = await compareSnapshots({ before, after, source, language, sensitivity, crop });
//   out -> { after, diff, images: [{ file, png, caption }], rows, table, summary, title, L }
//
// before / after are page inventories (inventoryScript in tools/review-tools.js). The source
// adapter supplies what the comparison needs beyond them:
//   pageImage(side, pageId)  decoded page render ('before' | 'after'), or null
//   locatePages(objectIds)   ids of the pages where these objects are now (moved out of scope)
//   addPages(pageIds)        inventory pages for those ids, added to AFTER (with their renders)
//   thumbnails(pages)        Map pageId -> small render of the current pages (page map)
//   samePixels(pageId)       optional: true when the before and after renders are identical
//                            (lets unchanged pages skip decoding and diffing)
//   idMoves()                optional: Map oldId -> { id: newId, into: { type, id, name } | null },
//                            objects a tool re-created under a new id (paste_into, move_into_group;
//                            recorded with recordIdMoves): paired under their new id, and shown
//                            as moved into that container instead of removed and added
// The review_compare tool backs it with InDesign and the snapshot folder; tests with images in
// memory. `images[].file` is the file name to write; `after` may have gained pages.

import { encodePng, createImage } from './png.js';
import { blit } from './raster.js';
import {
  diffInventories, groupRows, zoneNotes, lineLabel, drawGuideLines, pixelDiffRegions, pageStructureDiff, buildPageMap, buildMoveComposite, scaleImage, boundsToRect, intersects, buildPageComposite, changeRows, changesTable, labelsFor, cropRectFor, cropImage, decorateBleed, cropBleed, trimRect,
} from './review-diff.js';

const TEXT_PROPS = new Set(['text', 'tableText']);
const MAP_THUMB_H = 160;   // page map thumbnail height (px; pages are rendered at 36 dpi, ~420 px for A4)

// Part of g inside r (grown by pad, clipped to r), or null
const clipRect = (g, r, pad = 0) => {
  const x0 = Math.max(r.x, g.x - pad), y0 = Math.max(r.y, g.y - pad);
  const x1 = Math.min(r.x + r.w, g.x + g.w + pad), y1 = Math.min(r.y + r.h, g.y + g.h + pad);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
};

// Merge regions closer than pad (fine regions -> one visual zone per area)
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

// Remember objects that a tool re-created under new ids (or put in a container), for the review of
// the current task: workflow.idMoves, by snapshot. moves: [{ from, to, into: { type, id, name } | null }]
export function recordIdMoves(workflow, moves) {
  const snap = workflow?.lastSnapshot;
  if (!snap || !moves.length) return;
  workflow.idMoves ||= new Map();
  if (!workflow.idMoves.has(snap)) workflow.idMoves.set(snap, new Map());
  const m = workflow.idMoves.get(snap);
  for (const { from, to, into = null } of moves) {
    // an object moved twice in one task: the first old id keeps pointing at the newest id
    const older = [...m.entries()].find(([, v]) => v.id === from);
    if (older) m.set(older[0], { id: to, into: into || older[1].into });
    else m.set(from, { id: to, into });
  }
}

// BEFORE items re-created under a new id take that id (so the diff pairs them and the rows show the
// id the object has now); returns new id -> container for the objects placed in one
function applyIdMoves(before, moves) {
  const into = new Map();
  if (!moves?.size) return into;
  for (const [from, v] of moves) if (v.into) into.set(v.id, v.into);
  for (const page of before.pages || []) {
    for (const it of page.items || []) {
      if (moves.has(it.id)) it.id = moves.get(it.id).id;
      // members of a re-created group: their group is the new one
      if (it.group !== undefined && moves.has(it.group)) it.group = moves.get(it.group).id;
    }
  }
  return into;
}

// With alternate layouts page names repeat from one layout to the next: pages are named
// "Layout:page" in images, captions and rows (from the document's page list)
function labelPages(inv) {
  const all = inv?.document?.allPages || [];
  if (new Set(all.map((p) => p.layout).filter(Boolean)).size < 2) return;
  const layoutOf = new Map(all.map((p) => [p.id, p.layout]));
  for (const p of inv.pages || []) {
    const l = layoutOf.get(p.id);
    if (l && !String(p.name).startsWith(`${l}:`)) p.name = `${l}:${p.name}`;
  }
}

// Paragraph / character styles whose definition changed: name -> { scope, before, after } (changed keys only)
function changedStyles(docChanges) {
  const out = new Map();
  for (const d of docChanges) {
    if (d.kind !== 'modified' || (d.scope !== 'pstyle' && d.scope !== 'cstyle')) continue;
    const keys = [...new Set([...Object.keys(d.before || {}), ...Object.keys(d.after || {})])].filter((k) => JSON.stringify(d.before?.[k]) !== JSON.stringify(d.after?.[k]));
    out.set(`${d.scope}:${d.name}`, { scope: d.scope, name: d.name, before: Object.fromEntries(keys.map((k) => [k, d.before?.[k] ?? '—'])), after: Object.fromEntries(keys.map((k) => [k, d.after?.[k] ?? '—'])) });
  }
  return out;
}

// Changed pages -> one unit per spread: the pages of that spread present on both sides, in page
// order, their images side by side (top-aligned) and their zones shifted onto the joined image
function spreadUnits(changed, before, after, pageImage) {
  const spreadOf = new Map([...(before.document?.allPages || []), ...(after.document?.allPages || [])].map((p) => [p.id, p.spread]));
  const byId = (inv) => new Map((inv.pages || []).map((p) => [p.id, p]));
  const bIds = byId(before), aIds = byId(after);
  const groups = new Map();
  for (const u of changed) {
    const sp = spreadOf.get(u.pid);
    const key = sp === undefined || sp === null ? `page:${u.pid}` : `spread:${sp}`;
    if (!groups.has(key)) groups.set(key, { sp, list: [] });
    groups.get(key).list.push(u);
  }
  const out = [];
  for (const { sp, list } of groups.values()) {
    const mates = sp === undefined || sp === null ? [] : [...new Set([...(after.document?.allPages || []), ...(before.document?.allPages || [])].filter((p) => p.spread === sp).map((p) => p.id))];
    const ids = mates.filter((id) => bIds.has(id) && aIds.has(id));
    for (const u of list) if (!ids.includes(u.pid)) ids.push(u.pid);
    const pages = ids.map((id) => aIds.get(id) || bIds.get(id)).sort((x, y) => x.index - y.index);
    if (pages.length < 2) { out.push({ ...list[0], pages }); continue; }
    const side = (key, zonesKey) => {
      const parts = pages.map((p) => {
        const u = list.find((x) => x.pid === p.id);
        return { img: u ? u[key] : decorateBleed(pageImage(key === 'imgB' ? 'before' : 'after', p.id)), zones: u ? u[zonesKey] : [] };
      });
      if (parts.some((x) => !x.img)) return null;
      // pages rendered with bleed meet at the spine: each keeps only its outer bleed
      parts.forEach((part, i) => {
        const { img, dx } = cropBleed(part.img, { left: i > 0, right: i < parts.length - 1 });
        part.img = img;
        // zones keep to the page's part of the spread (an object across the fold has one per page)
        part.zones = part.zones.map((z) => {
          const x0 = Math.max(0, z.rect.x - dx), x1 = Math.min(img.width, z.rect.x - dx + z.rect.w);
          return x1 > x0 ? { ...z, rect: { ...z.rect, x: x0, w: x1 - x0 } } : null;
        }).filter(Boolean);
      });
      const w = parts.reduce((t, x) => t + x.img.width, 0), h = Math.max(...parts.map((x) => x.img.height));
      const img = createImage(w, h, [255, 255, 255, 255]);
      const zones = [];
      let x0 = 0;
      for (const part of parts) {
        blit(part.img, img, x0, 0);
        for (const z of part.zones) zones.push({ ...z, rect: { ...z.rect, x: z.rect.x + x0 } });
        x0 += part.img.width;
      }
      return { img, zones };
    };
    const b = side('imgB', 'beforeZones'), a = side('imgA', 'afterZones');
    // a page without its image on one side: the pages stay apart
    if (!b || !a) { for (const u of list) out.push({ ...u, pages: [u.pa || u.pb] }); continue; }
    out.push({ pid: pages[0].id, pb: bIds.get(pages[0].id), pa: aIds.get(pages[0].id), imgB: b.img, imgA: a.img, beforeZones: b.zones, afterZones: a.zones, pages });
  }
  return out;
}

const SENSITIVITY = { low: { threshold: 60, minPixels: 6 }, normal: { threshold: 40, minPixels: 3 }, high: { threshold: 20, minPixels: 1 } };

export async function compareSnapshots({ before, after, source, language = 'fr', sensitivity = 'normal', crop = true, unit = before.unit || 'page', include = 'agent' }) {
  const L = labelsFor(language);
  const fr = L === labelsFor('fr');
  const sens = SENSITIVITY[sensitivity] || SENSITIVITY.normal;

  const placedInto = applyIdMoves(before, source.idMoves ? source.idMoves() : null);
  labelPages(before); labelPages(after);
  let diff = diffInventories(before, after);
  // Objects missing from the scope may have moved to a page outside it: find their page and
  // add it to AFTER, so they show as moved instead of removed
  const missing = diff.changes.filter((c) => c.kind === 'removed').map((c) => c.id);
  if (missing.length) {
    const found = await source.locatePages(missing);
    const extra = [...new Set(found)].filter((pid) => !after.pages.some((p) => p.id === pid));
    if (extra.length) {
      after.pages.push(...(await source.addPages(extra)));
      labelPages(after);
      diff = diffInventories(before, after);
    }
  }
  // Objects a tool put into a shape or a group: one "moved into" change each
  for (const [id, into] of placedInto) {
    const c = diff.changes.find((x) => x.id === id);
    const prop = { prop: 'into', before: null, after: into };
    // "moved into" says it all: the group change of the same object is not repeated
    if (c && c.kind === 'modified') c.props = [prop, ...c.props.filter((p) => p.prop !== 'group')];
    else if (!c) {
      const find = (inv) => { for (const page of inv.pages || []) for (const it of page.items || []) if (it.id === id) return { ...it, pageId: page.id, pageNumber: page.number, pageName: page.name ?? String(page.number) }; return null; };
      const b = find(before), a = find(after);
      if (b && a) diff.changes.push({ kind: 'modified', id, before: b, after: a, props: [prop] });
    }
  }
  // Changes the user made between the agent's calls (source.userChanges: { ids, doc }): left out
  // by default, their pixels explained so they raise no visual zone; include "all" marks them
  const user = source.userChanges ? source.userChanges() : null;
  const docKeyOf = (d) => `${d.scope}:${d.name}`;
  let userHidden = [];
  if (user && (user.ids.size || user.doc.size)) {
    if (include === 'all') {
      for (const c of diff.changes) if (user.ids.has(c.id)) c.byUser = true;
      for (const d of diff.docChanges) if (user.doc.has(docKeyOf(d))) d.byUser = true;
    } else {
      userHidden = diff.changes.filter((c) => user.ids.has(c.id));
      const hiddenDoc = diff.docChanges.filter((d) => user.doc.has(docKeyOf(d)));
      diff.changes = diff.changes.filter((c) => !user.ids.has(c.id));
      diff.docChanges = diff.docChanges.filter((d) => !user.doc.has(docKeyOf(d)));
      diff.changes.forEach((c, i) => { c.zone = i + 1; });
      userHidden.docCount = hiddenDoc.length;
    }
  }
  const isMove = (c) => c.kind === 'modified' && c.props.some((p) => p.prop === 'page');
  // Objects aligned on reference lines during the task (snap_to_grid, fit_to_grid): their zone
  // label gets an alignment icon, and the lines are drawn on both sides of their page: solid on the
  // side where the object holds them, dashed on the other (aligned by the task, or moved off a line)
  // Held = the object touches the line on that side; inventory bounds include the stroke: 1 mm slack
  const recorded = source.alignments ? source.alignments() : new Map();
  const aligned = new Map();
  const near = (x, y) => Math.abs(x - y) <= 1;
  const heldBy = (lines, b) => {
    if (!Array.isArray(b)) return [];
    const [t, l, bo, r] = b;
    // which edge of the object each line holds: lo (left / top), hi (right / bottom), mid (centre)
    const edge = (ln) => {
      const [lo, hi] = ln.o === 'v' ? [l, r] : [t, bo];
      if (near(ln.pos, lo)) return 'lo';
      if (near(ln.pos, hi)) return 'hi';
      if (near(ln.pos, (lo + hi) / 2)) return 'mid';
      return null;
    };
    return lines.map((ln) => ({ ...ln, edge: edge(ln) })).filter((ln) => ln.edge);
  };
  for (const c of diff.changes) {
    const a = recorded.get(c.id);
    if (c.kind !== 'modified' || !a?.lines?.length) continue;
    const lines = heldBy(a.lines, c.after?.bounds);
    // before: only on the same page (the recorded lines are those of the page it was aligned on)
    const beforeLines = c.before?.pageId === c.after?.pageId ? heldBy(a.lines, c.before?.bounds) : [];
    if (lines.length || beforeLines.length) aligned.set(c.id, { lines, beforeLines, grid: a.grid || [] });
  }
  // One alignment note per axis, on the first row of the label: horizontal position, then vertical
  const AXIS_ICON = { v: { lo: 'align-left', hi: 'align-right', mid: 'align-hcenter', span: 'align-hspan' }, h: { lo: 'align-top', hi: 'align-bottom', mid: 'align-vcenter', span: 'align-vspan' } };
  const notesFor = (c, side) => {
    const n = zoneNotes(c, side);
    const a = c.kind === 'modified' && aligned.get(c.id);
    const held = a && (side === 'before' ? a.beforeLines : a.lines);
    if (!held?.length) return n;
    const axes = [];
    for (const o of ['v', 'h']) {
      const ls = held.filter((ln) => ln.o === o);
      if (!ls.length) continue;
      const edges = new Set(ls.map((ln) => ln.edge));
      const kind = edges.has('lo') && edges.has('hi') ? 'span' : edges.has('mid') ? 'mid' : edges.has('lo') ? 'lo' : 'hi';
      const order = { lo: 0, mid: 1, hi: 2 };
      axes.push({ icon: AXIS_ICON[o][kind], row: 0, text: [...new Set(ls.sort((x, y) => order[x.edge] - order[y.edge]).map((ln) => lineLabel(ln, L)))].join(' – ') });
    }
    return [...axes, ...n];
  };
  const imageCache = new Map();
  const pageImage = (side, pid) => {
    const k = `${side}:${pid}`;
    if (!imageCache.has(k)) {
      // a render with its bleed: the page's bleed (mm) travels with the image
      const img = source.pageImage(side, pid) || null;
      const pg = (side === 'before' ? before : after).pages.find((p) => p.id === pid);
      if (img && pg?.bleed?.some((v) => v > 0) && !img.bleed) Object.assign(img, { bleed: pg.bleed, trimWidthMm: pg.widthMm, trimHeightMm: pg.heightMm });
      imageCache.set(k, img);
    }
    return imageCache.get(k);
  };
  const styles = changedStyles(diff.docChanges);
  // mm to add to an x on page `from` to read it on page `to` of the same spread (null: other spread)
  const spreadInfo = new Map([...(before.document?.allPages || []), ...(after.document?.allPages || [])].map((p, i) => [p.id, { spread: p.spread, i }]));
  const order = (before.document?.allPages || after.document?.allPages || []).map((p) => p.id);
  const widthOf = (id) => (after.pages.find((p) => p.id === id) || before.pages.find((p) => p.id === id))?.widthMm;
  const foldOffset = (from, to) => {
    const a = spreadInfo.get(from), b = spreadInfo.get(to);
    if (!a || !b || a.spread === undefined || a.spread === null || a.spread !== b.spread) return null;
    const ia = order.indexOf(from), ib = order.indexOf(to);
    if (ia < 0 || ib < 0) return null;
    let off = 0;
    if (ia < ib) { for (let k = ia; k < ib; k++) { const w = widthOf(order[k]); if (!w) return null; off -= w; } }
    else { for (let k = ib; k < ia; k++) { const w = widthOf(order[k]); if (!w) return null; off += w; } }
    return off;
  };
  const pageKeys = [...new Set([...before.pages.map((p) => p.id), ...after.pages.map((p) => p.id)])];
  const visualZones = [];
  let nextZone = diff.changes.length + 1;
  const pagesOut = [];
  const changedPages = [];
  for (const pid of pageKeys) {
    const pb = before.pages.find((p) => p.id === pid) || null;
    const pa = after.pages.find((p) => p.id === pid) || null;
    // Same render before and after: no pixel change. With no object change on the page either,
    // there is nothing to show, so the page is not even decoded
    const identical = !!(pb && pa && source.samePixels && source.samePixels(pid));
    if (identical && !diff.changes.some((c) => c.before?.pageId === pid || c.after?.pageId === pid)) continue;
    let imgB = pb ? pageImage('before', pid) : null;
    let imgA = pa ? pageImage('after', pid) : null;
    let beforeZones = [], afterZones = [];
    const sameSize = imgB && imgA && imgB.width === imgA.width && imgB.height === imgA.height;
    const regions = imgB && imgA && !identical ? pixelDiffRegions(imgB, imgA, { cell: 4, gap: 1, ...sens }) : [];
    const explained = [];
    for (const c of userHidden) {
      if (c.before?.pageId === pid && imgB) { const r = boundsToRect(c.before.bounds, pb.widthMm, imgB); if (r) explained.push(r); }
      if (c.after?.pageId === pid && imgA) { const r = boundsToRect(c.after.bounds, pa.widthMm, imgA); if (r) explained.push(r); }
    }
    const isTextOnly = (c) => c.kind === 'modified' && c.props.every((p) => TEXT_PROPS.has(p.prop));
    // Areas of the other changes (moves, fills, added, removed objects) on this page: their pixels
    // must not be attributed to a text change in an object underneath
    const otherRects = [];
    for (const c of diff.changes) {
      if (isTextOnly(c) && !isMove(c)) continue;
      if (c.before && c.kind !== 'added' && c.before.pageId === pid && imgB) { const r = boundsToRect(c.before.bounds, pb.widthMm, imgB); if (r) otherRects.push(r); }
      if (c.after && c.kind !== 'removed' && c.after.pageId === pid && imgA) { const r = boundsToRect(c.after.bounds, pa.widthMm, imgA); if (r) otherRects.push(r); }
    }
    const area = (r) => r.w * r.h;
    const mostlyIn = (g, o) => { const i = clipRect(g, o); return i && area(i) > 0.5 * area(g); };
    // A text-only change marks the changed lines (pixel areas inside the object), not the whole
    // frame, so a one-word edit shows as a small zone and a short gutter bar
    const zonesFor = (c, r) => {
      explained.push(r);
      if (!isTextOnly(c) || !sameSize) return [r];
      // pieces of one frame a few px apart (the lines of a reflowed paragraph) make one zone
      const near = Math.max(6, Math.round(imgA.width / 40));
      const own = regions.filter((g) => intersects(g, r) && !otherRects.some((o) => mostlyIn(g, o)));
      const inside = mergeNear(own.map((g) => clipRect(g, r, 2)).filter(Boolean), near);
      return inside.length ? inside : [r];
    };
    for (const c of diff.changes) {
      if (isMove(c)) {
        // followed in the move image; on each page a zone says where it went or came from
        const to = `→ ${L.page.toLowerCase()} ${c.after.pageName}`, from = `← ${L.page.toLowerCase()} ${c.before.pageName}`;
        if (c.before.pageId === pid && imgB) { const r = boundsToRect(c.before.bounds, pb.widthMm, imgB); if (r) { explained.push(r); beforeZones.push({ rect: r, zone: c.zone, kind: 'moved', notes: [{ icon: 'move', text: to }] }); } }
        if (c.after.pageId === pid && imgA) { const r = boundsToRect(c.after.bounds, pa.widthMm, imgA); if (r) { explained.push(r); afterZones.push({ rect: r, zone: c.zone, kind: 'moved', notes: [{ icon: 'move', text: from }] }); } }
        continue;
      }
      if (c.kind !== 'added' && c.before.pageId === pid && imgB) {
        const r = boundsToRect(c.before.bounds, pb.widthMm, imgB);
        if (r) zonesFor(c, r).forEach((rect, i) => beforeZones.push({ rect, zone: c.zone, kind: c.kind, noLabel: i > 0, notes: notesFor(c, 'before') }));
      }
      if (c.kind !== 'removed' && c.after.pageId === pid && imgA) {
        const r = boundsToRect(c.after.bounds, pa.widthMm, imgA);
        if (r) zonesFor(c, r).forEach((rect, i) => afterZones.push({ rect, zone: c.zone, kind: c.kind, noLabel: i > 0, notes: notesFor(c, 'after') }));
      }
      // An object of the facing page that reaches across the fold: its part on this page belongs to
      // its zone (the spread image joins the parts), never to a visual zone
      for (const [side, it, img, pg, zones] of [['before', c.before, imgB, pb, beforeZones], ['after', c.after, imgA, pa, afterZones]]) {
        if (!it || !img || !pg || it.pageId === pid || (side === 'before' ? c.kind === 'added' : c.kind === 'removed')) continue;
        const off = foldOffset(it.pageId, pid);
        if (off === null || !Array.isArray(it.bounds)) continue;
        const [t, l, b, r] = it.bounds;
        const rect = boundsToRect([t, l + off, b, r + off], pg.widthMm, img);
        if (rect) { explained.push(rect); if (!isMove(c)) zones.push({ rect, zone: c.zone, kind: c.kind, noLabel: true }); }
      }
    }
    if (imgB && imgA) {
      const pad = Math.round(imgA.width / 100);
      const changedIds = new Set(diff.changes.map((c) => c.id));
      const rectOf = (it) => boundsToRect(it.bounds, pa.widthMm, imgA);
      // Placed images that did not change: render noise (anti-aliasing, JPEG) inside them is not a change
      const stillImages = sensitivity === 'high' ? [] : pa.items.filter((it) => it.link && !changedIds.has(it.id)).map(rectOf).filter(Boolean);
      // Text frames whose paragraph or character style definition changed: the pixels inside them
      // come from the style (no change on the frame itself)
      const styleFrames = styles.size ? pa.items.filter((it) => it.type === 'TextFrame').map((it) => {
        const hit = [...(it.paragraphStyles || []).map((n) => styles.get(`pstyle:${n}`)), ...(it.characterStyles || []).map((n) => styles.get(`cstyle:${n}`))].filter(Boolean);
        return hit.length ? { it, rect: rectOf(it), styles: hit } : null;
      }).filter((f) => f && f.rect) : [];
      for (const r of mergeNear(regions, pad)) {
        if (explained.some((e) => intersects(r, e, pad))) continue;
        if (stillImages.some((o) => { const i = clipRect(r, o); return i && i.w * i.h >= 0.8 * r.w * r.h; })) continue;
        const via = styleFrames.find((f) => intersects(r, f.rect));
        if (via) {
          // one zone per frame, however many areas changed in it
          let z = visualZones.find((v) => v.frame?.id === via.it.id && v.pageId === pid);
          if (!z) {
            z = { zone: nextZone++, pageId: pid, pageNumber: pa.name, frame: via.it, viaStyles: via.styles, rect: r };
            visualZones.push(z);
            beforeZones.push({ rect: via.rect, zone: z.zone, kind: 'modified', notes: [{ icon: 'text', text: '' }] });
            afterZones.push({ rect: via.rect, zone: z.zone, kind: 'modified', notes: [{ icon: 'text', text: '' }] });
          }
          continue;
        }
        const zone = nextZone++;
        visualZones.push({ zone, pageNumber: pa.name, rect: r, renamedFrom: pb.name !== pa.name ? pb.name : null });
        beforeZones.push({ rect: r, zone, kind: 'visual' });
        afterZones.push({ rect: r, zone, kind: 'visual' });
      }
    }
    // No zone: nothing to show (an empty added or removed page is in the page map)
    if (!beforeZones.length && !afterZones.length) continue;
    // The reference lines used on this page, on both sides (only the ones used, never all guides):
    // solid on the side where an object holds them, dashed on the other; when an object is set on
    // columns or rows, the rest of that grid dashed behind them
    const onPage = diff.changes.filter((c) => c.kind === 'modified' && c.after?.pageId === pid && aligned.get(c.id)).map((c) => aligned.get(c.id));
    const linesA = onPage.flatMap((a) => a.lines), linesB = onPage.flatMap((a) => a.beforeLines);
    const all = [...linesA, ...linesB];
    const usesGrid = (o) => all.some((l) => l.o === o && /^(column|row)-/.test(l.kind));
    const grid = onPage.flatMap((a) => a.grid || []).filter((l) => usesGrid(l.o));
    if (all.length) {
      if (imgB) imgB = drawGuideLines(imgB, linesB, pb.widthMm, [...linesA, ...grid]);
      if (imgA) imgA = drawGuideLines(imgA, linesA, pa.widthMm, [...linesB, ...grid]);
    }
    // the bleed darkened around the page, the trim drawn (after the pixel comparison)
    imgB = decorateBleed(imgB); imgA = decorateBleed(imgA);
    changedPages.push({ pid, pb, pa, imgB, imgA, beforeZones, afterZones });
  }
  // unit "spread": the changed pages of a spread are shown together with the other pages of that
  // spread in the snapshot, side by side, so a change across the fold reads as one
  const units = unit === 'spread' ? spreadUnits(changedPages, before, after, pageImage) : changedPages.map((u) => ({ ...u, pages: [u.pa || u.pb] }));
  for (const u of units) {
    let { imgB, imgA, beforeZones, afterZones } = u;
    const { pb, pa } = u;
    // Crop both sides to the same changed area (same page size only)
    let cropped = false;
    if (crop && imgB && imgA && imgB.width === imgA.width && imgB.height === imgA.height) {
      const cr = cropRectFor([...beforeZones, ...afterZones].map((z) => z.rect), imgA.width, imgA.height);
      if (cr) {
        const shift = (zones) => zones.map((z) => ({ zone: z.zone, kind: z.kind, noLabel: z.noLabel, notes: z.notes, rect: { ...z.rect, x: z.rect.x - cr.x, y: z.rect.y - cr.y } }));
        imgB = cropImage(imgB, cr); imgA = cropImage(imgA, cr);
        beforeZones = shift(beforeZones); afterZones = shift(afterZones);
        cropped = true;
      }
    }
    const page = u.pages[0];
    const name = u.pages.map((p) => p.name).join('–');
    const spread = u.pages.length > 1;
    const composite = buildPageComposite({ before: imgB, after: imgA, beforeZones, afterZones, pageNumber: name, beforeName: spread ? name : pb ? pb.name : name, afterName: spread ? name : pa ? pa.name : name, L, cropped });
    const file = `review-${spread ? 'spread' : 'page'}-${String(page.index + 1).padStart(3, '0')}.png`;
    pagesOut.push({ index: page.index, name: page.name, names: u.pages.map((p) => p.name), file, png: encodePng(composite), caption: `${spread ? L.spread : L.page} ${name} – ${new Set([...beforeZones, ...afterZones].map((z) => z.zone)).size} zone(s)` });
  }
  pagesOut.sort((x, y) => x.index - y.index);

  // Objects that changed page: one image per (source page, destination page)
  const movesOut = [];
  const groups = new Map();
  for (const c of diff.changes.filter(isMove)) {
    const k = `${c.before.pageId}>${c.after.pageId}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  for (const list of groups.values()) {
    const c0 = list[0];
    const pb = before.pages.find((p) => p.id === c0.before.pageId), pa = after.pages.find((p) => p.id === c0.after.pageId);
    const src = pb && pageImage('before', pb.id), dst = pa && pageImage('after', pa.id);
    if (!src || !dst) continue;
    const links = list.map((c) => ({ zone: c.zone, from: boundsToRect(c.before.bounds, pb.widthMm, src), to: boundsToRect(c.after.bounds, pa.widthMm, dst) })).filter((l) => l.from && l.to);
    if (!links.length) continue;
    const png = encodePng(buildMoveComposite({ src: { img: decorateBleed(src), name: pb.name }, dst: { img: decorateBleed(dst), name: pa.name }, links, L }));
    const file = `review-move-${String(pb.index + 1).padStart(3, '0')}-to-${String(pa.index + 1).padStart(3, '0')}.png`;
    movesOut.push({ file, png, caption: `${L.page} ${pb.name} → ${L.page} ${pa.name} – ${links.length} ${fr ? 'objet(s) déplacé(s)' : 'object(s) moved'}` });
  }

  // Pages added, removed or reordered: page map with thumbnails (BEFORE: the snapshot's renders,
  // else the current page; AFTER: the current pages rendered small)
  const mapOut = [];
  const pageRows = diff.docChanges.filter((d) => d.scope === 'page');
  if (pageRows.length && after.document.allPages) {
    const curPages = after.document.allPages.map((p, i) => ({ ...p, index: i }));
    const thumbs = await source.thumbnails(curPages);
    const thumb = (img0) => {
      if (!img0) return null;
      const img = img0.bleed ? cropImage(img0, trimRect(img0)) : img0;   // the map shows trimmed pages
      return scaleImage(img, Math.max(8, Math.round((img.width * MAP_THUMB_H) / img.height)), MAP_THUMB_H);
    };
    const afterList = curPages.map((p) => ({ id: p.id, name: p.name, spread: p.spread, side: p.side, layout: p.layout, thumb: thumb(thumbs.get(p.id)) }));
    const byId = new Map(afterList.map((p) => [p.id, p.thumb]));
    const beforeList = (before.document.allPages || before.document.allPageIds.map((pid) => ({ id: pid, name: '?' })))
      .map((p) => ({ id: p.id, name: p.name, spread: p.spread, side: p.side, layout: p.layout, thumb: thumb(pageImage('before', p.id)) || byId.get(p.id) }));
    const st = pageStructureDiff(before.document.allPageIds, after.document.allPageIds);
    const png = encodePng(buildPageMap({ before: beforeList, after: afterList, st, L }));
    const file = 'review-pages.png';
    mapOut.push({ file, png, caption: fr ? `Plan des pages – ${st.moved.length} déplacée(s), ${st.added.length} ajoutée(s), ${st.removed.length} supprimée(s)` : `Page map – ${st.moved.length} moved, ${st.added.length} added, ${st.removed.length} removed` });
  }
  const imagesOut = [...mapOut, ...movesOut, ...pagesOut];

  const allRows = changeRows(diff, visualZones, L, aligned);
  // include "all": the user's changes carry their author
  const userZones = new Set(diff.changes.filter((c) => c.byUser).map((c) => String(c.zone)));
  const userDoc = new Set(diff.docChanges.filter((d) => d.byUser).map((d) => (d.name ? `${L.props[d.scope]} «${d.name}»` : L.props[d.scope])));
  for (const r of allRows) if (userZones.has(r.zone) || (r.zone === '—' && userDoc.has(r.element))) r.element = `${L.byUser} ${r.element}`;
  const rows = groupRows(allRows);
  const table = rows.length ? changesTable(rows, L) : '';
  const counts = { modified: 0, added: 0, removed: 0, moved: 0 };
  diff.changes.forEach((c) => counts[isMove(c) ? 'moved' : c.kind]++);
  counts.modified += visualZones.filter((z) => z.frame).length;
  const plainVisual = visualZones.filter((z) => !z.frame);
  const pagesList = [...new Set([...pagesOut.flatMap((p) => p.names || [p.name]), ...diff.changes.filter(isMove).map((c) => c.after.pageName)])].sort((x, y) => (parseInt(x, 10) || 0) - (parseInt(y, 10) || 0)).join(', ') || '—';
  const summary = !allRows.length
    ? (fr ? 'Aucune différence détectée.' : 'No difference found.')
    : fr
      ? `${counts.modified} modifié(s), ${counts.added} ajouté(s), ${counts.removed} supprimé(s)${counts.moved ? `, ${counts.moved} déplacé(s) vers une autre page` : ''}${plainVisual.length ? `, ${plainVisual.length} zone(s) visuelle(s)` : ''}${diff.docChanges.length ? `, ${diff.docChanges.length} au niveau document` : ''} – pages ${pagesList}.`
      : `${counts.modified} modified, ${counts.added} added, ${counts.removed} removed${counts.moved ? `, ${counts.moved} moved to another page` : ''}${plainVisual.length ? `, ${plainVisual.length} visual area(s)` : ''}${diff.docChanges.length ? `, ${diff.docChanges.length} document-level` : ''} – pages ${pagesList}.`;

  const title = fr ? `Revue des modifications – ${after.document.name}` : `Change review – ${after.document.name}`;
  const userLeftOut = userHidden.length + (userHidden.docCount || 0);
  return { after, diff, images: imagesOut, rows: allRows, table, summary, title, L, userLeftOut };
}
