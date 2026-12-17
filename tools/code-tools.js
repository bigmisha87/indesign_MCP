// Code mode and tool discovery.
//
//   run_tools        one JavaScript program that calls many tools (lib/code-mode.js): loops, chained
//                    steps and filtering happen in the program, only its result reaches the agent
//   describe_tools   which tools do a job (search), or the exact parameters of named tools
//
// The registry reaches this module through ctx.tools ({ call, list }), bound by index.js once every
// module is registered.

import { runCode } from '../lib/code-mode.js';
import { searchTools, toolSignature } from '../lib/tool-search.js';
import { has } from '../lib/tool-context.js';

// Tools a program never calls: itself, and the unrestricted escape hatch
const BLOCKED = new Set(['run_tools', 'execute_indesign_code']);
const MAX_OUTPUT = 20000;

const textOf = (result) => (result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');

export function createCodeTools(ctx) {
  const definitions = [
    {
      name: 'run_tools',
      modifies: false,
      description: 'CODE MODE – several tool calls in one step, for loops over objects or pages, chained steps, and reading a lot to return a little. code is the body of an async JavaScript function: `await tools.find_text({ text: "12 €" })` calls any tool of this server by name (same checks, snapshots and confirmations as a direct call) and returns its text; a failing tool throws (catch it to go on). Return only what you need: the return value and console.log lines are all that comes back. tools.describe_tools({ names: ["…"] }) gives exact parameters. No files, network modules or InDesign scripts here: InDesign is reached through the tools only.',
      inputSchema: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'Body of an async function, e.g. `const ids = [4512, 4513]; const out = []; for (const id of ids) out.push(await tools.get_object_info({ id })); return out.map((t) => t.split("\\n")[1]);`' },
          purpose: { type: 'string', description: 'One line: what the program does' },
          timeoutSeconds: { type: 'number', description: 'Stop the program after this many seconds (5-900)', default: 300 },
        },
        required: ['code'],
      },
    },
    {
      name: 'describe_tools',
      modifies: false,
      description: 'Find the tool for a job before writing a script: query (words of the task, English or French, e.g. "replace font", "planches masquées") lists the matching tools with one line each; names gives their exact parameters as a compact signature (for run_tools or a direct call).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What you want to do' },
          names: { type: 'array', items: { type: 'string' }, description: 'Tool names to describe in full' },
          limit: { type: 'number', description: 'Matches listed for a query (1-30)', default: 8 },
        },
      },
    },
  ];

  const handlers = {
    run_tools: async (args) => {
      const code = String(args.code || '');
      if (!code.trim()) throw new Error('code is empty');
      if (code.length > 50000) throw new Error('code is longer than 50000 characters');
      const seconds = has(args.timeoutSeconds) ? Math.max(5, Math.min(900, ctx.jsNum(args.timeoutSeconds, 'timeoutSeconds'))) : 300;
      const callTool = async (name, toolArgs) => textOf(await ctx.tools.call(name, toolArgs));
      let out;
      try {
        out = await runCode({ code, callTool, timeoutMs: seconds * 1000, blocked: BLOCKED });
      } catch (e) {
        const logs = e.logs?.length ? `\nConsole:\n${e.logs.join('\n')}` : '';
        const calls = e.calls?.length ? `\n(${e.calls.length} tool call(s) ran before the failure: ${e.calls.map((c) => c.name).join(', ')})` : '';
        throw new Error(`${e.message}${calls}${logs}`);
      }
      const value = out.value === null ? '(no return value)' : typeof out.value === 'string' ? out.value : JSON.stringify(out.value, null, 1);
      let text = [out.logs.length ? `Console:\n${out.logs.join('\n')}` : '', value].filter(Boolean).join('\n');
      if (text.length > MAX_OUTPUT) text = `${text.slice(0, MAX_OUTPUT)}\n… (${text.length - MAX_OUTPUT} more characters: return less)`;
      const names = [...new Set(out.calls.map((c) => c.name))];
      return { content: [{ type: 'text', text: `${text}\n(${out.calls.length} tool call(s)${names.length ? `: ${names.join(', ')}` : ''})` }] };
    },

    describe_tools: async (args) => {
      const defs = ctx.tools.list();
      const lines = [];
      if (Array.isArray(args.names) && args.names.length) {
        for (const n of args.names) {
          const d = defs.find((x) => x.name === String(n));
          lines.push(d ? toolSignature(d) : `${n}: no such tool (describe_tools({ query }) finds one)`);
        }
      }
      if (has(args.query)) {
        const limit = Math.max(1, Math.min(30, has(args.limit) ? ctx.jsNum(args.limit, 'limit') : 8));
        const hits = searchTools(defs, args.query, { limit, exclude: ['describe_tools', 'run_tools'] });
        lines.push(hits.length ? `Tools for "${args.query}":\n${hits.map((h) => `- ${h.name}: ${h.summary}`).join('\n')}` : `No tool matches "${args.query}": run_script covers a case no tool reaches.`);
      }
      if (!lines.length) throw new Error('Give query (what you want to do) or names (tools to describe)');
      return { content: [{ type: 'text', text: lines.join('\n\n') }] };
    },
  };

  return { definitions, handlers };
}
