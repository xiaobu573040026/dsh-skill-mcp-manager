/**
 * pstack-triad · 规则漂移判定（抽成纯函数，让 test 能用「注册 471 / 期望 489」这类真实样本证明它会报错）
 *
 * 背景：doctor 原来只有 rules-present（数条数），于是「rules.json 改了、宿主没重载」在体检里是隐形的。
 * 2026-12-11 实测：给 r-001 的 text 加 6 个中文字，verify 判 broken 471 vs 489，doctor 仍 EXIT=0 —— 同一状态两个结论。
 */

/** @returns {{status:'ok'|'info'|'broken', detail:string}} */
export function judgeRulesDrift(renderedText, sectionEvent) {
  if (renderedText == null || renderedText === undefined) return { status: 'info', detail: 'rules.json 读不出' };
  const wantB = Buffer.byteLength(String(renderedText), 'utf8');
  if (!sectionEvent || typeof sectionEvent.bytes !== 'number') return { status: 'info', detail: '暂无 section 事件（插件未注册过）' };
  if (sectionEvent.bytes !== wantB) {
    return {
      status: 'broken',
      detail: 'registered=' + sectionEvent.bytes + ' expected=' + wantB + '  跑 rule apply 或重启宿主',
    };
  }
  return { status: 'ok', detail: wantB + 'B @' + (sectionEvent.at || '?') };
}

/** 从 events.jsonl 文本里取最后一条成功 section 事件；没有则 null。 */
export function lastSectionEvent(text) {
  if (typeof text !== 'string' || !text) return null;
  const lines = text.split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const o = JSON.parse(lines[i]);
      if (o && o.kind === 'section' && typeof o.bytes === 'number') return o;
    } catch {}
  }
  return null;
}
