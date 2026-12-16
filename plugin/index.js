/**
 * pstack-triad-rules — 把 rules.json 里的规则真正注入 system prompt。
 *
 * 为什么需要这个插件（不是"我想要个插件"，是宿主没有别的路）：
 *   @deepseek-ai 下 12 个内置包里没有任何 prompt / rule / instruct filesystem loader，
 *   所以写 AGENTS.md、MEMORY.md 或 patch 规则行都不会被读取 —— 写下的内容永远不被读，
 *   比"没有这个功能"更坏，因为人会以为它生效了。
 *   唯一有实证的注入通道是插件代码里的 systemPrompt.section({name, order, text})。
 *
 * order 的方向（实测反推，不是猜）：
 *   本机两个已知注册点 —— dsh-autonomy 用 order=10260，dsh-sunder 用 order=1000000；
 *   而实际 system prompt 里 autonomy 的「自我治理层」在 sunder 的「输出策略」**之前**。
 *   ⇒ order 升序排列，数字小的在前。sunder 的 ORDER_CANDIDATES 从 1000000 往下退，
 *     也印证它要"尽量靠后"。
 *   本插件默认取 10000（排在 autonomy 10260 之前），因为用户自己写的规则比插件自带的
 *   治理规则更权威。想要别的位置，在 rules.json 里写 order 覆盖。
 *
 * 硬性原则：这个插件里任何错误都不得破坏宿主。所有路径 fail-open ——
 * 读不到规则、注册被拒、ctx 形状不对，一律退化成"什么都不做"，绝不抛到宿主。
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { mountApi } from "./api.js";
import { makePreExecHandler } from "../lib/mcp-preexec.mjs";
import { createRestrictManager } from "../lib/mcp-restrict.mjs";

export const name = "pstack-triad-rules";

const PKG_ROOT = path.dirname(fileURLToPath(import.meta.url));

/** 哨兵：便于在 system prompt 里认出这一段，也便于 verify 断言"确实注入了"。 */
export const SENTINEL = "<!--pstack-triad:rules:v1-->";

/** order 尝试序列：从 10000 起往后退让，宿主若拒绝某个值就换下一个，而不是整体失败。 */
export const ORDER_CANDIDATES = [10000, 11000, 11500, 12000];

export const DEFAULT_MAX_CHARS = 8000;

/** 版本从 package.json 读，避免代码里的常量与发布版本漂移。 */
export const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8")).version || "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

/** .dsh 根目录：rawConfig.dshHome 可覆盖（测试用），否则取宿主默认家目录。 */
export function resolveDshHome(rawConfig = {}) {
  const v = rawConfig && rawConfig.dshHome;
  if (typeof v === "string" && v.trim()) return path.resolve(v);
  try {
    return path.join(os.homedir(), ".dsh");
  } catch {
    return path.join(process.cwd(), ".dsh");
  }
}

export function rulesFile(rawConfig = {}) {
  const p = rawConfig && rawConfig.rulesFile;
  if (typeof p === "string" && p.trim()) return path.resolve(p);
  return path.join(PKG_ROOT, "..", ".pstack-triad", "rules.json");
}

export function loadRules(rawConfig = {}) {
  const file = rulesFile(rawConfig);
  let doc = null;
  try {
    doc = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    doc = null;
  }
  const inline = Array.isArray(rawConfig && rawConfig.rules) ? rawConfig.rules : null;
  const items = inline || (doc && Array.isArray(doc.rules) ? doc.rules : []);
  const order = Number(rawConfig && rawConfig.order) || (doc && Number(doc.order)) || 0;
  const maxChars = Number(rawConfig && rawConfig.maxChars) || (doc && Number(doc.maxChars)) || DEFAULT_MAX_CHARS;
  return { file, items, order, maxChars, exists: doc !== null };
}

/** 渲染成一段 markdown。CLI 与插件共用这一份逻辑，避免"显示的"与"注入的"不一致。 */
export function renderRules(items, maxChars = DEFAULT_MAX_CHARS) {
  const parts = [];
  for (const r of Array.isArray(items) ? items : []) {
    if (!r || r.enabled === false) continue;
    const text = typeof r.text === "string" ? r.text.trim() : "";
    if (!text) continue;
    const title = typeof r.title === "string" && r.title.trim() ? r.title.trim() : "";
    parts.push(title ? "### " + title + "\n" + text : text);
  }
  if (!parts.length) return "";
  const body = parts.join("\n\n");
  const cap = Math.max(200, maxChars - SENTINEL.length - 2);
  const out = body.length > cap
    ? body.slice(0, cap) + "\n\n…（截断：超出 maxChars=" + maxChars + "，请删减或调高）"
    : body;
  return SENTINEL + "\n\n" + out;
}

function makeSink(dir) {
  return (obj) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify({ ...obj, at: new Date().toISOString() }) + "\n");
    } catch {
      /* 记账失败不影响注入 */
    }
  };
}

export function apply(ctx, rawConfig = {}) {
  let loaded;
  try {
    loaded = loadRules(rawConfig || {});
  } catch {
    return;
  }
  const stateDir = typeof (rawConfig && rawConfig.stateDir) === "string" && rawConfig.stateDir.trim()
    ? path.resolve(rawConfig.stateDir)
    : path.join(PKG_ROOT, ".pstack-triad");
  const sink = makeSink(stateDir);

  // ---------- 面板 API（先挂，且与规则注入完全解耦）----------
  // 为什么放在"没有规则就 return"之前：没有规则时插件仍然要能提供清单，
  // 否则"没配规则 ⇒ 面板 404"会被误读成"插件没装"。
  try {
    ctx.inject(["webServer"], (wctx) => {
      try {
        const handle = mountApi(wctx.webServer, {
          version: VERSION,
          dshHome: resolveDshHome(rawConfig || {}),
          stateDir,
          inspectTools: () => {
            try {
              const v = ctx.get('tools');
              if (!v) return { available: false, reason: 'tools service not injected' };
              const ORIGINAL = Symbol.for('cordis.original');
              let target = v;
              try { const behind = Reflect.get(v, ORIGINAL); if (behind && typeof behind === 'object') target = behind; } catch {}
              const d = Object.getOwnPropertyDescriptor(target, 'register') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target) || {}, 'register');
              return {
                available: true,
                hasRegister: typeof v.register === 'function',
                writable: !!(d && (d.writable === true || typeof d.set === 'function')),
                configurable: !!(d && d.configurable),
                own: !!(d && Object.hasOwn(target, 'register')),
                reason: (d && (d.writable === true || typeof d.set === 'function')) ? 'shadow-installable' : 'register not writable',
              };
            } catch (e) { return { available: false, reason: String((e && e.message) || e) }; }
          },
          readTools: () => {
            try {
              const reg = wctx.get('tools');
              if (!reg) return { ok: false, reason: 'service-missing' };
              let list;
              if (typeof reg.schemas === 'function') list = reg.schemas();
              else if (typeof reg.getAll === 'function') list = reg.getAll();
              else return { ok: false, reason: 'api-missing' };
              if (!Array.isArray(list)) return { ok: false, reason: 'bad-shape' };
              return { ok: true, items: list.map((d) => ({ name: d && d.name, description: (d && d.description) || '' })) };
            } catch (e) {
              return { ok: false, reason: 'read-failed', detail: String((e && e.message) || e) };
            }
          },
          readMcpManager: () => {
            try {
              const mm = ctx.get('mcpManager');
              if (!mm || typeof mm.list !== 'function') return { ok: false, reason: 'mcpManager unavailable' };
              const list = mm.list();
              if (!Array.isArray(list)) return { ok: false, reason: 'bad-shape' };
              // 只透传 DSH 自己报告的字段，不解读枚举：name/configured/status/attempt/closeConfirmed
              return { ok: true, rows: list.map((r) => ({
                name: r && r.name, configured: r && r.configured, status: r && r.status,
                attempt: r && r.attempt, closeConfirmed: r && r.closeConfirmed,
              })) };
            } catch (e) { return { ok: false, reason: 'read-failed', detail: String((e && e.message) || e) }; }
          },
        });
        ctx.effect(() => handle.dispose, "pstack-triad: /pstack-triad/api");
        sink({ kind: "api", prefix: handle.prefix });
      } catch (error) {
        sink({ kind: "api-error", error: String((error && error.message) || error) });
      }
    });
  } catch (error) {
    sink({ kind: "api-inject-error", error: String((error && error.message) || error) });
  }

    // ---------- MCP 工具过滤（官方 tools/pre-execute，fail-open；无规则时完全无感） ----------
    // 用宿主官方 waterfall 而非 shadow monkeypatch：cancel 只影响当前调用，不碰全局注册。
    try {
      ctx.inject(["tools"], (tctx) => {
        try {
          if (typeof tctx.on !== 'function') { sink({ kind: 'filter-no-hook' }); return; }
          const handler = makePreExecHandler(stateDir, ctx.logger || console);
          const h = tctx.on('tools/pre-execute', handler, { prepend: true });
          sink({ kind: 'filter-hook', ready: true });
          try { ctx.effect(() => { try { h && h.dispose && h.dispose(); } catch {} }, 'pstack-triad: filter'); } catch {}
        } catch (error) { sink({ kind: 'filter-hook-error', error: String((error && error.message) || error) }); }
      });
    } catch (error) { sink({ kind: 'filter-hook-inject-error', error: String((error && error.message) || error) }); }

    // ---------- MCP 工具 schema 隐藏（官方 tools.restrict，省 token；opt-in：仅在有 deny 规则时生效） ----------
    // 镜像 dsh-windows-mcp 的成熟生命周期：agent/created 应用、agent/disposed 释放、tools/change 重算、
    // agent/pre-step 兜底重算（且必须把 waterfall 交回 next）。插件 dispose 时 releaseAll 防 deny 残留。
    try {
      if (typeof ctx.on === 'function') {
        const restrictMgr = createRestrictManager(
          stateDir,
          (agent) => { try { return (agent && agent.ctx && (agent.ctx.get ? agent.ctx.get('tools') : agent.ctx.tools)) || null; } catch { return null; } },
          ctx.logger || console,
        );
        const hook = (event, handler) => { try { ctx.on(event, handler); } catch (e) { sink({ kind: 'restrict-hook-error', event, error: String((e && e.message) || e) }); } };
        hook('agent/created', (payload) => { try { restrictMgr.applyToAgent(payload && payload.agent); } catch {} });
        hook('agent/disposed', (payload) => { try { restrictMgr.release(payload && payload.agent); } catch {} });
        hook('tools/change', () => { try { for (const a of restrictMgr.agents()) restrictMgr.applyToAgent(a); } catch {} });
        hook('agent/pre-step', async (payload, next) => {
          try { restrictMgr.applyToAgent(payload && payload.agent); } catch {}
          return typeof next === 'function' ? next() : undefined;
        });
        try { ctx.effect(() => { try { restrictMgr.releaseAll(); } catch {} }, 'pstack-triad: restrict'); } catch {}
        sink({ kind: 'restrict-hooks', ready: true });
      } else { sink({ kind: 'restrict-no-ctx-on' }); }
    } catch (error) { sink({ kind: 'restrict-hook-inject-error', error: String((error && error.message) || error) }); }

  let text = "";
  try {
    text = renderRules(loaded.items, loaded.maxChars);
  } catch (error) {
    sink({ kind: "render-error", error: String((error && error.message) || error) });
    return;
  }
  if (!text) {
    sink({ kind: "idle", reason: "no enabled rules", file: loaded.file });
    return;
  }
  const bytes = Buffer.byteLength(text, "utf8");
  try {
    ctx.inject(["systemPrompt"], (sctx) => {
      const candidates = loaded.order ? [loaded.order] : ORDER_CANDIDATES;
      for (const order of candidates) {
        try {
          sctx.systemPrompt.section({ name: "pstack-triad:rules", order, text });
          sink({ kind: "section", order, bytes, rules: loaded.items.length, file: loaded.file });
          return;
        } catch (error) {
          sink({ kind: "section-order-retry", order, error: String((error && error.message) || error) });
        }
      }
      sink({ kind: "section-error", error: "所有 order 候选都被拒绝" });
    });
  } catch (error) {
    sink({ kind: "inject-error", error: String((error && error.message) || error) });
  }
}
