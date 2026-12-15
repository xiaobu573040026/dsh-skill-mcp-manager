import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePatch } from '../lib/inventory.mjs';
import * as M from '../lib/mcp-write.mjs';

// 两个真实形态的样本：一个尾部有换行、一个没有；都带别人的行。
const REF_NL1 = ['# 别人的注释', '- insert:', '    - id: other-row', "      name: '@deepseek-ai/dsh-something'", '      config:', '        k: v', ''].join('\n');
const REF_NL0 = REF_NL1.replace(/\n$/, '');
const REF_NL2 = REF_NL1 + '\n';

const mk = (over = {}) => M.renderMcpBlock(Object.assign({
  serverName: 'probe', transport: 'stdio', command: 'node', args: ['a.js', '--flag'], env: ['A=1', 'B=x=y'],
  tailNlIn: 1, stamp: '2026-12-10T00:00:00.000Z',
}, over));

test('renderMcpBlock 产出能被 parsePatch 解析成一条 mcp 行', () => {
  const b = mk();
  const es = parsePatch(b);
  assert.equal(es.length, 1);
  assert.equal(es[0].kind, 'mcp');
  assert.equal(es[0].id, 'pstack-triad-mcp-probe');
  assert.equal(es[0].config.serverName, 'probe');
  assert.equal(es[0].config.transport, 'stdio');
  assert.equal(es[0].config.command, 'node');
  assert.deepEqual(es[0].config.args, ['a.js', '--flag']);
  assert.equal(es[0].disabled, false);
});

test('env 的值里含 = 不会被切成两半', () => {
  const es = parsePatch(mk());
  assert.equal(es[0].config.env.B, 'x=y');
  assert.equal(es[0].config.env.A, '1');
});

test('块内记下了安装前的尾部换行数', () => {
  assert.match(mk({ tailNlIn: 0 }), /# tail-nl: 0/);
  assert.match(mk({ tailNlIn: 2 }), /# tail-nl: 2/);
});

test('insertMcpBlock 不改变尾部换行数（0 / 1 / 2 三种）', () => {
  for (const [ref, n] of [[REF_NL0, 0], [REF_NL1, 1], [REF_NL2, 2]]) {
    const out = M.insertMcpBlock(ref, mk({ tailNlIn: n }), n);
    assert.equal((out.match(/\n+$/) || [''])[0].length, n, 'tailNL=' + n);
  }
});

test('add → drop 字节级还原（尾部换行 0 / 1 / 2 各一轮）', () => {
  for (const [ref, n] of [[REF_NL0, 0], [REF_NL1, 1], [REF_NL2, 2]]) {
    const added = M.insertMcpBlock(ref, mk({ tailNlIn: n }), n);
    assert.notEqual(added, ref, 'add 必须真改动');
    const back = M.dropMcpBlock(added, 'probe');
    assert.equal(back.ok, true);
    const d = M.diffText(ref, back.text);
    assert.equal(d.equal, true, 'tailNL=' + n + ' 差异在 L' + d.line + ' ref=' + d.ref + ' now=' + d.now);
  }
});

test('块后面还有别人的行时，add → drop 也不动别人的行', () => {
  const ref = REF_NL1 + '- insert:\n    - id: tail-row\n      name: x\n';
  const added = M.insertMcpBlock(ref, mk({ tailNlIn: 1 }), 1);
  const back = M.dropMcpBlock(added, 'probe');
  assert.equal(back.ok, true);
  // 还原后的正文必须仍包含 tail-row 那一段，且顺序不变
  assert.equal(back.text.includes('tail-row'), true);
  assert.equal(back.text.indexOf('other-row') < back.text.indexOf('tail-row'), true);
  assert.equal(M.countBlocks(back.text, 'probe'), 0);
});

test('dropMcpBlock 缺标记时返回 marker-missing 且文本不动', () => {
  const r = M.dropMcpBlock(REF_NL1, 'nope');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'marker-missing');
  assert.equal(r.text, REF_NL1);
});

test('countBlocks 数得出重复块（drop 只删第一个，所以必须报出来）', () => {
  const one = M.insertMcpBlock(REF_NL1, mk(), 1);
  const two = M.insertMcpBlock(one, mk(), 1);
  assert.equal(M.countBlocks(one, 'probe'), 1);
  assert.equal(M.countBlocks(two, 'probe'), 2);
  const back = M.dropMcpBlock(two, 'probe');
  assert.equal(M.countBlocks(back.text, 'probe'), 1, '一次只删一个');
});

test('diffText 逐字节相同才算 equal，不同要给行号', () => {
  assert.equal(M.diffText('a\nb', 'a\nb').equal, true);
  const d = M.diffText('a\nb', 'a\nc');
  assert.equal(d.equal, false);
  assert.equal(d.line, 2);
  assert.equal(d.ref, '"b"');
  assert.equal(d.now, '"c"');
  const t = M.diffText('a\n', 'a');
  assert.equal(t.equal, false, '只差末尾换行也必须报差异');
});

test('rowIdFor 把非法字符换成 - ，且 id 里有 serverName 的痕迹', () => {
  assert.equal(M.rowIdFor('a b/c'), 'pstack-triad-mcp-a-b-c');
  assert.equal(M.rowIdFor('ok.name_1-x'), 'pstack-triad-mcp-ok.name_1-x');
});

test('add 后行的 line 真指向 patch 里含该 id 的那一行（可寻址）', () => {
  const added = M.insertMcpBlock(REF_NL1, mk(), 1);
  const lines = added.split('\n');
  const es = parsePatch(added);
  const mine = es.find((e) => e.id === 'pstack-triad-mcp-probe');
  assert.equal(Number.isInteger(mine.line), true);
  assert.equal(String(lines[mine.line - 1]).includes('pstack-triad-mcp-probe'), true);
});
