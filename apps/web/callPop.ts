import { useEffect, useRef, useState } from "react";
import { publicCalls } from "../../packages/engine/calls.ts";
import type { Seat } from "../../packages/engine/score.ts";
import type { TableView } from "../../packages/engine/table.ts";

// 明杠、暗杠、补杠一律显示「杠」。胡、自摸不弹字，改为在胡牌者手牌中间放烟花彩带（kind: "win"）。
const texts: Partial<Record<string, string>> = {
  吃: "吃", 碰: "碰", 明杠: "杠", 暗杠: "杠", 补杠: "杠", 胡: "胡", 自摸: "自摸",
};
const wins = new Set(["胡", "自摸"]);
// 与 table.css 中 .call-pop 弹字动画（放大 0.2 秒、停留约 1 秒、淡出 0.3 秒）和烟花彩带的时长一致。
export const popDuration = 1500;

// text 是报牌（吃/碰/杠/胡/自摸），烟花元素也用它写 data-call。
export type PopCall = { seat: Seat; text: string; kind: "text" | "win" };
export type CallPop = PopCall & { id: number };

// 比较前后两个视图的公开报牌，返回要弹出的文字或胡牌动画。一炮多响会返回每位胡牌者各一条。
export function popCalls(before: TableView, after: TableView): PopCall[] {
  return publicCalls(before, after).flatMap(call => {
    const text = texts[call.phrase];
    return text ? [{ seat: call.seat, text, kind: wins.has(text) ? "win" as const : "text" as const }] : [];
  });
}

// 别人吃、碰、杠、胡或自摸时返回要弹出的内容；自己的报牌不弹字、不放烟花（语音照常）。
// 单机每次渲染都会新建视图，所以只在比较出报牌时更新，结果为空时不清除，由计时器移除。
export function useCallPop(round: TableView) {
  const previous = useRef(round);
  const nextId = useRef(0);
  const [pops, setPops] = useState<CallPop[]>([]);
  useEffect(() => {
    const calls = popCalls(previous.current, round).filter(call => call.seat !== round.me);
    previous.current = round;
    if (!calls.length) return;
    setPops(calls.map(call => ({ ...call, id: ++nextId.current })));
  }, [round]);
  useEffect(() => {
    if (!pops.length) return;
    const timer = setTimeout(() => setPops(current => current === pops ? [] : current), popDuration);
    return () => clearTimeout(timer);
  }, [pops]);
  return pops;
}
