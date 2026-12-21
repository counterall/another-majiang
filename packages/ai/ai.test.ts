import assert from "node:assert/strict";
import test from "node:test";
import { startRound } from "../engine/round.ts";
import type { Tile } from "../engine/tiles.ts";
import { botView } from "../engine/view.ts";
import { decide } from "./bot.ts";
import { efficiency, shanten } from "./efficiency.ts";
import { simulate } from "./simulate.ts";
import { compete, paired } from "./arena.ts";
import { rolloutDiscard } from "./search.ts";
import { levels, styles } from "./profile.ts";

const waiting: Tile[] = [
  "三万", "四万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒",
  "七条", "八条", "九条", "中", "中",
];

test("两面听只统计未见牌，副露后也能识别普通胡", () => {
  assert.deepEqual(efficiency(waiting, 0, ["二万", "二万", "二万", "二万", "五万"]), {
    steps: 0, total: 3, improvements: [{ tile: "五万", remaining: 3 }],
  });
  assert.equal(shanten(["三条", "四条", "五条", "白", "白"], 3), -1);
  assert.equal(shanten(["东", "东", "东", "东"], 3), 1);
});

test("七对允许四张算两对，副露后不再计算七对", () => {
  const hand: Tile[] = ["东", "东", "东", "东", "南", "南", "西", "西", "北", "北", "中", "中", "白"];
  assert.equal(shanten(hand), 0);
  assert.equal(shanten([...hand, "白"]), -1);
  assert.equal(shanten(hand.slice(2, 12), 1), 2);
});

test("弃孤张保留两面听，隐藏信息不影响决策", () => {
  const round = startRound(() => 0.5);
  round.hands[0] = [...waiting, "北"];
  const view = botView(round, 0);
  assert.deepEqual(decide(view), { kind: "出牌", tile: "北" });
  round.wall.reverse();
  round.hands[1] = ["白"];
  assert.deepEqual(botView(round, 0), view);
});

test("高级推演只使用可见信息，改变暗杠内容和真实牌序不影响决策", () => {
  const r = startRound(() => .5);
  const hand: Tile[] = [...waiting, "北"];
  r.hands[0] = hand;
  r.melds[1] = [{ kind: "暗杠", tiles: ["东", "东", "东", "东"] }];
  r.wall.length = 82;
  const view = botView(r, 0);
  const original = structuredClone(view);
  r.wall.reverse();
  r.hands[1].reverse();
  r.melds[1][0] = { kind: "暗杠", tiles: ["南", "南", "南", "南"] };
  assert.deepEqual(botView(r, 0), original);
  for (const level of ["专家", "大师"] as const) {
    const profile = { level, style: "均衡" } as const;
    const action = decide(view, profile);
    assert.deepEqual(action, decide(botView(r, 0), profile));
    assert.ok(view.actions.includes(action));
  }
  assert.deepEqual(view, original);
});

test("吃后能听牌时选择对应顺子，能胡则优先胡", () => {
  const round = startRound(() => 0.5);
  round.phase = { kind: "响应", source: "出牌", tile: "五万", seat: 0, replies: {} };
  // 别家没有碰杠胡，否则按优先级要先等他们回答。
  round.hands[2] = [];
  round.hands[3] = [];
  round.hands[1] = [...waiting.slice(0, 10), "中", "中", "北"];
  assert.deepEqual(decide(botView(round, 1)), { kind: "吃", tile: "三万" });
  round.hands[1] = waiting;
  assert.deepEqual(decide(botView(round, 1)), { kind: "胡" });
});

test("专家/大师推演吃牌：采样出别家能碰时先让优先的人过，不抛错", () => {
  const round = startRound(() => 0.5);
  round.phase = { kind: "响应", source: "出牌", tile: "五万", seat: 0, replies: {} };
  const honors: Tile[] = ["东", "东", "东", "南", "南", "南", "西", "西", "西", "北", "北", "北", "白"];
  round.hands[1] = [...waiting.slice(0, 10), "中", "中", "北"];
  round.hands[2] = [...honors];
  round.hands[3] = [...honors];
  const view = botView(round, 1);
  assert.ok(view.actions.some(a => a.kind === "吃"));
  for (const level of ["专家", "大师"] as const) {
    const action = decide(view, { level, style: "均衡" });
    assert.ok(view.actions.some(a => JSON.stringify(a) === JSON.stringify(action)), level);
  }
});

test("同种子四席自动对战可复现且净得分守恒", () => {
  const result = simulate(42);
  assert.deepEqual(simulate(42), result);
  assert.equal(result.scores.reduce((a, b) => a + b), 0);
});

test("竞技场同策略轮座覆盖四席，按种子计算配对差", () => {
  const result = compete({ level: "普通", style: "均衡" }, 2, 42);
  assert.equal(result.games, 8);
  assert.deepEqual(result.bySeed, [0, 0]);
  assert.equal(result.rank, 2.5);
  assert.deepEqual(paired([1, -2], result.bySeed), { mean: -.5, interval: null });
  assert.throws(() => paired([1], result.bySeed), /不匹配/);
});

test("单钓时速攻取更多余张，防守避险，大牌保清一色", () => {
  const round = startRound(() => 0.5);
  round.hands[0] = ["北", "五万"];
  const triplets: Tile[] = ["一万", "二万", "三万", "四万"];
  round.melds[0] = triplets.map(t => ({ kind: "碰", tiles: [t, t, t] }));
  round.rivers[3] = ["五万"];
  round.wall.length = 8;
  const view = botView(round, 0);
  const keepFlush = { kind: "出牌", tile: "北" };
  const widerWait = { kind: "出牌", tile: "五万" };
  assert.deepEqual(decide(view, { level: "普通", style: "速攻" }), widerWait);
  assert.deepEqual(decide(view, { level: "普通", style: "防守" }), keepFlush);
  assert.deepEqual(decide(view, { level: "普通", style: "大牌" }), keepFlush);
  assert.deepEqual(decide(view, { level: "新手", style: "均衡" }), keepFlush);
  assert.deepEqual(decide(view, { level: "普通", style: "均衡" }), widerWait);
  assert.deepEqual(decide(view, { level: "困难", style: "均衡" }), keepFlush);
});

test("同样的单钓选择，困难均衡早巡取余张、末巡降低放炮风险", () => {
  const round = startRound(() => .5);
  round.hands[0] = ["北", "五万"];
  const triplets: Tile[] = ["一万", "二筒", "三条", "四万"];
  round.melds[0] = triplets.map(t => ({ kind: "碰", tiles: [t, t, t] }));
  round.rivers[3] = ["五万"];
  const profile = { level: "困难", style: "均衡" } as const;
  round.wall.length = 65;
  assert.deepEqual(decide(botView(round, 0), profile), { kind: "出牌", tile: "五万" });
  round.wall.length = 8;
  assert.deepEqual(decide(botView(round, 0), profile), { kind: "出牌", tile: "北" });
});

test("已有四张东时，困难优先收取暗杠分", () => {
  const round = startRound(() => .5);
  round.hands[0] = ["东", "东", "东", "东", "一条", "二条", "三条",
    "一筒", "二筒", "三筒", "四万", "五万", "六万", "北"];
  assert.deepEqual(decide(botView(round, 0), { level: "困难", style: "均衡" }),
    { kind: "暗杠", tile: "东" });
});

test("模拟对手优先保留听牌，不拆孤立的五万对子", () => {
  const hand: Tile[] = ["五万", "五万", "二万", "一万", "一万"];
  assert.equal(rolloutDiscard(hand, 3), "二万");
});

test("所有难度与牌风可混桌结算", () => {
  for (const [i, level] of levels.entries()) {
    const result = simulate(42 + i, {
      0: { level, style: styles[0] }, 1: { level, style: styles[1] },
      2: { level, style: styles[2] }, 3: { level, style: styles[3] },
    });
    assert.equal(result.scores.reduce((sum, score) => sum + score), 0);
  }
});
