import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyBackups } from '../lib/backup-audit.mjs';

test('没有备份 -> pend', () => {
  const r = classifyBackups([]);
  assert.equal(r.status, 'pend');
  assert.equal(r.count, 0);
});

test('全好 -> ok，detail 带最小值', () => {
  const r = classifyBackups([{ name: 'cordis.patch.yml.bak-pstack-triad-2026-12-10T00-16-24-524Z', size: 14057 }]);
  assert.equal(r.status, 'ok');
  assert.match(r.detail, /min=14057B/);
});

test('有 0 字节 -> broken（这就是投毒）', () => {
  const r = classifyBackups([
    { name: 'cordis.patch.yml.bak-pstack-triad-2026-12-10T00-16-24-524Z', size: 0 },
    { name: 'cordis.patch.yml.bak-pstack-triad-rules-2026-12-10T00-17-19-286Z', size: 14753 },
  ]);
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /0 字节/);
});

test('读不到 size<0 -> broken', () => {
  const r = classifyBackups([{ name: 'cordis.patch.yml.bak-pstack-triad-2026-12-10T00-16-24-524Z', size: -1 }]);
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /读不到/);
});

test('非备份命名的同前缀文件（.safe 等）被忽略，不抬高 count', () => {
  const r = classifyBackups([
    { name: 'cordis.patch.yml.bak-pstack-triad-2026-12-10T00-16-24-524Z', size: 14057 },
    { name: 'cordis.patch.yml.bak-pstack-triad-2026-12-10T00-16-24-524Z.safe', size: 14057 },
  ]);
  assert.equal(r.status, 'ok');
  assert.equal(r.count, 1);
  assert.match(r.detail, /忽略 1 个/);
});

test('只有 .safe 没有真备份 -> pend（不许把副本当备份）', () => {
  const r = classifyBackups([{ name: 'cordis.patch.yml.bak-pstack-triad-x.safe', size: 10 }]);
  assert.equal(r.status, 'pend');
});
