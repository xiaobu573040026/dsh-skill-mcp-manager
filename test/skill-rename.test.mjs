import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-skill-rename-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), 'entries:\n');
const oldDir = path.join(tmp, 'skills', 'foo');
fs.mkdirSync(oldDir, { recursive: true });
fs.writeFileSync(path.join(oldDir, 'SKILL.md'), '---\nname: foo\ndescription: hi\n---\n\n# body\n');
const { runAction } = await import('../lib/actions.mjs');

test('skill.rename 改名目录并更新 frontmatter name', () => {
  const r = runAction('skill.rename', { path: path.join(oldDir, 'SKILL.md'), newName: 'bar' }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(fs.existsSync(oldDir), false);
  const newFile = path.join(tmp, 'skills', 'bar', 'SKILL.md');
  assert.equal(fs.existsSync(newFile), true);
  assert.match(fs.readFileSync(newFile, 'utf8'), /^---\nname: bar/);
});

test('skill.rename 目标已存在 -> 拒绝', () => {
  const d2 = path.join(tmp, 'skills', 'baz');
  fs.mkdirSync(d2, { recursive: true });
  fs.writeFileSync(path.join(d2, 'SKILL.md'), '---\nname: baz\n---\n');
  const r = runAction('skill.rename', { path: path.join(tmp, 'skills', 'bar', 'SKILL.md'), newName: 'baz' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /已存在/);
});

test('skill.rename 非法名字 -> 拒绝', () => {
  const r = runAction('skill.rename', { path: path.join(tmp, 'skills', 'bar', 'SKILL.md'), newName: '../evil' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /新名字/);
});

test('skill.rename 缺 frontmatter -> 拒绝且目录不变', () => {
  const d3 = path.join(tmp, 'skills', 'nofm');
  fs.mkdirSync(d3, { recursive: true });
  fs.writeFileSync(path.join(d3, 'SKILL.md'), '# no frontmatter\n');
  const r = runAction('skill.rename', { path: path.join(d3, 'SKILL.md'), newName: 'nofm2' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.equal(fs.existsSync(d3), true);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });