/**
 * pstack-triad/lib/filter-store.mjs — MCP 工具过滤规则的持久化（filter.json）。
 * 与 rules.json 同目录（stateDir），但完全独立：过滤规则不进 system prompt。
 * 写入：原子写 tmp→回读校验→rename；写前留一份 .bak。校验失败不改原文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import { MODES } from './mcp-filter.mjs';

export function filterFile(stateDir) { return path.join(stateDir, 'filter.json'); }

export function readRules(stateDir) {
  const f = filterFile(stateDir);
  try {
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { ok: true, version: doc.version || 1, rules: doc.rules && typeof doc.rules === 'object' ? doc.rules : {}, file: f };
  } catch {
    return { ok: true, version: 1, rules: {}, file: f, missing: true };
  }
}

export function normalizeRules(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('rules 必须是对象');
  const out = {};
  for (const [server, entry] of Object.entries(input)) {
    if (!/^[A-Za-z0-9._-]+$/.test(server)) throw new Error('serverName 非法: ' + server);
    if (!entry || typeof entry !== 'object') throw new Error('规则非法: ' + server);
    if (!MODES.includes(entry.mode)) throw new Error('mode 必须是 off/allow/deny: ' + server);
    const tools = Array.isArray(entry.tools) ? entry.tools : [];
    if (!tools.every((t) => typeof t === 'string' && t)) throw new Error('tools 必须是非空字符串数组: ' + server);
    out[server] = { mode: entry.mode, tools: [...new Set(tools)] };
  }
  return out;
}

export function writeRules(stateDir, input) {
  const rules = normalizeRules(input);
  const f = filterFile(stateDir);
  fs.mkdirSync(stateDir, { recursive: true });
  if (fs.existsSync(f)) { try { fs.copyFileSync(f, f + '.bak'); } catch {} }
  const doc = { version: 1, rules, updatedAt: new Date().toISOString() };
  const out = JSON.stringify(doc, null, 2) + '\n';
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, out, 'utf8');
  try {
    const back = JSON.parse(fs.readFileSync(tmp, 'utf8'));
    const backRules = normalizeRules(back.rules);
    if (JSON.stringify(backRules) !== JSON.stringify(rules)) throw new Error('filter.json 回读校验失败');
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  fs.renameSync(tmp, f);
  return { ok: true, file: f, bytes: Buffer.byteLength(out), rules };
}
