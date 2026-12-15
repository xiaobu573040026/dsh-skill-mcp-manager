import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HOST_BUNDLE_SKILLS, HOST_DEFAULT_ROOT_SKILLS, ALL_HOST_SKILLS, isHostSkill } from '../lib/inventory.mjs';
import { auditCost } from '../lib/audit.mjs';

const names = (a) => a.map((s) => s.name);

test('宿主默认根的四条 office skill 必须登记在 HOST_DEFAULT_ROOT_SKILLS', () => {
  for (const n of ['office', 'office-docx', 'office-pptx', 'office-xlsx']) {
    assert.ok(names(HOST_DEFAULT_ROOT_SKILLS).includes(n), n + ' 缺失 —— list skills 会少报一条实际生效的 skill');
  }
});

test('两条宿主 bundle skill 仍在原数组里（不能被拆丢）', () => {
  for (const n of ['diagnose-windows-sandbox-acl', 'hindsight-coding-agent']) {
    assert.ok(names(HOST_BUNDLE_SKILLS).includes(n));
  }
});

test('ALL_HOST_SKILLS = 两个数组之和，且未重复', () => {
  assert.equal(ALL_HOST_SKILLS.length, HOST_BUNDLE_SKILLS.length + HOST_DEFAULT_ROOT_SKILLS.length);
  assert.equal(new Set(names(ALL_HOST_SKILLS)).size, ALL_HOST_SKILLS.length);
});

test('宿主条目一律 virtual / complete=false（磁盘无路径就不能标可写可核对）', () => {
  for (const s of ALL_HOST_SKILLS) {
    assert.equal(s.writeState, 'virtual');
    assert.equal(s.complete, false);
    assert.ok(isHostSkill(s));
  }
});

test('isHostSkill 认前缀（将来新增 host-* 来源自动排除，不会污染基线）', () => {
  assert.equal(isHostSkill({ source: 'host-bundle' }), true);
  assert.equal(isHostSkill({ source: 'host-default-root' }), true);
  assert.equal(isHostSkill({ source: 'host-anything-new' }), true);
  assert.equal(isHostSkill({ source: 'plugin' }), false);
  assert.equal(isHostSkill({}), false);
  assert.equal(isHostSkill(null), false);
});

test('doctor 的宿主计数用前缀（不许只数 host-bundle，否则 office 四条漏账）', () => {
  const src = fs.readFileSync(new URL('../bin/pstack-triad.mjs', import.meta.url), 'utf8');
  assert.ok(!/source === 'host-bundle'/.test(src), "bin 里还有单来源过滤：doctor 会与 audit 报不同数字");
  assert.ok(/startsWith\('host-'\)/.test(src), 'doctor 应按前缀统计宿主条目');
});

test('audit 的 hostBundle.count 必须等于 ALL_HOST_SKILLS.length', () => {
  const inv = { profiles: [], skills: [], mcp: [], stats: {} };
  const cost = auditCost(inv, {});
  assert.equal(cost.resident.hostBundle.count, ALL_HOST_SKILLS.length);
});

test('装载探针的期望值必须与实现同源（不许在第二处写死条数）', () => {
  const src = fs.readFileSync(new URL('../tools/verify-after-restart.mjs', import.meta.url), 'utf8');
  assert.ok(/ALL_HOST_SKILLS\.length/.test(src), '探针期望应来自 ALL_HOST_SKILLS.length');
  assert.ok(!/HOST_BUNDLE_SKILLS\.length/.test(src), '探针不许只数 host-bundle：实现已含 host-default-root，会自报 FAIL');
});
