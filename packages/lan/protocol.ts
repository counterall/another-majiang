import type { Profile } from "../ai/profile.ts";
import type { Seat } from "../engine/score.ts";
import type { TableView } from "../engine/table.ts";
import type { Replay } from "../engine/replay.ts";

export const bots = [1, 2, 3] as const;
export function shuffleVoices() {
  const order = [0, 1, 2, 3];
  const random = crypto.getRandomValues(new Uint32Array(4));
  for (let i = 3; i > 0; i--) {
    const j = Math.floor(random[i] / 2 ** 32 * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
export type Opponents = Record<typeof bots[number], Profile>;
export const defaults: Opponents = {
  1: { level: "普通", style: "速攻" },
  2: { level: "困难", style: "防守" },
  3: { level: "普通", style: "大牌" },
};
export type Snapshot = {
  voices: number[];
  me: Seat | null;
  names: string[];
  humans: boolean[];
  // 掉线的座位编号。
  missing: Seat[];
  profiles: Opponents;
  waiting: boolean;
  requests: { id: string; name: string }[];
  urls: string[];
  playing: boolean;
  revision: number;
  table?: TableView;
  replay?: Replay;
};
export interface Commands {
  join(name: string): void;
  approve(id: string, accept: boolean): void;
  release(seat: Seat): void;
  configure(seat: Seat, profile: Profile): void;
  start(): void;
  lobby(): void;
  // 房主放弃进行中的一局并回到房间，庄家不变。
  abandon(): void;
  move(revision: number, index: number): void;
}
export interface Updates {
  state(snapshot: Snapshot): void;
  notice(message: string): void;
}
