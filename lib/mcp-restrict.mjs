/**
 * pstack-triad/lib/mcp-restrict.mjs — 用 DSH 官方 tools.restrict({deny}) 隐藏 MCP 工具 schema（省 token）。
 *
 * 参照 dsh-windows-mcp 的成熟实现（lib/index.js:804-1015）：
 *  - restrict 必须作用在 agent 自己的 tools scope：agent.ctx.get('tools').restrict({deny})；
 *  - 返回 disposer，agent/disposed 或规则变化时必须释放，否则禁用插件后 deny 残留；
 *  - 重复应用同一组 deny 要幂等（key 相同就跳过），避免每步重写工具块导致前缀缓存失效。
 *
 * 与 mcp-filter 的 judge 联动：deny 名单 = 过滤规则里 mode='deny' 的工具 + allow 模式下不在名单的工具。
 * 本模块是纯封装，默认不接入宿主；宿主接入需在 apply() 里注册 agent 生命周期钩子。
 */
import { judge } from './mcp-filter.mjs';
import { readRules } from './filter-store.mjs';

/** 从已知工具名 + 过滤规则算出应隐藏的 mcp__ 工具名。 */
export function denyTools(toolNames, rules) {
  const out = new Set();
  for (const name of toolNames || []) {
    if (typeof name !== 'string' || !name.startsWith('mcp__')) continue;
    const v = judge(name, rules || {}, Object.keys(rules || {}));
    if (!v.admit) out.add(name);
  }
  return [...out];
}

/**
 * 管理每个 agent 的 restrict 应用状态。
 * scopeOf(agent) 返回 agent 的 tools service（有 restrict 方法）；默认实现读 agent.ctx.get('tools')。
 */
export function createRestrictManager(stateDir, scopeOf, logger) {
  const applied = new Map(); // agent -> { key, dispose }
  const keyOf = (agent) => agent; // 调用方保证 agent 可用作 Map key（宿主对象引用）

  function applyToAgent(agent) {
    try {
      const scope = scopeOf(agent);
      if (!scope || typeof scope.restrict !== 'function') return { ok: false, reason: 'no-restrict-scope' };
      // 从 agent scope 拿已知工具名（多个拼写兼容，参照 dsh-windows-mcp:862-915）
      let names = [];
      try {
        const raw = typeof scope.names === 'function' ? scope.names(agent) : null;
        if (raw instanceof Set) names = [...raw];
        else if (raw && raw.restrictable instanceof Set) names = [...raw.restrictable];
        else if (typeof scope.view === 'function') {
          const v = scope.view(agent);
          if (v && Array.isArray(v.restrictableNames)) names = v.restrictableNames;
        }
      } catch {}
      const rules = (readRules(stateDir).rules) || {};
      const deny = denyTools(names, rules);
      const key = deny.slice().sort().join(',');
      const prev = applied.get(keyOf(agent));
      if (prev && prev.key === key) return { ok: true, unchanged: true, deny };
      release(agent);
      if (!deny.length) return { ok: true, deny: [] };
      const dispose = scope.restrict({ deny });
      applied.set(keyOf(agent), { key, dispose });
      return { ok: true, deny, key };
    } catch (e) {
      logger?.warn?.('[pstack-triad] restrict apply 失败（放行）：' + String((e && e.message) || e));
      return { ok: false, reason: String((e && e.message) || e) };
    }
  }

  function release(agent) {
    const prev = applied.get(keyOf(agent));
    if (!prev) return false;
    applied.delete(keyOf(agent));
    try { if (typeof prev.dispose === 'function') prev.dispose(); } catch {}
    return true;
  }

  function releaseAll() {
    let n = 0;
    for (const agent of [...applied.keys()]) if (release(agent)) n++;
    return n;
  }

  return { applyToAgent, release, releaseAll, agents: () => [...applied.keys()], appliedCount: () => applied.size };
}
