import { test } from "node:test";
import assert from "node:assert/strict";
import { popCalls } from "./callPop.ts";
import type { TableView } from "../../packages/engine/table.ts";

const none = [[], [], [], []] as TableView["melds"];

function view(phase: TableView["phase"], melds: TableView["melds"] = none): TableView {
  return {
    me: 0, phase, actions: [], hand: [], remaining: 60, counts: [13, 13, 13, 13],
    rivers: [[], [], [], []], scores: [0, 0, 0, 0], dealer: 0, melds, latest: null, reveal: [],
  };
}

const playing = (): TableView => view({ kind: "出牌", seat: 0, source: "摸牌" });

test("吃、碰、明杠、暗杠、补杠分别映射为吃、碰、杠", () => {
  const before = playing();
  const melds = (groups: TableView["melds"], phase?: TableView["phase"]) =>
    view(phase ?? { kind: "出牌", seat: 1, source: "摸牌" }, groups);
  const withMeld = (seat: 0 | 1 | 2 | 3, group: TableView["melds"][number][number], phase?: TableView["phase"]) =>
    melds(none.map((m, s) => s === seat ? [group] : m) as TableView["melds"], phase);
  assert.deepEqual(popCalls(before, withMeld(0, ["三万", "四万", "五万"])), [{ seat: 0, text: "吃", kind: "text" }]);
  assert.deepEqual(popCalls(before, withMeld(2, ["五万", "五万", "五万"])), [{ seat: 2, text: "碰", kind: "text" }]);
  // 明杠发生在别家出牌的响应窗口之后：新视图是杠牌者自己杠后出牌。
  const window = view({ kind: "响应", seat: 0, source: "出牌", tile: "五万" });
  const konged = { kind: "出牌", seat: 3, source: "杠后" } as const;
  assert.deepEqual(popCalls(window, withMeld(3, ["五万", "五万", "五万", "五万"], konged)),
    [{ seat: 3, text: "杠", kind: "text" }]);
  // 自己视角的暗杠在 tableView 中可见（4 张牌）：旧视图是自己出牌，新视图是自己杠后出牌。
  const own = view({ kind: "出牌", seat: 0, source: "杠后" });
  assert.deepEqual(popCalls(before, withMeld(0, ["东", "东", "东", "东"], own.phase)), [{ seat: 0, text: "杠", kind: "text" }]);
  // 他家暗杠在 tableView 中为 null。
  assert.deepEqual(popCalls(before, withMeld(1, null)), [{ seat: 1, text: "杠", kind: "text" }]);
  // 补杠不新增副露，是同一组从 3 张变 4 张。
  const hadPong = view({ kind: "出牌", seat: 1, source: "摸牌" }, [[], [["发", "发", "发"]], [], []]);
  const kongs = view({ kind: "出牌", seat: 1, source: "摸牌" }, [[], [["发", "发", "发", "发"]], [], []]);
  assert.deepEqual(popCalls(hadPong, kongs), [{ seat: 1, text: "杠", kind: "text" }]);
});

test("胡、自摸归为胡牌动画（kind: win），一炮多响各一条", () => {
  const before = playing();
  assert.deepEqual(popCalls(before, view({ kind: "结束", result: "自摸", winner: 1 })), [{ seat: 1, text: "自摸", kind: "win" }]);
  assert.deepEqual(popCalls(before, view({ kind: "结束", result: "杠上开花", winner: 3 })), [{ seat: 3, text: "自摸", kind: "win" }]);
  assert.deepEqual(popCalls(before, view({ kind: "结束", result: "点炮", payer: 2, winners: [1, 3], tile: "五万" })),
    [{ seat: 1, text: "胡", kind: "win" }, { seat: 3, text: "胡", kind: "win" }]);
  assert.deepEqual(popCalls(before, view({ kind: "结束", result: "抢杠胡", payer: 0, winners: [2], tile: "五万" })),
    [{ seat: 2, text: "胡", kind: "win" }]);
});

test("流局与无明显变化时不弹字", () => {
  assert.deepEqual(popCalls(playing(), view({ kind: "结束", result: "流局" })), []);
  assert.deepEqual(popCalls(playing(), playing()), []);
  const ended = view({ kind: "结束", result: "自摸", winner: 1 });
  assert.deepEqual(popCalls(ended, view({ kind: "结束", result: "自摸", winner: 1 })), []);
});

test("普通出牌进牌河不弹字，上一局已结束时再结束也不弹字", () => {
  // publicCalls 对出牌会返回牌名（用于报牌语音），牌名不在弹字表中。
  const before = playing();
  const after = view({ kind: "出牌", seat: 1, source: "摸牌" });
  after.rivers[0] = ["五万"];
  assert.deepEqual(popCalls(before, after), []);
  // 重连或换局后拿到另一个已结束的视图：之前已经结束，不重复弹字。
  const ended = view({ kind: "结束", result: "自摸", winner: 1 });
  const other = view({ kind: "结束", result: "点炮", payer: 2, winners: [0, 3], tile: "五万" });
  assert.deepEqual(popCalls(ended, other), []);
});
