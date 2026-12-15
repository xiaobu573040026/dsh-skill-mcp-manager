#!/usr/bin/env node
/** scripts/release.mjs — 幂等发布：tag / release / 附件已存在就跳过 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const tag = 'v' + pkg.version;
const repo = 'xiaobu573040026/dsh-skill-mcp-manager';
const run = (cmd, args) => { console.log('+ ' + cmd + ' ' + args.join(' ')); return execFileSync(cmd, args, { stdio: 'inherit' }); };
const has = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'pipe' }); return true; } catch { return false; } };
if (!has('git', ['rev-parse', '--verify', 'refs/tags/' + tag])) { run('git', ['tag', tag]); run('git', ['push', 'origin', tag]); } else console.log('skip tag ' + tag);
let rel = false;
try { execFileSync('gh', ['release', 'view', tag, '--repo', repo, '--json', 'tagName'], { stdio: 'pipe' }); rel = true; } catch {}
if (!rel) run('gh', ['release', 'create', tag, '--repo', repo, '--title', tag, '--notes-file', 'CHANGELOG.md', '--target', 'main']);
else console.log('skip release ' + tag);
const tgz = 'pstack-triad-' + pkg.version + '.tgz';
if (fs.existsSync(tgz)) run('gh', ['release', 'upload', tag, tgz, '--repo', repo, '--clobber']);
else console.log('no attachment (run npm pack first)');
console.log('release done: ' + tag);