/** 回归测试：declChecks 必须在真实违规样本上真的报错，不能只会输出 ok。 */
import assert from 'node:assert';
import { parsePatch, declChecks } from '../lib/inventory.mjs';

const S = (text) => parsePatch(text);
const mk = (profile, text, plugins = []) => ({ profile, entries: S(text), plugins });
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('PASS ' + name); } catch (e) { fail++; console.log('FAIL ' + name + ' :: ' + e.message); } };

// 1 同 name 无 providerName -> collision(异常)
t('same-name-no-provider = collision', () => {
  const d = declChecks([mk('p1', ['- insert:', '    - id: a', "      name: 'X'", '      config:', '        foo: 1', '- insert:', '    - id: b', "      name: 'X'", '      config:', '        foo: 2'].join('\n'))]);
  const c = d.filter((x) => x.kind === 'loader-multi-instance-collision');
  assert.equal(c.length, 1, 'collision 应 1 条，实际 ' + JSON.stringify(d));
  assert.equal(c[0].severity, 'error');
});

// 2 同 name 不同 providerName -> multi-instance(正常)
t('same-name-diff-provider = benign', () => {
  const d = declChecks([mk('p1', ['- insert:', '    - id: a', "      name: 'X'", '      config:', '        providerName: pa', '        bundledSkillDir: ../a/skills', '- insert:', '    - id: b', "      name: 'X'", '      config:', '        providerName: pb', '        bundledSkillDir: ../b/skills'].join('\n'))]);
  assert.equal(d.filter((x) => x.kind === 'loader-multi-instance-collision').length, 0, '不应报 collision: ' + JSON.stringify(d));
  assert.equal(d.filter((x) => x.kind === 'loader-multi-instance').length, 1);
});

// 3 同 name 同 providerName -> collision（同一 provider 被两处定义）
t('same-name-same-provider = collision', () => {
  const d = declChecks([mk('p1', ['- insert:', '    - id: a', "      name: 'X'", '      config:', '        providerName: dup', '        bundledSkillDir: ../a/skills', '- insert:', '    - id: b', "      name: 'X'", '      config:', '        providerName: dup', '        bundledSkillDir: ../b/skills'].join('\n'))]);
  assert.equal(d.filter((x) => x.kind === 'loader-multi-instance-collision').length, 1);
});

// 4 跨 profile 同名不报（交给 loader-id-cross-profile，避免重复）
t('cross-profile-same-name = silent', () => {
  const line = ['- insert:', '    - id: a', "      name: 'X'", '      config:', '        foo: 1'].join('\n');
  const d = declChecks([mk('p1', line), mk('p2', ['- insert:', '    - id: a', "      name: 'X'", '      config:', '        foo: 1'].join('\n'))]);
  assert.equal(d.length, 0, '跨 profile 不应产生 decl 条目: ' + JSON.stringify(d));
});

// 5 bundle.patch 指向不存在文件 -> warn
t('missing-bundle-patch = warn', () => {
  const d = declChecks([mk('p1', '', [{ pkg: 'pl', dir: 'C:/nonexistent-dir-xyz', dsh: { bundlePatch: './cordis.patch.yml', bundlePatchExists: false } }])]);
  const m = d.filter((x) => x.kind === 'bundle-patch-missing');
  assert.equal(m.length, 1);
  assert.equal(m[0].severity, 'warn');
});

// 6 bundle.patch 存在 -> 不报
t('present-bundle-patch = silent', () => {
  const d = declChecks([mk('p1', '', [{ pkg: 'pl', dir: 'C:/x', dsh: { bundlePatch: './cordis.patch.yml', bundlePatchExists: true } }])]);
  assert.equal(d.filter((x) => x.kind === 'bundle-patch-missing').length, 0);
});

// 7 listedByDefault=false -> info
t('listedByDefault-false = info', () => {
  const d = declChecks([mk('p1', '', [{ pkg: 'pl', dir: 'C:/x', dsh: { listedByDefault: false } }])]);
  assert.equal(d.filter((x) => x.kind === 'bundle-not-default').length, 1);
});

// 8 mcp 行同名不参与 loader 检查
t('mcp-rows-ignored', () => {
  const d = declChecks([mk('p1', ['- insert:', '    - id: a', "      name: 'm'", '      config:', '        serverName: s1', '- insert:', '    - id: b', "      name: 'm'", '      config:', '        serverName: s2'].join('\n'))]);
  assert.equal(d.length, 0, 'mcp 行不应进 loader 检查: ' + JSON.stringify(d));
});

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exitCode = fail ? 1 : 0;
