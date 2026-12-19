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

// getLook 会缓存首次读取的结果，每个用例用带查询参数的地址导入一份新的模块实例。
let instance = 0;
async function freshLook(storage: Partial<Storage>) {
  const meta = { content: "", setAttribute(name: string, value: string) { if (name === "content") this.content = value; } };
  const root = { dataset: {} as Record<string, string> };
  const body = { style: { background: "" } };
  Object.assign(globalThis, {
    localStorage: storage,
    document: { documentElement: root, querySelector: () => meta, body },
  });
  const look: typeof import("./look.ts") = await import(new URL(`./look.ts?instance=${++instance}`, import.meta.url).href);
  return { look, root, meta, body };
}

test("读取存储失败时用默认值，不报错", async t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); Reflect.deleteProperty(globalThis, "document"); });
  const { look } = await freshLook({ getItem() { throw new DOMException("denied", "SecurityError"); } });
  assert.deepEqual(look.getLook(), defaultLook);
});

test("保存失败时本次打开仍然生效，并通知订阅者", async t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); Reflect.deleteProperty(globalThis, "document"); });
  const { look, root, meta, body } = await freshLook({
    getItem: () => null,
    setItem() { throw new DOMException("full", "QuotaExceededError"); },
  });
  let notified = 0;
  look.subscribeLook(() => notified++);
  assert.equal(look.setLook({ theme: "绛紫", tiles: "竹背" }), false);
  assert.deepEqual(look.getLook(), { theme: "绛紫", tiles: "竹背" });
  assert.deepEqual(root.dataset, { theme: "绛紫", tiles: "竹背" });
  assert.equal(meta.content, look.themes.绛紫.meta);
  assert.equal(body.style.background, "var(--bg)", "body 背景应改为跟随主题");
  assert.equal(notified, 1);
});

test("保存成功时写入 queyou.look.v1，并能按同一格式读回", async t => {
  t.after(() => { Reflect.deleteProperty(globalThis, "localStorage"); Reflect.deleteProperty(globalThis, "document"); });
  const saved = new Map<string, string>();
  const { look } = await freshLook({ getItem: key => saved.get(key) ?? null, setItem: (key, value) => { saved.set(key, value); } });
  assert.equal(look.setLook({ theme: "中国红", tiles: "黑金" }), true);
  assert.deepEqual([...saved.keys()], ["queyou.look.v1"]);
  assert.deepEqual(look.parseLook(saved.get("queyou.look.v1")!), { theme: "中国红", tiles: "黑金" });
});
