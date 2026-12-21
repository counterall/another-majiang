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
      // 自己的暗杠在 tableView 中可见（4 张牌）：只有前后都是同一座位出牌、且新视图为杠后出牌时才是暗杠。
      // 必须比较座位：局域网可能跳过响应快照，别家出牌后吃碰者杠后出牌会被误判。
      const concealed = old.kind === "出牌" && old.seat === seat &&
        p.kind === "出牌" && p.source === "杠后" && p.seat === seat;
      return [{ seat, phrase: !group ? "暗杠" : group.length === 4 ? (concealed ? "暗杠" : "明杠") :
        group[0] === group[1] ? "碰" : "吃" }];
    }
    if (groups.some((group, i) => group?.length === 4 && previous[i]?.length === 3))
      return [{ seat, phrase: "补杠" }];
  }
  return [];
}

export type Claim = { seat: Seat; kind: "吃" | "碰" | "明杠" };

// 玩家在响应窗口 window 中提交吃、碰或明杠后，用窗口关闭后的第一个非响应视图 after 判断是否被抢。
// 成功、一局结束（结算画面已说明，包括被胡）或找不到抢牌者时返回 undefined。
// 响应按优先级依次询问（round.ts 的 replies），按座位最高一项比较：能胡又能吃的座位先被问到，
// 若选吃，之后能碰/杠的人仍可抢走，这时得到提示；输给胡会结束一局，不提示。
// 只比较副露：不依赖 publicCalls 的单步差异或 phase.seat，局域网可能跳过中间状态。
export function claimLost(window: TableView, after: TableView): Claim | undefined {
  const w = window.phase;
  const p = after.phase;
  if (w.kind !== "响应" || p.kind === "结束") return;
  for (const seat of seats) {
    if (seat === window.me || after.melds[seat].length <= window.melds[seat].length) continue;
    const group = after.melds[seat].at(-1);
    if (!group?.includes(w.tile)) continue;
    return { seat, kind: group.length === 4 ? "明杠" : group[0] === group[1] ? "碰" : "吃" };
  }
}
