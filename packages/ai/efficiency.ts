import { tiles, type Tile } from "../engine/tiles.ts";

// 下标 = 2 × 面子数 + 是否有将，值为凑齐该结构还缺的张数。
const cache = new Map<number, number[]>();

function costs(code: number, size: number, suited: boolean, now = 0, next = 0): number[] {
  const key = (((code * 10 + size) * 2 + Number(suited)) * 5 + now) * 5 + next;
  const cached = cache.get(key);
  if (cached) return cached;
  const result = Array<number>(10).fill(Infinity);
  if (!size) {
    result[0] = 0;
    return result;
  }
  // 逐个点数构造目标牌型。之前起的顺子占用本位 now 张、下一位 next 张。
  const maxRuns = suited && size >= 3 ? 4 - now : 0;
  for (let runs = 0; runs <= maxRuns; runs++) {
    const rest = costs(Math.floor(code / 5), size - 1, suited, next + runs, runs);
    for (const extra of [0, 2, 3]) {
      const need = now + runs + extra;
      if (need > 4) continue;
      const missing = Math.max(0, need - code % 5);
      const offset = 2 * runs + (extra === 3 ? 2 : extra === 2 ? 1 : 0);
      for (let j = 0; j + offset < 10; j++) {
        if (extra === 2 && j % 2) continue;
        result[j + offset] = Math.min(result[j + offset], missing + rest[j]);
      }
    }
  }
  if (cache.size >= 100_000) cache.clear();
  cache.set(key, result);
  return result;
}

function countsOf(hand: readonly Tile[]) {
  const counts = Array<number>(34).fill(0);
  for (const t of hand) {
    const i = tiles.indexOf(t);
    if (i < 0 || ++counts[i] > 4) throw new Error("牌种或数量无效");
  }
  return counts;
}

function distance(counts: number[], fixed: number) {
  const target = 2 * (4 - fixed) + 1;
  let best = [0];
  let pairs = 0;
  for (const start of [0, 9, 18, 27]) {
    const size = start === 27 ? 7 : 9;
    let code = 0;
    for (let i = start + size - 1; i >= start; i--) {
      code = code * 5 + counts[i];
      pairs += Math.floor(counts[i] / 2);
    }
    const suit = costs(code, size, size === 9);
    const merged = Array<number>(target + 1).fill(Infinity);
    for (let i = 0; i < best.length; i++) {
      for (let j = 0; i + j <= target; j++) {
        if (i % 2 && j % 2) continue;
        merged[i + j] = Math.min(merged[i + j], best[i] + suit[j]);
      }
    }
    best = merged;
  }
  return Math.min(best[target], fixed ? Infinity : 7 - pairs) - 1;
}

export function shanten(hand: readonly Tile[], fixed = 0) {
  if (!Number.isInteger(fixed) || fixed < 0 || fixed > 4 ||
      ![13, 14].includes(hand.length + fixed * 3)) throw new Error("手牌与面子数不匹配");
  return distance(countsOf(hand), fixed);
}

// exposed 不含手牌，包含本家副露和本次拟弃牌。剩余张数仅代表未见，不代表仍在牌墙。
export function efficiency(hand: readonly Tile[], fixed = 0, exposed: readonly Tile[] = []) {
  if (hand.length + fixed * 3 !== 13) throw new Error("请在弃牌后计算进张");
  const steps = shanten(hand, fixed);
  const seen = countsOf([...hand, ...exposed]);
  const counts = countsOf(hand);
  const improvements: { tile: Tile; remaining: number }[] = [];
  let total = 0;
  for (const [i, tile] of tiles.entries()) {
    if (seen[i] === 4) continue;
    counts[i]++;
    if (distance(counts, fixed) < steps) {
      improvements.push({ tile, remaining: 4 - seen[i] });
      total += 4 - seen[i];
    }
    counts[i]--;
  }
  return { steps, improvements, total };
}
