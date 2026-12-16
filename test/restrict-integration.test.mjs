import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 集成回归：restrict 生命周期钩子必须与系统规则解耦，且能正确应用/释放（参照 dsh-windows-mcp）。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-restrict-int-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
const sdDir = path.join(tmp, '.pstack-triad');
fs.mkdirSync(sdDir, { recursive: true });
fs.writeFileSync(path.join(sdDir, 'filter.json'), JSON.stringify({ version: 1, rules: { fs: { mode: 'deny', tools: ['write'] } } }));
const modPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin', 'index.js');
const { apply } = await import('file:///' + modPath.replace(/\\/g, '/'));

function fakeCtx() {
  const events = {}, effects = [];
  let released = 0;
  const scope = {
    names: () => new Set(['mcp__fs__read', 'mcp__fs__write']),
    restrict: (spec) => { scope.lastDeny = spec.deny; return () => { released++; }; },
  };
  const agent = { ctx: { get: (n) => n === 'tools' ? scope : null } };
  const ctx = {
    logger: { warn() {} },
    on: (ev, fn) => { events[ev] = fn; },
    inject: (names, cb) => {
      if (names.includes('webServer')) cb({ webServer: { prefix: () => '/x', get: () => null, post: () => null } });
      else if (names.includes('tools')) cb({ on: () => ({ dispose() {} }) });
      else cb({ systemPrompt: { section() {} } });
    },
    effect: (fn) => { effects.push(fn); },
    get: () => null,
  };
  return { ctx, events, effects, agent, scope, releasedCount: () => released };
}

test('apply() 注册 agent/created 与 agent/disposed 钩子', () => {
  const f = fakeCtx();
  apply(f.ctx, { stateDir: sdDir });
  assert.ok(typeof f.events['agent/created'] === 'function');
  assert.ok(typeof f.events['agent/disposed'] === 'function');
  assert.ok(typeof f.events['agent/pre-step'] === 'function');
});

test('agent/created 应用 deny 到 agent 的 tools scope', () => {
  const f = fakeCtx();
  apply(f.ctx, { stateDir: sdDir });
  f.events['agent/created']({ agent: f.agent });
  assert.deepEqual(f.scope.lastDeny, ['mcp__fs__write']);
});

test('agent/disposed 释放 restrict', () => {
  const f = fakeCtx();
  apply(f.ctx, { stateDir: sdDir });
  f.events['agent/created']({ agent: f.agent });
  f.events['agent/disposed']({ agent: f.agent });
  assert.equal(f.releasedCount(), 1, 'disposed 必须释放');
});

test('agent/pre-step 必须把 waterfall 交回 next', async () => {
  const f = fakeCtx();
  apply(f.ctx, { stateDir: sdDir });
  let nextCalled = false;
  const d = await f.events['agent/pre-step']({ agent: f.agent }, async () => { nextCalled = true; return { kind: 'enter' }; });
  assert.equal(nextCalled, true, 'next() 必须被调用，否则杀死每个 turn');
  assert.equal(d.kind, 'enter');
});

test('插件 dispose 时 releaseAll 防 deny 残留', () => {
  const f = fakeCtx();
  apply(f.ctx, { stateDir: sdDir });
  f.events['agent/created']({ agent: f.agent });
  for (const fn of f.effects) fn();
  assert.equal(f.releasedCount(), 1, '插件 dispose 应释放所有 restrict');
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
