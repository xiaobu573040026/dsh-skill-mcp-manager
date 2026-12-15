/** pstack-triad/lib/inventory.mjs — 三域只读扫描器（零依赖，不执行插件代码） */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 对照表，不并入 scanAll：这些 skill 来自宿主，profile patch 里没有对应行，从 profile 侧也解析不到 asar；
// 并入会让每个 profile 都多出同样几条并触发假的 skill-name-dup 跨 profile 冲突。
//
// 分两个来源，因为它们的可验证性不同：
//  - host-bundle：宿主安装目录里的打包 skill（app.asar），名字固定，历史已知 2 条。
//  - host-default-root：includeDefaultRoots 注入的默认 skill 根（office 系列）。
//
// 2026-12-12 事故：对照表原来只有上面 2 条，而本会话 catalog 有 19 个 skill —— 差的 4 条正是 office 系列，
// 它们磁盘上没有路径（app.asar\dsh 实测不存在），于是 `list skills` 报 16，用户以为只装了 16 个。
// 清单漏掉的那几条，恰好是唯一「看得到效果却看不到文件」的那几条。
export const HOST_BUNDLE_SKILLS = [
  { name: 'diagnose-windows-sandbox-acl', source: 'host-bundle', owner: '@deepseek-ai/dsh-base', writeState: 'virtual', complete: false },
  { name: 'hindsight-coding-agent', source: 'host-bundle', owner: '@deepseek-ai/dsh-base', writeState: 'virtual', complete: false },
];

export const HOST_DEFAULT_ROOT_SKILLS = [
  { name: 'office', source: 'host-default-root', owner: '@deepseek-ai/dsh-base', writeState: 'virtual', complete: false },
  { name: 'office-docx', source: 'host-default-root', owner: '@deepseek-ai/dsh-base', writeState: 'virtual', complete: false },
  { name: 'office-pptx', source: 'host-default-root', owner: '@deepseek-ai/dsh-base', writeState: 'virtual', complete: false },
  { name: 'office-xlsx', source: 'host-default-root', owner: '@deepseek-ai/dsh-base', writeState: 'virtual', complete: false },
];

/** 全部宿主自带 skill（两个来源合并）。审计口径必须用这个，否则成本只算 2 条、漏掉 4 条。 */
export const ALL_HOST_SKILLS = HOST_BUNDLE_SKILLS.concat(HOST_DEFAULT_ROOT_SKILLS);

/** 宿主来源判定。用前缀而不是枚举具体值：将来再加一类 host-* 不会因为漏改这里污染基线与成本口径。 */
export const isHostSkill = (s) => typeof s?.source === 'string' && s.source.startsWith('host-');

const sha8 = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 8);
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const frontmatter = (txt) => {
  const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const o = {};
  if (!m) return o;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) o[kv[1]] = kv[2].replace(/^['\"]|['\"]$/g, '');
  }
  return o;
};

/** 容错 patch 解析：只认顶层 `- id:` / `- insert:` 块；保留原行号用于回写定位 */
export function parsePatch(text) {
  const lines = text.split(/\r?\n/);
  const blocks = []; let cur = null;
  const push = () => { if (cur) blocks.push(cur); cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]; const t = ln.trim();
    if (!t || t.startsWith('#')) { if (cur) cur.lines.push(ln); continue; }
    const isInsertTop = /^-\s*insert:\s*$/.test(ln);
    const idTop = ln.match(/^-\s*id:\s*(.+)$/);
    const idNested = ln.match(/^\s+-\s*id:\s*(.+)$/);
    if (isInsertTop) { push(); cur = { form: 'insert', id: null, at: i + 1, startLine: i, lines: [ln] }; continue; }
    if (idTop) { push(); cur = { form: 'id', id: idTop[1].trim(), at: i + 1, startLine: i, lines: [ln] }; continue; }
    if (idNested) {
      if (cur && cur.form === 'insert' && cur.id === null) { cur.id = idNested[1].trim(); cur.at = i + 1; cur.lines.push(ln); continue; }
      push(); cur = { form: 'insert', id: idNested[1].trim(), at: i + 1, startLine: i, lines: [ln] }; continue;
    }
    if (cur) cur.lines.push(ln);
  }
  push();
  return blocks.map((b) => {
    const body = b.lines.join('\n');
    const g = (re) => { const m = body.match(re); return m ? m[1].trim().replace(/^['\"]|['\"]$/g, '') : null; };
    const id = b.id || (body.match(/^\s*id:\s*(.+)$/m) || [])[1];
    const name = g(/^\s*name:\s*(.+)$/m);
    const serverName = g(/^\s*serverName:\s*(.+)$/m);
    const transport = g(/^\s*transport:\s*(.+)$/m);
    const providerName = g(/^\s*providerName:\s*(.+)$/m);
    // bundledSkillDir 是我们自己写的 !!js 表达式，必须原样保留（首尾引号不能 strip，否则表达式失真）
    const bundledSkillDir = (body.match(/^\s*bundledSkillDir:\s*(.+)$/m) || [])[1];
    const command = g(/^\s*command:\s*(.+)$/m);
    // args 是流式列表：必须按引号外的逗号切并解转义，否则 Windows 路径与 --flag=1 会被揉成一个字符串
    const argsM = body.match(/^\s*args:\s*\[(.*)\]\s*$/m);
    const args = argsM ? parseFlowList(argsM[1]) : null;
    // env 是子块：值里的 = 属于值（B=x=y），不能被当分隔符切两半
    const env = {};
    {
      const bl = body.split('\n');
      const ei = bl.findIndex((l) => /^\s*env:\s*$/.test(l));
      if (ei >= 0) {
        const baseIndent = (bl[ei].match(/^[ \t]*/) || [''])[0].length;
        for (let j = ei + 1; j < bl.length; j++) {
          const l = bl[j];
          if (!l.trim()) continue;
          const ind = (l.match(/^[ \t]*/) || [''])[0].length;
          if (ind <= baseIndent) break;
          const kv = l.match(/^[ \t]+([A-Za-z_][A-Za-z0-9_.-]*):[ \t]*(.*)$/);
          if (!kv) continue;
          const raw = kv[2].trim();
          env[kv[1]] = raw.startsWith('"') ? decodeQuoted(raw.replace(/^"/, '').replace(/"$/, '')) : raw.replace(/^'|'$/g, '');
        }
      }
    }
    const disabled = /^\s*disabled:\s*(true|!!\[[^\]]*\])/m.test(body);
    // 只认真正的规则声明键。原来用 prompt[A-Za-z]* 通配，把 dsh-free-search 的 UI 状态键
    // （promptStatePages / promptToolsLang / promptDisplayPages …）当成了规则声明，list rules 里出现一条 bytes=0 的假规则。
    const promptKeys = [...body.matchAll(/^\s*(prompt|promptFile|promptText|promptPath|rules|instructions):/gm)].map((m) => m[1]);
    let kind = 'plugin';
    if (serverName || transport) kind = 'mcp';
    else if (providerName || /bundledSkillDir/.test(body)) kind = 'skill-root';
    else if (promptKeys.length) kind = 'rule';
    const cfg = {};
    if (serverName) cfg.serverName = serverName;
    if (transport) cfg.transport = transport;
    if (command) cfg.command = command;
    if (args) cfg.args = args;
    if (Object.keys(env).length) cfg.env = env;
    if (providerName) cfg.providerName = providerName;
    if (bundledSkillDir) cfg.bundledSkillDir = bundledSkillDir.trim();
    for (const k of ['toolCallTimeoutMs', 'startupTimeoutMs']) { const v = g(new RegExp('^\\s*' + k + ':\\s*(.+)$', 'm')); if (v) cfg[k] = v; }
    return { id: id ? id.trim().replace(/^['\"]|['\"]$/g, '') : null, name, disabled, kind, line: b.at, form: b.form, promptKeys, config: cfg, raw: body.length };
  });
}

export function scanSkillsDir(dir, pkgKey) {
  const out = [];
  if (!exists(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!isDir(path.join(dir, e.name))) continue;
    const sm = path.join(dir, e.name, 'SKILL.md');
    const txt = read(sm);
    if (!txt) continue;
    const fm = frontmatter(txt);
    out.push({
      name: fm.name || e.name, dirName: e.name, description: (fm.description || '').slice(0, 240),
      path: sm, bytes: Buffer.byteLength(txt), sha8: sha8(txt),
      disabled: /^(true|yes|1)$/i.test(String(fm['disable-model-invocation'] || '')),
      writeState: 'editable', complete: true, owner: pkgKey, source: 'plugin', groupKey: pkgKey,
    });
  }
  return out;
}

export function scanProfile(profileName, base) {
  const originOf = (name, deps) => {
    const spec = deps[name];
    if (!spec) return name.startsWith('@deepseek-ai/') ? 'builtin' : 'npm-transitive';
    if (/^(link|file|portal):/.test(spec)) return 'local-' + spec.split(':')[0];
    if (/^workspace:/.test(spec)) return 'workspace';
    return name.startsWith('@deepseek-ai/dsh-') ? 'builtin' : 'npm';
  };
  const rec = { profile: profileName, base, pkg: null, patch: null, entries: [], plugins: [], skills: [], mcp: [], rules: [], anomalies: [] };
  const pkgTxt = read(path.join(base, 'package.json'));
  try { rec.pkg = pkgTxt ? JSON.parse(pkgTxt) : null; } catch { rec.anomalies.push({ kind: 'pkg-json-invalid', path: path.join(base, 'package.json') }); }
  const patchPath = path.join(base, 'cordis.patch.yml');
  const pt = read(patchPath);
  if (pt) {
    rec.patch = { path: patchPath, bytes: Buffer.byteLength(pt), lines: pt.split(/\r?\n/).length, sha8: sha8(pt), backups: 0 };
    rec.entries = parsePatch(pt);
    rec.patch.backups = fs.readdirSync(base).filter((f) => /^cordis\.patch\.yml\.bak/.test(f)).length;
  } else rec.anomalies.push({ kind: 'patch-missing', path: patchPath });

  const deps = Object.assign({}, (rec.pkg && rec.pkg.dependencies) || {}, (rec.pkg && rec.pkg.devDependencies) || {});
  const nm = path.join(base, 'node_modules');
  if (exists(nm)) {
    for (const e of fs.readdirSync(nm, { withFileTypes: true })) {
      const names = [];
      if (e.name.startsWith('@') && isDir(path.join(nm, e.name))) for (const s of fs.readdirSync(path.join(nm, e.name))) names.push(e.name + '/' + s);
      else if (!e.name.startsWith('.') && isDir(path.join(nm, e.name))) names.push(e.name);
      for (const full of names) {
        const dir = path.join(nm, full);
        let pj = null; try { pj = JSON.parse(read(path.join(dir, 'package.json'))); } catch {}
        if (!pj) continue;
        const sk = scanSkillsDir(path.join(dir, 'skills'), full);
        rec.skills.push(...sk.map((s) => ({ ...s, profile: profileName })));
        if (pj.dsh) rec.plugins.push({ pkg: full, version: pj.version, dir, origin: originOf(full, deps), ownPatch: exists(path.join(dir, 'cordis.patch.yml')), skills: sk.map((s) => s.name), client: (pj.dsh.client && pj.dsh.client.platform) || null });
        for (const dirName of ['prompt', 'prompts', 'instructions', 'rules']) {
        const ptDir = path.join(dir, dirName);
        if (exists(ptDir)) {
          for (const f of fs.readdirSync(ptDir)) {
            const fp = path.join(ptDir, f);
            const t = read(fp);
            if (t) rec.rules.push({ scope: 'plugin-' + dirName, owner: full, profile: profileName, path: fp, bytes: Buffer.byteLength(t), writeState: 'editable', complete: true });
          }
        }
      }
    }
  }
    }

  // ---- patch 提及（patchMentioned）：只作信息，不作判定 ----
  // 最初想用它判「宿主会不会装载」，实测两条反例就推翻了：
  //   modlens：SKILL.md 完整、profile 内可写、profile patch 无任何 liustack 行 → 本会话 catalog 里也没有它（文件存在但不生效）。
  //   ig5-* / archify：profile patch 里同样没有行（或只有 name: dsh-infinite-gen-5 这种不带 skill 根的），catalog 里却有 8 个 ig5 skill + archify。
  // 真实装载还经过各插件自带的 bundle layer patch，以及宿主 includeDefaultRoots 的默认扫描根 —— 两者都不在这份数据里。
  // 所以这个字段只能回答「profile patch 有没有提到这个包」，不能回答「装没装」。
  // 判定用字符串包含而不是解析 !!js 表达式：bundledSkillDir 是 createRequire(...).resolve('pkg/package.json') 这类代码，
  // 只要里面出现包名就算提到（不执行它，避免为了一份清单去跑别人的表达式）。
  const mentionedText = rec.entries.filter((e) => !e.disabled)
    .map((e) => [e.name, e.id, ...Object.values(e.config || {})].filter(Boolean).join(' ')).join('\n');
  for (const s of rec.skills) s.patchMentioned = Boolean(s.owner && mentionedText.includes(s.owner));
  for (const e of rec.entries) {
    if (e.kind === 'mcp') rec.mcp.push({ ...e.config, profile: profileName, id: e.id, disabled: e.disabled, line: e.line, source: 'cordis.patch.yml', owner: e.name, writeState: 'editable', complete: true });
    else if (e.kind === 'rule') rec.rules.push({ scope: 'patch-row', owner: e.name || e.id, profile: profileName, id: e.id, keys: e.promptKeys, line: e.line, path: (rec.patch ? rec.patch.path : '') + '#' + e.line, bytes: 0, writeState: 'editable', complete: true });
  }
  if (rec.entries.length && rec.patch) {
    const ids = rec.entries.map((e) => e.id).filter(Boolean);
    const seen = new Set();
    for (const id of ids) { if (seen.has(id)) rec.anomalies.push({ kind: 'entry-id-dup', id, path: rec.patch.path }); seen.add(id); }
  }
  for (const [fp, scope] of [[path.join(base, 'AGENTS.md'), 'profile'], [path.join(base, 'CLAUDE.md'), 'profile']]) {
    const t = read(fp);
    if (t) rec.rules.push({ scope, owner: 'user', profile: profileName, path: fp, bytes: Buffer.byteLength(t), writeState: 'editable', complete: true });
  }
  const pjs = path.join(base, 'projects');
  if (exists(pjs)) for (const e of fs.readdirSync(pjs, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    for (const f of ['AGENTS.md', 'CLAUDE.md']) {
      const fp = path.join(pjs, e.name, f);
      const t = read(fp);
      if (t) rec.rules.push({ scope: 'project', owner: 'user', project: e.name, profile: profileName, path: fp, bytes: Buffer.byteLength(t), writeState: 'editable', complete: true });
    }
  }
  return rec;
}

export function scanAll(dshHome) {
  const profRoot = path.join(dshHome, 'profiles');
  const names = exists(profRoot) ? fs.readdirSync(profRoot).filter((n) => exists(path.join(profRoot, n, 'package.json'))) : [];
  return names.map((n) => scanProfile(n, path.join(profRoot, n)));
}

export function crossProfileConflicts(profiles) {
  const out = [];
  const skills = profiles.flatMap((p) => p.skills.map((s) => ({ ...s, prof: p.profile })));
  const byName = new Map();
  for (const s of skills) byName.set(s.name, (byName.get(s.name) || []).concat([s]));
  for (const [k, v] of byName) if (v.length > 1) out.push({ kind: 'skill-name-dup', key: k, severity: 'warn', where: v.map((x) => x.prof + ':' + x.path) });
  const mcp = profiles.flatMap((p) => p.mcp.map((m) => ({ ...m, prof: p.profile })));
  const bySrv = new Map();
  for (const m of mcp) bySrv.set(m.serverName, (bySrv.get(m.serverName) || []).concat([m]));
  for (const [k, v] of bySrv) if (v.length > 1) out.push({ kind: 'mcp-server-dup', key: k, severity: 'error', where: v.map((x) => x.prof + '/' + x.id) });
  const within = [];
  for (const p of profiles) {
    const m = new Map();
    for (const e of p.entries) if (e.id) m.set(e.id, (m.get(e.id) || 0) + 1);
    for (const [k, n] of m) if (n > 1) within.push({ kind: 'loader-id-dup-in-profile', key: k, severity: 'error', where: [p.profile + ' x' + n] });
  }
  const cross = new Map();
  for (const p of profiles) for (const e of p.entries) if (e.id) cross.set(e.id, (cross.get(e.id) || new Set()).add(p.profile));
  for (const [k, set] of cross) if (set.size > 1) out.push({ kind: 'loader-id-cross-profile', key: k, severity: 'info', where: [...set] });
  return out.concat(within);
}
export function scanLooseDir(root) {
  const out = { plugins: [], skills: [] };
  if (!exists(root)) return out;
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const dir = path.join(root, e.name);
    if (!isDir(dir) || e.name.startsWith('.')) continue;
    let pj = null; try { pj = JSON.parse(read(path.join(dir, 'package.json'))); } catch {}
    const label = pj ? (pj.name || e.name) : e.name;
    const sk = scanSkillsDir(path.join(dir, 'skills'), label);
    out.skills.push(...sk.map((s) => ({ ...s, profile: '(dsh/plugins)', source: 'dsh-plugins-dir' })));
    if (pj) out.plugins.push({ profile: '(dsh/plugins)', pkg: label, version: pj.version || '-', dir, origin: 'dsh-plugins-dir', ownPatch: exists(path.join(dir, 'cordis.patch.yml')), skills: sk.map((s) => s.name), client: exists(path.join(dir, 'lib', 'client.mjs')) || exists(path.join(dir, 'lib', 'client.js')) });
    else if (sk.length) out.plugins.push({ profile: '(dsh/plugins)', pkg: e.name, version: '-', dir, origin: 'dsh-plugins-dir', ownPatch: exists(path.join(dir, 'cordis.patch.yml')), skills: sk.map((s) => s.name), client: false });
  }
  return out;
}

// ---- 以下 4 段从会话事件流原样恢复（append 污染版的干净副本 L262-265 / L267-294 / L477-495）----
/** 引号内转义解码：YAML 双引号字符串与 JSON 兼容，所以直接交给 JSON.parse。 */
function decodeQuoted(v) {
  try { return JSON.parse('"' + v + '"'); } catch { return v; }
}

/** 解析 YAML 流式列表 ["a", "b"]。
 *  按引号外的逗号切，切完去引号并解码转义（\\  → \，\" → "）。
 *  为什么必须解码：清单里 Windows 路径 args: ["C:\\Program Files\\x y\\bin.js"]
 *  如果只切分不反转义，读者拿到的是双反斜杠，和真实 argv 不是一个东西。
 */
export function parseFlowList(src) {
  if (src == null) return null;
  const out = [];
  let cur = '';
  let quote = null;
  let quoted = false;
  // 逗号后的空白属于下一个 token 的外层，必须先 trim 再解码
  // （不 trim 会得到 ' @scope/pkg'，看着像引号里带空格，实际只是分隔符残留）
  const flush = () => {
    if (quoted) out.push(decodeQuoted(cur.trim()));
    else if (cur.trim() !== '') out.push(cur.trim());
    cur = '';
    quoted = false;
  };
  for (const ch of String(src)) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; }
    else if (ch === '"' || ch === "'") { quote = ch; quoted = true; }
    else if (ch === ',') flush();
    else cur += ch;
  }
  flush();
  return out;
}

// v0.4.1 MCP 断言核心（抽成纯函数，让 test 能用违规样本证明「会报错」）
export function checkMcpAddressable(recs, patchLines) {
  const lineBad = recs.filter((m) => !(Number.isInteger(m.line) && m.line >= 1 && m.line <= patchLines.length && String(patchLines[m.line - 1]).includes(m.id)));
  const fieldBad = recs.filter((m) => !m.serverName || !m.transport || typeof m.disabled !== 'boolean');
  if (!recs.length) return { state: 'pend', detail: '本 profile 没有 MCP 服务器' };
  if (lineBad.length) return { state: 'broken', detail: 'line-mismatch=' + lineBad.map((m) => m.id + '@L' + m.line).join(',') };
  if (fieldBad.length) return { state: 'broken', detail: 'missing-field=' + fieldBad.map((m) => m.id).join(',') };
  return { state: 'ok', detail: 'count=' + recs.length + ' lines=' + recs.map((m) => 'L' + m.line).join(',') };
}

export function checkMcpNameUnique(recs) {
  if (!recs.length) return { state: 'pend', detail: '本 profile 没有 MCP 服务器' };
  const c = new Map();
  for (const m of recs) c.set(m.serverName, (c.get(m.serverName) || 0) + 1);
  const dup = [...c.entries()].filter(([, n]) => n > 1);
  return dup.length
    ? { state: 'broken', detail: 'dup=' + dup.map(([k]) => k).join(',') }
    : { state: 'ok', detail: 'servers=' + recs.map((m) => m.serverName).join(',') };
}

/** 声明级检查：同名 loader 多实例 / bundle.patch 缺失 / 未默认列出。
 *  只在单个 profile 内判同名 —— 跨 profile 同名由 crossProfileConflicts 负责，
 *  这里再报一次会凭空把「装了两个 profile」说成冲突。
 *  mcp 行不参与（同名 mcp 服务器由 checkMcpNameUnique 负责）。
 */
export function declChecks(profiles) {
  const out = [];
  for (const p of profiles || []) {
    const entries = Array.isArray(p && p.entries) ? p.entries : [];
    const byName = new Map();
    for (const e of entries) {
      if (!e || !e.name || e.kind === 'mcp') continue;
      const cfg = e.config || {};
      const list = byName.get(e.name) || [];
      list.push({ id: e.id, line: e.line, kind: e.kind, providerName: cfg.providerName || null, bundledSkillDir: cfg.bundledSkillDir || null });
      byName.set(e.name, list);
    }
    for (const [name, list] of byName) {
      if (list.length < 2) continue;
      const provs = list.map((x) => x.providerName);
      // 合法多实例的唯一形态：每处都声明了 providerName 且两两不同。
      // 缺 providerName 或两处同一个 → 两个 loader 抢同一 name，宿主无法区分，按 collision 报。
      const distinct = provs.every((v) => !!v) && new Set(provs).size === provs.length;
      out.push({
        kind: distinct ? 'loader-multi-instance' : 'loader-multi-instance-collision',
        key: name,
        severity: distinct ? 'info' : 'error',
        where: list.map((x) => p.profile + '/' + x.id + '@L' + x.line).join(','),
        detail: 'providers=' + provs.map((v) => v || '(none)').join(','),
      });
    }
    for (const pl of (Array.isArray(p && p.plugins) ? p.plugins : [])) {
      const d = (pl && pl.dsh) || {};
      if (d.bundlePatch && d.bundlePatchExists === false) {
        out.push({ kind: 'bundle-patch-missing', key: pl.pkg, severity: 'warn', where: String(pl.dir || '') + '/' + d.bundlePatch, detail: 'dsh.bundle.patch 指向的文件不存在' });
      }
      if (d.listedByDefault === false) {
        out.push({ kind: 'bundle-not-default', key: pl.pkg, severity: 'info', where: String(pl.dir || ''), detail: 'listedByDefault=false，需显式安装才生效' });
      }
    }
  }
  return out;
}
