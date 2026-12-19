import type { Action } from "./round.ts";
import type { TableView } from "./table.ts";
import type { botView } from "./view.ts";

export type Step = { view: ReturnType<typeof botView>; action: Action };
export type Replay = { id: string; steps: Step[] };
export type Game = Replay & {
  date: number;
  mode: "单机" | "联机";
  names: string[];
  // 旧记录没有 latest/reveal（PR 2 之前保存的），读取时按可选处理。
  final: Omit<TableView, "latest" | "reveal"> & Partial<Pick<TableView, "latest" | "reveal">>;
};
