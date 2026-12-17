import { seats, type TableView } from "./table.ts";
import type { Seat } from "./score.ts";
import { tiles } from "./tiles.ts";

export const phrases = [...tiles, "吃", "碰", "明杠", "暗杠", "补杠", "胡", "自摸"] as const;
type Call = { seat: Seat; phrase: typeof phrases[number] };

// Only compare public results. A pending reply may still lose arbitration.
export function publicCalls(before: TableView, after: TableView): Call[] {
  const p = after.phase;
  const old = before.phase;
  if (old.kind === "结束") return [];
  if (p.kind === "结束" && "winner" in p) return [{ seat: p.winner, phrase: "自摸" }];
  if (p.kind === "结束" && "winners" in p) return p.winners.map(seat => ({ seat, phrase: "胡" }));
  if (p.kind === "响应" && p.source === "出牌" && old.kind === "出牌")
    return [{ seat: p.seat, phrase: p.tile }];
  for (const seat of seats) {
    // Discards without a response window go straight to the river.
    if (old.kind === "出牌" && after.rivers[seat].length > before.rivers[seat].length)
      return [{ seat, phrase: after.rivers[seat].at(-1)! }];
    const groups = after.melds[seat];
    const previous = before.melds[seat];
    if (groups.length > previous.length) {
      const group = groups.at(-1);
      return [{ seat, phrase: !group ? "暗杠" : group.length === 4 ? "明杠" :
        group[0] === group[1] ? "碰" : "吃" }];
    }
    if (groups.some((group, i) => group?.length === 4 && previous[i]?.length === 3))
      return [{ seat, phrase: "补杠" }];
  }
  return [];
}
