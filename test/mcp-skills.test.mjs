// Skills over MCP: the running server serves skills/ (the plugin's skill) through the extension
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { InDesignMCPServer } from '../index.js';
import { createExecutor, memoryAdapter } from '../lib/executor.js';
import { loadSkills, SKILLS_EXTENSION } from '../lib/mcp-skills.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillFile = fs.readFileSync(path.join(root, 'skills/indesign/SKILL.md'));

const connect = async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'indesign-mcp-skills-'));
  const server = new InDesignMCPServer({ executor: createExecutor({ tempDir, adapter: memoryAdapter(() => 'ok') }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.server.connect(a);
  const client = new Client({ name: 't', version: '1' }, { capabilities: {} });
  await client.connect(b);
  return client;
};
const Any = z.object({}).passthrough();

test('the server announces the skills extension and lists the plugin skill with its digest', async () => {
  const client = await connect();
  assert.ok(client.getServerCapabilities().extensions[SKILLS_EXTENSION]);
  const list = await client.request({ method: 'skills/list', params: {} }, Any);
  assert.equal(list.resultType, 'complete');
  assert.equal(list.cacheScope, 'public');
  const [skill] = list.skills;
  assert.equal(skill.uri, 'skill://indesign/SKILL.md');
  assert.equal(skill.frontmatter.name, 'indesign');
  assert.match(skill.frontmatter.description, /^Adobe InDesign/);
  assert.deepEqual(skill.resources, [{ uri: 'skill://indesign/SKILL.md', size: skillFile.length, digest: `sha256:${crypto.createHash('sha256').update(skillFile).digest('hex')}` }]);
  await client.close();
});

test('skills/get and resources/read give the same file the plugin loads', async () => {
  const client = await connect();
  const got = await client.request({ method: 'skills/get', params: { uri: 'skill://indesign/SKILL.md' } }, Any);
  assert.equal(got.skill.frontmatter.name, 'indesign');
  const read = await client.readResource({ uri: 'skill://indesign/SKILL.md' });
  assert.equal(read.contents[0].text, skillFile.toString('utf8'));
  assert.equal(read.contents[0].mimeType, 'text/markdown');
  const { resources } = await client.listResources();
  assert.ok(resources.some((r) => r.uri === 'skill://indesign/SKILL.md'));
  await assert.rejects(client.request({ method: 'skills/get', params: { uri: 'skill://nope/SKILL.md' } }, Any), /-32602.*Unknown skill/);
  await assert.rejects(client.readResource({ uri: 'skill://indesign/other.md' }), /Unknown resource/);
  await client.close();
});

test('a skill whose name is not its folder name is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indesign-mcp-skills-'));
  fs.mkdirSync(path.join(dir, 'pages'));
  fs.writeFileSync(path.join(dir, 'pages/SKILL.md'), '---\nname: other\ndescription: x\n---\n');
  assert.throws(() => loadSkills(dir), /name must be "pages"/);
});
