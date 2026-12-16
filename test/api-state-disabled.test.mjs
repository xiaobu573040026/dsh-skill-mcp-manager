import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-state-disabled-'));
const home = path.join(tmp, 'home');
fs.mkdirSync(home, { recursive: true });
process.env.USERPROFILE = home;
const dsh = path.join(tmp, 'dsh');
const profDir = path.join(dsh, 'profiles', 'desktop');
const pkgDir = path.join(profDir, 'node_modules', 'my-plugin');
fs.mkdirSync(path.join(pkgDir, 'skills', 'foo'), { recursive: true });
fs.writeFileSync(path.join(profDir, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(profDir, 'cordis.patch.yml'), 'entries:\n');
fs.writeFileSync(path.join(pkgDir, 'package.json'), '{"name":"my-plugin","version":"1.0.0"}');
fs.writeFileSync(path.join(pkgDir, 'skills', 'foo', 'SKILL.md'), '---\nname: foo\ndescription: demo\ndisable-model-invocation: true\n---\n\nbody\n');
const { buildState } = await import('../plugin/api.js');
const st = buildState({ dshHome: dsh, stateDir: path.join(dsh, 'state'), version: '0.0.0' });
const foo = st.skills.find(function (s) { return s.name === 'foo'; });

test('buildState 保留 profile 技能的 disabled 字段（回归）', () => {
  assert.ok(foo, 'foo not found: ' + JSON.stringify(st.errors));
  assert.equal(foo.disabled, true);
});

test('buildState 保留 profile 技能的 sha8 字段', () => {
  assert.ok(foo);
  assert.equal(typeof foo.sha8, 'string');
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });