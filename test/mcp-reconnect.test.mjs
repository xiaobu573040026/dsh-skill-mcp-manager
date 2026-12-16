import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-mcp-reconn-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), 'entries:\n');
const { runAction } = await import('../lib/actions.mjs');
const add = runAction('mcp.add', { serverName: 'demo', command: 'node', args: ['s.js'] }, { profile: 'desktop' });
assert.equal(add.ok, true, add.error);

test('启用状态的 MCP 重连后仍启用，steps=2', () => {
  const r = runAction('mcp.reconnect', { serverName: 'demo' }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.wasDisabled, false);
  assert.equal(r.steps, 2);
  const txt = fs.readFileSync(path.join(prof, 'cordis.patch.yml'), 'utf8');
  assert.equal(/disabled:\s*true/.test(txt), false);
});

test('禁用状态的 MCP 重连后仍禁用，steps=3', () => {
  assert.equal(runAction('mcp.toggle', { serverName: 'demo', disabled: true }, { profile: 'desktop' }).ok, true);
  const r = runAction('mcp.reconnect', { serverName: 'demo' }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.wasDisabled, true);
  assert.equal(r.steps, 3);
  const txt = fs.readFileSync(path.join(prof, 'cordis.patch.yml'), 'utf8');
  assert.equal(/disabled:\s*true/.test(txt), true);
});

test('不存在的 MCP 重连被拒绝', () => {
  const r = runAction('mcp.reconnect', { serverName: 'ghost' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /未找到/);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });