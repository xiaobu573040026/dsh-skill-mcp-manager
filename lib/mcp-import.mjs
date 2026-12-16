/**
 * pstack-triad/lib/mcp-import.mjs — 从其他 coding agent 的配置里读 MCP 服务器（只读扫描，不写文件）。
 * 写动作仍走 actions.mjs 的 mcp.add（备份 + 回读校验）。
 * 只支持 stdio（command/args/env）；远程 URL / http 类型标注为 skipped（mcp.add 目前不生成 URL 行）。
 * 参照 @j62268781-alt 竞品的 sources 清单，但解析逻辑为本项目自写。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = () => process.env.USERPROFILE || process.env.HOME || os.homedir();

/** user 里的 `~/xxx` 相对 home；其余相对 project。 */
export const IMPORT_SOURCES = [
  { id: 'claude', label: 'Claude Code', user: ['~/.claude.json'], project: ['.mcp.json'], keys: ['mcpServers'] },
  { id: 'cursor', label: 'Cursor', user: ['~/.cursor/mcp.json'], project: ['.cursor/mcp.json'], keys: ['mcpServers'] },
  { id: 'gemini', label: 'Gemini CLI', user: ['~/.gemini/settings.json'], project: ['.gemini/settings.json'], keys: ['mcpServers'] },
  { id: 'opencode', label: 'OpenCode', user: ['~/.config/opencode/opencode.json'], project: ['opencode.json'], keys: ['mcp'], shape: 'opencode' },
  { id: 'kimi', label: 'Kimi', user: ['~/.kimi/mcp.json'], project: ['.kimi/mcp.json'], keys: ['mcpServers'] },
  { id: 'qoder', label: 'Qoder', user: ['~/.qoder/mcp.json'], project: ['.qoder/mcp.json'], keys: ['mcpServers'] },
  { id: 'qwen', label: 'Qwen', user: ['~/.qwen/settings.json'], project: ['.qwen/settings.json'], keys: ['mcpServers'] },
  { id: 'continue', label: 'Continue', user: ['~/.continue/config.json'], project: ['.continue/config.json'], keys: ['mcpServers'] },
  { id: 'vscode', label: 'VS Code', user: ['~/AppData/Roaming/Code/User/mcp.json'], project: ['.vscode/mcp.json'], keys: ['servers', 'mcpServers'] },
  { id: 'windsurf', label: 'Windsurf', user: ['~/.codeium/windsurf/mcp_config.json'], project: [], keys: ['mcpServers'] },
  { id: 'zed', label: 'Zed', user: ['~/.config/zed/settings.json'], project: ['.zed/settings.json'], keys: ['context_servers'], shape: 'zed' },
  { id: 'crush', label: 'Crush', user: ['~/.config/crush/crush.json'], project: ['crush.json', '.crush.json'], keys: ['mcp'] },
  { id: 'mimocode', label: 'MimoCode', user: [], project: ['.mimo/mcp.json'], keys: ['mcpServers'] },
  { id: 'antigravity', label: 'Google Antigravity', user: [], project: ['.antigravity/mcp.json'], keys: ['mcpServers'] },
];

/** 容错 JSON.parse：去掉整行 // 注释、块注释与尾逗号（编辑器配置常见）。 */
export function parseJsonLoose(text) {
  /* 去注释/尾逗号，但必须避开字符串内部：正则 /,(\s*[}\]])/g 会把 "echo a,}" 改成 "echo a}"（实测 bug）。 */
  const src = String(text);
  let out = '', inStr = false, quote = '', esc = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = true; quote = ch; out += ch; continue; }
    // 行注释：跳到行尾（保留换行）
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; if (i < src.length) out += '\n'; continue; }
    // 块注释：跳到 */（保留被跨掉行数对应的换行，避免行号错位；这里对 JSON 解析无影响）
    if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
    // 尾逗号：向外看跳过空白，若下一个是 } 或 ] 则删除该逗号
    if (ch === ',') {
      let k = i + 1;
      while (k < src.length && /\s/.test(src[k])) k++;
      if (src[k] === '}' || src[k] === ']') continue;
    }
    out += ch;
  }
  return JSON.parse(out);
}

function envLines(env) {
  if (env === null || typeof env !== 'object' || Array.isArray(env)) return [];
  return Object.entries(env).map(([k, v]) => k + '=' + String(v));
}

/** 一条外部配置 -> { serverName, transport, command, args, env }，不支持返回 null。 */
export function adaptEntry(name, spec, shape) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null;
  if (shape === 'opencode') {
    if (Array.isArray(spec.command) && spec.command.length > 0) {
      const [command, ...args] = spec.command.map(String);
      return { serverName: name, transport: 'stdio', command, args, env: envLines(spec.environment || spec.env) };
    }
    return null;
  }
  if (shape === 'zed') {
    if (typeof spec.command === 'string' && spec.command) return { serverName: name, transport: 'stdio', command: spec.command, args: Array.isArray(spec.args) ? spec.args.map(String) : [], env: envLines(spec.env) };
    if (spec.command && typeof spec.command === 'object' && typeof spec.command.path === 'string') return { serverName: name, transport: 'stdio', command: spec.command.path, args: Array.isArray(spec.command.args) ? spec.command.args.map(String) : [], env: envLines(spec.command.env) };
    return null;
  }
  if (typeof spec.command === 'string' && spec.command) {
    return { serverName: name, transport: 'stdio', command: spec.command, args: Array.isArray(spec.args) ? spec.args.map(String) : [], env: envLines(spec.env) };
  }
  return null;
}

function pickContainer(doc, keys) {
  if (!doc || typeof doc !== 'object') return null;
  for (const k of keys) {
    const v = doc[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  }
  return null;
}

function resolveFile(rel, home, project) {
  return rel.startsWith('~/') ? path.join(home, rel.slice(2)) : path.join(project, rel);
}

/** 扫描所有可读的外部 MCP 配置。永不 throw：坏文件进 error 字段。 */
export function scanMcpImports(opts = {}) {
  const home = opts.home || HOME();
  const project = opts.project || process.cwd();
  const sources = [];
  let totalServers = 0;
  for (const s of IMPORT_SOURCES) {
    for (const scope of ['user', 'project']) {
      for (const rel of (s[scope] || [])) {
        const abs = resolveFile(rel, home, project);
        let exists = false;
        try { exists = fs.statSync(abs).isFile(); } catch { exists = false; }
        if (!exists) continue;
        const entry = { id: s.id, label: s.label, scope, file: abs, servers: [], skipped: [], error: null };
        try {
          const doc = parseJsonLoose(fs.readFileSync(abs, 'utf8'));
          const box = pickContainer(doc, s.keys);
          if (box) {
            for (const [name, spec] of Object.entries(box)) {
              const a = adaptEntry(name, spec, s.shape);
              if (a) entry.servers.push(a);
              else entry.skipped.push({ name, reason: '非 stdio 或无法识别（如远程 URL）' });
            }
          }
        } catch (error) {
          entry.error = String((error && error.message) || error);
        }
        totalServers += entry.servers.length;
        sources.push(entry);
      }
    }
  }
  return { ok: true, sources, totalServers, scannedAt: new Date().toISOString() };
}