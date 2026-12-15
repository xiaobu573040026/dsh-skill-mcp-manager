/** pstack-triad/lib/registry.mjs — 市场索引（三类源归一化，零依赖，只读网络 GET）
 *
 * 为什么需要归一化：三类东西（MCP server / skill / 规则集）本来各说各话。
 *  - MCP 有官方注册表 registry.modelcontextprotocol.io，但 schema 是 packages[]/remotes[] 嵌套
 *  - skill 没有公共注册表，只能内置清单或用户给 URL/repo
 *  - 规则集根本没有标准，就是一段 JSON
 * 这里统一成一种条目形状，市场层就只认这一种。
 *
 * 诚实边界（每一条都是实测）：
 *  - MCP 只认 packages[] 里 transport.type==='stdio' 的条目。只有 remotes[] 的条目（纯 HTTP 端点）
 *    在 UI 里标成不可一键安装 —— 宿主 mcp-client 的 remote transport 配置字段没有权威文档可查，
 *    猜一个字段写进 patch 就是「装上了但不工作」，比不装更坏。
 *  - 官方条目的 packageArguments 不自动拼进命令行：named 参数的传法各家不一致（--x val / --x=val），
 *    拼错就是 server 启动即退出。这里如实把必填参数列出来，让调用方显式给 args。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as SRC from './sources.mjs';

export const OFFICIAL_MCP = 'https://registry.modelcontextprotocol.io/v0/servers';
export const PKG_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const REGISTRY_FILE = 'registries.json';
export const KINDS = ['mcp', 'skill', 'rule'];

/** 内置清单（随包发布） */
export function loadBundled(root) {
  const p = path.join(root || PKG_ROOT, 'registry', 'bundled.json');
  try {
    const doc = JSON.parse(fs.readFileSync(p, 'utf8'));
    const out = [];
    for (const kind of KINDS) {
      for (const it of doc[kind] || []) {
        out.push({ ...it, kind, source: 'bundled', installable: true });
      }
    }
    return { ok: true, path: p, updatedAt: doc.updatedAt || null, items: out };
  } catch (e) {
    return { ok: false, path: p, error: String((e && e.message) || e), items: [] };
  }
}

/** 把 \${name} 占位符替换成 vars 里的值；缺值原样保留（让上层能看出少了什么） */
export function fillArgs(template, vars) {
  const v = vars || {};
  return (template || []).map((a) => String(a).replace(/\$\{([A-Za-z0-9_.-]+)\}/g, (m, k) => (v[k] == null || v[k] === '' ? m : String(v[k]))));
}

/** 从 args 模板里抽出用到的占位符名 */
export function placeholdersOf(template) {
  const out = new Set();
  for (const a of template || []) {
    for (const m of String(a).matchAll(/\$\{([A-Za-z0-9_.-]+)\}/g)) out.add(m[1]);
  }
  return [...out];
}

/** 官方注册表响应 -> 统一条目。只保留 stdio 可装条目可安装，其余标原因。 */
export function normalizeOfficial(json) {
  const out = [];
  for (const row of (json && json.servers) || []) {
    const s = row && row.server;
    if (!s || !s.name) continue;
    const pkgs = Array.isArray(s.packages) ? s.packages : [];
    const stdio = pkgs.find((p) => p && p.transport && p.transport.type === 'stdio');
    const remotes = Array.isArray(s.remotes) ? s.remotes : [];
    const required = stdio && Array.isArray(stdio.packageArguments)
      ? stdio.packageArguments.filter((a) => a && a.isRequired).map((a) => ({
        name: a.name || '?',
        prompt: a.description || '',
        type: a.type || 'named',
        format: a.format || 'string',
        dflt: a.default,
      }))
      : [];
    const entry = {
      kind: 'mcp',
      id: s.name,
      title: s.title || s.name,
      description: s.description || '',
      version: (stdio && stdio.version) || s.version || '?',
      source: 'official',
      homepage: (s.repository && s.repository.url) || s.websiteUrl || null,
      pkg: stdio ? stdio.identifier : null,
      registryType: stdio ? stdio.registryType : null,
      requires: required,
      remotes: remotes.map((r) => ({ type: r.type, url: r.url })),
    };
    if (stdio) {
      entry.installable = true;
      entry.argsTemplate = [];
    } else {
      entry.installable = false;
      entry.blockReason = remotes.length
        ? '只有 remote 端点（' + remotes.map((r) => r.type).join('/') + '），本机不支持一键安装远端传输'
        : '注册表里没有 stdio 包';
    }
    out.push(entry);
  }
  return out;
}

/** 用户自定义源：stateDir/registries.json = { sources: [{id,url,note,enabled}] } */
export function loadSources(stateDir) {
  const p = path.join(stateDir, REGISTRY_FILE);
  try {
    const doc = JSON.parse(fs.readFileSync(p, 'utf8'));
    return { ok: true, path: p, sources: Array.isArray(doc.sources) ? doc.sources : [] };
  } catch {
    return { ok: true, path: p, sources: [] };
  }
}

export function saveSources(stateDir, sources) {
  const p = path.join(stateDir, REGISTRY_FILE);
  fs.mkdirSync(stateDir, { recursive: true });
  const clean = (sources || []).filter((s) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url.trim()))
    .map((s) => ({
      id: String(s.id || s.url).slice(0, 80),
      url: String(s.url).trim(),
      note: String(s.note || '').slice(0, 200),
      enabled: s.enabled !== false,
    }));
  fs.writeFileSync(p, JSON.stringify({ sources: clean }, null, 1) + '\n', 'utf8');
  return { ok: true, path: p, sources: clean };
}

/** 从任意源 URL 取 JSON（只 GET，带超时；失败返回 error 不抛） */
export async function fetchJson(url, timeoutMs) {
  const t = Math.max(1000, Number(timeoutMs) || 15000);
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, t);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    const text = await r.text();
    if (!r.ok) return { ok: false, status: r.status, error: 'HTTP ' + r.status + ': ' + text.slice(0, 200) };
    try { return { ok: true, status: r.status, json: JSON.parse(text) }; } catch { return { ok: false, status: r.status, error: '不是合法 JSON（前 120 字符）：' + text.slice(0, 120) }; }
  } catch (e) {
    return { ok: false, status: 0, error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

/** 本地过滤（句内分词，够用就好，不做模糊排序） */
export function filterItems(items, q, kinds) {
  const kk = (kinds && kinds.length ? kinds : KINDS).filter((k) => KINDS.includes(k));
  const needle = String(q || '').trim().toLowerCase();
  return (items || []).filter((it) => kk.includes(it.kind)).filter((it) => {
    if (!needle) return true;
    const hay = [it.id, it.title, it.description, it.pkg].filter(Boolean).join(' ').toLowerCase();
    return needle.split(/\s+/).every((w) => hay.includes(w));
  });
}

/** 官方注册表搜索（分页 cursor 不追，一次一页；q 空则取最近发布） */
export async function searchOfficial(q, opts) {
  const o = opts || {};
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 20));
  const u = new URL(OFFICIAL_MCP);
  u.searchParams.set('limit', String(limit));
  if (q) u.searchParams.set('search', String(q));
  const r = await fetchJson(u.toString(), o.timeoutMs);
  if (!r.ok) return { ok: false, url: u.toString(), error: r.error, items: [] };
  return { ok: true, url: u.toString(), items: normalizeOfficial(r.json) };
}

/** 自定义源：可以是 {mcp:[],skill:[],rule:[]} 也可以是 {servers:[]}（官方格式） */
export async function searchCustom(sources, q, opts) {
  const out = [];
  const errors = [];
  for (const s of (sources || []).filter((x) => x && x.enabled !== false)) {
    const r = await fetchJson(s.url, opts && opts.timeoutMs);
    if (!r.ok) { errors.push({ source: s.id || s.url, error: r.error }); continue; }
    const doc = r.json || {};
    const items = [];
    if (Array.isArray(doc.mcp) || Array.isArray(doc.skill) || Array.isArray(doc.rule)) {
      for (const kind of KINDS) for (const it of doc[kind] || []) items.push({ ...it, kind, source: 'url:' + (s.id || s.url), installable: it.installable !== false });
    } else if (Array.isArray(doc.servers)) {
      for (const it of normalizeOfficial(doc)) items.push({ ...it, source: 'url:' + (s.id || s.url) });
    } else {
      errors.push({ source: s.id || s.url, error: '未知结构：既没有 mcp/skill/rule 数组，也没有 servers 数组' });
      continue;
    }
    out.push(...filterItems(items, q, opts && opts.kinds));
  }
  return { ok: true, items: out, errors };
}

/** 一次聚合：内置 + 全部在线源（可选）+ 自定义源（可选） */
export async function searchAll(opts) {
  const o = opts || {};
  const bundled = loadBundled(o.pkgRoot);
  const local = filterItems(bundled.items, o.q, o.kinds);
  const cacheDir = o.cacheDir || (o.stateDir ? path.join(o.stateDir, 'cache') : null);
  const result = {
    q: o.q || '',
    kinds: o.kinds || KINDS,
    items: local.slice(),
    sources: [{ id: 'bundled', label: '内置清单', region: 'local', status: bundled.ok ? 'ok' : 'unreachable', count: local.length, error: bundled.error || null, ms: 0 }],
    offline: [],
  };
  // sources 里点名 bundled 只是「只要内置」的意思：内置清单已在上面的 items 里，
  // 不能再当成一个在线源去打一遍，否则逐源状态里会出现两条 bundled（实测踩到）。
  const wantOnline = Array.isArray(o.sources) && o.sources.length ? o.sources.filter((x) => x !== 'bundled') : null;
  const onlyBundled = Array.isArray(o.sources) && o.sources.length > 0 && wantOnline.length === 0;
  if (o.online !== false && !onlyBundled) {
    const on = await SRC.searchAllSources(o.q, {
      kinds: o.kinds, sources: wantOnline || undefined, region: o.region, limit: o.limit || 20,
      timeoutMs: o.timeoutMs, cacheDir, fetchFull: !!o.fetchFull,
    });
    result.items.push(...on.items);
    result.sources.push(...on.sources);
    for (const s of on.sources) if (s.status !== 'ok' && s.status !== 'empty') result.offline.push(s.id);
    if (o.stateDir) {
      const src = loadSources(o.stateDir);
      if (src.sources.length) {
        const custom = await searchCustom(src.sources, o.q, o);
        result.sources.push({ id: 'custom', ok: true, count: custom.items.length, errors: custom.errors });
        result.items.push(...custom.items);
        if (custom.errors.length && !custom.items.length) result.offline.push('custom');
      }
    }
  }
  // 去重：同 kind+id 只留第一个（内置优先于远端）
  const seen = new Set();
  const uniq = [];
  for (const it of result.items) {
    const k = it.kind + '\u0000' + it.id;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(it);
  }
  result.items = uniq;
  result.count = uniq.length;
  return result;
}

/**
 * 按 id 精确定位一条。
 * 顺序：内置 → 官方注册表精确 → npm/PyPI/GitHub 反查 → 自定义源 → 聚合模糊兜底。
 * tried[] 会把每一步的结论带回去 —— 用户看到「找不到」时必须能知道试过哪几家。
 */
export async function resolveEntry(kind, id, opts) {
  const o = opts || {};
  const cacheDir = o.cacheDir || (o.stateDir ? path.join(o.stateDir, 'cache') : null);
  const b = loadBundled(o.pkgRoot);
  const hit = b.items.find((it) => it.kind === kind && it.id === id);
  if (hit) return { ok: true, entry: hit, via: 'bundled' };
  if (o.online === false) return { ok: false, error: '内置清单里没有 ' + kind + '/' + id + '，且已禁用在线源' };

  const tried = [];
  let offLoose = null;
  const off = await searchOfficial(id, o);
  if (off.ok) {
    const exact = (off.items || []).find((it) => it.kind === kind && it.id === id);
    if (exact) return { ok: true, entry: exact, via: 'official' };
    // 官方注册表里的模糊命中先按住：npm/PyPI 的精确包名比「id 含这个字符串」更贴近用户本意
    offLoose = (off.items || []).find((it) => it.kind === kind && (it.id.includes(id) || String(it.title).toLowerCase().includes(String(id).toLowerCase()))) || null;
    tried.push(offLoose ? 'official:fuzzy-only' : 'official:miss');
  } else {
    tried.push('official:' + String(off.error || '').slice(0, 40));
  }

  // npm / PyPI / GitHub 反查：用户常常只给一个包名或一个仓库名
  const sr = await SRC.resolveInSources(kind, id, { ...o, cacheDir });
  if (sr.ok) return { ok: true, entry: sr.entry, via: sr.via, tried };
  tried.push(...(sr.tried || []));

  if (o.stateDir) {
    const src = loadSources(o.stateDir);
    const custom = await searchCustom(src.sources, id, { ...o, kinds: [kind] });
    const e2 = custom.items.find((it) => it.kind === kind && it.id === id);
    if (e2) return { ok: true, entry: e2, via: 'custom' };
  }

  if (offLoose) return { ok: true, entry: offLoose, fuzzy: true, via: 'official', tried };

  const agg = await SRC.searchAllSources(id, { kinds: [kind], limit: 10, cacheDir, timeoutMs: o.timeoutMs });
  const near = agg.items.find((it) => it.kind === kind && (it.id === id || String(it.id).toLowerCase() === String(id).toLowerCase()));
  if (near) return { ok: true, entry: near, via: near.source, tried };
  return { ok: false, error: '找不到 ' + kind + '/' + id, tried, hint: sr.suggestion || null };
}
