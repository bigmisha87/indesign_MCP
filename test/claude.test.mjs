// INDESIGN.CLAUDE.MCP additions, offline: prefix, undo groups, Hebrew tools, batch, undo.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadServer, runTool, parses } from './harness.mjs';
import { prefixMentions, unprefix, TOOL_PREFIX } from '../lib/prefix.js';
import { buildWrapper } from '../lib/script-runtime.js';
import { withUndo, withoutUndoGroup, currentUndoName } from '../lib/undo-context.js';
import { createExecutor, memoryAdapter } from '../lib/executor.js';
import { SERIF_FONT_RE } from '../tools/hebrew-tools.js';

test('every listed tool carries the indclaude_ prefix, and calls work with or without it', async () => {
  const { server } = await loadServer();
  const listed = server.registry.list();
  assert.ok(listed.length > 150);
  for (const t of listed) assert.ok(t.name.startsWith(TOOL_PREFIX), t.name);
  assert.equal(new Set(listed.map((t) => t.name)).size, listed.length);
  assert.equal(server.registry.definition('indclaude_see_page').name, 'see_page');
  assert.equal(unprefix('indclaude_batch'), 'batch');
});

test('tool names in prose get the prefix; plain words and already-prefixed names stay', () => {
  const names = ['save_document', 'undo', 'batch', 'see_page'];
  assert.equal(prefixMentions('then save_document({ filePath })', names), 'then indclaude_save_document({ filePath })');
  assert.equal(prefixMentions('undo the batch', names), 'undo the batch');
  assert.equal(prefixMentions('indclaude_see_page', names), 'indclaude_see_page');
  assert.equal(prefixMentions('my_see_page_x', names), 'my_see_page_x');
});

test('a modifying call is one named undo group; a read folds into the previous step; raw has neither', () => {
  const grouped = buildWrapper('1', 'C:/r.txt', 'Claude: create_rectangle');
  assert.match(grouped, /UndoModes\.ENTIRE_SCRIPT, "Claude: create_rectangle"/);
  const read = buildWrapper('1', 'C:/r.txt', null);
  assert.match(read, /UndoModes\.AUTO_UNDO/);
  assert.doesNotMatch(read, /ENTIRE_SCRIPT/);
  const raw = buildWrapper('1', 'C:/r.txt', false);
  assert.doesNotMatch(raw, /app\.doScript\(__body/);
  assert.match(raw, /if \(false && app\.documents/);   // no unit switch: it would add an undo step
});

test('the undo name follows the async call chain', async () => {
  assert.equal(currentUndoName(), null);
  await withUndo('x', async () => {
    await new Promise((r) => setTimeout(r, 1));
    assert.equal(currentUndoName(), 'Claude: x');
    await withoutUndoGroup(async () => assert.equal(currentUndoName(), false));
  });
});

test('modifying tools reach the executor with their undo name, reads without', async () => {
  const names = [];
  const executor = createExecutor({
    adapter: memoryAdapter(() => 'ok'),
    tempDir: fs.mkdtempSync(path.join(os.tmpdir(), 'idc-undo-')),
  });
  const run = executor.run;
  executor.run = (s) => { names.push(currentUndoName()); return run(s); };
  const { InDesignMCPServer } = await import('../index.js');
  const server = new InDesignMCPServer({ executor });
  await server.registry.call('create_rectangle', { x: 1, y: 1, width: 5, height: 5 });
  await server.registry.call('indclaude_list_layers', {});
  assert.equal(names[0], 'Claude: create_rectangle');
  assert.equal(names.at(-1), null);
});

test('the automatic text direction is undone with the tool that wrote the text (one Ctrl+Z), also inside batch', async () => {
  const seen = [];
  const executor = createExecutor({
    adapter: memoryAdapter(() => '1'),
    tempDir: fs.mkdtempSync(path.join(os.tmpdir(), 'idc-undo-dir-')),
  });
  const run = executor.run;
  executor.run = (s) => { seen.push({ hook: String(s).includes('// auto-direction hook'), name: currentUndoName() }); return run(s); };
  const { InDesignMCPServer } = await import('../index.js');
  const server = new InDesignMCPServer({ executor });
  const hooks = () => seen.filter((x) => x.hook);
  for (const [args, label] of [[{ content: 'שלום עולם.', x: 10, y: 10, width: 80, height: 20 }, 'Hebrew'], [{ content: 'Hello world.', x: 10, y: 40, width: 80, height: 20 }, 'English']]) {
    seen.length = 0;
    await server.registry.call('create_text_frame', args);
    assert.ok(hooks().length, `${label}: the direction hook ran`);
    assert.ok(seen.some((x) => !x.hook && x.name === 'Claude: create_text_frame'), `${label}: the tool's own step`);
    // null = UndoModes.AUTO_UNDO: InDesign folds the hook into the step before it, the tool's
    for (const h of hooks()) assert.equal(h.name, null, `${label}: no undo step of its own`);
  }
  seen.length = 0;
  await server.registry.call('batch', { steps: [{ tool: 'create_text_frame', args: { content: 'שלום', x: 10, y: 70, width: 80, height: 20 } }] });
  assert.ok(hooks().length);
  for (const h of hooks()) assert.equal(h.name, null, 'inside batch the hook is not named after the batch either');
  assert.equal(seen.filter((x) => /hebrew auto-RTL|auto left-to-right/.test(x.name || '')).length, 0);
});

test('errors thrown inside the undo group lose InDesign\'s prefix', async () => {
  const { parseEnvelope } = await import('../lib/executor.js');
  assert.equal(parseEnvelope('ERR 1 5\nUncaught JavaScript exception: No object').message, 'No object');
});

test('hex colours are accepted wherever a swatch is', () => {
  const s = buildWrapper('1', 'C:/r.txt');
  assert.match(s, /function __swatch[\s\S]*\[0-9a-fA-F\]\{6\}/);
});

test('Hebrew tools generate RTL, World-Ready composer and Hebrew language', async () => {
  const r = await runTool('set_rtl', { frameIds: [12], alignment: 'justify' });
  const script = r.script;
  assert.match(script, /RIGHT_TO_LEFT_DIRECTION/);
  assert.match(script, /HL Composer Optyca/);
  assert.match(script, /"Hebrew"/);
  assert.match(script, /RIGHT_JUSTIFIED/);
  const bad = await runTool('set_rtl', {});
  assert.match(String(bad.error?.message || bad.error), /frameIds, styleNames or allStories/);
  const setup = await runTool('setup_hebrew_document', {});
  assert.match(setup.script, /PageBindingOptions\.RIGHT_TO_LEFT/);
  for (const [name, args] of [['set_rtl', { allStories: true }], ['setup_hebrew_document', {}], ['check_hebrew', {}], ['see_page', {}], ['check_bridge', {}], ['undo', {}]]) {
    const out = await runTool(name, args);
    if (out.script) { const p = parses(out.script); assert.ok(p.ok, `${name}: ${p.message}`); }
  }
});

test('serif font detection (Hebrew pages are sans only)', () => {
  for (const f of ['Frank Ruhl Libre Regular', 'David Regular', 'Times New Roman', 'IBM Plex Mono', 'Noto Serif Hebrew']) assert.match(f, SERIF_FONT_RE, f);
  for (const f of ['Assistant Regular', 'Heebo Bold', 'Rubik', 'Arial', 'Open Sans Hebrew']) assert.ok(!SERIF_FONT_RE.test(f) || /sans/i.test(f), f);
});

test('batch runs steps in order and names the failed step', async () => {
  const { server } = await loadServer();
  const r = await server.registry.call('batch', { steps: [
    { tool: 'indclaude_create_rectangle', args: { x: 1, y: 1, width: 5, height: 5 } },
    { tool: 'no_such_tool', args: {} },
    { tool: 'create_ellipse', args: { x: 1, y: 1, width: 5, height: 5 } },
  ] });
  const text = r.content[0].text;
  assert.ok(r.isError);
  assert.match(text, /1\. create_rectangle: ok/);
  assert.match(text, /2\. no_such_tool: FAILED/);
  assert.match(text, /Stopped at step 2/);
  const nested = await server.registry.call('batch', { steps: [{ tool: 'batch', args: {} }] });
  assert.match(nested.content[0].text, /cannot hold another batch/);
});

test('undo runs without an undo group and only takes back Claude steps', async () => {
  const r = await runTool('undo', { steps: 3 });
  const s = r.script;
  assert.match(s, /"Claude: "/);
  assert.match(s, /doc\.undo\(\)/);
});
