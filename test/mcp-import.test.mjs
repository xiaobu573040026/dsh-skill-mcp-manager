import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanMcpImports, parseJsonLoose } from '../lib/mcp-import.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-import-home-'));
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-import-proj-'));
const w = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
w(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { demo: { command: 'npx', args: ['-y', 'x'], env: { A: '1' } } } }));
w(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { claudeone: { command: 'node', args: ['s.js'] } } }));
w(path.join(home, '.config', 'opencode', 'opencode.json'), JSON.stringify({ mcp: { oc: { command: ['node', 'a.js'], environment: { K: 'v' } } } }));
w(path.join(home, '.kimi', 'mcp.json'), JSON.stringify({ mcpServers: { bad: { url: 'http://x' } } }));
w(path.join(home, '.qoder', 'mcp.json'), '{ this is not json');

const res = scanMcpImports({ home, project });
const all = [];
for (const s of res.sources) for (const sv of s.servers) all.push({ ...sv, id: s.id, scope: s.scope });
const byName = Object.fromEntries(all.map((x) => [x.serverName, x]));

test('cursor 用户配置的 stdio 服务器可解析（含 args/env）', () => {
  assert.ok(byName.demo);
  assert.equal(byName.demo.command, 'npx');
  assert.deepEqual(byName.demo.args, ['-y', 'x']);
  assert.deepEqual(byName.demo.env, ['A=1']);
  assert.equal(byName.demo.id, 'cursor');
});

test('claude 项目 .mcp.json 可解析', () => {
  assert.ok(byName.claudeone);
  assert.equal(byName.claudeone.scope, 'project');
});

test('opencode 形状（command 数组 + environment）可解析', () => {
  assert.equal(byName.oc.command, 'node');
  assert.deepEqual(byName.oc.args, ['a.js']);
  assert.deepEqual(byName.oc.env, ['K=v']);
});

test('远程 URL 型记为 skipped 而不是崩', () => {
  const kimi = res.sources.find((s) => s.id === 'kimi');
  assert.ok(kimi);
  assert.equal(kimi.servers.length, 0);
  assert.ok(kimi.skipped.length === 1);
});

test('坏 JSON 进 error 字段，不抛错', () => {
  const q = res.sources.find((s) => s.id === 'qoder');
  assert.ok(q && q.error);
});

test('不存在的来源不产生条目', () => {
  assert.equal(res.sources.some((s) => s.id === 'gemini'), false);
});


test('parseJsonLoose 不破坏字符串内的逗号括号（回归）', () => {
  const r = parseJsonLoose('{"mcpServers":{"x":{"command":"echo a,}"}}}');
  assert.equal(r.mcpServers.x.command, 'echo a,}');
});
test('parseJsonLoose 不把字符串里的 // 当注释', () => {
  const r = parseJsonLoose('{"mcpServers":{"x":{"command":"node http://x/y"}}}');
  assert.equal(r.mcpServers.x.command, 'node http://x/y');
});
test('parseJsonLoose 仍处理字符串外的注释与尾逗号', () => {
  const r = parseJsonLoose('{ // hi\n "mcpServers": {"y": {"command": "ok", "args": ["a",]}}}');
  assert.equal(r.mcpServers.y.command, 'ok');
  assert.deepEqual(r.mcpServers.y.args, ['a']);
});

test.after(() => { try { fs.rmSync(home, { recursive: true, force: true }); } catch {} try { fs.rmSync(project, { recursive: true, force: true }); } catch {} });