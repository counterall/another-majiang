import { legalActions, type Round } from "./round.ts";
import type { Seat } from "./score.ts";
import type { Tile } from "./tiles.ts";

export const seats = [0, 1, 2, 3] as const;
export const winds = ["东", "南", "西", "北"];

// 刚打出、可加金边的那张牌：响应窗口里的出牌（界面把它追加到牌河末尾），
// 或没人要、下家摸牌后上家牌河的最后一张。被吃碰杠走、杠后、补杠窗口和结束时没有。
function latest(r: Round): { seat: Seat; index: number } | null {
  const p = r.phase;
  if (p.kind === "响应") {
    return p.source === "出牌" ? { seat: p.seat, index: r.rivers[p.seat].length } : null;
  }
  if (p.kind !== "出牌" || p.source !== "摸牌") return null;
  // 「出牌·摸牌」只由开局（牌河全空）或没人要的出牌进入牌河后产生，所以上家就是刚出牌的人。
  const seat = seats[(p.seat + 3) % 4];
  const river = r.rivers[seat];
  return river.length ? { seat, index: river.length - 1 } : null;
}

export type Reveal = { seat: Seat; melds: Tile[][]; hand: Tile[]; tile: Tile };

// 结算时亮出每位胡牌者的牌（副露含暗杠）。没胡的人不公开；数组都要复制，不能把 Round 的引用交给界面。
function reveal(r: Round): Reveal[] {
  const p = r.phase;
  if (p.kind !== "结束" || p.result === "流局") return [];
  const melds = (s: Seat) => r.melds[s].map(m => [...m.tiles]);
  if ("winner" in p) {
    // 自摸时摸到的牌总在手牌末尾（天胡也是）。
    const hand = [...r.hands[p.winner]];
    const tile = hand.pop()!;
    return [{ seat: p.winner, melds: melds(p.winner), hand, tile }];
  }
  return p.winners.map(s => ({ seat: s, melds: melds(s), hand: [...r.hands[s]], tile: p.tile }));
}

export function tableView(r: Round, me: Seat) {
  const p = r.phase;
  const phase = p.kind === "响应"
    ? { kind: p.kind, seat: p.seat, tile: p.tile, source: p.source }
    : p;
  return {
    me, phase, actions: legalActions(r, me), hand: r.hands[me],
    remaining: r.wall.length, counts: r.hands.map(h => h.length),
    rivers: r.rivers, scores: r.scores, dealer: r.dealer,
    melds: r.melds.map((groups, i) => groups.map(m =>
      i !== me && m.kind === "暗杠" ? null : m.tiles)),
    latest: latest(r), reveal: reveal(r),
  };
}
export type TableView = ReturnType<typeof tableView>;
