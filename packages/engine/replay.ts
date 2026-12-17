import type { Action } from "./round.ts";
import type { TableView } from "./table.ts";
import type { botView } from "./view.ts";

export type Step = { view: ReturnType<typeof botView>; action: Action };
export type Replay = { id: string; steps: Step[] };
export type Game = Replay & {
  date: number;
  mode: "单机" | "联机";
  names: string[];
  final: TableView;
};
