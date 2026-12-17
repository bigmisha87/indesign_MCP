/**
 * Automatic snapshot: before a tool that modifies the document, the pages it touches go into a
 * BEFORE snapshot (with one backup per document), so review_compare always has a "before".
 * A fake InDesign answers the scripts: the document info, the touched pages, the inventory.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Review files and backups in a throwaway folder (os.tmpdir() follows TMPDIR, and TEMP / TMP on Windows)
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'indesign-mcp-auto-'));
process.env.TMPDIR = TMP;
process.env.TEMP = TMP;
process.env.TMP = TMP;
process.env.INDESIGN_ALLOWED_DIRS = TMP;
process.env.INDESIGN_BACKUP_DIR = path.join(TMP, 'backups');
process.env.INDESIGN_NOTES_PATH = path.join(TMP, 'NOTES.md');
delete process.env.INDESIGN_AUTO_SNAPSHOT;

const { InDesignMCPServer } = await import('../index.js');
const { createExecutor, memoryAdapter } = await import('../lib/executor.js');
const { REVIEW_MAX_CASES } = await import('../tools/review-tools.js');

const PAGES = { 101: { id: 101, name: '1', index: 0 }, 102: { id: 102, name: '2', index: 1 } };

function fakeServer({ docId = 7, touched = '101' } = {}) {
  const state = { docId, touched, scripts: [] };
  const answer = (script) => {
    state.scripts.push(script);
    if (script.includes('"\\nPAGES\\n"')) return `Doc.indd\n\n0\n0\n${state.docId}\nPAGES\n101\t1\t0\n102\t2\t1`;
    if (script.includes('"PAGES\\n"')) return 'PAGES\n101\t1\t0\n102\t2\t1';
    if (script.includes('TOUCHED')) return `Doc.indd\n${state.filePath || ''}\n0\n0\n${state.docId}\nTOUCHED\n${state.touched}`;
    if (script.includes('conv = doc.converted') && !script.includes('saveACopy') && !script.includes('INVENTORY')) return `Doc.indd\n${state.filePath || ''}\n0\n0\n${state.docId}`;
    if (state.onTool && script.includes('fillColor') && !script.includes('INVENTORY')) state.onTool();
    if (script.includes('__CHANGED__')) return `done\n__CHANGED__${state.scriptChanges ? '1' : '0'}`;
    if (script.includes('Document created: ')) return `Document created: Sans titre-1 - A4\nDOCID ${state.docId}`;
    if (script.includes('INVENTORY')) {
      const m = /var __w = (\[[^\]]*\])/.exec(script);
      const ids = m ? JSON.parse(m[1]) : [101, 102];
      const pages = ids.filter((i) => PAGES[i]).map((i) => ({ ...PAGES[i], items: (state.items && state.items[i]) || [] }));
      return 'INVENTORY\n' + JSON.stringify({ document: { name: 'Doc.indd', allPageIds: [101, 102] }, pages }) + (state.noImage ? `\nNOIMAGE\n${JSON.stringify(state.noImage)}` : '');
    }
    return 'ok';
  };
  const executor = createExecutor({ adapter: memoryAdapter(answer), tempDir: fs.mkdtempSync(path.join(TMP, 'exec-')) });
  return { server: new InDesignMCPServer({ executor }), state };
}

const call = async (server, name, args) => (await server.registry.call(name, args)).content.map((c) => c.text || '').join('\n');

test('the first change backs up the document and snapshots the touched page', async () => {
  const { server, state } = fakeServer();
  const out = await call(server, 'set_object_fill', { id: 55, swatch: 'Paper' });
  assert.match(out, /Auto snapshot before set_object_fill: backup .*Doc__.*auto-set-object-fill.*\.indd; snapshotId=\S+ – page 1\./);
  const w = server.workflow;
  assert.ok(w.lastSnapshot && w.prepared);
  assert.ok(fs.existsSync(path.join(TMP, 'indesign-mcp-review', w.lastSnapshot, 'before', 'inventory.json')));
  // the touched-pages script runs before the tool's own script
  const touchedAt = state.scripts.findIndex((s) => s.includes('TOUCHED'));
  const fillAt = state.scripts.findIndex((s) => s.includes('fillColor'));
  assert.ok(touchedAt >= 0 && touchedAt < fillAt);
});

test('later changes on the same page add nothing; a new page joins the same BEFORE, without a second backup', async () => {
  const { server, state } = fakeServer();
  await call(server, 'set_object_fill', { id: 55, swatch: 'Paper' });
  const id = server.workflow.lastSnapshot;
  const again = await call(server, 'set_object_fill', { id: 56, swatch: 'Paper' });
  assert.doesNotMatch(again, /Auto snapshot/);
  state.touched = '102';
  const other = await call(server, 'set_object_fill', { id: 80, swatch: 'Paper' });
  assert.match(other, new RegExp(`Auto snapshot: page 2 added to the BEFORE of snapshotId=${id}`));
  const before = JSON.parse(fs.readFileSync(path.join(TMP, 'indesign-mcp-review', id, 'before', 'inventory.json'), 'utf8'));
  assert.deepEqual(before.pageIds, [101, 102]);
  assert.equal(state.scripts.filter((s) => s.includes('saveACopy')).length, 1);
});

test('an explicit prepare_edit is reused by the automatic snapshot', async () => {
  const { server } = fakeServer();
  server.workflow.snapshots.set('Doc.indd', 'explicit-id');
  const dir = path.join(TMP, 'indesign-mcp-review', 'explicit-id', 'before');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'inventory.json'), JSON.stringify({ resolution: 96, pageIds: [101], pages: [PAGES[101]], document: {} }));
  const out = await call(server, 'set_object_fill', { id: 55, swatch: 'Paper' });
  assert.doesNotMatch(out, /Auto snapshot/);
});

test('documents built in this session and read-only tools get no snapshot', async () => {
  const { server, state } = fakeServer({ docId: 9 });
  await call(server, 'create_document', { preset: 'A4' });
  assert.ok(server.workflow.createdDocIds.has(9));
  const out = await call(server, 'create_rectangle', { x: 0, y: 0, width: 10, height: 10 });
  assert.doesNotMatch(out, /Auto snapshot/);
  const n = state.scripts.length;
  await call(server, 'list_page_items', { pageIndex: 0 });
  assert.equal(state.scripts.slice(n).filter((s) => s.includes('TOUCHED')).length, 0);
});

test('INDESIGN_AUTO_SNAPSHOT=0 turns it off', async () => {
  const { server, state } = fakeServer();
  process.env.INDESIGN_AUTO_SNAPSHOT = '0';
  try {
    await call(server, 'set_object_fill', { id: 55, swatch: 'Paper' });
    assert.equal(state.scripts.filter((s) => s.includes('TOUCHED')).length, 0);
  } finally {
    delete process.env.INDESIGN_AUTO_SNAPSHOT;
  }
});

test('review folders: older than 3 days removed, at most REVIEW_MAX_CASES kept, the ones in use stay', async () => {
  const root = path.join(TMP, 'indesign-mcp-review');
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  const old = (Date.now() - 4 * 24 * 3600 * 1000) / 1000;
  const total = REVIEW_MAX_CASES + 10;
  for (let i = 0; i < total; i++) {
    const d = path.join(root, `case-${String(i).padStart(3, '0')}`);
    fs.mkdirSync(d);
    const t = Date.now() / 1000 - 3600 + i;   // recent, the last one the newest
    fs.utimesSync(d, t, t);
  }
  fs.mkdirSync(path.join(root, 'stale'));
  fs.utimesSync(path.join(root, 'stale'), old, old);
  const { server } = fakeServer();
  server.workflow.snapshots.set('Other.indd', 'case-000');   // oldest, but still in use
  await call(server, 'set_object_fill', { id: 55, swatch: 'Paper' });
  const left = fs.readdirSync(root);
  assert.ok(!left.includes('stale'));
  assert.ok(left.includes('case-000'));
  assert.ok(left.includes(`case-${String(total - 1).padStart(3, '0')}`));
  assert.ok(left.includes(server.workflow.lastSnapshot));
  assert.ok(left.length <= REVIEW_MAX_CASES + 2, `${left.length} folders kept`);
});

test('move_page moves a page that is alone in its spread with its spread (objects bleeding off the page go along)', async () => {
  const { server, state } = fakeServer();
  await call(server, 'move_page', { page: '2', position: 'start' });
  const script = state.scripts.find((s) => s.includes('Moved page'));
  assert.match(script, /if \(sp\.pages\.length === 1 && \(!ref \|\| ref\.parent\.pages\.length === 1\)\)/);
  assert.match(script, /sp\.move\(LocationOptions\.AT_BEGINNING\)/);
  await call(server, 'move_page', { page: '1', after: '2' });
  const after = state.scripts.filter((s) => s.includes('Moved page')).pop();
  assert.match(after, /var ref = doc\.pages\.itemByID\(102\)/);
  assert.match(after, /sp\.move\(LocationOptions\.AFTER, ref\.parent\)/);
  assert.match(after, /pg\.move\(LocationOptions\.AFTER, ref\)/);   // facing spreads: the page alone
});

test('a page whose export writes no file: the snapshot keeps its objects and says so (N12, N34)', async () => {
  const { server, state } = fakeServer();
  state.noImage = [{ id: 102, name: '2', hidden: false }];
  const out = await call(server, 'prepare_edit', { pages: ['1', '2'], reason: 'test' });
  assert.match(out, /No image for page 2 .*reported in the table only/);
  assert.match(out, /Snapshot: snapshotId=/);
  const before = JSON.parse(fs.readFileSync(path.join(TMP, 'indesign-mcp-review', server.workflow.lastSnapshot, 'before', 'inventory.json'), 'utf8'));
  assert.deepEqual(before.noImage.map((p) => p.id), [102]);
  // the page renders go through the export helper that shows a hidden spread for its export
  assert.ok(state.scripts.some((s) => s.includes('__exportShown(doc, __pg, ExportFormat.PNG_FORMAT, out)')));
});

test('a readOnly run_script takes no snapshot and no backup; it warns when the document changed after all (N164)', async () => {
  const { server, state } = fakeServer();
  const out = await call(server, 'run_script', { purpose: 'audit', code: 'doc.pages.length', readOnly: true });
  assert.doesNotMatch(out, /Auto snapshot/);
  assert.equal(state.scripts.filter((s) => s.includes('TOUCHED')).length, 0);
  assert.equal(server.workflow.lastSnapshot, null);
  state.scriptChanges = true;
  assert.match(await call(server, 'run_script', { purpose: 'audit', code: 'doc.pages.length', readOnly: true }), /Warning: this readOnly script changed the document/);
  // without readOnly the script is a change: snapshot first
  assert.match(await call(server, 'run_script', { purpose: 'fix', code: 'doc.pages.length' }), /Auto snapshot before run_script/);
});

test('a document opened from a backup folder is never backed up or snapshotted again (N116)', async () => {
  const { server, state } = fakeServer();
  const dir = path.join(TMP, 'Client', 'InDesign Agent Backups');
  fs.mkdirSync(dir, { recursive: true });
  state.filePath = path.join(dir, 'Doc__2026-11-24_15h25m10__auto.indd');
  fs.writeFileSync(state.filePath, '');
  const out = await call(server, 'set_object_fill', { id: 55, swatch: 'Paper' });
  assert.doesNotMatch(out, /Auto snapshot/);
  assert.equal(state.scripts.filter((s) => s.includes('saveACopy')).length, 0);
});

test('saving a document changed since its last review reminds the agent to run review_compare (N164)', async () => {
  const { server, state } = fakeServer();
  await call(server, 'set_object_fill', { id: 55, swatch: 'Paper' });
  state.answerName = true;
  const out = await call(server, 'save_document', { name: 'Doc.indd' });
  assert.match(out, /Review due: Doc\.indd changed since \d\d:\d\d \(snapshotId=\S+\)/);
  server.workflow.pendingReview.clear();
  assert.doesNotMatch(await call(server, 'save_document', { name: 'Doc.indd' }), /Review due/);
});

test('changes made between the agent\'s calls are the user\'s: reported, left out of the review, in document_history (N169)', async () => {
  const { server, state } = fakeServer();
  const frame = (text, fill = 'Paper') => ({ id: 55, type: 'TextFrame', bounds: [10, 10, 30, 100], text, fill });
  const other = (text) => ({ id: 77, type: 'TextFrame', bounds: [50, 10, 70, 100], text });
  state.items = { 101: [frame('Prix 12'), other('Livraison offerte')] };
  // the tool's own change lands while it runs
  state.onTool = () => { state.items[101][0] = frame('Prix 12', 'Black'); };
  await call(server, 'set_object_fill', { id: 55, swatch: 'Black' });
  // the user edits frame 77 in InDesign
  state.items = { 101: [frame('Prix 12', 'Black'), other('Livraison offerte dès 50 euros')] };
  const out = await call(server, 'set_object_fill', { id: 55, swatch: 'Black' });
  assert.match(out, /Changed since your last action \(by the user, or another source\): Text frame #77/);
  const review = await call(server, 'review_compare', { language: 'en' });
  assert.match(review, /1 change\(s\) made by the user outside your actions: left out/);
  assert.doesNotMatch(review, /#77/);
  assert.match(review, /#55/);
  const all = await call(server, 'review_compare', { language: 'en', include: 'all' });
  assert.match(all, /\[user\] Text frame #77/);
  const history = await call(server, 'document_history', { id: 77 });
  assert.match(history, /user \/ other: Text frame #77/);
});
