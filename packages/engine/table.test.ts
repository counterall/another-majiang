import test from "node:test";
import assert from "node:assert/strict";
import { startRound } from "./round.ts";
import { tableView } from "./table.ts";
import { publicCalls } from "./calls.ts";

test("出牌只报一次，响应期间不报过或未裁决的碰，一炮多响逐家报胡", () => {
  const r = startRound(() => .5);
  const start = structuredClone(tableView(r, 0));
  r.phase = { kind: "响应", seat: 0, source: "出牌", tile: "白", replies: {} };
  const pending = structuredClone(tableView(r, 0));
  assert.deepEqual(publicCalls(start, pending), [{ seat: 0, phrase: "白" }]);
  r.phase.replies[1] = { kind: "碰" };
  assert.deepEqual(publicCalls(pending, tableView(r, 0)), []);
  r.phase.replies[1] = { kind: "过" };
  r.rivers[0].push("白");
  r.phase = { kind: "出牌", seat: 1, source: "摸牌" };
  assert.deepEqual(publicCalls(pending, tableView(r, 0)), []);
  r.phase = { kind: "结束", result: "点炮", payer: 0, tile: "白", winners: [2, 3] };
  assert.deepEqual(publicCalls(pending, tableView(r, 0)), [{ seat: 2, phrase: "胡" }, { seat: 3, phrase: "胡" }]);
});

test("暗杠不读牌名，补杠须等副露生效", () => {
  const r = startRound(() => .5);
  const before = structuredClone(tableView(r, 0));
  r.melds[1].push({ kind: "暗杠", tiles: ["东", "东", "东", "东"] });
  assert.deepEqual(publicCalls(before, tableView(r, 0)), [{ seat: 1, phrase: "暗杠" }]);
  r.melds[2].push({ kind: "碰", tiles: ["西", "西", "西"] });
  const pong = structuredClone(tableView(r, 0));
  r.phase = { kind: "响应", seat: 2, source: "补杠", tile: "西", replies: {} };
  const pending = structuredClone(tableView(r, 0));
  assert.deepEqual(publicCalls(pong, pending), []);
  r.melds[2][0] = { kind: "补杠", tiles: ["西", "西", "西", "西"] };
  r.phase = { kind: "出牌", seat: 2, source: "杠后" };
  assert.deepEqual(publicCalls(pending, tableView(r, 0)), [{ seat: 2, phrase: "补杠" }]);
});

test("联机座位只能看到自己手牌、公开牌与自己的响应选项", () => {
  const r = startRound(() => .5);
  r.phase = { kind: "响应", seat: 0, source: "出牌", tile: "白", replies: {} };
  r.melds[2].push({ kind: "暗杠", tiles: ["东", "东", "东", "东"] });
  const view = structuredClone(tableView(r, 1));
  r.hands[2].reverse();
  r.wall.reverse();
  r.phase.replies[2] = { kind: "过" };
  r.melds[2][0] = { kind: "暗杠", tiles: ["西", "西", "西", "西"] };
  assert.deepEqual(tableView(r, 1), view);
  assert.deepEqual(view.hand, r.hands[1]);
  assert.equal(view.melds[2][0], null);
});
