import test from "node:test";
import assert from "node:assert/strict";
import { legalActions, startRound } from "../engine/round.ts";
import { advance, nextSeat } from "./single.ts";

test("单机模式等待真人响应，电脑不能替真人出牌", () => {
  const round = startRound(() => 0.37);
  round.hands[0] = ["一万", "二万"];
  round.hands[3] = ["东", "东"];
  round.hands[2] = [];
  round.hands[1] = ["三万", "三万"];
  round.phase = { kind: "响应", seat: 3, tile: "三万", source: "出牌", replies: {} };
  assert.throws(() => advance(round, 0));
  const passed = advance(round, 0, { kind: "过" });
  assert.equal(nextSeat(round), 0);
  assert.equal(nextSeat(passed), 1);
});

test("真人摸切与三家电脑交替至结算", () => {
  let round = startRound(() => 0.38);
  for (let i = 0; i < 500; i++) {
    const seat = nextSeat(round);
    if (seat === undefined) break;
    const choices = legalActions(round, 0);
    const action = choices.find(a => a.kind === "过") ?? choices[0];
    round = advance(round, seat, action);
  }
  assert.equal(round.phase.kind, "结束");
});

test("电脑坐庄时由电脑先行动，真人拿 13 张", () => {
  const round = startRound(() => 0.37, 3);
  assert.equal(round.hands[0].length, 13);
  assert.equal(nextSeat(round), 3);
  assert.throws(() => advance(round, 0, { kind: "出牌", tile: round.hands[0][0] }));
  const next = advance(round, 3);
  assert.equal(next.hands[3].length, 13);
  assert.notEqual(next.phase.kind, "结束");
});
