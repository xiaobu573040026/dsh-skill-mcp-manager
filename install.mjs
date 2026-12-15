#!/usr/bin/env node
/** pstack-triad/install.mjs — 可装可卸：默认 dry-run，--apply 才落盘（WAL + 备份 + 回读校验） */
import fs from 'node:fs';
import path from 'node:path';
import { DSH, PKG_DIR, ROW_ID, exists, read, sha, profileDir, profileNames, rowBlock, writeWal, linkSpec } from './lib/common.mjs';
import { parsePatch } from './lib/inventory.mjs';

const apply = process.argv.includes('--apply');
const profArg = (() => { const i = process.argv.indexOf('--profile'); return i > -1 ? process.argv[i + 1] : 'desktop'; })();
const profs = profileNames();
if (!profs.includes(profArg)) { console.error('profile not found: ' + profArg + '  (have: ' + profs.join(', ') + ')'); process.exit(2); }
const base = profileDir(profArg);
const patchPath = path.join(base, 'cordis.patch.yml');
const pkgPath = path.join(base, 'package.json');

const patchTxt = read(patchPath);
if (patchTxt == null) { console.error('no cordis.patch.yml in ' + base); process.exit(2); }
const pkgTxt = read(pkgPath);
const pkg = JSON.parse(pkgTxt);
const entries = parsePatch(patchTxt);
const alreadyProfile = entries.filter((e) => e.id === ROW_ID);
const profBundles = (((pkg.dsh || {}).profile || {}).bundles) || [];
const bundleEnabled = profBundles.includes('pstack-triad');
const bundleRows = bundleEnabled ? parsePatch(read(path.join(PKG_DIR, 'cordis.patch.yml')) || '').filter((e) => e.id === ROW_ID) : [];
const already = bundleEnabled && bundleRows.length === 1 ? bundleRows : alreadyProfile;
if (bundleEnabled) console.log('NOTE  pstack-triad 已作为组合包启用（dsh.profile.bundles）—— 行由包内 cordis.patch.yml 提供，不再往 profile 写行');
const depAlready = !!(pkg.dependencies && pkg.dependencies['pstack-triad']);

const plan = [];
if (!already.length) plan.push({ step: 1, action: 'append-row', target: patchPath, before: sha(patchTxt).slice(0, 12), note: 'append ' + ROW_ID });
else plan.push({ step: 1, action: 'skip-row', target: patchPath, note: 'row exists at line ' + already[0].line });
if (!depAlready) plan.push({ step: 2, action: 'add-dependency', target: pkgPath, before: sha(pkgTxt).slice(0, 12), note: linkSpec(profArg) });
else plan.push({ step: 2, action: 'skip-dependency', target: pkgPath, note: 'dependency present' });
plan.push({ step: 3, action: 'pnpm-install', target: base, note: 'run `pnpm install` in profile to materialize node_modules' });
plan.push({ step: 4, action: 'verify', target: base, note: 'node pstack-triad/verify.mjs --profile ' + profArg });

console.log('profile: ' + profArg + '  (' + base + ')');
console.log('PSTACK_DSH_HOME: ' + DSH);
for (const p of plan) console.log('  ' + p.step + '. ' + p.action.padEnd(16) + ' ' + p.note);

if (!apply) { console.log('\n(dry-run) 加 --apply 才落盘。'); process.exit(0); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const wal = { tool: 'pstack-triad', version: '0.1.0', profile: profArg, at: new Date().toISOString(), stamp, steps: [] };

// 预登记全部动作（崩在任何一步都能逆序回滚）
wal.steps.push({ action: 'backup', target: patchPath, to: patchPath + '.bak-pstack-triad-' + stamp, done: false });
wal.steps.push({ action: 'backup', target: pkgPath, to: pkgPath + '.bak-pstack-triad-' + stamp, done: false });
if (!already.length) wal.steps.push({ action: 'append-row', target: patchPath, afterSha: null, done: false });
if (!depAlready) wal.steps.push({ action: 'add-dependency', target: pkgPath, afterSha: null, done: false });
writeWal(profArg, wal);
const mark = (action, patch) => { const s = wal.steps.find((x) => x.action === action && !x.done); if (s) Object.assign(s, patch, { done: true }); writeWal(profArg, wal); };

try {
  const b1 = patchPath + '.bak-pstack-triad-' + stamp;
  fs.writeFileSync(b1, patchTxt);
  mark('backup', {});
  const b2 = pkgPath + '.bak-pstack-triad-' + stamp;
  fs.writeFileSync(b2, pkgTxt);
  mark('backup', {});

  let out = patchTxt;
  if (!already.length) {
    out = patchTxt.replace(/\r?\n*$/, '\n') + '\n' + rowBlock() + '\n';
    const tmp = patchPath + '.tmp-pstack-triad';
    fs.writeFileSync(tmp, out);
    fs.renameSync(tmp, patchPath);
    mark('append-row', { afterSha: sha(out).slice(0, 12) });
  }

  if (!depAlready) {
    pkg.dependencies = pkg.dependencies || {};
    pkg.dependencies['pstack-triad'] = linkSpec(profArg);
    const outPkg = JSON.stringify(pkg, null, 2);
    const tmp2 = pkgPath + '.tmp-pstack-triad';
    fs.writeFileSync(tmp2, outPkg);
    fs.renameSync(tmp2, pkgPath);
    mark('add-dependency', { afterSha: sha(outPkg).slice(0, 12) });
  }

  // 回读校验
  const rt = read(patchPath);
  let rtEntries = parsePatch(rt).filter((e) => e.id === ROW_ID);
  if (!rtEntries.length && bundleEnabled) rtEntries = bundleRows;
  if (rtEntries.length !== 1) throw new Error('verify failed: row count = ' + rtEntries.length);
  const rp = JSON.parse(read(pkgPath));
  if (!rp.dependencies || !rp.dependencies['pstack-triad']) throw new Error('verify failed: dependency missing');
  console.log('OK  备份: ' + b1.replace(base + path.sep, '') + '  ' + b2.replace(base + path.sep, ''));
  console.log('OK  行: ' + ROW_ID + ' @L' + rtEntries[0].line + '  依赖: ' + rp.dependencies['pstack-triad']);
  console.log('NEXT  cd ' + base + ' && pnpm install  然后用 verify.mjs 复核');
} catch (e) {
  console.error('FAIL ' + e.message);
  console.error('回滚: node pstack-triad/uninstall.mjs --profile ' + profArg + ' --apply');
  process.exit(1);
}