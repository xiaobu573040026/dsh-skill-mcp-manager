// test/mcp-checks.test.mjs — 证明 MCP 域两条断言在真实违规样本上报 broken，而不是只会输出 ok
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMcpAddressable, checkMcpNameUnique } from '../lib/inventory.mjs';

const PATCH = ['entries:', '  - id: a', '  - id: b', '  - id: c'];
const rec = (o = {}) => ({ id: 'a', serverName: 'srv', transport: 'stdio', disabled: false, line: 2, ...o });

test('addressable: 空清单 → pend，不是 ok', () => {
  assert.equal(checkMcpAddressable([], PATCH).state, 'pend');
});

test('addressable: line 越界（99）→ broken', () => {
  const r = checkMcpAddressable([rec({ line: 99 })], PATCH);
  assert.equal(r.state, 'broken');
  assert.match(r.detail, /line-mismatch/);
});

test('addressable: line=0 → broken', () => {
  assert.equal(checkMcpAddressable([rec({ line: 0 })], PATCH).state, 'broken');
});

test('addressable: line 是字符串 "2" → broken（类型不对也算不可寻址）', () => {
  assert.equal(checkMcpAddressable([rec({ line: '2' })], PATCH).state, 'broken');
});

test('addressable: 行内容不含该 id → broken（抓伪造位置）', () => {
  const r = checkMcpAddressable([rec({ id: 'ghost', line: 2 })], PATCH);
  assert.equal(r.state, 'broken');
  assert.match(r.detail, /ghost@L2/);
});

test('addressable: 缺 serverName → broken 且 detail 指向 missing-field', () => {
  const r = checkMcpAddressable([rec({ serverName: '' })], PATCH);
  assert.equal(r.state, 'broken');
  assert.match(r.detail, /missing-field/);
});

test('addressable: transport 为空 → broken', () => {
  assert.equal(checkMcpAddressable([rec({ transport: undefined })], PATCH).state, 'broken');
});

test('addressable: disabled 是字符串 → broken（类型漂移）', () => {
  assert.equal(checkMcpAddressable([rec({ disabled: 'false' })], PATCH).state, 'broken');
});

test('addressable: 全合法 → ok 且 detail 带行号', () => {
  const r = checkMcpAddressable([rec({ line: 2 }), rec({ id: 'b', line: 3 })], PATCH);
  assert.equal(r.state, 'ok');
  assert.match(r.detail, /count=2/);
  assert.match(r.detail, /L2,L3/);
});

test('name-unique: 空 → pend', () => {
  assert.equal(checkMcpNameUnique([]).state, 'pend');
});

test('name-unique: 两个同名前缀 → broken 且 detail 点名', () => {
  const r = checkMcpNameUnique([rec({ id: 'a', serverName: 'windows' }), rec({ id: 'b', serverName: 'windows' })]);
  assert.equal(r.state, 'broken');
  assert.match(r.detail, /dup=windows/);
});

test('name-unique: 不同名 → ok 且列出全部', () => {
  const r = checkMcpNameUnique([rec({ id: 'a', serverName: 'windows' }), rec({ id: 'b', serverName: 'vscode' })]);
  assert.equal(r.state, 'ok');
  assert.match(r.detail, /servers=windows,vscode/);
});