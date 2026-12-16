import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeOf, annotateScopes, scopeCounts } from '../lib/scope-view.mjs';

test('user-dsh 来源 -> global', () => {
  assert.equal(scopeOf({ source: 'user-dsh', profile: '(user)' }), 'global');
});
test('project-dsh 来源 -> project', () => {
  assert.equal(scopeOf({ source: 'project-claude', profile: '(project)' }), 'project');
});
test('具体 profile -> session', () => {
  assert.equal(scopeOf({ source: 'plugin', profile: 'desktop' }), 'session');
});
test('host 内置 -> global', () => {
  assert.equal(scopeOf({ source: 'host-bundle', profile: '(host)' }), 'global');
});
test('annotateScopes 不改原对象', () => {
  const src = [{ name: 'a', source: 'user-dsh', profile: '(user)' }];
  const out = annotateScopes(src);
  assert.equal(out[0].scope, 'global');
  assert.equal(src[0].scope, undefined);
});
test('scopeCounts 汇总', () => {
  const c = scopeCounts([{ source: 'user-dsh', profile: '(user)' }, { source: 'project-dsh', profile: '(project)' }, { source: 'plugin', profile: 'desktop' }]);
  assert.deepEqual(c, { global: 1, project: 1, session: 1 });
});