import type { Seat } from "../../packages/engine/score.ts";

// 单机累计积分：按玩家名（不是座位或电脑难度）存进 localStorage，庄家一起保存；进行中的那局不保存。
// 只用 localStorage，不碰别的 DOM，可以在 Node 里做单元测试。
export const singleNames = ["你", "小林", "老周", "阿晴"] as const;
export type SingleName = typeof singleNames[number];
export const totalsKey = "queyou.totals.v1";

// counted 是最后计入累计的那一局（replay）的 id，用来保证同一局只计一次。
export type Totals = { scores: Record<SingleName, number>; dealer: Seat; counted: string };
export const emptyTotals: Totals = { scores: { 你: 0, 小林: 0, 老周: 0, 阿晴: 0 }, dealer: 0, counted: "" };

const invalid = "累计积分无效";
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// 解析保存的累计积分：四个名字都要有且为整数，庄家在 0–3，counted 为字符串；任何一项无效都回到默认值。
export function parseTotals(text: string | null): { totals: Totals; warning: string } {
  if (text === null) return { totals: emptyTotals, warning: "" };
  try {
    const data: unknown = JSON.parse(text);
    if (!isObject(data) || !isObject(data.scores)) throw new Error(invalid);
    const { scores: saved, dealer, counted } = data;
    if (!singleNames.every(n => Object.hasOwn(saved, n) && Number.isSafeInteger(saved[n])) ||
        !(dealer === 0 || dealer === 1 || dealer === 2 || dealer === 3) || typeof counted !== "string") {
      throw new Error(invalid);
    }
    const scores = Object.fromEntries(singleNames.map(n => [n, saved[n]])) as Record<SingleName, number>;
    return { totals: { scores, dealer, counted }, warning: "" };
  } catch (error) {
    if (!(error instanceof SyntaxError || (error instanceof Error && error.message === invalid))) throw error;
    return { totals: emptyTotals, warning: "不能读取累计积分，已从 0 开始。" };
  }
}

// 把一局的得失（按座位，0 号座位是「你」）计入累计。同一局（id 相同）再次计入时原样返回。
export function countRound(totals: Totals, id: string, scores: readonly number[], dealer: Seat): Totals {
  if (totals.counted === id) return totals;
  const next = Object.fromEntries(singleNames.map((n, s) => [n, totals.scores[n] + scores[s]])) as Record<SingleName, number>;
  return { scores: next, dealer, counted: id };
}

// 积分清零：庄家和 counted 保留，当前已结束的那局不会被重新计入。
export const clearTotals = (totals: Totals): Totals => ({ ...totals, scores: emptyTotals.scores });

// 每个座位已计入的累计分。
export const totalsBySeat = (totals: Totals) => singleNames.map(n => totals.scores[n]);

export function loadTotals() {
  try {
    return parseTotals(localStorage.getItem(totalsKey));
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return { totals: emptyTotals, warning: "不能读取累计积分，已从 0 开始。" };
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
