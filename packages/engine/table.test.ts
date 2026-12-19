import test from "node:test";
import assert from "node:assert/strict";
import { play, startRound, type Round } from "./round.ts";
import type { Tile } from "./tiles.ts";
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

test("自己视角的暗杠报暗杠，明杠与跳过响应快照报明杠", () => {
  // 自己（0 号座位）暗杠：旧视图是自己出牌，新视图是同一座位杠后出牌。
  const self = startRound(() => .5);
  const before = structuredClone(tableView(self, 0));
  self.melds[0].push({ kind: "暗杠", tiles: ["东", "东", "东", "东"] });
  self.phase = { kind: "出牌", seat: 0, source: "杠后" };
  assert.deepEqual(publicCalls(before, tableView(self, 0)), [{ seat: 0, phrase: "暗杠" }]);
  // 明杠：旧视图是别家出牌的响应窗口（tableView 去掉 replies），新视图是自己杠后出牌。
  const claimed = startRound(() => .5);
  claimed.phase = { kind: "响应", seat: 3, source: "出牌", tile: "五万", replies: {} };
  const window = structuredClone(tableView(claimed, 0));
  claimed.melds[0].push({ kind: "明杠", tiles: ["五万", "五万", "五万", "五万"] });
  claimed.phase = { kind: "出牌", seat: 0, source: "杠后" };
  assert.deepEqual(publicCalls(window, tableView(claimed, 0)), [{ seat: 0, phrase: "明杠" }]);
  // 跳过响应快照（局域网连发 state 被合并渲染）：旧视图是别家出牌，新视图是吃碰者杠后出牌，仍报明杠。
  const skipped = startRound(() => .5);
  skipped.phase = { kind: "出牌", seat: 3, source: "摸牌" };
  const old = structuredClone(tableView(skipped, 0));
  skipped.melds[0].push({ kind: "明杠", tiles: ["五万", "五万", "五万", "五万"] });
  skipped.phase = { kind: "出牌", seat: 0, source: "杠后" };
  assert.deepEqual(publicCalls(old, tableView(skipped, 0)), [{ seat: 0, phrase: "明杠" }]);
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

const waiting: Tile[] = [
  "三万", "四万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒",
  "七条", "八条", "九条", "中", "中",
];
const fixture = (hands: Tile[][], wall: Tile[] = ["北", "白"]): Round =>
  ({ ...startRound(() => .5), hands, wall });

test("latest：出牌窗口与下家摸牌后标出刚打出的牌，直到下一张牌打出", () => {
  assert.equal(tableView(startRound(() => .5), 0).latest, null);
  const r = fixture([["五万", "东"], [...waiting], [], []]);
  r.rivers[0].push("西");
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.equal(r.phase.kind, "响应");
  // 窗口牌由界面追加到牌河末尾。
  assert.deepEqual(tableView(r, 2).latest, { seat: 0, index: 1 });
  play(r, 1, { kind: "过" });
  assert.deepEqual(r.phase, { kind: "出牌", seat: 1, source: "摸牌" });
  assert.deepEqual(tableView(r, 2).latest, { seat: 0, index: 1 });
  // 没人能抢时直接到下家摸牌。
  play(r, 1, { kind: "出牌", tile: "中" });
  assert.deepEqual(tableView(r, 0).latest, { seat: 1, index: 0 });
});

test("latest：被吃碰杠走、杠后、补杠窗口、流局时没有", () => {
  const chow = fixture([["五万"], ["三万", "四万", "东"], [], []]);
  play(chow, 0, { kind: "出牌", tile: "五万" });
  play(chow, 1, { kind: "吃", tile: "三万" });
  assert.deepEqual(chow.phase, { kind: "出牌", seat: 1, source: "吃碰" });
  assert.equal(tableView(chow, 0).latest, null);

  const pong = fixture([["五万"], [], ["五万", "五万", "东"], []]);
  play(pong, 0, { kind: "出牌", tile: "五万" });
  play(pong, 2, { kind: "碰" });
  assert.equal(tableView(pong, 0).latest, null);

  const kong = fixture([["五万"], [], ["五万", "五万", "五万"], []]);
  play(kong, 0, { kind: "出牌", tile: "五万" });
  play(kong, 2, { kind: "明杠" });
  assert.deepEqual(kong.phase, { kind: "出牌", seat: 2, source: "杠后" });
  assert.equal(tableView(kong, 0).latest, null);

  const add = fixture([["五万"], [...waiting], [], []]);
  add.melds[0].push({ kind: "碰", tiles: ["五万", "五万", "五万"] });
  play(add, 0, { kind: "补杠", tile: "五万" });
  assert.equal(add.phase.kind, "响应");
  assert.equal(tableView(add, 1).latest, null);

  const drawn = fixture([["五万", "东"], [], [], []], []);
  play(drawn, 0, { kind: "出牌", tile: "东" });
  assert.deepEqual(drawn.phase, { kind: "结束", result: "流局" });
  assert.equal(tableView(drawn, 0).latest, null);
  assert.deepEqual(tableView(drawn, 0).reveal, []);
});

test("reveal：点炮与一炮多响每位胡牌者一项，胡牌张不重复，没胡的人不公开", () => {
  const short = waiting.filter(t => !t.endsWith("条"));
  const r = fixture([["五万", "东"], [...waiting], ["南", "南"], [...waiting]]);
  r.melds[3].push({ kind: "暗杠", tiles: ["发", "发", "发", "发"] });
  r.hands[3] = short;
  play(r, 0, { kind: "出牌", tile: "五万" });
  assert.deepEqual(tableView(r, 0).reveal, []);
  play(r, 1, { kind: "胡" });
  assert.deepEqual(tableView(r, 0).reveal, []);
  play(r, 3, { kind: "胡" });
  const view = tableView(r, 2);
  assert.deepEqual(view.reveal, [
    { seat: 1, melds: [], hand: waiting, tile: "五万" },
    { seat: 3, melds: [["发", "发", "发", "发"]], hand: short, tile: "五万" },
  ]);
  assert.ok(!JSON.stringify(view.reveal).includes("南"));
  assert.ok(!JSON.stringify(view.reveal).includes("东"));
  // 复制而非引用：界面排序不能改到真实牌局。
  view.reveal[0].hand.reverse();
  view.reveal[1].melds[0].pop();
  assert.deepEqual(r.hands[1], waiting);
  assert.equal(r.melds[3][0].tiles.length, 4);
});

test("reveal：抢杠胡取补杠的那张", () => {
  const r = fixture([["五万"], [...waiting], [], []]);
  r.melds[0].push({ kind: "碰", tiles: ["五万", "五万", "五万"] });
  play(r, 0, { kind: "补杠", tile: "五万" });
  play(r, 1, { kind: "胡" });
  assert.deepEqual(tableView(r, 0).reveal, [{ seat: 1, melds: [], hand: waiting, tile: "五万" }]);
});

test("reveal：自摸与杠上开花取手牌最后一张为胡牌张", () => {
  const r = fixture([["东"], ["南"], [...waiting], []], ["北", "五万", "白"]);
  play(r, 0, { kind: "出牌", tile: "东" });
  play(r, 1, { kind: "出牌", tile: "南" });
  assert.deepEqual(r.hands[2], [...waiting, "五万"]);
  play(r, 2, { kind: "自摸" });
  assert.deepEqual(tableView(r, 0).reveal, [{ seat: 2, melds: [], hand: waiting, tile: "五万" }]);
  assert.deepEqual(r.hands[2], [...waiting, "五万"]);

  const k = fixture([
    ["东", "东", "东", "东", "三万", "四万", "一条", "二条", "三条",
      "四条", "五条", "六条", "发", "发"], [], [], [],
  ], ["五万"]);
  play(k, 0, { kind: "暗杠", tile: "东" });
  play(k, 0, { kind: "自摸" });
  assert.equal(k.phase.kind === "结束" && k.phase.result, "杠上开花");
  assert.deepEqual(tableView(k, 1).reveal, [{
    seat: 0, melds: [["东", "东", "东", "东"]], tile: "五万",
    hand: ["三万", "四万", "一条", "二条", "三条", "四条", "五条", "六条", "发", "发"],
  }]);
  // 暗杠在别家视图的 melds 里仍为 null，只在 reveal 中亮出。
  assert.equal(tableView(k, 1).melds[0][0], null);
});
