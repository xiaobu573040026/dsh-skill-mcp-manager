#!/usr/bin/env node
// verify-cli.mjs —— CLI 层端到端：list 不截断 key、uninstall 认 serverName 别名、装/卸字节往返。
// 起因：官方源条目的 id 含斜杠（io.github.X/y），list 用 pad(…).slice() 截到 34 字符，
// 用户复制到的是残缺 key，uninstall 报「台账里没有 …」——lib 层测试全绿也发现不了。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const NODE = fs.existsSync('C:/Program Files/nodejs/node.exe') ? 'C:/Program Files/nodejs/node.exe' : process.execPath;
const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(PKG, 'bin', 'pstack-triad.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-cli-'));
const PROF = path.join(TMP, 'profiles', 'desktop');
const STATE = path.join(TMP, 'state');
fs.mkdirSync(PROF, { recursive: true });
fs.mkdirSync(STATE, { recursive: true });
const PATCH = path.join(PROF, 'cordis.patch.yml');
fs.writeFileSync(PATCH, '[]\n');
fs.writeFileSync(path.join(PROF, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0' }, null, 2));

const env = {
  ...process.env,
  USERPROFILE: process.env.USERPROFILE || os.homedir(),
  HOME: process.env.HOME || os.homedir(),
  PSTACK_DSH_HOME: TMP,
  PSTACK_STATE_DIR: STATE,
  TEMP: os.tmpdir(),
  TMP: os.tmpdir(),
};

const fails = [];
let pass = 0;
function check(name, cond, got) {
  if (cond) { pass += 1; console.log('  ok   ' + name); }
  else { fails.push(name); console.log('  FAIL ' + name + (got === undefined ? '' : '  ← ' + JSON.stringify(got))); }
}
function cli(args) {
  try {
    const out = execFileSync(NODE, [BIN, ...args], { cwd: PKG, env, stdio: 'pipe', timeout: 120000 }).toString();
    return { code: 0, out, err: '' };
  } catch (e) {
    return { code: e.status == null ? -1 : e.status, out: String(e.stdout || ''), err: String(e.stderr || '') };
  }
}

try {
  console.log('\n[1] 内置清单离线可搜');
  const s1 = cli(['market', 'search', '--offline']);
  check('search --offline 退出码 0', s1.code === 0, s1.err.slice(0, 120));
  check('列出 13 条内置条目', /13 条/.test(s1.out), s1.out.split('\n')[0]);

  console.log('\n[2] list 不截断长 key（id 含斜杠）');
  const LONG = 'mcp:io.github.Digital-Defiance/mcp-filesystem';
  const ledger = {
    version: 1,
    updatedAt: new Date().toISOString(),
    history: [],
    items: [{
      key: LONG, kind: 'mcp', id: 'io.github.Digital-Defiance/mcp-filesystem',
      title: 'x', version: '0.1.0', source: 'official', profile: 'desktop',
      installedAt: new Date().toISOString(),
      spec: { serverName: 'io.github.Digital-Defiance-mcp-filesystem', command: 'npx.cmd', args: ['-y', 'pkg@0.1.0'], envNames: [], vars: {} },
      steps: [], providerRowCreated: false,
    }],
  };
  fs.writeFileSync(path.join(STATE, 'installed.json'), JSON.stringify(ledger, null, 2));
  const s2 = cli(['market', 'list']);
  check('list 退出码 0', s2.code === 0, s2.err.slice(0, 120));
  check('长于列宽的 key 完整出现（未被 slice 截断）', s2.out.includes(LONG), s2.out.split('\n').slice(1, 3).join(' / '));

  console.log('\n[3] uninstall 认 serverName 别名（块按 install 的真实格式手写）');
  const CANON = 'mcp:io.github.Digital-Defiance/mcp-filesystem';
  const SNAME = 'io.github.Digital-Defiance-mcp-filesystem';
  const block = [
    '# >>> pstack-triad-mcp: ' + SNAME + ' >>>',
    '# tail-nl: 1',
    '# added: ' + new Date().toISOString(),
    '- insert:',
    '    - id: pstack-triad-mcp-' + SNAME,
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: ' + SNAME,
    '        transport: stdio',
    '        command: "npx.cmd"',
    '        args: ["-y", "@ai-capabilities-suite/mcp-filesystem@0.1.0"]',
    '# <<< pstack-triad-mcp: ' + SNAME + ' <<<',
  ].join('\n');
  fs.writeFileSync(PATCH, '[]\n\n' + block + '\n');
  const s3 = cli(['market', 'uninstall', SNAME, '--yes']);
  check('list 打印的是完整 key', s2.out.includes(CANON));
  check('别名被解析到正确条目', s3.out.includes('将卸载 ' + CANON), s3.out.split('\n')[0]);
  check('别名卸载退出码 0', s3.code === 0, (s3.err || s3.out).slice(0, 160));
  check('台账已清空', JSON.parse(fs.readFileSync(path.join(STATE, 'installed.json'), 'utf8')).items.length === 0);
  check('块被摘掉、patch 回到 []\\n', fs.readFileSync(PATCH, 'utf8') === '[]\n', JSON.stringify(fs.readFileSync(PATCH, 'utf8')).slice(0, 120));

  console.log('\n[4] 装 / 卸 patch 字节往返');
  const before = fs.readFileSync(PATCH, 'utf8');
  const s4 = cli(['market', 'install', 'mcp/filesystem', '--var', 'allowDir=C:/proj', '--yes']);
  check('install 退出码 0', s4.code === 0, (s4.err || s4.out).slice(0, 160));
  const mid = fs.readFileSync(PATCH, 'utf8');
  check('patch 出现 pstack-triad-mcp 块', mid.includes('# >>> pstack-triad-mcp: filesystem >>>'));
  check('args 里带上 npx -y 与包版本', /args: \["-y", "@modelcontextprotocol\/server-filesystem@/.test(mid), mid.slice(-300));
  const s5 = cli(['market', 'uninstall', 'mcp:filesystem', '--yes']);
  check('uninstall 退出码 0', s5.code === 0, (s5.err || s5.out).slice(0, 160));
  check('patch 与安装前逐字节相同', fs.readFileSync(PATCH, 'utf8') === before, JSON.stringify(fs.readFileSync(PATCH, 'utf8')));

  console.log('\n[5] 缺必填参数时不许落盘');
  const s6 = cli(['market', 'install', 'mcp/github', '--yes']);
  check('缺 GITHUB_PERSONAL_ACCESS_TOKEN 时退出码非 0', s6.code !== 0, s6.code);
  check('patch 未被写脏', fs.readFileSync(PATCH, 'utf8') === before);
  console.log('\n[6] market sources：清单不打网络，probe 才真打');
  const s7 = cli(['market', 'sources']);
  check('sources 退出码 0', s7.code === 0, s7.err.slice(0, 160));
  check('sources 列出 17 个源（含 bundled/custom）', /17/.test(s7.out) || s7.out.split('\n').filter((x) => x.trim()).length >= 17, s7.out.split('\n').length + ' 行');
  check('sources 标出无公开接口的国内源', /no-api|无公开/.test(s7.out), s7.out.slice(0, 200));
  const s8 = cli(['market', 'sources', '--json']);
  const srcJson = JSON.parse(s8.out);
  check('sources --json 可解析且条数一致（字段名与 API 一致，都是 sources）', Array.isArray(srcJson.sources) && srcJson.sources.length === 17, 'len=' + (srcJson.sources || []).length);
  check('sources --json 每个源带 region', srcJson.sources.every((x) => typeof x.region === 'string'));

  console.log('\n[7] info 认 @scope/pkg 与 owner/repo（splitRef 曾把这两个都判非法）');
  // 用 --offline 走内置清单：回归不能依赖网络（@scope/pkg 与 owner/repo 的联网解析由 verify-sources 覆盖）。
  const s9 = cli(['market', 'info', 'mcp/filesystem', '--offline']);
  check('mcp/id 形式退出码 0', s9.code === 0, (s9.out + s9.err).slice(0, 200));
  check('内置条目给出 pkg', /pkg\s+@modelcontextprotocol\/server-filesystem/.test(s9.out), s9.out.split('\n').slice(0, 3).join(' | '));
  const s9b = cli(['market', 'info', 'filesystem', '--offline']);
  check('单名默认按 mcp 解析且不报用法错', s9b.code === 0 && !/用法/.test(s9.out), s9b.out.split('\n')[0]);
  const s9c = cli(['market', 'info', '@j0hanz/filesystem-mcp', '--offline']);
  check('@scope/pkg 不再被判成非法引用（报的是查不到，不是用法错）', !/用法/.test(s9c.out) && /没有/.test(s9c.err || s9c.out), (s9c.err || s9c.out).slice(0, 160));
  const s9d = cli(['market', 'info', 'owner/repo-nope-xyz', '--offline']);
  check('owner/repo 不再被判成非法引用', !/用法/.test(s9d.out) && /没有/.test(s9d.err || s9d.out), (s9d.err || s9d.out).slice(0, 160));
  const s11 = cli(['market', 'search', 'filesystem', '--offline', '--region', 'cn']);
  check('--region cn 离线也能跑', s11.code === 0, s11.err.slice(0, 160));
  const s12 = cli(['market', 'search', 'filesystem', '--offline', '--source', 'bundled']);
  check('--source bundled 只回内置', /13 条|源：bundled/.test(s12.out) && !/official/.test(s12.out.split('\n')[0]), s12.out.split('\n').slice(0, 2).join(' | '));
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}

console.log('\n' + (fails.length ? 'SUMMARY FAIL ' + fails.length + ' / pass ' + pass : 'SUMMARY ALL-OK ' + pass + ' 项'));
process.exitCode = fails.length ? 1 : 0;
