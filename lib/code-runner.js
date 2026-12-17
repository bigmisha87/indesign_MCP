// Code mode runner: a child process with no file system, child process or worker access (Node's
// permission model) that runs the agent's code. The code reaches InDesign only through the
// server's tools: `await tools.<name>(args)` sends the call to the parent (lib/code-mode.js), which
// runs it through the registry (schema, path policy, confirmations, snapshots) and sends back the
// text. Messages: parent -> { type: 'run', code } | { type: 'result', id, text } | { type: 'error', id, message };
// child -> { type: 'call', id, name, args } | { type: 'done', value, logs } | { type: 'failed', message, logs }.

const pending = new Map();
let next = 1;
const logs = [];

const callTool = (name, args) => new Promise((resolve, reject) => {
  const id = next++;
  pending.set(id, { resolve, reject });
  process.send({ type: 'call', id, name, args: args ?? {} });
});

// tools.find_text({ ... }) -> text; tools.call("find_text", { ... }) the same
const tools = new Proxy({}, {
  get: (_, name) => {
    if (name === 'then') return undefined;   // not a promise
    if (name === 'call') return (n, a) => callTool(String(n), a);
    return (args) => callTool(String(name), args);
  },
});
const fmt = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const sandboxConsole = { log: (...a) => logs.push(a.map(fmt).join(' ')), error: (...a) => logs.push(a.map(fmt).join(' ')) };

process.on('message', async (m) => {
  if (m.type === 'result' || m.type === 'error') {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (p) (m.type === 'result' ? p.resolve(m.text) : p.reject(new Error(m.message)));
    return;
  }
  if (m.type !== 'run') return;
  try {
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    const value = await new AsyncFunction('tools', 'console', m.code)(tools, sandboxConsole);
    process.send({ type: 'done', value: value === undefined ? null : value, logs });
  } catch (e) {
    process.send({ type: 'failed', message: e && e.message ? e.message : String(e), logs });
  }
});
