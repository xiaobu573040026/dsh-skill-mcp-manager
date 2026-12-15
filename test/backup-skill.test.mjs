import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-backup-skill-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), 'entries:\n');
const skillDir = path.join(tmp, 'skills', 'foo');
fs.mkdirSync(skillDir, { recursive: true });
const skillFile = path.join(skillDir, 'SKILL.md');
fs.writeFileSync(skillFile, '---\nname: foo\ndescription: hi\n---\n\n# body\n');
const { listBackups, restoreBackup, runAction } = await import('../lib/actions.mjs');

const del = runAction('skill.delete', { path: skillFile }, { profile: 'desktop' });
assert.equal(del.ok, true, del.error);

test('listBackups 列出技能目录下的 SKILL.md.bak-*（kind=skill）', () => {
  const b = listBackups('desktop');
  const hit = (b.files || []).find((f) => f.kind === 'skill' && f.skill === 'foo');
  assert.ok(hit, JSON.stringify(b.files));
  assert.match(hit.name, /^foo\/SKILL\.md\.bak-/);
  assert.equal(hit.target, 'SKILL.md');
});

test('restoreBackup 还原 SKILL.md', () => {
  const b = listBackups('desktop');
  const hit = b.files.find((f) => f.kind === 'skill' && f.skill === 'foo');
  const r = restoreBackup('desktop', hit.name, true);
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'skill');
  assert.equal(fs.existsSync(skillFile), true);
  assert.match(fs.readFileSync(skillFile, 'utf8'), /^---\nname: foo/);
});

test('restoreBackup 未 confirm 拒绝', () => {
  const b = listBackups('desktop');
  const hit = b.files.find((f) => f.kind === 'skill' && f.skill === 'foo');
  assert.throws(() => restoreBackup('desktop', hit.name, false), /confirm/);
});

test('restoreBackup 技能路径越界拒绝', () => {
  const bad = 'foo/../../evil/SKILL.md.bak-pstack-triad-x';
  assert.throws(() => restoreBackup('desktop', bad, true), /REFUSE/);
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });