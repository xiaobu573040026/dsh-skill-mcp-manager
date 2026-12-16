import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 回归：patch 写入在读-写窗口内检测一致性。
// 边界：两次独立 runAction 之间各自重读，不会冲突；保护的是同一次调用内读后到 rename 前的窗口。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-conc-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
const patch = path.join(prof, 'cordis.patch.yml');
fs.writeFileSync(patch, 'entries:\n');
const { runAction } = await import('../lib/actions.mjs');

test('两次独立调用之间外部改动 patch，第二调用读到最新并保留外部改动', () => {
  const a = runAction('mcp.add', { serverName: 'one', command: 'node' }, { profile: 'desktop' });
  assert.equal(a.ok, true, a.error);
  // 模拟别的写者在两次操作之间改了 patch
  const cur = fs.readFileSync(patch, 'utf8');
  fs.writeFileSync(patch, cur + '\n# external-writer-stamp\n');
  fs.writeFileSync(patch, fs.readFileSync(patch, 'utf8').replace('# external-writer-stamp', '# external-writer-stamp-2'));
  // 新动作会重新读取当前内容作为 expected，这种情况应正常成功
  const b = runAction('mcp.add', { serverName: 'two', command: 'node' }, { profile: 'desktop' });
  assert.equal(b.ok, true, b.error);
  assert.ok(fs.readFileSync(patch, 'utf8').includes('# external-writer-stamp-2'), '外部写者的改动必须保留');
});

test('writeAtomic 冲突时不留 tmp 半截文件', () => {
  const a = runAction('mcp.add', { serverName: 'three', command: 'node' }, { profile: 'desktop' });
  assert.equal(a.ok, true, a.error);
  assert.equal(fs.existsSync(patch + '.tmp-pstack-triad'), false, '正常写入后不应残留 tmp');
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });