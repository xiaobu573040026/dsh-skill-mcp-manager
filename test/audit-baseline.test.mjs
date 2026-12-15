/** 回归测试：成本口径与漂移基线必须与「调用入口」无关。
 *
 * 真实事故（2026-12-10）：CLI 的 build() 会把 HOST_BUNDLE_SKILLS 拼进 inv.skills（给清单展示），
 * 宿主进程拿的是未拼装的 scanAll 结果。于是同一份代码 CLI 报 16 个 skill、宿主报 14 个，
 * hostBundle.count 一边 2 一边 0，基线与判定两侧不对称 -> /drift 每次都报「新增/删除 2 个 skill」。
 * 误报比不报更坏：它会训练用户忽略 drift。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditCost, diffBaseline, writeBaseline, baselinePath } from '../lib/audit.mjs';
import { HOST_BUNDLE_SKILLS, HOST_DEFAULT_ROOT_SKILLS, ALL_HOST_SKILLS } from '../lib/inventory.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-audit-'));
const skill = (name, source = 'plugin') => ({
  name, profile: 'desktop', source, bytes: 100, sha8: 'abcd1234',
  writeState: 'editable', complete: true, owner: '@x/y', description: 'desc',
});
// 纯 profile 侧（宿主 /audit 拿到的形态）
const invPlain = (n = 3) => {
  const skills = Array.from({ length: n }, (_, i) => skill('s' + i));
  return {
    profiles: [{ profile: 'desktop', base: '/b', patch: { sha8: 'aaaa1111', bytes: 100, lines: 5, backups: 0 }, entryCount: 2, plugins: [], skills }],
    skills, mcp: [], stats: {},
  };
};
// CLI build() 的形态：额外拼上 (host) 条目
const invHostAppended = (n = 3) => {
  const b = invPlain(n);
  return { ...b, skills: b.skills.concat(ALL_HOST_SKILLS.map((s) => ({ ...s, profile: '(host)' }))) };
};

test('hostBundle.count 不因调用方是否拼装 HOST_BUNDLE_SKILLS 而变', () => {
  const a = auditCost(invPlain(), {});
  const b = auditCost(invHostAppended(), {});
  assert.equal(a.resident.hostBundle.count, ALL_HOST_SKILLS.length, '宿主自带必须全算（bundle 2 + default-root 4）');
  assert.equal(b.resident.hostBundle.count, ALL_HOST_SKILLS.length, '拼装后不能翻倍');
  assert.equal(a.resident.skillCatalog.count, 3);
  assert.equal(b.resident.skillCatalog.count, 3, '目录条数不能把 host 算进去');
  assert.equal(a.resident.totalTokens, b.resident.totalTokens, '两个入口的常驻成本必须相同');
});

test('基线不记 host-bundle，只记 profile 侧', () => {
  const dir = tmp();
  writeBaseline(invHostAppended(), dir);
  const base = JSON.parse(fs.readFileSync(baselinePath(dir), 'utf8'));
  assert.equal(base.skills.filter((s) => String(s.source).startsWith('host-')).length, 0, 'host-bundle 与 host-default-root 都不能进基线');
  assert.equal(base.skills.length, 3);
});

test('CLI 拼装形态比对纯 profile 基线 -> clean（这正是之前的误报）', () => {
  const dir = tmp();
  writeBaseline(invPlain(), dir);
  const d = diffBaseline(invHostAppended(), dir);
  assert.deepEqual(d.skills, { added: [], removed: [] }, '误报：' + JSON.stringify(d.skills));
  assert.equal(d.verdict, 'clean');
});

test('真的少一个 skill 必须报 removed（防止修成瞎子）', () => {
  const dir = tmp();
  writeBaseline(invPlain(3), dir);
  const d = diffBaseline(invPlain(2), dir);
  assert.equal(d.verdict, 'drifted');
  assert.deepEqual(d.skills.removed, ['s2']);
});

test('真的多一个 skill 必须报 added', () => {
  const dir = tmp();
  writeBaseline(invPlain(2), dir);
  const d = diffBaseline(invPlain(3), dir);
  assert.equal(d.verdict, 'drifted');
  assert.deepEqual(d.skills.added, ['s2']);
});

test('patch 字节变了必须报 patch-changed', () => {
  const dir = tmp();
  writeBaseline(invPlain(), dir);
  const changed = invPlain();
  changed.profiles[0].patch = { sha8: 'bbbb2222', bytes: 140, lines: 6, backups: 0 };
  const d = diffBaseline(changed, dir);
  assert.equal(d.verdict, 'drifted');
  assert.equal(d.profileChanges.length, 1);
  assert.equal(d.profileChanges[0].kind, 'patch-changed');
  assert.equal(d.profileChanges[0].bytes.delta, 40);
});

test('没有基线时报 no-baseline 而不是 clean', () => {
  const d = diffBaseline(invPlain(), tmp());
  assert.equal(d.hasBaseline, false);
  assert.equal(d.verdict, 'no-baseline');
});
