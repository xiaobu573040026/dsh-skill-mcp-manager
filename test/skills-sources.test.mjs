import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-agent-src-'));
const mk = (name, extra) => { const d = path.join(home, extra, 'skills', name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: ' + name + '\ndescription: from ' + extra + '\n---\n\nbody\n'); };
mk('claude-skill', '.claude');
mk('codex-skill', '.codex');
mk('cursor-skill', '.cursor');
process.env.USERPROFILE = home;
const { buildState } = await import('../plugin/api.js');
const st = buildState({ dshHome: path.join(home, '.dsh'), stateDir: path.join(home, '.dsh', 'state', 'pstack-triad') });

test('claude/codex/cursor 三个新来源都在扫描结果里', () => {
  const by = Object.fromEntries(st.skills.map((s) => [s.name, s]));
  assert.equal(by['claude-skill'] && by['claude-skill'].source, 'user-claude');
  assert.equal(by['codex-skill'] && by['codex-skill'].source, 'user-codex');
  assert.equal(by['cursor-skill'] && by['cursor-skill'].source, 'user-cursor');
});

test('多 Agent 来源的技能原因为 third-party（不是 builtin）', () => {
  const s = st.skills.find((x) => x.name === 'claude-skill');
  assert.equal(s.origin, 'third-party');
});

test('未安装的 agent 目录不产生条目', () => {
  assert.equal(st.skills.some((x) => x.source === 'user-gemini'), false);
});

test.after(() => { try { fs.rmSync(home, { recursive: true, force: true }); } catch {} });