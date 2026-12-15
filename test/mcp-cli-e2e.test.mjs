import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parsePatch } from '../lib/inventory.mjs';
import * as W from '../lib/mcp-write.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MCP = path.join(PKG, 'mcp.mjs');
const REF = ['# 别人的注释', '- insert:', '    - id: someone-else', "      name: '@deepseek-ai/dsh-something'", '      config:', '        keep: me', '', '- id: another-foreign-row', '  disabled: false', ''].join('\n');

// 每个用例一个独立临时 DSH_HOME：不碰真实 profile，也不会互相串味
function sandbox(name) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-triad-e2e-' + name + '-'));
  const prof = path.join(home, 'profiles', 'probe');
  fs.mkdirSync(prof, { recursive: true });
  fs.writeFileSync(path.join(prof, 'package.json'), '{ "name": "probe", "dependencies": {} }\n');
  const patch = path.join(prof, 'cordis.patch.yml');
  fs.writeFileSync(patch, REF);
  return { home, patch };
}

const run = (args, home) => {
  const r = spawnSync(process.execPath, [MCP].concat(args), {
    cwd: PKG,
    env: Object.assign({}, process.env, { PSTACK_DSH_HOME: home }),
    encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};

test('spec-file 通道：含 @scope / --flag=1 / 空格路径 / env 值含 = 全部原样落盘', () => {
  const { home, patch } = sandbox('spec');
  const specPath = path.join(home, 'spec.json');
  fs.writeFileSync(specPath, JSON.stringify({
    server: 'probeC', transport: 'stdio', command: 'npx',
    args: ['-y', '@scope/pkg', '--flag=1', 'C:\\Program Files\\x y\\bin.js'],
    env: { A: '1', B: 'x=y', PATH_EXTRA: 'C:\\a b\\c' },
  }));
  const r = run(['add', '--profile', 'probe', '--spec-file', specPath, '--apply'], home);
  assert.equal(r.code, 0, r.out);
  const es = parsePatch(fs.readFileSync(patch, 'utf8'));
  const mine = es.find((e) => e.id === 'pstack-triad-mcp-probeC');
  assert.ok(mine, '行必须存在');
  assert.deepEqual(mine.config.args, ['-y', '@scope/pkg', '--flag=1', 'C:\\Program Files\\x y\\bin.js']);
  assert.equal(mine.config.env.B, 'x=y');
  assert.equal(mine.config.env.PATH_EXTRA, 'C:\\a b\\c');
});

test('spec-file 路径被包了引号也能找到（cmd 会把引号当字面量）', () => {
  const { home, patch } = sandbox('quote');
  const specPath = path.join(home, 'spec.json');
  fs.writeFileSync(specPath, JSON.stringify({ server: 'q', command: 'node' }));
  const r = run(['add', '--profile', 'probe', '--spec-file', '"' + specPath + '"', '--apply'], home);
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.readFileSync(patch, 'utf8').includes('pstack-triad-mcp-q'));
});

test('add → list 能看到 args 与 env 键', () => {
  const { home } = sandbox('list');
  const specPath = path.join(home, 'spec.json');
  fs.writeFileSync(specPath, JSON.stringify({ server: 'L', command: 'node', args: ['a.js', '--flag'], env: { K: 'v' } }));
  assert.equal(run(['add', '--profile', 'probe', '--spec-file', specPath, '--apply'], home).code, 0);
  const l = run(['list', '--profile', 'probe'], home);
  assert.equal(l.code, 0);
  assert.match(l.out, /node "a\.js" "--flag" env=\{K\}/);
});

test('add → remove 字节级还原（真实 CLI 两轮，非纯函数）', () => {
  const { home, patch } = sandbox('roundtrip');
  const specPath = path.join(home, 'spec.json');
  fs.writeFileSync(specPath, JSON.stringify({ server: 'RT', command: 'node', args: ['x'], env: { A: '1' } }));
  assert.equal(run(['add', '--profile', 'probe', '--spec-file', specPath, '--apply'], home).code, 0);
  assert.notEqual(fs.readFileSync(patch, 'utf8'), REF);
  assert.equal(run(['remove', '--profile', 'probe', '--server', 'RT', '--apply'], home).code, 0);
  const d = W.diffText(REF, fs.readFileSync(patch, 'utf8'));
  assert.equal(d.equal, true, '差异在 L' + d.line + ' ref=' + d.ref + ' now=' + d.now);
});

test('dry-run 不落盘', () => {
  const { home, patch } = sandbox('dry');
  const specPath = path.join(home, 'spec.json');
  fs.writeFileSync(specPath, JSON.stringify({ server: 'D', command: 'node' }));
  const r = run(['add', '--profile', 'probe', '--spec-file', specPath], home);
  assert.equal(r.code, 0);
  assert.match(r.out, /dry-run/);
  assert.equal(fs.readFileSync(patch, 'utf8'), REF);
});

test('重复 add 拒绝（exit 3），消息说明 config 是整体替换', () => {
  const { home } = sandbox('dup');
  const specPath = path.join(home, 'spec.json');
  fs.writeFileSync(specPath, JSON.stringify({ server: 'DUP', command: 'node' }));
  assert.equal(run(['add', '--profile', 'probe', '--spec-file', specPath, '--apply'], home).code, 0);
  const r = run(['add', '--profile', 'probe', '--spec-file', specPath, '--apply'], home);
  assert.equal(r.code, 3);
  assert.match(r.out, /REFUSE/);
});

test('删别人的行被拒绝（exit 3），且不动文件', () => {
  const { home, patch } = sandbox('foreign');
  const r = run(['remove', '--profile', 'probe', '--server', 'someone-else', '--apply'], home);
  assert.equal(r.code, 3);
  assert.equal(fs.readFileSync(patch, 'utf8'), REF);
});

test('未知 profile 退出 2', () => {
  const { home } = sandbox('noprof');
  const r = run(['list', '--profile', 'nope'], home);
  assert.equal(r.code, 2);
  assert.match(r.out, /profile not found/);
});
