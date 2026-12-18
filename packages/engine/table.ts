import { legalActions, type Round } from "./round.ts";
import type { Seat } from "./score.ts";

export const seats = [0, 1, 2, 3] as const;
export const winds = ["东", "南", "西", "北"];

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
  };
}
export type TableView = ReturnType<typeof tableView>;
