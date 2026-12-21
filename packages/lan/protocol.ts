import type { Profile } from "../ai/profile.ts";
import type { Seat } from "../engine/score.ts";
import type { TableView } from "../engine/table.ts";
import type { Replay } from "../engine/replay.ts";

export const bots = [1, 2, 3] as const;
// 电脑默认名（按座位）：1 号座位阿花、2 号叶师傅、3 号雷当。0 号座位是房主（单机时是玩家）。
export const botNames = { 1: "阿花", 2: "叶师傅", 3: "雷当" } as const;
// 每个座位的固定报牌声音（voiceOffsets.ts 里的声音下标：0 zm_yunjian 男、1 zm_yunyang 男、
// 2 zf_xiaobei 女、3 zf_xiaoxiao 女）：1 阿花 → zf_xiaoxiao，2 叶师傅 → zm_yunjian，
// 3 雷当 → zm_yunyang；0 号座位是人类，不播语音，占位。
export const seatVoices: number[] = [2, 3, 0, 1];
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
  // 云端：只发给房主的邀请（链接为 `…/?room=<room>#<code>`）。局域网没有此字段。
  invite?: { room: string; code: string };
  // 云端：本房间允许的电脑难度。没有此字段时全部难度可选。
  levels?: Profile["level"][];
};

// 云端协议版本：握手时客户端发送，与服务器不符时拒绝连接（客户端提示刷新页面）。
export const protocolVersion = 1;
// 云端握手。建房用共享口令；加入和重连用房间号与邀请码（已入座的密钥不需要当前邀请码）。
export type CloudAuth = { version: number; key: string } & (
  | { passphrase: string }
  | { room: string; code: string }
);
// 云端拒绝连接的原因：在 connect_error 的 `data.reason` 中。
export const refusals = {
  版本不符: "联机服务器已更新，请刷新页面。",
  身份无效: "本机身份无效，请刷新页面。",
  口令错误: "建房口令错误。",
  尝试过多: "口令错误次数过多，请稍后再试。",
  房间已满: "云端房间已满，请稍后再试。",
  邀请失效: "邀请链接已失效，请向房主索取新链接。",
  // 每人同时只能在一个房间：已在别的房间入座（含当房主）时拒绝，`data.room` 是那个房间号，可凭本机密钥回去。
  已在其他房间: "你已在另一个房间入座，请先回去离座或打完。",
} as const;
export type Refusal = keyof typeof refusals;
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
  // 云端房主：换邀请码（旧链接立即失效）、解散房间。局域网服务器忽略。
  rotate(): void;
  dissolve(): void;
}
export interface Updates {
  state(snapshot: Snapshot): void;
  notice(message: string): void;
}
