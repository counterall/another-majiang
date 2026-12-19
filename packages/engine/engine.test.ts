import assert from "node:assert/strict";
import test from "node:test";
import { deal, tiles } from "./tiles.ts";
import { isStandardWin } from "./win.ts";
import { countFan, settle } from "./score.ts";

test("杠分由其余三家分别支付", () => {
  for (const kind of ["明杠", "补杠"] as const) {
    assert.deepEqual(settle({ kind, seat: 1 }), [-1, 3, -1, -1]);
  }
  assert.deepEqual(settle({ kind: "暗杠", seat: 2 }), [-2, -2, 6, -2]);
});

test("一炮多响分别计分，清一色七对四张算两对，抢杠加番仍封顶", () => {
  const winner = {
    seat: 1, melds: [],
    hand: ["一万", "一万", "一万", "一万", "二万", "二万", "四万", "四万",
      "五万", "五万", "七万", "七万", "九万", "九万"],
  } as const;
  assert.deepEqual(settle({ kind: "自摸", winner }), [-32, 96, -32, -32]);
  assert.deepEqual(settle({ kind: "抢杠胡", payer: 0, winners: [winner, {
    seat: 3, melds: [],
    hand: ["七万", "八万", "九万", "一条", "二条", "三条",
      "一筒", "二筒", "三筒", "东", "东", "东", "中", "中"],
  }] }), [-34, 32, 0, 2]);
});

test("字一色按 3 番，与碰碰胡、七对、抢杠胡或杠上开花叠加仍封顶 5 番", () => {
  const allPungs = {
    seat: 1, melds: [],
    hand: ["东", "东", "东", "南", "南", "南", "西", "西", "西", "北", "北", "北", "中", "中"],
  } as const;
  assert.equal(countFan(allPungs, "自摸"), 4);
  assert.equal(countFan(allPungs, "点炮"), 4);
  assert.equal(countFan(allPungs, "杠上开花"), 5);
  assert.equal(countFan(allPungs, "抢杠胡"), 5);
  assert.deepEqual(settle({ kind: "自摸", winner: allPungs }), [-16, 48, -16, -16]);
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [allPungs] }), [-16, 16, 0, 0]);
  const allPairs = {
    seat: 2, melds: [],
    hand: ["东", "东", "南", "南", "西", "西", "北", "北", "中", "中", "发", "发", "白", "白"],
  } as const;
  assert.equal(countFan(allPairs, "自摸"), 5);
  assert.equal(countFan(allPairs, "抢杠胡"), 5);
  assert.equal(countFan(allPairs, "杠上开花"), 5);
  assert.deepEqual(settle({ kind: "自摸", winner: allPairs }), [-32, -32, 96, -32]);
  // 有副露的字一色也按 3 番，并与碰碰胡叠加。
  const melded = {
    seat: 3,
    melds: [{ kind: "碰", tiles: ["东", "东", "东"] }],
    hand: ["南", "南", "南", "西", "西", "西", "北", "北", "北", "中", "中"],
  } as const;
  assert.equal(countFan(melded, "自摸"), 4);
  assert.equal(countFan(melded, "点炮"), 4);
  assert.equal(countFan(melded, "抢杠胡"), 5);
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [melded] }), [-16, 0, 0, 16]);
  // 杠副露同样计入字牌花色；杠上开花再加一番，封顶 5 番。
  const konged = {
    seat: 3,
    melds: [{ kind: "明杠", tiles: ["东", "东", "东", "东"] }],
    hand: melded.hand,
  } as const;
  assert.equal(countFan(konged, "自摸"), 4);
  assert.equal(countFan(konged, "杠上开花"), 5);
});

test("清一色 3 番、混一色 1 番不变", () => {
  const pure = {
    seat: 0, melds: [],
    hand: ["一万", "二万", "三万", "四万", "五万", "六万", "七万", "八万", "九万",
      "一万", "二万", "三万", "九万", "九万"],
  } as const;
  assert.equal(countFan(pure, "自摸"), 3);
  const mixed = {
    seat: 0, melds: [],
    hand: ["一万", "二万", "三万", "四万", "五万", "六万", "七万", "八万", "九万",
      "东", "东", "东", "九万", "九万"],
  } as const;
  assert.equal(countFan(mixed, "自摸"), 1);
});

test("庄家先出，发牌后每种牌仍各有四张", () => {
  const { hands, wall } = deal(() => 0.37);
  assert.deepEqual(hands.map(hand => hand.length), [14, 13, 13, 13]);
  assert.equal(wall.length, 83);
  const all = [...hands.flat(), ...wall];
  assert.equal(new Set(all).size, 34);
  for (const tile of tiles) assert.equal(all.filter(t => t === tile).length, 4);
});

test("普通胡可重新选择将牌并拆出顺子和刻子", () => {
  assert.ok(isStandardWin([
    "一万", "一万", "二万", "二万", "三万", "三万",
    "七筒", "八筒", "九筒", "发", "发", "发", "白", "白",
  ]));
});

test("副露后只判剩余手牌，不能跨花色或用字牌组成顺子", () => {
  assert.ok(isStandardWin(["七条", "八条", "九条", "中", "中"], 3));
  assert.ok(!isStandardWin(["八万", "九万", "一筒", "中", "中"], 3));
  assert.ok(!isStandardWin(["东", "南", "西", "中", "中"], 3));
  assert.ok(!isStandardWin(["东", "东", "东", "东", "东"], 3));
});
