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

// 0 号座位打出五万，1 号座位（我）提交 mine，其他座位依次按 others 应答。
function claim(hands: Tile[][], mine: Action, others: [Seat, Action][]) {
  const r: Round = { ...startRound(() => .5), hands, wall: ["北", "白"] };
  play(r, 0, { kind: "出牌", tile: "五万" });
  const window = structuredClone(tableView(r, 1));
  play(r, 1, mine);
  for (const [seat, action] of others) play(r, seat, action);
  assert.notEqual(r.phase.kind, "响应");
  return claimLost(window, tableView(r, 1));
}

test("吃被碰或明杠抢走时返回抢牌者和动作", () => {
  assert.deepEqual(claim([["五万"], ["三万", "四万"], ["五万", "五万", "东"], []],
    { kind: "吃", tile: "三万" }, [[2, { kind: "碰" }]]), { seat: 2, kind: "碰" });
  assert.deepEqual(claim([["五万"], ["三万", "四万"], [], ["五万", "五万", "五万", "东"]],
    { kind: "吃", tile: "三万" }, [[3, { kind: "明杠" }]]), { seat: 3, kind: "明杠" });
});

test("吃成功、其他人选过、被胡（一局结束）时不提示", () => {
  const hands = (): Tile[][] => [["五万"], ["三万", "四万"], ["五万", "五万", "东"], [...waiting]];
  assert.equal(claim(hands(), { kind: "吃", tile: "三万" }, [[2, { kind: "过" }], [3, { kind: "过" }]]), undefined);
  assert.equal(claim(hands(), { kind: "吃", tile: "三万" }, [[2, { kind: "碰" }], [3, { kind: "胡" }]]), undefined);
  assert.equal(claim([["五万"], ["五万", "五万", "东"], [...waiting], []],
    { kind: "碰" }, [[2, { kind: "胡" }]]), undefined);
});

test("局域网跳过中间状态时仍按副露找出抢牌者", () => {
  // 2 号座位碰后又打出一张、3 号座位已摸牌：只比较副露，不依赖 phase.seat。
  assert.deepEqual(claim([["五万"], ["三万", "四万", "九条"], ["五万", "五万", "东", "南"], []],
    { kind: "吃", tile: "三万" }, [[2, { kind: "碰" }], [2, { kind: "出牌", tile: "东" }]]), { seat: 2, kind: "碰" });
});

test("明杠被胡（一局结束）时不提示", () => {
  assert.equal(claim([["五万"], ["五万", "五万", "五万", "东"], [...waiting], []],
    { kind: "明杠" }, [[2, { kind: "胡" }]]), undefined);
});

test("窗口不是响应阶段时不适用", () => {
  const r = startRound(() => .5);
  const view = tableView(r, 1);
  assert.equal(claimLost(view, view), undefined);
});
