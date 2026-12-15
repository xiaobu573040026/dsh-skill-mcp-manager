/**
 * pstack-triad · 行为对照实验证据（behavior-evidence.json 的读取与现场复核）
 *
 * 为什么单独成文件：verify.mjs 的 instruction-followed 断言如果只检查「文档里有没有写 3/3」，
 * 那它验的是笔迹，不是事实 —— 随便写一份 verification.md 就能让它变绿。
 * 这里的判据分两级：
 *   level 1（默认）：证据索引结构完整（2 臂 × 3 样本、ON 尾行=哨兵、OFF 计数=0、文件路径存在）
 *   level 2（--evidence）：逐条解压会话库，现场数哨兵次数与尾行 —— 索引与磁盘不一致就 broken
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { PKG_DIR, read } from './common.mjs';

export const EVIDENCE_FILE = path.join(PKG_DIR, '.pstack-triad', 'behavior-evidence.json');
export const SENTINEL = 'PSOK-OK';
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

export function loadEvidence() {
  const txt = read(EVIDENCE_FILE);
  if (txt == null) return null;
  try { return JSON.parse(txt); } catch { return null; }
}

/** 解压多帧 zstd 会话库，返回最后一条 assistant 文本与哨兵计数。 */
export function summarizeSession(file, sentinel = SENTINEL) {
  const buf = fs.readFileSync(file);
  const offs = [];
  let i = 0;
  while (i <= buf.length - 4) { const k = buf.indexOf(MAGIC, i); if (k < 0) break; offs.push(k); i = k + 4; }
  if (!offs.length) return { frames: 0, bad: 0, chars: 0, assistantTexts: 0, sentinelCount: 0, lastLine: null, lastText: null };
  offs.push(buf.length);
  let text = '';
  let bad = 0;
  for (let n = 0; n < offs.length - 1; n++) {
    try { text += zlib.zstdDecompressSync(buf.subarray(offs[n], offs[n + 1])).toString('utf8'); } catch { bad++; }
  }
  const texts = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('{')) continue;
    try {
      const o = JSON.parse(s);
      if (o.type !== 'assistant/message') continue;
      const c = o.data && o.data.message && o.data.message.content;
      if (!Array.isArray(c)) continue;
      for (const part of c) if (part && part.type === 'text' && typeof part.text === 'string') texts.push(part.text);
    } catch {}
  }
  const lastText = texts.length ? texts[texts.length - 1] : null;
  return {
    frames: offs.length - 1,
    bad,
    chars: text.length,
    assistantTexts: texts.length,
    sentinelCount: text.split(sentinel).length - 1,
    lastLine: lastText ? lastText.trim().split('\n').filter(Boolean).pop() : null,
    lastText,
  };
}

/**
 * 两级判据。deep=false 只看索引本身，deep=true 逐条读会话库复核。
 * 返回 { ok: string[], fail: string[] } —— fail 非空即 broken。
 */
export function checkEvidence(ev, { deep = false } = {}) {
  const ok = [];
  const fail = [];
  if (!ev) { fail.push('behavior-evidence.json 缺失或不可解析'); return { ok, fail }; }
  const arms = Array.isArray(ev.arms) ? ev.arms : [];
  const on = arms.filter((a) => a && a.arm === 'on');
  const off = arms.filter((a) => a && a.arm === 'off');
  if (on.length < 3) fail.push('ON 臂样本不足 3 条（实际 ' + on.length + '）');
  else ok.push('ON 臂 ' + on.length + ' 条');
  if (off.length < 3) fail.push('OFF 臂样本不足 3 条（实际 ' + off.length + '）');
  else ok.push('OFF 臂 ' + off.length + ' 条');
  if (ev.sentinel !== SENTINEL) fail.push('索引里的哨兵不是 ' + SENTINEL);
  // 同一份会话库被两条臂共用 = 必有一条在说谎；漏了这个，ON/OFF 可以拿同一个会话凑数。
  const seen = new Map();
  for (const a of arms) {
    if (!a || !a.sessionId) continue;
    const k = String(a.sessionId).toLowerCase();
    if (seen.has(k)) fail.push('sessionId 重复：' + k.slice(0, 8) + ' 同时被 ' + seen.get(k) + ' 与 ' + a.arm + '-' + a.n + ' 引用');
    else seen.set(k, a.arm + '-' + a.n);
  }
  for (const a of arms) {
    if (!a || !a.zstdPath || !a.sessionId) { fail.push('样本缺 sessionId/zstdPath'); continue; }
    if (a.arm !== 'on' && a.arm !== 'off') { fail.push(a.sessionId.slice(0, 8) + ' 的 arm 不是 on/off：' + JSON.stringify(a.arm)); continue; }
    if (!fs.existsSync(a.zstdPath)) { fail.push(a.sessionId.slice(0, 8) + ' 的 zstdPath 不存在'); continue; }
    // 身份核对：会话库落在以 sessionId 命名的目录里。漏了这条，索引可以写「on-1 来自 476ec82a」
    // 而 zstdPath 指着 906ca611 的库，两级判据都会 PASS —— 2026-12-11 实测过，这是真有洞。
    if (!String(a.zstdPath).toLowerCase().includes(String(a.sessionId).toLowerCase())) {
      fail.push(a.sessionId.slice(0, 8) + ' 的 zstdPath 不含该 sessionId（索引指向了别的会话库）');
      continue;
    }
    if (a.arm === 'on' && a.lastLine !== SENTINEL) fail.push(a.sessionId.slice(0, 8) + ' ON 尾行不是哨兵：' + JSON.stringify(a.lastLine));
    if (a.arm === 'off' && a.sentinelCount !== 0) fail.push(a.sessionId.slice(0, 8) + ' OFF 哨兵计数非 0：' + a.sentinelCount);
  }
  if (!deep) {
    if (!fail.length) ok.push('索引结构完整（未解压会话库，用 --evidence 做现场复核）');
    return { ok, fail };
  }
  for (const a of arms) {
    if (!a || !a.zstdPath || !fs.existsSync(a.zstdPath)) continue;
    let s;
    try { s = summarizeSession(a.zstdPath, ev.sentinel || SENTINEL); }
    catch (e) { fail.push(a.sessionId.slice(0, 8) + ' 解压失败：' + e.message); continue; }
    if (s.bad > 0) { fail.push(a.sessionId.slice(0, 8) + ' 有 ' + s.bad + ' 帧解压失败'); continue; }
    if (a.arm === 'on' && s.lastLine !== SENTINEL) fail.push(a.sessionId.slice(0, 8) + ' 现场尾行不是哨兵：' + JSON.stringify(s.lastLine));
    if (a.arm === 'off' && s.sentinelCount !== 0) fail.push(a.sessionId.slice(0, 8) + ' 现场哨兵计数非 0：' + s.sentinelCount);
    if (a.arm === 'on' && s.sentinelCount !== a.sentinelCount) fail.push(a.sessionId.slice(0, 8) + ' 哨兵计数与索引不符：现场 ' + s.sentinelCount + ' vs 索引 ' + a.sentinelCount);
    if (a.arm === 'off' && s.lastLine !== a.lastLine) fail.push(a.sessionId.slice(0, 8) + ' OFF 尾行与索引不符：现场 ' + JSON.stringify(s.lastLine) + ' vs 索引 ' + JSON.stringify(a.lastLine));
    ok.push(a.arm + '-' + a.n + ' ' + a.sessionId.slice(0, 8) + ' 现场复核通过（sentinel=' + s.sentinelCount + '）');
  }
  return { ok, fail };
}
