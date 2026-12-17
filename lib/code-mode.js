// Code mode: the agent sends one short JavaScript program instead of a chain of tool calls. The
// program runs in a child process (lib/code-runner.js) locked down by Node's permission model: no
// file system, no child processes, no workers. Its only way out is `tools.<name>(args)`, which
// comes back here and goes through the registry like any MCP call. Only the program's return
// value and its console lines go back to the agent, so intermediate results never fill its context.
//
//   const out = await runCode({ code, callTool, timeoutMs, maxCalls });
//   out -> { value, logs, calls: [{ name, ms, ok }] }; a failing program rejects with its message

import { fork } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'code-runner.js');
export const MIN_NODE = 22;   // the permission model (--permission) is stable from Node 22
export const codeModeAvailable = () => Number(process.versions.node.split('.')[0]) >= MIN_NODE;

export function runCode({ code, callTool, timeoutMs = 300000, maxCalls = 500, blocked = new Set() }) {
  if (!codeModeAvailable()) return Promise.reject(new Error(`run_tools needs Node.js ${MIN_NODE} or later (this server runs on ${process.versions.node}); call the tools one by one`));
  return new Promise((resolve, reject) => {
    const calls = [];
    const child = fork(RUNNER, [], { execArgv: ['--permission', `--allow-fs-read=${RUNNER}`], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let stderr = '', settled = false;
    child.stderr.on('data', (d) => { stderr += d; });
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); child.kill(); fn(v); };
    const timer = setTimeout(() => finish(reject, new Error(`the program ran longer than ${Math.round(timeoutMs / 1000)} s (${calls.length} tool calls done)`)), timeoutMs);
    child.on('message', async (m) => {
      if (m.type === 'call') {
        const started = Date.now();
        try {
          if (blocked.has(m.name)) throw new Error(`${m.name} cannot be called from run_tools`);
          if (calls.length >= maxCalls) throw new Error(`more than ${maxCalls} tool calls in one program`);
          const text = await callTool(m.name, m.args);
          calls.push({ name: m.name, ms: Date.now() - started, ok: true });
          if (!settled) child.send({ type: 'result', id: m.id, text });
        } catch (e) {
          calls.push({ name: m.name, ms: Date.now() - started, ok: false });
          if (!settled) child.send({ type: 'error', id: m.id, message: `${m.name}: ${String(e.message).replace(/^(MCP error -?\d+: )+/, '')}` });
        }
      } else if (m.type === 'done') finish(resolve, { value: m.value, logs: m.logs, calls });
      else if (m.type === 'failed') finish(reject, Object.assign(new Error(m.message), { logs: m.logs, calls }));
    });
    child.on('exit', (codeNum) => finish(reject, new Error(`the program stopped (exit ${codeNum})${stderr ? `: ${stderr.trim().split('\n').slice(-3).join(' ')}` : ''}`)));
    child.send({ type: 'run', code: String(code) });
  });
}
