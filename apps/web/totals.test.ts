import { test } from "node:test";
import assert from "node:assert/strict";
import { clearTotals, countRound, emptyTotals, loadTotals, parseTotals, saveTotals, singleNames, totalsBySeat, totalsKey, type Totals } from "./totals.ts";

const saved: Totals = { scores: { 你: 12, 小林: -5, 老周: 0, 阿晴: -7 }, dealer: 2, counted: "1-2-3-4" };

test("没有保存过时从 0 开始，庄家为 0 号座位，不提示", () => {
  assert.deepEqual(parseTotals(null), { totals: emptyTotals, warning: "" });
  assert.deepEqual(emptyTotals, { scores: { 你: 0, 小林: 0, 老周: 0, 阿晴: 0 }, dealer: 0, counted: "" });
  assert.deepEqual(singleNames, ["你", "小林", "老周", "阿晴"]);
});

test("读回保存的累计积分、庄家和已计入的局", () => {
  assert.deepEqual(parseTotals(JSON.stringify(saved)), { totals: saved, warning: "" });
  assert.deepEqual(totalsBySeat(saved), [12, -5, 0, -7]);
});

test("任何一项无效都回到全 0 并提示", () => {
  const cases = [
    "{", "", "null", "42", "[]", '"你"',
    JSON.stringify({ ...saved, scores: { 你: 1, 小林: 2, 老周: 3 } }),
    JSON.stringify({ ...saved, scores: { ...saved.scores, 老周: 1.5 } }),
    JSON.stringify({ ...saved, scores: { ...saved.scores, 老周: "3" } }),
    JSON.stringify({ ...saved, scores: { ...saved.scores, 老周: null } }),
    JSON.stringify({ ...saved, scores: [1, 2, 3, 4] }),
    JSON.stringify({ ...saved, dealer: 4 }),
    JSON.stringify({ ...saved, dealer: -1 }),
    JSON.stringify({ ...saved, dealer: "1" }),
    JSON.stringify({ scores: saved.scores, dealer: 1 }),
    JSON.stringify({ ...saved, counted: 3 }),
  ];
  for (const text of cases) {
    const { totals, warning } = parseTotals(text);
    assert.deepEqual(totals, emptyTotals, text);
    assert.match(warning, /不能读取累计积分/, text);
  }
});

test("多余的名字被丢掉，只保留四个固定名字", () => {
  const { totals } = parseTotals(JSON.stringify({ ...saved, scores: { ...saved.scores, toString: 1 } }));
  assert.deepEqual(Object.keys(totals.scores), [...singleNames]);
});

test("计入一局：按座位映射到名字累加，保存下一局庄家；同一局再次计入原样返回", () => {
  const once = countRound(saved, "5-6-7-8", [3, -1, -1, -1], 1);
  assert.deepEqual(once, { scores: { 你: 15, 小林: -6, 老周: -1, 阿晴: -8 }, dealer: 1, counted: "5-6-7-8" });
  assert.equal(countRound(once, "5-6-7-8", [3, -1, -1, -1], 2), once);
  assert.deepEqual(saved.scores, { 你: 12, 小林: -5, 老周: 0, 阿晴: -7 }, "不修改原对象");
});

test("中途重开计入已付的杠钱，庄家不变", () => {
  const next = countRound(emptyTotals, "a", [-1, -1, 3, -1], 0);
  assert.deepEqual(next, { scores: { 你: -1, 小林: -1, 老周: 3, 阿晴: -1 }, dealer: 0, counted: "a" });
});

test("清零只清分数，庄家和已计入的局保留", () => {
  const cleared = clearTotals(saved);
  assert.deepEqual(cleared, { scores: emptyTotals.scores, dealer: 2, counted: "1-2-3-4" });
  assert.equal(countRound(cleared, "1-2-3-4", [5, -5, 0, 0], 0), cleared, "清零后不会把当前已结束的局重新计入");
});

test("写入 queyou.totals.v1 并能读回；读写失败不报错", t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const store = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  assert.equal(saveTotals(saved), true);
  assert.deepEqual([...store.keys()], [totalsKey]);
  assert.equal(totalsKey, "queyou.totals.v1");
  assert.deepEqual(loadTotals(), { totals: saved, warning: "" });

  Object.assign(globalThis, { localStorage: {
    getItem() { throw new DOMException("denied", "SecurityError"); },
    setItem() { throw new DOMException("full", "QuotaExceededError"); },
  } });
  assert.equal(saveTotals(saved), false);
  const loaded = loadTotals();
  assert.deepEqual(loaded.totals, emptyTotals);
  assert.match(loaded.warning, /不能读取累计积分/);
});
