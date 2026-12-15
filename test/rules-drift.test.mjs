#!/usr/bin/env node
/** 规则漂移判定的可证伪测试：这些字节数来自 2026-12-11 的真实投毒实验，不是编的 */
import { test } from 'node:test';
import assert from 'node:assert';
import { judgeRulesDrift, lastSectionEvent } from '../lib/rules-drift.mjs';

test('注册字节与当前渲染一致：ok', () => {
  const r = judgeRulesDrift('### r-001\nabc', { kind: 'section', bytes: Buffer.byteLength('### r-001\nabc'), at: '2026-12-10T22:31:44.388Z' });
  assert.strictEqual(r.status, 'ok');
  assert.ok(r.detail.includes('@2026-12-10T22:31:44.388Z'));
});

test('真实漂移样本 471 vs 489：必须 broken（投毒实验原值）', () => {
  const r = judgeRulesDrift('x'.repeat(489), { kind: 'section', bytes: 471, at: '2026-12-10T22:31:44.388Z' });
  assert.strictEqual(r.status, 'broken');
  assert.ok(r.detail.includes('registered=471'));
  assert.ok(r.detail.includes('expected=489'));
});

test('中文按 UTF-8 字节算，不按字符数：6 个中文字 = 18 字节', () => {
  const r = judgeRulesDrift('中文中文中文', { kind: 'section', bytes: 12 });
  assert.strictEqual(r.status, 'broken'); // 6 字 = 18B ≠ 12B（若按 .length 比会误判 ok）
});

test('没有 section 事件：info，不当成 ok 也不当成坏', () => {
  assert.strictEqual(judgeRulesDrift('abc', null).status, 'info');
});

test('rules.json 读不出：info（不是 broken，可能只是没规则）', () => {
  assert.strictEqual(judgeRulesDrift(null, { kind: 'section', bytes: 471 }).status, 'info');
});

test('events 里最后一条 section 才是现状：跳过 section-error 与坏行', () => {
  const text = [
    '{"kind":"section","bytes":748,"at":"T1"}',
    '{"kind":"section-error","order":10000}',
    'not-json',
    '{"kind":"api","prefix":"/pstack-triad/api"}',
    '{"kind":"section","bytes":471,"at":"T2"}',
  ].join('\n');
  const ev = lastSectionEvent(text);
  assert.strictEqual(ev.bytes, 471);
  assert.strictEqual(ev.at, 'T2');
});

test('events 全坏行：返回 null 而不是抛异常（doctor 不能因为日志脏就崩）', () => {
  assert.strictEqual(lastSectionEvent('noise\n{"broken'), null);
  assert.strictEqual(lastSectionEvent(''), null);
  assert.strictEqual(lastSectionEvent(null), null);
});
