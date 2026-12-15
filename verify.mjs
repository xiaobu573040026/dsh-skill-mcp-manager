#!/usr/bin/env node
/** pstack-triad/verify.mjs — 七项断言证明「清单与实际装载一致」，差异分类不折叠 */
import fs from 'node:fs';
import path from 'node:path';
import { PKG_DIR, ROW_ID, exists, read, profileDir, profileNames } from './lib/common.mjs';
import { parsePatch, scanProfile } from './lib/inventory.mjs';
import { loadRules, renderRules } from './plugin/index.js';
import * as RP from './lib/rules-plugin.mjs';
import * as E from './lib/evidence.mjs';
import { judgeRulesDrift, lastSectionEvent } from './lib/rules-drift.mjs';
import { classifyBackups } from './lib/backup-audit.mjs';
import { judgeSkillBody } from './lib/skill-body.mjs';
import { judgePatchRow } from './lib/patch-row.mjs';

const profArg = (() => { const i = process.argv.indexOf('--profile'); return i > -1 ? process.argv[i + 1] : 'desktop'; })();
if (!profileNames().includes(profArg)) { console.error('profile not found: ' + profArg); process.exit(2); }
const base = profileDir(profArg);
const checks = [];
const add = (name, state, detail) => checks.push({ name, state, detail });

let rows = parsePatch(read(path.join(base, 'cordis.patch.yml')) || '').filter((e) => e.id === ROW_ID);
let rowVia = 'profile';
if (!rows.length) {
  try {
    const pk = JSON.parse(read(path.join(base, 'package.json')) || '{}');
    const bundles = (((pk.dsh || {}).profile || {}).bundles) || [];
    const bp = path.join(base, 'node_modules', 'pstack-triad', 'cordis.patch.yml');
    const bRows = parsePatch(read(bp) || '').filter((e) => e.id === ROW_ID);
    if (bundles.includes('pstack-triad') && bRows.length === 1) { rows = bRows; rowVia = 'bundle#' + bundles.indexOf('pstack-triad'); }
  } catch {}
}
add('patch-row-present', rows.length === 1 ? 'ok' : rows.length ? 'broken' : 'pend', 'count=' + rows.length + (rows.length ? ' @L' + rows[0].line : '') + ' via=' + rowVia);
const prj = judgePatchRow(rows[0]);
add('patch-row-declares-package', prj.status, prj.detail);

const pkg = JSON.parse(read(path.join(base, 'package.json')));
const dep = pkg.dependencies && pkg.dependencies['pstack-triad'];
add('dependency-declared', dep ? 'ok' : 'pend', dep || 'missing');

const nmPkg = path.join(base, 'node_modules', 'pstack-triad');
let nmKind = 'missing';
try { const st = fs.lstatSync(nmPkg); nmKind = st.isSymbolicLink() ? 'symlink' : 'dir'; } catch {}
add('node-modules-linked', nmKind === 'missing' ? 'pend' : 'ok', nmKind + (nmKind === 'missing' ? '  (cd profile && pnpm install)' : ''));

const skillsDir = path.join(nmKind === 'missing' ? PKG_DIR : nmPkg, 'skills');
add('skills-dir', exists(skillsDir) ? 'ok' : 'broken', skillsDir);

const rec = scanProfile(profArg, base);
const found = rec.skills.filter((s) => s.owner === 'pstack-triad');
add('scan-sees-skill', found.length ? 'ok' : 'pend', found.map((s) => s.name).join(',') || 'not visible until installed');

const skillDirNames = (() => { try { return fs.readdirSync(skillsDir).filter((n) => exists(path.join(skillsDir, n, 'SKILL.md'))); } catch { return []; } })();
const skillMd = skillDirNames.length ? path.join(skillsDir, skillDirNames[0], 'SKILL.md') : path.join(skillsDir, 'SKILL.md');
const smTxt = read(skillMd) || '';
const fm = smTxt.split('---')[1] || '';
const fmName = (/^name:\s*(.+)$/m.exec(fm) || [])[1];
const fmDesc = (/^description:\s*(.+)$/m.exec(fm) || [])[1];
add('skill-frontmatter', fmName === 'pstack-triad' && fmDesc && fmDesc.length > 60 ? 'ok' : 'broken', 'name=' + fmName + ' descChars=' + (fmDesc ? fmDesc.length : 0));
const body = smTxt.split('---').slice(2).join('---');
const sb = judgeSkillBody(body);
add('skill-body-readable', sb.status, sb.detail);
// v0.4.5：这条**无法从磁盘证明**（profile 里没有 skills catalog 快照，扫描 170 个条目只找到
// cordis.patch.yml / package.json 提到 pstack-triad）。原来它无条件写 'ok'，等于每个 PASS 里都掺一条假绿。
// 现在降级为 manual：不参与 PASS 判定，也不计入 ok 计数 —— 它只提醒「该去人眼核对哪一条」。
add('catalog-injected', 'manual', '仅人工可核：本会话 available_skills 的 pstack-triad 条目应与 frontmatter description 逐字一致（改名/改描述/升级宿主后重核，无磁盘证据可断言，见 docs §21）');
// v0.4.5: 文档只是索引的说明书，证据本体在 .pstack-triad/behavior-evidence.json。
// 只写一份 verification.md 不足以判 ok（那验的是笔迹）：索引必须完整、每条 zstdPath 必须还在；
// 加 --evidence 时逐条解压会话库现场数哨兵次数与尾行，索引与磁盘不符即 broken。
const DEEP = process.argv.includes('--evidence');
const vdoc = read(path.join(PKG_DIR, '..', 'docs', 'verification.md')) || '';
const hasS18 = /^## 18\. /m.test(vdoc);
const hasSentinel = vdoc.includes(E.SENTINEL);
const hasCounts = /3\/3/.test(vdoc) && /0\/3/.test(vdoc);
const evres = E.checkEvidence(E.loadEvidence(), { deep: DEEP });
if (!hasS18 || !hasSentinel || !hasCounts) add('instruction-followed', 'unknown', 'docs/verification.md 缺 §18 / 哨兵 / 3-0 比值 —— 退回 unknown，不假装 verified');
else if (evres.fail.length) add('instruction-followed', 'broken', '证据索引不成立：' + evres.fail.slice(0, 3).join('；') + '  (跑 --evidence 看现场复核)');
else add('instruction-followed', 'ok', 'docs §18 + 证据索引 ON ' + evres.ok[0].replace(/[^0-9]/g, '') + '/OFF ' + evres.ok[1].replace(/[^0-9]/g, '') + (DEEP ? ' + 现场复核 ' + (evres.ok.length - 2) + ' 条全过' : '  (--evidence 现场复核)'));


// v0.4: 规则注入插件 —— 「装的」与「注册的」是两件事，必须分开断言
const rst = RP.status(profArg);
add('rules-plugin-installed', rst.block.present && rst.dep && rst.linkOk ? 'ok' : (rst.block.present || rst.dep || rst.linkOk) ? 'broken' : 'pend',
  'block=' + (rst.block.present ? 'yes' : 'no') + ' dep=' + (rst.dep ? 'yes' : 'no') + ' link=' + (rst.linkOk ? 'yes' : 'no'));

// 注册的字节数必须等于【当前】rules.json 渲染出来的字节数。
// 不相等 = 装了但注册的还是旧文本（改完 rules.json 没跑 rule apply 触发 stamp 重载），这是最容易被忽略的假成功。
const rulesNow = loadRules({ rulesFile: RP.RULES_FILE });
const renderedNow = renderRules(rulesNow.items, rulesNow.maxChars);
// 与 bin/pstack-triad.mjs doctor 的 rules-drift 共用同一份判定（原来各写一遍，迟早漂）。
const secEv = lastSectionEvent(read(path.join(RP.STATE_DIR, 'events.jsonl')) || '');
if (!rulesNow.items.length) add('rules-section-registered', 'pend', 'rules.json 为空，只装了插件未注册任何规则');
else {
  const d = judgeRulesDrift(renderedNow, secEv);
  if (d.status === 'ok') add('rules-section-registered', 'ok', d.detail);
  else if (d.status === 'broken') add('rules-section-registered', 'broken', d.detail + '  (改完规则要跑 rule apply 触发重载)');
  else add('rules-section-registered', 'pend', '插件还没在宿主里跑过（重启宿主，或 rule apply 后等热重载；判定只看本项是否变 ok，不要按秒数猜）');
}

const bakEntries = fs.readdirSync(base).filter((f) => f.startsWith('cordis.patch.yml.bak-pstack-triad-')).map((f) => {
  try { return { name: f, size: fs.statSync(path.join(base, f)).size }; } catch { return { name: f, size: -1 }; }
});
const bj = classifyBackups(bakEntries);
add('backup-present', bj.status, bj.detail);

console.log('verify ' + profArg + '  (' + base + ')');
for (const c of checks) console.log('  ' + String(c.state).padEnd(8) + c.name.padEnd(28) + c.detail);
const bad = checks.filter((c) => c.state === 'broken').length;
const pend = checks.filter((c) => c.state === 'pend').length;
const manual = checks.filter((c) => c.state === 'manual').length;
console.log('\n' + (bad ? 'FAIL' : pend ? 'PARTIAL' : 'PASS') + '  broken=' + bad + ' pending=' + pend + ' ok=' + checks.filter((c) => c.state === 'ok').length + ' manual=' + manual + ' unknown=' + checks.filter((c) => c.state === 'unknown').length);
process.exit(bad ? 1 : 0);