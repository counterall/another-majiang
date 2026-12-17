import { remove, sequence, type Action } from "../engine/round.ts";
import type { botView } from "../engine/view.ts";
import type { Tile } from "../engine/tiles.ts";
import { evaluate, usesSearch, type Profile } from "./profile.ts";
import type { Meld } from "../engine/score.ts";
import { search, type Candidate } from "./search.ts";

type View = ReturnType<typeof botView>;
export type Decision = { view: View; profile: Profile };

export function decide(view: View, profile: Profile = { level: "普通", style: "均衡" }): Action {
  const win = view.actions.find(a => a.kind === "胡" || a.kind === "自摸");
  if (win) return win;

  const advanced = usesSearch(profile);
  const candidates = new Map<Action, Candidate>();
  function consider(action: Action, hand: Tile[], melds: Meld[], moved: Tile[], tie: number, discard?: Tile) {
    const { score, attack } = evaluate(view, profile, action, hand, melds, moved, discard);
    const previous = candidates.get(action);
    if (!previous || score > previous.score) {
      candidates.set(action, { action, score, attack, tie, discard });
    }
  }

  // 所有方案统一比较弃牌后或杠后补牌前的牌形。同效率优先收杠分，其次保留门清。
  for (const action of view.actions) {
    const hand = [...view.hand];
    const moved: Tile[] = [];
    function take(tile: Tile) {
      remove(hand, tile);
      moved.push(tile);
    }
    switch (action.kind) {
      case "过":
        consider(action, hand, view.melds, moved, 1);
        break;
      case "出牌":
        take(action.tile);
        consider(action, hand, view.melds, moved, 1, action.tile);
        break;
      case "吃":
      case "碰": {
        if (!view.offered) throw new Error("缺少待响应牌");
        const group = action.kind === "吃" ? sequence(action.tile) : Array<Tile>(3).fill(view.offered);
        const melds = [...view.melds, { kind: action.kind, tiles: [...group] }];
        remove(group, view.offered);
        group.forEach(take);
        for (const discard of new Set(hand)) {
          const after = [...hand];
          remove(after, discard);
          consider(action, after, melds, [...moved, discard], 0, discard);
        }
        break;
      }
      case "明杠":
        if (!view.offered) throw new Error("缺少待响应牌");
        for (let i = 0; i < 3; i++) take(view.offered);
        consider(action, hand, [...view.melds, { kind: "明杠", tiles: [...moved, view.offered] }], moved, 2);
        break;
      case "暗杠":
        for (let i = 0; i < 4; i++) take(action.tile);
        consider(action, hand, [...view.melds, { kind: "暗杠", tiles: moved }], moved, 3);
        break;
      case "补杠":
        take(action.tile);
        consider(action, hand, view.melds.map(m => m.kind === "碰" && m.tiles[0] === action.tile
          ? { kind: "补杠", tiles: [...m.tiles, action.tile] } : m), moved, 2, action.tile);
        break;
    }
  }
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score || b.tie - a.tie);
  if (!ranked.length) throw new Error("当前没有可执行的动作");
  if (!advanced || ranked.length === 1) return ranked[0].action;
  // 保留综合最优和牌效最优，给过牌或杠牌留下与普通弃牌比较的机会。
  const fastest = ranked.reduce((a, b) => b.attack > a.attack ? b : a);
  const alternatives = ranked.filter(c => c.action.kind === "过" || c.action.kind.endsWith("杠"));
  const shortlist = new Set([ranked[0], fastest, ...alternatives, ...ranked]);
  return search(view, profile, [...shortlist].slice(0, 4));
}
