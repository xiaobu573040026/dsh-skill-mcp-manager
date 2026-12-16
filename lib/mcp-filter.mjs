/**
 * pstack-triad/lib/mcp-filter.mjs — MCP 工具过滤的纯规则引擎（不装 shadow、不碰宿主注册表）。
 * 语义对齐竞品：fail-open —— 任何无法判断的路径都放行。
 * 真正的 registry shadow 注入是后续架构改造，本模块先把可证伪的规则逻辑做出来。
 */
export const MODES = ['off', 'allow', 'deny'];
export const isMcpName = (name) => typeof name === 'string' && name.startsWith('mcp__');

export function matchServer(name, serverNames) {
  if (!isMcpName(name) || !Array.isArray(serverNames)) return undefined;
  let best;
  for (const s of serverNames) {
    if (typeof s !== 'string' || !s) continue;
    const prefix = 'mcp__' + s + '__';
    if (!name.startsWith(prefix)) continue;
    const leaf = name.slice(prefix.length);
    if (!leaf) continue;
    if (best && prefix.length <= best.len) continue;
    best = { serverName: s, leaf, len: prefix.length };
  }
  return best ? { serverName: best.serverName, leaf: best.leaf } : undefined;
}

export function ruleValid(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.mode !== 'allow' && entry.mode !== 'deny') return null;
  const tools = (Array.isArray(entry.tools) ? entry.tools : []).filter((x) => typeof x === 'string' && x);
  if (entry.mode === 'allow' && tools.length === 0) return null;
  return { mode: entry.mode, tools: new Set(tools) };
}

export function judge(name, rules, serverNames) {
  if (typeof name !== 'string') return { admit: true, reason: 'unnamed' };
  if (!isMcpName(name)) return { admit: true, reason: 'not-mcp' };
  const m = matchServer(name, serverNames);
  if (!m) return { admit: true, reason: 'unknown-server' };
  const rule = ruleValid(rules && rules[m.serverName]);
  if (!rule) return { admit: true, reason: 'unfiltered' };
  const listed = rule.tools.has(m.leaf);
  if (rule.mode === 'allow') return listed
    ? { admit: true, reason: 'allowlisted' }
    : { admit: false, serverName: m.serverName, leaf: m.leaf, reason: 'not-allowlisted' };
  return listed
    ? { admit: false, serverName: m.serverName, leaf: m.leaf, reason: 'denylisted' }
    : { admit: true, reason: 'not-denylisted' };
}
