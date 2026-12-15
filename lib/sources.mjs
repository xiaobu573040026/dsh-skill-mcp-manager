/** pstack-triad/lib/sources.mjs — 市场源适配层（国内外多家，零依赖，只读 GET）
 *
 * 为什么要有这一层：市场不是一个地方。同一个 MCP server 可能只出现在 npm，
 * 另一个只在 PyPI，第三个只在某个 GitHub 仓库里（还没发包），第四个只有中文教程。
 * 只接一家 = 用户搜不到就等于没有。这里把「源」本身做成数据，逐个探活、逐个归一化。
 *
 * 诚实边界（全部为 2026-12-10 本机实测，不是猜的）：
 *  - registry.modelcontextprotocol.io / registry.npmjs.org / registry.npmmirror.com
 *    / api.github.com / pypi.org / so.csdn.net 可达。
 *  - api.smithery.ai、hub.docker.com、mcp.so、raw.githubusercontent.com 连接超时（20s 仍超时）。
 *  - glama.ai 返回 401 需 API key；api.pulsemcp.com 的 v0beta 已 sunset（410 API_SUNSET）。
 *  - gitee.com/api/v5/search/repositories 可达，但未认证时恒返回 []（q=mcp 与 q=人工智能 都是 []），
 *    因此标 auth：没有 GITEE_TOKEN 时不要假装它能搜。
 *  - PyPI 早已关掉 JSON 搜索（/search 只有 HTML），所以 pypi 源只能按包名精确查；
 *    不拿 HTML 抓取凑数 —— 页面结构一变就静默返回 0 条，比不接更坏。
 *  - modelscope / 腾讯云 MCP 广场 / 阿里云百炼 是 SPA 或需登录，没有公开搜索 JSON 接口，
 *    列为 no-api 并给人工入口 URL —— 显示它们存在，但不假装自动化。
 */
import fs from 'node:fs';
import path from 'node:path';

export const DOC_KIND = 'doc';
export const KINDS = ['mcp', 'skill', 'rule'];
/** 搜索可见的 kind（doc 只用于目录/教程类结果，不可安装） */
export const SEARCH_KINDS = ['mcp', 'skill', 'rule', DOC_KIND];

export const AWESOME_REPO = 'punkpeye/awesome-mcp-servers';
export const NPM_MIRROR = 'https://registry.npmmirror.com';

/** 源元数据表。region: intl=国际 / cn=国内 / local=本地。installable 表示这个源能否一路装到底。 */
export const SOURCE_LIST = [
  { id: 'bundled', label: '内置清单', region: 'local', kinds: ['mcp', 'skill', 'rule'], installable: true, note: '随包发布的 13 条（7 MCP + 3 skill + 3 规则），零网络可用' },
  { id: 'official', label: 'MCP 官方注册中心', region: 'intl', url: 'https://registry.modelcontextprotocol.io/v0/servers', kinds: ['mcp'], installable: true, note: '官方 registry，只认 stdio 包' },
  { id: 'npm', label: 'npm 官方源', region: 'intl', url: 'https://registry.npmjs.org/-/v1/search', kinds: ['mcp'], installable: true, note: '全球最大包市场，MCP server 的主分发渠道；npx 启动' },
  { id: 'npmmirror', label: 'npmmirror（阿里云 npm 镜像）', region: 'cn', url: 'https://registry.npmmirror.com/-/v1/search', kinds: ['mcp'], installable: true, note: '国内 npm 镜像；安装时 args 自动带 --registry=https://registry.npmmirror.com' },
  { id: 'github', label: 'GitHub 仓库搜索', region: 'intl', url: 'https://api.github.com/search/repositories', kinds: ['mcp'], installable: 'probe', note: '最大源码市场；install 时读仓库 package.json / pyproject.toml 判断能否转 npx / uvx' },
  { id: 'awesome', label: 'awesome-mcp-servers 目录', region: 'intl', url: 'https://api.github.com/repos/' + AWESOME_REPO + '/readme', kinds: ['mcp'], installable: false, note: '社区最大目录（1.8MB README），只给链接不带安装' },
  { id: 'pypi', label: 'PyPI', region: 'intl', url: 'https://pypi.org/pypi', kinds: ['mcp'], installable: true, note: 'Python 包；无公开搜索 API，按包名精确查；uvx 启动' },
  { id: 'gitee', label: 'Gitee', region: 'cn', url: 'https://gitee.com/api/v5/search/repositories', kinds: ['mcp'], installable: false, note: '需要 GITEE_TOKEN；未认证时官方 API 返回空列表（实测）' },
  { id: 'csdn', label: 'CSDN 搜索', region: 'cn', url: 'https://so.csdn.net/api/v3/search', kinds: [DOC_KIND], installable: false, note: '国内最大开发者社区，返回教程与文章（不可安装）' },
  { id: 'glama', label: 'Glama', region: 'intl', url: 'https://glama.ai/api/mcp/v1/servers', kinds: ['mcp'], installable: false, note: '需要 GLAMA_API_KEY（实测不带 key 返回 401）' },
  { id: 'smithery', label: 'Smithery', region: 'intl', url: 'https://api.smithery.ai/servers', kinds: ['mcp'], installable: false, note: '本机连接超时（api.smithery.ai 20s 无响应）' },
  { id: 'pulsemcp', label: 'PulseMCP', region: 'intl', url: 'https://api.pulsemcp.com/v0beta/servers', kinds: ['mcp'], installable: false, note: 'v0beta 已 sunset（410 API_SUNSET），v0 路径无效' },
  { id: 'docker', label: 'Docker Hub', region: 'intl', url: 'https://hub.docker.com/v2/search/repositories', kinds: ['mcp'], installable: false, note: '本机连接超时；且需要 docker 运行时，本层不接' },
  { id: 'modelscope', label: '魔搭 ModelScope', region: 'cn', url: 'https://modelscope.cn/mcp', kinds: ['mcp'], installable: false, noApi: true, note: '无公开搜索 JSON 接口（/api/v1/* 实测 404），仅网页入口' },
  { id: 'tencent-mcp', label: '腾讯云 MCP 广场', region: 'cn', url: 'https://cloud.tencent.com/developer/mcp', kinds: ['mcp'], installable: false, noApi: true, note: '页面可访问但是 SPA，无公开搜索接口' },
  { id: 'bailian', label: '阿里云百炼 MCP 市场', region: 'cn', url: 'https://bailian.console.aliyun.com/', kinds: ['mcp'], installable: false, noApi: true, note: '控制台需登录鉴权，无公开接口' },
  { id: 'custom', label: '自定义源', region: 'local', kinds: ['mcp', 'skill', 'rule'], installable: true, note: 'stateDir/registries.json 里用户自加的 URL' },
];

export function sourceById(id) {
  return SOURCE_LIST.find((s) => s.id === id) || null;
}

/** 必需凭据：没有它就按官方行为不可用（别假装能搜） */
export const REQUIRED_CREDENTIALS = {
  gitee: 'GITEE_TOKEN',
  glama: 'GLAMA_API_KEY',
};
/** 可选凭据：没有也能用，配了额度更高（GitHub 匿名 60/h，带 token 5000/h） */
export const OPTIONAL_CREDENTIALS = {
  github: 'GITHUB_TOKEN',
};

/* ---------------------------------------------------------------- 网络与缓存 */

const CACHE = new Map();
function cacheGet(k, ttlMs) {
  const h = CACHE.get(k);
  if (!h) return null;
  if (Date.now() - h.at > (ttlMs || 60000)) { CACHE.delete(k); return null; }
  return h.v;
}
function cacheSet(k, v) { CACHE.set(k, { at: Date.now(), v }); return v; }
export function clearCache() { CACHE.clear(); }

/** GET JSON。headers 可选；失败返回 {ok:false,status,ms,error}，从不抛。 */
export async function httpJson(url, opts) {
  const o = opts || {};
  const t = Math.max(1000, Number(o.timeoutMs) || 12000);
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, t);
  const t0 = Date.now();
  const headers = Object.assign({ accept: 'application/json', 'user-agent': 'pstack-triad-market/0.4' }, o.headers || {});
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers });
    const text = await r.text();
    const ms = Date.now() - t0;
    if (!r.ok) return { ok: false, status: r.status, ms, error: 'HTTP ' + r.status + ': ' + text.slice(0, 160) };
    try { return { ok: true, status: r.status, ms, json: JSON.parse(text) }; }
    catch (e) { return { ok: false, status: r.status, ms, error: '不是合法 JSON（前 120 字符）：' + text.slice(0, 120) }; }
  } catch (e) {
    const code = (e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || String(e);
    return { ok: false, status: 0, ms: Date.now() - t0, error: String(code) };
  } finally { clearTimeout(timer); }
}

/* ---------------------------------------------------------------- 归一化 */

/** 官方注册表响应 -> 统一条目。只认 packages[] 里 stdio 的，其余标不可装原因。 */
export function normalizeOfficial(json) {
  const out = [];
  for (const row of (json && json.servers) || []) {
    const s = row && row.server;
    if (!s || !s.name) continue;
    const pkgs = Array.isArray(s.packages) ? s.packages : [];
    const stdio = pkgs.find((p) => p && p.transport && p.transport.type === 'stdio');
    const remotes = Array.isArray(s.remotes) ? s.remotes : [];
    const required = stdio && Array.isArray(stdio.packageArguments)
      ? stdio.packageArguments.filter((a) => a && a.isRequired).map((a) => ({ name: a.name || '?', prompt: a.description || '', type: a.type || 'named', format: a.format || 'string', dflt: a.default }))
      : [];
    const rt = stdio ? String(stdio.registryType || '').toLowerCase() : '';
    const entry = {
      kind: 'mcp', id: s.name, title: s.title || s.name, description: s.description || '',
      version: (stdio && stdio.version) || s.version || '?', source: 'official',
      homepage: (s.repository && s.repository.url) || s.websiteUrl || null,
      pkg: stdio ? stdio.identifier : null, registryType: rt || null,
      installMethod: rt === 'pypi' ? 'uvx' : rt === 'npm' ? 'npx' : null,
      argsTemplate: [], requires: required,
      remotes: remotes.map((r) => ({ type: r.type, url: r.url })),
    };
    if (stdio) entry.installable = true;
    else {
      entry.installable = false;
      entry.blockReason = remotes.length
        ? '只有 remote 端点（' + remotes.map((r) => r.type).join('/') + '），本机不支持一键安装远端传输'
        : '注册表里没有 stdio 包';
    }
    out.push(entry);
  }
  return out;
}

/** npm / npmmirror 搜索响应 -> 统一条目。只留看着像 MCP 的包，避免把几十万个 npm 包倒给用户。 */
export function normalizeNpm(json, sourceId, registry) {
  const out = [];
  for (const o of (json && json.objects) || []) {
    const p = o && o.package;
    if (!p || !p.name) continue;
    const kw = Array.isArray(p.keywords) ? p.keywords : [];
    const looks = /mcp/i.test(p.name) || kw.some((k) => /mcp|model.?context.?protocol/i.test(String(k)));
    if (!looks) continue;
    const links = p.links || {};
    out.push({
      kind: 'mcp', id: p.name, title: p.name, description: p.description || '',
      version: p.version || '?', source: sourceId,
      homepage: links.npm || links.homepage || links.repository || null,
      pkg: p.name, registryType: 'npm', installMethod: 'npx', registry: registry || null,
      argsTemplate: [], requires: [], installable: true,
      downloadsMonthly: (o.downloads && o.downloads.monthly) || null,
      date: p.date || null,
      keywords: kw.slice(0, 8),
    });
  }
  return out;
}

/** GitHub 仓库 -> 目录条目（本身不可装；install 时会尝试解析包名） */
export function normalizeGithub(json) {
  const out = [];
  for (const r of (json && json.items) || []) {
    if (!r || !r.full_name) continue;
    out.push({
      kind: 'mcp', id: r.full_name, title: r.full_name, description: r.description || '',
      version: '?', source: 'github', homepage: r.html_url,
      pkg: null, registryType: null, installMethod: null, argsTemplate: [], requires: [],
      installable: false, probeInstallable: true,
      blockReason: 'GitHub 仓库不是可直接启动的包；install 时会读仓库里的 package.json / pyproject.toml 判断能否转成 npx / uvx',
      stars: r.stargazers_count || 0, language: r.language || null,
      topics: (r.topics || []).slice(0, 6), pushedAt: r.pushed_at || null,
    });
  }
  return out;
}

/** CSDN 搜索 -> doc 条目。响应结构没有公开文档，按「递归找 title+url 对象」宽松解析。 */
export function normalizeCsdn(json) {
  const out = [];
  const seen = new Set();
  const walk = (v, depth) => {
    if (!v || depth > 6 || out.length >= 60) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v !== 'object') return;
    const title = v.title || v.article_title || v.digest;
    const url = v.url || v.article_url || v.detail_url;
    if (typeof title === 'string' && typeof url === 'string' && /^https?:/.test(url) && title.length > 3) {
      const k = url.split('?')[0];
      if (!seen.has(k)) {
        seen.add(k);
        out.push({
          kind: DOC_KIND, id: k, title: title.slice(0, 120),
          description: String(v.description || v.summary || v.digest || '').slice(0, 200),
          version: '?', source: 'csdn', homepage: url,
          pkg: null, registryType: null, installMethod: null, argsTemplate: [], requires: [],
          installable: false, blockReason: '这是教程/文章，不是可安装的包；按文中步骤手工配置',
        });
      }
    }
    for (const key of Object.keys(v).slice(0, 40)) walk(v[key], depth + 1);
  };
  walk(json, 0);
  return out;
}

/* ---------------------------------------------------------------- 各源适配器 */

/** 官方 MCP registry */
export async function searchOfficial(q, opts) {
  const o = opts || {};
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 20));
  const u = new URL('https://registry.modelcontextprotocol.io/v0/servers');
  u.searchParams.set('limit', String(limit));
  if (q) u.searchParams.set('search', String(q));
  const key = 'official|' + u.toString();
  const hit = cacheGet(key, 60000);
  if (hit && !o.probe) return hit;
  const r = await httpJson(u.toString(), o);
  const res = r.ok
    ? { ok: true, url: u.toString(), ms: r.ms, items: normalizeOfficial(r.json) }
    : { ok: false, url: u.toString(), ms: r.ms, status: r.status, error: r.error, items: [] };
  return cacheSet(key, res);
}

/** npm（国际）与 npmmirror（国内镜像）共用一套搜索与归一化 */
export async function searchNpm(q, opts) {
  const o = opts || {};
  const srcId = o.source === 'npmmirror' ? 'npmmirror' : 'npm';
  const base = srcId === 'npmmirror' ? NPM_MIRROR : 'https://registry.npmjs.org';
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 20));
  const text = String(q || '').trim() || 'mcp';
  const u = new URL(base + '/-/v1/search');
  u.searchParams.set('text', /mcp/i.test(text) ? text : text + ' mcp');
  u.searchParams.set('size', String(limit));
  const key = srcId + '|' + u.toString();
  const hit = cacheGet(key, 60000);
  if (hit && !o.probe) return hit;
  const r = await httpJson(u.toString(), o);
  const res = r.ok
    ? { ok: true, url: u.toString(), ms: r.ms, items: normalizeNpm(r.json, srcId, srcId === 'npmmirror' ? NPM_MIRROR : null) }
    : { ok: false, url: u.toString(), ms: r.ms, status: r.status, error: r.error, items: [] };
  return cacheSet(key, res);
}

/** GitHub 仓库搜索（匿名 60/h，带 GITHUB_TOKEN 时 5000/h；搜索本身 10/min） */
export async function searchGithub(q, opts) {
  const o = opts || {};
  const limit = Math.min(50, Math.max(1, Number(o.limit) || 20));
  const kw = String(q || '').trim();
  const u = new URL('https://api.github.com/search/repositories');
  u.searchParams.set('q', kw ? kw + ' mcp in:name,description' : 'topic:mcp-server');
  u.searchParams.set('sort', 'stars');
  u.searchParams.set('order', 'desc');
  u.searchParams.set('per_page', String(limit));
  const headers = { accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  const key = 'github|' + u.toString();
  const hit = cacheGet(key, 120000);
  if (hit && !o.probe) return hit;
  const r = await httpJson(u.toString(), { ...o, headers });
  const res = r.ok
    ? { ok: true, url: u.toString(), ms: r.ms, items: normalizeGithub(r.json) }
    : { ok: false, url: u.toString(), ms: r.ms, status: r.status, error: r.error, items: [] };
  return cacheSet(key, res);
}

/**
 * awesome 目录的磁盘缓存：README 1.8MB，实测首次拉取 36 秒。
 * 若每轮搜索都等 36 秒，这个源就等于不可用 —— 所以拉过一次就落盘复用 12 小时，
 * 没有缓存时默认不拉（报 skipped 而不是拖慢其它 14 个源）。
 */
const AWESOME_TTL_MS = 12 * 3600 * 1000;
function awesomeCachePath(o) {
  if (!o.cacheDir) return null;
  return path.join(o.cacheDir, 'awesome.json');
}
function readAwesomeCache(o) {
  const fp = awesomeCachePath(o);
  if (!fp) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (!doc || !Array.isArray(doc.items) || !doc.items.length) return null;
    if (Date.now() - Number(doc.fetchedAt || 0) > AWESOME_TTL_MS) return null;
    return doc;
  } catch (e) { return null; }
}
function writeAwesomeCache(o, items) {
  const fp = awesomeCachePath(o);
  if (!fp) return;
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = fp + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ fetchedAt: Date.now(), items }), 'utf8');
    fs.renameSync(tmp, fp);
  } catch (e) { /* 缓存写失败不影响搜索 */ }
}

/** awesome-mcp-servers：读 README（1.8MB base64）再抽 markdown 链接行。目录源，不可装。 */
export async function searchAwesome(q, opts) {
  const o = opts || {};
  const key = 'awesome|readme';
  let doc = cacheGet(key, 600000);
  if (!doc) doc = readAwesomeCache(o);
  if (!doc && !o.fetchFull) {
    // 没缓存又没被显式要求拉全文：立刻返回，别让一个目录源把整轮搜索拖到 36 秒
    return {
      ok: true, url: 'https://github.com/' + AWESOME_REPO, ms: 0, items: [], skipped: true,
      note: 'awesome 目录未拉取（README 1.8MB，首次约 36 秒）；用 --source awesome 或点「拉取目录」启用，之后本地缓存 12 小时',
    };
  }
  if (!doc) {
    const headers = { accept: 'application/vnd.github+json' };
    if (process.env.GITHUB_TOKEN) headers.authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    const url = 'https://api.github.com/repos/' + AWESOME_REPO + '/readme';
    const r = await httpJson(url, { ...o, timeoutMs: o.timeoutMs || 20000, headers });
    if (!r.ok) return { ok: false, url, ms: r.ms, status: r.status, error: r.error, items: [] };
    // 1.8MB 的 README 走 contents API 会返回 encoding:"none" + 空 content（实测），
    // 必须改读 git/blobs/<sha>：那条通道支持到 100MB，且同样给 base64。
    const meta = r.json || {};
    let b64 = String(meta.content || '');
    if (!b64 && meta.sha) {
      const blobUrl = 'https://api.github.com/repos/' + AWESOME_REPO + '/git/blobs/' + meta.sha;
      const b = await httpJson(blobUrl, { ...o, timeoutMs: Math.max(60000, Number(o.timeoutMs) || 0), headers });
      if (!b.ok) return { ok: false, url: blobUrl, ms: b.ms, status: b.status, error: '读 blob 失败：' + b.error, items: [] };
      b64 = String((b.json && b.json.content) || '');
    }
    if (!b64) return { ok: false, url, ms: r.ms, status: r.status, error: 'README 内容为空（contents 与 blobs 都没拿到）', items: [] };
    const txt = Buffer.from(b64, 'base64').toString('utf8');
    const items = [];
    const seen = new Set();
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/\[([^\]\n]{2,90})\]\((https?:\/\/[^)\s]+)\)/);
      if (!m) continue;
      const title = m[1].replace(/\*\*/g, '').replace(/\u0060/g, '').trim();
      const link = m[2];
      if (!title || seen.has(link)) continue;
      seen.add(link);
      const rest = line.slice(line.indexOf(m[0]) + m[0].length).replace(/^\s*[-–—|:]\s*/, '').replace(/\|/g, ' ').trim();
      items.push({
        kind: 'mcp', id: title.slice(0, 80), title: title.slice(0, 90),
        description: rest.slice(0, 180), version: '?', source: 'awesome', homepage: link,
        pkg: null, registryType: null, installMethod: null, argsTemplate: [], requires: [],
        installable: false, blockReason: '目录条目：按 README 里的仓库说明手工配置；若能找到 npm/PyPI 包名，改用对应源安装',
      });
      if (items.length >= 4000) break;
    }
    writeAwesomeCache(o, items);
    doc = cacheSet(key, { ok: true, ms: r.ms, items, count: items.length });
  }
  const needle = String(q || '').trim().toLowerCase();
  const items = needle
    ? doc.items.filter((it) => (it.title + ' ' + it.description).toLowerCase().includes(needle))
    : doc.items;
  return { ok: true, url: 'https://github.com/' + AWESOME_REPO, ms: doc.ms, items: items.slice(0, Math.min(200, Number(o.limit) || 40)), total: items.length, note: 'awesome 目录共 ' + doc.count + ' 条' };
}

/** PyPI：只能按包名精确查（官方已关闭 JSON 搜索）。 */
export async function searchPypi(q, opts) {
  const o = opts || {};
  const name = String(q || '').trim();
  if (!name || /\s/.test(name)) {
    return { ok: true, url: 'https://pypi.org/pypi', ms: 0, items: [], note: 'PyPI 无公开搜索 API，只能按包名精确查：market search <包名> --source pypi' };
  }
  const u = 'https://pypi.org/pypi/' + encodeURIComponent(name) + '/json';
  const r = await httpJson(u, o);
  if (!r.ok) return { ok: false, url: u, ms: r.ms, status: r.status, error: r.status === 404 ? 'PyPI 上不存在包 ' + name : r.error, items: [] };
  const i = (r.json && r.json.info) || {};
  const urls = i.project_urls ? Object.keys(i.project_urls).map((k) => i.project_urls[k]) : [];
  return {
    ok: true, url: u, ms: r.ms, items: [{
      kind: 'mcp', id: i.name || name, title: i.name || name, description: i.summary || '',
      version: i.version || '?', source: 'pypi',
      homepage: urls[0] || i.home_page || i.package_url || null,
      pkg: i.name || name, registryType: 'pypi', installMethod: 'uvx',
      argsTemplate: [], requires: [], installable: true,
    }],
  };
}

/** Gitee：搜索必须带 token，否则官方恒返回 []（实测，不是解析错）。 */
export async function searchGitee(q, opts) {
  const o = opts || {};
  const token = process.env.GITEE_TOKEN;
  const limit = Math.min(50, Math.max(1, Number(o.limit) || 20));
  const url = 'https://gitee.com/api/v5/search/repositories';
  if (!token) return { ok: false, url, ms: 0, status: 401, error: '需要 GITEE_TOKEN（未认证时 Gitee 搜索 API 恒返回空数组）', items: [], needsCredential: 'GITEE_TOKEN' };
  const u = new URL(url);
  u.searchParams.set('q', String(q || 'mcp'));
  u.searchParams.set('per_page', String(limit));
  u.searchParams.set('access_token', token);
  const r = await httpJson(u.toString(), o);
  if (!r.ok) return { ok: false, url: u.toString(), ms: r.ms, status: r.status, error: r.error, items: [] };
  const items = (Array.isArray(r.json) ? r.json : []).map((x) => ({
    kind: 'mcp', id: x.full_name, title: x.full_name, description: x.description || '',
    version: '?', source: 'gitee', homepage: x.html_url,
    pkg: null, registryType: null, installMethod: null, argsTemplate: [], requires: [],
    installable: false, blockReason: 'Gitee 仓库不是可启动的包；按仓库 README 手工配置',
    stars: x.stargazers_count || 0,
  }));
  return { ok: true, url: u.toString(), ms: r.ms, items };
}

/** CSDN：国内教程源。返回 doc 条目（不可安装）。 */
export async function searchCsdn(q, opts) {
  const o = opts || {};
  const u = new URL('https://so.csdn.net/api/v3/search');
  u.searchParams.set('q', String(q || 'mcp 服务器'));
  u.searchParams.set('t', 'blog');
  u.searchParams.set('p', '1');
  const key = 'csdn|' + u.toString();
  const hit = cacheGet(key, 300000);
  if (hit && !o.probe) return hit;
  const r = await httpJson(u.toString(), o);
  const res = r.ok
    ? { ok: true, url: u.toString(), ms: r.ms, items: normalizeCsdn(r.json) }
    : { ok: false, url: u.toString(), ms: r.ms, status: r.status, error: r.error, items: [] };
  return cacheSet(key, res);
}

/** Glama：需 API key。 */
export async function searchGlama(q, opts) {
  const o = opts || {};
  const key = process.env.GLAMA_API_KEY;
  const url = 'https://glama.ai/api/mcp/v1/servers';
  if (!key) return { ok: false, url, ms: 0, status: 401, error: '需要 GLAMA_API_KEY（实测未带 key 返回 401 unauthorized）', items: [], needsCredential: 'GLAMA_API_KEY' };
  const u = new URL(url);
  u.searchParams.set('first', String(Math.min(50, Number(o.limit) || 20)));
  if (q) u.searchParams.set('query', String(q));
  const r = await httpJson(u.toString(), { ...o, headers: { authorization: 'Bearer ' + key } });
  if (!r.ok) return { ok: false, url: u.toString(), ms: r.ms, status: r.status, error: r.error, items: [] };
  const rows = (r.json && (r.json.servers || r.json.data)) || [];
  const items = rows.map((x) => ({
    kind: 'mcp', id: x.namespace ? x.namespace + '/' + x.slug : (x.slug || x.id || x.name),
    title: x.name || x.slug || '?', description: x.description || '',
    version: x.version || '?', source: 'glama',
    homepage: x.url || (x.repository && x.repository.url) || 'https://glama.ai/mcp/servers',
    pkg: null, registryType: null, installMethod: null, argsTemplate: [], requires: [],
    installable: false, blockReason: 'Glama 条目不含可执行包名；请按条目页面给的 npx/uvx 命令手工配置',
  }));
  return { ok: true, url: u.toString(), ms: r.ms, items };
}

/** 无法自动化的源：如实说明原因，别假装成功 */
function deadSource(id) {
  const meta = sourceById(id) || { id, label: id };
  if (meta.noApi) return { ok: false, url: meta.url, ms: 0, status: 0, noApi: true, error: meta.note, items: [] };
  const need = REQUIRED_CREDENTIALS[id];
  if (need && !process.env[need]) return { ok: false, url: meta.url, ms: 0, status: 401, error: '需要 ' + need, items: [], needsCredential: need };
  return { ok: false, url: meta.url, ms: 0, status: 0, error: meta.note || '该源未接入', items: [] };
}

const ADAPTERS = {
  official: searchOfficial,
  npm: (q, o) => searchNpm(q, { ...(o || {}), source: 'npm' }),
  npmmirror: (q, o) => searchNpm(q, { ...(o || {}), source: 'npmmirror' }),
  github: searchGithub,
  awesome: searchAwesome,
  pypi: searchPypi,
  gitee: searchGitee,
  csdn: searchCsdn,
  glama: searchGlama,
  smithery: () => deadSource('smithery'),
  pulsemcp: () => deadSource('pulsemcp'),
  docker: () => deadSource('docker'),
  modelscope: () => deadSource('modelscope'),
  'tencent-mcp': () => deadSource('tencent-mcp'),
  bailian: () => deadSource('bailian'),
};

/** 默认参与在线搜索的源（顺序即展示顺序） */
export const ONLINE_SOURCES = ['official', 'npm', 'npmmirror', 'github', 'pypi', 'awesome', 'csdn', 'gitee', 'glama', 'smithery', 'pulsemcp', 'docker', 'modelscope', 'tencent-mcp', 'bailian'];

/** 单源搜索。异常一律收成 {ok:false,error}，绝不让一个源拖垮整个市场。 */
export async function searchSource(id, q, opts) {
  const fn = ADAPTERS[id];
  if (!fn) return { id, ok: false, url: null, ms: 0, error: '未接入的源: ' + id, items: [] };
  try {
    const r = await fn(q, opts || {});
    return Object.assign({ id }, r);
  } catch (e) {
    return { id, ok: false, url: null, ms: 0, error: String((e && e.message) || e), items: [] };
  }
}

/** 单源探活：用最小的查询打一次，判定 ok / empty / auth / no-api / unreachable */
export async function probeSource(id, opts) {
  const o = opts || {};
  const meta = sourceById(id) || { id, label: id, region: '?' };
  if (id === 'bundled' || id === 'custom') return { id, label: meta.label, region: meta.region, status: 'ok', ms: 0, note: meta.note, count: 0 };
  if (meta.noApi) return { id, label: meta.label, region: meta.region, status: 'no-api', ms: 0, note: meta.note, url: meta.url };
  const need = REQUIRED_CREDENTIALS[id];
  if (need && !process.env[need]) return { id, label: meta.label, region: meta.region, status: 'auth', ms: 0, note: '需要 ' + need + '（未配置时按官方行为不可用）', url: meta.url, needsCredential: need };
  const r = await searchSource(id, o.q || 'filesystem', { ...o, limit: 2, probe: true, timeoutMs: o.timeoutMs || 9000 });
  let status = 'ok';
  if (!r.ok) status = r.status === 401 || r.status === 403 ? 'auth' : 'unreachable';
  else if (r.skipped) status = 'ok';
  else if (!(r.items || []).length) status = 'empty';
  return { id, label: meta.label, region: meta.region, status, ms: r.ms || 0, count: (r.items || []).length, error: r.error || null, note: r.note || null, url: r.url || meta.url };
}

/** 全部源并发探活 */
export async function probeAll(opts) {
  const o = opts || {};
  const ids = o.sources || ['bundled'].concat(ONLINE_SOURCES);
  const rows = await Promise.all(ids.map((id) => probeSource(id, o)));
  const by = (s) => rows.filter((r) => r.status === s).length;
  return {
    sources: rows, total: rows.length,
    ok: by('ok'), empty: by('empty'), auth: by('auth'), noApi: by('no-api'), unreachable: by('unreachable'),
    usable: by('ok') + by('empty'),
  };
}

/** 源优先级：同一个条目在多源出现时留最靠前的那条 */
const SOURCE_RANK = { bundled: 0, official: 1, npm: 2, pypi: 3, npmmirror: 4, github: 5, awesome: 6, gitee: 7, glama: 8, csdn: 20 };
export const rankOf = (s) => (SOURCE_RANK[s] == null ? 50 : SOURCE_RANK[s]);

/**
 * 多源并发搜索并合并。每个源独立超时、独立失败，结果里逐源报告状态 ——
 * 「哪个源挂了」必须可见，否则用户会以为全网只有 3 条。
 */
export async function searchAllSources(q, opts) {
  const o = opts || {};
  let ids = Array.isArray(o.sources) && o.sources.length ? o.sources.slice() : ONLINE_SOURCES.slice();
  if (o.region === 'cn' || o.region === 'intl') ids = ids.filter((id) => (sourceById(id) || {}).region === o.region);
  const wantKinds = Array.isArray(o.kinds) && o.kinds.length ? o.kinds : null;
  const results = await Promise.all(ids.map((id) => searchSource(id, q, { cacheDir: o.cacheDir, fetchFull: o.fetchFull, timeoutMs: o.timeoutMs, limit: o.limit || 20 })));
  const items = [];
  const sources = [];
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const r = results[i] || { ok: false, items: [], error: 'no result' };
    const meta = sourceById(id) || { label: id, region: '?' };
    const got = (r.items || []).filter((it) => !wantKinds || wantKinds.includes(it.kind));
    items.push(...got);
    let status = 'ok';
    if (!r.ok) status = r.needsCredential ? 'auth' : r.noApi ? 'no-api' : r.status === 401 || r.status === 403 ? 'auth' : 'unreachable';
    else if (r.skipped) status = 'ok';
    else if (!got.length) status = 'empty';
    sources.push({
      id, label: meta.label, region: meta.region, status, count: got.length, ms: r.ms || 0,
      skipped: !!r.skipped,
      error: r.error || null, note: r.note || (r.total != null ? '共 ' + r.total + ' 条' : null),
      url: r.url || meta.url, needsCredential: r.needsCredential || null,
    });
  }
  const seen = new Map();
  for (const it of items) {
    const k = it.kind + '::' + it.id;
    const prev = seen.get(k);
    if (!prev) { seen.set(k, it); continue; }
    if (rankOf(it.source) < rankOf(prev.source)) seen.set(k, it);
  }
  const merged = [...seen.values()].sort((a, b) => rankOf(a.source) - rankOf(b.source));
  return { q: q || '', items: merged, count: merged.length, sources };
}

/* ---------------------------------------------------------------- GitHub 仓库 -> 可装包 */

/** 读仓库里的 package.json / pyproject.toml，判断这个仓库能不能转成 npx / uvx。 */
export async function enhanceGithubEntry(entry, opts) {
  const o = opts || {};
  const full = String(entry.id || '');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(full)) return { ok: false, error: '不是 owner/repo 形式: ' + full };
  const headers = { accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  const base = 'https://api.github.com/repos/' + full + '/contents/';
  const readFile = async (name) => {
    const r = await httpJson(base + name, { ...o, headers });
    if (!r.ok) return null;
    const content = Buffer.from(String((r.json && r.json.content) || ''), 'base64').toString('utf8');
    return content || null;
  };

  const pj = await readFile('package.json');
  if (pj) {
    let doc = null;
    try { doc = JSON.parse(pj); } catch (e) { doc = null; }
    const name = doc && typeof doc.name === 'string' ? doc.name : null;
    if (name) {
      const nr = await httpJson('https://registry.npmjs.org/' + name.replace('/', '%2F'), { ...o, timeoutMs: 9000 });
      if (nr.ok) {
        const latest = (nr.json && nr.json['dist-tags'] && nr.json['dist-tags'].latest) || entry.version;
        return { ok: true, entry: { ...entry, pkg: name, registryType: 'npm', installMethod: 'npx', installable: true, probeInstallable: false, blockReason: null, resolvedFrom: 'github:package.json', version: latest } };
      }
      return { ok: false, error: '仓库 package.json 声明的包 ' + name + ' 在 npm 上不存在（未发布？）' };
    }
  }

  const py = await readFile('pyproject.toml');
  if (py) {
    const m = py.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
    const name = m ? m[1] : null;
    if (name) {
      const pr = await httpJson('https://pypi.org/pypi/' + encodeURIComponent(name) + '/json', { ...o, timeoutMs: 9000 });
      if (pr.ok) {
        const latest = (pr.json && pr.json.info && pr.json.info.version) || entry.version;
        return { ok: true, entry: { ...entry, pkg: name, registryType: 'pypi', installMethod: 'uvx', installable: true, probeInstallable: false, blockReason: null, resolvedFrom: 'github:pyproject.toml', version: latest } };
      }
      return { ok: false, error: '仓库 pyproject.toml 声明的包 ' + name + ' 在 PyPI 上不存在（未发布？）' };
    }
  }

  return { ok: false, error: '仓库里没有可识别的 package.json / pyproject.toml，或没有声明包名；请按 README 手工配置' };
}

/* ---------------------------------------------------------------- 精确解析：把一个 id 追到可装的包 */

const NPM_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** 按 npm 包名精确查（registry.npmjs.org/<name>），返回可装条目或 null */
export async function resolveNpmPackage(name, opts) {
  const o = opts || {};
  const nm = String(name || '').trim();
  if (!NPM_NAME_RE.test(nm) || nm.length > 214) return null;
  const reg = o.registry || 'https://registry.npmjs.org';
  const u = reg.replace(/\/$/, '') + '/' + nm.replace('/', '%2F');
  const r = await httpJson(u, { ...o, timeoutMs: o.timeoutMs || 9000 });
  if (!r.ok) return null;
  const j = r.json || {};
  const latest = (j['dist-tags'] && j['dist-tags'].latest) || null;
  if (!latest) return null;
  const desc = String((j.description || (j.versions && j.versions[latest] && j.versions[latest].description) || '')).slice(0, 200);
  return {
    kind: 'mcp', id: nm, title: nm, description: desc, version: latest,
    source: 'npm', homepage: (j.homepage || 'https://www.npmjs.com/package/' + nm),
    pkg: nm, registryType: 'npm', installMethod: 'npx', argsTemplate: [], requires: [],
    installable: true, blockReason: null, resolvedFrom: 'npm:exact',
  };
}

/** 把 mcp 类 id 依次追到 npm / PyPI / GitHub，返回第一个能装的 */
export async function resolveInSources(kind, id, opts) {
  const o = opts || {};
  const tried = [];
  if (kind !== 'mcp') return { ok: false, error: '只有 mcp 能按包名反查（skill/rule 来自内置清单或自定义源）', tried };

  const npm = await resolveNpmPackage(id, o);
  if (npm) { tried.push('npm:ok'); return { ok: true, entry: npm, via: 'npm' }; }
  tried.push('npm:miss');

  const py = await searchPypi(id, o);
  if (py.ok && (py.items || []).length) {
    tried.push('pypi:ok');
    return { ok: true, entry: py.items[0], via: 'pypi' };
  }
  tried.push('pypi:miss');

  if (REPO_RE.test(String(id)) && !String(id).startsWith('@')) {
    const stub = { kind: 'mcp', id, title: id, description: '', version: '?', source: 'github', homepage: 'https://github.com/' + id, pkg: null, registryType: null, installMethod: null, argsTemplate: [], requires: [], installable: false, blockReason: null };
    const up = await enhanceGithubEntry(stub, o);
    if (up.ok) { tried.push('github:ok'); return { ok: true, entry: up.entry, via: 'github' }; }
    tried.push('github:' + String(up.error || 'miss').slice(0, 60));
    return { ok: false, error: up.error, tried, suggestion: '这个仓库没有可直接运行的包；按 README 手工配置，或用 npm 上的等效包' };
  }
  tried.push('github:skip');
  return { ok: false, error: 'npm / PyPI 上都找不到 ' + id + '，也不是 owner/repo 形式的 GitHub 仓库', tried };
}
