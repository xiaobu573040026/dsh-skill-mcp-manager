import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parsePatch } from '../lib/inventory.mjs';
import * as B from '../lib/block-write.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(PKG, 'skill.mjs');
// 参照文件：别人的行 + 尾部换行可调，用来证明 add→remove 回到原字节
const refOf = (tail) => ['# 别人的注释', '- insert:', '    - id: someone-else', "      name: '@deepseek-ai/dsh-something'", '      config:', '        keep: me', '', '- id: another-foreign-row', '  disabled: false'].join('\n') + '\n'.repeat(tail);

function sandbox(name, tail = 1) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-triad-sk-' + name + '-'));
  const prof = path.join(home, 'profiles', 'probe');
  fs.mkdirSync(prof, { recursive: true });
  fs.writeFileSync(path.join(prof, 'package.json'), '{ "name": "probe", "dependencies": {} }\n');
  fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), refOf(tail));
  // 让 createRequire 能解析 pstack-triad（真实 precheck 路径：目录里必须真有 SKILL.md）
  const nm = path.join(prof, 'node_modules');
  fs.mkdirSync(nm, { recursive: true });
  fs.symlinkSync(PKG, path.join(nm, 'pstack-triad'), 'junction');
  return { home, patch: path.join(prof, 'cordis.patch.yml') };
}

const run = (args, home) => {
  const r = spawnSync(process.execPath, [SKILL].concat(args), {
    cwd: PKG,
    env: Object.assign({}, process.env, { PSTACK_DSH_HOME: home }),
    encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};

test('add 写入的行能被 parsePatch 解析成 skill-root，且 id/providerName/bundledSkillDir 都对', () => {
  const { home, patch } = sandbox('parse');
  const r = run(['add', '--profile', 'probe', '--provider', 'skA', '--pkg', 'pstack-triad', '--apply'], home);
  assert.equal(r.code, 0, r.out);
  const e = parsePatch(fs.readFileSync(patch, 'utf8')).find((x) => x.id === 'pstack-triad-sk-skA');
  assert.ok(e, '行必须存在');
  assert.equal(e.kind, 'skill-root');
  assert.equal(e.config.providerName, 'skA');
  assert.match(String(e.config.bundledSkillDir), /createRequire/);
  assert.match(String(e.config.bundledSkillDir), /'skills'/);
});

test('add 前 precheck 数得到 SKILL.md（目录里没有就拒绝）', () => {
  const { home } = sandbox('precheck');
  const r = run(['add', '--profile', 'probe', '--provider', 'skB', '--pkg', 'pstack-triad', '--subdir', 'empty-dir', '--apply'], home);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /没有任何 SKILL\.md/);
});

test('add → remove 字节级还原（尾部换行 = 1）', () => {
  const { home, patch } = sandbox('rt1', 1);
  const REF = refOf(1);
  assert.equal(run(['add', '--profile', 'probe', '--provider', 'rt', '--pkg', 'pstack-triad', '--apply'], home).code, 0);
  assert.notEqual(fs.readFileSync(patch, 'utf8'), REF);
  const rm = run(['remove', '--profile', 'probe', '--provider', 'rt', '--apply'], home);
  assert.equal(rm.code, 0, rm.out);
  const d = B.diffText(REF, fs.readFileSync(patch, 'utf8'));
  assert.equal(d.equal, true, '差异在 L' + d.line + ' ref=' + d.ref + ' now=' + d.now);
});

test('add → remove 字节级还原（尾部换行 = 0 与 2，两次独立沙箱）', () => {
  for (const tail of [0, 2]) {
    const { home, patch } = sandbox('rt' + tail, tail);
    const REF = refOf(tail);
    assert.equal(run(['add', '--profile', 'probe', '--provider', 'rt', '--pkg', 'pstack-triad', '--apply'], home).code, 0);
    assert.equal(run(['remove', '--profile', 'probe', '--provider', 'rt', '--apply'], home).code, 0);
    const d = B.diffText(REF, fs.readFileSync(patch, 'utf8'));
    assert.equal(d.equal, true, 'tail=' + tail + ' 差异在 L' + d.line + ' ref=' + d.ref + ' now=' + d.now);
  }
});

test('旧格式块（无 # >>> 标记）remove 被拒绝 exit 3，且文件一字节不动', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-triad-sk-legacy-'));
  const prof = path.join(home, 'profiles', 'probe');
  fs.mkdirSync(prof, { recursive: true });
  fs.writeFileSync(path.join(prof, 'package.json'), '{ "name": "probe", "dependencies": {} }\n');
  const legacy = ['# pstack-triad managed: skill root legacy (2026-01-01T00:00:00.000Z)', '- insert:', '    - id: pstack-triad-sk-legacy', "      name: '@deepseek-ai/dsh-skill-filesystem'", '      config:', '        providerName: legacy', '        includeDefaultRoots: true', '        bundledSkillDir: !!js 1', ''].join('\n');
  const patch = path.join(prof, 'cordis.patch.yml');
  fs.writeFileSync(patch, legacy);
  const r = run(['remove', '--profile', 'probe', '--provider', 'legacy', '--apply'], home);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /找不到标记/);
  assert.equal(fs.readFileSync(patch, 'utf8'), legacy, '文件必须一字节不动');
});

test('别人的 skill 行 remove 被拒绝 exit 3', () => {
  const { home, patch } = sandbox('foreign');
  const t = fs.readFileSync(patch, 'utf8');
  const withForeign = t + ['', '- insert:', '    - id: someone-sk-root', "      name: '@deepseek-ai/dsh-skill-filesystem'", '      config:', '        providerName: theirs', ''].join('\n');
  fs.writeFileSync(patch, withForeign);
  const r = run(['remove', '--profile', 'probe', '--provider', 'theirs', '--apply'], home);
  assert.equal(r.code, 3, r.out);
  assert.equal(fs.readFileSync(patch, 'utf8'), withForeign);
});

test('同 providerName 重复 add 被拒绝 exit 3（否则 doctor 判 loader-multi-instance-collision）', () => {
  const { home } = sandbox('dup');
  assert.equal(run(['add', '--profile', 'probe', '--provider', 'dup', '--pkg', 'pstack-triad', '--apply'], home).code, 0);
  const r = run(['add', '--profile', 'probe', '--provider', 'dup', '--pkg', 'pstack-triad', '--apply'], home);
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /REFUSE/);
});

test('dry-run 不落盘', () => {
  const { home, patch } = sandbox('dry');
  const REF = fs.readFileSync(patch, 'utf8');
  const r = run(['add', '--profile', 'probe', '--provider', 'dry', '--pkg', 'pstack-triad'], home);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /dry-run/);
  assert.equal(fs.readFileSync(patch, 'utf8'), REF);
});

test('未知 profile 退出 2', () => {
  const { home } = sandbox('noprof');
  const r = run(['list', '--profile', 'nope'], home);
  assert.equal(r.code, 2);
  assert.match(r.out, /profile not found/);
});
