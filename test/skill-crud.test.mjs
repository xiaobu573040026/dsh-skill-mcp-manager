import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-skill-crud-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), 'entries:\n');
const { runAction } = await import('../lib/actions.mjs');
const skillFile = path.join(tmp, 'skills', 'my-skill', 'SKILL.md');

test('skill.create 创建用户级 SKILL.md', () => {
  const r = runAction('skill.create', { name: 'my-skill', description: 'hello', body: '# hi' }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(fs.existsSync(skillFile), true);
  const t = fs.readFileSync(skillFile, 'utf8');
  assert.match(t, /^---\nname: my-skill/);
  assert.match(t, /description: hello/);
});

test('skill.create 重名拒绝', () => {
  const r = runAction('skill.create', { name: 'my-skill', description: 'x', body: 'x' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /已存在/);
});

test('skill.update 写回内容并留备份', () => {
  const next = '---\nname: my-skill\ndescription: changed\n---\n\n# changed body\n';
  const r = runAction('skill.update', { path: skillFile, content: next }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(fs.readFileSync(skillFile, 'utf8'), next);
  const baks = fs.readdirSync(path.dirname(skillFile)).filter((f) => f.startsWith('SKILL.md.bak-'));
  assert.ok(baks.length >= 1);
});

test('skill.update 缺 frontmatter 拒绝', () => {
  const r = runAction('skill.update', { path: skillFile, content: 'no fm' }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /frontmatter/);
});

test('skill.delete 删 SKILL.md 但留 .bak', () => {
  const r = runAction('skill.delete', { path: skillFile }, { profile: 'desktop' });
  assert.equal(r.ok, true, r.error);
  assert.equal(fs.existsSync(skillFile), false);
  const baks = fs.readdirSync(path.dirname(skillFile)).filter((f) => f.startsWith('SKILL.md.bak-'));
  assert.ok(baks.length >= 1);
});

test('skill.delete 根外路径拒绝', () => {
  const outside = path.join(tmp, 'evil', 'SKILL.md');
  fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.writeFileSync(outside, 'x');
  const r = runAction('skill.delete', { path: outside }, { profile: 'desktop' });
  assert.equal(r.ok, false);
  assert.match(r.error, /REFUSE/);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });