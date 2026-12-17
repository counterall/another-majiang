import { tiles, type Tile } from "./tiles.ts";

export function isSevenPairs(hand: readonly Tile[]): boolean {
  if (hand.length !== 14) return false;
  const counts = new Map<Tile, number>();
  for (const tile of hand) counts.set(tile, (counts.get(tile) ?? 0) + 1);
  return [...counts.values()].every(n => n === 2 || n === 4);
}

function formsMelds(counts: number[]): boolean {
  const i = counts.findIndex(n => n > 0);
  if (i === -1) return true;

  if (counts[i] >= 3) {
    counts[i] -= 3;
    const valid = formsMelds(counts);
    counts[i] += 3;
    if (valid) return true;
  }
  // 最小剩余牌只能作顺子的起点，字牌和八、九不能起顺。
  if (i >= 27 || i % 9 > 6 || !counts[i + 1] || !counts[i + 2]) return false;
  for (let j = i; j <= i + 2; j++) counts[j]--;
  const valid = formsMelds(counts);
  for (let j = i; j <= i + 2; j++) counts[j]++;
  return valid;
}

export function isStandardWin(hand: readonly Tile[], fixedMelds = 0): boolean {
  if (!Number.isInteger(fixedMelds) || fixedMelds < 0 || fixedMelds > 4) {
    throw new RangeError("已成组的面子数必须为 0～4");
  }
  if (hand.length !== 14 - 3 * fixedMelds) return false;
  const counts = Array<number>(tiles.length).fill(0);
  for (const tile of hand) {
    const i = tiles.indexOf(tile);
    if (i < 0 || ++counts[i] > 4) return false;
  }
  return counts.some((n, i) => {
    if (n < 2) return false;
    counts[i] -= 2;
    const valid = formsMelds(counts);
    counts[i] += 2;
    return valid;
  });
}
