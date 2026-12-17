import assert from "node:assert/strict";
import test from "node:test";
import { legalActions, play, startRound, type Round } from "./round.ts";
import { type Tile } from "./tiles.ts";

const waiting: Tile[] = [
  "三万", "四万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒",
  "七条", "八条", "九条", "中", "中",
];

function fixture(hands: Tile[][]): Round {
  return {
    ...startRound(() => 0.5), hands, wall: ["北", "白"],
  };
}

test("先响应的吃不能覆盖碰，重复响应无效", () => {
  const r = fixture([["五万"], ["三万", "四万"], ["五万", "五万", "东"], []]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  play(r, 1, { kind: "吃", tile: "三万" });
  assert.throws(() => play(r, 1, { kind: "过" }));
  play(r, 2, { kind: "碰" });
  assert.deepEqual(r.hands[1], ["三万", "四万"]);
  assert.deepEqual(legalActions(r, 2), [{ kind: "出牌", tile: "东" }]);
  assert.equal(r.melds[2][0].kind, "碰");
});

test("一炮多响优先于明杠，胡牌次序不影响结果", () => {
  const r = fixture([["五万"], [...waiting], ["五万", "五万", "五万"], [...waiting]]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  play(r, 2, { kind: "明杠" });
  play(r, 3, { kind: "胡" });
  play(r, 1, { kind: "胡" });
  assert.deepEqual(r.scores, [-2, 1, 0, 1]);
  assert.deepEqual(r.phase, { kind: "结束", result: "点炮", payer: 0, winners: [1, 3], tile: "五万" });
});

test("补杠被抢保留原碰且不收杠分，无人抢才从牌尾补牌", () => {
  const r = fixture([["五万"], [...waiting], [], []]);
  r.melds[0].push({ kind: "碰", tiles: ["五万", "五万", "五万"] });
  play(r, 0, { kind: "补杠", tile: "五万" });
  assert.deepEqual(r.scores, [0, 0, 0, 0]);
  const passed = structuredClone(r);
  play(r, 1, { kind: "胡" });
  assert.equal(r.melds[0][0].kind, "碰");
  assert.deepEqual(r.scores, [-2, 2, 0, 0]);
  play(passed, 1, { kind: "过" });
  assert.equal(passed.melds[0][0].kind, "补杠");
  assert.deepEqual(passed.scores, [3, -1, -1, -1]);
  assert.deepEqual(passed.hands[0], ["白"]);
});

test("暗杠后最后一张可杠上开花，打出后只能胡或过，流局保留杠分", () => {
  const r = fixture([
    ["东", "东", "东", "东", "三万", "四万", "一条", "二条", "三条",
      "四条", "五条", "六条", "发", "发"],
    [...waiting], ["五万", "五万"], [],
  ]);
  r.wall = ["五万"];
  play(r, 0, { kind: "暗杠", tile: "东" });
  const won = structuredClone(r);
  play(won, 0, { kind: "自摸" });
  assert.deepEqual(won.scores, [12, -4, -4, -4]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), [{ kind: "胡" }, { kind: "过" }]);
  assert.deepEqual(legalActions(r, 2), []);
  play(r, 1, { kind: "过" });
  assert.deepEqual(r.phase, { kind: "结束", result: "流局" });
  assert.deepEqual(r.scores, [6, -2, -2, -2]);
});

test("从发牌到流局，逐轮摸打并保留全部 136 张牌", () => {
  const r = startRound(() => 0.37);
  for (let i = 0; i < 84; i++) {
    const seat = ([0, 1, 2, 3] as const)[i % 4];
    play(r, seat, { kind: "出牌", tile: r.hands[seat][13] });
    for (const s of [0, 1, 2, 3] as const) {
      if (legalActions(r, s).some(a => a.kind === "过")) play(r, s, { kind: "过" });
    }
  }
  assert.deepEqual(r.phase, { kind: "结束", result: "流局" });
  assert.equal(r.rivers.flat().length + r.hands.flat().length, 136);
  assert.throws(() => play(r, 0, { kind: "出牌", tile: r.hands[0][0] }));
});
