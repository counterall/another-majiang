import test from "node:test";
import assert from "node:assert/strict";
import { legalActions, play, startRound } from "../engine/round.ts";
import { advance, nextSeat, thinkingDelay } from "./single.ts";

test("电脑响应立即应答，出牌仍有思考时间", () => {
  for (const source of ["出牌", "补杠"] as const) {
    assert.equal(thinkingDelay({ kind: "响应", seat: 1, tile: "三万", source, replies: {} }), 0);
  }
  assert.equal(thinkingDelay({ kind: "结束", result: "流局" }), 0);
  for (const source of ["摸牌", "杠后", "吃碰"] as const) {
    const delay = thinkingDelay({ kind: "出牌", seat: 1, source });
    assert.ok(delay >= 900 && delay < 4000, `${source} ${delay}`);
  }
});

test("响应按优先级依次询问：能碰的电脑先回答，过后才等真人吃，电脑不能替真人出牌", () => {
  const round = startRound(() => 0.37);
  round.hands[0] = ["一万", "二万"];
  round.hands[3] = ["东", "东"];
  round.hands[2] = [];
  round.hands[1] = ["三万", "三万"];
  round.phase = { kind: "响应", seat: 3, tile: "三万", source: "出牌", replies: {} };
  assert.equal(nextSeat(round), 1);
  assert.deepEqual(legalActions(round, 0), []);
  assert.throws(() => advance(round, 0, { kind: "过" }));
  const passed = structuredClone(round);
  play(passed, 1, { kind: "过" });
  assert.equal(nextSeat(passed), 0);
  assert.throws(() => advance(passed, 0));
  const chi = advance(passed, 0, { kind: "吃", tile: "一万" });
  assert.deepEqual(chi.phase, { kind: "出牌", seat: 0, source: "吃碰" });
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
