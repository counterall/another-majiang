import { play, startRound } from "../engine/round.ts";
import { botView } from "../engine/view.ts";
import { decide } from "./bot.ts";
import type { Profiles } from "./profile.ts";
import type { Seat } from "../engine/score.ts";
import { nextSeat } from "./single.ts";

export function runRound(seed: number, profiles: Profiles, measure?: (seat: Seat, ms: number) => void) {
  let state = seed;
  const round = startRound(() => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 2 ** 32;
  });
  let moves = 0;
  while (round.phase.kind !== "结束") {
    const seat = nextSeat(round);
    if (seat === undefined || ++moves > 500) throw new Error(`牌局无法推进，种子：${seed}`);
    const view = botView(round, seat);
    const start = measure ? performance.now() : 0;
    const action = decide(view, profiles[seat]);
    measure?.(seat, performance.now() - start);
    play(round, seat, action);
  }
  if (round.scores.reduce((a, b) => a + b) !== 0) throw new Error(`结算不守恒，种子：${seed}`);
  return { round, end: round.phase, moves };
}

export function simulate(seed: number, profiles: Profiles = {}) {
  const { round, end, moves } = runRound(seed, profiles);
  return { result: end.result, scores: round.scores, moves };
}

if (import.meta.main) {
  const count = Number(process.argv[2] ?? 10);
  const seed = Number(process.argv[3] ?? 1);
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isInteger(seed) ||
      seed < 0 || seed + count > 2 ** 32) {
    throw new Error("用法：npm run simulate -- 正整数局数 起始种子（范围为无符号32位整数）");
  }
  const results = { 自摸: 0, 杠上开花: 0, 点炮: 0, 抢杠胡: 0, 流局: 0 };
  const scores = [0, 0, 0, 0];
  for (let i = 0; i < count; i++) {
    const round = simulate(seed + i);
    results[round.result]++;
    round.scores.forEach((score, s) => scores[s] += score);
  }
  console.log(`共 ${count} 局，起始种子 ${seed}`, results);
  console.log("东南西北累计净得分：", scores);
}
