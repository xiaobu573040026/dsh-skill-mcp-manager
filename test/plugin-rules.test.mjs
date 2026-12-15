import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { apply, renderRules, loadRules, SENTINEL, ORDER_CANDIDATES } from "../plugin/index.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "pstack-rules-"));
const write = (dir, doc) => {
  const f = path.join(dir, "rules.json");
  fs.writeFileSync(f, JSON.stringify(doc), "utf8");
  return f;
};
const fakeCtx = (opts = {}) => {
  const calls = [];
  const ctx = {
    calls,
    inject(deps, cb) {
      if (opts.injectThrows) throw new Error("inject unavailable");
      assert.deepEqual(deps, ["systemPrompt"]);
      cb({
        systemPrompt: {
          section(arg) {
            if (opts.rejectOrders && opts.rejectOrders.includes(arg.order)) throw new Error("order rejected " + arg.order);
            calls.push(arg);
            return () => {};
          },
        },
      });
    },
  };
  return ctx;
};

test("renderRules: 空与全禁用都返回空串", () => {
  assert.equal(renderRules([]), "");
  assert.equal(renderRules([{ text: "x", enabled: false }]), "");
  assert.equal(renderRules([{ text: "   " }]), "");
});

test("renderRules: 单条含哨兵与标题", () => {
  const t = renderRules([{ id: "r1", title: "原子写", text: "改文件走 .tmp → 校验 → rename" }]);
  assert.ok(t.startsWith(SENTINEL), "必须以哨兵开头");
  assert.ok(t.includes("### 原子写"));
  assert.ok(t.includes("改名") === false);
  assert.ok(t.includes("rename"));
});

test("renderRules: 多条按顺序拼接、空标题不加 ###", () => {
  const t = renderRules([{ text: "A" }, { title: "B", text: "BB" }]);
  assert.ok(t.indexOf("A") < t.indexOf("### B"));
});

test("renderRules: 超 maxChars 截断并给出可读提示", () => {
  const long = "x".repeat(500);
  const t = renderRules([{ text: long }], 300);
  assert.ok(t.length < 500, "必须短于原文");
  assert.ok(t.includes("截断"));
});

test("apply: 无规则时 idle，不调用 section", () => {
  const dir = tmp();
  const ctx = fakeCtx();
  apply(ctx, { rulesFile: write(dir, { rules: [] }), stateDir: dir });
  assert.equal(ctx.calls.length, 0);
  const ev = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8");
  assert.ok(ev.includes('"kind":"idle"'));
});

test("apply: 一条规则 → section 收到 order=10000 与逐字节 text", () => {
  const dir = tmp();
  const doc = { rules: [{ title: "T", text: "正文" }] };
  const ctx = fakeCtx();
  apply(ctx, { rulesFile: write(dir, doc), stateDir: dir });
  assert.equal(ctx.calls.length, 1);
  const call = ctx.calls[0];
  assert.equal(call.name, "pstack-triad:rules");
  assert.equal(call.order, ORDER_CANDIDATES[0]);
  const expected = renderRules(doc.rules);
  assert.equal(call.text, expected, "注入的 text 必须与 CLI 渲染逐字节相同");
  const ev = JSON.parse(fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").trim().split("\n").pop());
  assert.equal(ev.kind, "section");
  assert.equal(ev.bytes, Buffer.byteLength(expected, "utf8"));
  assert.equal(ev.order, 10000);
});

test("apply: 首个 order 被拒 → 退让到下一个，不整体失败", () => {
  const dir = tmp();
  const ctx = fakeCtx({ rejectOrders: [10000] });
  apply(ctx, { rulesFile: write(dir, { rules: [{ text: "x" }] }), stateDir: dir });
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0].order, 11000);
  const ev = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8");
  assert.ok(ev.includes('"kind":"section-order-retry"'));
});

test("apply: 显式 order 覆盖默认，且只试那一个", () => {
  const dir = tmp();
  const ctx = fakeCtx({ rejectOrders: [5555] });
  apply(ctx, { rulesFile: write(dir, { order: 5555, rules: [{ text: "x" }] }), stateDir: dir });
  assert.equal(ctx.calls.length, 0);
  assert.ok(fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").includes('"kind":"section-error"'));
});

test("apply: ctx.inject 抛错 → 不抛到宿主（fail-open）", () => {
  const dir = tmp();
  const ctx = fakeCtx({ injectThrows: true });
  assert.doesNotThrow(() => apply(ctx, { rulesFile: write(dir, { rules: [{ text: "x" }] }), stateDir: dir }));
  assert.ok(fs.readFileSync(path.join(dir, "events.jsonl"), "utf8").includes('"kind":"inject-error"'));
});

test("apply: rules.json 缺失 → idle，不崩", () => {
  const dir = tmp();
  const ctx = fakeCtx();
  assert.doesNotThrow(() => apply(ctx, { rulesFile: path.join(dir, "nope.json"), stateDir: dir }));
  assert.equal(ctx.calls.length, 0);
});

test("loadRules: inline rules 优先于文件", () => {
  const dir = tmp();
  const f = write(dir, { rules: [{ text: "file" }] });
  const r = loadRules({ rulesFile: f, rules: [{ text: "inline" }] });
  assert.equal(r.items[0].text, "inline");
});
