/** pstack-triad/lib/block-write.mjs — patch 行块的通用「可字节还原」写入机制
 *
 * 为什么要有这个文件：同一个病已经踩了三次 ——
 *   ① 规则域 v0.4：dropBlock 用 kept.join('\n') 不补末尾换行 → apply→unapply 差 1 字节 1 行
 *   ② MCP 域 v0.4.2：remove 用正则推边界 + replace(/\n{3,}/g,'\n\n') 压空行 → 改掉别人的空行
 *   ③ skill 域：add 把尾部换行规范化成 1 个、remove 又压空行再规范化末尾 → 同样回不到原字节
 *
 * 第三次出现时不该再写第四份实现。机制抽到这里，三域共用：
 *   · 自描述标记区间（# >>> pstack-triad-<tag>: NAME >>> … # <<< … <<<），删除按标记走，不做结构反推
 *   · 块内写 # tail-nl: N（安装前文件的尾部换行数），卸载时据此还原
 *   · 只吃块前「一个」分隔换行，绝不压空行、绝不规范化别人的字节
 *   · 全部纯函数，可脱离真实 profile 测（见 test/*roundtrip*.test.mjs）
 */

/** 尾部换行数量（0 = 文件末尾没有换行） */
export const tailNl = (s) => { const m = String(s).match(/\n+$/); return m ? m[0].length : 0; };

/** 把字符串的尾部换行数设成正好 n 个（不碰别的字节） */
export const withTail = (s, n) => String(s).replace(/\n*$/, '') + '\n'.repeat(n);

/** 域标记：tag='mcp' → pstack-triad-mcp，tag='sk' → pstack-triad-sk，tag='rule' → pstack-triad-rule */
export const tagPrefix = (tag) => 'pstack-triad-' + tag;
export const marks = (tag, name) => ({
  start: '# >>> pstack-triad-' + tag + ': ' + name + ' >>>',
  end: '# <<< pstack-triad-' + tag + ': ' + name + ' <<<',
});

/** 生成带标记的 managed 块。bodyLines 是块内正文行（如 - insert: 与其后的缩进项）。 */
export function renderManagedBlock({ tag, name, bodyLines, tailNlIn = 1, stamp = null }) {
  const mk = marks(tag, name);
  const L = [];
  L.push(mk.start);
  L.push('# tail-nl: ' + tailNlIn);
  L.push('# added: ' + (stamp || new Date().toISOString()));
  for (const line of bodyLines) L.push(line);
  L.push(mk.end);
  return L.join('\n');
}

/** 插入块：保留原文件尾部换行数不变（不吞不补），块前留一个空行分隔。 */
export function insertBlock(txt, block, tailNlIn) {
  const n = tailNlIn === undefined ? tailNl(txt) : tailNlIn;
  const body = String(txt).replace(/\n*$/, '');
  return withTail(body + '\n\n' + block, n);
}

/** 删除块：按标记区间删，连块前一个分隔空行一起删；再按块内记录的 tail-nl 还原尾部换行数。 */
export function dropBlock(txt, tag, name) {
  const mk = marks(tag, name);
  const s = String(txt);
  const i = s.indexOf(mk.start);
  const j = s.indexOf(mk.end);
  if (i < 0 || j < 0 || j < i) return { ok: false, reason: 'marker-missing', text: s };
  let from = i;
  // 只吃一个分隔换行：insertBlock 写的是 body + '\n\n' + block，
  // 第一个 \n 属于 body 行末，第二个才是分隔空行。不吞这一个会在原处留空洞。
  if (from > 0 && s[from - 1] === '\n') from -= 1;
  let to = j + mk.end.length;
  if (s[to] === '\r') to += 1;
  if (s[to] === '\n') to += 1;
  const blockText = s.slice(i, j + mk.end.length);
  const m = blockText.match(/# tail-nl: (\d+)/);
  const n = m ? Number(m[1]) : 1;
  const rest = s.slice(0, from) + s.slice(to);
  return { ok: true, text: withTail(rest, n), tailNl: n };
}

/** 数同一个 name 的 managed 块出现几次。>1 = 重复块，drop 只删第一个，必须报出来。 */
export function countBlocks(txt, tag, name) {
  const s = marks(tag, name).start;
  let n = 0;
  for (let i = String(txt).indexOf(s); i > -1; i = String(txt).indexOf(s, i + s.length)) n += 1;
  return n;
}

/** 比对两次快照是否字节一致，给出第一处差异的行号与内容。 */
export function diffText(ref, now) {
  if (ref === now) return { equal: true };
  const a = ref.split('\n');
  const b = now.split('\n');
  const at = a.findIndex((l, k) => l !== b[k]);
  const line = at < 0 ? Math.min(a.length, b.length) : at;
  return {
    equal: false,
    line: line + 1,
    refBytes: Buffer.byteLength(ref),
    nowBytes: Buffer.byteLength(now),
    ref: line < a.length ? JSON.stringify(a[line]) : '(eof)',
    now: line < b.length ? JSON.stringify(b[line]) : '(eof)',
  };
}
