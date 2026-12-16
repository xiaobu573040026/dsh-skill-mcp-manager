import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { denyTools, createRestrictManager } from '../lib/mcp-restrict.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-restrict-'));
function writeRules(rules) { fs.writeFileSync(path.join(tmp, 'filter.json'), JSON.stringify({ version: 1, rules })); }

test('denyTools：只拦命中 deny 规则的 mcp__ 工具', () => {
  writeRules({ fs: { mode: 'deny', tools: ['write'] } });
  const d = denyTools(['mcp__fs__read', 'mcp__fs__write', 'run_code'], { fs: { mode: 'deny', tools: ['write'] } });
  assert.deepEqual(d, ['mcp__fs__write']);
});

test('agent created 时应用 restrict({deny})', () => {
  writeRules({ fs: { mode: 'deny', tools: ['write'] } });
  const calls = [];
  const mgr = createRestrictManager(tmp, (agent) => agent.scope, { warn() {} });
  const agent = { scope: {
    names: () => new Set(['mcp__fs__read', 'mcp__fs__write']),
    restrict: (spec) => { calls.push(spec); return () => {}; },
  } };
  const r = mgr.applyToAgent(agent);
  assert.equal(r.ok, true);
  assert.deepEqual(calls[0].deny, ['mcp__fs__write']);
  assert.equal(mgr.appliedCount(), 1);
});

test('重复 apply 幂等：相同 deny 不重复注册（防前缀缓存失效）', () => {
  writeRules({ fs: { mode: 'deny', tools: ['write'] } });
  let restrictCalls = 0, released = 0;
  const mgr = createRestrictManager(tmp, (a) => a.scope, { warn() {} });
  const agent = { scope: {
    names: () => new Set(['mcp__fs__write']),
    restrict: () => { restrictCalls++; return () => { released++; }; },
  } };
  mgr.applyToAgent(agent);
  const second = mgr.applyToAgent(agent);
  assert.equal(second.unchanged, true);
  assert.equal(restrictCalls, 1, '不应重复 restrict');
  assert.equal(released, 0);
});

test('agent disposed 时释放 restrict（防禁用后 deny 残留）', () => {
  writeRules({ fs: { mode: 'deny', tools: ['write'] } });
  let released = 0;
  const mgr = createRestrictManager(tmp, (a) => a.scope, { warn() {} });
  const agent = { scope: {
    names: () => new Set(['mcp__fs__write']),
    restrict: () => () => { released++; },
  } };
  mgr.applyToAgent(agent);
  assert.equal(mgr.appliedCount(), 1);
  assert.equal(mgr.release(agent), true);
  assert.equal(released, 1, 'dispose 必须被调用');
  assert.equal(mgr.appliedCount(), 0);
});

test('规则变为空时释放旧 restrict', () => {
  writeRules({ fs: { mode: 'deny', tools: ['write'] } });
  let released = 0;
  const mgr = createRestrictManager(tmp, (a) => a.scope, { warn() {} });
  const agent = { scope: {
    names: () => new Set(['mcp__fs__write']),
    restrict: () => () => { released++; },
  } };
  mgr.applyToAgent(agent);
  writeRules({ fs: { mode: 'off', tools: [] } });
  const r = mgr.applyToAgent(agent);
  assert.deepEqual(r.deny, []);
  assert.equal(released, 1, '旧 deny 必须释放');
  assert.equal(mgr.appliedCount(), 0);
});

test('无 restrict 能力的 scope 不抛错（fail-open）', () => {
  const mgr = createRestrictManager(tmp, () => ({}), { warn() {} });
  const r = mgr.applyToAgent({});
  assert.equal(r.ok, false);
  assert.match(r.reason, /no-restrict-scope/);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
