#!/usr/bin/env node
/**
 * search-session-zstd.mjs — 在 DSH 会话库（session.v4.jsonl.zstd，多帧 zstd）里按关键词检索。
 * 为什么要切帧：zstream 解压只吃单帧，多帧直接丢错；DSH 每次追加可能产生新帧。
 * 用法: node search-session-zstd.mjs <file.zstd> <keyword> [contextChars]
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
const zstd = promisify(zlib.zstdDecompress);

const [file, kw, ctxArg] = process.argv.slice(2);
if (!file || !kw) { console.error('usage: node search-session-zstd.mjs <file.zstd> <keyword> [ctx]'); process.exit(2); }
const ctx = Math.max(40, Number(ctxArg) || 240);

const buf = fs.readFileSync(file);
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const offs = [];
let i = 0;
while (i <= buf.length - 4) {
  const k = buf.indexOf(MAGIC, i);
  if (k < 0) break;
  offs.push(k);
  i = k + 4;
}
if (!offs.length) { console.log('no zstd frames'); process.exit(0); }
offs.push(buf.length);
const parts = [];
let okFrames = 0, badFrames = 0;
for (let n = 0; n < offs.length - 1; n++) {
  const frame = buf.subarray(offs[n], offs[n + 1]);
  try { parts.push((await zstd(frame)).toString('utf8')); okFrames++; }
  catch { badFrames++; }
}
const text = parts.join('');
console.log('frames=' + okFrames + '/' + (offs.length - 1) + ' bad=' + badFrames + ' chars=' + text.length);
let from = 0, hits = 0;
while (true) {
  const at = text.indexOf(kw, from);
  if (at < 0) break;
  hits++;
  const s = Math.max(0, at - ctx), e = Math.min(text.length, at + kw.length + ctx);
  console.log('\n--- hit ' + hits + ' @' + at + ' ---');
  console.log(text.slice(s, e).replace(/\s+/g, ' '));
  from = at + kw.length;
  if (hits >= 12) break;
}
console.log('\nTOTAL_HITS=' + hits);
