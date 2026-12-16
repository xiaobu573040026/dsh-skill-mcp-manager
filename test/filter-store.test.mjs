import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRules, writeRules, normalizeRules } from '../lib/filter-store.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-filter-store-'));

test('初始读：文件不存在返回空规则', () => {
  const r = readRules(tmp);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rules, {});
  assert.equal(r.missing, true);
});

test('写后读：规则落盘并可回读', () => {
  const w = writeRules(tmp, { fs: { mode: 'deny', tools: ['write'] } });
  assert.equal(w.ok, true);
  const r = readRules(tmp);
  assert.equal(r.rules.fs.mode, 'deny');
  assert.deepEqual(r.rules.fs.tools, ['write']);
});

test('写前留 .bak', () => {
  writeRules(tmp, { fs: { mode: 'allow', tools: ['read'] } });
  assert.ok(fs.existsSync(path.join(tmp, 'filter.json.bak')));
});

test('非法 mode 拒绝', () => {
  assert.throws(() => writeRules(tmp, { fs: { mode: 'bogus', tools: [] } }), /mode/);
});

test('非法 serverName 拒绝', () => {
  assert.throws(() => normalizeRules({ 'bad name': { mode: 'off', tools: [] } }), /serverName/);
});

test('tools 去重', () => {
  const n = normalizeRules({ fs: { mode: 'allow', tools: ['a', 'a', 'b'] } });
  assert.deepEqual(n.fs.tools, ['a', 'b']);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
