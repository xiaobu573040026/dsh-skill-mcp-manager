#!/usr/bin/env node
/** pstack-triad CLI — DSH 三域（规则/skill/MCP）一体化管理 · v0.1 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import { scanAll, crossProfileConflicts, scanLooseDir, HOST_BUNDLE_SKILLS, ALL_HOST_SKILLS } from '../lib/inventory.mjs';
import { summarizeSections } from '../lib/runtime-sections.mjs';
import { auditCost, diffBaseline, writeBaseline, planBackupPrune, estimateTokens } from '../lib/audit.mjs';
import { loadRules, renderRules } from '../plugin/index.js';
import { judgeRulesDrift, lastSectionEvent } from '../lib/rules-drift.mjs';

const HOME = process.env.USERPROFILE || process.env.HOME || os.homedir() || '';
const DSH = process.env.PSTACK_DSH_HOME || (HOME ? path.join(HOME, '.dsh') : '');
if (!DSH || !fs.existsSync(DSH)) { console.error('找不到 DSH_HOME：' + (DSH || '(空)') + '\n用 PSTACK_DSH_HOME 指定，或确认 ~/.dsh 存在。'); process.exit(2); }
const argv = process.argv.slice(2);
const cmd = argv[0] || 'help';
const flag = (n, d) => { const i = argv.indexOf('--' + n); return i > -1 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : d; };
const pad = (s, n) => String(s == null ? '' : s).padEnd(n).slice(0, n);
// 右补不截断：标识符（key / serverName）超过列宽时必须整条显示，否则用户复制到的是残缺 key
const padFull = (s, n) => String(s == null ? '' : s).padEnd(n);

function discoverRuleFiles(pstart, profiles) {
  const out = [];
  const seen = new Set();
  const add = (fp, scope, note) => {
    if (seen.has(fp)) return; seen.add(fp);
    let t = null; try { t = fs.readFileSync(fp, 'utf8'); } catch { return; }
    out.push({ scope, owner: 'user', profile: '(any)', path: fp, bytes: Buffer.byteLength(t), writeState: 'editable', complete: true, note });
  };
  add(path.join(DSH, 'AGENTS.md'), 'global', 'DSH_HOME');
  add(path.join(DSH, 'MEMORY.md'), 'global-memory', 'DSH_HOME');
  add(path.join(DSH, 'USER.md'), 'global-user', 'DSH_HOME');
  for (const p of profiles || []) for (const f of ['AGENTS.md', 'MEMORY.md', 'USER.md']) add(path.join(p.base, f), 'profile-' + f.replace('.md', ''), p.profile);
  add(path.join(HOME, 'AGENTS.md'), 'home', 'home dir');
  let d = path.resolve(pstart || process.cwd());
  for (let i = 0; i < 8; i++) {
    for (const f of ['AGENTS.md', 'CLAUDE.md']) add(path.join(d, f), i === 0 ? 'cwd' : 'ancestor', d);
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return out;
}

function build() {
  const profiles = scanAll(DSH);
  const skills = profiles.flatMap((p) => p.skills);
  const mcp = profiles.flatMap((p) => p.mcp);
  const rules = profiles.flatMap((p) => p.rules).concat(discoverRuleFiles(process.cwd(), profiles));
  const loose = scanLooseDir(path.join(DSH, 'plugins'));
  const plugins = profiles.flatMap((p) => p.plugins.map((x) => ({ ...x, profile: p.profile }))).concat(loose.plugins);
  const anomalies = profiles.flatMap((p) => p.anomalies.map((a) => ({ ...a, profile: p.profile })));
  const conflicts = crossProfileConflicts(profiles);
  const host = ALL_HOST_SKILLS.map((s) => ({ ...s, profile: '(host)' }));
  return {
    generatedAt: new Date().toISOString(), dsh: DSH,
    profiles: profiles.map((p) => ({ profile: p.profile, base: p.base, pkg: p.pkg ? p.pkg.name : null, patch: p.patch, pluginCount: p.plugins.length, entryCount: p.entries.length })),
    rules, skills: skills.concat(host.filter((h) => !skills.some((s) => s.name === h.name))), mcp, plugins, anomalies, conflicts,
    stats: { profiles: profiles.length, plugins: plugins.length, skills: skills.length + host.filter((h) => !skills.some((s) => s.name === h.name)).length, mcp: mcp.length, rules: rules.length, anomalies: anomalies.length, conflicts: conflicts.length },
  };
}

function printInventory(inv) {
  console.log('DSH @ ' + inv.dsh);
  console.log('profiles: ' + inv.stats.profiles + '  plugins: ' + inv.stats.plugins + '  skills: ' + inv.stats.skills + '  mcp: ' + inv.stats.mcp + '  rules: ' + inv.stats.rules);
  console.log('');
  const originCount = new Map();
  for (const x of inv.plugins) originCount.set(x.origin || '?', (originCount.get(x.origin || '?') || 0) + 1);
  console.log('plugin origin: ' + [...originCount].map(([k, v]) => k + '=' + v).join('  '));
  const scopeCount = new Map();
  for (const r of inv.rules) scopeCount.set(r.scope, (scopeCount.get(r.scope) || 0) + 1);
  console.log('rule scopes : ' + [...scopeCount].map(([k, v]) => k + '=' + v).join('  '));
  console.log('');
  for (const p of inv.profiles) console.log('  [' + p.profile + '] ' + (p.pkg || '-') + '  patch=' + (p.patch ? p.patch.bytes + 'B/' + p.patch.lines + 'L bak=' + p.patch.backups : 'MISSING') + '  entries=' + p.entryCount + '  plugins=' + p.pluginCount);
}

function table(rows, cols) {
  console.log(cols.map(([k, w]) => pad(k, w)).join(' '));
  console.log(cols.map(([k, w]) => '-'.repeat(w)).join(' '));
  for (const r of rows) console.log(cols.map(([k, w]) => pad(r[k], w)).join(' '));
}

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = flag('state') || process.env.PSTACK_STATE_DIR || path.join(PKG_ROOT, '.pstack-triad');
if (/%[0-9A-Fa-f]{2}/.test(STATE_DIR)) {
  console.error('拒绝执行：stateDir 含未解码的 %XX —— ' + STATE_DIR + '\n这通常是 new URL().pathname 未 decode 导致的路径污染，会让文件写到错误位置。');
  process.exit(2);
}

function rulesRendered() {
  try {
    const loaded = loadRules({ rulesFile: path.join(STATE_DIR, 'rules.json') });
    return renderRules(loaded.items, loaded.maxChars);
  } catch { return null; }
}

/**
 * 最后一条成功注册的 section 事件。doctor 原来只数「有几条规则」（rules-present），
 * 于是「rules.json 改了、宿主还没重载」这个最常见的漂移在体检里是隐形的 ——
 * verify.mjs 判 broken 的同时 doctor 报 EXIT=0，两个工具对同一状态给出相反结论。
 * 2026-12-11 投毒实测：text 加 6 个中文字 → verify broken 471 vs 489，doctor 仍 ok/0。
 */
function readEvents() {
  try { return fs.readFileSync(path.join(STATE_DIR, 'events.jsonl'), 'utf8'); } catch { return null; }
}

const inv = build();
// 规则域有两个来源：patch 行里声明的 prompt 键（静态、可枚举），以及插件运行时 ctx.inject(['systemPrompt']) 注册的段。
// 后者不在任何配置文件里，唯一落盘痕迹是本插件写的 section 事件 —— 不合并的话，真正生效的规则段一条都看不到。
try {
  const evText = fs.readFileSync(path.join(STATE_DIR, 'events.jsonl'), 'utf8');
  const rs = summarizeSections(evText);
  for (const s of rs.entries) {
    inv.rules.push({ profile: '(runtime)', scope: 'runtime-section', owner: s.owner, bytes: s.bytes, count: s.count, lastAt: (s.lastAt || '').replace('T', ' ').replace(/\.\d+Z$/, 'Z'), path: s.file, writeState: 'runtime', complete: false });
  }
  inv.runtimeSections = { entries: rs.entries.length, total: rs.total, bad: rs.bad };
  inv.stats.rules = inv.rules.length;
} catch { /* 没有 events.jsonl = 没有观测记录，不是坏 */ }
if (cmd === 'scan') {
  if (flag('json')) console.log(JSON.stringify(inv, null, 1)); else printInventory(inv);
} else if (cmd === 'list') {
  const what = argv[1] || 'skills';
  if (what === 'skills') {
    table(inv.skills, [['profile', 10], ['name', 26], ['source', 17], ['owner', 30], ['patch', 7], ['writeState', 13], ['complete', 9], ['path', 40]]);
    const unmentioned = inv.skills.filter((s) => s.source === 'plugin' && s.patchMentioned === false);
    console.log('');
    console.log('notice  patch 列只表示「profile 的 cordis.patch.yml 里有没有提到这个包」，不表示宿主装没装它：');
    console.log('        ' + (unmentioned.length ? unmentioned.length + ' 条没被提到（' + unmentioned.map((s) => s.name).join(', ') + '），其中有些确实生效（如经插件自带 bundle layer 或 includeDefaultRoots 装载的）' : '本 profile 每条都被提到'));
    console.log('        已知反例：modlens 有 SKILL.md、patch 无行、catalog 里也没有（文件存在但没生效）；ig5-* 8 个 patch 无行、catalog 里在（别的路径装载）');
    const hostRows = inv.skills.filter((s) => String(s.source).startsWith('host-'));
    if (hostRows.length) {
      console.log('');
      console.log('notice  ' + hostRows.length + ' 条来自宿主（host-bundle / host-default-root）：磁盘上没有 SKILL.md 路径，靠 lib/inventory.mjs:HOST_BUNDLE_SKILLS 登记，标 virtual / complete=false');
      console.log('notice  宿主的 includeDefaultRoots 会在运行时再注入别的默认 skill 根；对照表没登记的那些，本工具既看不到也数不到（见 docs/verification.md §29）');
    }
  }
  else if (what === 'mcp') table(inv.mcp, [['profile', 10], ['serverName', 14], ['transport', 10], ['owner', 30], ['id', 20], ['disabled', 9]]);
  else if (what === 'rules') {
    table(inv.rules, [['profile', 10], ['scope', 15], ['owner', 26], ['bytes', 7], ['count', 6], ['lastAt', 21], ['path', 52]]);
    const rs = inv.runtimeSections || { entries: 0, total: 0, bad: 0 };
    const stat = inv.rules.length - rs.entries;
    console.log('');
    console.log('notice  静态声明(patch 行 prompt 键) ' + stat + ' 段  |  运行时观测(events.jsonl 的 section 事件) ' + rs.entries + ' 段 / ' + rs.total + ' 次注册' + (rs.bad ? ' / 坏行 ' + rs.bad : ''));
    console.log('notice  其他插件用 ctx.inject([\'systemPrompt\'], …) 注册的段不进任何配置文件、也不写事件 —— 磁盘上无法枚举，只能在本会话的 system prompt 里看到。');
    console.log('notice  本机已知存在这类段的插件：sunder（运行时段 + 输出策略段）、dsh-autonomy（自治理层）、dsh-zh-thinking（中文思考）、mnemon（运行时记忆协议）；宿主另有内置 tools 说明段。这份清单靠人记录，不是自动发现。');
  }
  else if (what === 'plugins') table(inv.plugins, [['profile', 10], ['pkg', 38], ['version', 12], ['origin', 15], ['ownPatch', 9], ['skills', 40]]);
  else if (what === 'profiles') printInventory(inv);
  else { console.error('list <skills|mcp|rules|plugins|profiles>'); process.exit(2); }
} else if (cmd === 'conflicts') {
  const all = inv.conflicts.concat(inv.anomalies);
  if (!all.length) console.log('no conflicts / anomalies');
  for (const x of all) console.log('[' + (x.severity || 'warn') + '] ' + x.kind + ' ' + (x.key || x.id || x.path || '') + (x.where ? '  <- ' + x.where.join(' , ') : ''));
} else if (cmd === 'doctor') {
  const checks = [];
  for (const p of inv.profiles) {
    checks.push(['patch-exists:' + p.profile, p.patch ? 'ok' : 'FAIL', p.patch ? (p.patch.bytes + 'B') : '-']);
    checks.push(['backups:' + p.profile, p.patch && p.patch.backups > 0 ? 'ok' : 'warn', p.patch ? p.patch.backups : 0]);
  }
  checks.push(['skill-collisions', inv.conflicts.filter((c) => c.kind === 'skill-name-dup').length ? 'warn' : 'ok', inv.conflicts.filter((c) => c.kind === 'skill-name-dup').length]);
  checks.push(['mcp-collisions', inv.conflicts.filter((c) => c.kind === 'mcp-server-dup').length ? 'FAIL' : 'ok', inv.conflicts.filter((c) => c.kind === 'mcp-server-dup').length]);
  checks.push(['loader-id-dup', inv.conflicts.filter((c) => c.kind === 'loader-id-dup-in-profile').length ? 'broken' : 'ok', inv.conflicts.filter((c) => c.kind === 'loader-id-dup-in-profile').length]);
  checks.push(['cross-profile-id-reuse', 'info', inv.conflicts.filter((c) => c.kind === 'loader-id-cross-profile').length]);
  checks.push(['anomalies', inv.anomalies.length ? 'warn' : 'ok', inv.anomalies.length]);
  checks.push(['rules-present', inv.stats.rules ? 'ok' : 'info', inv.stats.rules]);
  {
    const d = judgeRulesDrift(rulesRendered(), lastSectionEvent(readEvents()));
    checks.push(['rules-drift', d.status, d.detail]);
  }
  // 用前缀统计宿主条目：原来只数 host-bundle 这一种来源，office 四条（host-default-root）不算，
  // 于是 audit 报 6 条宿主、doctor 报 2 条 —— 同一个事实两个数字（§22.2 的同类错误）。
  checks.push(['host-skills', 'info', inv.skills.filter((s) => String(s.source).startsWith('host-')).length]);
  table(checks, [['0', 26], ['1', 6], ['2', 40]]);
  const bad = checks.filter((c) => c[1] === 'broken');
  process.exitCode = bad.length ? 1 : 0;
} else if (cmd === 'where') {
  const q = argv[1];
  if (!q) { console.error('where <skill|serverName|id>'); process.exit(2); }
  const hitS = inv.skills.filter((s) => s.name === q || s.name.includes(q));
  const hitM = inv.mcp.filter((m) => m.serverName === q || m.serverName.includes(q));
  if (!hitS.length && !hitM.length) console.log('not found: ' + q);
  for (const s of hitS) console.log('skill ' + s.name + '\n  source=' + s.source + ' owner=' + s.owner + ' writeState=' + s.writeState + '\n  path=' + s.path);
  for (const m of hitM) console.log('mcp ' + m.serverName + '\n  transport=' + m.transport + ' id=' + m.id + ' profile=' + m.profile + '\n  command=' + (m.command || '') + '\n  args=' + (m.args || ''));
} else if (cmd === 'audit') {
  const rendered = rulesRendered();
  const a = auditCost(inv, { rulesFile: path.join(STATE_DIR, 'rules.json'), rendered: rendered === null ? undefined : rendered, stateDir: STATE_DIR });
  if (flag('json')) { console.log(JSON.stringify(a, null, 1)); }
  else {
    console.log('成本审计 @ ' + a.generatedAt + '   (' + a.basis + ')');
    console.log('');
    console.log('常驻（每轮都付）');
    console.log('  规则段   ' + pad(a.resident.ruleSection.bytes + 'B', 9) + ' ≈ ' + pad(a.resident.ruleSection.tokens, 6) + ' tok   (' + a.resident.ruleSection.rules + ' 条, 口径=' + a.resident.ruleSection.source + ')');
    console.log('  skill目录 ' + pad(a.resident.skillCatalog.count + ' 个', 9) + ' ≈ ' + pad(a.resident.skillCatalog.tokens, 6) + ' tok');
    console.log('  ───────────────────────────────');
    console.log('  合计     ' + pad('', 9) + '   ≈ ' + pad(a.resident.totalTokens, 6) + ' tok / 轮');
    console.log('');
    console.log('按需（用到才付）');
    console.log('  SKILL正文 ' + pad(a.onDemand.skillBodies.bytes + 'B', 9) + ' ≈ ' + pad(a.onDemand.skillBodies.tokens, 6) + ' tok   (' + a.onDemand.skillBodies.count + ' 个文件)');
    console.log('');
    console.log('MCP  ' + a.mcp.servers + ' 个 server (' + a.mcp.names.join(', ') + ')  schema 未计入：' + (a.mcp.counted ? '已计' : '静态拿不到'));
    console.log('');
    console.log('磁盘');
    for (const p of a.disk.patch) console.log('  [' + p.profile + '] patch ' + p.bytes + 'B/' + p.lines + 'L  entries=' + p.entries + '  备份=' + p.backups);
    console.log('  备份 own ' + a.disk.backupTotal.ownFiles + ' 个 / ' + Math.round(a.disk.backupTotal.ownBytes / 1024) + 'KB   他人 ' + a.disk.backupTotal.foreignFiles + ' 个 / ' + Math.round(a.disk.backupTotal.foreignBytes / 1024) + 'KB（不动）   state ' + a.disk.state.files + ' 文件 / ' + a.disk.state.bytes + 'B');
    console.log('');
    console.log('大户 TOP' + a.hotspots.length);
    for (const h of a.hotspots) console.log('  ' + pad(h.kind, 14) + ' ' + pad(h.name, 24) + ' ' + h.tokens + ' tok');
    if (a.findings.length) {
      console.log('');
      console.log('发现 ' + a.findings.length + ' 条');
      for (const f of a.findings) console.log('  [' + f.severity + '] ' + f.kind + '  ' + (typeof f.value === 'object' ? JSON.stringify(f.value) : f.value));
    }
    console.log('');
    console.log('注：' + a.caveat);
  }
} else if (cmd === 'drift') {
  if (flag('snapshot')) {
    const r = writeBaseline(inv, STATE_DIR, { reason: flag('reason') || 'cli' });
    console.log('基线已写入 ' + r.path + '  (' + r.bytes + 'B)');
  }
  const d = diffBaseline(inv, STATE_DIR);
  if (flag('json')) console.log(JSON.stringify(d, null, 1));
  else if (!d.hasBaseline) console.log('无基线：' + d.hint);
  else {
    console.log('漂移检查  since=' + d.since + ' (' + d.reason + ')  → ' + d.verdict.toUpperCase());
    // 打印方向与绝对值：只报 delta 会被误读成「现在多大」（1322 bytes 到底是当前大小还是增量，读的人分不清）。
    const sgn = (x) => (x > 0 ? '+' + x : String(x));
    for (const c of d.profileChanges) console.log('  [' + c.profile + '] ' + c.kind + (c.kind === 'patch-changed' ?
      '  sha8 ' + String(c.sha8.from).slice(0, 8) + '→' + String(c.sha8.to).slice(0, 8) +
      '  bytes ' + c.bytes.from + '→' + c.bytes.to + ' (' + sgn(c.bytes.delta) + ')' +
      '  entries ' + c.entries.from + '→' + c.entries.to + ' (' + sgn(c.entries.delta) + ')' : ''));
    if (d.skills.added.length) console.log('  skill + ' + d.skills.added.join(', '));
    if (d.skills.removed.length) console.log('  skill - ' + d.skills.removed.join(', '));
    if (d.mcp.added.length) console.log('  mcp   + ' + d.mcp.added.join(', '));
    if (d.mcp.removed.length) console.log('  mcp   - ' + d.mcp.removed.join(', '));
    if (d.verdict === 'clean') console.log('  没有变化');
  }
} else if (cmd === 'prune') {
  const keep = Number(flag('keep', 10)) || 10;
  const plan = planBackupPrune(inv, keep);
  const doIt = flag('yes') === true;
  console.log('备份清理规划 keep=' + plan.keep + '  可删 ' + plan.totalDrop + ' 个 / ' + Math.round(plan.totalBytesFreed / 1024) + 'KB');
  for (const p of plan.plan) if (p.total) console.log('  [' + p.profile + '] 共 ' + p.total + '  保留 ' + p.keep.length + '  删除 ' + p.drop.length);
  if (!doIt) { console.log('（只规划，未删除；确认后加 --yes）'); process.exitCode = 0; }
  else {
    let n = 0; let b = 0;
    for (const p of plan.plan) {
      const base = (inv.profiles.find((x) => x.profile === p.profile) || {}).base;
      if (!base) continue;
      for (const f of p.drop) {
        try { const st = fs.statSync(path.join(base, f)); fs.unlinkSync(path.join(base, f)); n += 1; b += st.size; } catch { /* 跳过 */ }
      }
    }
    console.log('已删除 ' + n + ' 个 / ' + Math.round(b / 1024) + 'KB');
  }
} else if (cmd === 'market') {
  // 市场：search / info / install / uninstall / list / update / check
  // 安装与卸载默认只给计划，加 --yes 才落盘 —— 与 prune 的约定一致（写 patch 不是读操作）。
  const sub = argv[1] && !argv[1].startsWith('--') ? argv[1] : 'list';
  const rest = argv.slice(2).filter((x) => !x.startsWith('--'));
  const dyn = (rel) => import(pathToFileURL(path.join(PKG_ROOT, rel)).href);
  const R = await dyn('lib/registry.mjs');
  const M = await dyn('lib/market.mjs');
  const common = { pkgRoot: PKG_ROOT, stateDir: STATE_DIR, profile: flag('profile') || 'desktop' };
  const parseKV = (name) => {
    const out = {};
    argv.forEach((x, i) => {
      if (x === '--' + name && argv[i + 1] && !argv[i + 1].startsWith('--')) {
        const kv = argv[i + 1]; const at = kv.indexOf('=');
        if (at > 0) out[kv.slice(0, at)] = kv.slice(at + 1);
      }
    });
    return out;
  };
  const parseList = (name) => {
    const out = [];
    argv.forEach((x, i) => { if (x === '--' + name && argv[i + 1] && !argv[i + 1].startsWith('--')) out.push(argv[i + 1]); });
    return out;
  };
  const splitRef = (s) => {
    const t = String(s || '').trim();
    if (!t) return null;
    // kind 只认白名单三值。早先这里写 [a-z]+，于是 owner/repo 里的 owner 会被当成 kind
    // （"mark3labs/mcp-filesystem-server" 的 owner 含数字，直接判 null 报用法错），
    // @scope/name 这种 npm 包名也被判非法 —— 两个都是真 bug。
    const m = t.match(/^(mcp|skill|rule)[:\/](.+)$/i);
    if (m) return { kind: m[1].toLowerCase(), id: m[2] };
    if (/^@[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(t)) return { kind: 'mcp', id: t };  // scoped npm 包
    if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(t)) return { kind: 'mcp', id: t };    // owner/repo
    if (/^[A-Za-z0-9._-]+$/.test(t)) return { kind: 'mcp', id: t };                       // 单名
    return null;
  };

  if (sub === 'sources') {
    // 源清单与探活：market sources 只看元数据，--probe 真打一次网络
    const SRC = await dyn('lib/sources.mjs');
    const cacheDir = path.join(STATE_DIR, 'cache');
    const probe = flag('probe') === true;
    let rows;
    if (probe) {
      const p = await SRC.probeAll({ timeoutMs: Number(flag('timeout', 9000)) || 9000, cacheDir });
      rows = p.sources.map((r) => ({ ...r, kinds: (SRC.sourceById(r.id) || {}).kinds, source: r.id }));
    } else {
      rows = SRC.SOURCE_LIST.map((s) => ({
        id: s.id, label: s.label, region: s.region, status: s.noApi ? 'no-api' : (s.installable ? 'ok' : 'ok'),
        url: s.url, kinds: s.kinds, note: s.note, needsCredential: (SRC.REQUIRED_CREDENTIALS || {})[s.id] || null,
      }));
    }
    // 字段名与 /market/sources 保持一致（都用 sources）：同一概念两个名字，调用方迟早按错名字取值
    if (flag('json')) console.log(JSON.stringify({ probe, count: rows.length, sources: rows }, null, 1));
    else {
      console.log((probe ? '探活' : '清单') + '  共 ' + rows.length + ' 个源' + (probe ? '' : '（加 --probe 真打网络）'));
      console.log('');
      for (const r of rows) {
        const st = pad(r.status || '?', 12);
        const rg = pad(r.region || '?', 5);
        const ms = probe ? pad(String((r.ms || 0) + 'ms'), 8) : '';
        const cnt = probe && r.count != null ? 'n=' + pad(String(r.count), 4) : '';
        console.log('  ' + st + rg + pad(r.id, 14) + ms + cnt + String(r.note || '').slice(0, 70));
      }
      console.log('');
      console.log('搜：market search <关键词> --source official,npm --region cn   |   拉目录：market search <关键词> --source awesome --slow');
    }
  } else if (sub === 'search') {
    const q = rest[0] || '';
    const kinds = flag('kind') ? [String(flag('kind'))] : undefined;
    const sv = flag('source');
    const srcs = sv && sv !== true ? String(sv).split(',').map((x) => x.trim()).filter(Boolean) : undefined;
    const rg = flag('region');
    if (rg && rg !== true && !['cn', 'intl'].includes(String(rg))) { console.error('--region 只能是 cn 或 intl'); process.exit(2); }
    const r = await R.searchAll({
      q, kinds, sources: srcs, region: rg && rg !== true ? String(rg) : undefined,
      fetchFull: flag('slow') === true,
      pkgRoot: PKG_ROOT, stateDir: STATE_DIR, online: flag('offline') !== true, limit: Number(flag('limit', 20)) || 20,
    });
    if (flag('json')) console.log(JSON.stringify(r, null, 1));
    else {
      const st = (s) => s.id + ':' + (s.status || (s.ok ? 'ok' : 'err')) + (s.count ? '(' + s.count + ')' : '');
      console.log('搜索 \'' + q + '\'  → ' + r.count + ' 条');
      console.log('源：' + r.sources.map(st).join('  '));
      if (r.offline.length) console.log('不可用：' + r.offline.join(', '));
      console.log('');
      for (const it of r.items) {
        const tag = it.installable === false ? '[不可装] ' + (it.blockReason || '') : '';
        console.log('  ' + pad(it.kind, 6) + ' ' + pad(it.id, 44) + ' ' + pad(it.version || '?', 12) + ' ' + pad(it.source, 12) + tag);
        if (it.description) console.log('         ' + String(it.description).slice(0, 110));
      }
      if (!r.count) console.log('  （无结果）');
      console.log('');
      console.log('装：pstack-triad market install mcp/<id> --yes');
    }
  } else if (sub === 'info') {
    const ref = splitRef(rest[0]);
    if (!ref) { console.error('info <kind>/<id>，例如 info mcp/filesystem'); process.exit(2); }
    const r = await R.resolveEntry(ref.kind, ref.id, { q: ref.id, pkgRoot: PKG_ROOT, stateDir: STATE_DIR, online: flag('offline') ? false : undefined });
    if (!r.ok) { console.error(r.error); process.exit(1); }
    const e = r.entry;
    console.log(e.kind + '/' + e.id + '  v' + (e.version || '?') + '  [' + e.source + ']' + (r.via ? '  经 ' + r.via : ''));
    if (r.fuzzy) console.log('注意：这是模糊匹配（不是精确 id 命中），确认是不是你要的那个');
    if (r.tried && r.tried.length) console.log('已试：' + r.tried.join(' → '));
    console.log(e.title || '');
    console.log('');
    if (e.description) console.log(e.description);
    if (e.pkg) console.log('pkg    ' + e.pkg);
    if (e.args) console.log('args   ' + JSON.stringify(e.args));
    if (e.requires && e.requires.length) {
      console.log('必填   ' + e.requires.map((x) => x.name + (x.env ? '(env)' : '')).join(', '));
      for (const x of e.requires) console.log('         ' + x.name + '  ' + (x.prompt || ''));
    }
    if (e.installable === false) console.log('不可装：' + e.blockReason);
    if (e.homepage) console.log('主页   ' + e.homepage);
  } else if (sub === 'install') {
    const ref = splitRef(rest[0]);
    if (!ref) { console.error('install <kind>/<id> [--var k=v] [--env K=V] [--as name] [--profile p] [--yes]'); process.exit(2); }
    const r = await R.resolveEntry(ref.kind, ref.id, { q: ref.id, pkgRoot: PKG_ROOT, stateDir: STATE_DIR });
    if (!r.ok) { console.error(r.error); process.exit(1); }
    const plan = M.planInstall(r.entry, { ...common, vars: parseKV('var'), env: parseList('env'), serverName: flag('as') });
    if (!plan.ok) { console.error('不能装：' + (plan.error || plan.blockReason)); if (plan.missing) for (const m of plan.missing) console.error('  缺 ' + m.name + ' — ' + m.prompt); process.exit(1); }
    console.log('计划：' + plan.kind + '/' + plan.id + ' v' + plan.version + ' → profile ' + plan.profile + (r.via ? '   （经 ' + r.via + (r.fuzzy ? '，模糊匹配' : '') + '）' : ''));
    if (plan.method) console.log('运行器：' + plan.method + (plan.registry ? '（镜像 ' + plan.registry + '）' : '') + ' → ' + plan.command + ' ' + plan.args.join(' '));
    for (const s of plan.steps) console.log('  · ' + s.human);
    for (const wr of plan.warnings) console.log('  ! ' + wr);
    if (plan.preview) {
      console.log('');
      console.log('将要写入的内容：');
      console.log(plan.preview.split('\n').slice(0, 24).map((l) => '  ' + l).join('\n'));
      if (plan.preview.split('\n').length > 24) console.log('  …（共 ' + plan.preview.split('\n').length + ' 行）');
    }
    if (flag('yes') !== true) { console.log(''); console.log('（只给计划，未落盘；确认后加 --yes）'); process.exitCode = 0; }
    else {
      const ins = M.install(r.entry, { ...common, vars: parseKV('var'), env: parseList('env'), serverName: flag('as'), force: flag('force') === true });
      if (!ins.ok) { console.error('安装失败 [' + (ins.failedAt || '') + ']：' + ins.error + (ins.rolledBack ? '  已回滚: ' + ins.rolledBack.join(',') : '')); process.exit(1); }
      console.log('');
      console.log('已装 ' + ins.item.key + ' @ ' + ins.item.profile + '  台账 ' + ins.ledger + '（' + ins.count + ' 条）');
      console.log('注：' + ins.note);
    }
  } else if (sub === 'uninstall') {
    const key = String(flag('key') || rest[0] || '').replace('/', ':');
    if (!key) { console.error('uninstall <kind:id> [--yes]'); process.exit(2); }
    const list = M.listInstalled({ ...common });
    // 先按 key 找，再退回按 serverName / skill 目录名找：list 里显示的是 key，但用户更可能记块名
    const hit = list.items.find((it) => it.key === key)
      || list.items.find((it) => it.spec && it.spec.serverName === key)
      || list.items.find((it) => it.id === key.replace(/^[a-z]+:/, ''));
    if (!hit) { console.error('台账里没有 ' + key + '（现有：' + (list.items.map((i) => i.key).join(', ') || '空') + '）'); process.exit(1); }
    console.log('将卸载 ' + hit.key + '  v' + hit.version + ' @ ' + hit.profile + '（' + hit.state.state + '）');
    if (flag('yes') !== true) { console.log('（只给计划，未落盘；确认后加 --yes）'); process.exitCode = 0; }
    else {
      const un = M.uninstall(hit.key, { ...common });
      if (!un.ok) { console.error('卸载失败：' + un.error); process.exit(1); }
      console.log('已移除：' + un.removed.join(', ') + '  台账剩 ' + un.count + ' 条');
      console.log('注：宿主需要重启才会真正停用');
    }
  } else if (sub === 'list') {
    const l = M.listInstalled({ ...common, profile: flag('all') ? undefined : common.profile });
    if (flag('json')) console.log(JSON.stringify(l, null, 1));
    else {
      console.log('已装 ' + l.count + ' 条（healthy ' + l.healthy + ' / ghost ' + l.ghost + ' / broken ' + l.broken + '）  台账 ' + l.path);
      if (!l.count) console.log('  （空：pstack-triad market search 找条目）');
      for (const it of l.items) {
        const st = it.state.state === 'ok' ? 'ok  ' : it.state.state === 'missing' ? 'GHOST' : it.state.state.toUpperCase();
        console.log('  ' + pad(st, 6) + ' ' + padFull(it.key, 34) + ' v' + pad(it.version, 10) + ' ' + pad(it.profile, 9) + ' ' + it.source + (it.state.detail ? '   ' + it.state.detail : ''));
      }
    }
  } else if (sub === 'check') {
    const c = await M.checkUpdates({ ...common, online: flag('offline') !== true });
    if (flag('json')) console.log(JSON.stringify(c, null, 1));
    else {
      console.log('检查 ' + c.checked + ' 条，可更新 ' + c.updates + ' 条');
      for (const x of c.items) console.log('  ' + pad(x.status, 8) + ' ' + padFull(x.key, 34) + ' ' + x.installed + ' → ' + (x.latest || '?') + (x.note ? '   ' + x.note : '') + (x.state !== 'ok' ? '   [实况:' + x.state + ']' : ''));
    }
  } else if (sub === 'update') {
    const one = rest[0] ? String(rest[0]).replace('/', ':') : null;
    if (!one && flag('all') !== true) { console.error('update <kind:id> | --all [--yes]'); process.exit(2); }
    const targets = one ? [one] : M.listInstalled({ ...common }).items.map((i) => i.key);
    if (flag('yes') !== true) { console.log('将更新：' + targets.join(', ')); console.log('（只给计划，未落盘；确认后加 --yes）'); process.exitCode = 0; }
    else {
      let bad = 0;
      for (const k of targets) {
        const up = await M.update(k, { ...common });
        console.log((up.ok ? 'ok   ' : 'FAIL ') + k + (up.ok ? '  ' + up.from + ' → ' + up.to : '  ' + up.error));
        if (!up.ok) bad += 1;
      }
      if (bad) process.exitCode = 1;
    }
  } else {
    console.error('market <search|info|install|uninstall|list|check|update>');
    process.exit(2);
  }
} else if (cmd === 'export') {
  const out = argv[1] || 'inventory.json';
  fs.writeFileSync(out, JSON.stringify(inv, null, 1));
  console.log('written ' + out + '  (' + Buffer.byteLength(JSON.stringify(inv)) + ' bytes)');
} else {
  console.log(['pstack-triad — 技能 MCP 管理 (v0.5.0)', '', 'usage: pstack-triad <command>', '', '  scan [--json]        全景摘要', '  list skills|mcp|rules|plugins|profiles', '  conflicts            冲突与异常', '  doctor               体检（FAIL 时退出码 1）', '  where <name>         反查来源', '  export [file]        导出 inventory.json', '  audit [--json]       成本审计（常驻/按需分开算，含自动发现）', '  drift [--snapshot]   基线漂移检查（--snapshot 先建基线）', '  prune [--keep N] [--yes]  备份清理（默认只规划）',
    '  market search [q] | info | install | uninstall | list | check | update',
    '                      市场：三方源（内置/MCP官方/自定义URL）搜装卸更新，默认只给计划', '  --state <dir>        指定 .pstack-triad 目录（默认 pkg 根上一级）', ''].join('\n'));
}