/**
 * verify-live.mjs — 起一个真实 HTTP 服务，用假 ctx 加载宿主插件，跑通 4 个端点 + 写动作。
 * 为什么不用"读一遍源码觉得对"：宿主的 webServer.register / systemPrompt.section 都是运行时契约，
 * 只有真调用一次才知道签名对不对。全程在临时 dsh home 里跑（PSTACK_DSH_HOME），不碰真实 profile。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TMP = path.join(os.tmpdir(), 'pstack-triad-verify-' + Date.now());
const DSH = path.join(TMP, 'dsh');
const PROFILE = path.join(DSH, 'profiles', 'desktop');
const STATE = path.join(PKG, '.pstack-triad'); // 与生产一致：patch 的 stateDir == 包内 .pstack-triad
process.env.PSTACK_DSH_HOME = DSH;
fs.mkdirSync(PROFILE, { recursive: true });
fs.mkdirSync(STATE, { recursive: true });
const RULES_BACKUP = fs.existsSync(path.join(STATE, 'rules.json')) ? fs.readFileSync(path.join(STATE, 'rules.json'), 'utf8') : null;
fs.writeFileSync(path.join(PROFILE, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', private: true, dependencies: { 'pstack-triad': 'link:./' } }, null, 2) + '\n');
fs.writeFileSync(path.join(PROFILE, 'cordis.patch.yml'), [
  '# verify fixture',
  '- insert:',
  '    - id: demo-plugin-a',
  '      name: demo-a',
  '    - id: demo-plugin-b',
  '      name: demo-b',
  '    - id: pstack-triad-mcp-demo',
  '      name: demo-mcp-row',
  '      config:',
  '        serverName: demo',
  '        transport: stdio',
  '        command: node',
  '        args: ["demo.mjs"]',
  '',
].join('\n'), 'utf8');

const routes = new Map();
const webServer = { register({ kind, path: p, handler }) { routes.set(p, { kind, handler }); return () => routes.delete(p); } };
const sections = [];
const disposers = [];
const ctx = {
  inject(deps, fn) {
    const ok = Array.isArray(deps) ? deps : [deps];
    if (ok.includes('webServer')) fn({ webServer });
    if (ok.includes('systemPrompt')) fn({ systemPrompt: { section(a) { sections.push(a); return () => {}; } } });
    return () => {};
  },
  effect(fn, label) { disposers.push({ fn, label }); },
};

const plugin = await import(pathToFileURL(path.join(PKG, 'plugin', 'index.js')).href);
plugin.apply(ctx, { dshHome: DSH, stateDir: STATE, rulesFile: path.join(STATE, 'rules.json') });

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const r = routes.get(u.pathname);
  if (!r) { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'no route ' + u.pathname })); return; }
  r.handler(req, res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

const out = { routes: [...routes.keys()].sort(), checks: [], sections: sections.length };
const get = async (p, init) => {
  const r = await fetch(base + p, init);
  const j = await r.json().catch(() => ({}));
  return { status: r.status, json: j };
};
let r1 = await get('/pstack-triad/api/state');
out.checks.push({ name: 'GET /state', status: r1.status, ok: r1.json.ok === true, stats: r1.json.stats, version: r1.json.version });
let r2 = await get('/pstack-triad/api/events?limit=5');
out.checks.push({ name: 'GET /events', status: r2.status, events: (r2.json.events || []).length });
let r3 = await get('/pstack-triad/api/backups?profile=desktop');
out.checks.push({ name: 'GET /backups', status: r3.status, ok: r3.json.ok === true, files: (r3.json.files || []).length });
let r4 = await get('/pstack-triad/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'backup.list', profile: 'desktop' }) });
out.checks.push({ name: 'POST /action backup.list', status: r4.status, ok: r4.json.ok === true });
let r5 = await get('/pstack-triad/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'rule.add', profile: 'desktop', title: 'verify 规则', text: '这是 verify-live 写入的一条测试规则，用来证明写链路真的落到 rules.json。' }) });
out.checks.push({ name: 'POST /action rule.add', status: r5.status, ok: r5.json.ok === true, action: r5.json.action, error: r5.json.error || null });
const rulesFile = path.join(STATE, 'rules.json');
out.rulesOnDisk = fs.existsSync(rulesFile) ? JSON.parse(fs.readFileSync(rulesFile, 'utf8')) : null;
let r6 = await get('/pstack-triad/api/state');
out.checks.push({ name: 'GET /state after add', status: r6.status, rulesCount: r6.json.rules ? r6.json.rules.items.length : -1, renderedBytes: r6.json.rules ? r6.json.rules.renderedBytes : -1 });
let r7 = await get('/pstack-triad/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'rule.remove', profile: 'desktop', id: (out.rulesOnDisk && out.rulesOnDisk.rules && out.rulesOnDisk.rules[0] && out.rulesOnDisk.rules[0].id) || 'r1' }) });
out.checks.push({ name: 'POST /action rule.remove', status: r7.status, ok: r7.json.ok === true, error: r7.json.error || null });
let r8 = await get('/pstack-triad/api/action', { method: 'GET' });
out.checks.push({ name: 'GET /action rejected', status: r8.status });
let r9 = await get('/pstack-triad/api/state', { headers: { origin: 'http://evil.example' } });
out.checks.push({ name: 'cross-origin 403', status: r9.status });

server.close();
for (const d of disposers) { try { d.fn(); } catch {} }
const passed = out.checks.filter((c) => c.status === 200 || c.status === 403 || c.status === 405).length;
console.log(JSON.stringify(out, null, 2));
console.log('\nSUMMARY ' + passed + '/' + out.checks.length + ' status-ok');
if (RULES_BACKUP === null) { try { fs.rmSync(path.join(STATE, 'rules.json')); } catch {} } else { fs.writeFileSync(path.join(STATE, 'rules.json'), RULES_BACKUP, 'utf8'); }
fs.rmSync(TMP, { recursive: true, force: true });
