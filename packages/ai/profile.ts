import { tiles, type Tile } from "../engine/tiles.ts";
import { countFan, type Meld } from "../engine/score.ts";
import type { Action } from "../engine/round.ts";
import type { botView } from "../engine/view.ts";
import { efficiency, shanten } from "./efficiency.ts";

export const levels = ["新手", "普通", "困难", "专家", "大师"] as const;
export const styles = ["均衡", "速攻", "防守", "大牌"] as const;
export type Profile = { level: typeof levels[number]; style: typeof styles[number] };
export type Profiles = Partial<Record<0 | 1 | 2 | 3, Profile>>;
export const usesSearch = (profile: Profile) => profile.level === "专家" || profile.level === "大师";
type View = ReturnType<typeof botView>;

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
  if (level === "困难" || level === "专家" || level === "大师") {
    for (const open of view.opponents) {
      const same = open.filter(t => suit(t) === suit(tile)).length;
      threat = Math.max(threat, open.length + (same >= 6 ? 8 : 0));
    }
  }
  return Math.max(0, base - seen * 2) * (1 + 2 * late + threat / 5);
}

// 只对公开面子仍允许的高番牌型增加风险，不能把清一色或碰碰胡当成确定信息。
function lossFactor(view: View, tile: Tile) {
  let factor = 1;
  for (const [seat, groups] of view.groups.entries()) {
    if (seat === view.seat || groups.length < 2) continue;
    const visible = groups.flatMap(group => group?.tiles ?? []);
    if (!visible.length) continue;
    const colors = new Set([...visible, tile].map(suit));
    const honors = colors.delete(3);
    const flush = colors.size === 1 ? (honors ? 1 : 3) : 0;
    const triplets = groups.every(group => group?.kind !== "吃") ? 1 : 0;
    const confidence = (groups.length / 4) ** 3;
    factor = Math.max(factor, 1 + confidence * (2 ** (flush + triplets) - 1));
  }
  return factor;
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

// 一向听时，对每种有效摸牌分别选择最佳弃牌；不能预先知道第二张摸牌。
function futureWaits(view: View, hand: Tile[], melds: Meld[], exposed: Tile[],
                     improvements: ReturnType<typeof efficiency>["improvements"]) {
  let weighted = 0;
  for (const draw of improvements) {
    let best = 0;
    for (const discard of new Set(hand)) {
      const after = [...hand];
      after[hand.indexOf(discard)] = draw.tile;
      if (shanten(after, melds.length) !== 0) continue;
      const waits = efficiency(after, melds.length, [...exposed, discard]);
      let value = 0;
      for (const { tile, remaining } of waits.improvements) {
        const fan = countFan({ seat: view.seat, hand: [...after, tile], melds }, "点炮");
        value += remaining * 2 ** fan;
      }
      best = Math.max(best, value);
    }
    weighted += best * draw.remaining;
  }
  // 两次进张的价值以剩余摸牌机会折算，不能当作已经听牌的收益。
  return weighted / Math.max(1, 136 - hand.length - exposed.length);
}

export function evaluate(view: View, profile: Profile, action: Action, hand: Tile[], melds: Meld[],
                         moved: Tile[], discard?: Tile) {
  const { level, style } = profile;
  const w = weights[style];
  const call = melds.length > view.fixed && discard !== undefined;
  const risk = discard && (level === "困难" || usesSearch(profile) || style === "防守") ? danger(view, discard, level) : 0;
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
  // 搜索会用实际结算计入杠分，先验只在无搜索时单独计入。
  // 新计分（#39）后用 arena 同种子配对复核过：杠加分减半/减到 1/4、胡牌收益按番 ×2/×4 或 2^番都没有更好，保持不变。
  if (level === "困难" && action.kind.endsWith("杠")) score += action.kind === "暗杠" ? 60 : 30;
  // 早巡以牌效为主。末巡手牌较远时收紧，已有宽听则仍愿意进攻。
  const late = 1 - view.remaining / 83;
  const pressure = Math.max(late ** 2, ...view.opponents.map(open => open.length / 16));
  const push = steps === 0 && total >= 4 ? .25 : steps <= 1 && total ? .55 : 1;
  const loss = level === "大师" && discard ? lossFactor(view, discard) : 1;
  score += attack - risk * loss * w.risk * pressure * push;
  if (steps === 0 && total) {
    // 按未见张数加权，避免把罕见高番当成整手牌的收益。
    for (const { tile, remaining } of improvements) {
      const fan = countFan({ hand: [...hand, tile], melds, seat: view.seat }, "点炮");
      const payout = usesSearch(profile) ? 2 ** fan - 1 : fan;
      score += w.value * payout * remaining * (level === "大师" ? 1 : 4 / total);
    }
  } else if (style !== "大牌") {
    score += potential(hand, melds) * w.value;
  }
  if (usesSearch(profile) && steps > 0) {
    // 下一张可直接成杠的活刻子，及可补杠的碰牌。已见第四张的不再加分。
    const visible = [...view.hand, ...view.exposed];
    const sets = [...new Set(hand)].filter(t => hand.filter(u => u === t).length === 3);
    for (const m of melds) if (m.kind === "碰") sets.push(m.tiles[0]);
    for (const t of sets) {
      if (visible.filter(u => u === t).length === 3) score += 6 * (1 - late);
    }
    if (level === "大师" && steps === 1 && view.remaining > 4) {
      score += Math.min(12, futureWaits(view, hand, melds, exposed, improvements));
    }
  }
  return { score, attack };
}
