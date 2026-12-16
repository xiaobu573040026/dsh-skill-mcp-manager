import test from 'node:test';
import assert from 'node:assert/strict';
import { groupMcpTools } from '../lib/mcp-tools.mjs';

test('按 mcp__<server>__ 前缀分组', () => {
  const g = groupMcpTools([
    { name: 'mcp__fs__read', description: '读' },
    { name: 'mcp__fs__write' },
    { name: 'mcp__git__status' },
    { name: 'run_code' },
  ]);
  assert.equal(g.total, 3);
  assert.equal(g.servers.fs.length, 2);
  assert.equal(g.servers.git.length, 1);
  assert.equal(g.servers.fs[0].name, 'mcp__fs__read');
});

test('空输入 -> total 0 且 servers 为空对象', () => {
  const g = groupMcpTools([]);
  assert.equal(g.total, 0);
  assert.deepEqual(g.servers, {});
});

test('非 mcp__ 前缀被忽略', () => {
  const g = groupMcpTools([{ name: 'bash' }, { name: 'mcp_x' }]);
  assert.equal(g.total, 0);
});

test('畸形名字（缺第二个分隔符）被忽略', () => {
  const g = groupMcpTools([{ name: 'mcp__onlyserver' }]);
  assert.equal(g.total, 0);
});

test('最长前缀匹配：github__enterprise 工具不误归 github', () => {
  const g = groupMcpTools(
    [{ name: 'mcp__github__enterprise__status' }, { name: 'mcp__github__list' }],
    ['github', 'github__enterprise']);
  assert.equal(g.servers['github__enterprise'].length, 1);
  assert.equal(g.servers['github'].length, 1);
  assert.equal(g.servers['github__enterprise'][0].name, 'mcp__github__enterprise__status');
});