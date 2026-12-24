import { legalActions, play, type Action, type Round } from "../engine/round.ts";
import { seats } from "../engine/table.ts";
import { tiles, type Tile } from "../engine/tiles.ts";
import type { botView } from "../engine/view.ts";
import { shanten } from "./efficiency.ts";
import { weights, type Profile } from "./profile.ts";

type View = ReturnType<typeof botView>;
export type Candidate = { action: Action; score: number; attack: number; tie: number; discard?: Tile };

// 每个座位从自己的可见信息派生采样流，和真实洗牌、其他座位的计算无关。
function randomFor(view: View) {
  let seed = 2166136261;
  for (const c of JSON.stringify(view)) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function sampler(view: View) {
  const random = randomFor(view);
  const known = [...view.hand, ...view.exposed];
  const unseen = tiles.flatMap(t => Array<Tile>(4 - known.filter(k => k === t).length).fill(t));
  const possibleKongs = tiles.filter(t => !known.includes(t));
  return (): Round => {
    const available = [...possibleKongs];
    const hidden = new Set<Tile>();
    const melds = view.groups.map(groups => groups.map(group => {
      if (group) return group;
      const [tile] = available.splice(Math.floor(random() * available.length), 1);
      if (!tile) throw new Error("无法分配未知暗杠");
      hidden.add(tile);
      return { kind: "暗杠" as const, tiles: [tile, tile, tile, tile] };
    }));
    const pool = unseen.filter(t => !hidden.has(t));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const hands = seats.map(s => s === view.seat ? view.hand : pool.splice(0, 13 - 3 * melds[s].length));
    if (pool.length !== view.remaining) throw new Error("采样牌数与公开信息不符");
    const phase = view.phase.kind === "响应" ? { ...view.phase, replies: {} } : view.phase;
    // 推演不依赖庄家。
    return { hands, melds, wall: pool, rivers: view.rivers, scores: view.scores, dealer: 0 as const, phase };
  };
}

function support(hand: Tile[], tile: Tile) {
  const a = tiles.indexOf(tile);
  let value = 0;
  for (const t of hand) {
    const b = tiles.indexOf(t);
    if (a === b) value += 4;
    else if (a < 27 && Math.floor(a / 9) === Math.floor(b / 9)) value += Math.max(0, 3 - Math.abs(a - b));
  }
  return value;
}

// 大师按副露花色及弃牌记录对整组样本加权，不把推测当作已知事实。
function likelihood(r: Round, view: View) {
  let evidence = 0;
  for (const s of seats) {
    if (s === view.seat) continue;
    const open = view.groups[s].flatMap(m => m?.tiles ?? []);
    for (const t of r.hands[s]) {
      if (view.rivers[s].includes(t)) evidence--;
      if (t.length === 2 && open.length >= 6 && open.every(x => x[1] === t[1])) evidence++;
    }
  }
  return Math.exp(Math.max(-1, Math.min(1, evidence * .12)));
}

export function rolloutDiscard(hand: Tile[], fixed: number) {
  let best: Tile | undefined;
  let minSteps = Infinity;
  let minSupport = Infinity;
  for (const [i, tile] of hand.entries()) {
    if (hand.indexOf(tile) !== i) continue;
    const steps = shanten(hand.toSpliced(i, 1), fixed);
    if (steps > minSteps) continue;
    const links = support(hand, tile);
    if (steps < minSteps || links < minSupport) {
      minSteps = steps;
      minSupport = links;
      best = tile;
    }
  }
  if (!best) throw new Error("推演中缺少弃牌");
  return best;
}

function rollout(world: Round, view: View, candidate: Candidate, profile: Profile, depth: number,
                 discards: Map<string, Tile>) {
  const me = view.seat;
  const r: Round = {
    ...world, hands: world.hands.map(h => [...h]), wall: [...world.wall],
    melds: world.melds.map(m => [...m]), rivers: world.rivers.map(h => [...h]),
    phase: world.phase.kind === "响应" ? { ...world.phase, replies: {} } : world.phase,
  };
  // 响应按优先级依次询问：本家被问到时，采样中比它优先的人一定已经过了。
  while (r.phase.kind === "响应" && !legalActions(r, me).length) {
    const ahead = seats.filter(s => s !== me && legalActions(r, s).length);
    if (!ahead.length) throw new Error("推演中没有可应答的玩家");
    for (const s of ahead) play(r, s, { kind: "过" });
  }
  play(r, me, candidate.action);
  // 大师还模拟对手明杠，计入送杠、补牌及其他玩家优先胡牌的结果。
  let turns = 0;
  while (r.phase.kind !== "结束") {
    if (r.phase.kind === "响应") {
      const phase = r.phase;
      for (const s of seats) {
        const options = legalActions(r, s);
        if (options.length) {
          const win = options.find(a => a.kind === "胡");
          const kong = profile.level === "大师" ? options.find(a => a.kind === "明杠") : undefined;
          play(r, s, win ?? kong ?? { kind: "过" });
        }
        if (phase !== r.phase) break;
      }
      continue;
    }
    const s = r.phase.seat;
    const hand = r.hands[s];
    const actions = legalActions(r, s);
    if (actions.some(a => a.kind === "自摸")) {
      play(r, s, { kind: "自摸" });
      break;
    }
    if (turns >= depth && s !== me) break;
    if (profile.level === "大师") {
      const kong = actions.find(a => a.kind === "暗杠" || a.kind === "补杠");
      if (kong) {
        play(r, s, kong);
        continue;
      }
    }
    let discard = candidate.discard;
    if (turns || s !== me || r.phase.source !== "吃碰") {
      const key = hand.join(",");
      discard = discards.get(key);
      if (!discard) {
        discard = rolloutDiscard(hand, r.melds[s].length);
        discards.set(key, discard);
      }
    }
    if (!discard) throw new Error("推演中缺少弃牌");
    play(r, s, { kind: "出牌", tile: discard });
    turns++;
  }
  const w = weights[profile.style];
  // 新计分（#39）下胡牌收益约为旧规则的 3～4 倍；整体除以 3 保持与下面的续局价值及 `search` 里权重 30 的原有比例。
  // 杠钱规则没变，所以推演里杠的分量随之降到原来的 1/3。专家/大师未专门校准。
  const delta = (r.scores[me] - view.scores[me]) / 3;
  let utility = delta * (delta < 0 ? w.risk : Math.sqrt(w.value));
  // 未结算的牌形有续局价值；不能让别人先胡且本家未付分优于自己继续进攻。
  if (r.phase.kind !== "结束") {
    const steps = shanten(r.hands[me], r.melds[me].length);
    const opportunity = Math.min(1, r.wall.length / (4 * (steps + 1)));
    utility += opportunity * w.speed / 60 / (steps + 1) ** 2;
  }
  return utility;
}

export function search(view: View, profile: Profile, candidates: Candidate[]) {
  const master = profile.level === "大师";
  const sample = sampler(view);
  const sums = candidates.map(() => 0);
  const squares = candidates.map(() => 0);
  let mass = 0;
  let squaredMass = 0;
  // 同一轮的候选动作共用同一组假想手牌和牌墙，降低比较噪声。
  for (let i = 0; i < (master ? 256 : 64); i++) {
    const world = sample();
    const weight = master ? likelihood(world, view) : 1;
    mass += weight;
    squaredMass += weight * weight;
    const depth = master ? 8 : 4;
    // 同一假想牌局里，多种候选动作常会让对手拿到完全相同的手牌。
    const discards = new Map<string, Tile>();
    const baseline = rollout(world, view, candidates[0], profile, depth, discards);
    for (let j = 1; j < candidates.length; j++) {
      const diff = rollout(world, view, candidates[j], profile, depth, discards) - baseline;
      sums[j] += weight * diff;
      squares[j] += weight * diff * diff;
    }
  }
  // 用同一牌局的收益差估算噪声，扣除一个标准误，避免偶然的大胡导致换牌。
  const effective = mass * mass / squaredMass;
  const scores = candidates.map((c, j) => {
    const mean = sums[j] / mass;
    const variance = Math.max(0, squares[j] / mass - mean ** 2);
    return c.score + 30 * (mean - Math.sqrt(variance / (effective - 1)));
  });
  return candidates[scores.indexOf(Math.max(...scores))].action;
}
