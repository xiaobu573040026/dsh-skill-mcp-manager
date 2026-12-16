import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, matchServer, ruleValid, isMcpName } from '../lib/mcp-filter.mjs';

test('非 mcp 工具放行', () => {
  assert.equal(judge('run_code', {}, ['fs']).admit, true);
  assert.equal(judge('run_code', {}, ['fs']).reason, 'not-mcp');
});
test('未知 server 放行（fail-open）', () => {
  assert.equal(judge('mcp__ghost__x', { ghost: { mode: 'deny', tools: ['x'] } }, ['fs']).reason, 'unknown-server');
});
test('off / 缺失规则放行', () => {
  assert.equal(judge('mcp__fs__read', {}, ['fs']).reason, 'unfiltered');
  assert.equal(judge('mcp__fs__read', { fs: { mode: 'off', tools: [] } }, ['fs']).reason, 'unfiltered');
});
test('空 allowlist 视为未配置，放行', () => {
  assert.equal(ruleValid({ mode: 'allow', tools: [] }), null);
  assert.equal(judge('mcp__fs__read', { fs: { mode: 'allow', tools: [] } }, ['fs']).admit, true);
});
test('allow 模式：名单内放行、名单外拦截', () => {
  const r = { fs: { mode: 'allow', tools: ['read'] } };
  assert.equal(judge('mcp__fs__read', r, ['fs']).reason, 'allowlisted');
  const d = judge('mcp__fs__write', r, ['fs']);
  assert.equal(d.admit, false);
  assert.equal(d.leaf, 'write');
});
test('deny 模式：名单内拦截、名单外放行', () => {
  const r = { fs: { mode: 'deny', tools: ['write'] } };
  assert.equal(judge('mcp__fs__write', r, ['fs']).admit, false);
  assert.equal(judge('mcp__fs__read', r, ['fs']).reason, 'not-denylisted');
});
test('最长前缀归属：github__enterprise 优先', () => {
  const m = matchServer('mcp__github__enterprise__status', ['github', 'github__enterprise']);
  assert.equal(m.serverName, 'github__enterprise');
  assert.equal(m.leaf, 'status');
  const r = { github: { mode: 'deny', tools: ['enterprise__status'] }, github__enterprise: { mode: 'allow', tools: ['status'] } };
  assert.equal(judge('mcp__github__enterprise__status', r, ['github', 'github__enterprise']).admit, true);
});
test('非字符串工具名放行', () => {
  assert.equal(judge(null, {}, ['fs']).reason, 'unnamed');
  assert.equal(isMcpName('mcp_'), false);
});
