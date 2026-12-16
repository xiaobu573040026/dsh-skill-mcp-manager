/**
 * pstack-triad — 「技能 MCP 管理」客户端 UI（v0.5.0）
 *
 * 形态：轻量客户端插件（不打包、无构建链）。require('react') + inject ['slots']。
 * 入口：左侧边栏 sidebar.panellist 图标 → main 面板（「技能 MCP 管理」）。会话页签与设置入口已按用户要求移除。
 * 数据只来自宿主同源路由 /pstack-triad/api：/state（技能/MCP/规则/台账）、/market（发现）、/market/plan|do（安装/卸载）。
 * 规则页可编辑：rule.add/update/remove/toggle 写入 rules.json 并触发 DSH 重载（真实注入）。
 * 任何一步失败只 console.warn / 页面内提示，绝不阻断宿主 UI。
 */
window.__ModuleLoader__.load({
  id: 'pstack-triad-rules',
  factory: function (require) {
    var React = require('react');
    var h = React.createElement;
    var useState = React.useState, useEffect = React.useEffect, useMemo = React.useMemo, useCallback = React.useCallback, useRef = React.useRef;
    var PREFIX = '/pstack-triad/api';
    var STYLE_ID = 'pstack-triad-style';

    function warn(m) { try { console.warn('[pstack-triad] ' + m); } catch (e) { void e; } }

    function getJson(url) {
      return fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' })
        .then(function (r) {
          return r.json().then(function (j) {
            if (r.ok || (j && j.ok === true)) return j;
            var e = new Error((j && (j.error || j.message)) || ('HTTP ' + r.status));
            e.data = j;
            throw e;
          }, function () { throw new Error('HTTP ' + r.status + '（响应不是 JSON）'); });
        });
    }

    function postJson(pathname, body) {
      return fetch(PREFIX + pathname, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify(body || {}),
      }).then(function (r) {
        return r.json().then(function (j) {
          if (r.ok || (j && j.ok === true)) return j;
          var e = new Error((j && (j.error || j.message)) || ('HTTP ' + r.status));
          e.data = j;
          throw e;
        }, function () { throw new Error('HTTP ' + r.status + '（响应不是 JSON）'); });
      });
    }

    /* ------------------------------------------------------------------ 样式 */
    var CSS = [
      '.scm-root{display:flex;flex-direction:column;height:100%;min-height:0;box-sizing:border-box;color:var(--dsw-alias-label-primary,inherit);font-family:var(--dsh-font-family-text,inherit);font-size:14px;line-height:1.55}',
      '.scm-root *{box-sizing:border-box}',
      '.scm-head{display:flex;align-items:center;gap:12px;padding:16px 24px 10px;flex:none}',
      '.scm-brand-icon{width:38px;height:38px;flex:none;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:20px;line-height:1;background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#4c6ef5) 14%,transparent)}',
      '.scm-title{margin:0;font-size:18px;font-weight:650;line-height:1.3;letter-spacing:.1px}',
      '.scm-sub{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,rgba(127,127,127,.85)))}',
      '.scm-head-actions{margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}',
      '.scm-stat{font-size:12px;padding:3px 9px;border-radius:999px;background:color-mix(in srgb,currentColor 6%,transparent);color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap}',
      '.scm-tabs{display:flex;gap:4px;padding:0 24px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));flex:none;flex-wrap:wrap}',
      '.scm-tab{position:relative;border:0;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:14px;padding:9px 12px;cursor:pointer;border-radius:8px 8px 0 0;display:inline-flex;align-items:center;gap:6px}',
      '.scm-tab:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,currentColor 6%,transparent))}',
      '.scm-tab.on{color:var(--dsw-alias-label-primary,inherit);font-weight:650}',
      '.scm-tab.on::after{content:"";position:absolute;left:10px;right:10px;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-button-primary-fill,#4c6ef5)}',
      '.scm-tab-count{font-size:11px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,currentColor 8%,transparent)}',
      '.scm-main{flex:1;min-height:0;overflow-y:auto;padding:18px 24px 42px}',
      '.scm-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:16px}',
      '.scm-search{position:relative;flex:1;min-width:190px;max-width:420px}',
      '.scm-search input{width:100%;height:36px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2));background:var(--dsw-alias-bg-layer-1,color-mix(in srgb,currentColor 3%,transparent));color:inherit;padding:0 12px 0 32px;font:inherit;font-size:13px;outline:none}',
      '.scm-search input:focus{border-color:var(--dsw-focus-ring-color,var(--dsw-alias-border-selected,#6b8afd))}',
      '.scm-search-ico{position:absolute;left:10px;top:50%;transform:translateY(-50%);opacity:.55;font-size:13px;pointer-events:none}',
      '.scm-seg{display:inline-flex;padding:3px;border-radius:10px;background:color-mix(in srgb,currentColor 6%,transparent);gap:2px}',
      '.scm-seg button{border:0;background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:13px;padding:5px 11px;border-radius:8px;cursor:pointer}',
      '.scm-seg button.on{background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#fff));color:var(--dsw-alias-label-primary,inherit);box-shadow:0 1px 2px rgba(0,0,0,.08);font-weight:650}',
      '.scm-chips{display:flex;gap:6px;flex-wrap:wrap}',
      '.scm-chip{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2));background:transparent;color:var(--dsw-alias-label-secondary,inherit);font:inherit;font-size:12px;padding:5px 10px;border-radius:999px;cursor:pointer}',
      '.scm-chip:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,currentColor 6%,transparent))}',
      '.scm-chip.on{color:var(--dsw-alias-label-primary,inherit);border-color:transparent;background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#4c6ef5) 16%,transparent);font-weight:650}',
      '.scm-section{margin-bottom:26px}',
      '.scm-section-head{display:flex;align-items:baseline;gap:8px;margin:0 0 12px;padding:0 2px}',
      '.scm-section-title{margin:0;font-size:14px;font-weight:650}',
      '.scm-section-note{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,rgba(127,127,127,.85)))}',
      '.scm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(280px,100%),1fr));gap:16px}',
      '.scm-card{background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-1,#fff));border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:10px;min-width:0;transition:background .2s,border-color .2s;box-shadow:0 4px 12px rgba(0,0,0,.03)}',
      '.scm-card:hover{background:var(--dsw-alias-card-fill-hover,var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,currentColor 5%,transparent)))}',
      '.scm-card-top{display:flex;align-items:center;gap:12px;min-width:0}',
      '.scm-icontile{width:48px;height:48px;flex:none;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:24px;line-height:1;background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#4c6ef5) 10%,transparent)}',
      '.scm-card-id{min-width:0;flex:1}',
      '.scm-card-name{font-size:15px;font-weight:650;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.scm-card-sub{font-size:12px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,rgba(127,127,127,.85)));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.scm-card-desc{margin:0;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-secondary,inherit);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.9em}',
      '.scm-card-tags{display:flex;flex-wrap:wrap;gap:6px}',
      '.scm-tag{font-size:11px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb,currentColor 7%,transparent);color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap}',
      '.scm-tag.builtin{background:color-mix(in srgb,#2f9e44 14%,transparent);color:#2f9e44}',
      '.scm-tag.third{background:color-mix(in srgb,#4c6ef5 14%,transparent);color:#4c6ef5}',
      '.scm-tag.off{background:color-mix(in srgb,#e5484d 14%,transparent);color:#e5484d}',
      '.scm-card-foot{display:flex;align-items:center;gap:8px;margin-top:auto;padding-top:4px}',
      '.scm-btn{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12.5px;padding:5px 11px;border-radius:8px;cursor:pointer;white-space:nowrap}',
      '.scm-btn:hover{background:var(--dsw-alias-interactive-bg-hover,color-mix(in srgb,currentColor 6%,transparent))}',
      '.scm-btn:disabled{opacity:.45;cursor:default}',
      '.scm-btn.primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,#4c6ef5);color:var(--dsw-alias-label-on-color,#fff)}',
      '.scm-btn.danger{color:#e5484d;border-color:color-mix(in srgb,#e5484d 35%,transparent)}',
      '.scm-note{margin-left:auto;font-size:11.5px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,rgba(127,127,127,.85)))}',
      '.scm-empty{padding:46px 16px;text-align:center;color:var(--dsw-alias-label-secondary,inherit);font-size:13px;border:1px dashed var(--dsw-alias-border-l2,rgba(127,127,127,.22));border-radius:14px}',
      '.scm-empty b{display:block;font-size:14px;margin-bottom:4px;color:var(--dsw-alias-label-primary,inherit)}',
      '.scm-banner{padding:9px 12px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#4c6ef5) 8%,transparent);color:var(--dsw-alias-label-secondary,inherit);font-size:12.5px;margin-bottom:14px}',
      '.scm-rule{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.16));border-radius:12px;margin-bottom:10px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-1,#fff));overflow:hidden}',
      '.scm-rule summary{list-style:none;cursor:pointer;padding:12px 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.scm-rule summary::-webkit-details-marker{display:none}',
      '.scm-rule-title{font-size:13.5px;font-weight:650}',
      '.scm-rule-meta{font-size:11.5px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,rgba(127,127,127,.85)))}',
      '.scm-rule-text{margin:0;padding:0 14px 14px;font-family:var(--dsh-font-family-code,ui-monospace,Consolas,monospace);font-size:12px;white-space:pre-wrap;word-break:break-word;max-height:320px;overflow:auto;opacity:.92}',
      '.scm-mask{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.36);display:flex;align-items:center;justify-content:center;padding:24px}',
      '.scm-modal{width:min(680px,100%);max-height:min(82vh,780px);display:flex;flex-direction:column;border-radius:16px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#fff));color:var(--dsw-alias-label-primary,inherit);box-shadow:0 16px 60px rgba(0,0,0,.28);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2))}',
      '.scm-modal-head{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.14));font-size:15px}',
      '.scm-modal-body{padding:16px 18px;overflow-y:auto;font-size:13px}',
      '.scm-modal-foot{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.14))}',
      '.scm-x{margin-left:auto;border:0;background:transparent;color:inherit;font-size:15px;cursor:pointer;opacity:.6;padding:2px 6px;border-radius:6px}',
      '.scm-x:hover{opacity:1;background:color-mix(in srgb,currentColor 8%,transparent)}',
      '.scm-kv{display:grid;grid-template-columns:90px 1fr;gap:6px 12px;margin:0}',
      '.scm-kv dt{color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,rgba(127,127,127,.85)));font-size:12px}',
      '.scm-kv dd{margin:0;word-break:break-all;font-size:12.5px}',
      '.scm-pre{margin:8px 0 0;padding:10px 12px;border-radius:8px;background:color-mix(in srgb,currentColor 4%,transparent);font-family:var(--dsh-font-family-code,ui-monospace,Consolas,monospace);font-size:12px;white-space:pre-wrap;word-break:break-word;max-height:260px;overflow:auto}',
      '.scm-field{display:flex;flex-direction:column;gap:4px;margin:10px 0}',
      '.scm-field label{font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}',
      '.scm-field input{height:34px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.22));background:var(--dsw-alias-bg-layer-1,transparent);color:inherit;padding:0 10px;font:inherit;font-size:13px;outline:none}',
      '.scm-toasts{position:fixed;right:20px;bottom:20px;z-index:10000;display:flex;flex-direction:column;gap:8px}',
      '.scm-toast{padding:8px 12px;border-radius:10px;font-size:12.5px;background:var(--dsw-alias-toast-bg,rgba(30,30,30,.92));color:var(--dsw-alias-toast-label,#fff);box-shadow:0 6px 20px rgba(0,0,0,.2);max-width:340px;word-break:break-word}',
      '.scm-toast.bad{background:#c92a2a;color:#fff}',
      '.scm-check{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer;white-space:nowrap}',
      '@media (max-width:640px){.scm-head{padding:12px 14px 8px}.scm-tabs{padding:0 12px}.scm-main{padding:14px 14px 30px}.scm-grid{gap:12px}}',
    ];
    function ensureStyle() {
      try {
        if (typeof document === 'undefined') return;
        if (document.getElementById(STYLE_ID)) return;
        var st = document.createElement('style');
        st.id = STYLE_ID;
        st.textContent = CSS.join('\n');
        (document.head || document.documentElement).appendChild(st);
      } catch (e) { warn('style: ' + String((e && e.message) || e)); }
    }

    /* ------------------------------------------------------------------ 小工具 */
    function fmtBytes(n) {
      var v = Number(n) || 0;
      if (v < 1024) return v + ' B';
      if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
      return (v / 1024 / 1024).toFixed(1) + ' MB';
    }
    function uniq(list) {
      var seen = {}, out = [];
      (list || []).forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
      return out;
    }
    var SCOPE_RANK = { global: 1, project: 2, session: 3 };
    function pickScope(a, b) { return (SCOPE_RANK[b] || 0) > (SCOPE_RANK[a] || 0) ? b : (a || b); }
    function mergeSkills(list) {
      var by = {}, out = [];
      (list || []).forEach(function (s) {
        var k = s.name || '(unnamed)';
        if (!by[k]) {
          var c = Object.assign({}, s);
          c.profiles = [s.profile];
          c.scopes = [s.scope].filter(Boolean);
          by[k] = c;
          out.push(c);
        } else {
          if (by[k].profiles.indexOf(s.profile) < 0) by[k].profiles.push(s.profile);
          if (s.scope && by[k].scopes.indexOf(s.scope) < 0) by[k].scopes.push(s.scope);
          by[k].scope = by[k].scopes.reduce(pickScope, by[k].scope);
        }
      });
      return out;
    }
    function mergeMcp(list) {
      var by = {}, out = [];
      (list || []).forEach(function (m) {
        var k = m.serverName || m.id || '(unknown)';
        if (!by[k]) {
          var c = Object.assign({}, m);
          c.profiles = [m.profile];
          c.scopes = [m.scope].filter(Boolean);
          by[k] = c;
          out.push(c);
        } else {
          if (by[k].profiles.indexOf(m.profile) < 0) by[k].profiles.push(m.profile);
          if (m.scope && by[k].scopes.indexOf(m.scope) < 0) by[k].scopes.push(m.scope);
          by[k].scope = by[k].scopes.reduce(pickScope, by[k].scope);
        }
      });
      return out;
    }
    function filterItems(list, q, origin, category, scope) {
      var qq = String(q || '').trim().toLowerCase();
      return (list || []).filter(function (it) {
        if (origin && origin !== 'all' && it.origin !== origin) return false;
        if (category && category !== 'all' && it.category !== category) return false;
        if (scope && scope !== 'all' && it.scope !== scope) return false;
        if (!qq) return true;
        var hay = [it.name, it.serverName, it.title, it.description, it.owner, it.category, it.id].filter(Boolean).join(' ').toLowerCase();
        return hay.indexOf(qq) >= 0;
      });
    }
    /** 冲突与扫描错误：转成便于展示的文本行（severity=error 加 ❌，其余 ⚠️）。 */
    function conflictSummary(conflicts) {
      var out = [];
      (conflicts || []).forEach(function (c) {
        if (!c) return;
        var where = c.where ? [].concat(c.where).join(', ') : '';
        out.push((c.severity === 'error' ? '❌ ' : '⚠️ ') + (c.kind || 'conflict') + ' · ' + (c.key || '') + (where ? ' — ' + where : ''));
      });
      return out;
    }
    /** 模型视角核对：把技能按 disabled 分成「模型可见」与「已停用」两个名字数组。 */
    function modelView(skills) {
      var vis = [], hid = [];
      (skills || []).forEach(function (s) {
        if (!s) return;
        (s.disabled ? hid : vis).push(s.name || '(unnamed)');
      });
      return { visible: vis, hidden: hid };
    }
    function installedKey(st, kind, item) {
      var list = (st && st.installed) || [];
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it || it.kind !== kind) continue;
        if (kind === 'skill') {
          if (it.id === item.name) return it.key;
          var dir = it.spec && it.spec.dir;
          if (dir && item.path) {
            var a = String(dir).replace(/\\/g, '/').toLowerCase();
            var b = String(item.path).replace(/\\/g, '/').toLowerCase();
            if (b.indexOf(a) === 0) return it.key;
          }
        } else if (kind === 'mcp') {
          if (it.spec && it.spec.serverName === item.serverName) return it.key;
        }
      }
      return null;
    }
    function shortCmd(s) {
      var v = String(s || '');
      if (v.length <= 46) return v;
      return v.slice(0, 20) + '…' + v.slice(v.length - 20);
    }

    /* ------------------------------------------------------------------ 原子组件 */
    function Btn(p) {
      return h('button', { type: 'button', className: 'scm-btn' + (p.kind ? ' ' + p.kind : ''), disabled: !!p.disabled, onClick: p.onClick, title: p.title || undefined }, p.children);
    }
    function Tag(p) {
      return h('span', { className: 'scm-tag' + (p.tone ? ' ' + p.tone : '') }, p.children);
    }
    function Empty(p) {
      return h('div', { className: 'scm-empty' }, h('b', null, p.title), p.hint || null);
    }
    function Modal(p) {
      useEffect(function () {
        if (!p.open) return undefined;
        function onKey(e) { if (e && (e.key === 'Escape' || e.keyCode === 27) && p.onClose) p.onClose(); }
        try { document.addEventListener('keydown', onKey); } catch (e) { void e; }
        return function () { try { document.removeEventListener('keydown', onKey); } catch (e) { void e; } };
      }, [p.open]);
      if (!p.open) return null;
      return h('div', { className: 'scm-mask', onClick: function (e) { if (e.target === e.currentTarget && p.onClose) p.onClose(); } },
        h('div', { className: 'scm-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': p.title || '详情' },
          h('div', { className: 'scm-modal-head' }, h('b', null, p.title || ''), h('button', { type: 'button', className: 'scm-x', onClick: p.onClose, 'aria-label': '关闭' }, '✕')),
          h('div', { className: 'scm-modal-body' }, p.children || null),
          p.footer ? h('div', { className: 'scm-modal-foot' }, p.footer) : null));
    }
    function Toasts(p) {
      return h('div', { className: 'scm-toasts' }, (p.items || []).map(function (t) {
        return h('div', { key: t.id, className: 'scm-toast' + (t.tone === 'bad' ? ' bad' : '') }, t.text);
      }));
    }

    /* ------------------------------------------------------------------ 卡片 */
    function ItemCard(p) {
      var it = p.item, kind = p.kind;
      var builtin = it.origin === 'builtin';
      var name = kind === 'skill' ? it.name : (it.serverName || it.id || '(unknown)');
      var sub = kind === 'skill'
        ? (it.owner || it.source || '')
        : ((it.transport || 'stdio') + (it.command ? ' · ' + shortCmd(it.command) : ''));
      var desc = it.description || (kind === 'skill' ? '暂无描述' : 'MCP 服务器（' + (it.transport || 'stdio') + '）');
      var key = installedKey(p.state, kind, it);
      return h('article', { className: 'scm-card' },
        h('div', { className: 'scm-card-top' },
          h('span', { className: 'scm-icontile', 'aria-hidden': 'true' }, it.icon || (kind === 'skill' ? '🧩' : '🔌')),
          h('div', { className: 'scm-card-id' },
            h('div', { className: 'scm-card-name', title: name }, name),
            h('div', { className: 'scm-card-sub', title: sub }, sub))),
        h('p', { className: 'scm-card-desc' }, desc),
        h('div', { className: 'scm-card-tags' },
          h(Tag, { tone: builtin ? 'builtin' : 'third' }, builtin ? '内置' : '第三方'),
          it.category ? h(Tag, null, it.category) : null,
          (kind === 'mcp' || kind === 'skill') && it.disabled ? h(Tag, { tone: 'off' }, '已停用') : null,
          kind === 'mcp' && it.status ? h(Tag, { tone: it.statusReal ? (it.status === 'ready' ? 'ok' : 'off') : 'off' }, (it.statusReal ? '● ' : '◇ ') + String(it.status) + (it.statusReal ? '' : '（推断）')) : null),
        h('div', { className: 'scm-card-foot' },
          h(Btn, { onClick: function () { p.onDetail(kind, it); } }, '详情'),
          key ? h(Btn, { kind: 'danger', onClick: function () { p.onUninstall(kind, it, key); } }, '卸载') : h('span', { className: 'scm-note' }, builtin ? '随宿主提供' : '随插件提供'),
          kind === 'skill' && it.path && it.writeState !== 'virtual' ? h(Btn, { onClick: function () { p.onToggle(kind, it); } }, it.disabled ? '启用' : '停用') : null,
          kind === 'mcp' && it.id && String(it.id).indexOf('pstack-triad-mcp-') === 0 ? h(Btn, { onClick: function () { p.onToggle(kind, it); } }, it.disabled ? '启用' : '停用') : null,
          kind === 'mcp' && it.id && String(it.id).indexOf('pstack-triad-mcp-') === 0 && !it.disabled ? h(Btn, { onClick: function () { p.onReconnect(it); } }, '重连') : null,
          kind === 'mcp' && it.disabled ? h('span', { className: 'scm-note' }, '停用') : null));
    }

    function Toolbar(p) {
      return h('div', { className: 'scm-toolbar' },
        h('div', { className: 'scm-search' },
          h('span', { className: 'scm-search-ico', 'aria-hidden': 'true' }, '🔍'),
          h('input', { type: 'search', value: p.q, placeholder: p.placeholder || '搜索…', onChange: function (e) { p.onQ(e.target.value); }, 'aria-label': '搜索' })),
        h('div', { className: 'scm-seg', role: 'group', 'aria-label': '来源筛选' }, ['all', 'builtin', 'third-party'].map(function (v) {
          return h('button', { key: v, type: 'button', className: p.origin === v ? 'on' : '', onClick: function () { p.onOrigin(v); } }, v === 'all' ? '全部' : (v === 'builtin' ? '内置' : '第三方'));
        })),
        h('div', { className: 'scm-seg', role: 'group', 'aria-label': '作用域筛选' }, ['all', 'global', 'project', 'session'].map(function (v) {
          return h('button', { key: v, type: 'button', className: p.scope === v ? 'on' : '', onClick: function () { p.onScope(v); } }, v === 'all' ? '全部层级' : (v === 'global' ? '全局' : (v === 'project' ? '项目' : '会话')));
        })),
        h('div', { className: 'scm-chips' }, h('button', { type: 'button', className: 'scm-chip' + (p.category === 'all' ? ' on' : ''), onClick: function () { p.onCategory('all'); } }, '全部分类'), (p.categories || []).map(function (c) {
          return h('button', { key: c, type: 'button', className: 'scm-chip' + (p.category === c ? ' on' : ''), onClick: function () { p.onCategory(c); } }, c);
        })));
    }

    /* ------------------------------------------------------------------ 技能页 */
    function SkillsPane(p) {
      var qs = useState(''); var q = qs[0], setQ = qs[1];
      var os = useState('all'); var origin = os[0], setOrigin = os[1];
      var cs = useState('all'); var category = cs[0], setCategory = cs[1];
      var ss = useState('all'); var scope = ss[0], setScope = ss[1];
      var all = useMemo(function () { return mergeSkills((p.data && p.data.skills) || []); }, [p.data && p.data.skills]);
      var cats = useMemo(function () { return uniq(all.map(function (s) { return s.category; })); }, [all]);
      var list = useMemo(function () { return filterItems(all, q, origin, category, scope); }, [all, q, origin, category, scope]);
      var builtin = list.filter(function (s) { return s.origin === 'builtin'; });
      var third = list.filter(function (s) { return s.origin !== 'builtin'; });
      var sections = [];
      if (origin !== 'third-party') sections.push({ id: 'builtin', title: '内置技能', note: '随 DSH 宿主或官方插件提供', items: builtin });
      if (origin !== 'builtin') sections.push({ id: 'third-party', title: '第三方技能', note: '由插件或市场安装', items: third });
      return h('div', null,
        h('div', { style: { padding: '0 24px 6px' } }, h(Btn, { onClick: p.onNew }, '＋ 新建技能'), ' ', h(Btn, { onClick: p.onModelView }, '模型视角')),
        h(Toolbar, { q: q, onQ: setQ, origin: origin, onOrigin: setOrigin, category: category, onCategory: setCategory, scope: scope, onScope: setScope, categories: cats, placeholder: '搜索技能名称、描述或来源…' }),
        h('div', { className: 'scm-banner' }, '只显示 DSH 实际加载的技能：宿主内置 + 插件自带 + ~/.dsh/skills + 项目 .dsh/.agents。不列 Claude/Codex/CodeBuddy 等其他客户端目录（它们对 DSH 不生效）。'),
        used(p.data) ? h('div', { className: 'scm-banner' }, '技能来源：宿主内置 + 插件自带 + 用户/项目扫描根；可卸载项来自市场台账。') : null,
        list.length === 0 ? h(Empty, { title: '没有匹配的技能', hint: '换个关键词，或切换来源 / 分类筛选。' }) : sections.map(function (sec) {
          if (!sec.items.length) return null;
          return h('section', { key: sec.id, className: 'scm-section' },
            h('div', { className: 'scm-section-head' },
              h('h3', { className: 'scm-section-title' }, sec.title),
              h('span', { className: 'scm-section-note' }, sec.note + ' · ' + sec.items.length + ' 个')),
            h('div', { className: 'scm-grid' }, sec.items.map(function (s) {
              return h(ItemCard, { key: s.name, kind: 'skill', item: s, state: p.data, onDetail: p.onDetail, onUninstall: p.onUninstall, onToggle: p.onToggle });
            })));
        }));
    }
    function used() { return false; }

    /* ------------------------------------------------------------------ MCP 页 */
    function McpPane(p) {
      var qs = useState(''); var q = qs[0], setQ = qs[1];
      var os = useState('all'); var origin = os[0], setOrigin = os[1];
      var cs = useState('all'); var category = cs[0], setCategory = cs[1];
      var ss = useState('all'); var scope = ss[0], setScope = ss[1];
      var all = useMemo(function () { return mergeMcp((p.data && p.data.mcp) || []); }, [p.data && p.data.mcp]);
      var cats = useMemo(function () { return uniq(all.map(function (m) { return m.category; })); }, [all]);
      var list = useMemo(function () { return filterItems(all, q, origin, category, scope); }, [all, q, origin, category, scope]);
      var builtin = list.filter(function (m) { return m.origin === 'builtin'; });
      var third = list.filter(function (m) { return m.origin !== 'builtin'; });
      var sections = [];
      if (origin !== 'third-party') sections.push({ id: 'builtin', title: '内置 MCP', note: 'DSH 或官方插件自带', items: builtin });
      if (origin !== 'builtin') sections.push({ id: 'third-party', title: '第三方 MCP', note: '由 profile 的 cordis.patch.yml 提供', items: third });
      return h('div', null,
        h('div', { style: { padding: '0 24px 6px' } }, h(Btn, { onClick: p.onImport }, '＋ 导入其他 Agent 的 MCP'), ' ', h(Btn, { onClick: p.onTools }, '工具清单'), ' ', h(Btn, { onClick: p.onFilter }, '工具过滤')),
        h(Toolbar, { q: q, onQ: setQ, origin: origin, onOrigin: setOrigin, category: category, onCategory: setCategory, scope: scope, onScope: setScope, categories: cats, placeholder: '搜索 MCP 名称、命令或来源…' }),
        h('div', { className: 'scm-banner' }, 'MCP 服务器来自各 profile 的 cordis.patch.yml；安装 / 卸载请到「发现」页操作。'),
        list.length === 0 ? h(Empty, { title: '没有匹配的 MCP', hint: '当前没有 MCP 服务器，或筛选条件过滤掉了全部结果。' }) : sections.map(function (sec) {
          if (!sec.items.length) return null;
          return h('section', { key: sec.id, className: 'scm-section' },
            h('div', { className: 'scm-section-head' },
              h('h3', { className: 'scm-section-title' }, sec.title),
              h('span', { className: 'scm-section-note' }, sec.note + ' · ' + sec.items.length + ' 个')),
            h('div', { className: 'scm-grid' }, sec.items.map(function (m) {
              return h(ItemCard, { key: m.serverName || m.id, kind: 'mcp', item: m, state: p.data, onDetail: p.onDetail, onUninstall: p.onUninstall, onToggle: p.onToggle, onReconnect: p.onReconnect });
            })));
        }));
    }

    /* ------------------------------------------------------------------ 规则页（可编辑：rule.add/update/remove/toggle 真实生效） */
    function RulesPane(p) {
      var data = p.data || {};
      var rules = (data.rules && data.rules.items) || [];
      var changed = typeof p.onChanged === 'function' ? p.onChanged : function () {};
      var ed = useState(null); var editBox = ed[0], setEditBox = ed[1];
      var msg = useState(''); var note = msg[0], setNote = msg[1];
      function act(op, body) {
        return postJson('/action', Object.assign({ op: op }, body || {}))
          .then(function (j) { setNote('已执行 ' + op + '，DSH 规则已重载。'); setEditBox(null); changed(); return j; })
          .catch(function (e) { setNote('操作失败：' + String((e && e.message) || e)); });
      }
      function editRule(r) {
        setEditBox({ id: r && r.id || '', title: r && r.title || '', text: r && r.text || '', enabled: r ? r.enabled !== false : true, isNew: !r });
      }
      return h('div', null,
        h('div', { className: 'scm-banner' }, '规则写入 .pstack-triad/rules.json 并触发 DSH 重载——会被真实注入模型。这里只管理 DSH 加载的规则。'),
        h('div', { style: { marginBottom: '10px' } },
          h(Btn, { onClick: function () { editRule(null); } }, '＋ 新增规则')),
        note ? h('div', { className: 'scm-note', style: { marginBottom: '8px' } }, note) : null,
        editBox ? h('div', { className: 'scm-card', style: { marginBottom: '12px', padding: '10px' } },
          h('div', null, h('b', null, editBox.isNew ? '新增规则' : ('编辑 #' + editBox.id))),
          editBox.isNew ? h('div', null, 'ID：', h('input', { value: editBox.id, onChange: function (e) { setEditBox(Object.assign({}, editBox, { id: e.target.value })); }, placeholder: '留空自动生成' })) : null,
          h('div', null, '标题：', h('input', { value: editBox.title, onChange: function (e) { setEditBox(Object.assign({}, editBox, { title: e.target.value })); } })),
          h('textarea', { value: editBox.text, rows: 6, style: { width: '100%', margin: '8px 0' }, onChange: function (e) { setEditBox(Object.assign({}, editBox, { text: e.target.value })); } }),
          h('div', null,
            h(Btn, { onClick: function () { act(editBox.isNew ? 'rule.add' : 'rule.update', { id: editBox.id, title: editBox.title, text: editBox.text, enabled: editBox.enabled }); } }, '保存'),
            h(Btn, { onClick: function () { setEditBox(null); } }, '取消'))) : null,
        rules.length === 0 && !editBox ? h(Empty, { title: '还没有规则', hint: '点「＋ 新增规则」写第一条——会真实注入 DSH。' }) : null,
        rules.map(function (r, i) {
          return h('details', { key: (r.id || 'rule') + '-' + i, className: 'scm-rule' },
            h('summary', null,
              h('span', { className: 'scm-rule-title' }, r.title || r.id || '未命名规则'),
              h('span', { className: 'scm-tag' + (r.enabled ? '' : ' off') }, r.enabled ? '启用' : '停用'),
              h('span', { className: 'scm-rule-meta' }, fmtBytes(r.bytes)),
              r.id ? h('span', { className: 'scm-rule-meta' }, '#' + r.id) : null),
            h('pre', { className: 'scm-rule-text' }, r.text || r.preview || '（无正文）'),
            h('div', { style: { marginTop: '8px' } },
              r.id ? h(Btn, { onClick: function () { act('rule.toggle', { id: r.id, enabled: r.enabled === false }); } }, r.enabled === false ? '启用' : '停用') : null,
              r.id ? h(Btn, { onClick: function () { editRule(r); } }, '编辑') : null,
              r.id ? h(Btn, { kind: 'danger', onClick: function () { act('rule.remove', { id: r.id }); } }, '删除') : null));
        }),
        (data.profiles || []).length ? h('section', { className: 'scm-section' },
          h('div', { className: 'scm-section-head' }, h('h3', { className: 'scm-section-title' }, '各 profile 规则计数')),
          h('div', { className: 'scm-card-tags' }, data.profiles.map(function (pr) {
            return h(Tag, { key: pr.profile }, pr.profile + ' · ' + ((pr.counts && pr.counts.rules) || 0) + ' 条');
          }))) : null);
    }

    /* ------------------------------------------------------------------ 发现（市场） */
    function DiscoverPane(p) {
      var qs = useState(''); var q = qs[0], setQ = qs[1];
      var ks = useState(''); var kind = ks[0], setKind = ks[1];
      var ons = useState(true); var online = ons[0], setOnline = ons[1];
      var rs = useState(null); var res = rs[0], setRes = rs[1];
      var bs = useState(false); var busy = bs[0], setBusy = bs[1];
      var es = useState(''); var err = es[0], setErr = es[1];
      var ps = useState(null); var plan = ps[0], setPlan = ps[1];
      var vs = useState({}); var vars = vs[0], setVars = vs[1];
      var pbs = useState(false); var planBusy = pbs[0], setPlanBusy = pbs[1];

      function search(qq) {
        var text = qq == null ? q : qq;
        setBusy(true); setErr('');
        getJson(PREFIX + '/market?q=' + encodeURIComponent(text) + '&kind=' + encodeURIComponent(kind) + '&online=' + (online ? '1' : '0'))
          .then(function (j) { setRes(j); })
          .catch(function (e) { setErr(String((e && e.message) || e)); setRes(null); })
          .then(function () { setBusy(false); });
      }
      useEffect(function () { search(''); }, []);

      function envOf(planObj, vv) {
        var missing = (planObj && planObj.plan && planObj.plan.missing) || [];
        var out = [];
        missing.forEach(function (m) {
          if (m && m.type === 'env' && vv && vv[m.name]) out.push(m.name + '=' + vv[m.name]);
        });
        return out;
      }
      function openPlan(k, id, keepVars) {
        var vv = keepVars ? vars : {};
        if (!keepVars) setVars(vv);
        var env = keepVars ? envOf(plan, vv) : [];
        setPlanBusy(true);
        postJson('/market/plan', { kind: k, id: id, profile: 'desktop', vars: vv, env: env })
          .then(function (j) { setPlan({ ok: j.ok === true, kind: k, id: id, plan: j.plan || null, entry: j.entry || null, error: j.error || (j.plan && j.plan.error) || '' }); })
          .catch(function (e) {
            var d = e && e.data;
            setPlan({ ok: false, kind: k, id: id, plan: d && d.plan ? d.plan : null, entry: d && d.entry ? d.entry : null, error: String((e && e.message) || e) });
          })
          .then(function () { setPlanBusy(false); });
      }
      function doInstall() {
        if (!plan) return;
        setPlanBusy(true);
        postJson('/market/do', { action: 'install', kind: plan.kind, id: plan.id, profile: 'desktop', vars: vars, env: envOf(plan, vars) })
          .then(function (j) {
            if (p.toast) p.toast('ok', '已安装：' + ((plan.plan && plan.plan.title) || plan.id));
            setPlan(null);
            if (p.onInstalled) p.onInstalled();
            search(q);
          })
          .catch(function (e) { if (p.toast) p.toast('bad', '安装失败：' + String((e && e.message) || e)); })
          .then(function () { setPlanBusy(false); });
      }
      function installedHere(k, id) {
        var list = (res && res.installed && res.installed.items) || (p.data && p.data.installed) || [];
        return list.some(function (it) { return it && it.kind === k && it.id === id; });
      }
      var items = (res && res.search && res.search.items) || [];
      var planObj = plan ? plan.plan : null;
      var missing = (planObj && planObj.missing) || [];
      var canInstall = !!(plan && plan.ok === true && planObj && planObj.ok !== false && missing.length === 0);

      return h('div', null,
        h('div', { className: 'scm-toolbar' },
          h('div', { className: 'scm-search' },
            h('span', { className: 'scm-search-ico', 'aria-hidden': 'true' }, '🔍'),
            h('input', { type: 'search', value: q, placeholder: '在市场里搜索技能 / MCP（英文或中文）…', onChange: function (e) { setQ(e.target.value); }, onKeyDown: function (e) { if (e.key === 'Enter') search(); }, 'aria-label': '搜索市场' })),
          h('div', { className: 'scm-seg', role: 'group', 'aria-label': '类型' }, [['', '全部'], ['skill', '技能'], ['mcp', 'MCP']].map(function (pair) {
            return h('button', { key: pair[0] || 'all', type: 'button', className: kind === pair[0] ? 'on' : '', onClick: function () { setKind(pair[0]); } }, pair[1]);
          })),
          h('label', { className: 'scm-check' }, h('input', { type: 'checkbox', checked: online, onChange: function (e) { setOnline(!!e.target.checked); } }), '在线搜索'),
          h(Btn, { kind: 'primary', disabled: busy, onClick: function () { search(); } }, busy ? '搜索中…' : '搜索'),
          h(Btn, { onClick: function () { if (p.onInstalled) p.onInstalled(); } }, '刷新已装')),
        err ? h('div', { className: 'scm-banner' }, '搜索失败：' + err) : null,
        !res && !busy ? h(Empty, { title: '搜索技能或 MCP', hint: '输入关键词后回车，或直接点「搜索」查看内置市场。' }) : null,
        busy && !res ? h(Empty, { title: '搜索中…', hint: '正在查询市场源，请稍候。' }) : null,
        res ? (items.length === 0 ? h(Empty, { title: '没有找到结果', hint: '换个关键词，或打开「在线搜索」。' }) : h('div', { className: 'scm-section' },
          h('div', { className: 'scm-section-head' }, h('h3', { className: 'scm-section-title' }, '市场结果'), h('span', { className: 'scm-section-note' }, '共 ' + items.length + ' 条')),
          h('div', { className: 'scm-grid' }, items.map(function (it) {
            var already = installedHere(it.kind, it.id);
            return h('article', { key: (it.kind || 'k') + ':' + it.id, className: 'scm-card' },
              h('div', { className: 'scm-card-top' },
                h('span', { className: 'scm-icontile', 'aria-hidden': 'true' }, it.kind === 'skill' ? '🧩' : '🔌'),
                h('div', { className: 'scm-card-id' },
                  h('div', { className: 'scm-card-name', title: it.title || it.id }, it.title || it.id),
                  h('div', { className: 'scm-card-sub' }, (it.kind === 'skill' ? '技能' : 'MCP') + ' · ' + (it.id || '') + (it.version ? ' · v' + it.version : '')))),
              h('p', { className: 'scm-card-desc' }, it.description || '（无描述）'),
              h('div', { className: 'scm-card-tags' },
                it.source ? h(Tag, null, String(it.source)) : null,
                it.installable === false ? h(Tag, { tone: 'off' }, '不可一键安装') : null,
                already ? h(Tag, { tone: 'builtin' }, '已安装') : null),
              h('div', { className: 'scm-card-foot' },
                h(Btn, { kind: 'primary', disabled: planBusy || it.installable === false, title: it.blockReason || undefined, onClick: function () { openPlan(it.kind, it.id, false); } }, already ? '重新安装' : '安装')));
          })))) : null,
        h(Modal, { open: !!plan, title: plan ? ('安装 ' + ((planObj && (planObj.title || planObj.id)) || plan.id)) : '', onClose: function () { setPlan(null); },
          footer: [
            h(Btn, { key: 'c', onClick: function () { setPlan(null); } }, '取消'),
            h(Btn, { key: 'r', disabled: planBusy || !plan, onClick: function () { if (plan) openPlan(plan.kind, plan.id, true); } }, '重新预览'),
            h(Btn, { key: 'i', kind: 'primary', disabled: planBusy || !canInstall, onClick: doInstall }, planBusy ? '处理中…' : '确认安装')
          ] },
          plan ? h('div', null,
            plan.error ? h('div', { className: 'scm-banner' }, String(plan.error)) : null,
            planObj ? h('dl', { className: 'scm-kv' },
              h('dt', null, '条目'), h('dd', null, (planObj.title || plan.id) + (planObj.version ? ' @ ' + planObj.version : '')),
              h('dt', null, '来源'), h('dd', null, planObj.source || '—'),
              h('dt', null, 'profile'), h('dd', null, planObj.profile || 'desktop'),
              h('dt', null, '状态'), h('dd', null, planObj.ok === false ? ('阻塞：' + (planObj.error || planObj.blockReason || '不可安装')) : (canInstall ? '可以安装' : '待补齐必填项'))) : null,
            missing.length ? h('div', null,
              h('div', { style: { marginTop: '12px', fontWeight: 650 } }, '还缺必填项'),
              missing.map(function (m, i) {
                var label = (m.name || ('参数 ' + (i + 1))) + (m.prompt ? ' — ' + m.prompt : '') + (m.type === 'env' ? '（环境变量）' : '');
                return h('div', { key: 'm' + i, className: 'scm-field' },
                  h('label', null, label),
                  h('input', { type: 'text', value: vars[m.name] || '', placeholder: m.name || '', onChange: function (e) { var nx = Object.assign({}, vars); nx[m.name] = e.target.value; setVars(nx); } }));
              })) : null,
            planObj && planObj.preview ? h('div', null,
              h('div', { style: { marginTop: '12px', fontWeight: 650 } }, '将写入的内容（预览）'),
              h('pre', { className: 'scm-pre' }, planObj.preview)) : null,
            planObj && planObj.warnings && planObj.warnings.length ? h('div', { className: 'scm-banner', style: { marginTop: '10px' } }, planObj.warnings.join('；')) : null
          ) : h('div', null, '没有拿到安装计划。'))
        );
    }

    /* ------------------------------------------------------------------ 详情弹窗 */
    function DetailModal(p) {
      var d = p.detail;
      if (!d) return null;
      var it = d.item, kind = d.kind;
      var name = kind === 'skill' ? it.name : (it.serverName || it.id || '');
      var rows = [
        ['名称', name],
        ['类型', kind === 'skill' ? '技能（Skill）' : 'MCP 服务器'],
        ['来源', (it.origin === 'builtin' ? '内置' : '第三方') + ' · ' + (it.source || it.owner || '—')],
        ['分类', it.category || '—'],
        ['描述', it.description || '—'],
      ];
      if (kind === 'skill') {
        rows.push(['路径', it.path || '—']);
        rows.push(['大小', fmtBytes(it.bytes)]);
        rows.push(['owner', it.owner || '—']);
        rows.push(['profile', (it.profiles && it.profiles.length ? it.profiles.join(', ') : it.profile) || '—']);
        if (it.sha8) rows.push(['sha8', it.sha8]);
      } else {
        rows.push(['传输', it.transport || 'stdio']);
        rows.push(['命令', it.command || '—']);
        if (it.args && it.args.length) rows.push(['参数', it.args.join(' ')]);
        if (it.env && it.env.length) rows.push(['环境变量', it.env.join(', ')]);
        rows.push(['状态', it.disabled ? '已停用' : '启用']);
        rows.push(['id', it.id || '—']);
        if (it.line) rows.push(['patch 行', String(it.line)]);
        rows.push(['profile', (it.profiles && it.profiles.length ? it.profiles.join(', ') : it.profile) || '—']);
      }
      var key = installedKey(p.state, kind, it);
      return h(Modal, { open: true, title: name || '详情', onClose: p.onClose,
        footer: [
          h(Btn, { key: 'c', onClick: p.onClose }, '关闭'),
          kind === 'skill' && it.source === 'user-dsh' && it.path ? h(Btn, { key: 'e', onClick: function () { p.onClose(); p.onEdit(it); } }, '编辑') : null,
          kind === 'skill' && it.source === 'user-dsh' && it.path ? h(Btn, { key: 'r', onClick: function () { p.onClose(); p.onRename(it); } }, '重命名') : null,
          kind === 'skill' && it.source === 'user-dsh' && it.path ? h(Btn, { key: 'x', kind: 'danger', onClick: function () { p.onClose(); p.onDelete(it); } }, '删除') : null,
          key ? h(Btn, { key: 'u', kind: 'danger', onClick: function () { p.onClose(); p.onUninstall(kind, it, key); } }, '卸载') : null
        ] },
        h('dl', { className: 'scm-kv' }, rows.map(function (r, i) {
          return h('div', { key: 'r' + i, style: { display: 'contents' } }, h('dt', null, r[0]), h('dd', null, String(r[1] == null ? '—' : r[1])));
        })));
    }

    /* ------------------------------------------------------------------ App */
    function App() {
      var ds = useState(null); var data = ds[0], setData = ds[1];
      var es = useState(''); var err = es[0], setErr = es[1];
      var bs = useState(false); var busy = bs[0], setBusy = bs[1];
      var ts = useState('skills'); var tab = ts[0], setTab = ts[1];
      var dets = useState(null); var detail = dets[0], setDetail = dets[1];
      var cfs = useState(null); var confirmBox = cfs[0], setConfirmBox = cfs[1];
      var tts = useState([]); var toasts = tts[0], setToasts = tts[1];
      var sbs = useState(null); var skillBox = sbs[0], setSkillBox = sbs[1];
      var ibs = useState(null); var importBox = ibs[0], setImportBox = ibs[1];
      var bks = useState(null); var backupBox = bks[0], setBackupBox = bks[1];
      var mvs = useState(null); var modelBox = mvs[0], setModelBox = mvs[1];
      var cbs = useState(null); var conflictBox = cbs[0], setConflictBox = cbs[1];
      var dfs = useState(null); var driftBox = dfs[0], setDriftBox = dfs[1];
      var evs = useState(null); var eventsBox = evs[0], setEventsBox = evs[1];
      var cst = useState(null); var costBox = cst[0], setCostBox = cst[1];
      var prb = useState(null); var pruneBox = prb[0], setPruneBox = prb[1];
      var tls = useState(null); var toolsBox = tls[0], setToolsBox = tls[1];
      var fls = useState(null); var filterBox = fls[0], setFilterBox = fls[1];

      function toast(tone, text) {
        var id = String(Date.now()) + '-' + String(Math.random());
        setToasts(function (xs) { return xs.concat([{ id: id, tone: tone, text: text }]); });
        try {
          setTimeout(function () { setToasts(function (xs) { return xs.filter(function (x) { return x.id !== id; }); }); }, 3200);
        } catch (e) { void e; }
      }
      function load(opts) {
        var silent = opts && opts.silent;
        if (!silent) setBusy(true);
        getJson(PREFIX + '/state')
          .then(function (j) {
            if (j && j.ok !== false) { setData(j); setErr(''); }
            else if (!silent) setErr(String((j && j.error) || '接口返回 ok:false'));
          })
          .catch(function (e) { if (!silent) setErr(String((e && e.message) || e)); })
          .then(function () { if (!silent) setBusy(false); });
      }
      useEffect(function () {
        load();
        var timer = setInterval(function () {
          try { if (typeof document !== 'undefined' && document.hidden) return; } catch (e) { void e; }
          load({ silent: true });
        }, 15000);
        function onFocus() { load({ silent: true }); }
        try { if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('focus', onFocus); } catch (e) { void e; }
        return function () {
          try { clearInterval(timer); } catch (e) { void e; }
          try { if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('focus', onFocus); } catch (e) { void e; }
        };
      }, []);

      function askUninstall(kind, it, key) {
        var name = kind === 'skill' ? it.name : (it.serverName || it.id);
        setConfirmBox({ key: key, name: name, kind: kind });
      }
      function doUninstall() {
        if (!confirmBox) return;
        var cb = confirmBox;
        setConfirmBox(null);
        if (cb.action === 'skill-delete') {
          postJson('/action', { op: 'skill.delete', path: cb.path })
            .then(function () { toast('ok', '已删除 ' + cb.name); load(); })
            .catch(function (e) { toast('bad', '删除失败：' + String((e && e.message) || e)); });
          return;
        }
        postJson('/market/do', { action: 'uninstall', key: cb.key })
          .then(function () { toast('ok', '已卸载 ' + cb.name); load(); })
          .catch(function (e) { toast('bad', '卸载失败：' + String((e && e.message) || e)); });
      }
      function doToggle(kind, it) {
        if (!it) return;
        if (kind === 'skill') {
          if (!it.path) return;
          var want = !it.disabled;
          postJson('/action', { op: 'skill.toggle', path: it.path, disabled: want })
            .then(function () { toast('ok', (want ? '已停用 ' : '已启用 ') + it.name); load(); })
            .catch(function (e) { toast('bad', '失败：' + String((e && e.message) || e)); });
        } else if (kind === 'mcp') {
          if (!it.serverName || !it.id || String(it.id).indexOf('pstack-triad-mcp-') !== 0) return;
          var wantM = !it.disabled;
          postJson('/action', { op: 'mcp.toggle', serverName: it.serverName, disabled: wantM })
            .then(function () { toast('ok', (wantM ? '已停用 ' : '已启用 ') + it.serverName); load(); })
            .catch(function (e) { toast('bad', '失败：' + String((e && e.message) || e)); });
        }
      }
      function doReconnect(it) {
        if (!it || !it.serverName || !it.id || String(it.id).indexOf('pstack-triad-mcp-') !== 0) return;
        postJson('/action', { op: 'mcp.reconnect', serverName: it.serverName })
          .then(function () { toast('ok', '已重连 ' + it.serverName); load(); })
          .catch(function (e) { toast('bad', '重连失败：' + String((e && e.message) || e)); });
      }
      function openCost() {
        getJson(PREFIX + '/audit')
          .then(function (j) { setCostBox(j); })
          .catch(function (e) { toast('bad', '审计失败：' + String((e && e.message) || e)); });
      }
      function openEvents() {
        getJson(PREFIX + '/events?limit=30')
          .then(function (j) { setEventsBox(j.events || []); })
          .catch(function (e) { toast('bad', '读取事件失败：' + String((e && e.message) || e)); });
      }
      function openDrift(snapshot) {
        getJson(PREFIX + '/drift' + (snapshot ? '?snapshot=1' : ''))
          .then(function (j) { setDriftBox(j); })
          .catch(function (e) { toast('bad', '漂移检查失败：' + String((e && e.message) || e)); });
      }
      function openConflicts() {
        setConflictBox({ conflicts: (data && data.conflicts) || [], errors: (data && data.errors) || [] });
      }
      function openModelView() {
        setModelBox(modelView(mergeSkills((data && data.skills) || [])));
      }
      function openBackups() {
        getJson(PREFIX + '/backups')
          .then(function (j) { setBackupBox(j); })
          .catch(function (e) { toast('bad', '读取备份失败：' + String((e && e.message) || e)); });
      }
      function openPrune() {
        getJson(PREFIX + '/prune?keep=10')
          .then(function (j) { setPruneBox(j); })
          .catch(function (e) { toast('bad', '读取清理规划失败：' + String((e && e.message) || e)); });
      }
      function doPrune() {
        var keep = pruneBox && pruneBox.keep || 10;
        postJson('/action', { op: 'backup.prune', keep: keep, confirm: true })
          .then(function (j) { toast('ok', '已清理 ' + ((j && j.deleted || []).length) + ' 个旧备份，释放 ' + fmtBytes((j && j.bytesFreed) || 0)); setPruneBox(null); setBackupBox(null); })
          .catch(function (e) { toast('bad', '清理失败：' + String((e && e.message) || e)); });
      }
      function doRestoreBackup(f) {
        postJson('/action', { op: 'backup.restore', file: f.name, confirm: true })
          .then(function () { toast('ok', '已还原 ' + f.name); setBackupBox(null); load(); })
          .catch(function (e) { toast('bad', '还原失败：' + String((e && e.message) || e)); });
      }
      function openFilter() {
        Promise.all([getJson(PREFIX + '/mcp/tools'), getJson(PREFIX + '/mcp/filter/rules')])
          .then(function (both) {
            var tools = both[0].servers || {};
            var saved = both[1].rules || {};
            var rows = Object.keys(tools).map(function (sn) {
              var rule = saved[sn] || { mode: 'off', tools: [] };
              return { server: sn, tools: (tools[sn] || []).map(function (t) { return t.name; }), mode: rule.mode, picked: rule.tools || [] };
            });
            setFilterBox({ rows: rows });
          })
          .catch(function (e) { toast('bad', '读取失败：' + String((e && e.message) || e)); });
      }
      function openFilterDiagnose() {
        getJson(PREFIX + '/mcp/filter/diagnose')
          .then(function (j) {
            var hk = j.preExecHook || {};
            var msg = '过滤钩子: ' + (hk.ready ? '✅ 已注册（tools/pre-execute）' : ('❌ 未就绪' + (hk.error ? ' - ' + hk.error : '（重启插件后生效）'))) + '\n' +
              '已存规则数: ' + j.savedRuleCount + '\n' +
              '启用中的服务器: ' + ((j.activeServers || []).join(', ') || '无') + '\n\n' + (j.note || '');
            toast(j.shadowReady ? 'ok' : 'bad', msg);
          })
          .catch(function (e) { toast('bad', '诊断失败：' + String((e && e.message) || e)); });
      }
      function saveFilter() {
        if (!filterBox) return;
        var rules = {};
        (filterBox.rows || []).forEach(function (r) { rules[r.server] = { mode: r.mode, tools: r.picked }; });
        postJson('/mcp/filter/rules/save', { rules: rules })
          .then(function () { setFilterBox(null); toast('ok', '过滤规则已保存'); })
          .catch(function (e) { toast('bad', '保存失败：' + String((e && e.message) || e)); });
      }
      function openMcpTools() {
        getJson(PREFIX + '/mcp/tools')
          .then(function (j) { setToolsBox(j); })
          .catch(function (e) { toast('bad', '读取工具注册表失败：' + String((e && e.message) || e)); });
      }
      function openMcpImport() {
        getJson(PREFIX + '/import/mcp')
          .then(function (j) { setImportBox(j); })
          .catch(function (e) { toast('bad', '读取失败：' + String((e && e.message) || e)); });
      }
      function doImportMcp(sv) {
        postJson('/action', { op: 'mcp.add', serverName: sv.serverName, transport: sv.transport || 'stdio', command: sv.command, args: sv.args || [], env: sv.env || [] })
          .then(function () { toast('ok', '已导入 ' + sv.serverName); load(); })
          .catch(function (e) { toast('bad', '导入失败：' + String((e && e.message) || e)); });
      }
      function openNewSkill() { setSkillBox({ mode: 'new', name: '', description: '', body: '' }); }
      function openEditSkill(it) {
        if (!it || !it.path) return;
        getJson(PREFIX + '/skill/read?path=' + encodeURIComponent(it.path))
          .then(function (j) { setSkillBox({ mode: 'edit', path: it.path, name: it.name, content: j.content || '' }); })
          .catch(function (e) { toast('bad', '读取失败：' + String((e && e.message) || e)); });
      }
      function openRenameSkill(it) {
        if (!it || !it.path) return;
        setSkillBox({ mode: 'rename', path: it.path, name: it.name, newName: it.name });
      }
      function saveSkillBox() {
        if (!skillBox) return;
        var b = skillBox;
        if (b.mode === 'new') {
          postJson('/action', { op: 'skill.create', name: b.name, description: b.description, body: b.body })
            .then(function () { setSkillBox(null); toast('ok', '已创建 ' + b.name); load(); })
            .catch(function (e) { toast('bad', '失败：' + String((e && e.message) || e)); });
        } else if (b.mode === 'rename') {
          postJson('/action', { op: 'skill.rename', path: b.path, newName: b.newName })
            .then(function () { setSkillBox(null); toast('ok', '已重命名 ' + b.newName); load(); })
            .catch(function (e) { toast('bad', '失败：' + String((e && e.message) || e)); });
        } else {
          postJson('/action', { op: 'skill.update', path: b.path, content: b.content })
            .then(function () { setSkillBox(null); toast('ok', '已保存 ' + b.name); load(); })
            .catch(function (e) { toast('bad', '失败：' + String((e && e.message) || e)); });
        }
      }
      function askDeleteSkill(it) {
        if (!it || !it.path) return;
        setConfirmBox({ action: 'skill-delete', name: it.name, path: it.path });
      }
      function openDetail(kind, it) { setDetail({ kind: kind, item: it }); }

      var skills = mergeSkills((data && data.skills) || []);
      var mcps = mergeMcp((data && data.mcp) || []);
      var rulesCount = (data && data.rules && data.rules.items) ? data.rules.items.length : 0;
      var tabs = [
        { id: 'skills', label: '技能', count: skills.length },
        { id: 'mcp', label: 'MCP', count: mcps.length },
        { id: 'rules', label: '规则', count: rulesCount },
        { id: 'discover', label: '发现', count: null },
      ];
      var body = null;
      if (!data) body = busy ? h(Empty, { title: '正在扫描…', hint: '读取技能 / MCP / 规则清单' }) : h(Empty, { title: '没有数据', hint: err || '点右上角「刷新」重试' });
      else if (tab === 'skills') body = h(SkillsPane, { data: data, onDetail: openDetail, onUninstall: askUninstall, onToggle: doToggle, onNew: openNewSkill, onModelView: openModelView });
      else if (tab === 'mcp') body = h(McpPane, { data: data, onDetail: openDetail, onUninstall: askUninstall, onToggle: doToggle, onImport: openMcpImport, onTools: openMcpTools, onReconnect: doReconnect, onFilter: openFilter });
      else if (tab === 'rules') body = h(RulesPane, { data: data, onChanged: load });
      else body = h(DiscoverPane, { data: data, onInstalled: load, toast: toast });

      return h('div', { className: 'scm-root' },
        h('div', { className: 'scm-head' },
          h('div', { className: 'scm-brand-icon', 'aria-hidden': 'true' }, '🧩'),
          h('div', { className: 'scm-brand' },
            h('h2', { className: 'scm-title' }, '技能 MCP 管理'),
            h('div', { className: 'scm-sub' }, 'Skills · MCP · Rules — DSH 扩展统一管理器')),
          h('div', { className: 'scm-head-actions' },
            data && data.scopes ? h('span', { className: 'scm-stat' }, '层级 全' + data.scopes.skills.global + '/项' + data.scopes.skills.project + '/会' + data.scopes.skills.session) : null,
            data ? h('span', { className: 'scm-stat' }, '技能 ' + skills.length) : null,
            data ? h('span', { className: 'scm-stat' }, 'MCP ' + mcps.length) : null,
            data && data.version ? h('span', { className: 'scm-stat' }, 'v' + data.version) : null,
            data ? h(Btn, { onClick: openConflicts }, '冲突 ' + ((data.conflicts || []).length)) : null,
            h(Btn, { onClick: function () { openDrift(false); } }, '漂移'),
            h(Btn, { onClick: openCost }, '成本'),
            h(Btn, { onClick: openEvents }, '注入证据'),
            h(Btn, { onClick: openBackups }, '备份'),
            h(Btn, { onClick: load, disabled: busy }, busy ? '扫描中…' : '刷新'))),
        h('div', { className: 'scm-tabs', role: 'tablist' }, tabs.map(function (t) {
          return h('button', { key: t.id, type: 'button', role: 'tab', 'aria-selected': tab === t.id, className: 'scm-tab' + (tab === t.id ? ' on' : ''), onClick: function () { setTab(t.id); } },
            t.label,
            t.count != null ? h('span', { className: 'scm-tab-count' }, String(t.count)) : null);
        })),
        h('div', { className: 'scm-main' },
          err ? h('div', { className: 'scm-banner' }, '加载失败：' + err) : null,
          body),
        detail ? h(DetailModal, { detail: detail, state: data, onClose: function () { setDetail(null); }, onUninstall: askUninstall, onEdit: openEditSkill, onDelete: askDeleteSkill, onRename: openRenameSkill }) : null,
        skillBox ? h(Modal, { open: true, title: skillBox.mode === 'new' ? '新建技能' : (skillBox.mode === 'rename' ? ('重命名 ' + (skillBox.name || '')) : ('编辑 ' + (skillBox.name || ''))), onClose: function () { setSkillBox(null); },
          footer: [
            h(Btn, { key: 'c', onClick: function () { setSkillBox(null); } }, '取消'),
            h(Btn, { key: 's', onClick: saveSkillBox }, '保存')
          ] },
          skillBox.mode === 'new'
            ? h('div', null,
                h('input', { type: 'text', placeholder: '技能名（字母数字 . _ -）', value: skillBox.name, onChange: function (e) { setSkillBox(Object.assign({}, skillBox, { name: e.target.value })); }, style: { width: '100%', marginBottom: '8px' } }),
                h('input', { type: 'text', placeholder: '描述', value: skillBox.description, onChange: function (e) { setSkillBox(Object.assign({}, skillBox, { description: e.target.value })); }, style: { width: '100%', marginBottom: '8px' } }),
                h('textarea', { rows: 8, placeholder: '正文（Markdown）', value: skillBox.body, onChange: function (e) { setSkillBox(Object.assign({}, skillBox, { body: e.target.value })); }, style: { width: '100%' } }))
            : (skillBox.mode === 'rename'
              ? h('div', null, h('input', { type: 'text', placeholder: '新名字（字母数字 . _ -）', value: skillBox.newName, onChange: function (e) { setSkillBox(Object.assign({}, skillBox, { newName: e.target.value })); }, style: { width: '100%' } }))
              : h('textarea', { rows: 18, value: skillBox.content, onChange: function (e) { setSkillBox(Object.assign({}, skillBox, { content: e.target.value })); }, style: { width: '100%' } }))
        ) : null,
        importBox ? h(Modal, { open: true, title: '导入其他 Agent 的 MCP', onClose: function () { setImportBox(null); },
          footer: [h(Btn, { key: 'c', onClick: function () { setImportBox(null); } }, '关闭')] },
          h('div', null,
            (importBox.sources || []).length === 0 ? h('div', null, '没找到其他 Agent 的 MCP 配置文件。') : null,
            (importBox.sources || []).map(function (src, i) {
              return h('div', { key: src.id + i, style: { marginBottom: '10px' } },
                h('div', null, h('b', null, src.label + ' · ' + src.scope)),
                h('div', { className: 'scm-note' }, src.file),
                src.error ? h('div', null, '解析失败：' + src.error) : null,
                (src.servers || []).map(function (sv, j) {
                  return h('div', { key: sv.serverName + j, style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '4px 0' } },
                    h('span', { style: { flex: '1 1 auto' } }, sv.serverName + ' — ' + sv.command + (sv.args && sv.args.length ? ' ' + sv.args.join(' ') : '')),
                    h(Btn, { onClick: function () { doImportMcp(sv); } }, '导入'));
                }),
                (src.skipped || []).map(function (sk, j) {
                  return h('div', { key: 'sk' + j, className: 'scm-note' }, '跳过：' + sk.name + '（' + sk.reason + '）');
                }));
            }))) : null,
        pruneBox ? h(Modal, { open: true, title: '清理旧备份（只删自家 .bak-pstack-triad*）', onClose: function () { setPruneBox(null); },
          footer: [
            h(Btn, { key: 'p', kind: 'danger', onClick: doPrune }, '确认删除 ' + ((pruneBox.totalDrop || 0)) + ' 个'),
            h(Btn, { key: 'c', onClick: function () { setPruneBox(null); } }, '取消')
          ] },
          h('div', null,
            h('div', null, '备份总数：' + (pruneBox.total || 0) + ' · 保留最近 ' + (pruneBox.keep || 10) + ' 个 · 可删 ' + (pruneBox.totalDrop || 0) + ' 个 · 预计释放 ' + fmtBytes(pruneBox.totalBytesFreed || 0)),
            (pruneBox.plan || []).length ? h('div', { className: 'scm-pre' }, (pruneBox.plan || []).map(function (p) { return p.profile + '：保留 ' + p.keep.length + ' / 删 ' + p.drop.length; }).join('\n')) : null,
            h('div', { className: 'scm-note', style: { marginTop: '8px' } }, '只清理本插件生成的备份，别人的 .bak 一律不碰；删前请确认不再需要回滚到旧版本。'))) : null,
        backupBox ? h(Modal, { open: true, title: '备份（可还原）', onClose: function () { setBackupBox(null); },
          footer: [h(Btn, { key: 'p', onClick: openPrune }, '清理旧备份'), h(Btn, { key: 'c', onClick: function () { setBackupBox(null); } }, '关闭')] },
          h('div', null,
            (backupBox.files || []).length === 0 ? h('div', null, '没有可还原的备份。') : (backupBox.files || []).map(function (f, i) {
              return h('div', { key: f.name + i, style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '4px 0' } },
                h('span', { style: { flex: '1 1 auto' } }, f.name + '（' + f.target + '，' + f.mtime + '）'),
                h(Btn, { onClick: function () { doRestoreBackup(f); } }, '还原'));
            }))
        ) : null,
        modelBox ? h(Modal, { open: true, title: '模型视角 · 技能', onClose: function () { setModelBox(null); },
          footer: [h(Btn, { key: 'c', onClick: function () { setModelBox(null); } }, '关闭')] },
          h('div', null,
            h('div', null, '模型可见（' + modelBox.visible.length + '）'),
            h('div', { className: 'scm-pre' }, modelBox.visible.join(', ') || '（无）'),
            h('div', null, '已停用（' + modelBox.hidden.length + '）'),
            h('div', { className: 'scm-pre' }, modelBox.hidden.join(', ') || '（无）'))) : null,
        costBox ? h(Modal, { open: true, title: '上下文成本审计', onClose: function () { setCostBox(null); },
          footer: [h(Btn, { key: 'c', onClick: function () { setCostBox(null); } }, '关闭')] },
          h('div', null,
            h('div', null, '常驻合计 ≈ ' + (costBox.resident && costBox.resident.totalTokens || 0) + ' tokens（规则段 + 技能目录 + 宿主内置，估算）'),
            costBox.resident && costBox.resident.ruleSection ? h('div', null, '规则段：' + (costBox.resident.ruleSection.bytes || 0) + 'B / ' + (costBox.resident.ruleSection.tokens || 0) + ' tokens') : null,
            costBox.resident && costBox.resident.skillCatalog ? h('div', null, '技能目录：' + costBox.resident.skillCatalog.count + ' 条 / ' + costBox.resident.skillCatalog.tokens + ' tokens') : null,
            costBox.resident && costBox.resident.hostBundle ? h('div', null, '宿主内置 skill：' + costBox.resident.hostBundle.count + ' 个 / ' + costBox.resident.hostBundle.tokens + ' tokens') : null,
            costBox.onDemand && costBox.onDemand.skillBodies ? h('div', null, '按需 SKILL.md 正文：' + costBox.onDemand.skillBodies.count + ' 个 / ' + costBox.onDemand.skillBodies.tokens + ' tokens（调用时才进上下文）') : null,
            costBox.mcp ? h('div', null, 'MCP：' + costBox.mcp.servers + ' 台（工具 schema 成本静态不可测，未计入）') : null,
            (costBox.hotspots || []).length ? h('div', null, '热点 top5：', h('div', { className: 'scm-pre' }, costBox.hotspots.slice(0,5).map(function (h2) { return (h2.name || h2.id || '?') + ' · ' + (h2.tokens || 0) + ' tokens'; }).join('\n'))) : null,
            (costBox.findings || []).length ? h('div', null, '提示：', h('div', { className: 'scm-pre' }, costBox.findings.slice(0,8).map(function (f) { return typeof f === 'string' ? f : (f.text || f.message || JSON.stringify(f)); }).join('\n'))) : null,
            h('div', { className: 'scm-note', style: { marginTop: '8px' } }, costBox.caveat || '')
          )) : null,
        eventsBox !== null ? h(Modal, { open: true, title: '注入证据（插件实际执行记录）', onClose: function () { setEventsBox(null); },
          footer: [h(Btn, { key: 'c', onClick: function () { setEventsBox(null); } }, '关闭')] },
          h('div', null,
            eventsBox.length === 0 ? h('div', null, '暂无事件记录（events.jsonl 为空或插件尚未执行 apply）。') : null,
            eventsBox.map(function (e, i) {
              var label = e.kind === 'section' ? '✅ 已注入规则（order ' + e.order + ', ' + e.bytes + 'B, ' + e.rules + ' 条）'
                : (e.kind === 'idle' ? '⚪ 未注入：' + (e.reason || '无启用规则')
                : (e.kind === 'api-error' || e.kind === 'inject-error' || e.kind === 'section-error' ? '❌ ' + e.kind + '：' + (e.error || '') 
                : (e.kind || 'event')));
              return h('div', { key: i, style: { padding: '4px 0', borderBottom: '1px solid rgba(128,128,128,.15)' } }, label, h('div', { className: 'scm-note' }, e.at || ''));
            }))) : null,
        driftBox ? h(Modal, { open: true, title: '配置漂移（基线 vs 当前）', onClose: function () { setDriftBox(null); },
          footer: [
            h(Btn, { key: 's', onClick: function () { openDrift(true); } }, '重建基线'),
            h(Btn, { key: 'c', onClick: function () { setDriftBox(null); } }, '关闭')
          ] },
          !driftBox.hasBaseline
            ? h('div', null, driftBox.hint || '尚无基线。', h('div', null, '点「重建基线」把当前 profile 配置存为对照点，之后就能看出改了什么。'))
            : h('div', null,
                h('div', null, '基线时间：' + (driftBox.since || '—') + ' · 结论：' + (driftBox.verdict === 'clean' ? '✅ 无漂移' : '⚠️ 有漂移')),
                (driftBox.profileChanges || []).length ? h('div', { className: 'scm-pre' }, (driftBox.profileChanges || []).map(function (c) { return c.profile + ' · ' + c.kind + (c.bytes ? ' bytes ' + c.bytes.from + '→' + c.bytes.to : ''); }).join('\n')) : null,
                h('div', null, '技能：+ ' + (((driftBox.skills && driftBox.skills.added) || []).join(', ') || '无') + ' / - ' + (((driftBox.skills && driftBox.skills.removed) || []).join(', ') || '无')),
                h('div', null, 'MCP：+ ' + (((driftBox.mcp && driftBox.mcp.added) || []).join(', ') || '无') + ' / - ' + (((driftBox.mcp && driftBox.mcp.removed) || []).join(', ') || '无')))) : null,
        conflictBox ? h(Modal, { open: true, title: '冲突与扫描错误', onClose: function () { setConflictBox(null); },
          footer: [h(Btn, { key: 'c', onClick: function () { setConflictBox(null); } }, '关闭')] },
          h('div', null,
            (conflictBox.conflicts || []).length === 0 ? h('div', null, '没有冲突。') : h('div', { className: 'scm-pre' }, conflictSummary(conflictBox.conflicts).join('\n')),
            (conflictBox.errors || []).length ? h('div', null, '扫描错误：', h('div', { className: 'scm-pre' }, conflictBox.errors.join('\n'))) : null)) : null,
        toolsBox ? h(Modal, { open: true, title: 'MCP 工具清单（模型可见）', onClose: function () { setToolsBox(null); },
          footer: [h(Btn, { key: 'c', onClick: function () { setToolsBox(null); } }, '关闭')] },
          toolsBox.ok !== true
            ? h('div', null, '读取失败：' + (toolsBox.reason || toolsBox.error || '未知') + (toolsBox.detail ? ' — ' + toolsBox.detail : ''))
            : h('div', null,
                Object.keys(toolsBox.servers || {}).length === 0 ? h('div', null, '工具注册表里没有 mcp__* 工具。') : null,
                Object.keys(toolsBox.servers || {}).map(function (sn) {
                  var list = toolsBox.servers[sn] || [];
                  return h('div', { key: sn, style: { marginBottom: '10px' } },
                    h('div', null, h('b', null, sn), ' · ' + list.length + ' 个工具'),
                    h('div', { className: 'scm-pre' }, list.map(function (t) { return t.name; }).join('\n')));
                }))) : null,
        filterBox ? h(Modal, { open: true, title: 'MCP 工具过滤（保存到 filter.json）', onClose: function () { setFilterBox(null); },
          footer: [
            h(Btn, { key: 'd', onClick: openFilterDiagnose }, '查看生效诊断'),
            h(Btn, { key: 'c', onClick: function () { setFilterBox(null); } }, '取消'),
            h(Btn, { key: 's', onClick: saveFilter }, '保存')
          ] },
          h('div', null,
            h('div', { style: { padding: '8px', marginBottom: '10px', background: 'rgba(0,180,120,.12)', borderLeft: '3px solid #0a8' } }, '规则已通过 DSH 官方 tools/pre-execute 生效：命中 deny / 不在 allow 名单的 mcp__ 工具会在调用时被拦截（写入 filter.json 即时生效，无需重启）。边界：拦截的是"调用"，工具 schema 仍在上下文中，因此不会减少 token 占用。'),
            (filterBox.rows || []).length === 0 ? h('div', null, '当前没有可过滤的 MCP 服务器。') : null,
            (filterBox.rows || []).map(function (r, i) {
              return h('div', { key: r.server, style: { marginBottom: '12px' } },
                h('div', null, h('b', null, r.server)),
                h('div', null, ['off', 'allow', 'deny'].map(function (m) {
                  return h('button', { key: m, type: 'button', className: r.mode === m ? 'on' : '', onClick: function () {
                    var rows = filterBox.rows.slice(); rows[i] = Object.assign({}, rows[i], { mode: m }); setFilterBox(Object.assign({}, filterBox, { rows: rows }));
                  } }, m === 'off' ? '不过滤' : (m === 'allow' ? '仅允许勾选' : '屏蔽勾选'));
                })),
                r.mode !== 'off' ? h('div', null, (r.tools || []).map(function (tn) {
                  var checked = (r.picked || []).indexOf(tn) >= 0;
                  return h('label', { key: tn, style: { display: 'block', fontSize: '12px' } },
                    h('input', { type: 'checkbox', checked: checked, onChange: function () {
                      var picked = (r.picked || []).slice();
                      if (checked) picked = picked.filter(function (x) { return x !== tn; }); else picked.push(tn);
                      var rows = filterBox.rows.slice(); rows[i] = Object.assign({}, rows[i], { picked: picked }); setFilterBox(Object.assign({}, filterBox, { rows: rows }));
                    } }), ' ' + tn);
                })) : null);
            }))) : null,

        h(Modal, { open: !!confirmBox, title: confirmBox ? (confirmBox.action === 'skill-delete' ? ('删除 ' + confirmBox.name) : ('卸载 ' + confirmBox.name)) : '确认', onClose: function () { setConfirmBox(null); },
          footer: [
            h(Btn, { key: 'c', onClick: function () { setConfirmBox(null); } }, '取消'),
            h(Btn, { key: 'u', kind: 'danger', onClick: doUninstall }, confirmBox && confirmBox.action === 'skill-delete' ? '确认删除' : '确认卸载')
          ] },
          confirmBox ? (confirmBox.action === 'skill-delete'
            ? h('div', null, '将删除这个技能的 SKILL.md（先在同目录留一份 .bak 备份，可手动恢复）。', h('div', { className: 'scm-pre' }, confirmBox.name))
            : h('div', null, '将卸载这个' + (confirmBox.kind === 'skill' ? '技能' : ' MCP 服务器') + '。操作会写入当前 profile（保留备份），但不会删除其它 profile 的同名条目。', h('div', { className: 'scm-pre' }, confirmBox.key))) : null),
        h(Toasts, { items: toasts }));
    }

    /* ------------------------------------------------------------------ 挂载 */
    /* 左侧边栏入口图标（currentColor 随宿主主题） */
    function SidebarGlyph(props) {
      var size = (props && props.size) || 18;
      return h('svg', { width: size, height: size, viewBox: '0 0 18 18', fill: 'none', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', 'aria-hidden': 'true' },
        h('rect', { x: 2.4, y: 2.4, width: 5.6, height: 5.6, rx: 1.2 }),
        h('rect', { x: 10, y: 2.4, width: 5.6, height: 5.6, rx: 1.2 }),
        h('rect', { x: 2.4, y: 10, width: 5.6, height: 5.6, rx: 1.2 }),
        h('path', { d: 'M12.8 10.2v5.4M10.1 12.9h5.4' }));
    }

    function mountOnto(ctx) {
      try { ensureStyle(); } catch (e) { warn('style: ' + String((e && e.message) || e)); }
      /* 只保留左侧边栏入口：sidebar.panellist 图标 + main 面板（key 与 sidebar id 必须相同）。
       * 会话页签（conversation.view）与设置卡片（settings.section）已按用户要求移除。 */
      var PANEL_ID = 'pt-triad-view';
      var mounts = [
        ['sidebar.panellist', { name: 'sidebar.panellist', id: PANEL_ID, order: 27, label: function () { return '技能 MCP 管理'; } }, SidebarGlyph],
        ['main', { name: 'main', key: PANEL_ID }, App],
      ];
      mounts.forEach(function (triple) {
        var slotName = triple[0], spec = triple[1], Comp = triple[2];
        try {
          if (!ctx || !ctx.slots || typeof ctx.slots.inject !== 'function') { warn('no slots service'); return; }
          ctx.slots.inject(slotName, function () {
            return ctx.slots.register(spec, function () { return h(Comp, {}); });
          });
        } catch (e) {
          warn('register ' + slotName + ': ' + String((e && e.message) || e));
        }
      });
    }

    return {
      name: 'pstack-triad-rules',
      inject: ['slots'],
      apply: mountOnto,
      __test: { App: App, SkillsPane: SkillsPane, McpPane: McpPane, RulesPane: RulesPane, DiscoverPane: DiscoverPane, DetailModal: DetailModal, ItemCard: ItemCard, installedKey: installedKey, mergeSkills: mergeSkills, mergeMcp: mergeMcp, filterItems: filterItems, modelView: modelView, conflictSummary: conflictSummary },
    };
  },
});
