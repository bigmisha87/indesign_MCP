// Skills over MCP (extension io.modelcontextprotocol/skills, SEP-2640): the server serves the
// skills of its skills/ folder, the same files the Claude Code plugin loads, so a client that
// supports the extension gets the skill from the running server and it always matches the tools.
//   skills/list, skills/get   the skill entries (frontmatter, files with sha256 digest and size)
//   resources/list, resources/read   each file as a skill://<name>/<file> resource
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { ErrorCode, ListResourcesRequestSchema, McpError, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js';

export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills';
const CACHE = { ttlMs: 5 * 60 * 1000, cacheScope: 'public' };

// SKILL.md frontmatter: the flat "key: value" lines this repository writes
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) throw new Error('SKILL.md has no frontmatter');
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  if (!out.name || !out.description) throw new Error('SKILL.md frontmatter needs name and description');
  return out;
}

// Every file of every skill folder, read once: [{ name, frontmatter, files: [{ rel, uri, bytes, digest }] }]
export function loadSkills(dir) {
  if (!fs.existsSync(dir)) return [];
  const skills = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const root = path.join(dir, name);
    if (!fs.existsSync(path.join(root, 'SKILL.md'))) continue;
    const files = [];
    const walk = (sub) => {
      for (const entry of fs.readdirSync(path.join(root, sub), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const rel = sub ? `${sub}/${entry.name}` : entry.name;
        if (entry.name.startsWith('.')) continue;
        if (entry.isDirectory()) { walk(rel); continue; }
        const bytes = fs.readFileSync(path.join(root, rel));
        files.push({ rel, uri: `skill://${name}/${rel}`, bytes, digest: `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}` });
      }
    };
    walk('');
    const frontmatter = parseFrontmatter(files.find((f) => f.rel === 'SKILL.md').bytes.toString('utf8'));
    if (frontmatter.name !== name) throw new Error(`skills/${name}/SKILL.md: name must be "${name}" (the folder name)`);
    skills.push({ name, frontmatter, files });
  }
  return skills;
}

export const skillEntry = (s) => ({
  uri: `skill://${s.name}/SKILL.md`,
  frontmatter: s.frontmatter,
  resources: s.files.map((f) => ({ uri: f.uri, digest: f.digest, size: f.bytes.length })),
});

const mimeOf = (rel) => (/\.md$/i.test(rel) ? 'text/markdown' : /\.json$/i.test(rel) ? 'application/json' : 'text/plain');

// The request handlers, independent of the SDK (tested offline)
export function skillsHandlers(skills) {
  const files = new Map(skills.flatMap((s) => s.files.map((f) => [f.uri, { skill: s, file: f }])));
  return {
    list: () => ({ resultType: 'complete', skills: skills.map(skillEntry), ...CACHE }),
    get: (uri) => {
      const s = skills.find((k) => `skill://${k.name}/SKILL.md` === uri);
      if (!s) throw new McpError(ErrorCode.InvalidParams, `Unknown skill: ${uri} (skills/get takes the URI of a SKILL.md)`);
      return { resultType: 'complete', skill: skillEntry(s), ...CACHE };
    },
    resources: () => [...files.values()].map(({ skill, file }) => ({
      uri: file.uri,
      name: file.rel === 'SKILL.md' ? skill.frontmatter.name : `${skill.name}/${file.rel}`,
      ...(file.rel === 'SKILL.md' ? { description: skill.frontmatter.description } : {}),
      mimeType: mimeOf(file.rel),
    })),
    read: (uri) => {
      const hit = files.get(uri);
      if (!hit) return null;
      return { contents: [{ uri, mimeType: mimeOf(hit.file.rel), text: hit.file.bytes.toString('utf8') }] };
    },
  };
}

// Capabilities to merge into the server's: resources, plus the extension
export const skillsCapabilities = () => ({ resources: {}, extensions: { [SKILLS_EXTENSION]: {} } });

export function registerSkills(server, dir) {
  const h = skillsHandlers(loadSkills(dir));
  const params = z.object({}).passthrough().optional();
  server.setRequestHandler(z.object({ method: z.literal('skills/list'), params }), async () => h.list());
  server.setRequestHandler(z.object({ method: z.literal('skills/get'), params: z.object({ uri: z.string() }).passthrough() }), async (req) => h.get(req.params.uri));
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: h.resources() }));
  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    const out = h.read(req.params.uri);
    if (!out) throw new McpError(ErrorCode.InvalidParams, `Unknown resource: ${req.params.uri}`);
    return out;
  });
  return h;
}
