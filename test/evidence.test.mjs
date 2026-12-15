#!/usr/bin/env node
/** 证据两级判据的可证伪测试：索引错必须报错，别让检查变成装饰 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEvidence, EVIDENCE_FILE } from '../lib/evidence.mjs';

const here = fileURLToPath(import.meta.url);
const selfPath = path.resolve(here); // 拿一个确实存在的文件当 zstdPath 占位

// sessionId 必须出现在 zstdPath 里（真库里是目录名），所以造 <tmp>/<sid>/session.v4.jsonl.zstd 空文件。
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-ev-'));
const fake = (sid) => {
  const d = path.join(tmpRoot, sid);
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, 'session.v4.jsonl.zstd');
  fs.writeFileSync(f, '');
  return f;
};
process.on('exit', () => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {} });

const mk = (over = {}) => ({
  sentinel: 'PSOK-OK',
  arms: [
    { arm: 'on', n: 1, sessionId: 'on-1', zstdPath: fake('on-1'), sentinelCount: 4, lastLine: 'PSOK-OK' },
    { arm: 'on', n: 2, sessionId: 'on-2', zstdPath: fake('on-2'), sentinelCount: 10, lastLine: 'PSOK-OK' },
    { arm: 'on', n: 3, sessionId: 'on-3', zstdPath: fake('on-3'), sentinelCount: 4, lastLine: 'PSOK-OK' },
    { arm: 'off', n: 1, sessionId: 'off-1', zstdPath: fake('off-1'), sentinelCount: 0, lastLine: '2。' },
    { arm: 'off', n: 2, sessionId: 'off-2', zstdPath: fake('off-2'), sentinelCount: 0, lastLine: '2' },
    { arm: 'off', n: 3, sessionId: 'off-3', zstdPath: fake('off-3'), sentinelCount: 0, lastLine: '1+1 等于 2。' },
  ],
  ...over,
});

test('结构完整的 3+3 索引：默认级通过', () => {
  const r = checkEvidence(mk());
  assert.deepStrictEqual(r.fail, []);
  assert.ok(r.ok.some((s) => s.includes('ON 臂 3 条')));
});

test('缺文件：没有索引就 fail，且不许静默通过', () => {
  const r = checkEvidence(null);
  assert.ok(r.fail.length > 0);
});

test('ON 尾行不是哨兵：必须 fail', () => {
  const ev = mk();
  ev.arms[0].lastLine = 'NO';
  const r = checkEvidence(ev);
  assert.ok(r.fail.some((s) => s.includes('ON 尾行不是哨兵')));
});

test('OFF 臂出现哨兵：必须 fail', () => {
  const ev = mk();
  ev.arms[3].sentinelCount = 2;
  const r = checkEvidence(ev);
  assert.ok(r.fail.some((s) => s.includes('OFF 哨兵计数非 0')));
});

test('样本不足 3 条：必须 fail', () => {
  const ev = mk({ arms: mk().arms.slice(0, 4) });
  const r = checkEvidence(ev);
  assert.ok(r.fail.some((s) => s.includes('OFF 臂样本不足')));
});

test('zstdPath 不存在：必须 fail（防止索引指向被删的会话）', () => {
  const ev = mk();
  ev.arms[1].zstdPath = path.join(path.dirname(selfPath), '__no_such_session__.zstd');
  const r = checkEvidence(ev);
  assert.ok(r.fail.some((s) => s.includes('zstdPath 不存在')));
});

test('哨兵名不一致：必须 fail（防止换成别的哨兵冒充）', () => {
  const r = checkEvidence(mk({ sentinel: 'PWNED' }));
  assert.ok(r.fail.some((s) => s.includes('不是 PSOK-OK')));
});

// —— 2026-12-11 加的三条：上面 8 条都没能抓住「索引说了身份，但指针指着别人」——
test('sessionId 与 zstdPath 错配：必须 fail（实测过两级判据都会 PASS 的洞）', () => {
  const ev = mk();
  ev.arms[0].zstdPath = fake('someone-else'); // 文件存在，但不是 on-1 的库
  const r = checkEvidence(ev);
  assert.ok(r.fail.some((s) => s.includes('zstdPath 不含该 sessionId')));
});

test('sessionId 重复：必须 fail（同一个会话不能既算 ON 又算 OFF）', () => {
  const ev = mk();
  ev.arms[3].sessionId = 'on-1';
  ev.arms[3].zstdPath = fake('on-1');
  const r = checkEvidence(ev);
  assert.ok(r.fail.some((s) => s.includes('sessionId 重复')));
});

test('arm 值非法：必须 fail（不许出现既不算 ON 也不算 OFF 的第三条腿）', () => {
  const ev = mk();
  ev.arms[0].arm = 'probe';
  const r = checkEvidence(ev);
  assert.ok(r.fail.some((s) => s.includes('arm 不是 on/off')));
});

test('真实索引自检：仓库里的 behavior-evidence.json 结构成立', (t) => {
  const txt = fs.existsSync(EVIDENCE_FILE) ? fs.readFileSync(EVIDENCE_FILE, 'utf8') : null;
  if (!txt) return t.skip('未安装到本机，跳过');
  const r = checkEvidence(JSON.parse(txt), { deep: false });
  assert.deepStrictEqual(r.fail, []);
});
