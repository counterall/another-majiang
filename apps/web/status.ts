import type { Seat } from "../../packages/engine/score.ts";
import { seats, type TableView } from "../../packages/engine/table.ts";

// 状态栏文字（2D .center 与 3D 浸入模式共用）。
// 自己没有可选操作时，响应阶段与没人能抢时显示一致：出牌后轮到下家，补杠后仍是补杠者。
// 补杠窗口只会在有人能抢杠胡时出现：能抢的座位有自己的按钮并看到通用响应行；
// 不能抢的其他座位保持「思考中…」以免泄露有人在等抢杠；补杠者自己没有按钮，显示自己补的牌。
export function statusText(phase: TableView["phase"], me: Seat, names: readonly string[],
  hasActions: boolean, canDiscard: boolean): string {
  if (phase.kind === "结束") return phase.result;
  if (phase.kind === "响应" && !hasActions) {
    const shown = phase.source === "补杠" ? phase.seat : seats[(phase.seat + 1) % 4];
    if (shown !== me) return `${names[shown]}思考中…`;
    return phase.source === "补杠" ? `${names[phase.seat]}补杠 · ${phase.tile}` : "轮到你出牌";
  }
  if (phase.kind === "响应") return `${names[phase.seat]}${phase.source} · ${phase.tile}`;
  return canDiscard ? "轮到你出牌" : `${names[phase.seat]}思考中…`;
}
