import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 回归：MCP 连接状态优先用 ctx.mcpManager.list() 的真实值，拿不到才回退推断，并标注来源。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-status-'));
process.env.USERPROFILE = path.join(tmp, 'home');
const dsh = path.join(tmp, 'dsh');
const profDir = path.join(dsh, 'profiles', 'desktop');
fs.mkdirSync(profDir, { recursive: true });
fs.writeFileSync(path.join(profDir, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(profDir, 'cordis.patch.yml'), [
  '- insert:',
  '    - id: pstack-triad-mcp-demo',
  "      name: '@deepseek-ai/dsh-mcp-client'",
  '      config:',
  '        serverName: demo',
  '        transport: stdio',
  '        command: "node"',
  '',
].join('\n'));
const stateDir = path.join(dsh, 'state');
fs.mkdirSync(stateDir, { recursive: true });
const { buildState } = await import('../plugin/api.js');

test('mcpManager 真实状态优先，statusReal=true，来源=mcpManager', () => {
  const st = buildState({
    dshHome: dsh, stateDir, version: 'x',
    readMcpManager: () => ({ ok: true, rows: [{ name: 'demo', configured: true, status: 'connecting', attempt: 1 }] }),
  });
  const demo = st.mcp.find((m) => m.serverName === 'demo');
  assert.ok(demo, 'demo MCP 应被扫到: ' + JSON.stringify(st.errors));
  assert.equal(demo.status, 'connecting', '应原样透传 DSH 真实状态');
  assert.equal(demo.statusReal, true);
  assert.equal(demo.attempt, 1);
  assert.equal(st.statusSource, 'mcpManager');
});

test('mcpManager 里没有的 MCP 标 not-listed，不算推断', () => {
  const st = buildState({
    dshHome: dsh, stateDir, version: 'x',
    readMcpManager: () => ({ ok: true, rows: [] }),
  });
  const demo = st.mcp.find((m) => m.serverName === 'demo');
  assert.equal(demo.status, 'not-listed');
  assert.equal(demo.statusReal, true);
});

test('mcpManager 不可用时回退推断，statusReal=false，来源=inferred', () => {
  const st = buildState({
    dshHome: dsh, stateDir, version: 'x',
    readMcpManager: () => ({ ok: false, reason: 'mcpManager unavailable' }),
    readTools: () => ({ ok: true, items: [] }),
  });
  const demo = st.mcp.find((m) => m.serverName === 'demo');
  assert.equal(demo.statusReal, false);
  assert.equal(st.statusSource, 'inferred');
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
