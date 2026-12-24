import { tiles, type Tile } from "./tiles.ts";
import { isSevenPairs, isStandardWin } from "./win.ts";

export type Seat = 0 | 1 | 2 | 3;
export type Kong = "明杠" | "补杠" | "暗杠";
export type Meld = { kind: "吃" | "碰" | Kong; tiles: readonly Tile[] };
type Winner = { seat: Seat; hand: readonly Tile[]; melds: readonly Meld[] };
type Outcome =
  | { kind: Kong; seat: Seat }
  | { kind: "自摸" | "杠上开花"; winner: Winner }
  | { kind: "点炮" | "抢杠胡"; payer: Seat; winners: readonly Winner[] };

// 手牌包含胡牌张，已成组的牌由裁判单独传入。
export function countFan({ hand, melds }: Winner, kind: Exclude<Outcome["kind"], Kong>) {
  const pairs = melds.length === 0 && isSevenPairs(hand);
  if (!pairs && !isStandardWin(hand, melds.length)) throw new Error("手牌不能胡牌");
  const suits = new Set<number>();
  const counts = new Map<Tile, number>();
  for (const tile of [...hand, ...melds.flatMap(m => m.tiles)]) {
    const n = (counts.get(tile) ?? 0) + 1;
    if (n > 4 || !tiles.includes(tile)) throw new Error("胡牌组合无效");
    counts.set(tile, n);
    suits.add(Math.floor(tiles.indexOf(tile) / 9));
  }
  const honors = suits.delete(3);
  // 删掉字牌花色后只剩 0 种花色即全字牌，按 3 番（与清一色同档）。
  let fan = suits.size === 0 ? 3 : suits.size === 1 ? (honors ? 1 : 3) : 0;
  if (pairs) fan += 2;
  else if (!melds.some(m => m.kind === "吃") &&
    hand.every(tile => {
      const n = hand.filter(t => t === tile).length;
      return n === 2 || n === 3;
    }) && new Set(hand).size === 5 - melds.length) {
    fan++;
  }
  if (kind === "杠上开花" || kind === "抢杠胡") fan++;
  return Math.min(5, fan);
}

// 付分表（底分 = 2^番，番数上限 5）：
// - 明杠、补杠：其他三家各付 1；暗杠：各付 2。
// - 自摸、杠上开花：其他三家各付 2 倍底分。
// - 点炮、抢杠胡：每个胡家各算一份，点炮者（被抢杠的人）付 2 倍底分，
//   既没点炮也没胡的人付 1 倍底分，另一个胡家不付。
function collect(seat: Seat, amount: number) {
  return [0, 1, 2, 3].map(i => i === seat ? 3 * amount : -amount);
}

export function settle(event: Outcome): number[] {
  switch (event.kind) {
    case "暗杠":
    case "明杠":
    case "补杠":
      return collect(event.seat, event.kind === "暗杠" ? 2 : 1);
    case "自摸":
    case "杠上开花":
      return collect(event.winner.seat, 2 * 2 ** countFan(event.winner, event.kind));
    case "点炮":
    case "抢杠胡": {
      if (!event.winners.length) throw new Error("缺少胡牌玩家");
      const seats = new Set(event.winners.map(w => w.seat));
      if (seats.size !== event.winners.length || seats.has(event.payer)) throw new Error("胡牌座位冲突");
      const delta = [0, 0, 0, 0];
      for (const winner of event.winners) {
        const base = 2 ** countFan(winner, event.kind);
        for (const seat of [0, 1, 2, 3] as const) {
          if (seats.has(seat)) continue;
          const pay = seat === event.payer ? 2 * base : base;
          delta[seat] -= pay;
          delta[winner.seat] += pay;
        }
      }
      return delta;
    }
  }
}
