/**
 * pstack-triad/lib/mcp-preexec.mjs — 用 DSH 官方 tools/pre-execute waterfall 做 MCP 工具过滤。
 *
 * 为什么不用 shadow monkeypatch（lib/mcp-shadow.mjs）：那是改宿主全局 tools.register，
 * 故障面是所有工具注册；而 tools/pre-execute 是官方拦截点，cancel 只影响当前调用，
 * 且宿主保证 waterfall 的异常隔离。竞品的"省 token"卖点由此实现——但注意：
 * pre-execute 拦的是"调用"，不是"注册/展示"，所以省的是"误调用"，工具 schema 仍在上下文里。
 * 真要省 schema token 仍需 shadow，此处先做安全的调用级拦截并诚实标注边界。
 *
 * 安全不变量（A-DSH22）：先 await next()、异常放行、绝不返回 undefined、尊重上游非 allow。
 */
import { judge } from './mcp-filter.mjs';
import { readRules } from './filter-store.mjs';

/** 从规则 key 推 serverNames（规则键就是 serverName，无需依赖实时 MCP 列表）。 */
function serverNamesOf(rules) {
  return Object.keys(rules || {}).filter((k) => typeof k === 'string' && k);
}

/**
 * 生成 pre-execute handler。
 * @param stateDir 规则文件目录
 * @param logger 可选 { warn }
 */
export function makePreExecHandler(stateDir, logger) {
  return async function handler(execution, next) {
    const decision = await next(); // 必须先调且只调一次
    try {
      if (!decision || decision.kind !== 'allow') return decision; // 尊重上游
      const name = String((execution && execution.name) || '');
      if (!name.startsWith('mcp__')) return decision;
      const got = readRules(stateDir);
      const rules = got && got.rules ? got.rules : {};
      const verdict = judge(name, rules, serverNamesOf(rules));
      if (verdict.admit) return decision;
      logger?.warn?.('[pstack-triad] mcp tool blocked: ' + name + ' (' + verdict.reason + ')');
      return {
        kind: 'cancel',
        reason: '被 pstack-triad 工具过滤规则拦截：' + name + '（' + verdict.reason + '）',
        displayReason: {
          en: 'Blocked by pstack-triad MCP tool filter: ' + name + ' (' + verdict.reason + ')',
          zh: '被 pstack-triad 工具过滤规则拦截：' + name + '（' + verdict.reason + '）',
        },
      };
    } catch (e) {
      logger?.warn?.('[pstack-triad] pre-execute 判定异常（放行）：' + String((e && e.message) || e));
      return decision; // fail-open
    }
  };
}
