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

test("一炮多响分别计分（旁观者对每个胡家各付一份），清一色七对四张算两对，抢杠加番仍封顶", () => {
  const winner = {
    seat: 1, melds: [],
    hand: ["一万", "一万", "一万", "一万", "二万", "二万", "四万", "四万",
      "五万", "五万", "七万", "七万", "九万", "九万"],
  } as const;
  assert.deepEqual(settle({ kind: "自摸", winner }), [-64, 192, -64, -64]);
  assert.deepEqual(settle({ kind: "抢杠胡", payer: 0, winners: [winner, {
    seat: 3, melds: [],
    hand: ["七万", "八万", "九万", "一条", "二条", "三条",
      "一筒", "二筒", "三筒", "东", "东", "东", "中", "中"],
  }] }), [-68, 96, -34, 6]);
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
  assert.deepEqual(settle({ kind: "自摸", winner: allPungs }), [-32, 96, -32, -32]);
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [allPungs] }), [-32, 64, -16, -16]);
  const allPairs = {
    seat: 2, melds: [],
    hand: ["东", "东", "南", "南", "西", "西", "北", "北", "中", "中", "发", "发", "白", "白"],
  } as const;
  assert.equal(countFan(allPairs, "自摸"), 5);
  assert.equal(countFan(allPairs, "抢杠胡"), 5);
  assert.equal(countFan(allPairs, "杠上开花"), 5);
  assert.deepEqual(settle({ kind: "自摸", winner: allPairs }), [-64, -64, 192, -64]);
  // 有副露的字一色也按 3 番，并与碰碰胡叠加。
  const melded = {
    seat: 3,
    melds: [{ kind: "碰", tiles: ["东", "东", "东"] }],
    hand: ["南", "南", "南", "西", "西", "西", "北", "北", "北", "中", "中"],
  } as const;
  assert.equal(countFan(melded, "自摸"), 4);
  assert.equal(countFan(melded, "点炮"), 4);
  assert.equal(countFan(melded, "抢杠胡"), 5);
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [melded] }), [-32, -16, -16, 64]);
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

test("新付分表：点炮者付 2 倍底分、旁观者付 1 倍、另一胡家不付；自摸三家各付 2 倍", () => {
  const plain = ["一万", "二万", "三万", "四条", "五条", "六条", "七筒", "八筒", "九筒",
    "二万", "三万", "四万", "东", "东"] as const;
  const a = { seat: 1, melds: [], hand: plain } as const;
  const b = { seat: 3, melds: [], hand: plain } as const;
  assert.equal(countFan(a, "点炮"), 0);
  // 0 番单响：点炮者 −2，旁观者各 −1，胡家 +4。
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [a] }), [-2, 4, -1, -1]);
  // 0 番双响：每个胡家各算一份，点炮者 −2×2，没胡的那家 −1×2，两个胡家各 +3；胡家顺序不影响结果。
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [a, b] }), [-4, 3, -2, 3]);
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [b, a] }), [-4, 3, -2, 3]);
  // 抢杠胡加 1 番：被抢杠的人按点炮者付。
  assert.deepEqual(settle({ kind: "抢杠胡", payer: 2, winners: [a] }), [-2, 8, -4, -2]);
  // 番数不同的双响，顺序同样不影响。
  const pure = { seat: 2, melds: [], hand: ["一万", "二万", "三万", "四万", "五万", "六万",
    "七万", "八万", "九万", "二万", "三万", "四万", "五万", "五万"] } as const;
  assert.equal(countFan(pure, "点炮"), 3);
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [a, pure] }), [-18, 3, 24, -9]);
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [pure, a] }), [-18, 3, 24, -9]);
  // 自摸 / 杠上开花：三家各付 2 倍底分。
  assert.deepEqual(settle({ kind: "自摸", winner: a }), [-2, 6, -2, -2]);
  assert.deepEqual(settle({ kind: "杠上开花", winner: a }), [-4, 12, -4, -4]);
  for (const result of [settle({ kind: "点炮", payer: 0, winners: [a, pure] }), settle({ kind: "自摸", winner: pure })]) {
    assert.equal(result.reduce((x, y) => x + y), 0);
  }
});

test("胡牌座位重复或点炮者自己胡时报错", () => {
  const a = { seat: 1, melds: [], hand: ["一万", "二万", "三万", "四条", "五条", "六条", "七筒", "八筒", "九筒",
    "二万", "三万", "四万", "东", "东"] } as const;
  assert.throws(() => settle({ kind: "点炮", payer: 0, winners: [a, a] }), /胡牌座位冲突/);
  assert.throws(() => settle({ kind: "点炮", payer: 1, winners: [a] }), /胡牌座位冲突/);
  assert.throws(() => settle({ kind: "点炮", payer: 1, winners: [] }), /缺少胡牌玩家/);
});

test("三响没有旁观者，点炮者对每个胡家付 2 倍；任意点炮者与胡家组合都零和且与顺序无关", () => {
  const plain = ["一万", "二万", "三万", "四条", "五条", "六条", "七筒", "八筒", "九筒",
    "二万", "三万", "四万", "东", "东"] as const;
  const pure = ["一万", "二万", "三万", "四万", "五万", "六万",
    "七万", "八万", "九万", "二万", "三万", "四万", "五万", "五万"] as const;
  const at = (seat: 0 | 1 | 2 | 3, hand: typeof plain | typeof pure) => ({ seat, melds: [], hand });
  // 0 番三响：点炮者 −2×3，三个胡家各 +2。
  assert.deepEqual(settle({ kind: "点炮", payer: 0, winners: [at(1, plain), at(2, plain), at(3, plain)] }), [-6, 2, 2, 2]);
  // 抢杠胡（各 +1 番，底分 2）双响：被抢杠者 −4×2，旁观者 −2×2，胡家各 +6。
  assert.deepEqual(settle({ kind: "抢杠胡", payer: 3, winners: [at(0, plain), at(2, plain)] }), [6, -4, 6, -8]);
  for (const payer of [0, 1, 2, 3] as const) {
    const others = ([0, 1, 2, 3] as const).filter(s => s !== payer);
    for (let mask = 1; mask < 8; mask++) {
      const winners = others.filter((_, i) => mask & (1 << i)).map((s, i) => at(s, i % 2 ? pure : plain));
      for (const kind of ["点炮", "抢杠胡"] as const) {
        const result = settle({ kind, payer, winners });
        assert.equal(result.reduce((x, y) => x + y), 0);
        assert.deepEqual(settle({ kind, payer, winners: [...winners].reverse() }), result);
        assert.ok(result[payer] < 0);
        for (const w of winners) assert.ok(result[w.seat] > 0);
      }
    }
  }
});
