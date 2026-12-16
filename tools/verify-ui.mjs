#!/usr/bin/env node
/**
 * verify-ui.mjs — 「技能 MCP 管理」客户端 UI 的冒烟测试（不需要浏览器）。
 * 用假 window + 假 react 执行 plugin/client.js，取 __test 断言：
 *  - 模块形态/导出/slots 注册 label
 *  - App / SkillsPane / McpPane / RulesPane / DiscoverPane 能渲染不抛错
 *  - 纯函数 installedKey / mergeSkills / filterItems 语义正确
 * 退出码 0 = 全过；1 = 有失败。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT = path.join(HERE, '..', 'plugin', 'client.js');

let pass = 0; const fails = [];
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('ok   ' + name + (detail ? '   [' + detail + ']' : '')); }
  else { fails.push(name + (detail ? ' :: ' + detail : '')); console.log('FAIL ' + name + (detail ? '   [' + detail + ']' : '')); }
}

/* ---------- 假 react ---------- */
const slots = []; let cursor = 0; const effects = [];
const React = {
  createElement: function (type, props) { const children = Array.prototype.slice.call(arguments, 2); return { type: type, props: props || {}, children: children }; },
  useState: function (init) { const i = cursor; cursor += 1; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], function (v) { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
  useEffect: function (fn) { cursor += 1; effects.push(fn); },
  useCallback: function (fn) { cursor += 1; return fn; },
  useMemo: function (fn) { cursor += 1; return fn(); },
  useRef: function (v) { const i = cursor; cursor += 1; if (!(i in slots)) slots[i] = { current: v }; return slots[i]; },
  Component: class Component { constructor(props) { this.props = props || {}; this.state = {}; } },
};

const src = fs.readFileSync(CLIENT, 'utf8');
let def = null;
const fakeWindow = { __ModuleLoader__: { load: function (d) { def = d; } } };
new Function('window', src)(fakeWindow);
check('client.js 调用 __ModuleLoader__.load', !!def, def ? def.id : 'null');
check('factory 是函数', !!(def && typeof def.factory === 'function'));
check('模块 id 保持 pstack-triad-rules', def && def.id === 'pstack-triad-rules');

let mod = null;
try { mod = def.factory(function (name) { if (name === 'react') return React; throw new Error('unexpected require: ' + name); }); }
catch (e) { check('factory 能运行', false, String(e).slice(0, 160)); }
if (mod) {
  check('导出 apply', typeof mod.apply === 'function');
  check('导出 inject 含 slots', Array.isArray(mod.inject) && mod.inject.indexOf('slots') >= 0);
  check('导出 __test', !!mod.__test && typeof mod.__test === 'object');
}

/* ---------- 纯函数 ---------- */
const T = (mod && mod.__test) || {};
function txt(node) {
  if (node == null || node === false || node === true) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(txt).join(' ');
  if (typeof node === 'object') {
    const parts = [];
    if (node.props) for (const k of Object.keys(node.props)) { const v = node.props[k]; if (typeof v === 'string' || typeof v === 'number') parts.push(String(v)); }
    return parts.join(' ') + ' ' + (node.children || []).map(txt).join(' ');
  }
  return '';
}
if (T.installedKey) {
  const st = { installed: [{ key: 'skill:alpha', kind: 'skill', id: 'alpha', spec: {} }, { key: 'mcp:windows', kind: 'mcp', id: 'windows', spec: { serverName: 'windows' } }] };
  check('installedKey 技能按名字命中', T.installedKey(st, 'skill', { name: 'alpha' }) === 'skill:alpha');
  check('installedKey MCP 按 serverName 命中', T.installedKey(st, 'mcp', { serverName: 'windows' }) === 'mcp:windows');
  check('installedKey 未命中返回 null', T.installedKey(st, 'skill', { name: 'beta' }) === null);
}
if (T.mergeSkills) {
  const m = T.mergeSkills([{ name: 'x', profile: 'desktop', description: 'd', origin: 'third-party' }, { name: 'x', profile: 'web' }, { name: 'y', profile: 'desktop' }]);
  check('mergeSkills 去重同名并合并 profiles', m.length === 2 && m[0].profiles.length === 2);
  const ms = T.mergeSkills([{ name: 'x', profile: '(user)', scope: 'global' }, { name: 'x', profile: 'desktop', scope: 'session' }]);
  check('mergeSkills 同名多 scope 取最具体（session）', ms[0].scope === 'session' && ms[0].scopes.length === 2, JSON.stringify(ms[0]));
}
if (T.filterItems) {
  const items = [{ name: 'alpha', origin: 'builtin', category: '视觉', description: 'a' }, { name: 'beta', origin: 'third-party', category: '逆向分析', description: 'b' }];
  check('filterItems origin=builtin', T.filterItems(items, '', 'builtin', 'all').length === 1);
  check('filterItems 关键词命中描述', T.filterItems(items, '逆向', 'all', 'all').length === 1);
  check('filterItems category 过滤', T.filterItems(items, '', 'all', '视觉').length === 1);
}
if (T.filterItems) {
  const sitems = [{ name: 'a', scope: 'global' }, { name: 'b', scope: 'project' }, { name: 'c', scope: 'session' }];
  check('filterItems scope=project 过滤', T.filterItems(sitems, '', 'all', 'all', 'project').length === 1 && T.filterItems(sitems, '', 'all', 'all', 'project')[0].name === 'b');
  check('filterItems 不传 scope 保持全部（向后兼容）', T.filterItems(sitems, '', 'all', 'all').length === 3);
}
if (T.modelView) {
  const mv = T.modelView([{ name: 'a' }, { name: 'b', disabled: true }, { name: 'c', disabled: false }]);
  check('modelView 把 disabled 的技能归入 hidden', mv.visible.join(',') === 'a,c' && mv.hidden.join(',') === 'b', JSON.stringify(mv));
} else check('导出 modelView', false);
if (T.conflictSummary) {
  const cs = T.conflictSummary([{ kind: 'mcp-server-dup', key: 'x', severity: 'error', where: ['a', 'b'] }, { kind: 'skill-name-dup', key: 'y', severity: 'warn', where: 'z' }]);
  check('conflictSummary 错误用 ❌、警告用 ⚠️', cs.length === 2 && cs[0].indexOf('❌') === 0 && cs[1].indexOf('⚠️') === 0 && cs[0].indexOf('a, b') >= 0, JSON.stringify(cs));
} else check('导出 conflictSummary', false);

/* ---------- 组件渲染（假 react） ---------- */
function renderComponent(name, fn, props) {
  slots.length = 0; cursor = 0; effects.length = 0;
  let tree = null, err = null;
  try { tree = fn(props); } catch (e) { err = String((e && e.stack) || e); }
  check(name + ' 渲染不抛错', !err, err ? err.split('\n').slice(0, 3).join(' | ') : '');
  return tree ? txt(tree) : '';
}

if (T.SkillsPane) {
  const data = { skills: [{ name: 'demo-skill', description: '演示技能', origin: 'third-party', category: '其他技能', icon: '🧩', profiles: ['desktop'], profile: 'desktop' }], mcp: [], rules: { items: [] }, installed: [] };
  const t = renderComponent('SkillsPane', T.SkillsPane, { data: { ...data, skills: data.skills }, onDetail: function () {}, onUninstall: function () {} });
  check('SkillsPane 显示技能名', t.indexOf('demo-skill') >= 0);
  check('SkillsPane 显示来源标签', t.indexOf('第三方') >= 0);
}
if (T.McpPane) {
  const data = { mcp: [{ serverName: 'demo-mcp', transport: 'stdio', command: 'npx demo', origin: 'third-party', category: '其他 MCP', icon: '🔌', profiles: ['desktop'], profile: 'desktop' }], installed: [] };
  const t = renderComponent('McpPane', T.McpPane, { data: data, onDetail: function () {}, onUninstall: function () {} });
  check('McpPane 显示 MCP 名', t.indexOf('demo-mcp') >= 0);
}
if (T.RulesPane) {
  const data = { rules: { file: 'C:/x/rules.json', items: [{ id: 'r1', title: '测试规则', enabled: true, bytes: 10, text: '正文内容' }] }, profiles: [] };
  const t = renderComponent('RulesPane', T.RulesPane, { data: data });
  check('RulesPane 显示规则标题', t.indexOf('测试规则') >= 0);
  check('RulesPane 有新增规则入口', t.indexOf('新增规则') >= 0);
  check('RulesPane 有编辑入口', t.indexOf('编辑') >= 0);
  check('RulesPane 有删除入口', t.indexOf('删除') >= 0);
  check('RulesPane 声明真实注入', t.indexOf('真实注入') >= 0);
}
if (T.App) {
  slots.length = 0; cursor = 0; effects.length = 0;
  let tree = null, err = null;
  try { tree = T.App(); } catch (e) { err = String((e && e.stack) || e); }
  check('App 渲染不抛错', !err, err ? err.split('\n').slice(0, 3).join(' | ') : '');
  check('备份弹窗含清理旧备份入口', fs.readFileSync(CLIENT, 'utf8').includes('清理旧备份'));
  const t = tree ? txt(tree) : '';
  check('App 标题为「技能 MCP 管理」', t.indexOf('技能 MCP 管理') >= 0);
  check('App 提供 4 个页签', ['技能', 'MCP', '规则', '发现'].every(function (s) { return t.indexOf(s) >= 0; }));
}

/* ---------- slots 注册 ---------- */
let registered = [];
try {
  mod.apply({ slots: { inject: function (name, cb) { return cb(); }, register: function (spec, comp) { registered.push({ spec: spec, comp: comp }); return function () {}; } } });
} catch (e) { check('apply(slots) 不抛错', false, String(e).slice(0, 160)); }
var bySlot = {};
registered.forEach(function (r) { bySlot[r.spec.name] = r; });
check('只注册 2 个入口：sidebar.panellist + main', registered.length === 2 && !!bySlot['sidebar.panellist'] && !!bySlot['main'], 'count=' + registered.length + ' ' + Object.keys(bySlot).join(','));
check('设置入口与会话入口已移除', !bySlot['conversation.view'] && !bySlot['settings.section']);
if (bySlot['sidebar.panellist'] && bySlot['main']) {
  check('sidebar id 与 main key 一致', bySlot['sidebar.panellist'].spec.id === 'pt-triad-view' && bySlot['main'].spec.key === 'pt-triad-view');
  check('sidebar label 是「技能 MCP 管理」', bySlot['sidebar.panellist'].spec.label() === '技能 MCP 管理');
  check('sidebar 与 main 组件可调用', typeof bySlot['sidebar.panellist'].comp === 'function' && typeof bySlot['main'].comp === 'function');
}

console.log('\npass=' + pass + ' fail=' + fails.length);
if (fails.length) { console.log('FAILED:\n' + fails.join('\n')); process.exitCode = 1; }
