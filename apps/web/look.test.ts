import { test } from "node:test";
import assert from "node:assert/strict";
import { blessings, defaultLook, parseLook, pickBlessing, themeNames, tileNames } from "./look.ts";

test("没有保存过外观时用默认值", () => {
  assert.deepEqual(parseLook(null), defaultLook);
  assert.deepEqual(defaultLook, { theme: "翡翠绿", tiles: "象牙翡翠" });
});

test("读回保存的外观", () => {
  for (const theme of themeNames) for (const tiles of tileNames) {
    assert.deepEqual(parseLook(JSON.stringify({ theme, tiles })), { theme, tiles });
  }
});

test("主题与牌型分别校验，只重置无效的一项", () => {
  assert.deepEqual(parseLook('{"theme":"中国红","tiles":"金镶玉"}'), { theme: "中国红", tiles: "象牙翡翠" });
  assert.deepEqual(parseLook('{"theme":"蓝","tiles":"黑金"}'), { theme: "翡翠绿", tiles: "黑金" });
  assert.deepEqual(parseLook('{"theme":"toString","tiles":"constructor"}'), defaultLook);
  assert.deepEqual(parseLook('{"theme":1}'), defaultLook);
});

test("无效 JSON 或非对象时回到默认值", () => {
  for (const text of ["{", "", "null", "42", '"中国红"', "[]"]) assert.deepEqual(parseLook(text), defaultLook);
});

test("吉祥话共 10 句，每句四字，抽取不使用 Math.random", () => {
  assert.equal(blessings.length, 10);
  assert.ok(blessings.every(b => [...b].length === 4));
  const random = Math.random;
  Math.random = () => { throw new Error("不应调用 Math.random"); };
  try {
    for (let i = 0; i < 50; i++) assert.ok(blessings.includes(pickBlessing()));
  } finally {
    Math.random = random;
  }
});
