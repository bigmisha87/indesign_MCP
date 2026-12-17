import { InDesignMCPServer } from '../index.js';
const s = new InDesignMCPServer();
try { const r = await s.registry.call('delete_object', { id: 999999, confirmDestructive: true }); console.log(JSON.stringify(r).slice(0,300)); } catch (e) { console.log('THROWN:', e.message.slice(0,200)); }
