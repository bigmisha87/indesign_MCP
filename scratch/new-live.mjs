import fs from 'fs';
import { InDesignMCPServer } from '../index.js';
const s = new InDesignMCPServer();
const call = async (n, a = {}) => {
  try {
    const r = await s.registry.call(n, a);
    for (const c of r.content) if (c.type === 'image') { const f = `scratch/${n}.png`; fs.writeFileSync(f, Buffer.from(c.data, 'base64')); console.log(`  [image -> ${f}]`); }
    console.log(`== ${n}: ${r.isError ? 'ISERROR ' : ''}` + r.content.filter(c => c.type === 'text').map(c => c.text).join(' | ').slice(0, 700));
  } catch (e) { console.log(`== ${n}: THROWN ${e.message.slice(0, 300)}`); }
};
await call('check_bridge');
await call('create_document', { width: 210, height: 297, pages: 2 });
await call('setup_hebrew_document');
await call('create_text_frame', { content: 'כותרת ראשית לבדיקה\nזו פסקה ראשונה בעברית עם מספר 2026 ותאריך 17.12.2026, וגם מילה באנגלית InDesign באמצע.', x: 20, y: 20, width: 170, height: 60, fontSize: 18 });
await call('create_text_frame', { content: 'English paragraph stays left to right.', x: 20, y: 100, width: 170, height: 20 });
await call('check_hebrew');
await call('see_page', { pageIndex: 0, resolution: 60 });
await call('batch', { steps: [ { tool: 'indclaude_create_rectangle', args: { x: 20, y: 140, width: 50, height: 30, fillColor: '#2266cc' } }, { tool: 'create_ellipse', args: { x: 80, y: 140, width: 30, height: 30, fillColor: '#cc3322' } }, { tool: 'delete_object', args: { id: 1, confirmDestructive: true } }, { tool: 'create_ellipse', args: { x: 120, y: 140, width: 30, height: 30 } } ] });
console.log(await s.executor.run('app.activeDocument.undoHistory.slice(0,6).join(" / ")'));
await call('undo', { steps: 2 });
await call('undo', { steps: 50 });
