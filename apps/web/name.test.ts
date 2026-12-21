import { test } from "node:test";
import assert from "node:assert/strict";
import { checkName, defaultName, loadName, nameKey, parseName, saveName } from "./name.ts";

test("校验昵称：修剪首尾空格，空回到「你」，按长度 1～8 个字，不能与电脑同名", () => {
  assert.deepEqual(checkName("  小明  "), { name: "小明", error: "" });
  assert.deepEqual(checkName("   "), { name: "你", error: "" });
  assert.deepEqual(checkName(""), { name: "你", error: "" });
  assert.deepEqual(checkName("一二三四五六七八"), { name: "一二三四五六七八", error: "" });
  assert.deepEqual(checkName("  一二三四五六七八  "), { name: "一二三四五六七八", error: "" });
  assert.deepEqual(checkName("你"), { name: "你", error: "" });
  assert.equal(defaultName, "你");
  for (const text of ["一二三四五六七八九", "abcdefghi"]) {
    const checked = checkName(text);
    assert.equal(checked.name, "", text);
    assert.match(checked.error, /1～8/, text);
  }
  for (const bot of ["阿花", "叶师傅", "雷当", " 阿花 "]) {
    const checked = checkName(bot);
    assert.equal(checked.name, "", bot);
    assert.match(checked.error, /已被使用/, bot);
  }
});

test("解析保存的昵称：没有或无效时回到「你」，有效时修剪", () => {
  assert.deepEqual(parseName(null), { name: "你", warning: "" });
  assert.deepEqual(parseName("小明"), { name: "小明", warning: "" });
  assert.deepEqual(parseName("  小明 "), { name: "小明", warning: "" });
  assert.deepEqual(parseName("你"), { name: "你", warning: "" });
  assert.deepEqual(parseName("   "), { name: "你", warning: "" });
  for (const text of ["一二三四五六七八九", "阿花", "叶师傅", "雷当"]) {
    assert.deepEqual(parseName(text), { name: "你", warning: "不能读取昵称，已使用「你」。" }, text);
  }
});

test("写入 queyou.name.v1 并能读回；读写失败回到「你」并返回 false", t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); });
  const store = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } } });
  assert.deepEqual(loadName(), { name: "你", warning: "" });
  assert.equal(saveName("小明"), true);
  assert.deepEqual([...store.keys()], [nameKey]);
  assert.equal(nameKey, "queyou.name.v1");
  assert.deepEqual(loadName(), { name: "小明", warning: "" });
  store.set(nameKey, "阿花");
  assert.deepEqual(loadName(), { name: "你", warning: "不能读取昵称，已使用「你」。" });

  Object.assign(globalThis, { localStorage: {
    getItem() { throw new DOMException("denied", "SecurityError"); },
    setItem() { throw new DOMException("full", "QuotaExceededError"); },
  } });
  assert.equal(saveName("小明"), false);
  assert.deepEqual(loadName(), { name: "你", warning: "不能读取昵称，已使用「你」。" });
});
