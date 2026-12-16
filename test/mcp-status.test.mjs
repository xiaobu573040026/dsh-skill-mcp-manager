import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMcpStatus } from '../lib/mcp-status.mjs';

test('有工具 -> ready', () => {
  const r = computeMcpStatus([{ serverName: 'fs' }], [{ serverName: 'fs', tools: ['a'] }]);
  assert.equal(r.fs, 'ready');
});
test('无工具 -> unmounted', () => {
  const r = computeMcpStatus([{ serverName: 'x' }], [{ serverName: 'x', tools: [] }]);
  assert.equal(r.x, 'unmounted');
});
test('disabled 优先 -> disabled', () => {
  const r = computeMcpStatus([{ serverName: 'fs', disabled: true }], [{ serverName: 'fs', tools: ['a'] }]);
  assert.equal(r.fs, 'disabled');
});
test('工具注册表读不到 -> 全部 unmounted（不是崩）', () => {
  const r = computeMcpStatus([{ serverName: 'a' }, { serverName: 'b' }], null);
  assert.deepEqual(r, { a: 'unmounted', b: 'unmounted' });
});