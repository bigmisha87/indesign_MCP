// Every tool is listed as indclaude_<name>, so this server can sit next to other InDesign
// connectors without name clashes (the same scheme as aeclaude_ in AE.CLAUDE.MCP). Inside the
// server, tools keep their short names; calls with or without the prefix both work.

export const TOOL_PREFIX = 'indclaude_';

export const unprefix = (name) => (typeof name === 'string' && name.startsWith(TOOL_PREFIX) ? name.slice(TOOL_PREFIX.length) : name);

// Rewrite mentions of tool names in a text (descriptions, instructions, results) to the prefixed
// names. Only names with an underscore are rewritten, so plain words ("undo", "batch") stay prose.
export function prefixMentions(text, names) {
  if (typeof text !== 'string' || !text) return text;
  const list = names.filter((n) => n.includes('_')).sort((a, b) => b.length - a.length);
  if (!list.length) return text;
  const re = new RegExp(`(?<![A-Za-z0-9_])(${list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9_])`, 'g');
  return text.replace(re, `${TOOL_PREFIX}$1`);
}
