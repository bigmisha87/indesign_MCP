// Code mode (run_tools) and tool discovery (describe_tools, run_script hints, compact listing)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { runCode } from '../lib/code-mode.js';
import { searchTools } from '../lib/tool-search.js';

process.env.INDESIGN_AUTO_SNAPSHOT = '0';
process.env.INDESIGN_NOTES_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'indesign-mcp-code-')), 'NOTES.md');
const { InDesignMCPServer, COMPACT_TOOLS } = await import('../index.js');
const { createExecutor, memoryAdapter } = await import('../lib/executor.js');

const server = (answer = () => 'ok') => new InDesignMCPServer({ executor: createExecutor({ adapter: memoryAdapter(answer), tempDir: fs.mkdtempSync(path.join(os.tmpdir(), 'indesign-mcp-code-exec-')) }) });
const text = (r) => r.content.map((c) => c.text || '').join('\n');

test('a program calls tools, returns only its result and its console lines', async () => {
  const seen = [];
  const out = await runCode({
    code: 'const a = await tools.find_text({ text: "12 €" }); console.log("found", a.length); return { first: a.split(" ")[0] };',
    callTool: async (name, args) => { seen.push([name, args]); return `match for ${args.text}`; },
  });
  assert.deepEqual(seen, [['find_text', { text: '12 €' }]]);
  assert.deepEqual(out.value, { first: 'match' });
  assert.deepEqual(out.logs, ['found 14']);
});

test('a failing tool throws in the program; a failing program reports its message', async () => {
  const out = await runCode({
    code: 'try { await tools.nope({}); } catch (e) { return e.message; }',
    callTool: async (name) => { throw new Error(`Unknown tool: ${name}`); },
  });
  assert.equal(out.value, 'nope: Unknown tool: nope');
  await assert.rejects(runCode({ code: 'throw new Error("boom")', callTool: async () => '' }), /boom/);
  await assert.rejects(runCode({ code: 'await tools.run_tools({ code: "" })', callTool: async () => '', blocked: new Set(['run_tools']) }), /cannot be called from run_tools/);
});

test('the program has no file system, modules or child processes, and stops at its timeout', async () => {
  const out = await runCode({
    code: `const r = {};
      try { require('fs'); } catch (e) { r.require = 'no'; }
      try { process.getBuiltinModule('fs').readFileSync('/etc/hosts'); r.fs = 'read'; } catch (e) { r.fs = e.code; }
      try { process.getBuiltinModule('child_process').execSync('ls'); r.exec = 'ran'; } catch (e) { r.exec = e.code; }
      return r;`,
    callTool: async () => '',
  });
  assert.deepEqual(out.value, { require: 'no', fs: 'ERR_ACCESS_DENIED', exec: 'ERR_ACCESS_DENIED' });
  await assert.rejects(runCode({ code: 'await new Promise(() => {})', callTool: async () => '', timeoutMs: 300 }), /longer than/);
});

test('run_tools goes through the registry: describe_tools from a program, run_tools never nested', async () => {
  const s = server();
  const out = text(await s.registry.call('run_tools', { code: 'const d = await tools.describe_tools({ query: "replace font" }); return d.includes("replace_fonts");' }));
  assert.match(out, /^true\n\(1 tool call\(s\): describe_tools\)$/);
  await assert.rejects(s.registry.call('run_tools', { code: 'return await tools.run_tools({ code: "return 1" });' }), /cannot be called from run_tools/);
  // arguments are checked like a direct call
  await assert.rejects(s.registry.call('run_tools', { code: 'return await tools.find_text({});' }), /Missing required parameter "text"/);
});

test('describe_tools finds tools from French or English words and gives signatures', async () => {
  const s = server();
  const defs = s.registry.names().map((n) => s.registry.definition(n));
  assert.equal(searchTools(defs, 'Remplacer les polices Brand Sans')[0].name, 'replace_fonts');
  assert.ok(searchTools(defs, 'planches masquées').some((h) => h.name === 'set_spread_options'));
  assert.ok(searchTools(defs, 'recolorer avec les nuances RVB').some((h) => h.name === 'replace_swatches'));
  const sig = text(await s.registry.call('describe_tools', { names: ['find_text'] }));
  assert.match(sig, /^find_text\(\{ text\*: string, useGrep: boolean = false/);
});

test('run_script names the tools that may already do what the script did', async () => {
  const s = server((script) => (script.includes('__CHANGED__') ? 'done\n__CHANGED__0' : 'ok'));
  const out = text(await s.registry.call('run_script', { purpose: 'Remplacer les polices Brand Sans dans le texte et les styles', code: 'doc.fonts.length', readOnly: true }));
  assert.match(out, /Tools that may do this without a script: replace_fonts/);
});

test('INDESIGN_TOOLS=compact lists the core tools only; every tool stays callable', async () => {
  process.env.INDESIGN_TOOLS = 'compact';
  try {
    const s = server();
    assert.deepEqual(s.registry.list().map((t) => t.name).sort(), COMPACT_TOOLS.map((n) => `indclaude_${n}`).sort());
    assert.ok(s.registry.names().length > 100);
    assert.match(text(await s.registry.call('describe_tools', { names: ['replace_swatches'] })), /^replace_swatches\(/);
  } finally {
    delete process.env.INDESIGN_TOOLS;
  }
});
