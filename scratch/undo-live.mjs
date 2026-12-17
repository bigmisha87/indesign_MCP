import { InDesignMCPServer } from '../index.js';
const s = new InDesignMCPServer();
const call = async (n, a) => { const r = await s.registry.call(n, a); return r.content.map(c => c.type === 'text' ? c.text : `[${c.type}]`).join(' | ').slice(0, 300); };
console.log(await call('create_document', { width: 210, height: 297, pages: 1 }));
console.log(await call('create_text_frame', { content: 'שלום עולם', x: 20, y: 20, width: 100, height: 30 }));
console.log(await s.executor.run('var d=app.activeDocument; d.undoName + " | canUndo=" + d.undoHistory.join(",")'));
try { await s.executor.run('var d=app.activeDocument; app.doScript(function(){ throw new Error("boom inside") }, ScriptLanguage.JAVASCRIPT, undefined, UndoModes.ENTIRE_SCRIPT, "x")'); } catch (e) { console.log('ERR OK:', e.message.slice(0,120)); }
