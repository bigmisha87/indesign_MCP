// set_effects: the Effects panel in one tool, checked on a hand-built context (no InDesign)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createToolContext } from '../lib/tool-context.js';
import { createExecutor, memoryAdapter } from '../lib/executor.js';
import { createPolicy } from '../lib/policy.js';
import { createRegistry } from '../lib/registry.js';
import { createEffectsTools, EFFECTS } from '../tools/effects-tools.js';

const setup = () => {
  const scripts = [];
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'indesign-mcp-fx-'));
  const executor = createExecutor({ tempDir, adapter: memoryAdapter((s) => { scripts.push(s); return 'ok'; }) });
  const policy = createPolicy({ allowedDirs: [tempDir] });
  const registry = createRegistry([createEffectsTools(createToolContext({ executor, policy, workflow: {} }))], { policy });
  return { scripts, call: (args) => registry.call('set_effects', args) };
};

test('every effect of the Effects panel has its own argument', () => {
  assert.deepEqual(Object.keys(EFFECTS), ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevelEmboss', 'satin', 'feather', 'directionalFeather', 'gradientFeather']);
});

test('a wrong setting sends nothing to InDesign', async () => {
  const { scripts, call } = setup();
  await assert.rejects(call({ id: 1, dropShadow: { blur: 3 } }), /dropShadow: unknown setting blur/);
  await assert.rejects(call({ id: 1, dropShadow: { opacity: 120 } }), /dropShadow.opacity must be 0-100/);
  await assert.rejects(call({ id: 1, feather: { width: -1 } }), /feather.width must be 0 mm or more/);
  await assert.rejects(call({ id: 1, bevelEmboss: { style: 'wavy' } }), /bevelEmboss.style must be one of inner_bevel/);
  await assert.rejects(call({ id: 1, satin: true }), /satin must be an object of settings, or false/);
  await assert.rejects(call({ id: 1, level: 'fill', knockoutGroup: true }), /belong to level object/);
  await assert.rejects(call({ id: 1 }), /Pass opacity, blendMode, clear or an effect/);
  assert.equal(scripts.length, 0);
});

test('one script sets every effect, swatches looked up before the first change', async () => {
  const { scripts, call } = setup();
  const args = { id: 1, opacity: 80, blendMode: 'multiply', clear: true };
  for (const [k, e] of Object.entries(EFFECTS)) {
    args[k] = Object.fromEntries(Object.entries(e.fields).map(([f, spec]) => {
      if (spec.kind === 'bool') return [f, true];
      if (typeof spec.kind === 'object') return [f, Object.keys(spec.kind)[0]];
      if (spec.kind === 'swatch') return [f, 'Brand Red'];
      if (spec.kind === 'blend') return [f, 'screen'];
      return [f, 10];
    }));
  }
  await call(args);
  assert.equal(scripts.length, 1);
  const s = scripts[0];
  assert.doesNotThrow(() => new Function(s), 'the generated script parses');
  assert.ok(s.indexOf('__sw("Brand Red");') < s.search(/__set\((ts|s),/), 'the swatch is checked first');
  assert.match(s, /__set\(s, "mode", ShadowMode\.DROP/);
  assert.match(s, /__set\(s, "useGlobalLight", false/);
  assert.match(s, /BevelAndEmbossTechnique\.SMOOTH_CONTOUR/);
});

test('false switches an effect off, on the level asked for', async () => {
  const { scripts, call } = setup();
  await call({ ids: [4, 5], level: 'stroke', dropShadow: false, gradientFeather: false });
  assert.match(scripts[0], /item\.strokeTransparencySettings/);
  assert.match(scripts[0], /__set\(ts\.dropShadowSettings, "mode", ShadowMode\.NONE/);
  assert.match(scripts[0], /__set\(ts\.gradientFeatherSettings, "applied", false/);
  assert.match(scripts[0], /var ids = \[4,5\]/);
});
