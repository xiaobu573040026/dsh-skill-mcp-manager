import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeSkillBody } from '../lib/skill-body.mjs';

const good = '## 何时用\n回' + 'x'.repeat(3000) + '\n## 命令\nnode <pkg>/bin/pstack-triad.mjs doctor\n' + 'y'.repeat(600) + '\n## 已知边界\nnode verify.mjs\n' + 'z'.repeat(600);

test('结构完整 -> ok（fences 数不作门槛：真实 SKILL 只有 2 个）', () => {
  const r = judgeSkillBody(good);
  assert.equal(r.status, 'ok');
  assert.match(r.detail, /sections=3\/3/);
  assert.match(r.detail, /anchors=2\/2/);
});

test('第 5 次投毒：421 字符占位正文（旧断言 bodyChars=421 也 ok）-> broken', () => {
  const r = judgeSkillBody('PAYLOAD'.repeat(60));
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /太短/);
});

test('够长但缺章节 -> broken', () => {
  const r = judgeSkillBody('x'.repeat(4000));
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /缺章节/);
});

test('章节都在但正文是别的文档（无 bin/verify 引用）-> broken', () => {
  const r = judgeSkillBody('## 何时用\n## 命令\n## 已知边界\n' + 'z'.repeat(4000));
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /缺关键引用/);
});

test('只缺一个锚点也 broken（防止只留标题）', () => {
  const r = judgeSkillBody(good.replace('node verify.mjs', 'run tests'));
  assert.equal(r.status, 'broken');
  assert.match(r.detail, /verify\.mjs/);
});
