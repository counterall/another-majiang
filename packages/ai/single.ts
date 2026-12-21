import { legalActions, play, type Action, type Round } from "../engine/round.ts";
import type { Seat } from "../engine/score.ts";
import { botView } from "../engine/view.ts";
import { decide } from "./bot.ts";
import type { Profiles } from "./profile.ts";

export function thinkingDelay(phase: Round["phase"]) {
  // 响应立即应答：引擎按优先级依次询问（胡 > 碰/明杠 > 吃），电脑瞬间回答，
  // 真人的提示晚出现也看不出前面是否有人能抢。
  if (phase.kind === "结束" || phase.kind === "响应") return 0;
  // Keep pacing independent of the shuffle and of private hand strength.
  const [a, b] = crypto.getRandomValues(new Uint16Array(2));
  const jitter = (a + b) / 131070;
  if (phase.source === "吃碰") return Math.round(900 + 500 * jitter);
  return Math.round(1200 + 1000 * jitter);
}

export function nextSeat(round: Round) {
  if (round.phase.kind === "结束") return;
  if (round.phase.kind === "出牌") return round.phase.seat;
  const seat = ([0, 1, 2, 3] as const).find(s => legalActions(round, s).length);
  if (seat === undefined) throw new Error("响应阶段没有可操作的玩家");
  return seat;
}

export function advance(round: Round, seat: Seat, input?: Action, profiles: Profiles = {}) {
  if (nextSeat(round) !== seat || (seat === 0) !== !!input) throw new Error("当前不能代替其他玩家操作");
  const action = input ?? decide(botView(round, seat), profiles[seat]);
  const copy = structuredClone(round);
  play(copy, seat, action);
  return copy;
}
