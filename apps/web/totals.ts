import type { Seat } from "../../packages/engine/score.ts";

// 单机累计积分：按玩家名（不是座位或电脑难度）存进 localStorage，庄家一起保存；进行中的那局不保存。
// 玩家自己的键始终是「你」，改昵称不影响积分。只用 localStorage，不碰别的 DOM，可以在 Node 里做单元测试。
export const singleNames = ["你", "阿花", "叶师傅", "雷当"] as const;
export type SingleName = typeof singleNames[number];
export const totalsKey = "queyou.totals.v2";
// 旧版 v1 的键与旧电脑名：没有 v2 时按名字映射迁移（不依赖 JSON 键顺序）。旧版页面（SW 缓存）只读写 v1，不会覆盖 v2。
export const legacyTotalsKey = "queyou.totals.v1";
const legacyNames = ["你", "小林", "老周", "阿晴"] as const;

// counted 是最后计入累计的那一局（replay）的 id，用来保证同一局只计一次。
export type Totals = { scores: Record<SingleName, number>; dealer: Seat; counted: string };
// 没有存档（或存档无效）时四家都从 100 开始；累计分按余额显示，可以是负数。
export const startingScore = 100;
export const freshTotals: Totals = {
  scores: { 你: startingScore, 阿花: startingScore, 叶师傅: startingScore, 雷当: startingScore }, dealer: 0, counted: "",
};

const unreadable = "不能读取累计积分，已从 100 开始。";
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// 按 source 的名字（与 singleNames 按座位一一对应）读取保存的 JSON 并映射到当前名字：
// 每个名字都要有整数分数，庄家在 0–3，counted 为字符串；任何一项无效都返回 undefined。
function readTotals(text: string, source: readonly string[]): Totals | undefined {
  try {
    const data: unknown = JSON.parse(text);
    if (!isObject(data) || !isObject(data.scores)) return undefined;
    const { scores: saved, dealer, counted } = data;
    if (!source.every(n => Object.hasOwn(saved, n) && Number.isSafeInteger(saved[n])) ||
        !(dealer === 0 || dealer === 1 || dealer === 2 || dealer === 3) || typeof counted !== "string") {
      return undefined;
    }
    const scores = Object.fromEntries(singleNames.map((n, s) => [n, saved[source[s]]])) as Record<SingleName, number>;
    return { scores, dealer, counted };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return undefined;
  }
}

// 解析 v2 保存的累计积分：任何一项无效都回到默认值并提示。
export function parseTotals(text: string | null): { totals: Totals; warning: string } {
  if (text === null) return { totals: freshTotals, warning: "" };
  const totals = readTotals(text, singleNames);
  return totals ? { totals, warning: "" } : { totals: freshTotals, warning: unreadable };
}

// 解析旧版 v1 的累计积分，按名字映射到新电脑名（小林→阿花、老周→叶师傅、阿晴→雷当）。
export function parseLegacyTotals(text: string): { totals: Totals; warning: string } {
  const totals = readTotals(text, legacyNames);
  return totals ? { totals, warning: "" } : { totals: freshTotals, warning: unreadable };
}

// 把一局的得失（按座位，0 号座位是「你」）计入累计。同一局（id 相同）再次计入时原样返回。
export function countRound(totals: Totals, id: string, scores: readonly number[], dealer: Seat): Totals {
  if (totals.counted === id) return totals;
  const next = Object.fromEntries(singleNames.map((n, s) => [n, totals.scores[n] + scores[s]])) as Record<SingleName, number>;
  return { scores: next, dealer, counted: id };
}

// 积分重置：四家回到 100，庄家和 counted 保留，当前已结束的那局不会被重新计入。
export const clearTotals = (totals: Totals): Totals => ({ ...totals, scores: freshTotals.scores });

// 每个座位已计入的累计分。
export const totalsBySeat = (totals: Totals) => singleNames.map(n => totals.scores[n]);

// 优先读 v2；没有 v2 时从 v1 按名字迁移并立即写入 v2（v1 保留不动，旧版页面不会覆盖 v2）。
export function loadTotals() {
  try {
    const current = localStorage.getItem(totalsKey);
    if (current !== null) return parseTotals(current);
    const legacy = localStorage.getItem(legacyTotalsKey);
    if (legacy === null) return { totals: freshTotals, warning: "" };
    const migrated = parseLegacyTotals(legacy);
    // 无效的 v1 不写入 v2：照旧从 100 开始并提示，等下一局计入时再保存。
    if (!migrated.warning) saveTotals(migrated.totals);
    return migrated;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return { totals: freshTotals, warning: unreadable };
  }
}

// 返回是否已保存。保存失败时调用方仍使用新值，只在本次打开页面期间有效。
export function saveTotals(totals: Totals) {
  try {
    localStorage.setItem(totalsKey, JSON.stringify(totals));
    return true;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return false;
  }
}
