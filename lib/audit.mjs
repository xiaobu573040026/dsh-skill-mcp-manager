/** pstack-triad · 成本审计与基线漂移
 *
 * 设计取舍（对照 dsh-plugin-trim / dsh-plugin-ops-core 后确定）：
 *  - 只做静态估算，不连宿主、不执行 !!js、不 import 未加载插件。
 *  - 严格区分两种成本：
 *      resident  = 每轮都进上下文（渲染后的规则段 + skill 目录行）
 *      onDemand  = 用到才读（SKILL.md 正文）
 *    把两者相加报一个总数是骗人，这里分开列。
 *  - MCP 工具 schema 是真正的常驻大户，静态拿不到，如实标注 counted:false。
 *  - 规则段优先用「渲染后的文本」计量；只有拿不到渲染结果时才退回 rules.json 近似，
 *    并在 source 字段里写明是哪种口径，避免两个数字自相矛盾。
 */
import fs from 'node:fs';
import path from 'node:path';
import { HOST_BUNDLE_SKILLS, ALL_HOST_SKILLS, isHostSkill } from './inventory.mjs';

export const AUDIT_BASIS = 'static-estimate';
export const AUDIT_CAVEAT =
  'token 为静态估算（CJK 1 字≈1 token，ASCII 3.6 字≈1 token），误差约 ±25%，只用于横向比较与发现异常大户，不是计费口径。';

/** 粗估 token 数 */
export function estimateTokens(text) {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (c >= 0x2e80) cjk += 1;
    else other += 1;
  }
  return Math.round(cjk + other / 3.6);
}

function sizeOfDir(dir) {
  let files = 0;
  let bytes = 0;
  const walk = (d) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else {
        try { files += 1; bytes += fs.statSync(f).size; } catch { /* 忽略 */ }
      }
    }
  };
  walk(dir);
  return { files, bytes };
}

function listBackupsOf(profileBase) {
  const out = [];
  let list = [];
  try { list = fs.readdirSync(profileBase); } catch { return out; }
  for (const f of list) {
    if (!/\.bak-/.test(f)) continue;
    const full = path.join(profileBase, f);
    // own = 本工具白名单前缀；其余是历史遗留或其他工具写的，只统计不处理
    const own = /\.bak-(pstack-triad|pstack-triad-rules|rename|skillprobe)/.test(f);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) out.push({ file: f, bytes: st.size, mtime: st.mtime.toISOString(), own });
    } catch { /* 忽略 */ }
  }
  return out.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

/** 主审计：输入 scanAll() 的 inventory，输出成本结构 + 自动发现 */
export function auditCost(inv, opts) {
  const o = opts || {};
  const skills = inv.skills || [];
  const mcp = inv.mcp || [];
  const profiles = inv.profiles || [];

  // ---- 常驻 1：规则段 ----
  let ruleBytes = 0;
  let ruleCount = 0;
  let ruleItems = [];
  if (o.rulesFile) {
    try {
      const t = fs.readFileSync(o.rulesFile, 'utf8');
      ruleBytes = Buffer.byteLength(t);
      const doc = JSON.parse(t);
      const rs = Array.isArray(doc.rules) ? doc.rules : [];
      ruleCount = rs.filter((r) => r && r.enabled !== false).length;
      ruleItems = rs.map((r) => ({
        id: r.id || '?',
        enabled: r.enabled !== false,
        bytes: Buffer.byteLength(String(r.text || '')),
        tokens: estimateTokens(String(r.text || '')),
      }));
    } catch { /* 缺失或坏 JSON 时保持 0，不编造 */ }
  }
  const rendered = typeof o.rendered === 'string' ? o.rendered : null;
  // 三种口径必须能区分：真读到渲染文本 / 渲染结果为空（没有启用规则）/ 读不到规则文件
  const hasRendered = typeof rendered === 'string' && rendered.length > 0;
  const ruleSection = hasRendered
    ? { bytes: Buffer.byteLength(rendered), tokens: estimateTokens(rendered), rules: ruleCount, source: 'rendered', items: ruleItems }
    : (typeof rendered === 'string'
      ? { bytes: 0, tokens: 0, rules: 0, source: 'empty', items: ruleItems }
      : { bytes: ruleBytes, tokens: ruleBytes ? Math.round(ruleBytes / 2.2) : 0, rules: ruleCount, source: 'rules-json-approx', items: ruleItems });

  // ---- 常驻 2：skill 目录行 ----
  // 宿主通过 includeDefaultRoots 自带一批 skill，它们不在任何 profile patch 里，
  // 统计口径必须与 /api/state 的 skills 数一致（只算我们配置的），宿主自带的单列。
  // host-bundle 是宿主安装目录自带的 skill（includeDefaultRoots），不是 profile 配置。
  // 不能依赖调用方有没有把 HOST_BUNDLE_SKILLS 拼进 inv.skills —— 否则 CLI 报 2 个、宿主进程报 0 个，
  // 同一份代码两个入口给出不同答案（drift 会因此永久误报「skill 被删」）。
  // 宿主自带（host-bundle + host-default-root）单列，且用前缀判定而不是枚举值
  const hostSkills = ALL_HOST_SKILLS;
  const ownSkills = skills.filter((s) => !isHostSkill(s));
  const catalogItems = ownSkills.map((s) => {
    const line = String(s.name || '') + ': ' + String(s.description || '');
    return {
      name: s.name || '?',
      source: s.source || '?',
      owner: s.owner || '?',
      profile: s.profile || '?',
      // 口径必须与 hint 一致：inventory 把 description 截到 240 个「字符」，
      // 这里若用 byteLength，中文描述会虚高约 3 倍（208 字符报成 382）。
      descChars: String(s.description || '').length,
      tokens: estimateTokens(line),
    };
  });
  const catalogTokens = catalogItems.reduce((a, b) => a + b.tokens, 0);

  // ---- 按需：SKILL.md 正文 ----
  const bodyItems = ownSkills
    .map((s) => ({ name: s.name || '?', bytes: s.bytes || 0, tokens: Math.round((s.bytes || 0) / 3.6) }))
    .sort((a, b) => b.bytes - a.bytes);
  const bodyBytes = bodyItems.reduce((a, b) => a + b.bytes, 0);
  const bodyTokens = bodyItems.reduce((a, b) => a + b.tokens, 0);

  // ---- 磁盘 ----
  const patchItems = profiles.map((p) => ({
    profile: p.profile,
    bytes: p.patch ? p.patch.bytes : 0,
    lines: p.patch ? p.patch.lines : 0,
    entries: p.entryCount || 0,
    backups: p.patch ? p.patch.backups : 0,
    present: !!p.patch,
  }));
  const backups = profiles.map((p) => {
    const files = listBackupsOf(p.base);
    const own = files.filter((f) => f.own);
    const foreign = files.filter((f) => !f.own);
    return {
      profile: p.profile,
      files: files.length,
      bytes: files.reduce((a, b) => a + b.bytes, 0),
      ownFiles: own.length,
      ownBytes: own.reduce((a, b) => a + b.bytes, 0),
      foreignFiles: foreign.length,
      foreignBytes: foreign.reduce((a, b) => a + b.bytes, 0),
      oldest: files.length ? files[files.length - 1].mtime : null,
      newest: files.length ? files[0].mtime : null,
    };
  });
  const state = o.stateDir ? sizeOfDir(o.stateDir) : { files: 0, bytes: 0 };

  const residentTokens = ruleSection.tokens + catalogTokens;

  // ---- 自动发现（对标 trim 的「建议」层，只报事实与阈值，不替用户做决定）----
  const findings = [];
  const backupTotal = {
    files: backups.reduce((a, b) => a + b.files, 0),
    bytes: backups.reduce((a, b) => a + b.bytes, 0),
    ownFiles: backups.reduce((a, b) => a + b.ownFiles, 0),
    ownBytes: backups.reduce((a, b) => a + b.ownBytes, 0),
    foreignFiles: backups.reduce((a, b) => a + b.foreignFiles, 0),
    foreignBytes: backups.reduce((a, b) => a + b.foreignBytes, 0),
  };
  if (backupTotal.ownFiles > 20 || backupTotal.ownBytes > 200 * 1024) {
    findings.push({
      kind: 'backup-bloat',
      severity: 'warn',
      value: { files: backupTotal.ownFiles, bytes: backupTotal.ownBytes },
      hint: '本工具自己的备份没有上限，会一直堆积。跑 prune --keep 10 --yes 只留最近 10 个。',
    });
  }
  if (backupTotal.foreignFiles > 0) {
    findings.push({
      kind: 'foreign-backups',
      severity: 'info',
      value: { files: backupTotal.foreignFiles, bytes: backupTotal.foreignBytes },
      hint: '这些 .bak- 不是本工具写的（历史遗留或其他工具），按纪律不自动删。要清就手动确认后删。',
    });
  }
  if (catalogTokens > 1500) {
    findings.push({ kind: 'catalog-fat', severity: 'warn', value: catalogTokens, hint: 'skill 目录每轮常驻，超过 1500 token 就值得删掉不用的 skill 根。' });
  }
  for (const c of catalogItems) {
    if (c.descChars > 200) findings.push({ kind: 'description-long', severity: 'info', value: { name: c.name, chars: c.descChars }, hint: 'description 会被截到 240 字符并常驻目录，过长只增成本不增信息。' });
  }
  if (ruleSection.tokens > 1000) {
    findings.push({ kind: 'rule-section-fat', severity: 'warn', value: ruleSection.tokens, hint: '规则段每轮都注入，1000 token 以上建议拆成按需 skill。' });
  }
  if (bodyBytes > 200 * 1024) {
    findings.push({ kind: 'body-heavy', severity: 'info', value: { bytes: bodyBytes, tokens: bodyTokens }, hint: '按需正文不常驻，只在真被 skill 工具读取时才花；这里只做体量提示。' });
  }

  const hotspots = []
    .concat(ruleItems.map((r) => ({ kind: 'rule', name: r.id, tokens: r.tokens })))
    .concat(catalogItems.map((c) => ({ kind: 'skill-catalog', name: c.name, tokens: c.tokens })))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 8);

  return {
    generatedAt: new Date().toISOString(),
    basis: AUDIT_BASIS,
    caveat: AUDIT_CAVEAT,
    resident: {
      ruleSection,
      skillCatalog: { count: catalogItems.length, tokens: catalogTokens, items: catalogItems },
      hostBundle: {
        count: hostSkills.length,
        tokens: hostSkills.reduce((a, s) => a + estimateTokens(String(s.name || '') + ': ' + String(s.description || '')), 0),
        items: hostSkills.map((s) => s.name),
        note: '宿主安装目录自带的 skill（includeDefaultRoots），不在任何 profile patch 里，改动要动 DSH 安装而不是 patch。',
      },
      totalTokens: residentTokens,
    },
    onDemand: { skillBodies: { count: bodyItems.length, bytes: bodyBytes, tokens: bodyTokens, items: bodyItems } },
    mcp: {
      servers: mcp.length,
      names: mcp.map((m) => m.serverName || m.id || '?'),
      counted: false,
      note: 'MCP 工具 schema 是常驻成本的大头，但静态扫描拿不到，必须连上 server 才准。此处刻意不计入，避免给出虚假的总数。',
    },
    disk: { patch: patchItems, backups, state, backupTotal },
    hotspots,
    findings,
  };
}

/** 备份清理规划：保留最近 keep 个，其余标记为可删（只规划，不删） */
export function planBackupPrune(inv, keep) {
  const k = Number.isFinite(keep) ? Math.max(1, Math.floor(keep)) : 10;
  const plan = [];
  for (const p of inv.profiles || []) {
    // 只规划自家白名单备份：他人 .bak-（历史遗留/别的工具）一律不碰，
    // 否则「保留最近 k 个」会把别人的新备份算进名额、把自己的旧备份挤进待删名单。
    const files = listBackupsOf(p.base).filter((f) => f.own);
    const drop = files.slice(k);
    plan.push({
      profile: p.profile,
      total: files.length,
      keep: files.slice(0, k).map((f) => f.file),
      drop: drop.map((f) => f.file),
      bytesFreed: drop.reduce((a, b) => a + b.bytes, 0),
    });
  }
  return { keep: k, plan, totalDrop: plan.reduce((a, b) => a + b.drop.length, 0), totalBytesFreed: plan.reduce((a, b) => a + b.bytesFreed, 0) };
}

/** 基线文件路径 */
export function baselinePath(stateDir) {
  return path.join(stateDir, 'baseline.json');
}

export function readBaseline(stateDir) {
  try { return JSON.parse(fs.readFileSync(baselinePath(stateDir), 'utf8')); } catch { return null; }
}

/** 把当前状态写成基线（覆盖前留一份 .prev） */
export function writeBaseline(inv, stateDir, opts) {
  const o = opts || {};
  const p = baselinePath(stateDir);
  fs.mkdirSync(stateDir, { recursive: true });
  if (fs.existsSync(p)) {
    try { fs.copyFileSync(p, p + '.prev'); } catch { /* 留不下 prev 不阻断 */ }
  }
  const snap = {
    generatedAt: new Date().toISOString(),
    reason: o.reason || 'manual',
    profiles: (inv.profiles || []).map((x) => ({
      profile: x.profile,
      base: x.base,
      patchSha8: x.patch ? x.patch.sha8 || null : null,
      patchBytes: x.patch ? x.patch.bytes : 0,
      patchLines: x.patch ? x.patch.lines : 0,
      entries: x.entryCount || 0,
    })),
    // 只记 profile 侧。host-bundle / host-default-root 是 DSH 安装自带的固件，不随 patch 变；记进基线就只能指望
    // 两侧拼装顺序一致，一不一致就误报「skill 被删」。
    skills: (inv.skills || []).filter((s) => !isHostSkill(s))
      .map((s) => ({ name: s.name, profile: s.profile, source: s.source, bytes: s.bytes || 0, sha8: s.sha8 || null })),
    mcp: (inv.mcp || []).map((m) => ({ serverName: m.serverName || m.id, profile: m.profile, id: m.id, disabled: !!m.disabled })),
    stats: inv.stats || {},
  };
  const json = JSON.stringify(snap, null, 1);
  fs.writeFileSync(p, json + '\n', 'utf8');
  return { ok: true, path: p, bytes: Buffer.byteLength(json), generatedAt: snap.generatedAt };
}

/** 与基线比对：谁动了 patch、skill/MCP 增删 */
export function diffBaseline(inv, stateDir) {
  const base = readBaseline(stateDir);
  if (!base) {
    return { hasBaseline: false, verdict: 'no-baseline', hint: '先跑 drift --snapshot 建立基线，之后才能看出漂移。' };
  }
  // 判定侧也要剔除 host-bundle：CLI 的 build() 会把它拼进 inv.skills（给清单展示用），
  // 基线里则刻意不记。两侧不对称就会在每次检查都报「新增 2 个 skill」——误报比不报更坏。
  const nowSkills = (inv.skills || []).filter((s) => !isHostSkill(s)).map((s) => s.name);
  const oldSkills = (base.skills || []).map((s) => s.name);
  const nowMcp = (inv.mcp || []).map((m) => m.serverName || m.id);
  const oldMcp = (base.mcp || []).map((m) => m.serverName || m.id);
  const diffNames = (a, b) => ({ added: a.filter((x) => !b.includes(x)), removed: b.filter((x) => !a.includes(x)) });
  const profileChanges = [];
  for (const p of inv.profiles || []) {
    const old = (base.profiles || []).find((x) => x.profile === p.profile);
    if (!old) { profileChanges.push({ profile: p.profile, kind: 'new-profile' }); continue; }
    const nowSha = p.patch ? p.patch.sha8 || null : null;
    const nowBytes = p.patch ? p.patch.bytes : 0;
    const nowEntries = p.entryCount || 0;
    if (nowSha !== old.patchSha8 || nowBytes !== old.patchBytes || nowEntries !== old.entries) {
      profileChanges.push({
        profile: p.profile,
        kind: 'patch-changed',
        sha8: { from: old.patchSha8, to: nowSha },
        bytes: { from: old.patchBytes, to: nowBytes, delta: nowBytes - old.patchBytes },
        entries: { from: old.entries, to: nowEntries, delta: nowEntries - old.entries },
      });
    }
  }
  const skills = diffNames(nowSkills, oldSkills);
  const mcp = diffNames(nowMcp, oldMcp);
  const dirty = profileChanges.length > 0 || skills.added.length > 0 || skills.removed.length > 0 || mcp.added.length > 0 || mcp.removed.length > 0;
  return { hasBaseline: true, since: base.generatedAt, reason: base.reason || 'manual', profileChanges, skills, mcp, verdict: dirty ? 'drifted' : 'clean' };
}
