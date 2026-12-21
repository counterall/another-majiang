import assert from "node:assert/strict";
import test from "node:test";
import { play, startRound, type Action, type Round } from "./round.ts";
import { claimLost } from "./calls.ts";
import { tableView } from "./table.ts";
import type { Seat } from "./score.ts";
import type { Tile } from "./tiles.ts";

const waiting: Tile[] = [
  "三万", "四万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒",
  "七条", "八条", "九条", "中", "中",
];

// 0 号座位打出五万，各座位（1 号座位是我）依次按 moves 应答，比较窗口前后我的视图。
// 响应按优先级依次询问后，我已提交的吃碰杠不会被别家碰杠抢走（被胡会结束一局），
// 所以「被抢」的例子里我没有提交：claimLost 只比较副露，与我是否提交无关。
function claim(hands: Tile[][], moves: [Seat, Action][]) {
  const r: Round = { ...startRound(() => .5), hands, wall: ["北", "白"] };
  play(r, 0, { kind: "出牌", tile: "五万" });
  const window = structuredClone(tableView(r, 1));
  for (const [seat, action] of moves) play(r, seat, action);
  assert.notEqual(r.phase.kind, "响应");
  return claimLost(window, tableView(r, 1));
}

const tenpai: Tile[] = [
  "五万", "五万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒",
  "七条", "八条", "九条", "中", "中",
];

test("吃被碰或明杠抢走时返回抢牌者和动作", () => {
  assert.deepEqual(claim([["五万"], ["三万", "四万"], ["五万", "五万", "东"], []],
    [[2, { kind: "碰" }]]), { seat: 2, kind: "碰" });
  assert.deepEqual(claim([["五万"], ["三万", "四万"], [], ["五万", "五万", "五万", "东"]],
    [[3, { kind: "明杠" }]]), { seat: 3, kind: "明杠" });
});

test("吃成功、其他人选过、被胡（一局结束）时不提示", () => {
  const hands = (): Tile[][] => [["五万"], ["三万", "四万"], ["五万", "五万", "东"], [...waiting]];
  assert.equal(claim(hands(), [[3, { kind: "过" }], [2, { kind: "过" }], [1, { kind: "吃", tile: "三万" }]]), undefined);
  assert.equal(claim(hands(), [[3, { kind: "胡" }]]), undefined);
  // 一炮多响并列：我能胡也能碰，选了碰，对方胡。
  assert.equal(claim([["五万"], [...tenpai], [...waiting], []],
    [[1, { kind: "碰" }], [2, { kind: "胡" }]]), undefined);
});

test("局域网跳过中间状态时仍按副露找出抢牌者", () => {
  // 2 号座位碰后又打出一张、3 号座位已摸牌：只比较副露，不依赖 phase.seat。
  assert.deepEqual(claim([["五万"], ["三万", "四万", "九条"], ["五万", "五万", "东", "南"], []],
    [[2, { kind: "碰" }], [2, { kind: "出牌", tile: "东" }]]), { seat: 2, kind: "碰" });
});

test("明杠被胡（一局结束）时不提示", () => {
  assert.equal(claim([["五万"], ["五万", "五万", "五万", "东"], [...waiting], []],
    [[2, { kind: "胡" }]]), undefined);
});

test("窗口不是响应阶段时不适用", () => {
  const r = startRound(() => .5);
  const view = tableView(r, 1);
  assert.equal(claimLost(view, view), undefined);
});
