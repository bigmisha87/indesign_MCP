// Tool registry: the one place that knows every tool.
//
// Each tool module returns { definitions, handlers }. A definition holds the MCP schema plus
// what the server needs to know about the tool:
//   modifies   true when the tool changes the open document (drives the workflow reminder)
//   paths, destructive, overwrites   what the safety policy checks (lib/policy.js)
// The registry checks that every definition has its handler (and the reverse), lists the tools
// as MCP expects them, validates arguments against the schema, applies the policy and calls
// the handler.

import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { withUndo } from './undo-context.js';
import { TOOL_PREFIX, unprefix, prefixMentions } from './prefix.js';

const SERVER_FIELDS = ['modifies', 'readOnlyArg', 'paths', 'destructive', 'overwrites'];
const CONFIRM = { type: 'boolean', description: 'Confirm an action that deletes or overwrites (only when the user asked for it)', default: false };

// listed: names of the tools to list to the client (null = all); every tool stays callable, directly
// or from run_tools, so a short list costs the agent's context less without losing any tool
export function createRegistry(modules, { policy = null, listed = null } = {}) {
  const tools = new Map();
  // hooks.beforeModify(def, args): runs before every tool with modifies: true; a returned line is
  // appended to the tool's result, a failure never blocks the tool (review-tools: automatic snapshot)
  const beforeModify = [];
  // hooks.beforeCall(def, args): runs before every tool; a returned line is appended to its result
  // (review-tools: the review reminder at save / close)
  const beforeCall = [];
  // hooks.afterModify(def, args): runs after every modifying tool that succeeded (review-tools: the
  // agent's footprint for the change history)
  const afterModify = [];
  for (const m of modules) {
    if (typeof m.hooks?.afterModify === 'function') afterModify.push(m.hooks.afterModify);
    if (typeof m.hooks?.beforeModify === 'function') beforeModify.push(m.hooks.beforeModify);
    if (typeof m.hooks?.beforeCall === 'function') beforeCall.push(m.hooks.beforeCall);
    for (const def of m.definitions) {
      if (tools.has(def.name)) throw new Error(`Tool ${def.name} is defined twice`);
      if (typeof def.modifies !== 'boolean') throw new Error(`Tool ${def.name} must declare modifies: true | false`);
      const handler = m.handlers[def.name];
      if (typeof handler !== 'function') throw new Error(`Tool ${def.name} has no handler`);
      for (const key of def.paths || []) if (!def.inputSchema?.properties?.[key]) throw new Error(`Tool ${def.name}: path "${key}" is not in its schema`);
      // a tool that can need a confirmation always advertises the parameter
      if ((def.destructive || def.overwrites) && !def.inputSchema.properties.confirmDestructive) {
        def.inputSchema = { ...def.inputSchema, properties: { ...def.inputSchema.properties, confirmDestructive: CONFIRM } };
      }
      tools.set(def.name, { def, handler });
    }
    for (const name of Object.keys(m.handlers)) {
      if (!m.definitions.some((d) => d.name === name)) throw new Error(`Handler ${name} has no definition`);
    }
  }

  const allNames = [...tools.keys()];
  const shown = [...tools.values()].filter(({ def }) => !listed || listed.includes(def.name)).map(({ def }) => {
    const out = { ...def, name: `${TOOL_PREFIX}${def.name}`, description: prefixMentions(def.description, allNames) };
    for (const f of SERVER_FIELDS) delete out[f];
    return out;
  });

  const get = (rawName) => {
    const name = unprefix(rawName);
    const t = tools.get(name);
    if (!t) throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    return t;
  };

  return {
    names: () => [...tools.keys()],
    list: () => shown,
    definition: (name) => get(name).def,
    modifies: (name, args) => isModifying(get(name).def, args),
    // Validate, apply the safety policy, then run the handler; returns the MCP result
    // the client's text: tool names in results read with the prefix it calls them by
    prefixText: (text) => prefixMentions(text, allNames),
    async call(rawName, args) {
      const name = unprefix(rawName);
      const { def, handler } = get(name);
      const valid = validateArguments(def, args);
      const applied = policy ? policy.apply(def, valid) : valid;
      const notes = [];
      // a parameter the tool does not have is ignored: say so, or a fill or size silently goes missing
      const props = def.inputSchema?.properties;
      if (props && args && typeof args === 'object') {
        const unknown = Object.keys(args).filter((k) => !(k in props));
        if (unknown.length) notes.push(`Note: ${name} has no parameter ${unknown.map((k) => `"${k}"`).join(', ')}, so it was ignored. Its parameters: ${Object.keys(props).join(', ')}.`);
      }
      for (const hook of beforeCall) {
        try { const note = await hook(def, applied); if (note) notes.push(note); } catch { /* a reminder never blocks a tool */ }
      }
      // readOnlyArg: a modifying tool called with that argument true only reads (run_script readOnly)
      if (isModifying(def, applied)) {
        for (const hook of beforeModify) {
          try { const note = await hook(def, applied); if (note) notes.push(note); } catch (e) { notes.push(`(automatic snapshot skipped: ${e.message})`); }
        }
      }
      // a modifying call is one named step in InDesign's Edit > Undo (lib/undo-context.js)
      const result = isModifying(def, applied) ? await withUndo(name, () => handler(applied)) : await handler(applied);
      if (isModifying(def, applied)) {
        for (const hook of afterModify) {
          try { const note = await hook(def, applied); if (note) notes.push(note); } catch { /* the history never blocks a tool */ }
        }
      }
      if (!notes.length || !result?.content) return result;
      return { ...result, content: [...result.content, ...notes.map((text) => ({ type: 'text', text }))] };
    },
  };
}

// A tool modifies the document unless it declares a read-only argument and the call sets it
export const isModifying = (def, args) => def.modifies && !(def.readOnlyArg && args?.[def.readOnlyArg] === true);

// Check tool arguments against the tool's inputSchema before any script is generated.
// Numbers (also numeric strings), booleans, strings, arrays and enums are type-checked, so
// a malformed value can never end up as code in a generated script.
export function validateArguments(def, args) {
  const toolName = def.name;
  const schema = def.inputSchema || {};
  const input = args && typeof args === 'object' && !Array.isArray(args) ? { ...args } : {};
  for (const key of schema.required || []) {
    if (input[key] === undefined || input[key] === null) {
      throw new McpError(ErrorCode.InvalidParams, `Missing required parameter "${key}" for ${toolName}`);
    }
  }
  const bad = (key, expected, value) => {
    throw new McpError(ErrorCode.InvalidParams, `Invalid parameter "${key}" for ${toolName}: expected ${expected}, got ${JSON.stringify(value)}`);
  };
  const check = (key, spec, value) => {
    if (value === undefined || value === null || !spec) return value;
    switch (spec.type) {
      case 'number': {
        const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
        if (typeof n !== 'number' || !Number.isFinite(n)) bad(key, 'a number', value);
        return n;
      }
      case 'boolean':
        if (typeof value !== 'boolean') bad(key, 'true or false', value);
        return value;
      case 'string':
        if (typeof value !== 'string') bad(key, 'a string', value);
        if (spec.enum && !spec.enum.includes(value)) bad(key, `one of ${spec.enum.join(', ')}`, value);
        return value;
      case 'array':
        if (!Array.isArray(value)) bad(key, 'an array', value);
        return spec.items ? value.map((v, i) => check(`${key}[${i}]`, spec.items, v)) : value;
      case 'object':
        if (typeof value !== 'object' || Array.isArray(value)) bad(key, 'an object', value);
        return value;
      default:
        return value;
    }
  };
  for (const [key, spec] of Object.entries(schema.properties || {})) {
    if (key in input) input[key] = check(key, spec, input[key]);
  }
  return input;
}
