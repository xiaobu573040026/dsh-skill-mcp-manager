/**
 * pstack-triad/lib/mcp-status.mjs — 依据工具注册表和 loader 行推断 MCP 连接状态。
 * 只读、纯函数：不建连接、不抛错。状态是推断，不是内核真实连接对象——但 tool 前缀是 mcp-client 注册的真相源。
 * 规则：disabled -> 'disabled'；工具数>0 -> 'ready'；无工具 -> 'unmounted'。
 */
export function computeMcpStatus(servers, toolServers) {
  const counts = {};
  for (const s of Array.isArray(toolServers) ? toolServers : []) {
    const n = s && s.serverName;
    if (typeof n === 'string' && n) counts[n] = (counts[n] || 0) + ((s.tools && s.tools.length) || 0);
  }
  const out = {};
  for (const m of Array.isArray(servers) ? servers : []) {
    const n = (m && (m.serverName || m.id)) || '';
    if (!n) continue;
    out[n] = m.disabled ? 'disabled' : ((counts[n] || 0) > 0 ? 'ready' : 'unmounted');
  }
  return out;
}