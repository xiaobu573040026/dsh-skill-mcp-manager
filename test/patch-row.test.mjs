import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgePatchRow } from '../lib/patch-row.mjs';

const ok = { name: '@deepseek-ai/dsh-skill-filesystem', config: { providerName: 'pstack-triad', bundledSkillDir: "!!js process.getBuiltinModule('node:path').join(..., createRequire(baseUrl).resolve('pstack-triad/package.json')), 'skills')" } };

test('正常行 -> ok', () => { const r = judgePatchRow(ok); assert.equal(r.status, 'ok'); });

test('第 6 次投毒：resolve 指向别的包 -> broken', () => {
  const bad = structuredClone(ok);
  bad.config.bundledSkillDir = ok.config.bundledSkillDir.replace('pstack-triad/package.json', 'pstack-ops/package.json');
  const r = judgePatchRow(bad);
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /没解析 pstack-triad/);
});

test('providerName 被改 -> broken（skill 目录名会变）', () => {
  const bad = structuredClone(ok); bad.config.providerName = 'other';
  const r = judgePatchRow(bad);
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /providerName=other/);
});

test('加载器被换成别的插件 -> broken', () => {
  const bad = structuredClone(ok); bad.name = '@deepseek-ai/dsh-mcp-client';
  const r = judgePatchRow(bad);
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /加载器/);
});

test('第 7 次投毒：块被 disabled -> broken（行还在、但宿主不装载）', () => {
  const bad = structuredClone(ok); bad.disabled = true;
  const r = judgePatchRow(bad);
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /disabled/);
});

test('disabled: false 显式写出来 -> 仍 ok', () => {
  const good = structuredClone(ok); good.disabled = false;
  assert.equal(judgePatchRow(good).status, 'ok');
});

test('行不存在 -> pend 而不是 broken（未装不是坏）', () => {
  const r = judgePatchRow(null);
  assert.equal(r.status, 'pend');
});
