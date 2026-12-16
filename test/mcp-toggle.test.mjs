import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-triad-mcp-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), 'entries:\n');
const patch = path.join(prof, 'cordis.patch.yml');
const { runAction } = await import('../lib/actions.mjs');
const add = runAction('mcp.add', { serverName: 'demo', command: 'node', args: ['x'] }, { profile: 'desktop' });
assert.equal(add.ok, true, add.error);

test('mcp.toggle 停用 -> 写 disabled: true 且回读一致', () => {
  const r = runAction('mcp.toggle', { serverName: 'demo', disabled: true }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.disabled, true);
  assert.equal(r.verify, true);
  assert.match(fs.readFileSync(patch, 'utf8'), /disabled:\s*true/);
});

test('mcp.toggle 停用的 disabled 必须是行级（与 id/name 同级），不是 config 内部', () => {
  runAction('mcp.toggle', { serverName: 'demo', disabled: true }, { profile: 'desktop' });
  const txt = fs.readFileSync(patch, 'utf8');
  // 行级：先 id/name（6空格），再 disabled（6空格），再 config（6空格）——disabled 必须在 config 之前
  const idIdx = txt.indexOf('    - id: pstack-triad-mcp-demo');
  const disIdx = txt.indexOf('\n      disabled: true');
  const cfgIdx = txt.indexOf('\n      config:', idIdx);
  assert.ok(idIdx >= 0, '应有自家 id 行');
  assert.ok(disIdx > idIdx, 'disabled 应在 id 行之后');
  assert.ok(cfgIdx > disIdx, 'disabled 必须在 config 之前（行级），不能在 config 内部');
  assert.match(txt, /    - id: pstack-triad-mcp-demo\n      name: '[^']+'\n      disabled: true\n      config:/, 'disabled 必须与 id/name 同级');
});

test('mcp.toggle 启用 -> 不再有 disabled: true', () => {
  const r = runAction('mcp.toggle', { serverName: 'demo', disabled: false }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.disabled, false);
  assert.equal(r.verify, true);
  assert.equal(/disabled:\s*true/.test(fs.readFileSync(patch, 'utf8')), false);
});

test('mcp.toggle 不存在的 serverName -> 拒绝', () => {
  const r = runAction('mcp.toggle', { serverName: 'ghost', disabled: true }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /未找到/);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });