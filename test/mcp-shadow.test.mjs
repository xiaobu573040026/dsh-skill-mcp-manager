import test from 'node:test';
import assert from 'node:assert/strict';
import { installShadow, ORIGINAL } from '../lib/mcp-shadow.mjs';

function fakeTools() {
  const reg = [];
  const svc = { register(d) { reg.push(d); return () => {}; } };
  return { svc, reg };
}

test('装后：放行的注册转发给原 register', () => {
  const { svc, reg } = fakeTools();
  const h = installShadow({ get: () => svc }, (name) => ({ admit: name !== 'mcp__fs__write' }));
  assert.equal(h.installed, true, h.reason);
  svc.register({ name: 'mcp__fs__read' });
  assert.equal(reg.length, 1);
});

test('装后：被挡的注册不进原 register，返回无害 disposer', () => {
  const { svc, reg } = fakeTools();
  const h = installShadow({ get: () => svc }, (name) => ({ admit: name !== 'mcp__fs__write' }));
  const dis = svc.register({ name: 'mcp__fs__write' });
  assert.equal(reg.length, 0);
  assert.equal(typeof dis, 'function');
  assert.doesNotThrow(() => dis());
});

test('restore 精确还原原 register', () => {
  const { svc } = fakeTools();
  const original = svc.register;
  const h = installShadow({ get: () => svc }, () => ({ admit: true }));
  assert.notEqual(svc.register, original);
  assert.equal(h.restore().ok, true);
  assert.equal(svc.register, original);
  assert.equal(h.restore().already, true);
});

test('decide 抛错时 fail-open 放行', () => {
  const { svc, reg } = fakeTools();
  const warns = [];
  const h = installShadow({ get: () => svc }, () => { throw new Error('boom'); }, { warn: (x) => warns.push(x) });
  svc.register({ name: 'mcp__fs__x' });
  assert.equal(reg.length, 1);
  assert.ok(warns.some((w) => w.includes('boom')));
});

test('无 tools 服务 -> 不装、fail-open', () => {
  const h = installShadow({ get: () => null }, () => ({ admit: false }));
  assert.equal(h.installed, false);
  assert.match(h.reason, /unavailable/);
});

test('register 不可写 -> 不装且不破坏原函数', () => {
  const svc = {};
  Object.defineProperty(svc, 'register', { value: function () {}, writable: false, configurable: false });
  const before = svc.register;
  const h = installShadow({ get: () => svc }, () => ({ admit: false }));
  assert.equal(h.installed, false);
  assert.equal(svc.register, before);
});
