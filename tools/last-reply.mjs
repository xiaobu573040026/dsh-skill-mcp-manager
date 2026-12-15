#!/usr/bin/env node
/**
 * last-reply.mjs — 从 DSH 会话库提取最后一条 assistant 文本 + 是否含哨兵。
 * 用法: node tools/last-reply.mjs <session.v4.jsonl.zstd> [sentinel]
 * 输出: JSON {frames, bad, chars, tail, sentinelCount, lastText}
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

const [file, sentinel] = process.argv.slice(2);
if (!file) { console.error('usage: node tools/last-reply.mjs <file.zstd> [sentinel]'); process.exit(2); }
const buf = fs.readFileSync(file);
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const offs = [];
let i = 0;
while (i <= buf.length - 4) { const k = buf.indexOf(MAGIC, i); if (k < 0) break; offs.push(k); i = k + 4; }
offs.push(buf.length);
let text = '', bad = 0;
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
const out = {
  file: file.split('\\').pop(),
  frames: offs.length - 1, bad, chars: text.length,
  assistantTexts: texts.length,
  sentinelCount: sentinel ? text.split(sentinel).length - 1 : null,
  lastLine: lastText ? lastText.trim().split('\n').filter(Boolean).pop() : null,
  lastText: lastText ? lastText.slice(-200) : null,
};
console.log(JSON.stringify(out, null, 1));
