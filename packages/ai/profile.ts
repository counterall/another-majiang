import { tiles, type Tile } from "../engine/tiles.ts";
import { countFan, type Meld } from "../engine/score.ts";
import type { Action } from "../engine/round.ts";
import type { botView } from "../engine/view.ts";
import { efficiency, shanten } from "./efficiency.ts";

export const levels = ["新手", "普通", "困难"] as const;
export const styles = ["均衡", "速攻", "防守", "大牌"] as const;
export type Profile = { level: typeof levels[number]; style: typeof styles[number] };
export type Profiles = Partial<Record<0 | 1 | 2 | 3, Profile>>;
type View = ReturnType<typeof botView>;

// 已取消的难度（#40）。旧存档里的这两档原地改成困难，牌风和其他内容不动，留给调用方校验。
const retired: readonly unknown[] = ["专家", "大师"];
export function upgradeLevels(profiles: unknown) {
  if (typeof profiles !== "object" || profiles === null) return;
  for (const profile of Object.values(profiles)) {
    if (typeof profile === "object" && profile !== null && retired.includes(profile.level)) profile.level = "困难";
  }
}

export const weights = {
  均衡: { speed: 60, call: 0, risk: 1, value: 1 },
  速攻: { speed: 75, call: 8, risk: .25, value: .25 },
  防守: { speed: 45, call: -6, risk: 2.5, value: .6 },
  大牌: { speed: 42, call: -8, risk: .7, value: 3 },
};
const suit = (tile: Tile) => Math.floor(tiles.indexOf(tile) / 9);

function potential(hand: Tile[], melds: Meld[]) {
  const all = [...hand, ...melds.flatMap(m => m.tiles)];
  const suits = [0, 0, 0, 0];
  for (const t of all) suits[suit(t)]++;
  const main = Math.max(...suits.slice(0, 3));
  const pairs = hand.length - new Set(hand).size;
  return Math.max(0, main - 8, main + suits[3] - 11, melds.length ? 0 : pairs - 3);
}

// 仅为相对危险度，已打出的牌并非绝对安全。
function danger(view: View, tile: Tile, level: Profile["level"]) {
  const seen = view.exposed.filter(t => t === tile).length;
  const index = tiles.indexOf(tile);
  const base = index >= 27 ? 2 : [0, 8].includes(index % 9) ? 4 : 6;
  const late = 1 - view.remaining / 83;
  let threat = 0;
  if (level === "困难") {
    for (const open of view.opponents) {
      const same = open.filter(t => suit(t) === suit(tile)).length;
      threat = Math.max(threat, open.length + (same >= 6 ? 8 : 0));
    }
  }
  return Math.max(0, base - seen * 2) * (1 + 2 * late + threat / 5);
}

function shape(hand: Tile[], fixed: number) {
  let points = fixed * 9;
  for (const t of new Set(hand)) {
    const n = hand.filter(u => u === t).length;
    if (n >= 3) points += 9;
    else if (n === 2) points += 4;
    else if (suit(t) < 3) {
      const i = tiles.indexOf(t);
      const adjacent = hand.some(u => suit(u) === suit(t) && Math.abs(tiles.indexOf(u) - i) === 1);
      if (adjacent) points += 2;
    }
  }
  return points;
}

export function evaluate(view: View, profile: Profile, action: Action, hand: Tile[], melds: Meld[],
                         moved: Tile[], discard?: Tile) {
  const { level, style } = profile;
  const w = weights[style];
  const call = melds.length > view.fixed && discard !== undefined;
  const risk = discard && (level === "困难" || style === "防守") ? danger(view, discard, level) : 0;
  let score = call ? w.call : 0;
  if (style === "大牌") score += potential(hand, melds) * w.value * 3;
  if (level === "新手") {
    // 按本地搭子与成组情况取舍，不搜索整手最优拆法。
    const attack = shape(hand, melds.length);
    return { score: score + attack - risk * w.risk, attack };
  }
  if (level === "普通") {
    const steps = shanten(hand, melds.length);
    const attack = steps === 0 ? efficiency(hand, melds.length, [...view.exposed, ...moved]).total
      : -steps * w.speed + shape(hand, melds.length) / 2;
    return { score: score + attack - risk * w.risk, attack };
  }
  const exposed = [...view.exposed, ...moved];
  const { steps, total, improvements } = efficiency(hand, melds.length, exposed);
  const attack = Math.min(total, 40) - steps * w.speed - (total ? 0 : w.speed);
  // 杠分不在牌效里，单独给困难加先验。
  // 新计分（#39）后用 arena 同种子配对复核过：杠加分减半/减到 1/4、胡牌收益按番 ×2/×4 或 2^番都没有更好，保持不变。
  if (level === "困难" && action.kind.endsWith("杠")) score += action.kind === "暗杠" ? 60 : 30;
  // 早巡以牌效为主。末巡手牌较远时收紧，已有宽听则仍愿意进攻。
  const late = 1 - view.remaining / 83;
  const pressure = Math.max(late ** 2, ...view.opponents.map(open => open.length / 16));
  const push = steps === 0 && total >= 4 ? .25 : steps <= 1 && total ? .55 : 1;
  score += attack - risk * w.risk * pressure * push;
  if (steps === 0 && total) {
    // 按未见张数加权，避免把罕见高番当成整手牌的收益。
    for (const { tile, remaining } of improvements) {
      const fan = countFan({ hand: [...hand, tile], melds, seat: view.seat }, "点炮");
      score += w.value * fan * remaining * (4 / total);
    }
  } else if (style !== "大牌") {
    score += potential(hand, melds) * w.value;
  }
  return { score, attack };
}
