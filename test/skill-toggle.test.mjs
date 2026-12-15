import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAction } from '../lib/actions.mjs';
import { profileNames } from '../lib/common.mjs';

const prof = profileNames()[0] || 'desktop';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-triad-toggle-'));
const file = path.join(tmp, 'SKILL.md');
fs.writeFileSync(file, '---\nname: t1\ndescription: test\n---\n\n# body\nhi\n');

test('skill.toggle 停用 -> frontmatter 写 disable-model-invocation: true', () => {
  const r = runAction('skill.toggle', { path: file, disabled: true }, { profile: prof });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.disabled, true);
  assert.match(fs.readFileSync(file, 'utf8'), /disable-model-invocation: true/);
});

test('skill.toggle 启用 -> disable-model-invocation: false', () => {
  const r = runAction('skill.toggle', { path: file, disabled: false }, { profile: prof });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.disabled, false);
  assert.match(fs.readFileSync(file, 'utf8'), /disable-model-invocation: false/);
});

test('skill.toggle 不改正文', () => {
  const before = fs.readFileSync(file, 'utf8').split('---')[2];
  runAction('skill.toggle', { path: file, disabled: true }, { profile: prof });
  const after = fs.readFileSync(file, 'utf8').split('---')[2];
  assert.equal(after, before);
});

test('skill.toggle 非 SKILL.md 路径 -> 拒绝', () => {
  const r = runAction('skill.toggle', { path: path.join(tmp, 'a.txt'), disabled: true }, { profile: prof });
  assert.equal(r.ok, false);
  assert.match(r.error, /SKILL\.md/);
});

test('skill.toggle 缺 frontmatter -> 拒绝', () => {
  const f2 = path.join(tmp, 'sub', 'SKILL.md');
  fs.mkdirSync(path.dirname(f2), { recursive: true });
  fs.writeFileSync(f2, '# no frontmatter\nbody\n');
  const r = runAction('skill.toggle', { path: f2, disabled: true }, { profile: prof });
  assert.equal(r.ok, false);
  assert.match(r.error, /frontmatter/);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });