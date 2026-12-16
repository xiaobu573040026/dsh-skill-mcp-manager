import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 回归：插件给 DSH 用，只列 DSH 真实会加载的技能根；其他客户端目录不得混入。
const tmp = fs.mkdtempSync(path.join('C:/Users/SGY666/Desktop/Note11Tpro/work/tmp', 'pstack-srcscope-'));
const home = path.join(tmp, 'home');
fs.mkdirSync(path.join(home, '.codebuddy', 'skills', 'fake-skill'), { recursive: true });
fs.writeFileSync(path.join(home, '.codebuddy', 'skills', 'fake-skill', 'SKILL.md'), '---\nname: fake-skill\ndescription: from codebuddy\n---\n\nbody\n');

const apiPath = 'file:///' + path.join(process.cwd(), 'plugin', 'api.js').replace(/\\/g, '/');

test('DSH 用户技能目录照常列出，其他客户端技能不混入', async () => {
  const dsh = path.join(tmp, 'dsh');
  fs.mkdirSync(path.join(dsh, 'skills', 'real-skill'), { recursive: true });
  fs.writeFileSync(path.join(dsh, 'skills', 'real-skill', 'SKILL.md'), '---\nname: real-skill\ndescription: dsh\n---\n\nbody\n');
  const { buildState } = await import(apiPath);
  const oldHome = process.env.USERPROFILE;
  process.env.USERPROFILE = home;
  try {
    const st = buildState({ dshHome: dsh, stateDir: path.join(dsh, 'state') });
    assert.ok(st.skills.some((s) => s.name === 'real-skill'));
    assert.equal(st.skills.some((s) => s.name === 'fake-skill'), false, 'codebuddy 技能不应出现在 DSH 列表');
    assert.equal(st.skills.some((s) => String(s.source).startsWith('user-codebuddy')), false);
  } finally { process.env.USERPROFILE = oldHome; }
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
