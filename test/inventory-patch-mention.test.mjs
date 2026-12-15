import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanProfile } from '../lib/inventory.mjs';

/** 造一个最小 profile：node_modules/<pkg>/skills/<name>/SKILL.md + 可选 patch 行。 */
function mkProfile(patchBody) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-inv-'));
  fs.writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name: 'desktop', dependencies: { 'pkg-a': '1.0.0', 'pkg-b': '1.0.0' } }));
  for (const [pkg, skillName] of [['pkg-a', 'skill-a'], ['pkg-b', 'skill-b']]) {
    const dir = path.join(base, 'node_modules', pkg, 'skills', skillName);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(base, 'node_modules', pkg, 'package.json'), JSON.stringify({ name: pkg, version: '1.0.0' }));
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ' + skillName + '\ndescription: d\n---\nbody');
  }
  if (patchBody) fs.writeFileSync(path.join(base, 'cordis.patch.yml'), patchBody);
  return base;
}

test('patchMentioned：patch 里提到的包为 true', () => {
  const base = mkProfile(['- id: a', '  name: "pkg-a"', ''].join('\n'));
  const rec = scanProfile('t', base);
  const a = rec.skills.find((s) => s.name === 'skill-a');
  assert.equal(a.patchMentioned, true);
});

test('patchMentioned：没提到的包为 false，但 source 仍是 plugin（不准降级成 loose / 不准当判定）', () => {
  const base = mkProfile(['- id: a', '  name: "pkg-a"', ''].join('\n'));
  const rec = scanProfile('t', base);
  const b = rec.skills.find((s) => s.name === 'skill-b');
  assert.equal(b.patchMentioned, false);
  assert.equal(b.source, 'plugin', '文件存在这一事实不因 patch 没提而改变');
  assert.equal(b.complete, true);
});

test('patchMentioned：disabled 行不算提到（宿主不会为它装载）', () => {
  const base = mkProfile(['- id: a', '  name: "pkg-a"', '  disabled: true', ''].join('\n'));
  const rec = scanProfile('t', base);
  assert.equal(rec.skills.find((s) => s.name === 'skill-a').patchMentioned, false);
});

test('bundledSkillDir 里出现包名也算提到（pstack-triad 那种 resolve(...) 形态）', () => {
  const base = mkProfile([
    '- id: sf', "  name: '@deepseek-ai/dsh-skill-filesystem'", '  config:', "    providerName: pkg-b-plugin",
    "    bundledSkillDir: !!js createRequire(baseUrl).resolve('pkg-b/package.json')", ''].join('\n'));
  const rec = scanProfile('t', base);
  assert.equal(rec.skills.find((s) => s.name === 'skill-b').patchMentioned, true);
});
