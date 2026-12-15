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