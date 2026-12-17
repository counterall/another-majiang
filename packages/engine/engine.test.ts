import assert from "node:assert/strict";
import test from "node:test";
import { deal, tiles } from "./tiles.ts";
import { isStandardWin } from "./win.ts";
import { settle } from "./score.ts";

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
