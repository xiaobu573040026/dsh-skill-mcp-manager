/** pstack-triad/lib/mcp-write.mjs — MCP 行的写与回滚（通用机制的 mcp 特化）
 *
 * v0.4.2：这里原本是独立实现。skill 域被发现踩了同一个坑（尾部换行规范化 + 压空行），
 * 于是机制抽到 lib/block-write.mjs，本文件变成 tag='mcp' 的薄封装 —— 导出名一个没变，
 * 所以 test/mcp-roundtrip.test.mjs 与 mcp-cli-e2e.test.mjs 的 19 条依然逐条有效，
 * 它们现在同时充当「通用机制不回归」的证明。
 */
import * as B from './block-write.mjs';

export const MCP_ROW_PREFIX = 'pstack-triad-mcp-';
export const rowIdFor = (nm) => MCP_ROW_PREFIX + String(nm).replace(/[^A-Za-z0-9_.-]/g, '-');
export const startMark = (nm) => B.marks('mcp', nm).start;
export const endMark = (nm) => B.marks('mcp', nm).end;

/** 生成带标记的 managed 块。tailNlIn 记下『安装前文件的尾部换行数』，卸载时据此还原。 */
export function renderMcpBlock({ serverName, transport = 'stdio', command, args = [], env = [], tailNlIn = 1, stamp = null }) {
  const L = [];
  L.push('- insert:');
  L.push('    - id: ' + rowIdFor(serverName));
  L.push("      name: '@deepseek-ai/dsh-mcp-client'");
  L.push('      config:');
  L.push('        serverName: ' + serverName);
  L.push('        transport: ' + transport);
  L.push('        command: ' + JSON.stringify(command));
  if (args && args.length) L.push('        args: [' + args.map((a) => JSON.stringify(a)).join(', ') + ']');
  if (env && env.length) {
    L.push('        env:');
    for (const kv of env) { const i = kv.indexOf('='); L.push('          ' + kv.slice(0, i) + ': ' + JSON.stringify(kv.slice(i + 1))); }
  }
  return B.renderManagedBlock({ tag: 'mcp', name: serverName, bodyLines: L, tailNlIn, stamp });
}

export const insertMcpBlock = (txt, block, tailNlIn) => B.insertBlock(txt, block, tailNlIn);
export const dropMcpBlock = (txt, serverName) => B.dropBlock(txt, 'mcp', serverName);
export const countBlocks = (txt, serverName) => B.countBlocks(txt, 'mcp', serverName);
export const diffText = (ref, now) => B.diffText(ref, now);
