/** tools/verify-market.mjs — 市场层的端到端验证（假 DSH home，不碰真实 profile）
 *
 * 为什么要假 home：市场功能就是往 profile 写 patch、往 profile/node_modules 写文件。
 * 在真 profile 上跑测试 = 每次都改用户的运行环境。所以把 PSTACK_DSH_HOME 指到临时目录，
 * common.mjs 的 DSH 会跟着变，其余逻辑全是真代码路径。
 *
 * 唯一的例外：rules.json 的路径是 PKG_DIR/.pstack-triad/rules.json（跟着包走，不受 DSH_HOME 影响），
 * 所以规则那一组测试前后会把原文件备份并还原（try/finally）。
 *
 * 用法：node tools/verify-market.mjs [--verbose]
 * 退出码：0 全过 / 1 有失败
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.dirname(HERE);
const VERBOSE = process.argv.includes('--verbose');

const fails = [];
let pass = 0;
function check(name, cond, got) {
  if (cond) { pass++; if (VERBOSE) console.log('  ok   ' + name); }
  else { fails.push({ name, got }); console.log('  FAIL ' + name + (got === undefined ? '' : '  ← ' + JSON.stringify(got))); }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-mkt-'));
const HOME = path.join(TMP, '.dsh');
const PROF = path.join(HOME, 'profiles', 'desktop');
fs.mkdirSync(PROF, { recursive: true });
fs.writeFileSync(path.join(PROF, 'package.json'), JSON.stringify({ name: 'fake-profile', version: '0.0.0' }, null, 1));
const PATCH = path.join(PROF, 'cordis.patch.yml');
fs.writeFileSync(PATCH, '[]\n');

process.env.PSTACK_DSH_HOME = HOME;

const mod = (rel) => import(pathToFileURL(path.join(PKG, rel)).href);
// Windows：await import('C:\\...') 必须转成 file:// URL，否则 ERR_UNSUPPORTED_ESM_URL_SCHEME
const R = await mod('lib/registry.mjs');
const M = await mod('lib/market.mjs');
const { parsePatch } = await mod('lib/inventory.mjs');

// 台账必须隔离在临时目录：原来指 PKG/.pstack-triad，测试会把垃圾条目写进真实台账
const STATE = path.join(TMP, 'state');
// rules.json 的路径跟着包走（lib/rules-plugin.mjs 的 RULES_FILE = PKG_DIR/.pstack-triad/rules.json），
// 不受 PSTACK_DSH_HOME 影响，所以它不跟 STATE 一起隔离，只能备份-还原。
const RULES = path.join(PKG, '.pstack-triad', 'rules.json');
const rulesBackup = fs.existsSync(RULES) ? fs.readFileSync(RULES, 'utf8') : null;

const bun = R.loadBundled();
const find = (kind, id) => bun.items.find((x) => x.kind === kind && x.id === id);

try {
  console.log('\n[1] 内置清单与归一化');
  check('loadBundled ok', bun.ok === true, bun.error);
  check('内置条目 ≥ 13', bun.items.length >= 13, bun.items.length);
  check('三种 kind 都有', R.KINDS.every((k) => bun.items.some((x) => x.kind === k)));
  check('filesystem 需要 allowDir', R.placeholdersOf(find('mcp', 'filesystem').args).includes('allowDir'));
  const norm = R.normalizeOfficial({ servers: [{ server: { name: 'io.test/stdio-srv', version: '1.0.0', packages: [{ registryType: 'npm', identifier: 'test-pkg', version: '1.0.0', transport: { type: 'stdio' }, packageArguments: [{ name: 'dir', isRequired: true, type: 'named', description: '目录' }] }] } }, { server: { name: 'io.test/remote-srv', remotes: [{ type: 'sse', url: 'https://x/y' }] } }] });
  check('官方：stdio 条目可装', norm[0].installable === true && norm[0].pkg === 'test-pkg');
  check('官方：必填参数被抓出', norm[0].requires.length === 1 && norm[0].requires[0].name === 'dir');
  check('官方：纯 remote 条目不可装且给原因', norm[1].installable === false && /remote/.test(norm[1].blockReason || ''));

  console.log('\n[2] planInstall：预览与缺参');
  const p1 = M.planInstall(find('mcp', 'filesystem'), { vars: { allowDir: 'C:/data' } });
  check('有参 → plan ok', p1.ok === true, p1.error);
  check('预览含 serverName', (p1.preview || '').includes('serverName: filesystem'));
  check('预览含真实目录', (p1.preview || '').includes('C:/data'));
  check('args 是 argv 数组而非字符串', Array.isArray(p1.args) && p1.args[1] === '@modelcontextprotocol/server-filesystem@2.4.2', p1.args);
  const p2 = M.planInstall(find('mcp', 'filesystem'), {});
  check('无参 → plan 拒绝', p2.ok === false && /allowDir/.test(p2.error || ''), p2.error);
  check('缺参时列出 missing', (p2.missing || []).some((m) => m.name === 'allowDir'));
  const p3 = M.planInstall(find('mcp', 'github'), {});
  check('env 类必填也拦住', p3.ok === false && (p3.missing || []).some((m) => m.type === 'env'), p3.missing);
  const pRule = M.planInstall(find('rule', 'reasoning-zh'), {});
  check('规则 plan 带全文预览', pRule.ok === true && (pRule.preview || '').includes('思考语言'));
  check('规则 plan 警告会进系统提示词', (pRule.warnings || []).some((w) => /系统提示词/.test(w)));

  console.log('\n[3] install / 重复 / force');
  const i1 = M.install(find('mcp', 'filesystem'), { vars: { allowDir: 'C:/data' }, stateDir: STATE });
  check('install mcp ok', i1.ok === true, i1.error || i1.rolledBack);
  const patch1 = fs.readFileSync(PATCH, 'utf8');
  check('patch 里出现块', parsePatch(patch1).some((e) => e.kind === 'mcp' && e.config && e.config.serverName === 'filesystem'));
  check('台账写了 1 条', i1.count === 1, i1.count);
  const i2 = M.install(find('mcp', 'filesystem'), { vars: { allowDir: 'C:/data' }, stateDir: STATE });
  check('重复 install 被拒（不覆盖）', i2.ok === false && /台账/.test(i2.error || ''), i2.error);
  const i3 = M.install(find('mcp', 'filesystem'), { vars: { allowDir: 'C:/other' }, stateDir: STATE, force: true });
  check('force 重装 ok', i3.ok === true, i3.error);
  const patch3 = fs.readFileSync(PATCH, 'utf8');
  check('force 后只有一个块（没有重复堆积）', (patch3.match(/serverName: filesystem/g) || []).length === 1, (patch3.match(/serverName: filesystem/g) || []).length);

  console.log('\n[4] 冲突检测');
  fs.writeFileSync(path.join(PROF, 'cordis.patch.yml'), patch3 + '\n- insert:\n    - id: someone-elses-mcp\n      name: \'@deepseek-ai/dsh-mcp-client\'\n      config:\n        serverName: memory\n        transport: stdio\n        command: node\n');
  const p4 = M.planInstall(find('mcp', 'memory'), {});
  check('同名 serverName 冲突被挡', p4.ok === false && /冲突/.test(p4.error || ''), p4.error);
  fs.writeFileSync(path.join(PROF, 'cordis.patch.yml'), patch3);

  console.log('\n[5] listInstalled 与实况核对（ghost）');
  const l1 = M.listInstalled({ stateDir: STATE });
  check('台账 1 条且 healthy', l1.count === 1 && l1.healthy === 1 && l1.ghost === 0, l1);
  const broken = patch3.replace(/serverName: filesystem/, 'serverName: renamed-by-hand');
  fs.writeFileSync(path.join(PROF, 'cordis.patch.yml'), broken);
  const l2 = M.listInstalled({ stateDir: STATE });
  check('手工改名 → 标记 ghost', l2.ghost === 1 && l2.items[0].state.state === 'missing', l2.items[0].state);
  fs.writeFileSync(path.join(PROF, 'cordis.patch.yml'), patch3);

  console.log('\n[6] uninstall mcp');
  const u1 = M.uninstall('mcp:filesystem', { stateDir: STATE });
  check('uninstall ok', u1.ok === true, u1.error);
  check('patch 里块已消失', !/serverName: filesystem/.test(fs.readFileSync(PATCH, 'utf8')));
  check('台账清空', M.listInstalled({ stateDir: STATE }).count === 0);
  const u2 = M.uninstall('mcp:filesystem', { stateDir: STATE });
  check('重复 uninstall 报错但不崩', u2.ok === false);

  console.log('\n[6b] mcp add→remove 字节往返');
  const before6b = fs.readFileSync(PATCH, 'utf8');
  const rt = M.install(find('mcp', 'memory'), { stateDir: STATE });
  check('往返：先装内存 server', rt.ok === true, rt.error);
  const rt2 = M.uninstall('mcp:memory', { stateDir: STATE });
  check('往返：卸载成功', rt2.ok === true, rt2.error);
  check('往返：patch 回到安装前的字节', fs.readFileSync(PATCH, 'utf8') === before6b, 'diff');

  console.log('\n[7] skill：装 → 实况 → 卸（含 provider 行自清）');
  const sEntry = find('skill', 'commit-message');
  const s1 = M.install(sEntry, { stateDir: STATE });
  check('install skill ok', s1.ok === true, s1.error || s1.rolledBack);
  const sdir = path.join(PROF, 'node_modules', 'pstack-market-skills', 'skills', 'commit-message');
  check('SKILL.md 落盘', fs.existsSync(path.join(sdir, 'SKILL.md')));
  check('包根 package.json 建了', fs.existsSync(path.join(PROF, 'node_modules', 'pstack-market-skills', 'package.json')));
  check('patch 加了 provider 行', parsePatch(fs.readFileSync(PATCH, 'utf8')).some((e) => e.kind === 'skill-root' && e.config && e.config.providerName === 'pstack-market'));
  const l3 = M.listInstalled({ stateDir: STATE });
  check('skill 状态 ok', l3.items[0].state.state === 'ok', l3.items[0].state);
  const s2 = M.install(find('skill', 'file-safety'), { stateDir: STATE });
  check('第二个 skill 共用 provider 行（不重复加）', s2.ok === true && (fs.readFileSync(PATCH, 'utf8').match(/providerName: pstack-market/g) || []).length === 1, s2.error);
  const s3 = M.uninstall('skill:commit-message', { stateDir: STATE });
  check('卸一个 skill：目录删、provider 行还在', s3.ok === true && !fs.existsSync(sdir) && /providerName: pstack-market/.test(fs.readFileSync(PATCH, 'utf8')), s3);
  const s4 = M.uninstall('skill:file-safety', { stateDir: STATE });
  check('卸最后一个 skill：provider 行一并移除', s4.ok === true && !/providerName: pstack-market/.test(fs.readFileSync(PATCH, 'utf8')), s4);
  check('provider 行移除后 patch 仍可解析', Array.isArray(parsePatch(fs.readFileSync(PATCH, 'utf8'))));

  console.log('\n[8] 越界路径拒绝');
  const evil = { kind: 'skill', id: 'evil', files: [{ path: 'SKILL.md', content: 'x' }, { path: '../../escape.md', content: 'x' }] };
  const pe = M.planInstall(evil, {});
  check('文件路径含 .. → 拒绝', pe.ok === false && /越界/.test(pe.error || ''), pe.error);
  const evil2 = { kind: 'skill', id: '../evil', files: [{ path: 'SKILL.md', content: 'x' }] };
  let threw = false;
  try { M.install(evil2, { stateDir: STATE }); } catch (e) { threw = true; }
  check('id 含 .. → 根本不进文件系统', threw === true || M.listInstalled({ stateDir: STATE }).count === 0);

  console.log('\n[9] rule：装 → 核对 → 卸');
  const r1 = M.install(find('rule', 'reasoning-zh'), { stateDir: STATE });
  check('install rule ok', r1.ok === true, r1.error || r1.rolledBack);
  check('rules.json 里有它', (JSON.parse(fs.readFileSync(RULES, 'utf8')).rules || []).some((r) => r.id === 'market-reasoning-zh'));
  const l4 = M.listInstalled({ stateDir: STATE });
  check('rule 状态 ok', l4.items[0].state.state === 'ok', l4.items[0].state);
  const r2 = M.uninstall('rule:reasoning-zh', { stateDir: STATE });
  check('uninstall rule ok', r2.ok === true, r2.error);
  check('rules.json 已移除', !(JSON.parse(fs.readFileSync(RULES, 'utf8')).rules || []).some((r) => r.id === 'market-reasoning-zh'));

  console.log('\n[10] 更新与版本比较');
  check('compareVer 1.2.3 > 1.2.0', M.compareVer('1.2.3', '1.2.0') === 1);
  check('compareVer 相等', M.compareVer('2.4.2', '2.4.2') === 0);
  check('compareVer 无法比较返回 0（不误报）', M.compareVer('abc', '1.0.0') === 0);
  const cu = await M.checkUpdates({ stateDir: STATE, online: false });
  check('checkUpdates 在空台账上不炸', cu.ok === true && cu.checked === 0, cu);
  const i5 = M.install(find('skill', 'diff-review'), { stateDir: STATE });
  check('装一个用于 update 的条目', i5.ok === true, i5.error);
  const up = await M.update('skill:diff-review', { stateDir: STATE, online: false });
  check('update 走卸载+重装', up.ok === true, up.error);
  check('update 后台账仍 1 条', M.listInstalled({ stateDir: STATE }).count === 1);
  M.uninstall('skill:diff-review', { stateDir: STATE });

  console.log('\n[11] 真实 profile 只读预览（不写盘）');
  delete process.env.PSTACK_DSH_HOME;
  const real = path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
  if (fs.existsSync(real)) {
    const before = fs.readFileSync(path.join(real, 'cordis.patch.yml'), 'utf8');
    const pr = M.planInstall(find('mcp', 'memory'), {});
    const after = fs.readFileSync(path.join(real, 'cordis.patch.yml'), 'utf8');
    check('真 profile 上 planInstall 可用', pr.ok === true, pr.error);
    check('真 profile 的 patch 一个字节都没动', before === after);
    const rl = M.listInstalled({ profile: 'desktop' });
    check('真 profile 台账为空（还没装过）', rl.count === 0, rl.count);
  } else {
    console.log('  skip 真 profile 不存在');
  }
} finally {
  if (rulesBackup != null) fs.writeFileSync(RULES, rulesBackup, 'utf8');
  else { try { fs.unlinkSync(RULES); } catch {} }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}

console.log('\n' + (fails.length ? 'SUMMARY FAIL ' + fails.length + ' / pass ' + pass : 'SUMMARY ALL-OK ' + pass + ' 项'));
process.exitCode = fails.length ? 1 : 0;
