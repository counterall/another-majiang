import type { Round } from "./round.ts";
import { tableView } from "./table.ts";
import type { Seat } from "./score.ts";

export function botView(round: Round, seat: Seat) {
  const { phase, actions } = tableView(round, seat);
  const exposed = round.rivers.flat();
  round.melds.forEach((groups, owner) => {
    for (const group of groups) {
      if (owner === seat || group.kind !== "暗杠") exposed.push(...group.tiles);
    }
  });
  const offered = round.phase.kind === "响应" ? round.phase.tile : undefined;
  if (offered) exposed.push(offered);
  return {
    hand: [...round.hands[seat]], fixed: round.melds[seat].length,
    seat, remaining: round.wall.length,
    melds: structuredClone(round.melds[seat]),
    opponents: round.melds.filter((_, i) => i !== seat).map(groups =>
      groups.filter(m => m.kind !== "暗杠").flatMap(m => m.tiles)),
    exposed, offered, actions, phase, scores: [...round.scores],
    rivers: round.rivers.map(r => [...r]),
    groups: round.melds.map((groups, i) => groups.map(m =>
      i !== seat && m.kind === "暗杠" ? null : m)),
  };
}
