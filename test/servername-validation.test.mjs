import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 回归：serverName 必须与 DSH dsh-mcp-client src/config.ts:26 一致（^[A-Za-z0-9_-]{1,32}$）。
// 旧实现用 [A-Za-z0-9_.-]+ 允许点与超长名，写进 patch 后 DSH 加载失败——写进去了但没生效。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-sname-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
const patch = path.join(prof, 'cordis.patch.yml');
const { runAction } = await import('../lib/actions.mjs');

function fresh() { fs.writeFileSync(patch, 'entries:\n'); }

test('mcp.add 接受 DSH 合法名（字母/数字/下划线/连字符，≤32）', () => {
  fresh();
  const r = runAction('mcp.add', { serverName: 'good_name-123', command: 'node' }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
});

test('mcp.add 拒绝含点的名（DSH 正则不含点）', () => {
  fresh();
  const r = runAction('mcp.add', { serverName: 'bad.name', command: 'node' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /serverName 非法/);
  assert.equal(fs.readFileSync(patch, 'utf8').includes('bad.name'), false, '非法名不得写进 patch');
});

test('mcp.add 拒绝超过 32 字符的名', () => {
  fresh();
  const r = runAction('mcp.add', { serverName: 'a'.repeat(33), command: 'node' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /≤32/);
});

test('mcp.add 拒绝空名', () => {
  fresh();
  const r = runAction('mcp.add', { serverName: '', command: 'node' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
