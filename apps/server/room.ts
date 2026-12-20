import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import type { Server, Socket } from "socket.io";
import type { Replay } from "../../packages/engine/replay.ts";
import { decide } from "../../packages/ai/bot.ts";
import { thinkingDelay } from "../../packages/ai/single.ts";
import { levels, styles, usesSearch, type Profile } from "../../packages/ai/profile.ts";
import { legalActions, nextDealer, play, startRound, type Action, type Round } from "../../packages/engine/round.ts";
import { botView } from "../../packages/engine/view.ts";
import { seats, tableView } from "../../packages/engine/table.ts";
import type { Seat } from "../../packages/engine/score.ts";
import { bots, defaults, shuffleVoices, type Commands, type Updates, type Opponents } from "../../packages/lan/protocol.ts";

type Player = { name: string; key: string };
// 一个房间的存档（局域网为 `.queyou/table.json`），原样写入 JSON。
export type RoomState = {
  voices: number[];
  players: (Player | null)[];
  profiles: Opponents;
  round?: Round;
  // 下一次开局的庄家；对局中与 round.dealer 相同。
  dealer: Seat;
  records?: Replay[];
  revision: number;
};

// 没有任何人入座的新房间。
export function newRoom(): RoomState {
  return { players: [null, null, null, null], profiles: structuredClone(defaults), revision: 0, voices: shuffleVoices(), dealer: 0 };
}

// 读回存档并给旧版存档缺少的字段补默认值；文件不存在时返回空房间。
export function loadRoom(file: string): RoomState {
  const room: RoomState = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : newRoom();
  room.voices ??= shuffleVoices();
  // 旧版 table.json 没有庄家字段。
  room.dealer ??= 0;
  if (room.round) room.round.dealer ??= 0;
  return room;
}

export type RoomOptions = {
  // 存档路径；每次状态变化后先写临时文件再改名。
  file: string;
  // 只发给房主（0 号座位）的邀请地址。
  urls?: () => string[];
  // 云端：只发给房主的房间号与邀请码。
  invite?: () => { room: string; code: string };
  // 允许的电脑难度（云端只有普通/困难）；不传时全部可选。
  levels?: readonly Profile["level"][];
  // 本房间在线连接数变化时调用（云端据此计算无人连接的时间）。
  presence?: (online: number) => void;
};

type IO = Server<Commands, Updates>;

export type Heartbeat = { pingInterval: number; pingTimeout: number };
// 各种联机服务器共用的 Socket.IO 选项；心跳按网络环境传入。
export function socketOptions(heartbeat: Heartbeat) {
  return { transports: ["websocket" as const], ...heartbeat, maxHttpBufferSize: 4096 };
}

// 一张牌桌：座位、申请、电脑决策和对局。连接表和所有消息都只属于本房间。
export function openRoom(io: IO, room: RoomState, options: RoomOptions) {
  const { file } = options;
  const allowed = options.levels ?? levels;
  // 关闭后不再存档、广播或推演（云端解散时存档随后被删除）。
  let closed = false;
  // 本机密钥 → 当前连接的 socket id。
  const connections = new Map<string, string>();
  const pending = new Map<string, Player>();
  // 掉线座位按编号发送：客人可以取电脑的名字，按名字查找会对错座位。
  const missing = () => seats.filter(s => { const p = room.players[s]; return p && !connections.has(p.key); });
  const seatOf = (key: string) => seats.find(i => room.players[i]?.key === key);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let worker: Worker | undefined;
  function stopDecision() {
    clearTimeout(timer);
    if (worker) void worker.terminate();
    worker = undefined;
  }

  // 只发给本房间的连接。
  function notice(message: string) {
    for (const id of connections.values()) io.to(id).emit("notice", message);
  }

  function broadcast() {
    const names = room.players.map((p, i) => p?.name ?? ["房主", "小林", "老周", "阿晴"][i]);
    for (const [key, id] of connections) {
      const me = seatOf(key);
      io.to(id).emit("state", {
        me: me ?? null, names, missing: missing(), humans: room.players.map(Boolean),
        profiles: room.profiles, voices: room.voices, waiting: pending.has(id),
        requests: me === 0 ? Array.from(pending, ([id, p]) => ({ id, name: p.name })) : [],
        urls: me === 0 ? options.urls?.() ?? [] : [], playing: !!room.round, revision: room.revision,
        invite: me === 0 ? options.invite?.() : undefined, levels: options.levels && [...options.levels],
        table: room.round && me !== undefined ? tableView(room.round, me) : undefined,
        replay: room.round?.phase.kind === "结束" && me !== undefined ? room.records?.[me] : undefined,
      });
    }
  }

  function update() {
    stopDecision();
    if (closed) return;
    writeFileSync(`${file}.tmp`, JSON.stringify(room), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    broadcast();
    const r = room.round;
    if (!r || missing().length) return;
    const bot = bots.find(s => !room.players[s] && legalActions(r, s).length);
    if (bot !== undefined) {
      timer = setTimeout(() => {
        const view = botView(r, bot);
        const profile = room.profiles[bot];
        const apply = (action: Action) => {
          const phase = r.phase;
          play(r, bot, action);
          if (phase !== r.phase) room.revision++;
          update();
        };
        if (!usesSearch(profile)) return apply(decide(view, profile));
        const task = new Worker(new URL("./decision.worker.ts", import.meta.url), {
          workerData: { view, profile },
        });
        worker = task;
        task.once("message", (action: Action) => {
          if (worker === task) apply(action);
        });
        task.once("error", error => {
          if (worker !== task) return;
          console.error("电脑推演失败", error);
          notice("电脑推演失败，本次改用困难策略。");
          apply(decide(view, { ...profile, level: "困难" }));
        });
      }, thinkingDelay(r.phase));
    }
  }

  // 空的 0 号座位交给此密钥（调用方负责确认它有权当房主）。
  function claimHost(key: string) {
    if (!room.players[0] && seatOf(key) === undefined) room.players[0] = { key, name: "房主" };
  }

  // 接入一个已通过认证的连接；同一密钥的旧连接被顶掉。
  function attach(socket: Socket<Commands, Updates>, key: string) {
    const previous = connections.get(key);
    connections.set(key, socket.id);
    if (previous) io.sockets.sockets.get(previous)?.disconnect();
    else options.presence?.(connections.size);
    const reject = (message: string) => socket.emit("notice", message);
    const isHost = () => seatOf(key) === 0;

    socket.on("join", name => {
      if (!room.players[0] || room.round || seatOf(key) !== undefined || !room.players.includes(null))
        return reject("当前不能加入，请等待房主开放座位。");
      if (typeof name !== "string" || !name.trim() || name.trim().length > 8)
        return reject("请填写 1～8 字昵称。");
      if (room.players.some(p => p?.name === name.trim()) ||
          [...pending.values()].some(p => p.name === name.trim())) return reject("昵称已被使用。");
      pending.set(socket.id, { key, name: name.trim() });
      broadcast();
    });
    socket.on("approve", (id, accept) => {
      const player = pending.get(id);
      const seat = bots.find(s => !room.players[s]);
      if (!isHost() || room.round || !player || typeof accept !== "boolean")
        return reject("申请已失效或无权操作。");
      if (accept && seat === undefined) return reject("座位已满。");
      pending.delete(id);
      if (accept && seat !== undefined) room.players[seat] = player;
      else io.to(id).emit("notice", "房主拒绝了申请。");
      update();
    });
    socket.on("release", seat => {
      if (!seats.includes(seat) || !seat) return reject("不能移除此座位。");
      // 对局中只允许房主把掉线客人的座位交给电脑接替；大厅里规则不变。
      if (room.round ? !isHost() || !missing().includes(seat) : !isHost() && seatOf(key) !== seat)
        return reject("不能移除此座位。");
      room.players[seat] = null;
      update();
    });
    socket.on("abandon", () => {
      if (!isHost() || !room.round || room.round.phase.kind === "结束") return reject("当前不能放弃本局。");
      // 放弃的一局不计庄家轮换：room.dealer 保持不变。
      delete room.round;
      delete room.records;
      room.revision++;
      update();
    });
    socket.on("configure", (seat, profile) => {
      if (!isHost() || room.round || !seats.includes(seat) || !seat || room.players[seat] ||
          !allowed.includes(profile?.level) || !styles.includes(profile?.style))
        return reject("无法修改电脑设置。");
      room.profiles[seat] = { level: profile.level, style: profile.style };
      update();
    });
    socket.on("start", () => {
      if (!isHost() || room.round || missing().length || pending.size)
        return reject("请先处理申请，并确认所有玩家在线。");
      room.round = startRound(Math.random, room.dealer);
      room.voices = shuffleVoices();
      room.records = seats.map(() => ({ id: randomUUID(), steps: [] }));
      room.revision++;
      update();
    });
    socket.on("lobby", () => {
      if (!isHost() || room.round?.phase.kind !== "结束") return reject("本局尚未结束。");
      room.dealer = nextDealer(room.round);
      delete room.round;
      delete room.records;
      update();
    });
    socket.on("move", (revision, index) => {
      const seat = seatOf(key);
      const r = room.round;
      // 过期的操作（如连点时第一次已关闭窗口）静默忽略，不提示错误。
      if (Number.isInteger(revision) && revision < room.revision) return;
      if (!r || seat === undefined || missing().length || revision !== room.revision || !Number.isInteger(index))
        return reject("对局暂停或操作已过期。");
      // 同一响应窗口中重复应答（连点而窗口未关闭）同样静默忽略。
      if (r.phase.kind === "响应" && r.phase.replies[seat]) return;
      const action = legalActions(r, seat)[index];
      if (!action) return reject("当前不能执行此操作。");
      // 同一次响应窗口中的多个座位共享版本，避免先到的响应使其他选择过期。
      const phase = r.phase;
      room.records?.[seat].steps.push({ view: botView(r, seat), action });
      play(r, seat, action);
      if (phase !== r.phase) room.revision++;
      update();
    });
    socket.on("disconnect", () => {
      pending.delete(socket.id);
      if (connections.get(key) === socket.id) {
        connections.delete(key);
        options.presence?.(connections.size);
      }
      if (closed) return;
      if (seatOf(key) !== undefined) update();
      else broadcast();
    });
    if (seatOf(key) !== undefined) update();
    else broadcast();
  }

  // 断开所有未入座的连接，它们的待审批申请随之清除（云端换邀请码时使用）。
  function dropGuests(message: string) {
    for (const [key, id] of connections) {
      if (seatOf(key) !== undefined) continue;
      io.to(id).emit("notice", message);
      io.sockets.sockets.get(id)?.disconnect();
    }
  }

  // 停止推演并断开本房间所有连接；之后不再存档。
  function close() {
    closed = true;
    stopDecision();
    for (const id of connections.values()) io.sockets.sockets.get(id)?.disconnect();
  }

  return { seatOf, claimHost, attach, notice, dropGuests, refresh: update, close };
}
