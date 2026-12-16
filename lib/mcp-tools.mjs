/**
 * pstack-triad/lib/mcp-tools.mjs — 把工具注册表（ToolDefinition[]）里 MCP 工具按服务器分组。
 * MCP 工具的命名约定：mcp__<serverName>__<rawName>（与 dsh-mcp-client 注册一致）。
 * 纯函数：不依赖宿主，可脱离 profile 测试。
 */
export function groupMcpTools(defs) {
  const servers = {};
  let total = 0;
  for (const d of Array.isArray(defs) ? defs : []) {
    const n = d && typeof d.name === 'string' ? d.name : '';
    if (!n.startsWith('mcp__')) continue;
    const rest = n.slice(5);
    const i = rest.indexOf('__');
    if (i <= 0) continue;
    const server = rest.slice(0, i);
    (servers[server] = servers[server] || []).push({ name: n, description: String((d && d.description) || '') });
    total += 1;
  }
  return { servers, total };
}