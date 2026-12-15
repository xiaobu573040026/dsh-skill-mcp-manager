/** patch 行内容判定：宿主只读这一行的 config，行内东西改了 verify 原来完全不看。 */
const LOADER = '@deepseek-ai/dsh-skill-filesystem';
const PKG = 'pstack-triad';

export function judgePatchRow(row, opts = {}) {
  const loader = opts.loader || LOADER;
  const pkg = opts.pkg || PKG;
  if (!row) return { status: 'pend', detail: 'patch 行不存在（先跑 install）' };
  const cfg = row.config || {};
  const dir = String(cfg.bundledSkillDir || '');
  const provider = String(cfg.providerName || '');
  const name = String(row.name || '');
  const problems = [];
  if (row.disabled) problems.push('这一行被 disabled，宿主不会装载（skill 不出现在 catalog）');
  if (!dir.includes("resolve('" + pkg + "/package.json')") && !dir.includes('resolve("' + pkg + '/package.json")')) problems.push('bundledSkillDir 没解析 ' + pkg + '/package.json（宿主会去别处找 skill）');
  if (provider !== pkg) problems.push('providerName=' + (provider || '(空)') + '（skill 目录名会跟着变）');
  if (name !== loader) problems.push('加载器=' + (name || '(空)') + '（应为 ' + loader + '）');
  if (problems.length) return { status: 'broken', detail: problems.join('；') };
  return { status: 'ok', detail: 'loader=dsh-skill-filesystem provider=' + provider + ' resolve=' + pkg };
}
