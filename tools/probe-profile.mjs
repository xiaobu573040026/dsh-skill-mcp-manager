/**
 * probe-profile.mjs — 从 `~/.dsh/profiles/desktop/node_modules/` 真实加载插件，
 * 用假 ctx 跑一次 apply，证明「profile 里的包可用」而不是「工作区里文件存在」。
 * 用法: node tools/probe-profile.mjs [entryPath]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const PROFILE = process.env.PSTACK_PROFILE || path.join(os.homedir(), '.dsh', 'profiles', 'desktop');
const NM = path.join(PROFILE, 'node_modules');
const ENTRY = process.argv[2] || path.join(NM, 'pstack-triad-rules', 'index.js');

const fails = [];
const notes = [];
function check(name, ok, detail) {
  notes.push((ok ? 'ok   ' : 'FAIL ') + name + (detail ? ' :: ' + detail : ''));
  if (!ok) fails.push(name);
}

// 1) 两个 link 目录可达 + 可解析
for (const spec of ['pstack-triad/package.json', 'pstack-triad-rules/package.json']) {
  try {
    const req = createRequire(path.join(PROFILE, 'package.json'));
    const p = req.resolve(spec);
    check('resolve ' + spec, true, p);
    if (spec.startsWith('pstack-triad/')) {
      const skills = path.join(path.dirname(p), 'skills');
      const list = fs.existsSync(skills) ? fs.readdirSync(skills) : [];
      check('bundledSkillDir', list.length > 0, skills + ' -> ' + JSON.stringify(list));
    }
  } catch (e) {
    check('resolve ' + spec, false, e.code + ' ' + e.message.split('\n')[0]);
  }
}

// 2) 拿真实 ctx 契约跑 apply
const routes = new Map();
const sections = [];
const webServer = { register({ kind, path: p, handler }) { routes.set(p, { kind, handler }); return () => routes.delete(p); } };
const ctx = {
  inject(deps, fn) {
    const d = Array.isArray(deps) ? deps : [deps];
    if (d.includes('webServer')) fn({ webServer });
    if (d.includes('systemPrompt')) fn({ systemPrompt: { section(a) { sections.push(a); return () => {}; } } });
    return () => {};
  },
  effect(fn, label) { try { const d = fn(); } catch (e) { notes.push("effect " + label + " threw: " + e.message); } },
};

let mod;
try { mod = await import(pathToFileURL(ENTRY).href); } catch (e) {
  console.log('FAIL import ' + ENTRY + ' :: ' + e.code + ' ' + e.message.split('\n')[0]);
  process.exit(1);
}
const plugin = mod.default || mod;
check('entry exports apply', typeof plugin.apply === 'function', ENTRY + ' (' + fs.statSync(ENTRY).size + 'B)');

// 2b) 从 profile 的 cordis.patch.yml 里取出这条插件真正被配的 config，
//     这样探针验证的是「宿主会传什么」，不是我们猜什么。
const patchPath = path.join(PROFILE, 'cordis.patch.yml');
const cfg = { dshHome: path.dirname(path.dirname(PROFILE)) };
if (fs.existsSync(patchPath)) {
  // YAML 双引号标量允许用行尾反斜杠续行（长路径一定会被写入器折行）：
  //   rulesFile: "C:/.../.pstack-triad/rul\  ← 行尾反斜杠
  //     es.json"
  // 逐行正则解析会把它读成 "...rul\"（少了 es.json），于是探针报「没注册 section」，
  // 看起来像插件坏了。这里先按 YAML 规则折叠掉，再逐行解析。
  const patchText = fs.readFileSync(patchPath, 'utf8').replace(/\\\r?\n\s+/g, '');
  const pl = patchText.split('\n');
  const i = pl.findIndex((l) => /^\s*name:\s*pstack-triad-rules\s*$/.test(l));
  if (i >= 0) {
    for (let k = i + 1; k < pl.length; k++) {
      const m = pl[k].match(/^\s{4,}([A-Za-z_]+):\s*(.*)$/);
      if (!m) { if (/^\s*\S/.test(pl[k]) && !/^\s/.test(pl[k])) break; continue; }
      if (/^- /.test(pl[k])) break;
      let v = m[2].trim();
      if (/^".*"$/.test(v)) v = v.slice(1, -1);
      cfg[m[1]] = /^\d+$/.test(v) ? Number(v) : v;
    }
    check('从 patch 取到 config', !!cfg.rulesFile, JSON.stringify(cfg));
    check('rulesFile 指向的文件存在', fs.existsSync(String(cfg.rulesFile || '')), String(cfg.rulesFile || ''));
  } else {
    check('从 patch 取到 config', false, 'patch 里找不到 name: pstack-triad-rules');
  }
}
try {
  plugin.apply(ctx, cfg);
  check('apply 不抛错', true, 'stateDir=' + cfg.stateDir);
} catch (e) {
  check('apply 不抛错', false, e.message.split('\n')[0]);
}

check('注册了 HTTP 路由', routes.size > 0, [...routes.keys()].join(' '));
check('注册了 systemPrompt.section', sections.length > 0, sections.length + ' 个');
if (sections.length) {
  // 宿主契约：systemPrompt.section({ name, order, text }) —— 收对象，不是收函数
  const s0 = sections[0];
  const isObj = s0 && typeof s0 === 'object';
  check('section 入参是对象', isObj, isObj ? JSON.stringify(Object.keys(s0)) : typeof s0);
  if (isObj) {
    const text = s0.text;
    check('section 带 name', s0.name === 'pstack-triad:rules', String(s0.name));
    check('section 带 order', typeof s0.order === 'number', String(s0.order));
    check('section 产出非空', typeof text === 'string' && text.length > 0, (text ? text.length : 0) + ' 字符 / ' + (text ? Buffer.byteLength(text, 'utf8') : 0) + ' 字节: ' + String(text || '').slice(0, 80).replace(/\n/g, ' / '));
  }
}
console.log(notes.join('\n'));
console.log('SUMMARY ' + (fails.length ? 'FAIL ' + fails.length + ' :: ' + fails.join(', ') : 'ALL-OK (' + notes.length + ' checks)'));
process.exit(fails.length ? 1 : 0);
