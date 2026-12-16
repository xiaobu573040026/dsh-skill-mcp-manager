/**
 * pstack-triad — 写动作库（CLI 与 HTTP API 共用的唯一写入口）
 *
 * 为什么写动作不放 CLI 里：面板要能改东西，而浏览器只能通过宿主 HTTP 路由说话。
 * 把『怎么改』集中到这里，CLI 与面板调用同一段代码，才不会出现『面板改的和 CLI 改的格式不一样』。
 *
 * 纪律（每一条都对应一次真实事故）：
 *  1. 写前必留备份；写后必回读断言；断言失败必从备份还原 —— 不留半截文件。
 *  2. 只动自家前缀的行（pstack-triad-mcp-* / pstack-triad-sk-*）与自家文件（rules.json）。别人的行不由我们删。
 *  3. 任何写动作返回结构化结果，不 process.exit、不抛到宿主。
 *  4. 改 rules.json 不触发宿主重载 —— 必须再改 patch 块内的 stamp 值（实测：改注释不触发，改 config 值 3~6 秒触发）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { profileDir, profileNames, read, writeWal, readWal } from './common.mjs';
import { parsePatch } from './inventory.mjs';
import * as B from './block-write.mjs';
import * as RP from './rules-plugin.mjs';

const SK_PREFIX = 'pstack-triad-sk-';
const MCP_PREFIX = 'pstack-triad-mcp-';

const slug = (s) => String(s).replace(/[^A-Za-z0-9_.-]/g, '-');
const nowIso = () => new Date().toISOString();
const bakStamp = () => nowIso().replace(/[:.]/g, '-');

export function ctxOf(profile) {
  const name = profile || 'desktop';
  if (!profileNames().includes(name)) throw new Error('profile not found: ' + name);
  const base = profileDir(name);
  return { profile: name, base, patchPath: path.join(base, 'cordis.patch.yml'), pkgPath: path.join(base, 'package.json') };
}

/** 写前备份（返回文件名）；备份命名带 .bak-pstack-triad 便于 backup.list 统一列 */
function snapshot(p) {
  if (!fs.existsSync(p)) return null;
  const f = p + '.bak-pstack-triad-manual-' + bakStamp();
  fs.copyFileSync(p, f);
  return path.basename(f);
}

/** 原子写：tmp → 回读断言关键片段 → rename。断言失败删 tmp 并抛错，原文件不动。 */
function writeAtomic(p, text, mustContain, expected) {
  /* expected = 读到的原文；rename 前复核当前文件没被别人改动，避免与 DSH Settings/HMR 并发写时后写覆盖先写。
     不一致就拒绝并删 tmp，上层按失败处理（不会留半截文件）。不传 expected 时保持旧行为，兼容非 patch 写入。 */
  if (expected != null) {
    const now = read(p);
    if (now !== expected) throw new Error('write conflict: 文件在读取后被改动（可能有其它写者），已拒绝覆盖');
  }
  const tmp = p + '.tmp-pstack-triad';
  fs.writeFileSync(tmp, text, 'utf8');
  const back = read(tmp) || '';
  for (const s of mustContain || []) {
    if (!back.includes(s)) { try { fs.unlinkSync(tmp); } catch (e) {} throw new Error('write check failed: missing ' + JSON.stringify(s)); }
  }
  fs.renameSync(tmp, p);
  return Buffer.byteLength(text, 'utf8');
}

function walPush(c, step) {
  try {
    const wal = readWal(c.profile) || { tool: 'pstack-triad', profile: c.profile, steps: [] };
    wal.steps.push({ ...step, at: nowIso() });
    writeWal(c.profile, wal);
  } catch (e) { /* 记账失败不影响已经完成的写入 */ }
}

/* ------------------------------------------------------------------ 规则域 */

function rulesSummary(doc) {
  return {
    order: doc.order || RP.DEFAULT_ORDER,
    total: doc.rules.length,
    enabled: doc.rules.filter((r) => r && r.enabled !== false).length,
  };
}

/** 改完 rules.json 必须戳一次 patch 里的 stamp，否则宿主不会重载，注入的还是旧文本。 */
function pokeReload(c) {
  try {
    const stamp = nowIso() + '.' + Math.random().toString(36).slice(2, 5);
    return RP.refreshStamp(c.profile, stamp);
  } catch (e) {
    return { changed: false, reason: 'stamp-failed: ' + String((e && e.message) || e) };
  }
}

function actRule(op, body, c) {
  const doc = RP.readRulesDoc();
  if (!Array.isArray(doc.rules)) doc.rules = [];
  let id = body.id ? String(body.id) : null;
  if (op === 'add') {
    const text = String(body.text || '').trim();
    if (!text) throw new Error('规则正文不能为空');
    if (!id) id = RP.nextRuleId(doc);
    const hit = doc.rules.find((r) => r && r.id === id);
    if (hit) {
      if (body.title != null) hit.title = String(body.title);
      hit.text = text;
      if (body.enabled != null) hit.enabled = !!body.enabled;
    } else {
      doc.rules.push({ id, title: String(body.title || ''), text, enabled: body.enabled !== false, addedAt: nowIso() });
    }
    const bytes = RP.writeRulesDoc(doc);
    const reload = pokeReload(c);
    walPush(c, { action: 'rule-add', id, bytes });
    return { ok: true, action: 'rule.add', id, wrote: { file: RP.RULES_FILE, bytes }, reload, rules: rulesSummary(doc) };
  }
  if (op === 'update' || op === 'toggle') {
    if (!id) throw new Error('缺少 id');
    const hit = doc.rules.find((r) => r && r.id === id);
    if (!hit) throw new Error('规则不存在: ' + id);
    if (op === 'toggle') hit.enabled = body.enabled != null ? !!body.enabled : hit.enabled === false;
    if (body.title != null) hit.title = String(body.title);
    if (body.text != null) {
      const t = String(body.text).trim();
      if (!t) throw new Error('规则正文不能为空（要停用请用 toggle）');
      hit.text = t;
    }
    const bytes = RP.writeRulesDoc(doc);
    const reload = pokeReload(c);
    walPush(c, { action: 'rule-' + op, id, bytes });
    return { ok: true, action: 'rule.' + op, id, wrote: { file: RP.RULES_FILE, bytes }, reload, rules: rulesSummary(doc) };
  }
  if (op === 'remove') {
    if (!id) throw new Error('缺少 id');
    const before = doc.rules.length;
    doc.rules = doc.rules.filter((r) => !r || r.id !== id);
    if (doc.rules.length === before) throw new Error('规则不存在: ' + id);
    const bytes = RP.writeRulesDoc(doc);
    const reload = pokeReload(c);
    walPush(c, { action: 'rule-remove', id, bytes });
    return { ok: true, action: 'rule.remove', id, wrote: { file: RP.RULES_FILE, bytes }, reload, rules: rulesSummary(doc) };
  }
  if (op === 'order') {
    const n = Number(body.order);
    if (!Number.isFinite(n) || n <= 0) throw new Error('order 必须是正数');
    doc.order = n;
    const bytes = RP.writeRulesDoc(doc);
    const reload = pokeReload(c);
    const st = RP.status(c.profile);
    return { ok: true, action: 'rule.order', order: n, wrote: { file: RP.RULES_FILE, bytes }, reload, note: st.block.present ? 'order 变化要重装规则插件才生效：rule unapply + rule apply' : '规则插件未安装，先 rule apply' };
  }
  throw new Error('未知规则动作: ' + op);
}

/* --------------------------------------------------------------------- MCP 域 */

export function renderMcpBlock(m, tailNl) {
  const L2 = ['- insert:', '    - id: ' + MCP_PREFIX + slug(m.serverName), "      name: '@deepseek-ai/dsh-mcp-client'", '      config:',
    '        serverName: ' + m.serverName, '        transport: ' + (m.transport || 'stdio'),
    '        command: ' + JSON.stringify(m.command)];
  if (m.args && m.args.length) L2.push('        args: [' + m.args.map((a) => JSON.stringify(a)).join(', ') + ']');
  if (m.env && m.env.length) {
    L2.push('        env:');
    for (const kv of m.env) { const i = kv.indexOf('='); L2.push('          ' + kv.slice(0, i) + ': ' + JSON.stringify(kv.slice(i + 1))); }
  }
  if (m.disabled) L2.splice(L2.findIndex((x) => x === '      config:'), 0, '      disabled: true'); // 行级（与 id/name 同级），不是 config 内部——config.disabled 无代码读取
  return B.renderManagedBlock({ tag: 'mcp', name: m.serverName, bodyLines: L2, tailNlIn: tailNl });
}

function actMcp(op, body, c) {
  const txt = read(c.patchPath);
  if (txt == null) throw new Error('patch 读不到: ' + c.patchPath);
  const entries = parsePatch(txt);
  const name = String(body.serverName || '').trim();
  if (!name) throw new Error('缺少 serverName');
  const mcpEntries = entries.filter((e) => e.kind === 'mcp');
  const own = mcpEntries.filter((e) => e.id === MCP_PREFIX + slug(name));
  const foreign = mcpEntries.filter((e) => e.config && e.config.serverName === name && e.id !== MCP_PREFIX + slug(name));
  if (op === 'add') {
    /* 与 DSH dsh-mcp-client src/config.ts:26 一致：^[A-Za-z0-9_-]{1,32}$。含 . 或超长名 DSH 加载会失败，必须在写入前拒绝。 */
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) throw new Error('serverName 非法（DSH 只允许 [A-Za-z0-9_-] 且 ≤32 字符）: ' + name);
    if (mcpEntries.some((e) => e.config && e.config.serverName === name)) throw new Error('serverName 已存在: ' + name + '（先 remove 再 add）');
    const command = String(body.command || '').trim();
    if (!command) throw new Error('缺少 command');
    if (B.countBlocks(txt, 'mcp', name) > 0) throw new Error('已存在同名 managed 块: ' + name);
    const tailNl = B.tailNl(txt);
    const block = renderMcpBlock({ serverName: name, transport: body.transport || 'stdio', command, args: Array.isArray(body.args) ? body.args.map(String) : [], env: Array.isArray(body.env) ? body.env.map(String) : [], disabled: !!body.disabled }, tailNl);
    const rt = parsePatch(block);
    if (rt.length !== 1 || rt[0].kind !== 'mcp' || !rt[0].config || rt[0].config.serverName !== name) throw new Error('块自测失败：生成的块无法被 parsePatch 还原');
    const bak = snapshot(c.patchPath);
    const out = B.insertBlock(txt, block, tailNl);
    const bytes = writeAtomic(c.patchPath, out, [name, MCP_PREFIX + slug(name)], txt);
    const after = parsePatch(read(c.patchPath) || '');
    const rows = after.filter((e) => e.id === MCP_PREFIX + slug(name));
    const blocks = B.countBlocks(read(c.patchPath) || '', 'mcp', name);
    if (rows.length !== 1 || blocks !== 1) { fs.copyFileSync(path.join(c.base, bak), c.patchPath); throw new Error('写后回读失败（row=' + rows.length + ' blocks=' + blocks + '），已从备份还原'); }
    walPush(c, { action: 'mcp-add', serverName: name, backup: bak });
    return { ok: true, action: 'mcp.add', serverName: name, row: MCP_PREFIX + slug(name), line: rows[0].line, wrote: { file: c.patchPath, bytes }, backup: bak };
  }
  if (op === 'remove') {
    if (!own.length) {
      if (foreign.length) throw new Error('REFUSE: ' + name + ' 不是本插件管理的行（id=' + foreign.map((e) => e.id).join(',') + '）');
      throw new Error('未找到: ' + name);
    }
    const dr = B.dropBlock(txt, 'mcp', name);
    if (!dr.ok) throw new Error('找不到 managed 标记，拒绝用正则推边界删除');
    const bak = snapshot(c.patchPath);
    const bytes = writeAtomic(c.patchPath, dr.text, [], txt);
    const left = B.countBlocks(read(c.patchPath) || '', 'mcp', name);
    if (left !== 0) { fs.copyFileSync(path.join(c.base, bak), c.patchPath); throw new Error('写后回读失败（块仍剩 ' + left + '），已还原'); }
    walPush(c, { action: 'mcp-remove', serverName: name, backup: bak });
    return { ok: true, action: 'mcp.remove', serverName: name, wrote: { file: c.patchPath, bytes }, backup: bak };
  }
  if (op === 'toggle') {
    if (!own.length) throw new Error('未找到自家行: ' + MCP_PREFIX + slug(name));
    const want = body.disabled != null ? !!body.disabled : !(own[0].disabled);
    const mk = B.marks('mcp', name);
    const t2 = read(c.patchPath) || '';
    const sAt = t2.indexOf(mk.start);
    const eAt = t2.indexOf(mk.end);
    if (sAt < 0 || eAt < 0) throw new Error('找不到 managed 标记');
    const seg = t2.slice(sAt, eAt);
    let segOut;
    if (want) {
      if (/^\s+disabled:\s*true/m.test(seg)) segOut = seg.replace(/\n[ \t]*disabled:\s*true/g, '\n      disabled: true');
      else segOut = seg.replace(/(\n\s+config:\s*\n)/, '\n      disabled: true$1'); // 行级插入；原写法插到 command 前=config 内部，无效
    } else {
      segOut = seg.replace(/\n[ \t]*disabled:\s*true/, ''); // 兼容清理旧版写在 config 内部的无效行
    }
    if (segOut === seg && !/disabled:/.test(segOut)) throw new Error('无法定位插入位置');
    const bak = snapshot(c.patchPath);
    const out = t2.slice(0, sAt) + segOut + t2.slice(eAt);
    const bytes = writeAtomic(c.patchPath, out, [name], t2);
    const back = read(c.patchPath) || '';
    const segBack = back.slice(back.indexOf(mk.start), back.indexOf(mk.end));
    const nowDisabled = /\n[ \t]*disabled:\s*true/.test(segBack);
    walPush(c, { action: 'mcp-toggle', serverName: name, disabled: want, backup: bak });
    return { ok: true, action: 'mcp.toggle', serverName: name, disabled: want, wrote: { file: c.patchPath, bytes }, backup: bak, verify: nowDisabled === want };
  }
  if (op === 'reconnect') {
    /* 重连：把自家行 disable→enable 两次写入，让宿主 Loader 重新挂载该 MCP 服务器。
     * 竞品做法相同：命令在请求里，不落到持久配置（这里两次 toggle 最终回到原状，净效果 ≈ 0）。 */
    if (!own.length) throw new Error('未找到自家行: ' + MCP_PREFIX + slug(name));
    const wasDisabled = !!own[0].disabled;
    const step1 = actMcp('toggle', { serverName: name, disabled: true }, c);
    if (!step1.ok) return { ok: false, action: 'mcp.reconnect', error: step1.error, step: 'disable' };
    const step2 = actMcp('toggle', { serverName: name, disabled: false }, c);
    if (!step2.ok) return { ok: false, action: 'mcp.reconnect', error: step2.error, step: 'enable' };
    /* 若原本就是 disabled，恢复原状，不做净启用 */
    if (wasDisabled) {
      const step3 = actMcp('toggle', { serverName: name, disabled: true }, c);
      if (!step3.ok) return { ok: false, action: 'mcp.reconnect', error: step3.error, step: 'restore-disabled' };
    }
    walPush(c, { action: 'mcp-reconnect', serverName: name, wasDisabled });
    return { ok: true, action: 'mcp.reconnect', serverName: name, wasDisabled, steps: wasDisabled ? 3 : 2, verify: step2.verify === true };
  }
  throw new Error('未知 MCP 动作: ' + op);
}

/* -------------------------------------------------------------------- skill 域 */

export const dirExpr = (pkg, subdir) =>
  "!!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('" + pkg + "/package.json')), '" + subdir + "')";

function parseDirExpr(body) {
  const m = String(body).match(/createRequire\(baseUrl\)\.resolve\(['\"]([^'\"]+)\/package\.json['\"]\)\),\s*['\"]([^'\"]+)['\"]/);
  return m ? { pkg: m[1], subdir: m[2] } : null;
}

function countSkills(absDir) {
  if (!absDir || !fs.existsSync(absDir)) return -1;
  let n = 0;
  for (const e of fs.readdirSync(absDir)) {
    try { if (fs.statSync(path.join(absDir, e)).isDirectory() && fs.existsSync(path.join(absDir, e, 'SKILL.md'))) n++; } catch (err) {}
  }
  return n;
}

export function renderSkillBlock(provider, pkg, subdir, tailNl) {
  const L3 = ['- insert:', '    - id: ' + SK_PREFIX + slug(provider), "      name: '@deepseek-ai/dsh-skill-filesystem'", '      config:',
    '        providerName: ' + provider, '        includeDefaultRoots: true', '        bundledSkillDir: ' + dirExpr(pkg, subdir)];
  return B.renderManagedBlock({ tag: 'sk', name: provider, bodyLines: L3, tailNlIn: tailNl });
}


function actSkill(op, body, c) {
  const txt = read(c.patchPath);
  if (txt == null) throw new Error('patch 读不到: ' + c.patchPath);
  const entries = parsePatch(txt);
  const provider = String(body.provider || '').trim();
  if (op !== 'toggle') {
    if (!provider) throw new Error('缺少 provider');
    if (!/^[A-Za-z0-9_.-]+$/.test(provider)) throw new Error('provider 只允许 [A-Za-z0-9_.-]: ' + provider);
  }
  if (op === 'add') {
    const pkg = String(body.pkg || '').trim();
    const subdir = String(body.subdir || 'skills');
    if (!pkg) throw new Error('缺少 pkg');
    if (entries.some((e) => e.kind === 'skill-root' && e.config && e.config.providerName === provider)) throw new Error('providerName 已存在: ' + provider + '（同一 providerName 两处定义会被 doctor 判 collision）');
    if (entries.some((e) => e.id === SK_PREFIX + slug(provider))) throw new Error('row 已存在: ' + SK_PREFIX + slug(provider));
    const tailNl = B.tailNl(txt);
    const block = renderSkillBlock(provider, pkg, subdir, tailNl);
    const rt = parsePatch(block);
    if (rt.length !== 1 || rt[0].kind !== 'skill-root' || !rt[0].config || rt[0].config.providerName !== provider) throw new Error('块自测失败：生成的块无法被 parsePatch 还原');
    if (!parseDirExpr(block)) throw new Error('块自测失败：bundledSkillDir 表达式无法还原');
    const bak = snapshot(c.patchPath);
    const out = B.insertBlock(txt, block, tailNl);
    const bytes = writeAtomic(c.patchPath, out, [provider], txt);
    const after = parsePatch(read(c.patchPath) || '');
    const rows = after.filter((e) => e.id === SK_PREFIX + slug(provider));
    const blocks = B.countBlocks(read(c.patchPath) || '', 'sk', provider);
    if (rows.length !== 1 || blocks !== 1) { fs.copyFileSync(path.join(c.base, bak), c.patchPath); throw new Error('写后回读失败（row=' + rows.length + ' blocks=' + blocks + '），已还原'); }
    walPush(c, { action: 'skill-add', provider, pkg, subdir, backup: bak });
    return { ok: true, action: 'skill.add', provider, row: SK_PREFIX + slug(provider), line: rows[0].line, wrote: { file: c.patchPath, bytes }, backup: bak };
  }
  if (op === 'remove') {
    const rowId = SK_PREFIX + slug(provider);
    const own = entries.filter((e) => e.id === rowId);
    const foreign = entries.filter((e) => e.kind === 'skill-root' && e.config && e.config.providerName === provider && e.id !== rowId);
    if (!own.length) {
      if (foreign.length) throw new Error('REFUSE: provider ' + provider + ' 不是本插件管理的行（id=' + foreign.map((e) => e.id).join(',') + '）');
      throw new Error('未找到 row: ' + rowId);
    }
    const dr = B.dropBlock(txt, 'sk', provider);
    if (!dr.ok) throw new Error('找不到 managed 标记（旧格式块拒绝用正则推边界删除）');
    const bak = snapshot(c.patchPath);
    const bytes = writeAtomic(c.patchPath, dr.text, [], txt);
    const left = B.countBlocks(read(c.patchPath) || '', 'sk', provider);
    if (left !== 0) { fs.copyFileSync(path.join(c.base, bak), c.patchPath); throw new Error('写后回读失败（块仍剩 ' + left + '），已还原'); }
    walPush(c, { action: 'skill-remove', provider, backup: bak });
    return { ok: true, action: 'skill.remove', provider, wrote: { file: c.patchPath, bytes }, backup: bak };
  }
  if (op === 'toggle') {
    /* 技能启停：只改 SKILL.md 的 frontmatter `disable-model-invocation: true|false`，不必重写正文。写前备份、写后回读。 */
    const p = String(body.path || '');
    if (!/SKILL\.md$/i.test(p)) throw new Error('path 必须是 SKILL.md 文件');
    if (!fs.existsSync(p)) throw new Error('找不到文件: ' + p);
    const txt = read(p) || '';
    const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m) throw new Error('SKILL.md 缺少 frontmatter，无法启停');
    const wantDisabled = body.disabled != null ? !!body.disabled : !/disable-model-invocation:\s*true/i.test(m[1]);
    let block = m[1];
    if (/^disable-model-invocation:/m.test(block)) {
      block = block.replace(/^disable-model-invocation:.*$/m, 'disable-model-invocation: ' + (wantDisabled ? 'true' : 'false'));
    } else if (wantDisabled) {
      block = block + '\ndisable-model-invocation: true';
    }
    const next = txt.replace(m[0], '---\n' + block + '\n---');
    if (next === txt) return { ok: true, action: 'skill.toggle', path: p, disabled: wantDisabled, changed: false };
    const bak = snapshot(p);
    writeAtomic(p, next, wantDisabled ? ['disable-model-invocation: true'] : ['---']);
    const back = read(p) || '';
    const mm = back.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const isDisabled = /disable-model-invocation:\s*true/i.test((mm && mm[1]) || '');
    if (isDisabled !== wantDisabled) throw new Error('回读校验失败：disabled 期望 ' + wantDisabled);
    walPush(c, { action: 'skill-toggle', path: p, disabled: wantDisabled, backup: bak });
    return { ok: true, action: 'skill.toggle', path: p, disabled: wantDisabled, backup: bak };
  }
  throw new Error('未知 skill 动作: ' + op);
}

/* -------------------------------------------------- 技能文件 CRUD（用户级技能根） */

function userSkillsRoot(c) { return path.resolve(c.base, '..', '..', 'skills'); }

function assertUserSkillFile(c, p) {
  const root = userSkillsRoot(c);
  const abs = path.resolve(String(p || ''));
  if (path.basename(abs).toLowerCase() !== 'skill.md') throw new Error('path 必须是 SKILL.md 文件');
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error('REFUSE: 只允许用户级技能根（' + root + '）内的 SKILL.md');
  return abs;
}

function actSkillFile(op, body, c) {
  const root = userSkillsRoot(c);
  if (op === 'create') {
    const name = String(body.name || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) throw new Error('技能名只允许 [A-Za-z0-9._-] 且以字母数字开头: ' + name);
    const dir = path.join(root, name);
    const file = path.join(dir, 'SKILL.md');
    if (fs.existsSync(file)) throw new Error('技能已存在: ' + name);
    const desc = String(body.description || '').replace(/\s+/g, ' ').trim();
    const text = String(body.body || '').trim();
    const content = '---\nname: ' + name + '\ndescription: ' + desc + '\n---\n\n' + (text || ('# ' + name)) + '\n';
    fs.mkdirSync(dir, { recursive: true });
    const bytes = writeAtomic(file, content, ['name: ' + name]);
    return { ok: true, action: 'skill.create', name, path: file, wrote: { file, bytes } };
  }
  if (op === 'update') {
    const p = assertUserSkillFile(c, body.path);
    if (!fs.existsSync(p)) throw new Error('找不到文件: ' + p);
    const next = String(body.content == null ? '' : body.content);
    if (!/^---\r?\n/.test(next)) throw new Error('SKILL.md 必须以 frontmatter (---) 开头');
    const fm = next.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fm) throw new Error('frontmatter 未闭合');
    if (!/^name:/m.test(fm[1])) throw new Error('frontmatter 缺 name:');
    const bak = snapshot(p);
    const bytes = writeAtomic(p, next, ['---']);
    return { ok: true, action: 'skill.update', path: p, backup: bak, wrote: { file: p, bytes } };
  }
  if (op === 'delete') {
    const p = assertUserSkillFile(c, body.path);
    if (!fs.existsSync(p)) throw new Error('找不到文件: ' + p);
    const bak = snapshot(p);
    fs.unlinkSync(p);
    walPush(c, { action: 'skill-delete', path: p, backup: bak });
    return { ok: true, action: 'skill.delete', path: p, backup: bak };
  }
  if (op === 'rename') {
    const oldPath = assertUserSkillFile(c, body.path);
    if (!fs.existsSync(oldPath)) throw new Error('找不到文件: ' + oldPath);
    const newName = String(body.newName || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(newName)) throw new Error('新名字只允许 [A-Za-z0-9._-] 且以字母数字开头: ' + newName);
    const oldDir = path.dirname(oldPath);
    const newDir = path.join(path.dirname(oldDir), newName);
    if (oldDir === newDir) throw new Error('新旧名字相同: ' + newName);
    if (fs.existsSync(newDir)) throw new Error('目标目录已存在: ' + newDir);
    const bak = snapshot(oldPath);
    fs.renameSync(oldDir, newDir);
    const newPath = path.join(newDir, 'SKILL.md');
    try {
      const txt = read(newPath) || '';
      const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (!m) throw new Error('SKILL.md 缺少 frontmatter，无法重命名');
      let block = m[1];
      block = /^name:/m.test(block) ? block.replace(/^name:.*$/m, 'name: ' + newName) : ('name: ' + newName + '\n' + block);
      const next = txt.replace(m[0], '---\n' + block + '\n---');
      writeAtomic(newPath, next, ['name: ' + newName]);
    } catch (e) {
      try { fs.renameSync(newDir, oldDir); } catch (e2) { /* 回滚失败保留现场 */ }
      throw e;
    }
    walPush(c, { action: 'skill-rename', from: oldDir, to: newDir, backup: bak });
    return { ok: true, action: 'skill.rename', path: newPath, name: newName, backup: bak };
  }
  throw new Error('未知 skill 文件动作: ' + op);
}

/* ------------------------------------------------------------------ 备份与重载 */

export function listBackups(profile) {
  const c = ctxOf(profile);
  const out = [];
  for (const f of fs.readdirSync(c.base)) {
    if (!/\.bak-(pstack-triad|pstack-triad-rules|rename|skillprobe)/.test(f)) continue;
    try {
      const st = fs.statSync(path.join(c.base, f));
      out.push({ name: f, bytes: st.size, mtime: st.mtime.toISOString(), target: f.startsWith('package.json') ? 'package.json' : 'cordis.patch.yml', kind: 'profile' });
    } catch (e) {}
  }
  /* 技能文件备份（skill.update / skill.delete 会在同目录留 SKILL.md.bak-*）：name 用 <技能目录>/<文件名> 以便还原时定位 */
  try {
    const root = userSkillsRoot(c);
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const dir = path.join(root, d.name);
      for (const f of fs.readdirSync(dir)) {
        if (!/^SKILL\.md\.bak-/.test(f)) continue;
        try {
          const st = fs.statSync(path.join(dir, f));
          out.push({ name: d.name + '/' + f, bytes: st.size, mtime: st.mtime.toISOString(), target: 'SKILL.md', skill: d.name, kind: 'skill' });
        } catch (e) {}
      }
    }
  } catch (e) { /* 技能根不存在时忽略 */ }
  out.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return { ok: true, action: 'backup.list', profile: c.profile, dir: c.base, files: out };
}

/** 备份清理：保留最近 keep 个（最新一个永不删），其余按 mtime 从旧到新删除。
 *  与 trim 的 maxDrafts 同思路：备份没有上限就等于没有管理。
 *  confirm !== true 时只返回计划，不删任何文件。 */
export function pruneBackups(profile, keep, confirm) {
  const c = ctxOf(profile);
  const k = Number.isFinite(Number(keep)) ? Math.max(1, Math.floor(Number(keep))) : 10;
  const files = [];
  for (const f of fs.readdirSync(c.base)) {
    if (!/\.bak-(pstack-triad|pstack-triad-rules|rename|skillprobe)/.test(f)) continue;
    try {
      const st = fs.statSync(path.join(c.base, f));
      if (st.isFile()) files.push({ name: f, bytes: st.size, mtime: st.mtime.toISOString() });
    } catch (e) { /* 单个文件 stat 失败不影响整体 */ }
  }
  files.sort((a, b) => (a.mtime < b.mtime ? 1 : -1)); // 新→旧
  const keepList = files.slice(0, k);
  const dropList = files.slice(k);
  const plan = {
    ok: true,
    action: 'backup.prune',
    profile: c.profile,
    dir: c.base,
    keep: k,
    total: files.length,
    kept: keepList.map((x) => x.name),
    drop: dropList.map((x) => x.name),
    bytesFreed: dropList.reduce((a, b) => a + b.bytes, 0),
    confirmed: confirm === true,
    deleted: [],
  };
  if (confirm !== true) return plan;
  for (const f of dropList) {
    try { fs.unlinkSync(path.join(c.base, f.name)); plan.deleted.push(f.name); }
    catch (e) { /* 删不掉的留着，下次还能再试 */ }
  }
  walPush(c, { action: 'backup-prune', keep: k, deleted: plan.deleted.length, bytesFreed: plan.bytesFreed });
  return plan;
}

export function restoreBackup(profile, file, confirm) {
  const c = ctxOf(profile);
  const name = String(file || '');
  if (!/\.bak-(pstack-triad|pstack-triad-rules|rename|skillprobe)/.test(name)) throw new Error('只允许还原 .bak-(pstack-triad|rename|skillprobe)* 备份: ' + name);
  if (confirm !== true) throw new Error('还原备份必须显式 confirm:true');
  /* 技能备份：<技能目录>/SKILL.md.bak-* -> 同上目录的 SKILL.md */
  if (/SKILL\.md\.bak-/.test(name)) {
    const root = userSkillsRoot(c);
    const src = path.resolve(root, name);
    if (src !== root && !src.startsWith(root + path.sep)) throw new Error('REFUSE: 技能备份路径越界: ' + name);
    if (!fs.existsSync(src)) throw new Error('备份不存在: ' + name);
    const target = src.replace(/\.bak-.*$/, '');
    if (path.basename(target).toLowerCase() !== 'skill.md') throw new Error('备份目标不是 SKILL.md: ' + name);
    const safety = fs.existsSync(target) ? snapshot(target) : null;
    fs.copyFileSync(src, target);
    const back = read(target) || '';
    if (!/^---\r?\n/.test(back)) throw new Error('还原后不是 SKILL.md（缺 frontmatter）：已保留现场');
    walPush(c, { action: 'backup-restore', file: name, safety, kind: 'skill' });
    return { ok: true, action: 'backup.restore', kind: 'skill', restored: name, target, safety, bytes: Buffer.byteLength(back, 'utf8') };
  }
  const src = path.join(c.base, name);
  if (!fs.existsSync(src)) throw new Error('备份不存在: ' + name);
  const target = name.startsWith('package.json') ? c.pkgPath : c.patchPath;
  const safety = snapshot(target);
  fs.copyFileSync(src, target);
  const back = read(target) || '';
  if (!back.includes('pstack-triad') && !name.startsWith('package.json')) throw new Error('还原后回读不到 pstack-triad 字样，可疑：已保留现场');
  walPush(c, { action: 'backup-restore', file: name, safety });
  return { ok: true, action: 'backup.restore', restored: name, target, safety, bytes: Buffer.byteLength(back, 'utf8') };
}

export function reload(profile) {
  const c = ctxOf(profile);
  const r = pokeReload(c);
  return { ok: true, action: 'reload', reload: r, profile: c.profile };
}

/* ------------------------------------------------------------------- 统一入口 */

export function runAction(op, body, opts) {
  const b = body && typeof body === 'object' ? body : {};
  const c = ctxOf((opts && opts.profile) || b.profile);
  const kind = String(op || '');
  try {
    if (kind === 'rule.add' || kind === 'rule.update' || kind === 'rule.remove' || kind === 'rule.toggle' || kind === 'rule.order') {
      return actRule(kind.split('.')[1], b, c);
    }
    if (kind === 'mcp.add' || kind === 'mcp.remove' || kind === 'mcp.toggle' || kind === 'mcp.reconnect') return actMcp(kind.split('.')[1], b, c);
    if (kind === 'skill.add' || kind === 'skill.remove' || kind === 'skill.toggle') return actSkill(kind.split('.')[1], b, c);
    if (kind === 'skill.create' || kind === 'skill.update' || kind === 'skill.delete' || kind === 'skill.rename') return actSkillFile(kind.split('.')[1], b, c);
    if (kind === 'backup.list') return listBackups(c.profile);
    if (kind === 'backup.restore') return restoreBackup(c.profile, b.file, b.confirm === true);
    if (kind === 'backup.prune') return pruneBackups(c.profile, b.keep, b.confirm === true);
    if (kind === 'reload') return reload(c.profile);
    return { ok: false, action: kind, error: '未知动作: ' + kind };
  } catch (error) {
    return { ok: false, action: kind, error: String((error && error.message) || error) };
  }
}
