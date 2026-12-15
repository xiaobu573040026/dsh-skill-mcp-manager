/**
 * 用假 webServer 起一个真 HTTP server，验证 /pstack-triad/api 的四个新端点。
 *
 * 为什么需要它：宿主只在启动时加载插件代码，改了 api.js 不重启就仍是旧路由（实测 /audit 404）。
 * 这个脚本把 mountApi 挂到自己的 http.createServer 上，能证明「代码是对的」与「宿主没重载」是两件事，
 * 不必靠重启宿主来验证路由逻辑本身。
 *
 * 只读，除了 /drift?snapshot=1 会写一份 baseline.json（那是它本来的职责）。
 */
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountApi, PREFIX } from '../plugin/api.js';

const DSH_HOME = process.env.PSTACK_DSH_HOME || path.join(os.homedir(), '.dsh');
// 必须用 fileURLToPath：中文路径下 .pathname 是 %XX 编码，会指向字面 %E4%BA%BA 目录
const STATE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.pstack-triad');

function fakeWebServer() {
  const routes = new Map();
  return {
    register(spec) {
      routes.set(spec.path, spec.handler);
      return () => routes.delete(spec.path);
    },
    dispatch(req, res) {
      const path = String(req.url || '/').split('?')[0];
      const h = routes.get(path);
      if (!h) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no route ' + path); return; }
      Promise.resolve(h(req, res)).catch((e) => {
        try { res.writeHead(500); res.end(String((e && e.message) || e)); } catch { /* 已写 */ }
      });
    },
    size() { return routes.size; },
  };
}

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: detail == null ? '' : String(detail) }); };

const ws = fakeWebServer();
const handle = mountApi(ws, { version: '0.0.0-verify', dshHome: DSH_HOME, stateDir: STATE_DIR });
const server = http.createServer((req, res) => ws.dispatch(req, res));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = 'http://127.0.0.1:' + port + PREFIX;

const getJson = async (p, headers) => {
  const r = await fetch(base + p, { headers: Object.assign({ accept: 'application/json' }, headers || {}) });
  let body = null;
  try { body = await r.json(); } catch { body = null; }
  return { status: r.status, body };
};

check('路由条数 >= 13', ws.size() >= 13, ws.size() + ' 条');

const audit = await getJson('/audit');
check('/audit 200', audit.status === 200, audit.status);
const a = audit.body || {};
check('/audit ok', a.ok === true);
check('resident.totalTokens > 0', (a.resident && a.resident.totalTokens) > 0, a.resident && a.resident.totalTokens);
check('resident.ruleSection.tokens > 0', (a.resident && a.resident.ruleSection && a.resident.ruleSection.tokens) > 0, a.resident && a.resident.ruleSection && a.resident.ruleSection.tokens);
check('ruleSection.source 是 rendered', a.resident && a.resident.ruleSection && a.resident.ruleSection.source === 'rendered', a.resident && a.resident.ruleSection && a.resident.ruleSection.source);
check('skillCatalog.count === 14', a.resident && a.resident.skillCatalog && a.resident.skillCatalog.count === 14, a.resident && a.resident.skillCatalog && a.resident.skillCatalog.count);
check('onDemand.skillBodies.bytes > 0', (a.onDemand && a.onDemand.skillBodies && a.onDemand.skillBodies.bytes) > 0, a.onDemand && a.onDemand.skillBodies && a.onDemand.skillBodies.bytes);
check('mcp.counted === false（刻意不计）', a.mcp && a.mcp.counted === false);
check('mcp.servers === 2', a.mcp && a.mcp.servers === 2, a.mcp && a.mcp.servers);
check('disk.backupTotal 有 own/foreign 细分', !!(a.disk && a.disk.backupTotal && typeof a.disk.backupTotal.ownFiles === 'number' && typeof a.disk.backupTotal.foreignFiles === 'number'));
check('hotspots 非空', Array.isArray(a.hotspots) && a.hotspots.length > 0, a.hotspots && a.hotspots.length);
check('hotspots 按 tok 降序', (() => { const t = (a.hotspots || []).map((x) => x.tokens); return t.every((v, i) => i === 0 || t[i - 1] >= v); })());
check('findings 是数组', Array.isArray(a.findings), a.findings && a.findings.length);
check('basis 与 caveat 都有', !!a.basis && !!a.caveat);
check('常驻 != 常驻+按需（不合并）', a.resident.totalTokens < a.resident.totalTokens + (a.onDemand && a.onDemand.skillBodies.tokens || 0));

const drift = await getJson('/drift');
check('/drift 200', drift.status === 200, drift.status);
check('/drift 有 verdict', drift.body && typeof drift.body.verdict === 'string', drift.body && drift.body.verdict);
check('/drift hasBaseline 是布尔', drift.body && typeof drift.body.hasBaseline === 'boolean', drift.body && drift.body.hasBaseline);

const prune = await getJson('/prune?keep=10');
check('/prune 200', prune.status === 200, prune.status);
check('/prune 返回 plan 数组', prune.body && Array.isArray(prune.body.plan), prune.body && prune.body.plan && prune.body.plan.length);

const postJson = async (p, body, headers) => {
  const r = await fetch(base + p, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json', accept: 'application/json' }, headers || {}),
    body: JSON.stringify(body),
  });
  let out = null;
  try { out = await r.json(); } catch { out = null; }
  return { status: r.status, body: out };
};

// --- market 路由：只读搜索 / 已装清单 / 计划（计划不得写盘） ---
const mk = await getJson('/market?online=0');
check('/market 200', mk.status === 200, mk.status);
const s0 = (mk.body && mk.body.search) || {};
check('market.search 只靠内置也有 13 条', s0.count === 13, s0.count);
check('market.search.items 带 kind/id/version', !!(s0.items && s0.items[0] && s0.items[0].kind && s0.items[0].id && s0.items[0].version));
check('market.installed 有计数与 items', !!((mk.body && mk.body.installed) || {}).items && typeof mk.body.installed.count === 'number', (mk.body && mk.body.installed && mk.body.installed.count));
const inst0 = (mk.body && mk.body.installed && mk.body.installed.count) || 0;
const mkKind = await getJson('/market?online=0&kind=rule');
check('?kind=rule 只回规则', mkKind.status === 200 && (mkKind.body.search.items || []).every((x) => x.kind === 'rule'), (mkKind.body && mkKind.body.search && mkKind.body.search.count));
const mkQ = await getJson('/market?online=0&q=filesystem');
check('?q=filesystem 命中 mcp/filesystem', mkQ.status === 200 && (mkQ.body.search.items || []).some((x) => x.id === 'filesystem'), (mkQ.body && mkQ.body.search && mkQ.body.search.count));
const ck = await getJson('/market/check?online=0');
check('/market/check 200 且 items 是数组', ck.status === 200 && Array.isArray((ck.body || {}).items), ck.status);

const plan = await postJson('/market/plan', { kind: 'skill', id: 'file-safety', profile: 'desktop' });
check('/market/plan 200', plan.status === 200, plan.status + ' ' + ((plan.body || {}).error || ''));
check('plan.steps >= 2（provider 行 + 文件）', ((plan.body || {}).plan || {}).steps && plan.body.plan.steps.length >= 2, ((plan.body || {}).plan || {}).steps && plan.body.plan.steps.length);
check('plan 无缺失占位', ((plan.body || {}).plan || {}).missing && plan.body.plan.missing.length === 0);
const badPlan = await postJson('/market/plan', { kind: 'mcp', id: 'filesystem' });
check('mcp 缺 allowDir → 400 且列出缺项', badPlan.status === 400 && (badPlan.body.plan.missing || []).some((m) => m.name === 'allowDir'), badPlan.status);

const afterPlan = await getJson('/market?online=0');
check('plan 不写盘：已装数不变', (afterPlan.body.installed.count || 0) === inst0, inst0 + ' -> ' + afterPlan.body.installed.count);
const noCtype = await fetch(base + '/market/plan', { method: 'POST', headers: { accept: 'application/json' }, body: '{}' });
check('缺 content-type 415', noCtype.status === 415, noCtype.status);
const getDo = await fetch(base + '/market/do');
check('GET /market/do → 405', getDo.status === 405, getDo.status);
const badDo = await postJson('/market/do', { action: 'nope' });
check('未知 action → 400', badDo.status === 400, badDo.status + ' ' + ((badDo.body || {}).error || ''));
// --- 多源层：源清单 / 按源过滤 / 按区域过滤（全部不打真实网络） ---
const srcList = await getJson('/market/sources');
check('/market/sources 200', srcList.status === 200, srcList.status);
const sl = (srcList.body || {}).sources || [];
check('源清单 >= 17 条且每条带 region', sl.length >= 17 && sl.every((x) => !!x.region), sl.length);
check('no-api 源被标出（>= 3）', sl.filter((x) => x.noApi).length >= 3, sl.filter((x) => x.noApi).length);
check('gitee 标为需要 GITEE_TOKEN', sl.some((x) => x.id === 'gitee' && x.needsCredential === 'GITEE_TOKEN'));
check('github 只标可选凭据', sl.some((x) => x.id === 'github' && !x.needsCredential && x.optionalCredential === 'GITHUB_TOKEN'));
const mkSrc = await getJson('/market?online=1&source=bundled&q=filesystem');
check('?source=bundled 只打一个源并带逐源状态', mkSrc.status === 200 && ((mkSrc.body.search || {}).sources || []).length === 1 && mkSrc.body.search.sources[0].id === 'bundled', JSON.stringify(((mkSrc.body.search || {}).sources || []).map((x) => x.id)));
const mkCn = await getJson('/market?online=0&region=cn&q=filesystem');
check('?region=cn 只留 cn/local 源', mkCn.status === 200 && ((mkCn.body.search || {}).sources || []).every((x) => x.region === 'local' || x.region === 'cn'), JSON.stringify(((mkCn.body.search || {}).sources || []).map((x) => x.region)));

const cross = await getJson('/audit', { origin: 'http://evil.example.com' });
check('跨源被拒 403', cross.status === 403, cross.status + ' ' + (cross.body && cross.body.error));

const missing = await fetch('http://127.0.0.1:' + port + PREFIX + '/nope');
check('未知路径 404', missing.status === 404, missing.status);

try { handle.dispose(); } catch { /* ignore */ }
await new Promise((r) => server.close(r));

const pass = results.filter((r) => r.ok).length;
for (const r of results) console.log((r.ok ? 'ok   ' : 'FAIL ') + r.name + (r.detail ? '   [' + r.detail + ']' : ''));
console.log('\nSUMMARY ' + pass + '/' + results.length + (pass === results.length ? ' ALL-OK' : ' HAS-FAILURES'));
process.exit(pass === results.length ? 0 : 1);
