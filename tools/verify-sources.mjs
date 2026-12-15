#!/usr/bin/env node
/**
 * sources.mjs 的离线验证：归一化、httpJson、awesome 缓存、聚合层的失败隔离。
 * 默认不打外网（只有 --online 才真探活），所以能进回归。
 *
 * 用法：node tools/verify-sources.mjs [--online]
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = await import(pathToFileURL(path.join(PKG, 'lib', 'sources.mjs')).href);
const ONLINE = process.argv.includes('--online');

let pass = 0; const fails = [];
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('ok   ' + name + (detail ? '   [' + detail + ']' : '')); }
  else { fails.push(name + (detail ? '   [' + detail + ']' : '')); console.log('FAIL ' + name + (detail ? '   [' + detail + ']' : '')); }
}

/* ---------- A. 元数据与凭据 ---------- */
check('SOURCE_LIST 有 17 条（含 bundled/custom）', SRC.SOURCE_LIST.length === 17, 'len=' + SRC.SOURCE_LIST.length);
const regions = new Set(SRC.SOURCE_LIST.map((s) => s.region));
check('region 只有 intl/cn/local', [...regions].every((r) => ['intl', 'cn', 'local'].includes(r)), [...regions].join(','));
check('ONLINE_SOURCES 不含 bundled/custom', !SRC.ONLINE_SOURCES.includes('bundled') && !SRC.ONLINE_SOURCES.includes('custom'));
check('ONLINE_SOURCES 每个 id 都在 SOURCE_LIST 里', SRC.ONLINE_SOURCES.every((id) => !!SRC.sourceById(id)), 'ok=' + SRC.ONLINE_SOURCES.length);
check('gitee/glama 是必需凭据', SRC.REQUIRED_CREDENTIALS.gitee === 'GITEE_TOKEN' && SRC.REQUIRED_CREDENTIALS.glama === 'GLAMA_API_KEY');
check('github 只是可选凭据（匿名实测可用）', !SRC.REQUIRED_CREDENTIALS.github && SRC.OPTIONAL_CREDENTIALS.github === 'GITHUB_TOKEN');
check('rankOf 顺序 bundled<official<npm<npmmirror<github<csdn<unknown',
  SRC.rankOf('bundled') === 0 && SRC.rankOf('official') === 1 && SRC.rankOf('npm') === 2 &&
  SRC.rankOf('npmmirror') === 4 && SRC.rankOf('github') === 5 && SRC.rankOf('csdn') === 20 && SRC.rankOf('nope') === 50);
check('no-api 源至少 3 个（modelscope/tencent-mcp/bailian）',
  SRC.SOURCE_LIST.filter((s) => s.noApi).length >= 3,
  SRC.SOURCE_LIST.filter((s) => s.noApi).map((s) => s.id).join(','));

/* ---------- B. 归一化（纯函数） ---------- */
const offStdio = SRC.normalizeOfficial({ servers: [{ server: {
  name: 'io.test/fs', title: 'FS', description: 'd', version: '1.2.3',
  packages: [{ registryType: 'npm', identifier: '@x/fs', version: '1.2.3', transport: { type: 'stdio' },
    packageArguments: [{ name: 'root', isRequired: true, description: '允许的目录' }, { name: 'opt', isRequired: false }] }],
} }] });
check('normalizeOfficial: stdio 包可装且 installMethod=npx',
  offStdio.length === 1 && offStdio[0].installable === true && offStdio[0].installMethod === 'npx',
  offStdio[0] ? offStdio[0].installMethod : 'null');
check('normalizeOfficial: 必填参数被抓出且可选参数不抓',
  offStdio[0].requires.length === 1 && offStdio[0].requires[0].name === 'root');
const offPy = SRC.normalizeOfficial({ servers: [{ server: { name: 'io.test/py', packages: [{ registryType: 'pypi', identifier: 'mcp-fs', transport: { type: 'stdio' } }] } }] });
check('normalizeOfficial: pypi → uvx', offPy[0].installMethod === 'uvx', offPy[0].installMethod);
const offRemote = SRC.normalizeOfficial({ servers: [{ server: { name: 'io.test/remote', remotes: [{ type: 'sse', url: 'https://x/sse' }], packages: [] } }] });
check('normalizeOfficial: 只有 remote 端点 → 不可装且给原因',
  offRemote[0].installable === false && /remote/.test(String(offRemote[0].blockReason)),
  String(offRemote[0].blockReason).slice(0, 40));
const npmJson = { objects: [
  { package: { name: '@a/mcp-filesystem', version: '1.0.0', keywords: [] } },
  { package: { name: 'plain-lib', version: '2.0.0', keywords: ['mcp', 'server'] } },
  { package: { name: 'unrelated', version: '3.0.0', keywords: ['web'] } },
] };
const npmItems = SRC.normalizeNpm(npmJson, 'npmmirror', 'https://registry.npmmirror.com');
check('normalizeNpm: 名字或 keywords 含 mcp 才留（3 → 2）', npmItems.length === 2, 'len=' + npmItems.length);
check('normalizeNpm: 带上 registry 以便运行器走镜像', npmItems[0].registry === 'https://registry.npmmirror.com');
const ghItems = SRC.normalizeGithub({ items: [{ full_name: 'o/r', description: 'x', stargazers_count: 12, topics: ['mcp'] }] });
check('normalizeGithub: 目录条目不可直接装但标记可探测',
  ghItems[0].installable === false && ghItems[0].probeInstallable === true && ghItems[0].stars === 12);
const csdnJson = { data: { list: [{ info: { title: 'MCP 入门', url: 'https://blog.csdn.net/x/1' } }, { x: { title: '深度解析', url: 'https://blog.csdn.net/x/2' } }] } };
const csdnItems = SRC.normalizeCsdn(csdnJson);
check('normalizeCsdn: 深层嵌套的 title+url 也能抽出', csdnItems.length === 2 && csdnItems.every((x) => x.kind === 'doc'), 'len=' + csdnItems.length);
// 标题 ≤3 字符按噪声丢弃（CSDN 的侧栏/首页会把「首页」「更多」这类链接混进结果）。这是有意行为，写成断言免得以后被当成漏解。
check('normalizeCsdn: 标题过短的噪声链接被丢弃', SRC.normalizeCsdn({ a: { title: '首页', url: 'https://blog.csdn.net/' } }).length === 0);

/* ---------- C. httpJson 的失败形态（本地 http 服务，不碰外网） ---------- */
const srv = http.createServer((req, res) => {
  if (req.url === '/ok') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"a":1}'); return; }
  if (req.url === '/404') { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"e":"nope"}'); return; }
  if (req.url === '/bad') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('not json'); return; }
  if (req.url === '/slow') { setTimeout(() => { try { res.writeHead(200); res.end('{}'); } catch (e) {} }, 5000); return; }
  res.writeHead(500); res.end();
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
const U = (p) => 'http://127.0.0.1:' + PORT + p;
const rOk = await SRC.httpJson(U('/ok'));
check('httpJson: 200+JSON → ok 且带 json', rOk.ok === true && rOk.json.a === 1 && rOk.status === 200);
const r404 = await SRC.httpJson(U('/404'));
check('httpJson: 404 → ok:false 带 status 与正文摘要，不抛', r404.ok === false && r404.status === 404 && /nope/.test(r404.error));
const rBad = await SRC.httpJson(U('/bad'));
check('httpJson: 非 JSON 正文 → 报「不是合法 JSON」而不是当成功', rBad.ok === false && /JSON/.test(rBad.error), rBad.error.slice(0, 30));
const t0 = Date.now();
const rSlow = await SRC.httpJson(U('/slow'), { timeoutMs: 1000 });
const slowMs = Date.now() - t0;
check('httpJson: 超时被 abort 且按时返回（不挂死）', rSlow.ok === false && slowMs < 3000, 'ms=' + slowMs + ' err=' + String(rSlow.error).slice(0, 30));
srv.close();

/* ---------- D. awesome 磁盘缓存：没缓存就跳过，有缓存就复用 ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-src-'));
SRC.clearCache();
const aw0 = await SRC.searchAwesome('fs', { cacheDir: tmp });
check('searchAwesome: 无缓存且未要求拉全文 → skipped 且 0 毫秒', aw0.ok === true && aw0.skipped === true && aw0.ms === 0, 'ms=' + aw0.ms);
check('searchAwesome: skipped 时给出该怎么启用的说明', /--source awesome|拉取目录|拉外部目录/.test(String(aw0.note)), String(aw0.note).slice(0, 40));
fs.mkdirSync(tmp, { recursive: true });
fs.writeFileSync(path.join(tmp, 'awesome.json'), JSON.stringify({ fetchedAt: Date.now(), items: [
  { kind: 'mcp', id: 'o/a', title: 'o/a', source: 'awesome', installable: false },
  { kind: 'mcp', id: 'o/b', title: 'o/b', source: 'awesome', installable: false },
  { kind: 'mcp', id: 'o/c', title: 'o/c', source: 'awesome', installable: false },
] }), 'utf8');
SRC.clearCache();
const aw1 = await SRC.searchAwesome('', { cacheDir: tmp });
check('searchAwesome: 命中磁盘缓存 → 3 条且不 skipped', aw1.items.length === 3 && !aw1.skipped, 'len=' + aw1.items.length);
const aw1q = await SRC.searchAwesome('b', { cacheDir: tmp });
check('searchAwesome: 关键词过滤作用在缓存内容上', aw1q.items.length === 1 && aw1q.items[0].id === 'o/b', 'len=' + aw1q.items.length);
fs.writeFileSync(path.join(tmp, 'awesome.json'), JSON.stringify({ fetchedAt: Date.now() - 13 * 3600 * 1000, items: [{ kind: 'mcp', id: 'o/old' }] }), 'utf8');
SRC.clearCache();
const aw2 = await SRC.searchAwesome('', { cacheDir: tmp });
check('searchAwesome: 超过 12 小时的缓存视为过期 → 回到 skipped', aw2.skipped === true, 'skipped=' + aw2.skipped);

/* ---------- E. 聚合层：不可用源不能拖垮整轮，且状态要如实 ---------- */
SRC.clearCache();
const t1 = Date.now();
const agg = await SRC.searchAllSources('', { sources: ['bailian', 'modelscope', 'tencent-mcp'], timeoutMs: 3000 });
const aggMs = Date.now() - t1;
check('searchAllSources: no-api 源直接标 no-api 且不打网络（<300ms）', agg.sources.every((s) => s.status === 'no-api') && aggMs < 300, 'ms=' + aggMs);
check('searchAllSources: 逐源状态带 label/region 便于展示', agg.sources.every((s) => s.label && s.region));
const authAgg = await SRC.searchAllSources('', { sources: ['gitee'], timeoutMs: 3000 });
const giteeRow = authAgg.sources[0];
check('searchAllSources: 未配 GITEE_TOKEN 时 gitee 标 auth 而不是 unreachable',
  giteeRow.status === 'auth', 'status=' + giteeRow.status + ' need=' + String(giteeRow.needsCredential || process.env.GITEE_TOKEN ? 'env-set' : ''));
const regAgg = await SRC.searchAllSources('', { sources: ['bailian', 'modelscope'], region: 'cn' });
check('searchAllSources: region=cn 只留 cn/local 源', regAgg.sources.every((s) => s.region === 'cn' || s.region === 'local'));
const intlAgg = await SRC.searchAllSources('', { sources: ['bailian', 'modelscope'], region: 'intl' });
check('searchAllSources: region=intl 把 cn 源全筛掉（不是留空壳）', intlAgg.sources.length === 0, 'len=' + intlAgg.sources.length);
check('searchAllSources: 未知源 id 报「未接入」而不是静默丢弃',
  (await SRC.searchSource('nonexistent', '', {})).ok === false,
  String((await SRC.searchSource('nonexistent', '', {})).error));

/* ---------- F. 探活（默认跳过，--online 才打） ---------- */
if (ONLINE) {
  const t2 = Date.now();
  const p = await SRC.probeAll({ timeoutMs: 9000, cacheDir: path.join(tmp, 'cache') });
  console.log('');
  console.log('探活 ' + (Date.now() - t2) + 'ms：ok=' + p.ok + ' empty=' + p.empty + ' auth=' + p.auth + ' no-api=' + p.noApi + ' unreachable=' + p.unreachable);
  p.sources.forEach((s) => console.log('  ' + s.id.padEnd(12) + s.status.padEnd(12) + (s.count != null ? s.count + ' 条' : '') + '  ' + (s.error || s.note || '')));
  check('探活: 每个源都有 status', p.sources.every((s) => typeof s.status === 'string' && s.status.length > 0));
  check('探活: 至少 5 个源可用', p.usable >= 5, 'usable=' + p.usable);
  check('探活: 不可达的源带 error/note 便于排查', p.sources.filter((s) => s.status === 'unreachable').every((s) => s.error || s.note));
} else {
  console.log('SKIP 探活（加 --online 才真打外网）');
}

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
console.log('');
console.log('SUMMARY ' + pass + '/' + (pass + fails.length) + (fails.length ? ' FAILED' : ' OK'));
if (fails.length) { fails.forEach((f) => console.log('  - ' + f)); process.exitCode = 1; }
