#!/usr/bin/env node
/** pstack-triad/skill.mjs — skill 根增删（只动自家 pstack-triad-sk-* 行）
 *  用法:
 *   skill list                      列所有 skill 根（providerName / 目录 / 实际 SKILL.md 数）
 *   skill add --provider NAME --pkg PKG [--subdir skills] [--apply]
 *   skill remove --provider NAME [--apply]     （只删带 # >>> pstack-triad-sk: NAME >>> 标记的块）
 *
 * 与 mcp.mjs 同一套纪律：自家前缀、写前 round-trip 自测、写后回读断言、失败还原备份、WAL 记账。
 * 额外一条（skill 特有）：add 前先证明目标目录里真的有 SKILL.md，否则装了也是空 provider。
 */
import fs from 'node:fs';
import path from 'node:path';
import { read, profileDir, profileNames, writeWal, readWal } from './lib/common.mjs';
import { createRequire } from 'node:module';
import { parsePatch } from './lib/inventory.mjs';
import * as B from './lib/block-write.mjs';

const argv = process.argv.slice(2);
const sub = argv[0] || 'list';
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i > -1 ? argv[i + 1] : d; };
const apply = argv.includes('--apply');
const profArg = opt('profile', 'desktop');
if (!profileNames().includes(profArg)) { console.error('profile not found: ' + profArg); process.exit(2); }
const base = profileDir(profArg);
const patchPath = path.join(base, 'cordis.patch.yml');
const txt = read(patchPath);
if (txt == null) { console.error('patch missing: ' + patchPath); process.exit(2); }
const entries = parsePatch(txt);
const ownPrefix = 'pstack-triad-sk-';
const rowIdFor = (p) => ownPrefix + String(p).replace(/[^A-Za-z0-9_.-]/g, '-');

/** 与宿主现有两条 pstack 行同形的 !!js 表达式：把包内子目录解析成绝对路径 */
const dirExpr = (pkg, subdir) =>
  "!!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve(" +
  JSON.stringify(pkg + '/package.json') +
  ")), '" + String(subdir).replace(/[^A-Za-z0-9_.\/-]/g, '') + "')";

function countSkills(absDir) {
  if (!absDir || !fs.existsSync(absDir)) return -1;
  let n = 0;
  for (const e of fs.readdirSync(absDir)) {
    try { if (fs.statSync(path.join(absDir, e)).isDirectory() && fs.existsSync(path.join(absDir, e, 'SKILL.md'))) n++; } catch {}
  }
  return n;
}

function renderBlock(provider, pkg, subdir, tailNlIn) {
  const L = [];
  L.push('- insert:');
  L.push('    - id: ' + rowIdFor(provider));
  L.push("      name: '@deepseek-ai/dsh-skill-filesystem'");
  L.push('      config:');
  L.push('        providerName: ' + provider);
  L.push('        includeDefaultRoots: true');
  L.push('        bundledSkillDir: ' + dirExpr(pkg, subdir));
  // v0.4.3: 与 MCP 域同一套机制 —— 自描述标记 + 块内 tail-nl，add→remove 字节级还原
  return B.renderManagedBlock({ tag: 'sk', name: provider, bodyLines: L, tailNlIn });
}

/** 从 !!js 表达式里还原包名与子目录（只认我们自己写的那种形状） */
function parseDirExpr(body) {
  const m = body.match(/createRequire\(baseUrl\)\.resolve\(["']([^"']+)\/package\.json["']\)\),\s*["']([^"']+)["']/);
  return m ? { pkg: m[1], subdir: m[2] } : null;
}

function skillRoots() {
  return entries.filter((e) => e.kind === 'skill-root').map((e) => {
    const m = (e.raw, txt.slice(0).split('\n'));
    const blockTxt = txt.split(/\r?\n/).slice(e.line - 1, e.line + 12).join('\n');
    const parsed = parseDirExpr(blockTxt);
    return { id: e.id, line: e.line, provider: (e.config && e.config.providerName) || null, own: String(e.id || '').startsWith(ownPrefix), pkg: parsed ? parsed.pkg : null, subdir: parsed ? parsed.subdir : null };
  });
}

if (sub === 'list') {
  const rows = skillRoots();
  console.log('profile ' + profArg + '  skill roots: ' + rows.length);
  for (const r of rows) {
    let n = '-';
    if (r.pkg) { try { const pj = path.dirname(require.resolve(r.pkg + '/package.json', { paths: [base] })); n = countSkills(path.join(pj, r.subdir)); } catch (err) { n = 'ERR'; } }
    console.log('  ' + String(r.provider).padEnd(20) + String(r.id).padEnd(28) + 'L' + String(r.line).padEnd(5) + String(r.pkg || '(unparsed)').padEnd(30) + '/ ' + String(r.subdir || '?').padEnd(8) + ' skills=' + n + (r.own ? '  [pstack-triad]' : ''));
  }
  process.exit(0);
}

if (sub === 'add') {
  const provider = opt('provider');
  const pkg = opt('pkg');
  const subdir = opt('subdir', 'skills');
  if (!provider || !pkg) { console.error('skill add --provider NAME --pkg PKG [--subdir skills] [--apply]'); process.exit(2); }
  if (!/^[A-Za-z0-9_.-]+$/.test(provider)) { console.error('providerName 只允许 [A-Za-z0-9_.-]：' + provider); process.exit(2); }
  const byProv = entries.filter((e) => e.kind === 'skill-root' && e.config && e.config.providerName === provider);
  if (byProv.length) { console.error('REFUSE: providerName 已存在 (' + byProv.map((e) => e.id).join(',') + ')。'); console.error('  同一 providerName 两处定义会被 doctor 判 loader-multi-instance-collision；先 remove 再 add。'); process.exit(3); }
  if (entries.some((e) => e.id === rowIdFor(provider))) { console.error('REFUSE: row 已存在: ' + rowIdFor(provider)); process.exit(3); }
  // 真的能扫到 skill 吗？解析包目录并数 SKILL.md
  let absDir = null;
  // ESM 里没有 require：必须用 createRequire 并把解析起点钉在 profile 目录，
  // 否则 precheck 永远拿不到真实目录（曾因此把「目录里根本没有 SKILL.md」也放过去）
  try {
    const reqFromProfile = createRequire(path.join(base, 'package.json'));
    absDir = path.join(path.dirname(reqFromProfile.resolve(pkg + '/package.json')), subdir);
  } catch (e) { console.error('WARN: 无法从 profile 解析 ' + pkg + '（依赖未声明或 node_modules 未链接），仅按字符串写入：' + e.message); }
  if (absDir) { const n = countSkills(absDir); if (n <= 0) { console.error('REFUSE: ' + absDir + ' 里没有任何 SKILL.md（数到 ' + n + ' 个）——装了也是空 provider。'); process.exit(3); } console.log('precheck: ' + absDir + ' 有 ' + n + ' 个 SKILL.md'); }
  const tailNlIn = B.tailNl(txt);
  const block = renderBlock(provider, pkg, subdir, tailNlIn);
  const rt = parsePatch(block);
  if (rt.length !== 1 || rt[0].kind !== 'skill-root' || rt[0].config.providerName !== provider) { console.error('SELFTEST FAIL: block 未 round-trip'); console.error(JSON.stringify(rt, null, 1)); process.exit(4); }
  if (!parseDirExpr(block)) { console.error('SELFTEST FAIL: bundledSkillDir 表达式无法被 parseDirExpr 还原'); process.exit(4); }
  console.log('--- block to append ---');
  console.log(block);
  console.log('--- round-trip ok: kind=skill-root provider=' + rt[0].config.providerName + ' ---');
  if (!apply) { console.log('(dry-run) 加 --apply 才落盘'); process.exit(0); }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bak = patchPath + '.bak-pstack-triad-' + stamp;
  fs.writeFileSync(bak, txt);
  const out = B.insertBlock(txt, block, tailNlIn);
  const tmp = patchPath + '.tmp-pstack-triad';
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, patchPath);
  // 写后三重回读：row 唯一 / providerName 唯一 / 块计数 1 / line 真指向含该 id 的行
  const after = read(patchPath);
  const all = parsePatch(after);
  const check = all.filter((e) => e.id === rowIdFor(provider));
  const provs = all.filter((e) => e.kind === 'skill-root' && e.config && e.config.providerName === provider);
  const blocks = B.countBlocks(after, 'sk', provider);
  const addrOk = check.length === 1 && check[0].line > 0 && String(after.split('\n')[check[0].line - 1] || '').includes(check[0].id);
  if (check.length !== 1 || provs.length !== 1 || blocks !== 1 || !addrOk) {
    console.error('FAIL 写后回读: row=' + check.length + ' provider=' + provs.length + ' blocks=' + blocks + ' line-addressable=' + addrOk + ' —— 从备份还原');
    fs.copyFileSync(bak, patchPath);
    process.exit(1);
  }
  const wal = readWal(profArg) || { tool: 'pstack-triad', profile: profArg, steps: [] };
  wal.steps.push({ action: 'skill-add', provider, pkg, subdir, row: rowIdFor(provider), at: new Date().toISOString(), backup: bak });
  writeWal(profArg, wal);
  console.log('OK added provider=' + provider + '  row=' + rowIdFor(provider) + '  @L' + check[0].line + '  backup=' + path.basename(bak));
  process.exit(0);
}

if (sub === 'remove') {
  const provider = opt('provider');
  if (!provider) { console.error('skill remove --provider NAME [--apply]'); process.exit(2); }
  const rowId = rowIdFor(provider);
  const own = entries.filter((e) => e.id === rowId);
  const foreign = entries.filter((e) => e.kind === 'skill-root' && e.config && e.config.providerName === provider && e.id !== rowId);
  if (!own.length && foreign.length) { console.error('REFUSE: provider ' + provider + ' 不是 pstack-triad 管理的行（id=' + foreign.map((e) => e.id).join(',') + '）。别人的行不由我们删。'); process.exit(3); }
  if (!own.length) { console.error('not found: row ' + rowId); process.exit(3); }
  const t = read(patchPath);
  // v0.4.3：按自描述标记区间删除，不再用正则推边界，也不压空行 —— 那会改到块外别人的字节
  const mk = B.marks('sk', provider);
  const dr = B.dropBlock(t, 'sk', provider);
  if (!dr.ok) {
    console.error('REFUSE: 找不到标记 ' + mk.start);
    console.error('  这多半是 v0.4.2 之前用旧算法写入的块（旧格式首行是 # pstack-triad managed: skill root …，没有标记）。');
    console.error('  旧块用正则推边界删除必然改到别人的字节，所以这里拒绝而不是「尽力试试」：请手工删那一行，或原样保留（它仍是合法配置）。');
    process.exit(3);
  }
  const bStart = t.indexOf(mk.start);
  const bEnd = t.indexOf(mk.end) + mk.end.length;
  console.log('--- block to remove ---');
  console.log(t.slice(bStart, bEnd).trimEnd());
  const drTail = dr.tailNl;
  if (!apply) { console.log('(dry-run) 加 --apply 才落盘  (还原尾部换行数 = ' + drTail + ')'); process.exit(0); }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bak = patchPath + '.bak-pstack-triad-' + stamp;
  fs.writeFileSync(bak, t);
  const out = dr.text;
  const tmp = patchPath + '.tmp-pstack-triad';
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, patchPath);
  const afterTxt = read(patchPath);
  const still = parsePatch(afterTxt).filter((e) => e.id === rowId);
  const blocksLeft = B.countBlocks(afterTxt, 'sk', provider);
  if (still.length || blocksLeft !== 0) {
    console.error('FAIL 写后回读: row=' + still.length + ' blocks=' + blocksLeft + ' —— 从备份还原');
    fs.copyFileSync(bak, patchPath);
    process.exit(1);
  }
  const wal = readWal(profArg) || { tool: 'pstack-triad', profile: profArg, steps: [] };
  wal.steps.push({ action: 'skill-remove', provider, row: rowId, at: new Date().toISOString(), backup: bak });
  writeWal(profArg, wal);
  console.log('OK removed provider=' + provider + '  backup=' + path.basename(bak));
  process.exit(0);
}

console.error('unknown subcommand: ' + sub + '  (list | add | remove)');
process.exit(2);
