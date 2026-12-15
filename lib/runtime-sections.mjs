/** 从 events.jsonl 汇总「运行时注册进 system prompt 的段」。
 * 为什么需要：patch 行只能声明静态 prompt 键，插件用 ctx.inject(['systemPrompt'], …) 注册的段不在任何配置文件里，
 * 唯一落盘的痕迹是本插件自己写的 section 事件。list rules 只扫 patch 时，真实生效的规则段一条都看不到。
 */
function baseName(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  const b = i >= 0 ? s.slice(i + 1) : s;
  return b.replace(/\.json$/i, '') || b;
}

export function summarizeSections(text) {
  const map = new Map();
  let total = 0;
  let bad = 0;
  for (const line of String(text == null ? '' : text).split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { bad++; continue; }
    if (!o || o.kind !== 'section') continue;
    total++;
    if (typeof o.bytes !== 'number' || !Number.isFinite(o.bytes)) continue;
    const file = typeof o.file === 'string' && o.file ? o.file : '(unknown)';
    const key = file + '|' + (o.order == null ? '' : o.order);
    const prev = map.get(key);
    if (prev) {
      prev.count += 1;
      prev.bytes = o.bytes;
      if (o.rules != null) prev.rules = o.rules;
      if (o.at) prev.lastAt = o.at;
    } else {
      map.set(key, { file, owner: baseName(file), order: o.order == null ? null : o.order, bytes: o.bytes, rules: o.rules == null ? null : o.rules, count: 1, lastAt: o.at || null });
    }
  }
  return { entries: [...map.values()], total, bad };
}
