import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 集成回归：apply() 里 tools/pre-execute 钩子必须与"系统规则"解耦。
// 旧 bug：no enabled rules 时 apply 提前 return，导致只配 MCP 过滤规则时钩子根本没注册。
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-apply-'));
process.env.PSTACK_DSH_HOME = tmp;
const prof = path.join(tmp, 'profiles', 'desktop');
fs.mkdirSync(prof, { recursive: true });
fs.writeFileSync(path.join(prof, 'package.json'), '{"name":"desktop"}');
fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), 'entries:\n');
// 配一条 MCP deny 规则，但不配任何系统规则
fs.mkdirSync(path.join(tmp, '.pstack-triad'), { recursive: true });
fs.writeFileSync(path.join(tmp, '.pstack-triad', 'filter.json'), JSON.stringify({ version: 1, rules: { fs: { mode: 'deny', tools: ['write'] } } }));

const modPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugin', 'index.js');
const { apply } = await import('file:///' + modPath.replace(/\\/g, '/'));

function fakeCtx() {
  const hooks = {};
  const events = [];
  const ctx = {
    logger: { warn() {} },
    inject(names, cb) {
      // 真实 DSH：inject(['tools'], cb) 的 cb 收到的是 tools 服务本身（有 .on），
      // inject(['webServer']) 收到带 .webServer 的上下文，inject(['systemPrompt']) 收到带 .systemPrompt 的上下文。
      if (names.includes('tools')) {
        cb({ on: (name, fn) => { hooks[name] = fn; return { dispose() {} }; } });
      } else if (names.includes('webServer')) {
        cb({ webServer: { prefix: () => '/pstack-triad/api', get: () => null, post: () => null } });
      } else {
        cb({ systemPrompt: { section() { throw new Error('不应注册 section'); } } });
      }
    },
    effect() {},
    get() { return null; },
  };
  return { ctx, hooks };
}

test('无系统规则时，tools/pre-execute 钩子仍被注册', () => {
  const { ctx, hooks } = fakeCtx();
  apply(ctx, { stateDir: path.join(tmp, '.pstack-triad') });
  assert.ok(typeof hooks['tools/pre-execute'] === 'function', '过滤钩子必须注册，与系统规则无关');
});

test('注册的钩子能按 filter.json 拦截 mcp 工具', async () => {
  const { ctx, hooks } = fakeCtx();
  apply(ctx, { stateDir: path.join(tmp, '.pstack-triad') });
  const handler = hooks['tools/pre-execute'];
  const d = await handler({ name: 'mcp__fs__write' }, async () => ({ kind: 'allow' }));
  assert.equal(d.kind, 'cancel');
});

test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });
