import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSections } from '../lib/runtime-sections.mjs';

const L = (o) => JSON.stringify(o);

test('同一文件多次注册 -> 取最新 bytes，count 累计', () => {
  const t = [
    L({ kind: 'section', order: 10000, bytes: 471, rules: 1, file: 'C:/x/.pstack-triad/rules.json', at: '2026-12-10T03:39:11.346Z' }),
    L({ kind: 'section', order: 10000, bytes: 489, rules: 1, file: 'C:/x/.pstack-triad/rules.json', at: '2026-12-10T04:00:00.000Z' }),
  ].join('\n');
  const r = summarizeSections(t);
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].bytes, 489, '必须取最后一条，不是第一条');
  assert.equal(r.entries[0].count, 2);
  assert.equal(r.entries[0].owner, 'rules');
  assert.equal(r.entries[0].lastAt, '2026-12-10T04:00:00.000Z');
});

test('坏 JSON 行 -> 记 bad 不抛异常', () => {
  const r = summarizeSections('{"kind":"section"\n{not json}\n');
  assert.equal(r.bad, 2);
  assert.equal(r.entries.length, 0, '两行都解析失败 -> 没有段，但 bad 要数出来');
});

test('非 section 事件不被当规则段', () => {
  const t = [L({ kind: 'api', prefix: '/pstack-triad/api' }), L({ kind: 'idle' })].join('\n');
  const r = summarizeSections(t);
  assert.equal(r.total, 0);
  assert.equal(r.entries.length, 0);
});

test('bytes 不是数字的 section 计入 total 但不成条目', () => {
  const t = L({ kind: 'section', bytes: 'abc', file: 'C:/x/r.json' });
  const r = summarizeSections(t);
  assert.equal(r.total, 1);
  assert.equal(r.entries.length, 0);
});

test('空文本 / null -> 空结果', () => {
  for (const v of ['', null, undefined, '\n\n']) {
    const r = summarizeSections(v);
    assert.deepEqual([r.entries.length, r.total, r.bad], [0, 0, 0]);
  }
});
