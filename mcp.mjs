#!/usr/bin/env node
/** pstack-triad/mcp.mjs — MCP 服务器增删（只动自家 pstack-triad-mcp-* 块）
 *  用法:
 *   mcp list
 *   mcp add --server NAME --command CMD --arg A [--arg B]... [--env K=V]* [--transport stdio] [--apply]
 *   mcp add ... --args '[\"a\",\"b\"]'      （JSON 流式列表，含空格/引号时用这个或 --arg）
 *
 *   --spec-file FILE          （JSON：{server,transport,command,args,env}，参数完全不经 shell）
 *
 *   ⚠ 实测结论（两次独立复现）：参数里只要出现双引号，穿过 cmd 就可能被**保留成字面量字符**，
 *     于是 --arg ⟨@scope/pkg⟩ 到 node 手里变成值里带引号的 token（渲染成 args: [⟨\⟨@scope/pkg⟩⟩]）。
 *     --arg / --args 只适合不含引号的简单 token；要传 --flag=1、@scope/pkg、含空格路径，
 *     一律用 --spec-file，别和 shell 的引号层数打交道。
 *   mcp remove --server NAME [--apply]
 *
 * 写入规则（v0.4.2）：
 *   1. 块用自描述标记 `# >>> pstack-triad-mcp: NAME >>>` / `# <<< ... <<<` 包住，
 *      删除按标记区间走，不做「找下一个顶层项」的正则推断（那条路会误删别人的行）。
 *   2. 安装前文件的尾部换行数写进块内 `# tail-nl: N`，卸载时按它还原 —— 
 *      否则 add→remove 会差 1 字节（规则域踩过同一个坑）。
 *   3. 写后三重回读断言：row 唯一 / line 真指向该 id / serverName 在清单里唯一。
 *      任一失败立刻从备份还原并 exit 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import { read, profileDir, profileNames, writeWal, readWal } from './lib/common.mjs';
import { parsePatch, parseFlowList } from './lib/inventory.mjs';
import * as W from './lib/mcp-write.mjs';

const argv = process.argv.slice(2);
const sub = argv[0] || 'list';
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i > -1 ? argv[i + 1] : d; };
const all = (n) => { const out = []; for (let i = 0; i < argv.length; i++) if (argv[i] === '--' + n) out.push(argv[i + 1]); return out; };
const apply = argv.includes('--apply');
const profArg = opt('profile', 'desktop');
if (!profileNames().includes(profArg)) { console.error('profile not found: ' + profArg); process.exit(2); }
const base = profileDir(profArg);
const patchPath = path.join(base, 'cordis.patch.yml');
const txt = read(patchPath);
const entries = parsePatch(txt);
const rowIdFor = W.rowIdFor;

/** 写盘：先备份，再 tmp→rename，再回读断言；断言失败从备份还原。 */
function writeChecked(next, nm, done) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const bak = patchPath + '.bak-pstack-triad-' + stamp;
  fs.writeFileSync(bak, txt);
  const tmp = patchPath + '.tmp-pstack-triad';
  fs.writeFileSync(tmp, next);
  fs.renameSync(tmp, patchPath);
  const after = read(patchPath);
  const rowId = rowIdFor(nm);
  const rows = parsePatch(after).filter((e) => e.id === rowId);
  const problems = [];
  if (done === 'add') {
    if (rows.length !== 1) problems.push('row-count=' + rows.length);
    else {
      const lines = after.split('\n');
      if (!Number.isInteger(rows[0].line) || !String(lines[rows[0].line - 1] || '').includes(rowId)) problems.push('line-not-addressable@L' + rows[0].line);
      const sameName = parsePatch(after).filter((e) => e.config && e.config.serverName === nm);
      if (sameName.length !== 1) problems.push('serverName-count=' + sameName.length);
      if (W.countBlocks(after, nm) !== 1) problems.push('block-count=' + W.countBlocks(after, nm));
    }
  } else {
    if (rows.length) problems.push('row-still-present@L' + rows[0].line);
    if (W.countBlocks(after, nm)) problems.push('block-still-present=' + W.countBlocks(after, nm));
  }
  if (problems.length) {
    console.error('FAIL 写后回读: ' + problems.join(' , ') + ' —— 从备份还原');
    fs.copyFileSync(bak, patchPath);
    process.exit(1);
  }
  return { bak, after, row: rows[0] || null };
}

if (sub === 'list') {
  const rows = entries.filter((e) => e.kind === 'mcp');
  console.log('profile ' + profArg + '  mcp servers: ' + rows.length);
  for (const r of rows) {
    const c = r.config || {};
    const a = Array.isArray(c.args) && c.args.length ? ' ' + c.args.map((x) => JSON.stringify(x)).join(' ') : '';
    const ev = c.env && Object.keys(c.env).length ? ' env={' + Object.keys(c.env).join(',') + '}' : '';
    console.log('  ' + String(c.serverName).padEnd(16) + String(c.transport || '?').padEnd(8) + String(r.id || '').padEnd(26) + (r.disabled ? 'DISABLED ' : '') + (c.command || '') + a + ev);
  }
  process.exit(0);
}

if (sub === 'add') {
  let nm = opt('server');
  let cmd = opt('command');
  let spec = null;
  // 路径两侧的引号在 cmd 下会变成字面量（实测 spec-file not found: ⟨\"C:\...\"⟩），先剥掉
  const unq = (v) => (v == null ? v : String(v).replace(/^["']/, '').replace(/["']$/, ''));
  const specFile = unq(opt('spec-file', null));
  if (specFile) {
    const raw = fs.existsSync(specFile) ? fs.readFileSync(specFile, 'utf8') : null;
    if (raw == null) { console.error('spec-file not found: ' + specFile); process.exit(2); }
    try { spec = JSON.parse(raw); } catch (e) { console.error('spec-file 不是合法 JSON: ' + e.message); process.exit(2); }
    if (!spec || typeof spec !== 'object') { console.error('spec-file 必须是对象：{server,command,args,env,transport}'); process.exit(2); }
    if (spec.server) nm = String(spec.server);
    if (spec.command) cmd = String(spec.command);
    if (spec.args && !Array.isArray(spec.args)) { console.error('spec.args 必须是数组'); process.exit(2); }
    if (spec.env && typeof spec.env !== 'object') { console.error('spec.env 必须是对象 {K:V}'); process.exit(2); }
  }
  if (!nm || !cmd) { console.error('mcp add --server NAME --command CMD [--arg X]* [--env K=V]* [--spec-file FILE] [--transport stdio] [--apply]'); process.exit(2); }
  const existing = entries.filter((e) => (e.config && e.config.serverName === nm) || e.id === rowIdFor(nm));
  if (existing.length) {
    console.error('REFUSE: serverName/row already present (' + existing.map((e) => e.id || e.config.serverName).join(',') + ')');
    console.error('  config 是整体替换：手改会丢别人的键。要改请先 remove 再 add。');
    process.exit(3);
  }
  const transport = (spec && spec.transport) || opt('transport', 'stdio');
  // 参数边界：--arg 可重复，一个 token 一个 flag，穿过 cmd 不会掉；
  // --args 只作便利形式，且优先按 JSON 流式列表解析，否则按空白切。
  const argEach = all('arg');
  const argsRaw = (opt('args', '') || '').trim();
  let args;
  let env;
  if (spec) {
    args = (spec.args || []).map(String);
    env = Object.entries(spec.env || {}).map(([k, v]) => k + '=' + String(v));
  } else if (argEach.length) args = argEach;
  else if (!argsRaw) args = [];
  else if (argsRaw.startsWith('[')) args = parseFlowList(argsRaw.replace(/^\[/, '').replace(/\]$/, '')) || [];
  else args = argsRaw.split(/\s+/).filter(Boolean);
  if (!spec) env = all('env');
  const st = /\n+$/.exec(txt);
  const tailNlIn = st ? st[0].length : 0;
  const block = W.renderMcpBlock({ serverName: nm, transport, command: cmd, args, env, tailNlIn });
  const blockEntries = parsePatch(block);
  if (blockEntries.length !== 1 || blockEntries[0].kind !== 'mcp' || blockEntries[0].config.serverName !== nm) {
    console.error('SELFTEST FAIL: rendered block does not round-trip through parser');
    console.error(JSON.stringify(blockEntries, null, 1));
    process.exit(4);
  }
  console.log('--- block to append ---');
  console.log(block);
  console.log('--- round-trip ok: kind=mcp serverName=' + blockEntries[0].config.serverName + ' transport=' + blockEntries[0].config.transport + ' args=' + JSON.stringify(blockEntries[0].config.args || []) + ' ---');
  if (!apply) { console.log('(dry-run) 加 --apply 才落盘'); process.exit(0); }
  const next = W.insertMcpBlock(txt, block, tailNlIn);
  const { bak, row } = writeChecked(next, nm, 'add');
  const wal = readWal(profArg) || { tool: 'pstack-triad', profile: profArg, steps: [] };
  wal.steps.push({ action: 'mcp-add', server: nm, row: rowIdFor(nm), at: new Date().toISOString(), backup: bak });
  writeWal(profArg, wal);
  console.log('OK added ' + nm + '  row=' + rowIdFor(nm) + '  @L' + row.line + '  backup=' + path.basename(bak));
  console.log('NEXT 宿主热重载（patch 结构变化约 3~6 秒）后生效；若工具列表未变再重启宿主');
  process.exit(0);
}

if (sub === 'remove') {
  const nm = opt('server');
  if (!nm) { console.error('mcp remove --server NAME [--apply]'); process.exit(2); }
  const rowId = rowIdFor(nm);
  const own = entries.filter((e) => e.id === rowId);
  const foreign = entries.filter((e) => e.config && e.config.serverName === nm && e.id !== rowId);
  if (!own.length && foreign.length) {
    console.error('REFUSE: ' + nm + ' 不是 pstack-triad 管理的行（id=' + foreign.map((e) => e.id).join(',') + '）。');
    console.error('  别人的行不由我们删：请手工编辑 cordis.patch.yml 或对应的插件设置。');
    process.exit(3);
  }
  if (!own.length) { console.error('not found: ' + nm + ' (row ' + rowId + ')'); process.exit(3); }
  const nBlocks = W.countBlocks(txt, nm);
  if (nBlocks > 1) {
    console.error('REFUSE: ' + nm + ' 有 ' + nBlocks + ' 个 managed 块。一次只删一个会留下半个配置，先手工核对。');
    process.exit(3);
  }
  const dropped = W.dropMcpBlock(txt, nm);
  if (!dropped.ok) { console.error('FAIL drop: ' + dropped.reason); process.exit(4); }
  // 先算一遍「装之前长什么样」：把 tail-nl 还原后再比一次
  const tailNow = /\n+$/.exec(txt);
  const delta = (tailNow ? tailNow[0].length : 0) - (dropped.tailNl || 0);
  console.log('--- 将删除 managed 块 ' + nm + '（尾换行 ' + (tailNow ? tailNow[0].length : 0) + ' → ' + (dropped.tailNl || 0) + '，delta=' + delta + '）---');
  if (!apply) { console.log('(dry-run) 加 --apply 才落盘'); process.exit(0); }
  const { bak } = writeChecked(dropped.text, nm, 'remove');
  const wal = readWal(profArg) || { tool: 'pstack-triad', profile: profArg, steps: [] };
  wal.steps.push({ action: 'mcp-remove', server: nm, row: rowId, at: new Date().toISOString(), backup: bak });
  writeWal(profArg, wal);
  console.log('OK removed ' + nm + '  backup=' + path.basename(bak));
  console.log('NEXT 宿主热重载后该服务器与其工具从上下文消失');
  process.exit(0);
}

console.error('unknown subcommand: ' + sub + '  (list | add | remove)');
process.exit(2);
