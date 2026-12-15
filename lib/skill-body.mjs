/** SKILL 正文可用性：长度 >200 只说明「有字」，880 字节的垃圾也能过。这里要求结构 + 关键引用。 */
/** 第一版用「代码块 >=4」判占位文本，被真实 SKILL（只有 2 个围栏）证伪 —— 阈值不能拍脑袋，见 A-DSH30。 */
const REQUIRED = ['## 何时用', '## 命令', '## 已知边界'];
const ANCHORS = ['bin/pstack-triad.mjs', 'verify.mjs'];

export function judgeSkillBody(body) {
  const len = body.length;
  const missing = REQUIRED.filter((h) => !body.includes(h));
  const noAnchor = ANCHORS.filter((a) => !body.includes(a));
  if (len < 3000) return { status: 'broken', detail: 'bodyChars=' + len + '  太短（<3000）：skill 被截断或被覆盖' };
  if (missing.length) return { status: 'broken', detail: 'bodyChars=' + len + '  缺章节：' + missing.join(' / ') };
  if (noAnchor.length) return { status: 'broken', detail: 'bodyChars=' + len + '  缺关键引用：' + noAnchor.join(' / ') + '（正文可能不是本 skill 的）' };
  const fences = (body.match(/^```/gm) || []).length;
  return { status: 'ok', detail: 'bodyChars=' + len + '  sections=3/3  anchors=2/2  fences=' + fences };
}
