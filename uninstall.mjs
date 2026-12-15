#!/usr/bin/env node
/** pstack-triad/uninstall.mjs — 按备份回滚（WAL 记录）；默认 dry-run，--apply 执行 */
import fs from 'node:fs';
import path from 'node:path';
import { ROW_ID, read, profileDir, profileNames, readWal, writeWal } from './lib/common.mjs';
import { parsePatch } from './lib/inventory.mjs';

const apply = process.argv.includes('--apply');
const profArg = (() => { const i = process.argv.indexOf('--profile'); return i > -1 ? process.argv[i + 1] : 'desktop'; })();
if (!profileNames().includes(profArg)) { console.error('profile not found: ' + profArg); process.exit(2); }
const base = profileDir(profArg);
const patchPath = path.join(base, 'cordis.patch.yml');
const pkgPath = path.join(base, 'package.json');
const wal = readWal(profArg);
const patchBaks = fs.readdirSync(base).filter((f) => f.startsWith('cordis.patch.yml.bak-pstack-triad-')).sort();
const pkgBaks = fs.readdirSync(base).filter((f) => f.startsWith('package.json.bak-pstack-triad-')).sort();
const lastPatchBak = patchBaks[patchBaks.length - 1] || null;
const lastPkgBak = pkgBaks[pkgBaks.length - 1] || null;
const rows = parsePatch(read(patchPath) || '').filter((e) => e.id === ROW_ID);
const pkg = JSON.parse(read(pkgPath));
const hasDep = !!(pkg.dependencies && pkg.dependencies['pstack-triad']);

console.log('profile: ' + profArg);
console.log('  row      : ' + rows.length + (rows.length ? ' @L' + rows[0].line : ''));
console.log('  dep      : ' + (hasDep ? pkg.dependencies['pstack-triad'] : 'none'));
console.log('  wal      : ' + (wal ? wal.at : 'none'));
console.log('  patch bak: ' + (lastPatchBak || 'none'));
console.log('  pkg bak  : ' + (lastPkgBak || 'none'));

if (!rows.length && !hasDep) { console.log('nothing to uninstall'); process.exit(0); }
if (!apply) { console.log('(dry-run) 加 --apply 才执行'); process.exit(0); }

try {
  if (lastPatchBak) {
    fs.copyFileSync(path.join(base, lastPatchBak), patchPath);
    console.log('restored patch <- ' + lastPatchBak);
  } else if (rows.length) {
    const t = read(patchPath);
    const idAt = t.indexOf('- id: ' + ROW_ID);
    const headAt = idAt > -1 ? t.lastIndexOf('- insert:', idAt) : -1;
    if (headAt === -1) throw new Error('cannot locate insert block for ' + ROW_ID);
    const lineStart = t.lastIndexOf('\n', headAt);
    const from = lineStart > -1 ? lineStart + 1 : 0;
    const after = t.slice(from);
    const nextTop = after.search(/\n- [a-z]/);
    const to = nextTop > -1 ? from + nextTop + 1 : t.length;
    const out = (t.slice(0, from) + t.slice(to)).replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');
    fs.writeFileSync(patchPath, out);
    console.log('excised insert block at L' + (t.slice(0, from).split('\n').length));
  }
  if (lastPkgBak) {
    fs.copyFileSync(path.join(base, lastPkgBak), pkgPath);
    console.log('restored package.json <- ' + lastPkgBak);
  } else if (hasDep) {
    delete pkg.dependencies['pstack-triad'];
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
    console.log('removed dependency pstack-triad');
  }
  const rt = parsePatch(read(patchPath) || '').filter((e) => e.id === ROW_ID);
  if (rt.length) throw new Error('row still present after rollback: ' + rt.length);
  if (wal) { wal.uninstalledAt = new Date().toISOString(); writeWal(profArg, wal); }
  console.log('OK rolled back. 若已 pnpm install，请再跑一次 pnpm install。');
} catch (e) {
  console.error('FAIL ' + e.message);
  process.exit(1);
}