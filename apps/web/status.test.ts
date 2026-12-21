import { test } from "node:test";
import assert from "node:assert/strict";
import { statusText } from "./status.ts";

const names = ["房主", "阿花", "叶师傅", "雷当"];

test("补杠等待抢杠时只改补杠者自己的状态文字", () => {
  const phase = { kind: "响应", seat: 0, source: "补杠", tile: "五万" } as const;
  // 补杠者自己没有按钮：显示自己补的牌，而不是「轮到你出牌」。
  assert.equal(statusText(phase, 0, names, false, false), "房主补杠 · 五万");
  // 不能抢的其他座位保持思考中，不泄露有人在等抢杠。
  assert.equal(statusText(phase, 1, names, false, false), "房主思考中…");
  assert.equal(statusText(phase, 2, names, false, false), "房主思考中…");
  // 能抢的座位有胡/过按钮，显示通用响应行。
  assert.equal(statusText(phase, 3, names, true, false), "房主补杠 · 五万");
  // 补杠者不是 0 号座位时同样显示补杠者自己的名字。
  const other = { kind: "响应", seat: 2, source: "补杠", tile: "三筒" } as const;
  assert.equal(statusText(other, 2, names, false, false), "叶师傅补杠 · 三筒");
  assert.equal(statusText(other, 0, names, false, false), "叶师傅思考中…");
  assert.equal(statusText(other, 1, names, true, false), "叶师傅补杠 · 三筒");
  // 单机模式自己的名字是「你」：调用方把自己座位换成「你」，不显示昵称。
  const single = ["你", "阿花", "叶师傅", "雷当"];
  assert.equal(statusText(phase, 0, single, false, false), "你补杠 · 五万");
});

test("出牌响应、出牌、摸牌与结束状态保持不变", () => {
  const discard = { kind: "响应", seat: 1, source: "出牌", tile: "三万" } as const;
  assert.equal(statusText(discard, 2, names, false, false), "轮到你出牌");
  assert.equal(statusText(discard, 0, names, false, false), "叶师傅思考中…");
  assert.equal(statusText(discard, 2, names, true, false), "阿花出牌 · 三万");
  // 自己座位在名字数组里是「你」时，响应行也显示「你」。
  const self = ["房主", "你", "叶师傅", "雷当"];
  assert.equal(statusText(discard, 1, self, true, false), "你出牌 · 三万");
  const play = { kind: "出牌", seat: 3, source: "摸牌" } as const;
  assert.equal(statusText(play, 3, names, false, true), "轮到你出牌");
  assert.equal(statusText(play, 0, names, false, false), "雷当思考中…");
  assert.equal(statusText({ kind: "结束", result: "流局" }, 0, names, false, false), "流局");
});
