export const tiles = [
  "一万", "二万", "三万", "四万", "五万", "六万", "七万", "八万", "九万",
  "一筒", "二筒", "三筒", "四筒", "五筒", "六筒", "七筒", "八筒", "九筒",
  "一条", "二条", "三条", "四条", "五条", "六条", "七条", "八条", "九条",
  "东", "南", "西", "北", "中", "发", "白",
] as const;

export type Tile = typeof tiles[number];

// 庄家多拿第 14 张；洗牌顺序与庄家无关，固定种子在 dealer = 0 时结果不变。
export function deal(random: () => number, dealer = 0) {
  const wall = tiles.flatMap(tile => [tile, tile, tile, tile]);
  for (let i = wall.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    if (!Number.isInteger(j) || j < 0 || j > i) {
      throw new RangeError("洗牌随机数必须在 [0, 1) 内");
    }
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  const hands = Array.from({ length: 4 }, () => wall.splice(0, 13));
  hands[dealer].push(...wall.splice(0, 1));
  return { hands, wall };
}
