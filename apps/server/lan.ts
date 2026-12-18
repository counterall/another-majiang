import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import type { Replay } from "../../packages/engine/replay.ts";
import { Worker } from "node:worker_threads";
import { networkInterfaces } from "node:os";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Server } from "socket.io";
import sirv from "sirv";
import { decide } from "../../packages/ai/bot.ts";
import { thinkingDelay } from "../../packages/ai/single.ts";
import { levels, styles, usesSearch } from "../../packages/ai/profile.ts";
import { legalActions, nextDealer, play, startRound, type Action, type Round } from "../../packages/engine/round.ts";
import { botView } from "../../packages/engine/view.ts";
import { seats, tableView } from "../../packages/engine/table.ts";
import type { Seat } from "../../packages/engine/score.ts";
import { bots, defaults, shuffleVoices, type Commands, type Updates, type Opponents } from "../../packages/lan/protocol.ts";

type Player = { name: string; key: string };
type Room = {
  voices: number[];
  players: (Player | null)[];
  profiles: Opponents;
  round?: Round;
  // 下一次开局的庄家；对局中与 round.dealer 相同。
  dealer: Seat;
  records?: Replay[];
  revision: number;
};

export function serve(port: number, directory: string, host = "0.0.0.0") {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = `${directory}/table.json`;
  const room: Room = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {
    players: [null, null, null, null], profiles: structuredClone(defaults), revision: 0, voices: shuffleVoices(), dealer: 0,
  };
  room.voices ??= shuffleVoices();
  // 旧版 table.json 没有庄家字段。
  room.dealer ??= 0;
  if (room.round) room.round.dealer ??= 0;
  const http = createServer(sirv("dist"));
  const io = new Server<Commands, Updates>(http, {
    transports: ["websocket"], pingInterval: 3500, pingTimeout: 5000, maxHttpBufferSize: 4096,
    allowRequest: (req, done) => done(null, req.headers.origin === `http://${req.headers.host}`),
  });
  const connections = new Map<string, string>();
  const pending = new Map<string, Player>();
  const urls: string[] = [];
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
  http.on("close", stopDecision);

  function broadcast() {
    const names = room.players.map((p, i) => p?.name ?? ["房主", "小林", "老周", "阿晴"][i]);
    for (const [key, id] of connections) {
      const me = seatOf(key);
      io.to(id).emit("state", {
        me: me ?? null, names, missing: missing(), humans: room.players.map(Boolean),
        profiles: room.profiles, voices: room.voices, waiting: pending.has(id),
        requests: me === 0 ? Array.from(pending, ([id, p]) => ({ id, name: p.name })) : [],
        urls: me === 0 ? urls : [], playing: !!room.round, revision: room.revision,
        table: room.round && me !== undefined ? tableView(room.round, me) : undefined,
        replay: room.round?.phase.kind === "结束" && me !== undefined ? room.records?.[me] : undefined,
      });
    }
  }

  function update() {
    stopDecision();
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
          io.emit("notice", "电脑推演失败，本次改用困难策略。");
          apply(decide(view, { ...profile, level: "困难" }));
        });
      }, thinkingDelay(r.phase));
    }
  }

  io.on("connection", socket => {
    const { key, owner } = socket.handshake.auth;
    const local = socket.handshake.address === "127.0.0.1";
    if (typeof key !== "string" || !/^[a-f0-9]{48}$/.test(key) ||
        ((owner || seatOf(key) === 0) && !local)) {
      socket.emit("notice", "请在房主电脑使用本机地址开桌，其他设备请用邀请链接。");
      socket.disconnect();
      return;
    }
    if (owner && local && !room.players[0] && seatOf(key) === undefined) {
      room.players[0] = { key, name: "房主" };
    }
    const previous = connections.get(key);
    connections.set(key, socket.id);
    if (previous) io.sockets.sockets.get(previous)?.disconnect();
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
          !levels.includes(profile?.level) || !styles.includes(profile?.style))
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
      if (connections.get(key) === socket.id) connections.delete(key);
      if (seatOf(key) !== undefined) update();
      else broadcast();
    });
    if (seatOf(key) !== undefined) update();
    else broadcast();
  });
  http.listen(port, host, () => {
    const addr = http.address();
    if (!addr || typeof addr === "string") throw new Error("无法确定联机端口");
    for (const info of Object.values(networkInterfaces()).flat()) {
      if (info?.family === "IPv4" && !info.internal) urls.push(`http://${info.address}:${addr.port}/?join`);
    }
    console.log(`房主请打开 http://127.0.0.1:${addr.port}/?host 。仅限可信局域网。`);
  });
  return { http, io };
}

if (import.meta.main) serve(8080, ".queyou");
