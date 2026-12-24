import assert from "node:assert/strict";
import test from "node:test";
import { legalActions, nextDealer, play, startRound, type Round } from "./round.ts";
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

// 能胡也能碰五万的听牌手牌（五万对子 + 一二三筒、四五六筒、七八九条、中中）。
const both: Tile[] = [
  "五万", "五万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒",
  "七条", "八条", "九条", "中", "中",
];
const chi = [{ kind: "吃", tile: "三万" }, { kind: "过" }];
// 下家听牌时既能胡也能吃：按最高一项比较，吃不单独过滤。
const winOrChi = [{ kind: "胡" }, { kind: "吃", tile: "三万" }, { kind: "过" }];

test("吃要等能碰的人先回答：碰家过后吃才出现，重复响应无效", () => {
  const r = fixture([["五万"], ["三万", "四万"], ["五万", "五万", "东"], []]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), []);
  assert.throws(() => play(r, 1, { kind: "吃", tile: "三万" }));
  assert.deepEqual(legalActions(r, 2), [{ kind: "碰" }, { kind: "过" }]);
  play(r, 2, { kind: "过" });
  assert.throws(() => play(r, 2, { kind: "过" }));
  assert.deepEqual(legalActions(r, 1), chi);
  play(r, 1, { kind: "吃", tile: "三万" });
  assert.equal(r.melds[1][0].kind, "吃");
});

test("碰家碰了，吃方始终没有选项（视为已过），窗口直接结算", () => {
  const r = fixture([["五万"], ["三万", "四万"], ["五万", "五万", "东"], []]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  play(r, 2, { kind: "碰" });
  assert.deepEqual(r.hands[1], ["三万", "四万"]);
  assert.deepEqual(legalActions(r, 2), [{ kind: "出牌", tile: "东" }]);
  assert.equal(r.melds[2][0].kind, "碰");
});

test("吃和碰都要等能胡的人先回答", () => {
  const r = fixture([["五万"], ["三万", "四万"], ["五万", "五万", "东"], [...waiting]]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), []);
  assert.deepEqual(legalActions(r, 2), []);
  assert.deepEqual(legalActions(r, 3), [{ kind: "胡" }, { kind: "过" }]);
  play(r, 3, { kind: "过" });
  assert.deepEqual(legalActions(r, 1), []);
  assert.deepEqual(legalActions(r, 2), [{ kind: "碰" }, { kind: "过" }]);
  play(r, 2, { kind: "过" });
  assert.deepEqual(legalActions(r, 1), chi);
  // 胡家胡了：碰和吃都不再出现，一局直接结束。
  const won = fixture([["五万"], ["三万", "四万"], ["五万", "五万", "东"], [...waiting]]);
  play(won, 0, { kind: "出牌", tile: "五万" });
  play(won, 3, { kind: "胡" });
  assert.deepEqual(won.phase, { kind: "结束", result: "点炮", payer: 0, winners: [3], tile: "五万" });
});

test("一炮多响同时询问，优先于明杠，胡牌次序不影响结果", () => {
  const r = fixture([["五万"], [...waiting], ["五万", "五万", "五万"], [...waiting]]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), winOrChi);
  assert.deepEqual(legalActions(r, 3), [{ kind: "胡" }, { kind: "过" }]);
  assert.deepEqual(legalActions(r, 2), []);
  play(r, 3, { kind: "胡" });
  assert.deepEqual(legalActions(r, 1), winOrChi);
  play(r, 1, { kind: "胡" });
  assert.deepEqual(r.scores, [-4, 3, -2, 3]);
  assert.deepEqual(r.phase, { kind: "结束", result: "点炮", payer: 0, winners: [1, 3], tile: "五万" });
});

test("自己能胡能碰、对方能胡：同时询问，对方胡后列表不变，选碰被胡压过", () => {
  const r = fixture([["五万"], [...waiting], [...both], []]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  const mine = [{ kind: "胡" }, { kind: "碰" }, { kind: "过" }];
  assert.deepEqual(legalActions(r, 2), mine);
  assert.deepEqual(legalActions(r, 1), winOrChi);
  play(r, 1, { kind: "胡" });
  assert.deepEqual(legalActions(r, 2), mine);
  play(r, 2, { kind: "碰" });
  assert.deepEqual(r.melds[2], []);
  assert.deepEqual(r.phase, { kind: "结束", result: "点炮", payer: 0, winners: [1], tile: "五万" });
});

test("明杠与吃：吃要等能杠的人先回答，杠了吃方没有选项", () => {
  const hands = (): Tile[][] => [["五万"], ["三万", "四万"], ["五万", "五万", "五万", "东"], []];
  const r = fixture(hands());
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), []);
  assert.deepEqual(legalActions(r, 2), [{ kind: "碰" }, { kind: "明杠" }, { kind: "过" }]);
  play(r, 2, { kind: "明杠" });
  assert.deepEqual(r.hands[1], ["三万", "四万"]);
  assert.equal(r.melds[2][0].kind, "明杠");
  assert.deepEqual(r.phase, { kind: "出牌", seat: 2, source: "杠后" });
  const passed = fixture(hands());
  play(passed, 0, { kind: "出牌", tile: "五万" });
  play(passed, 2, { kind: "过" });
  assert.deepEqual(legalActions(passed, 1), chi);
});

test("能胡也能吃的下家先被询问；选吃后碰家才被询问，碰压过吃", () => {
  const hands = (): Tile[][] => [["五万"], [...waiting], ["五万", "五万", "东"], []];
  const r = fixture(hands());
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), winOrChi);
  assert.deepEqual(legalActions(r, 2), []);
  play(r, 1, { kind: "吃", tile: "三万" });
  assert.equal(r.phase.kind, "响应");
  assert.deepEqual(legalActions(r, 2), [{ kind: "碰" }, { kind: "过" }]);
  const passed = structuredClone(r);
  play(r, 2, { kind: "碰" });
  assert.deepEqual(r.melds[1], []);
  assert.equal(r.melds[2][0].kind, "碰");
  play(passed, 2, { kind: "过" });
  assert.equal(passed.melds[1][0].kind, "吃");
  // 能胡的下家选过：碰家照常被询问。
  const declined = fixture(hands());
  play(declined, 0, { kind: "出牌", tile: "五万" });
  play(declined, 1, { kind: "过" });
  assert.deepEqual(legalActions(declined, 2), [{ kind: "碰" }, { kind: "过" }]);
});

test("列表给出后在本座位回答前不变：两家胡依次回答时碰家一直没有选项", () => {
  const r = fixture([["五万"], [...waiting], ["五万", "五万", "东"], [...waiting]]);
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), winOrChi);
  assert.deepEqual(legalActions(r, 3), [{ kind: "胡" }, { kind: "过" }]);
  assert.deepEqual(legalActions(r, 2), []);
  play(r, 3, { kind: "过" });
  assert.deepEqual(legalActions(r, 1), winOrChi);
  assert.deepEqual(legalActions(r, 2), []);
  play(r, 1, { kind: "过" });
  assert.deepEqual(legalActions(r, 2), [{ kind: "碰" }, { kind: "过" }]);
  play(r, 2, { kind: "碰" });
  assert.equal(r.melds[2][0].kind, "碰");
});

test("牌墙空时最后一张只能胡，没有碰吃，也不因他家胡挡住", () => {
  const r = fixture([["五万"], ["三万", "四万"], ["五万", "五万", "东"], [...waiting]]);
  r.wall = [];
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(legalActions(r, 1), []);
  assert.deepEqual(legalActions(r, 2), []);
  assert.deepEqual(legalActions(r, 3), [{ kind: "胡" }, { kind: "过" }]);
  play(r, 3, { kind: "过" });
  assert.deepEqual(r.phase, { kind: "结束", result: "流局" });
});

test("补杠被抢保留原碰且不收杠分，无人抢才从牌尾补牌", () => {
  const r = fixture([["五万"], [...waiting], [], []]);
  r.melds[0].push({ kind: "碰", tiles: ["五万", "五万", "五万"] });
  play(r, 0, { kind: "补杠", tile: "五万" });
  assert.deepEqual(r.scores, [0, 0, 0, 0]);
  const passed = structuredClone(r);
  play(r, 1, { kind: "胡" });
  assert.equal(r.melds[0][0].kind, "碰");
  assert.deepEqual(r.scores, [-4, 8, -2, -2]);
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
  assert.deepEqual(won.scores, [18, -6, -6, -6]);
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
    // 按优先级依次询问：优先的人过了，后面的人才有选项。
    while (r.phase.kind === "响应") {
      const s = ([0, 1, 2, 3] as const).find(s => legalActions(r, s).length)!;
      play(r, s, { kind: "过" });
    }
  }
  assert.deepEqual(r.phase, { kind: "结束", result: "流局" });
  assert.equal(r.rivers.flat().length + r.hands.flat().length, 136);
  assert.throws(() => play(r, 0, { kind: "出牌", tile: r.hands[0][0] }));
});

test("庄家拿 14 张并先行动，dealer = 0 时发牌结果不变", () => {
  const base = startRound(() => 0.37);
  assert.equal(base.dealer, 0);
  assert.deepEqual(startRound(() => 0.37, 0), base);
  const r = startRound(() => 0.37, 2);
  assert.deepEqual(r.hands.map(h => h.length), [13, 13, 14, 13]);
  assert.deepEqual(r.phase, { kind: "出牌", seat: 2, source: "摸牌" });
  assert.equal(r.dealer, 2);
  // 洗牌顺序与庄家无关：前 13 张相同，第 14 张改发给庄家。
  assert.deepEqual(r.hands[2].slice(0, 13), base.hands[2]);
  assert.equal(r.hands[2][13], base.hands[0][13]);
  assert.deepEqual(r.wall, base.wall);
});

test("庄家胡牌连庄，否则（包括流局）下家坐庄", () => {
  const r = startRound(() => 0.5, 1);
  const end = (phase: Round["phase"]) => nextDealer({ ...r, phase });
  assert.equal(end({ kind: "结束", result: "自摸", winner: 1 }), 1);
  assert.equal(end({ kind: "结束", result: "杠上开花", winner: 1 }), 1);
  assert.equal(end({ kind: "结束", result: "自摸", winner: 3 }), 2);
  assert.equal(end({ kind: "结束", result: "点炮", payer: 0, winners: [1], tile: "五万" }), 1);
  assert.equal(end({ kind: "结束", result: "点炮", payer: 1, winners: [2], tile: "五万" }), 2);
  assert.equal(end({ kind: "结束", result: "点炮", payer: 0, winners: [3, 1], tile: "五万" }), 1);
  assert.equal(end({ kind: "结束", result: "点炮", payer: 1, winners: [2, 3], tile: "五万" }), 2);
  assert.equal(end({ kind: "结束", result: "抢杠胡", payer: 2, winners: [1], tile: "五万" }), 1);
  assert.equal(end({ kind: "结束", result: "抢杠胡", payer: 1, winners: [0], tile: "五万" }), 2);
  assert.equal(end({ kind: "结束", result: "流局" }), 2);
  assert.equal(nextDealer({ ...r, dealer: 3, phase: { kind: "结束", result: "流局" } }), 0);
});
