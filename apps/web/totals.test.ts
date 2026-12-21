import { test } from "node:test";
import assert from "node:assert/strict";
import { clearTotals, countRound, freshTotals, legacyTotalsKey, loadTotals, parseLegacyTotals, parseTotals, saveTotals, singleNames, startingScore, totalsBySeat, totalsKey, type Totals } from "./totals.ts";

const saved: Totals = { scores: { 你: 12, 阿花: -5, 叶师傅: 0, 雷当: -7 }, dealer: 2, counted: "1-2-3-4" };
const legacy = { scores: { 你: 12, 小林: -5, 老周: 0, 阿晴: -7 }, dealer: 2, counted: "1-2-3-4" };

test("没有保存过时四家从 100 开始，庄家为 0 号座位，不提示", () => {
  assert.deepEqual(parseTotals(null), { totals: freshTotals, warning: "" });
  assert.deepEqual(freshTotals, { scores: { 你: 100, 阿花: 100, 叶师傅: 100, 雷当: 100 }, dealer: 0, counted: "" });
  assert.equal(startingScore, 100);
  assert.deepEqual(singleNames, ["你", "阿花", "叶师傅", "雷当"]);
  assert.equal(totalsKey, "queyou.totals.v2");
  assert.equal(legacyTotalsKey, "queyou.totals.v1");
});

test("读回保存的累计积分、庄家和已计入的局", () => {
  assert.deepEqual(parseTotals(JSON.stringify(saved)), { totals: saved, warning: "" });
  assert.deepEqual(totalsBySeat(saved), [12, -5, 0, -7]);
});

test("任何一项无效都回到 100 并提示", () => {
  const cases = [
    "{", "", "null", "42", "[]", '"你"',
    JSON.stringify({ ...saved, scores: { 你: 1, 阿花: 2, 叶师傅: 3 } }),
    JSON.stringify({ ...saved, scores: { ...saved.scores, 叶师傅: 1.5 } }),
    JSON.stringify({ ...saved, scores: { ...saved.scores, 叶师傅: "3" } }),
    JSON.stringify({ ...saved, scores: { ...saved.scores, 叶师傅: null } }),
    JSON.stringify({ ...saved, scores: [1, 2, 3, 4] }),
    JSON.stringify({ ...saved, dealer: 4 }),
    JSON.stringify({ ...saved, dealer: -1 }),
    JSON.stringify({ ...saved, dealer: "1" }),
    JSON.stringify({ scores: saved.scores, dealer: 1 }),
    JSON.stringify({ ...saved, counted: 3 }),
  ];
  for (const text of cases) {
    const { totals, warning } = parseTotals(text);
    assert.deepEqual(totals, freshTotals, text);
    assert.equal(warning, "不能读取累计积分，已从 100 开始。", text);
  }
});

test("多余的名字被丢掉，只保留四个固定名字", () => {
  const { totals } = parseTotals(JSON.stringify({ ...saved, scores: { ...saved.scores, toString: 1 } }));
  assert.deepEqual(Object.keys(totals.scores), [...singleNames]);
});

test("旧版 v1 按名字映射到新电脑名（不依赖 JSON 键顺序）", () => {
  assert.deepEqual(parseLegacyTotals(JSON.stringify(legacy)), { totals: saved, warning: "" });
  const shuffled = JSON.stringify({ counted: "1-2-3-4", dealer: 2, scores: { 阿晴: -7, 老周: 0, 小林: -5, 你: 12 } });
  assert.deepEqual(parseLegacyTotals(shuffled), { totals: saved, warning: "" });
  // 多余的键（包括新电脑名）被丢掉，只保留旧版四个名字映射过来的值。
  const extra = JSON.stringify({ ...legacy, scores: { ...legacy.scores, 阿花: 99, toString: 1 } });
  assert.deepEqual(parseLegacyTotals(extra), { totals: saved, warning: "" });
  // 无效的 v1 与新格式一样回到 100 并提示。
  for (const text of ["{", "[]", JSON.stringify({ ...legacy, dealer: 7 }),
    JSON.stringify({ ...legacy, scores: { 你: 1, 小林: 2, 老周: 3 } }),
    JSON.stringify({ ...legacy, scores: { ...legacy.scores, 老周: 0.5 } })]) {
    const { totals, warning } = parseLegacyTotals(text);
    assert.deepEqual(totals, freshTotals, text);
    assert.match(warning, /不能读取累计积分/, text);
  }
});

test("计入一局：按座位映射到名字累加，保存下一局庄家；同一局再次计入原样返回", () => {
  const once = countRound(saved, "5-6-7-8", [3, -1, -1, -1], 1);
  assert.deepEqual(once, { scores: { 你: 15, 阿花: -6, 叶师傅: -1, 雷当: -8 }, dealer: 1, counted: "5-6-7-8" });
  assert.equal(countRound(once, "5-6-7-8", [3, -1, -1, -1], 2), once);
  assert.deepEqual(saved.scores, { 你: 12, 阿花: -5, 叶师傅: 0, 雷当: -7 }, "不修改原对象");
});

test("中途重开计入已付的杠钱，庄家不变", () => {
  const next = countRound(freshTotals, "a", [-1, -1, 3, -1], 0);
  assert.deepEqual(next, { scores: { 你: 99, 阿花: 99, 叶师傅: 103, 雷当: 99 }, dealer: 0, counted: "a" });
});

test("重置只把分数设回 100，庄家和已计入的局保留", () => {
  const cleared = clearTotals(saved);
  assert.deepEqual(cleared, { scores: { 你: 100, 阿花: 100, 叶师傅: 100, 雷当: 100 }, dealer: 2, counted: "1-2-3-4" });
  assert.equal(countRound(cleared, "1-2-3-4", [5, -5, 0, 0], 0), cleared, "重置后不会把当前已结束的局重新计入");
});

test("写入 queyou.totals.v2 并能读回；读写失败不报错", t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const store = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  assert.equal(saveTotals(saved), true);
  assert.deepEqual([...store.keys()], [totalsKey]);
  assert.deepEqual(loadTotals(), { totals: saved, warning: "" });

  Object.assign(globalThis, { localStorage: {
    getItem() { throw new DOMException("denied", "SecurityError"); },
    setItem() { throw new DOMException("full", "QuotaExceededError"); },
  } });
  assert.equal(saveTotals(saved), false);
  const loaded = loadTotals();
  assert.deepEqual(loaded.totals, freshTotals);
  assert.match(loaded.warning, /不能读取累计积分/);
});

test("读取：没有 v2 时从 v1 迁移并写入 v2；v2 优先；无效 v1 回到 100 并提示", t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const store = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });

  // 有效 v1：迁移并写入 v2，v1 保留不动（旧版页面只读写 v1）。
  store.set(legacyTotalsKey, JSON.stringify(legacy));
  assert.deepEqual(loadTotals(), { totals: saved, warning: "" });
  assert.deepEqual(JSON.parse(store.get(totalsKey)!), saved);
  assert.equal(store.get(legacyTotalsKey), JSON.stringify(legacy));

  // v2 优先：之后再改 v1 不影响。
  store.set(legacyTotalsKey, JSON.stringify({ ...legacy, scores: { 你: 1, 小林: 1, 老周: 1, 阿晴: 1 } }));
  assert.deepEqual(loadTotals(), { totals: saved, warning: "" });

  // v2 无效：回到 100 并提示，不回退到 v1。
  store.set(totalsKey, '{"scores":{"你":1.5}}');
  const broken = loadTotals();
  assert.deepEqual(broken.totals, freshTotals);
  assert.match(broken.warning, /不能读取累计积分/);

  // 无效 v1：同样回到 100 并提示，不写入 v2。
  store.delete(totalsKey);
  store.set(legacyTotalsKey, '{"scores":{"你":1.5}}');
  const badLegacy = loadTotals();
  assert.deepEqual(badLegacy.totals, freshTotals);
  assert.match(badLegacy.warning, /不能读取累计积分/);
  assert.equal(store.has(totalsKey), false);

  // 有效 v1 但写入 v2 失败（配额满）：仍返回迁移后的累计，本次打开页面期间有效，不提示。
  store.clear();
  store.set(legacyTotalsKey, JSON.stringify(legacy));
  Object.assign(globalThis, { localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem() { throw new DOMException("full", "QuotaExceededError"); },
  } });
  assert.deepEqual(loadTotals(), { totals: saved, warning: "" });
  assert.equal(store.has(totalsKey), false);
  assert.equal(store.get(legacyTotalsKey), JSON.stringify(legacy), "迁移写入失败时旧版 v1 保留不动");
});

test("没有任何存档时 loadTotals 四家 100 不提示；有效存档（含 0 分、负分）原样保留不加 100；各种读不了的情况提示文字相同", t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const store = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  assert.deepEqual(loadTotals(), { totals: freshTotals, warning: "" });
  assert.equal(store.size, 0, "没有存档时不写入");

  const zeros: Totals = { scores: { 你: 0, 阿花: 0, 叶师傅: 0, 雷当: 0 }, dealer: 1, counted: "x" };
  store.set(totalsKey, JSON.stringify(zeros));
  assert.deepEqual(loadTotals(), { totals: zeros, warning: "" });
  store.clear();
  store.set(legacyTotalsKey, JSON.stringify({ scores: { 你: 0, 小林: -3, 老周: 0, 阿晴: 3 }, dealer: 0, counted: "" }));
  assert.deepEqual(loadTotals().totals.scores, { 你: 0, 阿花: -3, 叶师傅: 0, 雷当: 3 }, "v1 迁移不加 100");

  const message = "不能读取累计积分，已从 100 开始。";
  store.clear();
  store.set(legacyTotalsKey, "{");
  assert.equal(loadTotals().warning, message);
  assert.equal(parseLegacyTotals("[]").warning, message);
  Object.assign(globalThis, { localStorage: { getItem() { throw new DOMException("denied", "SecurityError"); } } });
  assert.deepEqual(loadTotals(), { totals: freshTotals, warning: message });
});

test("重置后再计入不会改动 freshTotals", () => {
  const before = structuredClone(freshTotals);
  const next = countRound(clearTotals(saved), "b", [3, -1, -1, -1], 1);
  assert.deepEqual(next.scores, { 你: 103, 阿花: 99, 叶师傅: 99, 雷当: 99 });
  assert.deepEqual(freshTotals, before);
});
