/**
 * 重启 DSH 之后的自查：确认宿主真的加载了新版插件（而不只是「代码写好了」）。
 *
 * 为什么要单独一条命令：插件代码只在宿主启动时加载，改完 api.js 不重启就是 404。
 * 光看文件、看测试都不算「生效」——唯一证据是运行中的宿主自己回话。
 *
 * 用法：node tools/verify-after-restart.mjs [--port 64425] [--expect-version 0.5.0]
 * 退出码：0 = 全部生效；1 = 有端点没加载（多半是没重启）；2 = 连不上宿主。
 */
import { ALL_HOST_SKILLS } from '../lib/inventory.mjs';

const argOf = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const PORT = Number(argOf('--port', '64425'));
const EXPECT_VERSION = argOf('--expect-version', '0.5.0');
const BASE = 'http://127.0.0.1:' + PORT + '/pstack-triad/api';

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) });

async function get(p) {
  const r = await fetch(BASE + p, { headers: { accept: 'application/json' } });
  let body = null;
  try { body = await r.json(); } catch { body = null; }
  return { status: r.status, body };
}

let reachable = true;
try { await fetch(BASE + '/state'); } catch { reachable = false; }

if (!reachable) {
  console.log('连不上 http://127.0.0.1:' + PORT + ' —— 宿主没在跑，或者端口变了。');
  console.log('查端口：Get-NetTCPConnection -State Listen | Where-Object LocalPort -gt 1024 | Select LocalPort,OwningProcess');
  process.exitCode = 2;
}

if (reachable) {
const state = await get('/state');
check('/state 200', state.status === 200, state.status);
check('version 已加载', !EXPECT_VERSION || (state.body && state.body.version === EXPECT_VERSION),
  state.body && state.body.version ? 'v' + state.body.version + (EXPECT_VERSION ? '（期望 ' + EXPECT_VERSION + '）' : '') : '无 version');
const sbody = state.body || {};
const sk = Array.isArray(sbody.skills) ? sbody.skills : [];
check('skills 带 origin/icon/category', sk.length > 0 && sk.every((x) => (x.origin === 'builtin' || x.origin === 'third-party') && !!x.icon && !!x.category), sk.length + ' 条');
check('内置技能有描述（0.5.0 新字段）', sk.some((x) => x.origin === 'builtin' && typeof x.description === 'string' && x.description.length > 0) && sk.some((x) => x.source && String(x.source).startsWith('host-')), sk.filter((x) => x.origin === 'builtin').length + ' 个内置');
check('rules.items 带全文 text', !!(sbody.rules && Array.isArray(sbody.rules.items) && sbody.rules.items.length > 0 && sbody.rules.items.every((x) => typeof x.text === 'string')), (sbody.rules && sbody.rules.items || []).length + ' 条规则');
check('installed 是数组（市场台账）', Array.isArray(sbody.installed), Array.isArray(sbody.installed) ? sbody.installed.length + ' 项' : typeof sbody.installed);
check('mcp 带 origin/icon/category', Array.isArray(sbody.mcp) && sbody.mcp.every((x) => (x.origin === 'builtin' || x.origin === 'third-party') && !!x.icon && !!x.category), (sbody.mcp || []).length + ' 个 MCP');

const audit = await get('/audit');
check('/audit 200（这是新端点，404 = 宿主没重启）', audit.status === 200, audit.status);
if (audit.status === 200) {
  const a = audit.body || {};
  check('audit.resident.totalTokens 有值', (a.resident && a.resident.totalTokens) > 0, a.resident && a.resident.totalTokens);
  check('audit.onDemand 存在且未并入常驻', !!(a.onDemand && a.onDemand.skillBodies));
  check('audit.mcp.counted === false', a.mcp && a.mcp.counted === false);
  // 这条同时验证「口径修复」是否加载：期望值是对照表的全部宿主条目（bundle 2 + 四条 host-default-root）。
  // 2026-12-12 曾把期望写死成「只数 host-bundle 那 2 条」，实现扩到 6 之后探针自己报 FAIL —— 期望值也必须来自同一处定义。
  check('audit.resident.hostBundle.count === 宿主自带 skill 数',
    a.resident && a.resident.hostBundle && a.resident.hostBundle.count === ALL_HOST_SKILLS.length,
    a.resident && a.resident.hostBundle ? a.resident.hostBundle.count + ' / 期望 ' + ALL_HOST_SKILLS.length : '无字段');
}

const drift = await get('/drift');
check('/drift 200', drift.status === 200, drift.status);
check('/drift 有 verdict', drift.body && typeof drift.body.verdict === 'string', drift.body && drift.body.verdict);

const src = await get('/market/sources');
check('/market/sources 200（多源清单）', src.status === 200, src.status);
if (src.status === 200) {
  const b = src.body || {};
  check('sources.count === 17', b.count === 17, b.count);
  check('每个源带 region 与 status', (b.sources || []).every((x) => typeof x.region === 'string' && typeof x.status === 'string'));
  check('至少一个源标 no-api（国内无公开接口）', (b.sources || []).some((x) => x.status === 'no-api'));
}

const prune = await get('/prune?keep=10');
check('/prune 200', prune.status === 200, prune.status);
check('/prune 只规划 own', prune.body && Array.isArray(prune.body.plan), prune.body && prune.body.plan && prune.body.plan.length + ' 个 profile');

const pass = results.filter((r) => r.ok).length;
for (const r of results) console.log((r.ok ? 'ok   ' : 'FAIL ') + r.name + (r.detail ? '   [' + r.detail + ']' : ''));
console.log('');
if (pass === results.length) {
  console.log('SUMMARY ' + pass + '/' + results.length + ' ALL-OK —— 宿主已加载新版，成本页与新命令都生效了。');
  process.exitCode = 0;
} else {
  console.log('SUMMARY ' + pass + '/' + results.length + ' —— 有端点没加载。最常见原因：宿主没重启（插件代码只在启动时读一次）。');
  console.log('重启后重跑这一条即可。');
  process.exitCode = 1;
}
}
