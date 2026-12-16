/**
 * pstack-triad/lib/scope-view.mjs — 只读作用域标注：把技能/MCP 条目标成 global/project/session。
 * 这是**展示层视图**，不改写 loader 行：层级由现有 profile/source 线索推断，
 * 竞品的「三层分别启停」需要写配置和会话作用域，属于更大的架构改造，另立迭代。
 * 规则：
 *  - source 以 'project-' 开头 或 profile === '(project)' -> project
 *  - profile 是具体 profile 名（如 desktop，且不是 (user)/(host)/(dsh/plugins)）-> session（该 profile 的会话范围）
 *  - 其余（user-*、host-*、(user)、(host)）-> global
 */
export function scopeOf(item) {
  if (!item || typeof item !== 'object') return 'global';
  const source = String(item.source || '');
  const profile = String(item.profile || '');
  if (source.startsWith('project-') || profile === '(project)') return 'project';
  if (profile && profile !== '(user)' && profile !== '(host)' && profile !== '(dsh/plugins)' && profile !== '(project)') return 'session';
  return 'global';
}
export function annotateScopes(items) {
  return (Array.isArray(items) ? items : []).map((x) => Object.assign({}, x, { scope: scopeOf(x) }));
}
export function scopeCounts(items) {
  const out = { global: 0, project: 0, session: 0 };
  for (const x of Array.isArray(items) ? items : []) { const s = scopeOf(x); if (out[s] != null) out[s] += 1; }
  return out;
}