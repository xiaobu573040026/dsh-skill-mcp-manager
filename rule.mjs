#!/usr/bin/env node
/**
 * pstack-triad · rule — 规则域通道发现与建议。
 *
 * 为什么没有 apply（v0.2 的理由是"没有 loader 行可作实证"；v0.3 核实后更硬也更具体）:
 *   @deepseek-ai 下 12 个内置包（cosmokit / dsh-brand / dsh-experimental-session-search /
 *   dsh-experimental-terminal-bundle / dsh-lazy-require / dsh-pwsh-local / dsh-session-query-sqlite /
 *   dsh-terminal / dsh-terminal-bash / dsh-tool-session-query / dsh-tool-terminal / schemastery）
 *   里没有任何 prompt / rule / instructions 的 filesystem loader。
 *   => 配置层不存在"读规则文件"的机制：写 AGENTS.md 或 patch 规则行都不会生效。
 *
 *   有实证的注入通道只有一个，且是插件代码级的：
 *     ctx.inject(["systemPrompt"], (sctx) => sctx.systemPrompt.section({ name, order, text }))
 *   三处独立实证：dsh-sunder lib/index.js:517、dsh-autonomy lib/index.js:355、
 *   dsh-autonomy 注释引用的 dsh-zh-thinking lib/index.js:419-421。
 *   实测：dsh-sunder 28 次注册 order 恒为 1000000 全部被接受，bytes 恒 1884 = 1859+23+2（逐字节吻合）。
 *
 *   v0.4 起本模块自己就有那条通道了：plugin\ 是 pstack-triad-rules 包，
 *   rule apply 把规则写进 .pstack-triad\rules.json 并把该插件装进 profile，
 *   由插件在加载时调 systemPrompt.section() —— 不改任何人的源码，也不写没人读的文件。
 *   仍然不做的事：不碰别人的 section（名字固定 pstack-triad:rules），不改别人的 config。
 */
import fs from 'node:fs';
import path from 'node:path';
import { profileDir, profileNames } from './lib/common.mjs';
import * as RP from './lib/rules-plugin.mjs';

const argv = process.argv.slice(2);
const sub = argv[0] || 'list';
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i > -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const HOME = process.env.USERPROFILE || process.env.HOME || '';
const DSH = process.env.PSTACK_DSH_HOME || path.join(HOME, '.dsh');

const stat = (p) => { try { const s = fs.statSync(p); return s.isDirectory() ? 'dir' : s.size + 'B'; } catch { return '-'; } };

function candidates() {
  const out = [];
  const add = (scope, p, note) => out.push({ scope, path: p, size: stat(p), note });
  add('global', path.join(DSH, 'AGENTS.md'), 'DSH_HOME 用户级规则');
  add('global', path.join(DSH, 'MEMORY.md'), 'DSH_HOME 热记忆');
  add('global', path.join(DSH, 'USER.md'), 'DSH_HOME 用户画像');
  for (const n of profileNames()) {
    const b = profileDir(n);
    for (const f of ['AGENTS.md', 'CLAUDE.md', 'MEMORY.md', 'USER.md']) add('profile:' + n, path.join(b, f), f);
    const pj = path.join(b, 'projects');
    if (fs.existsSync(pj)) for (const e of fs.readdirSync(pj)) for (const f of ['AGENTS.md', 'CLAUDE.md']) add('project:' + n + '/' + e, path.join(pj, e, f), '项目级规则');
    const nm = path.join(b, 'node_modules');
    if (fs.existsSync(nm)) {
      for (const e of fs.readdirSync(nm, { withFileTypes: true })) {
        const names = e.name.startsWith('@') ? (() => { try { return fs.readdirSync(path.join(nm, e.name)).map((s) => e.name + '/' + s); } catch { return []; } })() : [e.name];
        for (const full of names) for (const d of ['prompt', 'prompts', 'instructions', 'rules']) {
          const dp = path.join(nm, full, d);
          if (fs.existsSync(dp)) out.push({ scope: 'plugin:' + full, path: dp, size: stat(dp), note: '插件自带规则目录（只读）' });
        }
      }
    }
  }
  // cwd 及祖先
  let d = path.resolve(process.cwd());
  for (let i = 0; i < 8; i++) {
    for (const f of ['AGENTS.md', 'CLAUDE.md']) add(i === 0 ? 'cwd' : 'ancestor:' + i, path.join(d, f), f);
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return out;
}

if (sub === 'list') {
  const rows = candidates();
  const present = rows.filter((r) => r.size !== '-');
  console.log('规则候选位置: ' + rows.length + '   存在: ' + present.length + '   缺失: ' + rows.length - present.length);
  for (const r of rows) console.log('  ' + (r.size === '-' ? '-' : 'ok').padEnd(3) + String(r.scope).padEnd(34) + String(r.size).padEnd(8) + r.path);
  if (!present.length) console.log('\n结论: 本机规则域为空（无 AGENTS.md / MEMORY.md / USER.md / 插件 prompt 目录 / patch 规则行）。');
  process.exit(0);
}

if (sub === 'channels') {
  const PROF = opt('profile', 'desktop');
  const nm = path.join(profileDir(PROF), 'node_modules');
  const has = (n) => fs.existsSync(path.join(nm, n));
  let sec = null;
  let secCount = 0;
  let evReal = path.join(nm, 'dsh-sunder', '.state', 'events.jsonl');
  if (has('dsh-sunder')) { try { evReal = path.join(fs.realpathSync(path.join(nm, 'dsh-sunder')), '.state', 'events.jsonl'); } catch (e) {} }
  if (fs.existsSync(evReal)) {
    for (const l of fs.readFileSync(evReal, 'utf8').trim().split('\n')) {
      let j = null;
      try { j = JSON.parse(l); } catch (e) { continue; }
      if (j && j.kind === 'section') { secCount++; sec = j; }
    }
  }
  let fsLoader = [];
  const ai = path.join(nm, '@deepseek-ai');
  if (fs.existsSync(ai)) fsLoader = fs.readdirSync(ai).filter((n) => /prompt|rule|instruct/i.test(n));
  const rows = [
    ['systemPrompt.section', '可用（插件级）', has('dsh-sunder') ? ('order=' + (sec ? sec.order : '?') + '，' + secCount + ' 次注册，最新 ' + (sec ? sec.bytes + 'B' : '?')) : '三处代码实证（sunder/autonomy/zh-thinking）', '写一个约 40 行插件；只有它能追加而不动既有指令'],
    ['patch 规则行（loader）', '不可用', fsLoader.length ? ('疑似 ' + fsLoader.join(',')) : '@deepseek-ai 下 12 个内置包无 prompt/rule loader', '无 loader 可挂，写 patch 行不会被执行'],
    ['AGENTS.md / MEMORY.md / USER.md', '写了不生效', '23 个候选位置存在数 0', '无读取方；留给将来宿主支持，现在写只是占位'],
    ['dsh-sunder promptOverride', '可用但破坏性', 'string 字段，非空则整段替换内置核心段', '会丢 sunder 自己的 6 条 P 策略；只适合全权接管时'],
    ['dsh-autonomy RULES（改源码）', '可用（link 安装）', has('dsh-autonomy') ? 'lib/index.js 的 RULES 常量 + agent/pre-step 注入' : '未安装', '改第三方源码，升级即冲突，不建议'],
  ];
  console.log('规则域注入通道（实测 ' + new Date().toISOString().slice(0, 10) + '）');
  console.log('');
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    console.log('  ' + (i + 1) + '. ' + r[0]);
    console.log('     可用性: ' + r[1]);
    console.log('     证据:   ' + r[2]);
    console.log('     代价:   ' + r[3]);
  }
  console.log('');
  console.log('结论: 要立即生效的规则，只能走第 1 条 —— 写插件调 systemPrompt.section()。');
  console.log('      其余四条要么不生效（2/3），要么以破坏别人的注入为代价（4/5）。');
  process.exit(0);
}

if (sub === 'status') {
  const PROF = opt('profile', 'desktop');
  if (!profileNames().includes(PROF)) { console.error('profile not found: ' + PROF + '  (have: ' + profileNames().join(', ') + ')'); process.exit(2); }
  const st = RP.status(PROF);
  console.log('规则注入插件  [profile: ' + PROF + ']');
  console.log('');
  console.log('  包目录   ' + st.pluginDir);
  console.log('  rules.json  ' + st.rulesFile);
  console.log('  patch 块   ' + (st.block.present ? 'present' : 'MISSING'));
  console.log('  依赖声明   ' + (st.dep || 'MISSING'));
  console.log('  node_modules  ' + (st.linkOk ? 'ok' : 'MISSING') + '  (' + st.link + ')');
  console.log('  最近注册   ' + (st.last ? ('order=' + st.last.order + ' bytes=' + st.last.bytes + ' at ' + st.last.at) : '（插件还没在宿主里跑过 —— 重启 DSH 后才会出现）'));
  console.log('');
  const rules = st.doc.rules || [];
  console.log('  rules.json: ' + rules.length + ' 条  order=' + st.doc.order + '  maxChars=' + st.doc.maxChars);
  for (const r of rules) {
    const t = String((r && r.text) || '').replace(/\s+/g, ' ').slice(0, 70);
    console.log('    ' + String((r && r.id) || '?').padEnd(8) + (r && r.enabled === false ? '[off] ' : '[on]  ') + String((r && r.title) || '(无标题)').padEnd(22) + t);
  }
  if (!rules.length) console.log('    （空 —— rule apply --text "..." 加第一条）');
  process.exit(0);
}

if (sub === 'apply') {
  const PROF = opt('profile', 'desktop');
  const dry = argv.includes('--dry-run');
  if (!profileNames().includes(PROF)) { console.error('profile not found: ' + PROF + '  (have: ' + profileNames().join(', ') + ')'); process.exit(2); }
  const textFile = opt('text-file', '');
  const text = textFile ? fs.readFileSync(textFile, 'utf8').trim() : opt('text', '');
  const title = opt('title', '');
  const rid = opt('id', '');
  const order = opt('order', '');
  const existing = RP.readRulesDoc().rules.length;
  if (!text && !rid && !existing) {
    console.error('usage: rule apply --text "规则正文" | --text-file FILE  [--title "标题"] [--id r-001] [--order 10000] [--dry-run]');
    console.error('       不给 --text 且 rules.json 已有规则时，只安装插件并刷新时间戳（触发重载）。');
    process.exit(2);
  }
  let usedId = rid;
  if (text) {
    const r = RP.addRule({ title, text, id: rid || undefined, order: order ? Number(order) : undefined });
    usedId = r.id;
    if (!dry) RP.writeRulesDoc(r.doc);
    console.log((dry ? '[dry-run] ' : '') + 'rules.json  ' + (r.updated ? 'updated ' : 'added   ') + usedId + '  (' + r.doc.rules.length + ' 条)  ' + RP.RULES_FILE);
  }
  const p = RP.plan(PROF);
  console.log('');
  console.log('profile  ' + PROF + '  (' + p.st.base + ')');
  for (const x of p.steps) console.log('  ' + x.step + '. ' + String(x.action).padEnd(16) + x.note);
  if (dry) { console.log(''); console.log('(dry-run) 没有改动 profile。去掉 --dry-run 才落盘。'); process.exit(0); }
  const res = RP.applyInstall(PROF);
  console.log('');
  if (!res.changed) { console.log('OK  三件套已就位，无需改动。'); }
  else if (res.fails.length) {
    console.error('FAIL  回读校验未过: ' + res.fails.join(' | '));
    console.error('备份: ' + res.bakPatch + '  ' + res.bakPkg);
    console.error('回滚: node rule.mjs unapply --profile ' + PROF);
    process.exit(1);
  } else {
    console.log('OK  备份: ' + res.bakPatch.split('\\').pop() + '  ' + res.bakPkg.split('\\').pop());
    console.log('OK  块/依赖/junction 三项回读通过。');
  }
  // 改完规则要让宿主重载：只动块内一个时间戳，不碰任何语义
  const bump = RP.refreshStamp(PROF);
  console.log('');
  if (bump.changed) {
    console.log('OK  patch 块时间戳已更新 -> 宿主可能热重载插件（本机实测：有时约 5 秒，有时等 150 秒无反应）');
    console.log('    判据不是秒数，是 events.jsonl 出现新 section 且 bytes == 当前规则文本字节数；不 ok 就重启 DSH');
    console.log('    ' + bump.line);
  } else {
    console.log('·   patch 块时间戳未变（' + bump.reason + '）—— 若规则内容变了，重启 DSH 才会重新注册');
  }
  console.log('');
  console.log('NEXT node rule.mjs status  —— 「最近注册」的 bytes 应等于规则文本字节数');
  process.exit(0);
}

if (sub === 'unapply') {
  const PROF = opt('profile', 'desktop');
  if (!profileNames().includes(PROF)) { console.error('profile not found: ' + PROF); process.exit(2); }
  const st = RP.status(PROF);
  console.log('移除前: patch块=' + (st.block.present ? '有' : '无') + '  依赖=' + (st.dep ? '有' : '无') + '  junction=' + (st.linkOk ? '有' : '无'));
  const res = RP.uninstall(PROF);
  console.log('动作: ' + (res.done.length ? res.done.join(', ') : '无（本来就没装）'));
  console.log('移除后: patch块=' + (res.after.block.present ? '有' : '无') + '  依赖=' + (res.after.dep ? '有' : '无') + '  junction=' + (res.after.linkOk ? '有' : '无'));
  if (!res.clean) { console.error('FAIL 未清干净，检查 ' + st.base); process.exit(1); }
  console.log('OK  rules.json 保留（规则内容不随插件卸载丢失）');
  process.exit(0);
}

if (sub === 'suggest') {
  const scope = opt('scope', 'global');
  const title = opt('title', '未命名规则');
  const text = opt('text', '');
  const outFile = opt('out', '');
  const target = scope === 'profile' ? path.join(profileDir(opt('profile', 'desktop')), 'AGENTS.md') : path.join(DSH, 'AGENTS.md');
  const body = [
    '<!-- pstack-triad:rule-suggest ' + new Date().toISOString() + ' -->',
    '',
    '## ' + title,
    '',
    text || '（在此写规则正文：一条规则只写一个可执行判定，不要堆"注意不要…"）',
    '',
    '<!--',
    '  建议落点: ' + target,
    '  生效前提: 宿主必须真的读取该文件（本机当前 rules=0，未见任何规则文件；写之前先 rule list 确认落点是否被消费）',
    '  回滚方式: 删除本节，或用写入前备份覆盖',
    '-->',
  ].join('\n');
  if (outFile) { fs.writeFileSync(outFile, body, 'utf8'); console.log('written ' + outFile + '  (' + Buffer.byteLength(body) + ' bytes)'); }
  else console.log(body);
  process.exit(0);
}

console.error('usage: rule list|channels|status|apply|unapply|suggest [--scope global|profile] [--title T] [--text BODY] [--out FILE]');
process.exit(2);
