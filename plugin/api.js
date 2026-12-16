/**
 * pstack-triad — HTTP 路由（宿主侧）
 *
 * 为什么需要它：UI 面板要显示「技能 / MCP / 规则里到底有什么」，而浏览器读不到 .dsh 目录。
 * 唯一能让浏览器拿到真实清单的通道是宿主自己的 HTTP 路由（ctx.inject(['webServer'])）。
 *
 * 安全：只放行本机同源请求（Origin 与 Host 一致，或 127.0.0.1），跨站 403。
 * 前缀用插件自己的命名空间 /pstack-triad/api，不与宿主 /api/* 抢路径。
 * 硬性原则：任何错误都返回 JSON（含 ok:false），不抛到宿主，不留半截响应。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scanAll, crossProfileConflicts, scanSkillsDir, ALL_HOST_SKILLS } from '../lib/inventory.mjs';
import { skillMeta, mcpMeta, hostSkillDescription } from '../lib/ui-meta.mjs';
import { listInstalled } from '../lib/market.mjs';
import { loadRules, renderRules } from './index.js';
import { runAction, listBackups } from '../lib/actions.mjs';
import { scanMcpImports } from '../lib/mcp-import.mjs';
import { groupMcpTools } from '../lib/mcp-tools.mjs';
import { computeMcpStatus } from '../lib/mcp-status.mjs';
import { scopeOf, scopeCounts } from '../lib/scope-view.mjs';
import { judge } from '../lib/mcp-filter.mjs';
import { readRules as readFilterRules, writeRules as writeFilterRules } from '../lib/filter-store.mjs';
import { auditCost, diffBaseline, writeBaseline, planBackupPrune } from '../lib/audit.mjs';

export const PREFIX = '/pstack-triad/api';

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sameOrigin(req) {
  const origin = req.headers && req.headers.origin;
  if (typeof origin !== 'string' || origin === '') return true;
  try {
    const url = new URL(origin);
    const host = String((req.headers && req.headers.host) || '');
    return url.host === host || (url.hostname === '127.0.0.1' && host.indexOf('127.0.0.1') === 0);
  } catch {
    return false;
  }
}

function tailSection(stateDir) {
  try {
    const lines = fs.readFileSync(path.join(stateDir, 'events.jsonl'), 'utf8').trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const o = JSON.parse(lines[i]);
        if (o && o.kind === 'section') return { order: o.order, bytes: o.bytes, rules: o.rules, at: o.at || null };
      } catch {
        /* 坏行跳过，继续往前找 */
      }
    }
  } catch {
    /* 没有账本就是没注册过 */
  }
  return null;
}

/** 读请求体：限 128KB，超限直接 413；只接受 JSON 对象。 */
function readBody(req, limit = 128 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('payload too large (>' + limit + ' bytes)')); try { req.destroy(); } catch {} return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('body is not valid JSON')); }
    });
    req.on('error', (e) => reject(e));
  });
}

/** events.jsonl 尾部 N 条（新→旧反转成旧→新）。坏行跳过，不因一行坏数据丢掉整本账。 */
function tailEvents(stateDir, limit = 20) {
  try {
    const lines = fs.readFileSync(path.join(stateDir, 'events.jsonl'), 'utf8').trim().split(/\r?\n/);
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
      try { out.push(JSON.parse(lines[i])); } catch { /* 坏行跳过 */ }
    }
    return out.reverse();
  } catch {
    return [];
  }
}
/** 一次扫描出面板需要的全部数据。CLI 的 scan 与这里共用 lib/inventory.mjs，避免两处清单不一致。 */
export function buildState(opts) {
  const dshHome = opts.dshHome;
  const stateDir = opts.stateDir;
  const rulesFile = path.join(stateDir, 'rules.json');
  const out = {
    ok: true,
    version: opts.version || null,
    dshHome,
    stateDir,
    prefix: PREFIX,
    generatedAt: new Date().toISOString(),
    rules: null,
    section: tailSection(stateDir),
    profiles: [],
    skills: [],
    mcp: [],
    conflicts: [],
    stats: {},
    errors: [],
  };
  let profiles = [];
  try {
    profiles = scanAll(dshHome);
  } catch (error) {
    out.ok = false;
    out.errors.push('scan: ' + String((error && error.message) || error));
  }
  try {
    const loaded = loadRules({ rulesFile });
    const rendered = renderRules(loaded.items, loaded.maxChars);
    out.rules = {
      file: rulesFile,
      exists: loaded.exists,
      order: loaded.order,
      maxChars: loaded.maxChars,
      renderedBytes: Buffer.byteLength(rendered, 'utf8'),
      items: loaded.items.map((r) => ({
        id: r && r.id ? String(r.id) : null,
        title: r && r.title ? String(r.title) : null,
        enabled: !(r && r.enabled === false),
        bytes: Buffer.byteLength(typeof (r && r.text) === 'string' ? r.text : '', 'utf8'),
        addedAt: r && r.addedAt ? String(r.addedAt) : null,
        preview: typeof (r && r.text) === 'string' ? r.text.slice(0, 120) : '',
        text: typeof (r && r.text) === 'string' ? r.text : '',
      })),
    };
  } catch (error) {
    out.errors.push('rules: ' + String((error && error.message) || error));
  }
  for (const p of profiles) {
    out.profiles.push({
      profile: p.profile,
      patch: p.patch ? { path: p.patch.path, bytes: p.patch.bytes, lines: p.patch.lines, backups: p.patch.backups, sha8: p.patch.sha8 } : null,
      counts: { entries: p.entries.length, plugins: p.plugins.length, skills: p.skills.length, mcp: p.mcp.length, rules: p.rules.length },
      anomalies: p.anomalies || [],
    });
    for (const s of p.skills) out.skills.push({ name: s.name, source: s.source, owner: s.owner, writeState: s.writeState, profile: p.profile, path: s.path, bytes: s.bytes, complete: !!s.complete, description: s.description || '', disabled: !!s.disabled, sha8: s.sha8 || null, ...skillMeta(s) });
    for (const m of p.mcp) out.mcp.push({ serverName: m.serverName, transport: m.transport, command: m.command, args: Array.isArray(m.args) ? m.args : null, env: m.env && typeof m.env === 'object' ? Object.keys(m.env) : null, line: m.line, disabled: !!m.disabled, profile: p.profile, id: m.id, owner: m.owner || null, ...mcpMeta(m) });
  }
  // ---- 额外技能来源：宿主自带（内置）+ 用户/项目扫描根（DSH filesystem provider 真实扫描根） ----
  try {
    const seen = new Set(out.skills.map((s) => s.name));
    for (const h of ALL_HOST_SKILLS) {
      if (seen.has(h.name)) continue;
      out.skills.push({ name: h.name, description: hostSkillDescription(h.name), source: h.source, owner: h.owner, writeState: h.writeState, profile: '(host)', path: null, bytes: 0, complete: false, ...skillMeta(h) });
      seen.add(h.name);
    }
    const roots = [
      { dir: path.join(dshHome, 'skills'), source: 'user-dsh', profile: '(user)' },
      { dir: path.join(os.homedir(), '.agents', 'skills'), source: 'user-agents', profile: '(user)' },
      { dir: path.join(process.cwd(), '.dsh', 'skills'), source: 'project-dsh', profile: '(project)' },
      { dir: path.join(process.cwd(), '.agents', 'skills'), source: 'project-agents', profile: '(project)' },
    ];
    /* 只列 DSH 自己真实会加载的技能根：宿主内置 + profile + user/project 的 .dsh/.agents。不列其他客户端目录（那些对 DSH 不生效）。 */
    for (const root of roots) {
      let found = [];
      try { found = scanSkillsDir(root.dir, root.source); } catch { found = []; }
      for (const s of found) {
        if (seen.has(s.name)) continue;
        out.skills.push({ ...s, source: root.source, profile: root.profile, ...skillMeta({ ...s, source: root.source }) });
        seen.add(s.name);
      }
    }
  } catch (error) {
    out.errors.push('extra-skills: ' + String((error && error.message) || error));
  }
  // ---- 市场台账（用于第 5 个区域的「可卸载 / 可更新」判定） ----
  try {
    const inst = listInstalled({ stateDir });
    out.installed = inst.items || [];
  } catch (error) {
    out.installed = [];
    out.errors.push('installed: ' + String((error && error.message) || error));
  }
  try {
    out.conflicts = crossProfileConflicts(profiles);
  } catch (error) {
    out.errors.push('conflicts: ' + String((error && error.message) || error));
  }
  const skillNames = new Set(out.skills.map((s) => s.name));
  /* MCP 连接状态：优先用 DSH 官方 ctx.mcpManager.list() 的真实状态；读不到才回退到工具名前缀推断（并标明来源）。 */
  let statusSource = 'inferred';
  try {
    const mm = typeof opts.readMcpManager === 'function' ? opts.readMcpManager() : { ok: false };
    if (mm && mm.ok && Array.isArray(mm.rows)) {
      const byName = new Map(mm.rows.filter((r) => r && r.name).map((r) => [r.name, r]));
      for (const m of out.mcp) {
        const real = byName.get(m.serverName);
        if (real) {
          m.status = typeof real.status === 'string' ? real.status : (real.configured ? 'configured' : 'unknown');
          m.statusReal = true;
          if (typeof real.attempt === 'number') m.attempt = real.attempt;
          if (typeof real.closeConfirmed === 'boolean') m.closeConfirmed = real.closeConfirmed;
        } else {
          m.status = 'not-listed'; m.statusReal = true; // DSH 管理器里没有它（可能行级 disabled 未加载）
        }
      }
      statusSource = 'mcpManager';
    } else {
      throw new Error((mm && mm.reason) || 'mcpManager-unavailable');
    }
  } catch {
    statusSource = 'inferred';
    try {
      const tr = typeof opts.readTools === 'function' ? opts.readTools() : { ok: false };
      const toolServers = tr && tr.ok ? groupMcpTools(tr.items || [], out.mcp.map((m) => m.serverName).filter(Boolean)).servers : null;
      const arr = Object.keys(toolServers || {}).map((k) => ({ serverName: k, tools: toolServers[k] }));
      const status = computeMcpStatus(out.mcp, arr);
      for (const m of out.mcp) { m.status = status[m.serverName || m.id] || 'unmounted'; m.statusReal = false; }
    } catch (error) {
      for (const m of out.mcp) { m.status = 'unmounted'; m.statusReal = false; }
    }
  }
  out.statusSource = statusSource;
  for (const s of out.skills) s.scope = scopeOf(s);
  for (const m of out.mcp) m.scope = scopeOf(m);
  out.scopes = { skills: scopeCounts(out.skills), mcp: scopeCounts(out.mcp) };
  out.stats = {
    profiles: out.profiles.length,
    entries: out.profiles.reduce((n, p) => n + p.counts.entries, 0),
    plugins: out.profiles.reduce((n, p) => n + p.counts.plugins, 0),
    skills: out.skills.length,
    skillsDedup: skillNames.size,
    mcp: out.mcp.length,
    conflicts: out.conflicts.length,
    rules: out.rules ? out.rules.items.length : 0,
    rulesEnabled: out.rules ? out.rules.items.filter((r) => r.enabled).length : 0,
  };
  return out;
}

function mcpStatusOf(servers) {
  const out = {};
  for (const [name, list] of Object.entries(servers || {})) out[name] = list.length ? 'ready' : 'unmounted';
  return out;
}

export function mountApi(webServer, opts) {
  const disposers = [];
  const mount = (suffix, handler) => {
    const dispose = webServer.register({
      kind: 'exact',
      path: PREFIX + suffix,
      handler: async (req, res) => {
        try {
          if (!sameOrigin(req)) {
            sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' });
            return;
          }
          await handler(req, res);
        } catch (error) {
          try {
            sendJson(res, 500, { ok: false, error: String((error && error.message) || error) });
          } catch {
            /* 响应可能已写了一半 */
          }
        }
      },
    });
    if (typeof dispose === 'function') disposers.push(dispose);
    return dispose;
  };
  mount('/state', async (req, res) => sendJson(res, 200, buildState(opts)));
  mount('/rescan', async (req, res) => sendJson(res, 200, buildState(opts)));
  /* 读一个用户级 SKILL.md 的全文（编辑弹窗用）。只允许 opts.dshHome/skills 根内的 SKILL.md。 */
  mount('/skill/read', async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    const p = String(url.searchParams.get('path') || '');
    try {
      const root = path.resolve(opts.dshHome, 'skills');
      const abs = path.resolve(p);
      if (path.basename(abs).toLowerCase() !== 'skill.md') throw new Error('path 必须是 SKILL.md 文件');
      if (!abs.startsWith(root + path.sep)) throw new Error('REFUSE: 只允许用户级技能根内的 SKILL.md');
      const content = fs.readFileSync(abs, 'utf8');
      sendJson(res, 200, { ok: true, path: abs, content });
    } catch (error) { sendJson(res, 400, { ok: false, error: String((error && error.message) || error) }); }
  });
  /* 扫描其他 Agent 的 MCP 配置（只读，返回可导入的 stdio 服务器）。 */
  mount('/import/mcp', async (req, res) => {
    try { sendJson(res, 200, scanMcpImports({ home: os.homedir(), project: process.cwd() })); }
    catch (error) { sendJson(res, 400, { ok: false, error: String((error && error.message) || error) }); }
  });
  /* 读宿主工具注册表里的 mcp__* 工具，按服务器分组（只读）。readTools 由 plugin/index.js 注入。 */
  mount('/mcp/tools', async (req, res) => {
    try {
      const r = typeof opts.readTools === 'function' ? opts.readTools() : { ok: false, reason: 'not-wired' };
      if (!r || r.ok !== true) { sendJson(res, 200, { ok: false, reason: (r && r.reason) || 'unknown', detail: (r && r.detail) || '' }); return; }
      const g = groupMcpTools(r.items || [], buildState(opts).mcp.map((m) => m.serverName).filter(Boolean));
      const st = mcpStatusOf(g.servers);
      sendJson(res, 200, { ok: true, servers: g.servers, status: st, total: g.total });
    } catch (error) { sendJson(res, 400, { ok: false, error: String((error && error.message) || error) }); }
  });
  mount('/mcp/filter/diagnose', async (req, res) => {
    if (String(req.method || '').toUpperCase() !== 'GET') { sendJson(res, 405, { ok: false, error: 'GET only' }); return; }
    const d = typeof opts.inspectTools === 'function' ? opts.inspectTools() : { available: false, reason: 'not-wired' };
    const saved = readFilterRules(opts.stateDir);
    const activeServers = Object.keys(saved.rules || {}).filter((k) => (saved.rules[k] || {}).mode !== 'off');
    // pre-execute 钩子的真实状态来自 apply 时写入的事件账本（不是推断）
    let hook = { ready: false, at: null, error: null };
    try {
      const lines = fs.readFileSync(path.join(opts.stateDir, 'events.jsonl'), 'utf8').trim().split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const o = JSON.parse(lines[i]);
          if (o && o.kind === 'filter-hook') { hook = { ready: o.ready === true, at: o.at || null, error: null }; break; }
          if (o && o.kind === 'filter-hook-error') { hook = { ready: false, at: o.at || null, error: o.error || null }; break; }
        } catch {}
      }
    } catch {}
    sendJson(res, 200, {
      ok: true,
      tools: d,
      shadowReady: !!(d.available && d.hasRegister && d.writable), // 仅供历史对照，实际拦截走 pre-execute
      preExecHook: hook,
      savedRuleCount: Object.keys(saved.rules || {}).length,
      activeServers,
      note: '过滤通过 DSH 官方 tools/pre-execute 生效：命中规则的工具在调用时被 cancel；无规则或规则损坏时 fail-open。拦截调用不减少 schema token。若 preExecHook.ready=false，说明插件需重启加载。',
    });
  });
  mount('/mcp/filter/rules', async (req, res) => {
    if (String(req.method || '').toUpperCase() !== 'GET') { sendJson(res, 405, { ok: false, error: 'GET only' }); return; }
    try { sendJson(res, 200, { ok: true, ...readFilterRules(opts.stateDir) }); }
    catch (error) { sendJson(res, 400, { ok: false, error: String((error && error.message) || error) }); }
  });
  /* 保存过滤规则（原子写 + 备份 + 回读校验）。 */
  mount('/mcp/filter/rules/save', async (req, res) => {
    if (String(req.method || '').toUpperCase() !== 'POST') { sendJson(res, 405, { ok: false, error: 'POST only' }); return; }
    const body = await readBody(req);
    let rules;
    try { const j = JSON.parse(body || '{}'); rules = j && j.rules; }
    catch { sendJson(res, 400, { ok: false, error: 'bad json' }); return; }
    try { const r = writeFilterRules(opts.stateDir, rules); sendJson(res, 200, r); }
    catch (error) { sendJson(res, 400, { ok: false, error: String((error && error.message) || error) }); }
  });
  /* 只读预览：给定每条规则 {server:{mode,tools}}，预判当前工具注册表里每个 mcp__ 工具的放行/拦截。不装 shadow、不改状态。 */
  mount('/mcp/filter/preview', async (req, res) => {
    if (String(req.method || '').toUpperCase() !== 'POST') { sendJson(res, 405, { ok: false, error: 'POST only' }); return; }
    const body = await readBody(req);
    let rules = {};
    try { const j = JSON.parse(body || '{}'); rules = (j && j.rules && typeof j.rules === 'object') ? j.rules : readFilterRules(opts.stateDir).rules; }
    catch (error) { sendJson(res, 400, { ok: false, error: 'bad json' }); return; }
    try {
      const r = typeof opts.readTools === 'function' ? opts.readTools() : { ok: false, reason: 'not-wired' };
      if (!r || r.ok !== true) { sendJson(res, 200, { ok: false, reason: (r && r.reason) || 'unknown' }); return; }
      const names = buildState(opts).mcp.map((m) => m.serverName).filter(Boolean);
      const items = r.items || [];
      const admitted = [], blocked = [];
      for (const d of items) {
        const v = judge(d && d.name, rules, names);
        if (v.admit) admitted.push(d.name);
        else blocked.push({ name: d.name, serverName: v.serverName, leaf: v.leaf, reason: v.reason });
      }
      sendJson(res, 200, { ok: true, admitted: admitted.length, blocked: blocked.length, total: items.length, details: blocked });
    } catch (error) { sendJson(res, 400, { ok: false, error: String((error && error.message) || error) }); }
  });
  mount('/events', async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 20));
    sendJson(res, 200, { ok: true, events: tailEvents(opts.stateDir, limit) });
  });
  mount('/backups', async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    const profile = url.searchParams.get('profile') || 'desktop';
    try { sendJson(res, 200, { ok: true, ...listBackups(profile) }); }
    catch (error) { sendJson(res, 400, { ok: false, error: String((error && error.message) || error) }); }
  });
  // 成本审计 / 漂移 / 备份规划：全部只读，GET 即可。
  const buildInv = () => {
    const profiles = scanAll(opts.dshHome);
    return {
      profiles: profiles.map((p) => ({ profile: p.profile, base: p.base, patch: p.patch, entryCount: p.entries.length })),
      skills: profiles.flatMap((p) => p.skills),
      mcp: profiles.flatMap((p) => p.mcp),
      stats: { profiles: profiles.length },
    };
  };
  mount('/audit', async (req, res) => {
    const inv = buildInv();
    const rulesFile = path.join(opts.stateDir, 'rules.json');
    let rendered = null;
    try {
      const loaded = loadRules({ rulesFile });
      rendered = renderRules(loaded.items, loaded.maxChars);
    } catch { rendered = null; }
    sendJson(res, 200, { ok: true, ...auditCost(inv, { rulesFile, rendered: rendered === null ? undefined : rendered, stateDir: opts.stateDir }) });
  });
  mount('/drift', async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    if (url.searchParams.get('snapshot') === '1') {
      const r = writeBaseline(buildInv(), opts.stateDir, { reason: 'api' });
      sendJson(res, 200, { ok: true, snapshot: r, ...diffBaseline(buildInv(), opts.stateDir) });
      return;
    }
    sendJson(res, 200, { ok: true, ...diffBaseline(buildInv(), opts.stateDir) });
  });
  mount('/prune', async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    const keep = Number(url.searchParams.get('keep')) || 10;
    sendJson(res, 200, { ok: true, ...planBackupPrune(buildInv(), keep) });
  });
  // ---- 市场（market）：三方源（内置 / MCP 官方 registry / 自定义 URL）搜索与装卸 ----
  // 读走 GET /market 与 /market/check；写走 POST /market/plan 与 /market/do。
  // 计划与执行分成两个端点，是为了让 UI 能先拿到真 YAML 预览（含指纹）再请人确认。
  const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const MKT = async () => ({
    R: await import(pathToFileURL(path.join(PKG, 'lib', 'registry.mjs')).href),
    M: await import(pathToFileURL(path.join(PKG, 'lib', 'market.mjs')).href),
  });
  const mktBase = (url) => ({
    pkgRoot: PKG,
    stateDir: opts.stateDir,
    profile: (url && url.searchParams.get('profile')) || 'desktop',
  });
  const readJsonBody = async (req, res) => {
    const ctype = String((req.headers && req.headers['content-type']) || '');
    if (!/application\/json/i.test(ctype)) { sendJson(res, 415, { ok: false, error: 'content-type must be application/json' }); return null; }
    try {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) { sendJson(res, 400, { ok: false, error: 'body must be a JSON object' }); return null; }
      return body;
    } catch (error) { sendJson(res, 413, { ok: false, error: String((error && error.message) || error) }); return null; }
  };
  mount('/market', async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    const { R, M } = await MKT();
    const base = mktBase(url);
    const q = url.searchParams.get('q') || '';
    const kind = url.searchParams.get('kind') || '';
    const online = url.searchParams.get('online') !== '0';
    const sv = url.searchParams.get('source') || '';
    const region = url.searchParams.get('region') || '';
    // slow=1 才去拉 awesome 那种 1.8MB 的目录源；默认不拖慢整轮
    const fetchFull = url.searchParams.get('slow') === '1';
    const search = await R.searchAll({
      q, kinds: kind ? [kind] : undefined,
      sources: sv ? sv.split(',').map((x) => x.trim()).filter(Boolean) : undefined,
      region: ['cn', 'intl'].includes(region) ? region : undefined,
      fetchFull, ...base, online, limit: 60,
    });
    const installed = M.listInstalled(base);
    sendJson(res, 200, { ok: true, query: q, kind, online, region: region || null, slow: fetchFull, search, installed });
  });
  mount('/market/sources', async (req, res) => {
    // 源清单 + 可选探活。探活真的打一次网络（每个源一个最小查询），所以默认不做。
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    const SRC = await import(pathToFileURL(path.join(PKG, 'lib', 'sources.mjs')).href);
    const probe = url.searchParams.get('probe') === '1';
    const cacheDir = opts.stateDir ? path.join(opts.stateDir, 'cache') : null;
    if (!probe) {
      const rows = SRC.SOURCE_LIST.map((s) => ({
        id: s.id, label: s.label, region: s.region, url: s.url, kinds: s.kinds,
        // 未探活时也给一个 status，否则前端只能显示 idle，和 CLI 的 ok/no-api 两套话术
        status: s.noApi ? 'no-api' : 'ok',
        note: s.note || null, noApi: !!s.noApi,
        needsCredential: (SRC.REQUIRED_CREDENTIALS || {})[s.id] || null,
        optionalCredential: (SRC.OPTIONAL_CREDENTIALS || {})[s.id] || null,
      }));
      sendJson(res, 200, { ok: true, probe: false, count: rows.length, sources: rows, online: SRC.ONLINE_SOURCES });
      return;
    }
    const t0 = Date.now();
    const p = await SRC.probeAll({ timeoutMs: 9000, cacheDir });
    sendJson(res, 200, { ok: true, probe: true, ms: Date.now() - t0, ...p });
  });
  mount('/market/check', async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://127.0.0.1');
    const { M } = await MKT();
    const r = await M.checkUpdates({ ...mktBase(url), online: url.searchParams.get('online') !== '0' });
    sendJson(res, 200, { ok: true, ...r });
  });
  mount('/market/plan', async (req, res) => {
    if (String(req.method || '').toUpperCase() !== 'POST') { sendJson(res, 405, { ok: false, error: 'POST only' }); return; }
    const body = await readJsonBody(req, res); if (!body) return;
    const { R, M } = await MKT();
    const base = { pkgRoot: PKG, stateDir: opts.stateDir, profile: body.profile || 'desktop' };
    const r = await R.resolveEntry(String(body.kind || ''), String(body.id || ''), { q: String(body.id || ''), ...base });
    if (!r.ok) { sendJson(res, 404, { ok: false, error: r.error }); return; }
    const plan = M.planInstall(r.entry, { ...base, vars: body.vars || {}, env: body.env || [], serverName: body.serverName });
    sendJson(res, plan.ok ? 200 : 400, { ok: plan.ok === true, plan, entry: { kind: r.entry.kind, id: r.entry.id, version: r.entry.version, source: r.entry.source, installMethod: r.entry.installMethod || null }, fuzzy: r.fuzzy === true, via: r.via || null, tried: r.tried || [] });
  });
  mount('/market/do', async (req, res) => {
    if (String(req.method || '').toUpperCase() !== 'POST') { sendJson(res, 405, { ok: false, error: 'POST only' }); return; }
    const body = await readJsonBody(req, res); if (!body) return;
    const action = String(body.action || '');
    const { R, M } = await MKT();
    const base = { pkgRoot: PKG, stateDir: opts.stateDir, profile: body.profile || 'desktop' };
    if (action === 'install') {
      const r = await R.resolveEntry(String(body.kind || ''), String(body.id || ''), { q: String(body.id || ''), ...base });
      if (!r.ok) { sendJson(res, 404, { ok: false, error: r.error }); return; }
      const out = M.install(r.entry, { ...base, vars: body.vars || {}, env: body.env || [], serverName: body.serverName, force: body.force === true });
      sendJson(res, out.ok ? 200 : 400, { ok: out.ok === true, ...out, action });
      return;
    }
    if (action === 'uninstall') {
      const out = M.uninstall(String(body.key || ''), base);
      sendJson(res, out.ok ? 200 : 400, { ok: out.ok === true, ...out, action });
      return;
    }
    if (action === 'update') {
      const key = String(body.key || '');
      if (!key) { sendJson(res, 400, { ok: false, error: 'missing key' }); return; }
      const out = await M.update(key, base);
      sendJson(res, out.ok ? 200 : 400, { ok: out.ok === true, ...out, action });
      return;
    }
    sendJson(res, 400, { ok: false, error: 'unknown action: ' + action });
  });
  // 唯一写入口：POST /action，body 是 { op, ... }。GET 一律拒绝，避免爬虫/预取触发写操作。
  mount('/action', async (req, res) => {
    if (String(req.method || '').toUpperCase() !== 'POST') { sendJson(res, 405, { ok: false, error: 'POST only' }); return; }
    const ctype = String((req.headers && req.headers['content-type']) || '');
    if (!/application\/json/i.test(ctype)) { sendJson(res, 415, { ok: false, error: 'content-type must be application/json' }); return; }
    let body;
    try { body = await readBody(req); } catch (error) { sendJson(res, 413, { ok: false, error: String((error && error.message) || error) }); return; }
    if (!body || typeof body !== 'object' || Array.isArray(body)) { sendJson(res, 400, { ok: false, error: 'body must be a JSON object' }); return; }
    const op = String(body.op || '');
    if (!op) { sendJson(res, 400, { ok: false, error: 'missing op' }); return; }
    const result = runAction(op, body, { profile: body.profile || 'desktop' });
    const code = result && result.ok ? 200 : 400;
    sendJson(res, code, { ...result, generatedAt: new Date().toISOString() });
  });
  return {
    prefix: PREFIX,
    dispose: () => {
      for (const d of disposers) {
        try {
          d();
        } catch {
          /* 卸载失败不阻塞 */
        }
      }
    },
  };
}