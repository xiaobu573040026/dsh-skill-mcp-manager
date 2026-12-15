import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
export const HOME = process.env.USERPROFILE || process.env.HOME || '';
export const DSH = process.env.PSTACK_DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh');
export const PKG_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const PKG_NAME = 'pstack-triad';
export const ROW_ID = 'pstack-triad-skill-filesystem';
export const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
export const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
export const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
export function profileDir(name) { return path.join(DSH, 'profiles', name); }
export function profileNames() {
  const root = path.join(DSH, 'profiles');
  if (!exists(root)) return [];
  return fs.readdirSync(root).filter((n) => exists(path.join(root, n, 'package.json')));
}
export function rowBlock() {
  const t = read(path.join(PKG_DIR, 'cordis.patch.yml'));
  if (!t) throw new Error('missing cordis.patch.yml in ' + PKG_DIR);
  return t.trimEnd();
}
export function walPath(prof) { return path.join(profileDir(prof), '.pstack-triad-install.json'); }
export function writeWal(prof, obj) { fs.writeFileSync(walPath(prof), JSON.stringify(obj, null, 1)); }
export function readWal(prof) { try { return JSON.parse(fs.readFileSync(walPath(prof), 'utf8')); } catch { return null; } }
export function linkSpec(prof) {
  let rel = path.relative(profileDir(prof), PKG_DIR).replace(/\\/g, '/');
  if (!rel.startsWith('.')) rel = './' + rel;
  return 'link:' + rel;
}