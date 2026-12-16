import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 回归：market 安装/升级的提示必须与实测热重载行为一致。
// actions.mjs:11 已实测「改 config 值 3~6 秒触发 HMR」，round3 也实测规则改后无需重启即刻注入。
// 旧文案「宿主需要重启才会加载」会让用户白重启，属误导性提示。
const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'market.mjs'), 'utf8');

test('install 提示不再说「需要重启才会加载」', () => {
  assert.equal(src.includes('宿主需要重启才会加载'), false, '不得出现过时重启文案');
});

test('install 与 upgrade 都给出热重载口径', () => {
  const hits = (src.match(/HMR 开启时约 3~6 秒热重载/g) || []).length;
  assert.ok(hits >= 2, 'install 与 upgrade 两处都要有热重载说明，实际 ' + hits);
  assert.match(src, /HMR 关闭或加载失败才需重启/, '要说明重启是条件性的，不是必然');
});
