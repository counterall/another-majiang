import { useEffect, useRef, useState } from "react";
import { publicCalls } from "../../packages/engine/calls.ts";
import type { Seat } from "../../packages/engine/score.ts";
import type { TableView } from "../../packages/engine/table.ts";

// 明杠、暗杠、补杠一律显示「杠」；自己的暗杠在 tableView 中不隐藏，会被识别为明杠，统一显示正好避开。
const texts: Partial<Record<string, string>> = {
  吃: "吃", 碰: "碰", 明杠: "杠", 暗杠: "杠", 补杠: "杠", 胡: "胡", 自摸: "自摸",
};
// 与 table.css 中 .call-pop 的动画时长一致（放大 0.2 秒、停留约 1 秒、淡出 0.3 秒）。
export const popDuration = 1500;

export type CallPop = { seat: Seat; text: string; id: number };

// 比较前后两个视图的公开报牌，返回要弹出的文字。一炮多响会返回每位胡牌者各一条。
export function popCalls(before: TableView, after: TableView): { seat: Seat; text: string }[] {
  return publicCalls(before, after).flatMap(call => {
    const text = texts[call.phrase];
    return text ? [{ seat: call.seat, text }] : [];
  });
}

// 有人吃、碰、杠、胡或自摸时返回要弹出的文字。单机每次渲染都会新建视图，所以只在比较出报牌时更新，
// 结果为空时不清除，由计时器移除。
export function useCallPop(round: TableView) {
  const previous = useRef(round);
  const nextId = useRef(0);
  const [pops, setPops] = useState<CallPop[]>([]);
  useEffect(() => {
    const calls = popCalls(previous.current, round);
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
