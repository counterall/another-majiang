import { deal, tiles, type Tile } from "./tiles.ts";
import { settle, type Kong, type Meld, type Seat } from "./score.ts";
import { isSevenPairs, isStandardWin } from "./win.ts";

type Reply = { kind: "胡" | "过" | "碰" | "明杠" } | { kind: "吃"; tile: Tile };
export type Action = Reply | { kind: "出牌" | "暗杠" | "补杠"; tile: Tile } | { kind: "自摸" };
type Window = {
  kind: "响应";
  source: "出牌" | "补杠";
  seat: Seat;
  tile: Tile;
  replies: Partial<Record<Seat, Reply>>;
};
type Phase =
  | { kind: "出牌"; seat: Seat; source: "摸牌" | "杠后" | "吃碰" }
  | Window
  | { kind: "结束"; result: "流局" }
  | { kind: "结束"; result: "自摸" | "杠上开花"; winner: Seat }
  | { kind: "结束"; result: "点炮" | "抢杠胡"; payer: Seat; winners: Seat[]; tile: Tile };

export interface Round {
  hands: Tile[][];
  wall: Tile[];
  rivers: Tile[][];
  melds: Meld[][];
  scores: number[];
  dealer: Seat;
  phase: Phase;
}

const seats = [0, 1, 2, 3] as const;
const next = (seat: Seat) => seats[(seat + 1) % 4];

export function startRound(random: () => number, dealer: Seat = 0): Round {
  return {
    ...deal(random, dealer), rivers: seats.map(() => []), melds: seats.map(() => []),
    scores: [0, 0, 0, 0], dealer, phase: { kind: "出牌", seat: dealer, source: "摸牌" },
  };
}

// 下一局的庄家：庄家胡牌（含一炮多响中的一家）则连庄，否则（包括流局）由下家坐庄。
export function nextDealer(r: Round): Seat {
  const p = r.phase;
  const won = p.kind === "结束" && p.result !== "流局" &&
    ("winner" in p ? p.winner === r.dealer : p.winners.includes(r.dealer));
  return won ? r.dealer : next(r.dealer);
}

function canWin(hand: Tile[], melds: Meld[]) {
  return isStandardWin(hand, melds.length) || (!melds.length && isSevenPairs(hand));
}

export function sequence(start: Tile) {
  const i = tiles.indexOf(start);
  return tiles.slice(i, i + 3);
}

// 不考虑他家优先级时本座位能做的应答。
function options(r: Round, w: Window, seat: Seat): Reply[] {
  if (seat === w.seat || w.replies[seat]) return [];
  const hand = r.hands[seat];
  const list: Reply[] = [];
  if (canWin([...hand, w.tile], r.melds[seat])) list.push({ kind: "胡" });
  if (w.source === "出牌" && r.wall.length) {
    const count = hand.filter(t => t === w.tile).length;
    if (count >= 2) list.push({ kind: "碰" });
    if (count === 3) list.push({ kind: "明杠" });
    const i = tiles.indexOf(w.tile);
    if (seat === next(w.seat) && i < 27) {
      // 吃牌动作以顺子的第一张区分不同吃法。
      for (let j = i - 2; j <= i; j++) {
        if (j < 0 || j % 9 > 6) continue;
        if (sequence(tiles[j]).every(t => t === w.tile || hand.includes(t))) {
          list.push({ kind: "吃", tile: tiles[j] });
        }
      }
    }
  }
  if (list.length) list.push({ kind: "过" });
  return list;
}

const rank = (reply: Reply) =>
  reply.kind === "胡" ? 3 : reply.kind === "碰" || reply.kind === "明杠" ? 2 : reply.kind === "吃" ? 1 : 0;
const highest = (replies: Reply[]) => Math.max(0, ...replies.map(rank));

// 按优先级依次询问：还有更高优先级的座位没回答时本座位暂无选项；已有更高优先级的应答时视为已过。
// 只按座位最高一项比较、不逐项过滤，所以一旦给出，列表在本座位回答前不会变化（下标稳定）。
// 只有胡能并列（碰/杠最多一家、吃只有下家），一炮多响的几家同时询问。
function replies(r: Round, w: Window, seat: Seat): Reply[] {
  const own = options(r, w, seat);
  if (!own.length) return own;
  const mine = highest(own);
  // 能胡的座位没有人比它更优先，不必再算他家选项（resolve 每次检查四家，保持轻量）。
  if (mine === 3) return own;
  for (const s of seats) {
    if (s === seat || s === w.seat) continue;
    const answered = w.replies[s];
    if ((answered ? rank(answered) : highest(options(r, w, s))) > mine) return [];
  }
  return own;
}

export function legalActions(r: Round, seat: Seat): Action[] {
  const p = r.phase;
  if (p.kind === "响应") return replies(r, p, seat);
  if (p.kind === "结束" || p.seat !== seat) return [];
  const hand = r.hands[seat];
  const melds = r.melds[seat];
  const distinct = new Set(hand);
  const actions: Action[] = Array.from(distinct, tile => ({ kind: "出牌", tile }));
  if (p.source === "吃碰") return actions;
  if (canWin(hand, melds)) actions.push({ kind: "自摸" });
  if (r.wall.length) {
    for (const tile of distinct) {
      if (hand.filter(t => t === tile).length === 4) actions.push({ kind: "暗杠", tile });
      if (melds.some(m => m.kind === "碰" && m.tiles[0] === tile)) {
        actions.push({ kind: "补杠", tile });
      }
    }
  }
  return actions;
}

export function remove(hand: Tile[], tile: Tile) {
  const index = hand.indexOf(tile);
  if (index < 0) throw new Error("手牌中没有此牌");
  hand.splice(index, 1);
}

function credit(r: Round, delta: number[]) {
  r.scores = r.scores.map((score, i) => score + delta[i]);
}

function kong(r: Round, seat: Seat, kind: Kong, tile: Tile) {
  const melds = r.melds[seat];
  const meld = { kind, tiles: [tile, tile, tile, tile] };
  if (kind === "补杠") {
    const i = melds.findIndex(m => m.kind === "碰" && m.tiles[0] === tile);
    melds[i] = meld;
  } else {
    for (let i = 0; i < (kind === "暗杠" ? 4 : 3); i++) remove(r.hands[seat], tile);
    melds.push(meld);
  }
  credit(r, settle({ kind, seat }));
  r.hands[seat].push(r.wall.pop()!);
  r.phase = { kind: "出牌", seat, source: "杠后" };
}

function resolve(r: Round, w: Window) {
  if (seats.some(s => replies(r, w, s).length)) return;
  const { seat, tile } = w;
  const winners = seats.filter(s => w.replies[s]?.kind === "胡");
  if (winners.length) {
    const result = w.source === "补杠" ? "抢杠胡" : "点炮";
    credit(r, settle({
      kind: result, payer: seat,
      winners: winners.map(s => ({ seat: s, hand: [...r.hands[s], tile], melds: r.melds[s] })),
    }));
    // 多家共用的胡牌张只保留一份。
    r.phase = { kind: "结束", result, payer: seat, winners, tile };
    return;
  }
  if (w.source === "补杠") return kong(r, seat, "补杠", tile);

  for (const kind of ["明杠", "碰", "吃"] as const) {
    const claimant = seats.find(s => w.replies[s]?.kind === kind);
    if (claimant === undefined) continue;
    if (kind === "明杠") return kong(r, claimant, kind, tile);
    const reply = w.replies[claimant]!;
    const group = reply.kind === "吃" ? sequence(reply.tile) : [tile, tile, tile];
    const fromHand = [...group];
    remove(fromHand, tile);
    for (const t of fromHand) remove(r.hands[claimant], t);
    r.melds[claimant].push({ kind, tiles: group });
    r.phase = { kind: "出牌", seat: claimant, source: "吃碰" };
    return;
  }
  r.rivers[seat].push(tile);
  if (!r.wall.length) {
    r.phase = { kind: "结束", result: "流局" };
    return;
  }
  const player = next(seat);
  r.hands[player].push(r.wall.shift()!);
  r.phase = { kind: "出牌", seat: player, source: "摸牌" };
}

export function play(r: Round, seat: Seat, action: Action): void {
  const choice = legalActions(r, seat).find(a => a.kind === action.kind &&
    (!("tile" in a) || ("tile" in action && a.tile === action.tile)));
  if (!choice) throw new Error("当前不能执行此操作");
  const p = r.phase;
  switch (choice.kind) {
    case "自摸": {
      if (p.kind !== "出牌") throw new Error("未到出牌阶段");
      const result = p.source === "杠后" ? "杠上开花" : "自摸";
      credit(r, settle({ kind: result, winner: { seat, hand: r.hands[seat], melds: r.melds[seat] } }));
      r.phase = { kind: "结束", result, winner: seat };
      return;
    }
    case "暗杠":
      return kong(r, seat, choice.kind, choice.tile);
    case "出牌":
    case "补杠":
      remove(r.hands[seat], choice.tile);
      r.phase = { kind: "响应", source: choice.kind, seat, tile: choice.tile, replies: {} };
      return resolve(r, r.phase);
    default:
      if (p.kind !== "响应") throw new Error("未到响应阶段");
      p.replies[seat] = choice;
      resolve(r, p);
  }
}
