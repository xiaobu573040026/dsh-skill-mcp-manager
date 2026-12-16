/**
 * pstack-triad/lib/mcp-tools.mjs — 把工具注册表（ToolDefinition[]）里 MCP 工具按服务器分组。
 * MCP 工具命名：mcp__<serverName>__<rawName>（与 dsh-mcp-client 注册一致）。
 * 若提供 serverNames，则用**最长前缀匹配**归属：github 与 github__enterprise 共存时，
 * mcp__github__enterprise__status 必须归给更具体的后者（竞品 filter.js 的真实教训）。
 * 纯函数：不依赖宿主，可脱离 profile 测试。
 */
function ownerOf(name, serverNames) {
  let best = null;
  for (const s of serverNames) {
    if (typeof s !== 'string' || !s) continue;
    const prefix = 'mcp__' + s + '__';
    if (!name.startsWith(prefix)) continue;
    if (name.length <= prefix.length) continue;
    if (!best || prefix.length > best.len) best = { name: s, len: prefix.length };
  }
  return best ? best.name : null;
}
export function groupMcpTools(defs, serverNames) {
  const servers = {};
  let total = 0;
  const names = Array.isArray(serverNames) ? serverNames : [];
  for (const d of Array.isArray(defs) ? defs : []) {
    const n = d && typeof d.name === 'string' ? d.name : '';
    if (!n.startsWith('mcp__')) continue;
    let server = ownerOf(n, names);
    if (server === null) {
      const rest = n.slice(5);
      const i = rest.indexOf('__');
      if (i <= 0) continue;
      server = rest.slice(0, i);
    }
    (servers[server] = servers[server] || []).push({ name: n, description: String((d && d.description) || '') });
    total += 1;
  }
  return { servers, total };
}