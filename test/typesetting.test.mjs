/**
 * Typesetting and page-size options: the scripts carry the requested values, and values
 * out of range are refused before any script runs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { runTool, parses, loadServer } from './harness.mjs';

const ok = async (tool, args) => {
  const { error, script } = await runTool(tool, args);
  assert.equal(error, null, `${tool} refused: ${error && error.message}`);
  assert.ok(parses(script).ok, `${tool}: script does not parse`);
  return script;
};

test('create_text_frame and edit_text_frame set leading, tracking and horizontal scale locally', async () => {
  const create = await ok('create_text_frame', { content: 'THINK', leading: 114, tracking: -20, horizontalScale: 85 });
  assert.match(create, /range\.leading = 114;/);
  assert.match(create, /range\.tracking = -20;/);
  assert.match(create, /range\.horizontalScale = 85;/);
  const edit = await ok('edit_text_frame', { frameId: 12, horizontalScale: 120 });
  assert.match(edit, /range\.horizontalScale = 120;/);
  assert.doesNotMatch(edit, /range\.leading/);
});

test('horizontal scale and leading out of range are refused', async () => {
  for (const args of [{ horizontalScale: 0 }, { horizontalScale: 1001 }, { leading: 0 }]) {
    const { error } = await runTool('create_text_frame', { content: 'x', ...args });
    assert.ok(error, `accepted ${JSON.stringify(args)}`);
  }
});

test('paragraph and character styles take a horizontal scale', async () => {
  assert.match(await ok('create_paragraph_style', { name: 'Hero', horizontalScale: 90 }), /pStyle\.horizontalScale = 90;/);
  assert.match(await ok('create_character_style', { name: 'Wide', horizontalScale: 110 }), /style\.horizontalScale = 110;/);
});

test('modify_* style tools accept name as well as styleName', async () => {
  assert.match(await ok('modify_paragraph_style', { name: 'Headline', fontSize: 39.5 }), /__pstyle\(doc, "Headline"\)/);
  assert.match(await ok('modify_character_style', { name: 'Accent', tracking: 10 }), /__cstyle\(doc, "Accent"\)/);
  assert.match(await ok('modify_object_style', { name: 'Box', strokeWidth: 1 }), /__ostyle\(doc, "Box"\)/);
  assert.match(await ok('modify_paragraph_style', { styleName: 'Wins', name: 'Loses', fontSize: 9 }), /__pstyle\(doc, "Wins"\)/);
  const { error } = await runTool('modify_paragraph_style', { fontSize: 9 });
  assert.match(error.message, /styleName \(or name\) is required/);
});

test('create_color_swatch refuses names InDesign reserves for built-in colours', async () => {
  const script = await ok('create_color_swatch', { name: 'Yellow', hex: '#FFD100' });
  // a colour that exists but is not a swatch (Cyan, Magenta, Yellow) is reported before anything changes
  const guard = script.indexOf('reserves for a built-in colour');
  assert.ok(guard > 0 && guard < script.indexOf('doc.colors.add()'));
});

test('measure_text inkBounds outlines a temporary copy', async () => {
  const plain = await ok('measure_text', { frameId: 7 });
  assert.doesNotMatch(plain, /createOutlines/);
  const ink = await ok('measure_text', { frameId: 7, inkBounds: true });
  assert.match(ink, /frame\.duplicate\(\)/);
  assert.match(ink, /createOutlines\(true\)/);
  assert.match(ink, /copy\.remove\(\)/);
});

test('set_text_frame_options: auto-size keeps the top-left corner unless told otherwise', async () => {
  const dflt = await ok('set_text_frame_options', { id: 3, autosize: 'HEIGHT_AND_WIDTH' });
  assert.ok(dflt.indexOf('TOP_LEFT_POINT') > 0 && dflt.indexOf('TOP_LEFT_POINT') < dflt.indexOf('autoSizingType'));
  assert.match(await ok('set_text_frame_options', { id: 3, autosize: 'WIDTH_ONLY', autosizeReference: 'center' }), /AutoSizingReferenceEnum\.CENTER_POINT/);
  assert.doesNotMatch(await ok('set_text_frame_options', { id: 3, autosize: 'OFF' }), /autoSizingReferencePoint =/);
  assert.match(await ok('set_text_frame_options', { id: 3, autosizeReference: 'bottom-right' }), /BOTTOM_RIGHT_POINT/);
});

test('set_page_size and add_page give pages their own size', async () => {
  const one = await ok('set_page_size', { pageIndexes: [0], height: 159 });
  assert.match(one, /AnchorPoint\.TOP_LEFT_ANCHOR/);
  assert.match(one, /__h = 159/);
  assert.match(one, /__w = __pb\[3\] - __pb\[1\]/);
  assert.match(await ok('set_page_size', { width: 210, height: 297, anchor: 'center' }), /CENTER_ANCHOR/);
  assert.match(await ok('add_page', { width: 283, height: 170.5 }), /pg\.resize\(/);
  assert.doesNotMatch(await ok('add_page', {}), /pg\.resize\(/);
  for (const args of [{}, { height: 0 }, { width: 6000 }]) {
    const { error } = await runTool('set_page_size', args);
    assert.ok(error, `accepted ${JSON.stringify(args)}`);
  }
});

test('group_objects names the group and checks the spread; name_object names any object', async () => {
  const g = await ok('group_objects', { ids: [3, 4], name: 'Info box' });
  assert.match(g, /g\.name = "Info box";/);
  assert.match(g, /are on different spreads/);
  assert.doesNotMatch(await ok('group_objects', { ids: [3, 4] }), /g\.name =/);
  assert.match(await ok('name_object', { id: 9, name: 'Background' }), /it\.name = "Background";/);
  const { error } = await runTool('name_object', { id: 9 });
  assert.ok(error);
});

test('replace_fonts changes text everywhere and the styles naming the font; refuses an incomplete pair (N74)', async () => {
  const script = await ok('replace_fonts', { replacements: [{ from: { family: 'Brand Sans Pro', style: 'Bold' }, to: { family: 'Brand Sans Next', style: 'Bold' } }] });
  assert.match(script, /includeMasterPages = true; opts\.includeHiddenLayers = true; opts\.includeLockedLayersForFind = true/);
  assert.match(script, /doc\.changeText\(\)/);
  assert.match(script, /try \{ st\.appliedFont = target; st\.fontStyle = ts; sn\.push\(st\.name\); \} catch/);
  assert.match(script, /if \(!__fontOk\(target\)\) throw new Error/);
  const noStyles = await ok('replace_fonts', { replacements: [{ from: { family: 'A' }, to: { family: 'B' } }], redefineStyles: false });
  assert.doesNotMatch(noStyles, /st\.appliedFont = target/);
  const { error } = await runTool('replace_fonts', { replacements: [{ from: { family: 'A' } }] });
  assert.match(error.message, /to\.family/);
});

test('list_document_fonts reads document fonts, the Document fonts folder and flags hidden installed fonts (N74)', async () => {
  const script = await ok('list_document_fonts', {});
  assert.match(script, /doc\.fonts\.length/);
  assert.match(script, /Document fonts/);
  assert.match(script, /same PostScript name and hides it/);
});

test('set_spread_options hides or shows spreads; exports list or include hidden spreads (N34)', async () => {
  const hide = await ok('set_spread_options', { pages: ['+1'], hidden: true });
  assert.match(hide, /__sp\.spreadHidden = true/);
  const out = `${process.env.HOME}/indesign-mcp-test-${process.pid}`;
  const pdf = await ok('export_pdf', { filePath: `${out}.pdf`, includeHiddenSpreads: true });
  assert.match(pdf, /doc\.spreads\[hs\]\.spreadHidden = false/);
  assert.match(await ok('export_images', { folderPath: out }), /skippedHidden\.push/);
});

test('find_replace_text by point size: format change only, never deleting text; several frames (N10, N14, N18)', async () => {
  const script = await ok('find_replace_text', { findText: '', replaceText: '', pointSize: 9.3, changePointSize: 9, changeLeading: 12, frameIds: [5, 6] });
  assert.match(script, /app\.findTextPreferences\.pointSize = 9\.3;/);
  assert.match(script, /app\.changeTextPreferences\.pointSize = 9;/);
  assert.match(script, /app\.changeTextPreferences\.leading = 12;/);
  assert.doesNotMatch(script, /changeTo =/);
  assert.match(script, /targets\[t\]\.changeText\(\)/);
  const { error } = await runTool('find_replace_text', { findText: '', replaceText: '' });
  assert.match(error.message, /needs pointSize/);
  assert.match(await ok('find_text', { text: '', pointSize: 9.3 }), /findTextPreferences\.pointSize = 9\.3/);
});

test('get_text_content showInvisibles names special spaces; replace_swatches recolours a layout (N121–N154)', async () => {
  assert.match(await ok('get_text_content', { frameId: 4, showInvisibles: true }), /\[narrow nbsp\]/);
  const { error } = await runTool('replace_swatches', { replacements: [{ from: 'A', to: 'B' }] });
  assert.match(error.message, /layout, or pages/);
  // with pages the script is generated: it must parse (an unescaped line break once broke it)
  const { server } = await loadServer();
  const prev = server.executor;
  const scripts = [];
  const { createExecutor, memoryAdapter } = await import('../lib/executor.js');
  const ctxRun = createExecutor({ adapter: memoryAdapter((sc) => { scripts.push(sc); return sc.includes('"PAGES\\n"') ? 'PAGES\n101\t1\t0' : 'ok'; }) });
  const { createResourceTools } = await import('../tools/resource-tools.js');
  const { createToolContext } = await import('../lib/tool-context.js');
  const tools = createResourceTools(createToolContext({ executor: ctxRun, policy: null, workflow: {} }));
  await tools.handlers.replace_swatches({ pages: ['1'], replacements: [{ from: 'A', to: 'B' }] });
  assert.ok(parses(scripts.find((sc) => sc.includes('Recoloured'))).ok, 'replace_swatches script parses');
  void prev;
});
