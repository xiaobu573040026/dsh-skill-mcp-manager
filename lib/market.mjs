/** pstack-triad/lib/market.mjs — 市场动作层（搜索之上，落盘之下）
 *
 * 职责：把一条远程/内置条目翻译成既有的 runAction 调用，并管台账。
 * 安全边界不在这里重写 —— 只动自家 managed block、写前备份、写后回读断言、失败还原，
 * 全部复用 lib/actions.mjs。这一层只多做两件事：
 *   1. 安装前可预览（要写什么、缺什么参数、会不会撞名）；
 *   2. 装完记台账，且每次列表都回头核对真实状态（台账说装了但 patch 里没有 → 标记 ghost）。
 *      这一条是被 drift 误报教出来的：只信自己写的记录，迟早和现实分叉。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { profileDir, profileNames, read } from './common.mjs';
import { runAction, ctxOf, renderMcpBlock, renderSkillBlock } from './actions.mjs';
import { parsePatch } from './inventory.mjs';
import * as R from './registry.mjs';

export const LEDGER_FILE = 'installed.json';
export const SKILL_PROVIDER = 'pstack-market';
export const SKILL_PKG = 'pstack-market-skills';
const LEDGER_VERSION = 1;

const fp = (o) => crypto.createHash('sha256').update(JSON.stringify(o || {})).digest('hex').slice(0, 12);
const nz = (v) => (v == null ? '' : String(v));

/* ------------------------------------------------------------------ 台账 */

export function ledgerPath(stateDir) { return path.join(stateDir, LEDGER_FILE); }

export function loadLedger(stateDir) {
  const p = ledgerPath(stateDir);
  try {
    const doc = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!Array.isArray(doc.items)) doc.items = [];
    if (!Array.isArray(doc.history)) doc.history = [];
    doc.version = doc.version || LEDGER_VERSION;
    return { ok: true, path: p, ledger: doc };
  } catch {
    return { ok: true, path: p, ledger: { version: LEDGER_VERSION, items: [], history: [] } };
  }
}

export function saveLedger(stateDir, ledger) {
  const p = ledgerPath(stateDir);
  fs.mkdirSync(stateDir, { recursive: true });
  const doc = { version: LEDGER_VERSION, updatedAt: new Date().toISOString(), items: ledger.items || [], history: (ledger.history || []).slice(-200) };
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1) + '\n', 'utf8');
  fs.renameSync(tmp, p);
  return { ok: true, path: p, items: doc.items.length };
}

function pushHistory(ledger, step) {
  ledger.history = ledger.history || [];
  ledger.history.push({ ...step, at: new Date().toISOString() });
}

/* -------------------------------------------------------- 平台与运行器探测 */

/** 本机找 uvx：PATH + ~/.local/bin（uv 的默认安装位置，常常不在 PATH 里）。 */
let UVX_BIN;
export function detectUvx() {
  if (UVX_BIN !== undefined) return UVX_BIN;
  const win = process.platform === 'win32';
  const names = win ? ['uvx.exe', 'uvx.cmd', 'uvx.bat', 'uvx'] : ['uvx'];
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const home = process.env.USERPROFILE || process.env.HOME || '';
  if (home) dirs.push(path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin'));
  const cands = [];
  for (const d of dirs) for (const n of names) cands.push(path.join(d, n));
  for (const c of cands) {
    try { if (fs.statSync(c).isFile()) { UVX_BIN = c; return c; } } catch (e) { /* 继续找 */ }
  }
  UVX_BIN = null;
  return null;
}

/**
 * installMethod -> 本机运行器。
 *  - npx：npm 包；若条目带 registry（npmmirror 镜像）就加 --registry，装的是同一份包、走国内加速。
 *  - uvx：PyPI 包；版本用 == 而不是 @（uvx/PyPI 的语法）。
 * 以前这里对 pypi 一律拒绝，理由「本机没验证过 uvx」——现在实测本机有 uvx.exe，改为真探测。
 */
export function runnerFor(entry) {
  const e = entry || {};
  const method = nz(e.installMethod).toLowerCase() || (nz(e.registryType).toLowerCase() === 'pypi' ? 'uvx' : 'npx');
  if (method === 'uvx') {
    const bin = detectUvx();
    if (!bin) return { ok: false, reason: '这个条目是 PyPI 包，需要 uvx：pip install uv 或 winget install astral-sh.uv' };
    return { ok: true, command: bin, prefix: [], joinSep: '==', method: 'uvx' };
  }
  const win = process.platform === 'win32';
  const base = win ? 'npx.cmd' : 'npx';
  const reg = nz(e.registry).trim();
  const prefix = reg ? ['--registry', reg, '-y'] : ['-y'];
  return { ok: true, command: base, prefix, joinSep: '@', method: 'npx', registry: reg || null };
}

/** 一条 mcp 条目的真实 command/args（不拼 shell，全部走 argv 数组） */
export function mcpSpecOf(entry, opts) {
  const o = opts || {};
  const r = runnerFor(entry);
  if (!r.ok) return { ok: false, error: r.reason };
  const pkg = nz(entry.pkg);
  if (!pkg) return { ok: false, error: '条目没有 pkg 字段，无法确定要装什么' };
  const ver = nz(entry.version);
  const sep = r.joinSep || '@';
  const spec = pkg + (ver && ver !== '?' ? sep + ver : '');
  const extra = R.fillArgs(entry.argsTemplate || entry.args || [], o.vars || {});
  const args = (r.prefix || []).concat([spec], extra);
  const env = Array.isArray(o.env) ? o.env.slice() : [];
  return { ok: true, command: nz(o.command) || r.command, args, env, method: r.method, registry: r.registry || null };
}

/** 缺哪些必填项（占位符没填、或 env 类参数没给） */
export function missingOf(entry, opts) {
  const o = opts || {};
  const vars = o.vars || {};
  const missing = [];
  const tpl = entry.argsTemplate || entry.args || [];
  for (const ph of R.placeholdersOf(tpl)) {
    if (vars[ph] == null || vars[ph] === '') missing.push({ name: ph, type: 'arg', prompt: (entry.requires || []).find((r) => r.name === ph)?.prompt || '必填参数' });
  }
  for (const rg of entry.requires || []) {
    if (rg.env && !(Array.isArray(o.env) && o.env.some((kv) => kv.split('=')[0] === rg.name))) missing.push({ name: rg.name, type: 'env', prompt: rg.prompt || '环境变量' });
  }
  return missing;
}

/* ------------------------------------------------------------------ 预览 */

function patchOf(profile) {
  const c = ctxOf(profile);
  return { c, txt: read(c.patchPath) || '' };
}

function mcpNameTaken(profile, name) {
  const { txt } = patchOf(profile);
  return parsePatch(txt).filter((e) => e.kind === 'mcp').some((e) => e.config && e.config.serverName === name);
}

/** 计划：不写盘。返回要执行的步骤与将要写入的片段，供 UI 展示与用户确认。 */
export function planInstall(entry, opts) {
  const o = opts || {};
  const profile = o.profile || 'desktop';
  if (!profileNames().includes(profile)) return { ok: false, error: 'profile not found: ' + profile };
  if (!entry || !entry.kind) return { ok: false, error: '缺少条目' };
  const base = { ok: true, kind: entry.kind, id: entry.id, title: entry.title || entry.id, version: entry.version || '?', source: entry.source || '?', profile, steps: [], warnings: [], requires: entry.requires || [], missing: [] };
  if (entry.installable === false) return { ...base, ok: false, blockReason: entry.blockReason || '该条目不可一键安装' };

  if (entry.kind === 'mcp') {
    const missing = missingOf(entry, o);
    if (missing.length) return { ...base, ok: false, missing, error: '缺必填项：' + missing.map((m) => m.name).join(', ') };
    const spec = mcpSpecOf(entry, o);
    if (!spec.ok) return { ...base, ok: false, error: spec.error };
    const serverName = nz(o.serverName) || nz(entry.id).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 32); // 与 DSH config.ts:26 的 32 字符上限一致
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(serverName)) return { ...base, ok: false, error: 'serverName 非法（DSH 只允许 [A-Za-z0-9_-] 且 ≤32 字符）: ' + serverName };
    if (mcpNameTaken(profile, serverName)) return { ...base, ok: false, error: '冲突：profile ' + profile + ' 里已有 serverName=' + serverName + '（换个名字或先卸载）' };
    let preview = '';
    try {
      const tailNl = true;
      preview = renderMcpBlock({ serverName, transport: 'stdio', command: spec.command, args: spec.args, env: spec.env }, tailNl);
    } catch (e) {
      return { ...base, ok: false, error: '预览生成失败：' + String((e && e.message) || e) };
    }
    base.serverName = serverName;
    base.command = spec.command;
    base.args = spec.args;
    base.method = spec.method || null;
    base.registry = spec.registry || null;
    base.envNames = spec.env.map((kv) => kv.split('=')[0]);
    base.preview = preview;
    base.steps.push({ op: 'mcp.add', human: '写入 mcp 块 ' + serverName + '（' + spec.command + ' ' + spec.args.join(' ') + '）', body: { serverName, transport: 'stdio', command: spec.command, args: spec.args, env: spec.env, profile } });
    base.fingerprint = fp({ k: 'mcp', serverName, command: spec.command, args: spec.args, env: spec.env });
    if (spec.env.length) base.warnings.push('环境变量值会明文落在 patch 里：' + spec.env.map((kv) => kv.split('=')[0]).join(', '));
    return base;
  }

  if (entry.kind === 'skill') {
    const sid = nz(entry.id);
    // id 要拼进文件系统路径：含 .. 就能写到 skills/ 之外，含分隔符同理。先挡在这里。
    if (!/^[A-Za-z0-9_.-]+$/.test(sid) || sid.includes('..') || sid === '.' || sid === '-') {
      return { ...base, ok: false, error: 'skill id 非法（只允许 [A-Za-z0-9_.-]，且不能含 ..）：' + JSON.stringify(sid) };
    }
    const files = Array.isArray(entry.files) ? entry.files : [];
    if (!files.some((f) => f && f.path === 'SKILL.md')) return { ...base, ok: false, error: '条目缺少 SKILL.md（没有它就不是可用 skill）' };
    const ids = files.map((f) => nz(f.path));
    if (ids.some((p) => p.includes('..') || p.startsWith('/') || p.includes(':'))) return { ...base, ok: false, error: '文件路径越界：' + ids.join(', ') };
    const dir = path.join(profileDir(profile), 'node_modules', SKILL_PKG, 'skills', entry.id);
    const providerRow = parsePatch(patchOf(profile).txt).some((e) => e.kind === 'skill-root' && e.config && e.config.providerName === SKILL_PROVIDER);
    base.dir = dir;
    base.providerRowExists = providerRow;
    base.files = ids;
    if (!providerRow) {
      base.steps.push({ op: 'skill.add', human: '在 patch 加 skill provider 行 ' + SKILL_PROVIDER + '（只需一次，之后装 skill 不再改 patch）', body: { provider: SKILL_PROVIDER, pkg: SKILL_PKG, subdir: 'skills', profile } });
      let preview = '';
      try { preview = renderSkillBlock(SKILL_PROVIDER, SKILL_PKG, 'skills', true); } catch {}
      base.preview = preview;
    } else {
      base.warnings.push('provider 行已存在，本次只写文件不改 patch');
    }
    base.steps.push({ op: 'skill.files', human: '写入 node_modules/' + SKILL_PKG + '/skills/' + entry.id + '（' + ids.length + ' 个文件，profile 内）', dir, files: files.map((f) => ({ path: nz(f.path), content: nz(f.content) })) });
    base.fingerprint = fp({ k: 'skill', id: entry.id, files: files.map((f) => ({ p: f.path, h: crypto.createHash('sha256').update(nz(f.content)).digest('hex').slice(0, 8) })) });
    return base;
  }

  if (entry.kind === 'rule') {
    const rules = Array.isArray(entry.rules) ? entry.rules : [];
    if (!rules.length) return { ...base, ok: false, error: '条目没有 rules 数组' };
    const empty = rules.find((r) => !nz(r && r.text).trim());
    if (empty) return { ...base, ok: false, error: '规则正文为空：' + nz(empty.id) };
    base.rules = rules.map((r) => ({ id: nz(r.id) || 'market-' + entry.id, title: nz(r.title), text: nz(r.text), enabled: r.enabled !== false }));
    for (const r of base.rules) {
      base.steps.push({ op: 'rule.add', human: '注入规则 ' + r.id + '（' + r.text.length + ' 字）—— 会进系统提示词', body: { id: r.id, title: r.title, text: r.text, enabled: r.enabled, profile } });
    }
    base.preview = base.rules.map((r) => '### ' + (r.title || r.id) + '\n\n' + r.text).join('\n\n');
    base.fingerprint = fp({ k: 'rule', rules: base.rules.map((r) => ({ i: r.id, t: r.text })) });
    base.warnings.push('规则会直接进系统提示词，安装前请把预览全文看一遍');
    return base;
  }

  return { ...base, ok: false, error: '未知 kind: ' + entry.kind };
}

/* ------------------------------------------------------------------ 执行 */

/** 确保市场 skill 包存在（provider 行靠 createRequire 解析它的 package.json） */
export function ensureSkillPkg(profile) {
  const dir = path.join(profileDir(profile), 'node_modules', SKILL_PKG);
  const pj = path.join(dir, 'package.json');
  fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });
  if (!fs.existsSync(pj)) {
    const doc = { name: SKILL_PKG, version: '1.0.0', private: true, description: 'pstack-triad 市场安装的 skill 集合（每个 skill 一个子目录）' };
    fs.writeFileSync(pj, JSON.stringify(doc, null, 1) + '\n', 'utf8');
  }
  return dir;
}

function skillDirOf(profile, id) {
  if (!id || !/^[A-Za-z0-9_.-]+$/.test(id)) throw new Error('skill id 非法，拒绝用它在文件系统上拼路径: ' + id);
  return path.join(profileDir(profile), 'node_modules', SKILL_PKG, 'skills', id);
}

/**
 * 安装。步骤顺序即 planInstall 给的顺序；任一步失败 → 逆序回滚已完成步骤，台账不留记录。
 * 台账只在全部步骤成功后写一次 —— 先记「要装」再装，崩了就变成幽灵记录。
 */
export function install(entry, opts) {
  let o = opts || {};
  const stateDir = o.stateDir || path.join(R.PKG_ROOT, '.pstack-triad');
  const key = entry.kind + ':' + entry.id;
  // 先查台账再 plan：force 重装的语义是「先卸旧的再装新的」，
  // 否则 planInstall 会把上一版自己的 serverName 当成冲突，force 永远用不了。
  const pre = loadLedger(stateDir).ledger;
  const dup = pre.items.find((it) => it.key === key && it.profile === (o.profile || 'desktop'));
  if (dup && !o.force) return { ok: false, error: '台账里已有 ' + key + ' @ ' + dup.profile + '；要升级用 market update，要重装加 force' };
  if (dup && o.force) {
    o = { ...o, profile: dup.profile };
    const un = uninstall(key, { stateDir, profile: dup.profile });
    if (!un.ok) return { ok: false, error: 'force 重装前卸载旧版失败：' + un.error, removed: un.removed };
  }
  const plan = planInstall(entry, o);
  if (!plan.ok) return { ok: false, plan, error: plan.error || plan.blockReason };
  const { ledger } = loadLedger(stateDir);

  const done = [];
  const rollback = () => {
    const undone = [];
    for (const s of done.slice().reverse()) {
      try {
        if (s.op === 'mcp.add') runAction('mcp.remove', { serverName: s.body.serverName, profile: plan.profile });
        else if (s.op === 'skill.add') runAction('skill.remove', { provider: s.body.provider, profile: plan.profile });
        else if (s.op === 'skill.files') fs.rmSync(s.dir, { recursive: true, force: true });
        else if (s.op === 'rule.add') runAction('rule.remove', { id: s.body.id, profile: plan.profile });
        undone.push(s.op);
      } catch (e) { undone.push(s.op + '(回滚失败:' + String((e && e.message) || e) + ')'); }
    }
    return undone;
  };

  for (const st of plan.steps) {
    try {
      if (st.op === 'mcp.add' || st.op === 'skill.add' || st.op === 'rule.add') {
        const r = runAction(st.op, st.body);
        if (!r.ok) throw new Error(r.error || st.op + ' 返回失败但没有 error 字段');
        done.push(st);
      } else if (st.op === 'skill.files') {
        ensureSkillPkg(plan.profile);
        fs.mkdirSync(st.dir, { recursive: true });
        for (const f of st.files) {
          const abs = path.join(st.dir, f.path);
          if (path.relative(st.dir, abs).startsWith('..')) throw new Error('文件路径越界: ' + f.path);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, f.content, 'utf8');
        }
        if (!fs.existsSync(path.join(st.dir, 'SKILL.md'))) throw new Error('写后回读失败：SKILL.md 不存在');
        done.push(st);
      } else {
        throw new Error('未知步骤: ' + st.op);
      }
    } catch (e) {
      const rolledBack = rollback();
      return { ok: false, plan, failedAt: st.op, error: String((e && e.message) || e), rolledBack };
    }
  }

  const item = {
    key, kind: entry.kind, id: entry.id, title: plan.title, version: plan.version, source: plan.source,
    profile: plan.profile, at: new Date().toISOString(), fingerprint: plan.fingerprint,
    spec: entry.kind === 'mcp'
      ? { serverName: plan.serverName, command: plan.command, args: plan.args, envNames: plan.envNames, vars: o.vars || {} }
      : entry.kind === 'skill'
        ? { dir: plan.dir, files: plan.files, providerRowCreated: !plan.providerRowExists }
        : { ruleIds: (plan.rules || []).map((r) => r.id) },
  };
  const at = ledger.items.findIndex((it) => it.key === key && it.profile === plan.profile);
  if (at >= 0) ledger.items[at] = item; else ledger.items.push(item);
  pushHistory(ledger, { action: 'install', key, profile: plan.profile, version: plan.version });
  const saved = saveLedger(stateDir, ledger);
  return { ok: true, plan, item, ledger: saved.path, count: ledger.items.length, note: '已写入配置；宿主 HMR 开启时约 3~6 秒热重载新条目，HMR 关闭或加载失败才需重启（可用「注入证据」面板核对）' };
}

/** 实况核对：台账说有，实际在不在 */
export function checkState(item) {
  try {
    if (item.kind === 'mcp') {
      const rows = parsePatch(patchOf(item.profile).txt).filter((e) => e.kind === 'mcp' && e.config && e.config.serverName === item.spec.serverName);
      return rows.length ? { state: 'ok', line: rows[0].line } : { state: 'missing', detail: 'patch 里找不到 serverName=' + item.spec.serverName };
    }
    if (item.kind === 'skill') {
      const dir = skillDirOf(item.profile, item.id);
      if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return { state: 'missing', detail: 'SKILL.md 不存在: ' + dir };
      const hasRow = parsePatch(patchOf(item.profile).txt).some((e) => e.kind === 'skill-root' && e.config && e.config.providerName === SKILL_PROVIDER);
      return hasRow ? { state: 'ok', dir } : { state: 'broken', detail: 'provider 行不见了，宿主不会加载这个目录', dir };
    }
    if (item.kind === 'rule') {
      const doc = RP.readRulesDoc();
      const ids = item.spec.ruleIds || [];
      const miss = ids.filter((id) => !(doc.rules || []).some((r) => r && r.id === id));
      return miss.length ? { state: 'partial', detail: '缺规则: ' + miss.join(',') } : { state: 'ok' };
    }
    return { state: 'unknown', detail: 'kind 不认识: ' + item.kind };
  } catch (e) {
    return { state: 'unknown', detail: String((e && e.message) || e) };
  }
}

export function listInstalled(opts) {
  const o = opts || {};
  const stateDir = o.stateDir || path.join(R.PKG_ROOT, '.pstack-triad');
  const { ledger, path: lp } = loadLedger(stateDir);
  const items = ledger.items.filter((it) => !o.profile || it.profile === o.profile).map((it) => ({ ...it, state: checkState(it) }));
  const ghost = items.filter((i) => i.state.state === 'missing');
  const broken = items.filter((i) => i.state.state === 'broken' || i.state.state === 'partial');
  return {
    ok: true, path: lp, items, count: items.length,
    healthy: items.filter((i) => i.state.state === 'ok').length,
    ghost: ghost.length, broken: broken.length,
    profiles: [...new Set(ledger.items.map((i) => i.profile))],
    byKind: { mcp: items.filter((i) => i.kind === 'mcp').length, skill: items.filter((i) => i.kind === 'skill').length, rule: items.filter((i) => i.kind === 'rule').length },
  };
}

export function uninstall(key, opts) {
  const o = opts || {};
  const stateDir = o.stateDir || path.join(R.PKG_ROOT, '.pstack-triad');
  const { ledger } = loadLedger(stateDir);
  const at = ledger.items.findIndex((it) => it.key === key && (!o.profile || it.profile === o.profile));
  if (at < 0) return { ok: false, error: '台账里没有 ' + key + (o.profile ? ' @ ' + o.profile : '') };
  const item = ledger.items[at];
  const removed = [];
  try {
    if (item.kind === 'mcp') {
      const r = runAction('mcp.remove', { serverName: item.spec.serverName, profile: item.profile });
      if (!r.ok) throw new Error(r.error);
      removed.push('mcp:' + item.spec.serverName);
    } else if (item.kind === 'skill') {
      const dir = skillDirOf(item.profile, item.id);
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push('files:' + item.id);
      const root = path.dirname(dir);
      const left = fs.existsSync(root) ? fs.readdirSync(root).filter((n) => { try { return fs.statSync(path.join(root, n)).isDirectory(); } catch { return false; } }) : [];
      // 不看台账里的 providerRowCreated：那条记录的是「当初装它时是否新建了 provider 行」，
      // 而决定要不要删行的是「此刻 provider 下还有没有别的 skill」。
      if (!left.length) {
        const r2 = runAction('skill.remove', { provider: SKILL_PROVIDER, profile: item.profile });
        if (r2.ok) removed.push('skill-root');
      }
    } else if (item.kind === 'rule') {
      for (const id of item.spec.ruleIds || []) {
        const r = runAction('rule.remove', { id, profile: item.profile });
        if (r.ok) removed.push('rule:' + id);
      }
    }
  } catch (e) {
    return { ok: false, key, error: String((e && e.message) || e), removed };
  }
  ledger.items.splice(at, 1);
  pushHistory(ledger, { action: 'uninstall', key, profile: item.profile });
  saveLedger(stateDir, ledger);
  return { ok: true, key, item, removed, count: ledger.items.length };
}

/* ------------------------------------------------------------------ 更新 */

function parts(v) { return String(v || '').split(/[.\-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : NaN)); }
/** 数字段比较：a>b → 1，相等 → 0，无法比较 → 0（宁可不报更新，也不误报） */
export function compareVer(a, b) {
  const A = parts(a), B = parts(b);
  const n = Math.max(A.length, B.length);
  for (let i = 0; i < n; i++) {
    const x = A[i], y = B[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

export async function checkUpdates(opts) {
  const o = opts || {};
  const stateDir = o.stateDir || path.join(R.PKG_ROOT, '.pstack-triad');
  const list = listInstalled({ stateDir, profile: o.profile });
  const out = [];
  for (const it of list.items) {
    let latest = null, note = '';
    if (it.source === 'bundled') {
      const b = R.loadBundled(o.pkgRoot);
      const e = b.items.find((x) => x.kind === it.kind && x.id === it.id);
      if (e) latest = e.version || '?'; else note = '内置清单里已经没有这条（可能被下架）';
    } else {
      const r = await R.resolveEntry(it.kind, it.id, { q: it.id, stateDir, online: o.online !== false, timeoutMs: o.timeoutMs });
      if (r.ok) latest = r.entry.version || '?'; else note = r.error;
    }
    const cmp = latest ? compareVer(latest, it.version) : 0;
    out.push({ key: it.key, kind: it.kind, id: it.id, installed: it.version, latest, status: !latest ? 'unknown' : cmp > 0 ? 'newer' : 'same', note, state: it.state.state });
  }
  return { ok: true, checked: out.length, updates: out.filter((x) => x.status === 'newer').length, items: out };
}

/** 更新：卸载旧版 → 装新版 → 失败自动装回旧版。带环境变量的条目拒绝走这条路（值没存台账）。 */
export async function update(key, opts) {
  const o = opts || {};
  const stateDir = o.stateDir || path.join(R.PKG_ROOT, '.pstack-triad');
  const { ledger } = loadLedger(stateDir);
  const item = ledger.items.find((it) => it.key === key && (!o.profile || it.profile === o.profile));
  if (!item) return { ok: false, error: '台账里没有 ' + key };
  if (item.kind === 'mcp' && (item.spec.envNames || []).length) {
    return { ok: false, error: '该条目带环境变量（' + item.spec.envNames.join(',') + '），值没有存进台账，update 无法安全重放；请 uninstall 后 install 并重新给值' };
  }
  const fresh = await R.resolveEntry(item.kind, item.id, { q: item.id, stateDir, online: o.online !== false, timeoutMs: o.timeoutMs });
  if (!fresh.ok) return { ok: false, error: '取新版失败：' + fresh.error };
  const vars = item.spec.vars || {};
  const serverName = item.spec.serverName;
  const from = item.version;
  const un = uninstall(key, { stateDir, profile: item.profile });
  if (!un.ok) return { ok: false, error: '卸载旧版失败，未做任何改动：' + un.error };
  const ins = install(fresh.entry, { stateDir, profile: item.profile, vars, serverName, force: true });
  if (!ins.ok) {
    const back = install({ ...fresh.entry, version: from, id: item.id }, { stateDir, profile: item.profile, vars, serverName, force: true });
    return { ok: false, error: '新版安装失败：' + (ins.error || '') + '；旧版回滚' + (back.ok ? '成功' : '失败：' + back.error) };
  }
  return { ok: true, key, from, to: ins.plan.version, note: '已写入配置；宿主 HMR 开启时约 3~6 秒热重载新版，HMR 关闭或加载失败才需重启（可用「注入证据」面板核对）' };
}

import * as RP from './rules-plugin.mjs';
