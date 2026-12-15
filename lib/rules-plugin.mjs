/**
 * pstack-triad · 规则注入插件（pstack-triad-rules）的安装/卸载/状态。
 *
 * 为什么插件行要包在注释标记里：这个包写的是**别人的**配置文件（profile 的
 * cordis.patch.yml），卸载时必须能精确定位到「自己写的那一段」。
 * 现有 parsePatch 只给行号与结构，靠结构反推「这一段到哪结束」在嵌套 config
 * 的场景下会误删后面别人的行 —— 所以自己写标记，按标记区间删。
 * 标记写在 YAML 注释里是合法的（sunder 的 patch 有大量注释）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PKG_DIR, exists, read, sha, profileDir } from './common.mjs';

export const PLUGIN_DIR = path.join(PKG_DIR, 'plugin');
export const PLUGIN_PKG = 'pstack-triad-rules';
export const PLUGIN_ROW_ID = 'pstack-triad-rules-plugin';
export const STATE_DIR = path.join(PKG_DIR, '.pstack-triad');
export const RULES_FILE = path.join(STATE_DIR, 'rules.json');
export const MARK_OPEN = '# >>> pstack-triad-rules: managed block (removed by rule unapply) >>>';
export const MARK_CLOSE = '# <<< pstack-triad-rules <<<';
export const DEFAULT_ORDER = 10000;
export const ensureNL = (s) => (s.endsWith('\n') ? s : s + '\n');   // 文件末尾必须留换行，否则卸载后与安装前不是字节级一致（实测差 1 字节）

const q = (s) => JSON.stringify(String(s).replace(/\\/g, '/'));
const posix = (p) => p.replace(/\\/g, '/');

/* ---------------------------------------------------------------- rules.json */

export function readRulesDoc() {
  const txt = read(RULES_FILE);
  if (txt == null) return { version: 1, order: DEFAULT_ORDER, maxChars: 8000, rules: [] };
  let doc = null;
  try { doc = JSON.parse(txt); } catch { doc = null; }
  if (!doc || typeof doc !== 'object') return { version: 1, order: DEFAULT_ORDER, maxChars: 8000, rules: [], unparsable: true };
  if (!Array.isArray(doc.rules)) doc.rules = [];
  if (!Number(doc.order)) doc.order = DEFAULT_ORDER;
  if (!Number(doc.maxChars)) doc.maxChars = 8000;
  return doc;
}

export function writeRulesDoc(doc) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tmp = RULES_FILE + '.tmp';
  const out = JSON.stringify(doc, null, 2) + '\n';
  fs.writeFileSync(tmp, out, 'utf8');
  const back = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  if (!Array.isArray(back.rules)) { fs.unlinkSync(tmp); throw new Error('rules.json 回读校验失败'); }
  fs.renameSync(tmp, RULES_FILE);
  return Buffer.byteLength(out);
}

export function nextRuleId(doc) {
  const ids = new Set((doc.rules || []).map((r) => r && r.id).filter(Boolean));
  for (let i = 1; i < 10000; i++) { const id = 'r-' + String(i).padStart(3, '0'); if (!ids.has(id)) return id; }
  return 'r-' + Date.now();
}

/**
 * 纯函数：只返回改后的 doc，**不落盘**。调用方必须自己 `writeRulesDoc(r.doc)`。
 * 2026-12-11 实测踩过一次：直接 `removeRuleById()` 后看返回值以为删掉了，rules.json 原封不动，
 * 而 verify.mjs 用 `renderRules` 的字节数比对才把它抓出来（broken: registered=471 expected=704）。
 * 想让「改规则没落盘」立刻可见，跑 verify.mjs —— 别靠返回值判断。
 */
export function addRule({ title, text, id, order }) {
  const doc = readRulesDoc();
  if (order) doc.order = Number(order);
  const rid = id || nextRuleId(doc);
  const hit = doc.rules.find((r) => r && r.id === rid);
  if (hit) { if (title) hit.title = title; hit.text = text; return { doc, id: rid, updated: true }; }
  doc.rules.push({ id: rid, title: title || '', text, enabled: true, addedAt: new Date().toISOString() });
  return { doc, id: rid, updated: false };
}

/** 纯函数：见 addRule 的说明 —— 不落盘，调用方要做 `writeRulesDoc`。 */
export function removeRuleById(id) {
  const doc = readRulesDoc();
  const before = doc.rules.length;
  doc.rules = doc.rules.filter((r) => !r || r.id !== id);
  return { doc, removed: before - doc.rules.length };
}

/* --------------------------------------------------------------- patch 块 */

export function rowBlock(order) {
  return [
    MARK_OPEN,
    '- insert:',
    '    - id: ' + PLUGIN_ROW_ID,
    '      name: ' + PLUGIN_PKG,
    '      config:',
    '        rulesFile: ' + q(posix(RULES_FILE)),
    '        stateDir: ' + q(posix(STATE_DIR)),
    '        order: ' + Number(order || DEFAULT_ORDER),
    MARK_CLOSE,
  ].join('\n');
}

/** 返回 { present, body } —— body 是标记区间之间的原文（不含标记行）。 */
export function findBlock(text) {
  const lines = text.split(/\r?\n/);
  const s = lines.findIndex((l) => l.trim() === MARK_OPEN);
  const e = lines.findIndex((l) => l.trim() === MARK_CLOSE);
  if (s < 0 || e < 0 || e < s) return { present: false, start: -1, end: -1, body: '' };
  return { present: true, start: s, end: e, body: lines.slice(s + 1, e).join('\n') };
}

export function insertBlock(text) {
  const had = findBlock(text);
  if (had.present) return { text, changed: false, reason: 'block already present' };
  const out = text.replace(/\r?\n*$/, '\n') + '\n' + rowBlock(DEFAULT_ORDER) + '\n';
  return { text: out, changed: true };
}

export function dropBlock(text) {
  const b = findBlock(text);
  if (!b.present) return { text, changed: false, reason: 'block not found' };
  const lines = text.split(/\r?\n/);
  let s = b.start;
  let e = b.end;
  while (s > 0 && lines[s - 1].trim() === '') s--;
  while (e + 1 < lines.length && lines[e + 1].trim() === '') e++;
  const kept = lines.slice(0, s).concat(lines.slice(e + 1));
  return { text: kept.join('\n'), changed: true };
}

/* ---------------------------------------------------------------- profile */

function linkTarget(prof) { return path.join(profileDir(prof), 'node_modules', PLUGIN_PKG); }

export function linkSpecFor(prof) {
  let rel = path.relative(profileDir(prof), PLUGIN_DIR).replace(/\\/g, '/');
  if (!rel.startsWith('.')) rel = './' + rel;
  return 'link:' + rel;
}

export function status(prof) {
  const base = profileDir(prof);
  const patchPath = path.join(base, 'cordis.patch.yml');
  const pkgPath = path.join(base, 'package.json');
  const patchTxt = read(patchPath) || '';
  const block = findBlock(patchTxt);
  let pkg = null;
  try { pkg = JSON.parse(read(pkgPath) || 'null'); } catch { pkg = null; }
  const dep = pkg && pkg.dependencies ? pkg.dependencies[PLUGIN_PKG] : null;
  const link = linkTarget(prof);
  let linkOk = false;
  try { linkOk = fs.existsSync(link) && fs.realpathSync(link).toLowerCase() === fs.realpathSync(PLUGIN_DIR).toLowerCase(); } catch { linkOk = false; }
  let last = null;
  const ev = path.join(STATE_DIR, 'events.jsonl');
  if (exists(ev)) {
    try {
      for (const l of fs.readFileSync(ev, 'utf8').trim().split('\n')) {
        let j = null; try { j = JSON.parse(l); } catch { continue; }
        if (j && j.kind === 'section') last = j;
      }
    } catch { /* ignore */ }
  }
  const doc = readRulesDoc();
  return { prof, base, patchPath, pkgPath, block, dep, link, linkOk, last, doc, rulesFile: RULES_FILE, pluginDir: PLUGIN_DIR };
}

export function plan(prof) {
  const st = status(prof);
  const patchTxt = read(st.patchPath);
  if (patchTxt == null) throw new Error('no cordis.patch.yml in ' + st.base);
  const pkgTxt = read(st.pkgPath);
  let pkg = null;
  try { pkg = JSON.parse(pkgTxt); } catch { throw new Error('package.json 解析失败: ' + st.pkgPath); }
  const needRow = !st.block.present;
  const needDep = !(pkg.dependencies && pkg.dependencies[PLUGIN_PKG]);
  const needLink = !st.linkOk;
  const steps = [];
  steps.push({ step: 1, action: needRow ? 'append-block' : 'skip-block', note: needRow ? 'insert managed block (marked)' : 'block present' });
  steps.push({ step: 2, action: needDep ? 'add-dependency' : 'skip-dependency', note: needDep ? linkSpecFor(prof) : 'dependency present' });
  steps.push({ step: 3, action: needLink ? 'create-junction' : 'skip-junction', note: needLink ? st.link + '  ->  ' + PLUGIN_DIR : 'junction ok' });
  steps.push({ step: 4, action: 'hot-reload', note: 'patch 变更后约 5 秒宿主自动重载（必须改 config 值，改注释不触发）；若 events 无新记录再重启 DSH' });
  return { st, steps, needRow, needDep, needLink, patchTxt, pkgTxt, pkg };
}

export function applyInstall(prof) {
  const p = plan(prof);
  if (!p.needRow && !p.needDep && !p.needLink) return { ...p, changed: false, after: p.st, fails: [] };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bakPatch = p.st.patchPath + '.bak-pstack-triad-rules-' + stamp;
  const bakPkg = p.st.pkgPath + '.bak-pstack-triad-rules-' + stamp;
  fs.writeFileSync(bakPatch, p.patchTxt);
  fs.writeFileSync(bakPkg, p.pkgTxt);
  if (p.needRow) {
    const r = insertBlock(p.patchTxt);
    const tmp = p.st.patchPath + '.tmp-pstack-triad';
    fs.writeFileSync(tmp, ensureNL(r.text));
    fs.renameSync(tmp, p.st.patchPath);
  }
  if (p.needDep) {
    p.pkg.dependencies = p.pkg.dependencies || {};
    p.pkg.dependencies[PLUGIN_PKG] = linkSpecFor(prof);
    const tmp = p.st.pkgPath + '.tmp-pstack-triad';
    fs.writeFileSync(tmp, JSON.stringify(p.pkg, null, 2));
    fs.renameSync(tmp, p.st.pkgPath);
  }
  if (p.needLink) {
    fs.mkdirSync(path.dirname(p.st.link), { recursive: true });
    execFileSync('cmd', ['/c', 'mklink', '/J', p.st.link, PLUGIN_DIR], { stdio: 'pipe' });
  }
  const after = status(prof);
  const fails = [];
  if (!after.block.present) fails.push('block missing after write');
  if (!after.dep) fails.push('dependency missing after write');
  if (!after.linkOk) fails.push('junction not resolvable');
  return { ...p, changed: true, bakPatch, bakPkg, after, fails };
}

/**
 * 改完 rules.json 后要让宿主重新加载插件，否则注册的还是上一份 text（section 在 apply 时求值一次）。
 * 实测：cordis.patch.yml 变更后约 5 秒宿主会热重载受影响的插件，不需要重启进程。
 * 所以这里只改块内的一个时间戳注释 —— 内容变了就触发重载，但不动任何语义。
 */
/**
 * 改完 rules.json 后要让宿主重新注册 section（section 的 text 在 apply 时求值一次，之后不会自己变）。
 * **实测两种改法的差别（这是本函数存在的理由）**：
 *   · 改块内【注释】行      → 宿主不重载（注释被 patch 解析器丢掉，解析后的配置没变）
 *   · 改块内【config 值】行 → 宿主约 5~6 秒后热重载该插件，重读 rules.json，重新 section()
 * 所以这里写的是一个插件自己都不读的 config 键 stamp（值 = ISO 时间），只为让解析后的结构发生变化。
 * 证据：改一次 stamp，events.jsonl 就多一条 {kind:'section', bytes:<规则字节数>}，bytes 与我们
 * 自己 renderRules() 算出的 Buffer.byteLength 逐字节相等。不需要重启进程。
 */
export function refreshStamp(prof, stampIso) {
  const st = status(prof);
  if (!st.block.present) return { changed: false, reason: 'no block' };
  const txt = read(st.patchPath);
  if (txt == null) return { changed: false, reason: 'no patch' };
  const b = findBlock(txt);
  const lines = txt.split(/\r?\n/);
  const iso = stampIso || new Date().toISOString();
  const line = '        stamp: "' + iso + '"';
  let hit = -1;
  let orderIdx = -1;
  let configIdx = -1;
  for (let i = b.start + 1; i < b.end; i++) {
    if (/^\s+_?stamp:\s*/.test(lines[i])) { hit = i; continue; }
    if (/^\s+order:\s*/.test(lines[i])) orderIdx = i;
    if (/^\s+config:\s*$/.test(lines[i])) configIdx = i;
  }
  // 顺手清掉上一版留下的注释式时间戳（注释不触发重载，留着只会误导）
  for (let i = b.end - 1; i > b.start; i--) {
    if (/^\s*#\s*rules-updated:/.test(lines[i])) lines.splice(i, 1);
  }
  if (hit >= 0) {
    if (lines[hit].trim() === line.trim()) return { changed: false, reason: 'same stamp' };
    lines[hit] = line;
  } else {
    const at = orderIdx >= 0 ? orderIdx + 1 : (configIdx >= 0 ? configIdx + 1 : b.start + 1);
    lines.splice(at, 0, line);
  }
  const out = lines.join('\n');
  const tmp = st.patchPath + '.tmp-pstack-triad';
  fs.writeFileSync(tmp, ensureNL(out));
  const back = read(tmp) || '';
  if (!back.includes('stamp: "') || !back.includes(MARK_CLOSE)) { fs.unlinkSync(tmp); throw new Error('stamp check failed'); }
  fs.renameSync(tmp, st.patchPath);
  return { changed: true, line: line.trim() };
}
export function uninstall(prof) {
  const st = status(prof);
  const patchTxt = read(st.patchPath);
  const pkgTxt = read(st.pkgPath);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const done = [];
  if (patchTxt != null && st.block.present) {
    fs.writeFileSync(st.patchPath + '.bak-pstack-triad-rules-' + stamp, patchTxt);
    const r = dropBlock(patchTxt);
    const tmp = st.patchPath + '.tmp-pstack-triad';
    fs.writeFileSync(tmp, ensureNL(r.text));
    fs.renameSync(tmp, st.patchPath);
    done.push('drop-block');
  }
  if (pkgTxt != null) {
    let pkg = null;
    try { pkg = JSON.parse(pkgTxt); } catch { pkg = null; }
    if (pkg && pkg.dependencies && pkg.dependencies[PLUGIN_PKG]) {
      fs.writeFileSync(st.pkgPath + '.bak-pstack-triad-rules-' + stamp, pkgTxt);
      delete pkg.dependencies[PLUGIN_PKG];
      const tmp = st.pkgPath + '.tmp-pstack-triad';
      fs.writeFileSync(tmp, JSON.stringify(pkg, null, 2));
      fs.renameSync(tmp, st.pkgPath);
      done.push('drop-dependency');
    }
  }
  try {
    if (fs.existsSync(st.link)) { execFileSync('cmd', ['/c', 'rmdir', st.link], { stdio: 'pipe' }); done.push('drop-junction'); }
  } catch (error) {
    done.push('junction-failed:' + String((error && error.message) || error).slice(0, 80));
  }
  const after = status(prof);
  return { done, after, clean: !after.block.present && !after.dep && !after.linkOk };
}
