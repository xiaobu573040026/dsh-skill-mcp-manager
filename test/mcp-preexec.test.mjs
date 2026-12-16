import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makePreExecHandler } from '../lib/mcp-preexec.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-preexec-'));
const allow = async () => ({ kind: 'allow' });

function writeRules(rules) {
  fs.writeFileSync(path.join(tmp, 'filter.json'), JSON.stringify({ version: 1, rules }));
}

test('无规则：mcp 工具放行（fail-open）', async () => {
  writeRules({});
  const h = makePreExecHandler(tmp);
  const d = await h({ name: 'mcp__fs__read' }, allow);
  assert.equal(d.kind, 'allow');
});

test('deny 规则：命中的工具被 cancel', async () => {
  writeRules({ fs: { mode: 'deny', tools: ['write'] } });
  const h = makePreExecHandler(tmp);
  const blocked = await h({ name: 'mcp__fs__write' }, allow);
  assert.equal(blocked.kind, 'cancel');
  assert.match(blocked.reason, /mcp__fs__write/);
  assert.ok(blocked.displayReason.zh);
  const passed = await h({ name: 'mcp__fs__read' }, allow);
  assert.equal(passed.kind, 'allow');
});

test('allow 规则：只允许名单内工具', async () => {
  writeRules({ fs: { mode: 'allow', tools: ['read'] } });
  const h = makePreExecHandler(tmp);
  assert.equal((await h({ name: 'mcp__fs__read' }, allow)).kind, 'allow');
  assert.equal((await h({ name: 'mcp__fs__write' }, allow)).kind, 'cancel');
});

test('非 mcp 工具始终放行', async () => {
  writeRules({ fs: { mode: 'deny', tools: ['x'] } });
  const h = makePreExecHandler(tmp);
  assert.equal((await h({ name: 'run_code' }, allow)).kind, 'allow');
});

test('尊重上游非 allow 决定（不覆盖）', async () => {
  writeRules({ fs: { mode: 'deny', tools: ['x'] } });
  const h = makePreExecHandler(tmp);
  const upstream = async () => ({ kind: 'ask' });
  assert.equal((await h({ name: 'mcp__fs__x' }, upstream)).kind, 'ask');
});

test('规则文件损坏：fail-open 放行', async () => {
  fs.writeFileSync(path.join(tmp, 'filter.json'), '{bad json');
  const h = makePreExecHandler(tmp);
  assert.equal((await h({ name: 'mcp__fs__x' }, allow)).kind, 'allow');
});

test('next() 只调用一次', async () => {
  writeRules({ fs: { mode: 'deny', tools: ['x'] } });
  const h = makePreExecHandler(tmp);
  let calls = 0;
  await h({ name: 'mcp__fs__x' }, async () => { calls++; return { kind: 'allow' }; });
  assert.equal(calls, 1);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
