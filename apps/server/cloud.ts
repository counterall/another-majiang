import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";
import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { Server, type Socket } from "socket.io";
import { bots, defaults, protocolVersion, refusals, type Commands, type Refusal, type Updates } from "../../packages/lan/protocol.ts";
import { loadRoom, newRoom, openRoom, socketOptions, type Heartbeat, type RoomState } from "./room.ts";

// 手机流量下网络切换频繁，心跳放宽，短暂断网不算掉线。
export const cloudHeartbeat: Heartbeat = { pingInterval: 25_000, pingTimeout: 20_000 };
// 云端只允许普通/困难电脑：不需要 worker，单核小机器也跑得动。
export const cloudLevels = ["普通", "困难"] as const;

const keyPattern = /^[a-f0-9]{48}$/;
const roomPattern = /^[a-f0-9]{8}$/;
const codePattern = /^[a-f0-9]{32}$/;
const newRoomId = () => randomBytes(4).toString("hex");
// 邀请码 128 位，猜不中，所以加入不限流。
const newCode = () => randomBytes(16).toString("hex");

export type CloudConfig = {
  port: number;
  // 网页的源（GitHub Pages，如 `https://name.github.io`），所有连接的 Origin 必须与它相同。
  origin: string;
  // 建房的共享口令，至少 12 位。
  passphrase: string;
  // 房间上限 1～3。
  rooms: number;
  // 存档目录，每个房间一份 `rooms/<房间号>.json`。
  dataDir: string;
  // 房间里没有任何连接持续多久后关闭并删除存档（毫秒）。
  idle?: number;
  // 每个 IP 在 `window` 毫秒内最多输错几次口令。
  attempts?: { limit: number; window: number };
  heartbeat?: Heartbeat;
  // 监听地址，默认只监听本机，由 Caddy 反向代理并提供 HTTPS；本地让局域网设备测试时设为 0.0.0.0。
  host?: string;
};

// 从环境变量读取配置；不合法时抛出说明原因的错误。
export function configFromEnv(env: NodeJS.ProcessEnv): CloudConfig {
  const port = Number(env.PORT ?? 3000);
  const rooms = Number(env.ROOMS ?? 2);
  const origin = env.ORIGIN ?? "";
  const passphrase = env.PASSPHRASE ?? "";
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT 必须是 1～65535 的整数。");
  if (![1, 2, 3].includes(rooms)) throw new Error("ROOMS 只能是 1、2 或 3。");
  if (!/^https?:\/\/[^/]+$/.test(origin)) throw new Error("ORIGIN 必须是网页的源，如 https://name.github.io（末尾不带 /）。");
  if ([...passphrase].length < 12) throw new Error("PASSPHRASE 至少 12 位。");
  const config: CloudConfig = { port, origin, passphrase, rooms, dataDir: env.DATA_DIR || ".queyou-cloud" };
  if (env.HOST) config.host = env.HOST;
  return config;
}

type CloudRoom = RoomState & { id: string; code: string };
type Opened = { state: CloudRoom; room: ReturnType<typeof openRoom>; timer?: ReturnType<typeof setTimeout> };

// 握手被拒时客户端在 connect_error 中收到 `data.reason`。
function refuse(reason: Refusal, room?: string) {
  return Object.assign(new Error(reason), { data: room ? { reason, room } : { reason } });
}

// Caddy 把真实客户端地址追加在 X-Forwarded-For 末尾；只信任最后一项（服务器只监听本机）。
function clientIp(req: IncomingMessage) {
  const forwarded = req.headers["x-forwarded-for"];
  const last = (Array.isArray(forwarded) ? forwarded.at(-1) : forwarded)?.split(",").at(-1)?.trim();
  return last || req.socket.remoteAddress || "";
}

// 限流按「来源」计：IPv4 按单个地址，IPv6 按 /64 前缀（一个用户通常拥有整个 /64，可以随意换地址）。
export function limitKey(ip: string) {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return mapped;
  if (!isIPv6(ip)) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

const digest = (text: string) => createHash("sha256").update(text).digest();

// 云端联机服务器：多个房间，建房要共享口令，加入要邀请码。只提供 Socket.IO，网页在 GitHub Pages。
export function serveCloud(config: CloudConfig) {
  const idle = config.idle ?? 30 * 60_000;
  const attempts = config.attempts ?? { limit: 5, window: 10 * 60_000 };
  const directory = `${config.dataDir}/rooms`;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const passphrase = digest(config.passphrase);
  // 只有 Socket.IO；`/health` 供部署后检查服务是否在运行。
  const http = createServer((req, res) => {
    if (req.url === "/health") res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    else res.writeHead(404).end();
  });
  const io = new Server<Commands, Updates>(http, {
    ...socketOptions(config.heartbeat ?? cloudHeartbeat),
    allowRequest: (req, done) => {
      const allowed = req.headers.origin === config.origin;
      if (!allowed) refusedOrigin(req.headers.origin);
      done(null, allowed);
    },
  });
  // 来源不符时浏览器只看到「无法连接」，在服务器日志里说明原因；每个来源只记一次，最多 20 个，免得被扫描刷屏。
  const refusedOrigins = new Set<string>();
  function refusedOrigin(origin: string | undefined) {
    const shown = origin ?? "（无）";
    if (refusedOrigins.has(shown) || refusedOrigins.size >= 20) return;
    refusedOrigins.add(shown);
    console.warn(`拒绝连接：网页来源 ${shown} 与 ORIGIN ${config.origin} 不一致。`);
  }
  const rooms = new Map<string, Opened>();
  // IP → 口令输错的时间。
  const failures = new Map<string, number[]>();

  function presence(id: string, online: number) {
    const opened = rooms.get(id);
    if (!opened) return;
    clearTimeout(opened.timer);
    opened.timer = online ? undefined : setTimeout(() => dissolve(id), idle);
  }

  function open(state: CloudRoom) {
    const file = `${directory}/${state.id}.json`;
    const room = openRoom(io, state, {
      file, levels: cloudLevels,
      invite: () => ({ room: state.id, code: state.code }),
      presence: online => presence(state.id, online),
    });
    rooms.set(state.id, { state, room });
    presence(state.id, 0);
    return rooms.get(state.id)!;
  }

  // 关闭房间、断开所有连接并删除存档。
  function dissolve(id: string, message?: string) {
    const opened = rooms.get(id);
    if (!opened) return;
    rooms.delete(id);
    clearTimeout(opened.timer);
    if (message) opened.room.notice(message);
    opened.room.close();
    rmSync(`${directory}/${id}.json`, { force: true });
  }

  // 重启后恢复所有房间；它们此时都无人连接，开始计时。
  for (const name of readdirSync(directory)) {
    const id = name.match(/^([a-f0-9]{8})\.json$/)?.[1];
    if (!id) continue;
    let state: CloudRoom;
    try {
      state = loadRoom(`${directory}/${name}`) as CloudRoom;
    } catch (error) {
      // 读不了的存档改名留着排查，不让服务反复崩溃重启。
      console.error(`无法读取房间存档 ${name}，已改名为 ${name}.bad`, error);
      renameSync(`${directory}/${name}`, `${directory}/${name}.bad`);
      continue;
    }
    if (!state.players?.[0]) {
      // 没有房主的存档无法使用。
      rmSync(`${directory}/${name}`, { force: true });
      continue;
    }
    state.id = id;
    // 云端只跑普通/困难电脑：存档里的其他难度（手改的文件）改为困难，不在服务器上开 worker。
    state.profiles ??= structuredClone(defaults);
    for (const seat of bots) {
      if (!(cloudLevels as readonly string[]).includes(state.profiles[seat]?.level)) state.profiles[seat] = { ...defaults[seat], level: "困难" };
    }
    const valid = typeof state.code === "string" && codePattern.test(state.code);
    if (!valid) state.code = newCode();
    const { room } = open(state);
    // 补上的邀请码立即存档，否则再次重启又会变。
    if (!valid) room.refresh();
  }

  // 每人同时只在一个房间：入座（含房主）只能在一处，连接也只保留一条。
  const seatedIn = (key: string) => [...rooms.values()].find(r => r.room.seatOf(key) !== undefined);
  // 本机密钥 → 当前连接（不论哪个房间）。
  const sockets = new Map<string, Socket<Commands, Updates>>();

  function limited(ip: string, now: number) {
    // 很多 IP 输错过时顺带清掉过期记录，避免表无限增长。
    if (failures.size > 1000) {
      for (const [other, times] of failures) if (now - times.at(-1)! >= attempts.window) failures.delete(other);
    }
    const recent = (failures.get(ip) ?? []).filter(t => now - t < attempts.window);
    if (recent.length) failures.set(ip, recent);
    else failures.delete(ip);
    return recent.length >= attempts.limit;
  }

  function matches(given: unknown, expected: Buffer) {
    return typeof given === "string" && timingSafeEqual(digest(given), expected);
  }

  io.use((socket, next) => {
    const auth = socket.handshake.auth;
    if (auth?.version !== protocolVersion) return next(refuse("版本不符"));
    if (typeof auth.key !== "string" || !keyPattern.test(auth.key)) return next(refuse("身份无效"));
    const key: string = auth.key;
    const seated = seatedIn(key);
    if ("passphrase" in auth) {
      const ip = limitKey(clientIp(socket.request));
      const now = Date.now();
      if (limited(ip, now)) return next(refuse("尝试过多"));
      if (!matches(auth.passphrase, passphrase)) {
        failures.set(ip, [...(failures.get(ip) ?? []), now]);
        return next(refuse("口令错误"));
      }
      // 每个密钥最多建一个房间：已建过就回到自己的房间；在别人房间入座时不能建房。
      if (seated) {
        if (seated.room.seatOf(key) !== 0) return next(refuse("已在其他房间", seated.state.id));
        socket.data.room = seated.state.id;
        return next();
      }
      if (rooms.size >= config.rooms) return next(refuse("房间已满"));
      const state: CloudRoom = { ...newRoom(), id: newRoomId(), code: newCode() };
      while (rooms.has(state.id)) state.id = newRoomId();
      state.players[0] = { key, name: "房主" };
      open(state).room.refresh();
      socket.data.room = state.id;
      return next();
    }
    const { room: id, code } = auth;
    const opened = typeof id === "string" && roomPattern.test(id) ? rooms.get(id) : undefined;
    if (!opened) return next(refuse("邀请失效"));
    if (seated && seated !== opened) return next(refuse("已在其他房间", seated.state.id));
    // 已入座的人凭本机密钥重连，不需要当前邀请码。
    if (opened.room.seatOf(key) === undefined &&
        !(typeof code === "string" && codePattern.test(code) && matches(code, digest(opened.state.code))))
      return next(refuse("邀请失效"));
    socket.data.room = id;
    next();
  });

  io.on("connection", (socket: Socket<Commands, Updates>) => {
    const key: string = socket.handshake.auth.key;
    const opened = rooms.get(socket.data.room);
    // 认证与连接之间房间被解散。
    if (!opened) return void socket.disconnect();
    const { room, state } = opened;
    // 认证之后、连接之前在别的房间被批准入座。
    const seated = seatedIn(key);
    if (seated && seated !== opened) {
      socket.emit("notice", refusals.已在其他房间);
      return void socket.disconnect();
    }
    // 同一密钥在别的房间的连接（未入座的旁观或待审批申请）断开；同一房间内由 attach 顶号。
    const previous = sockets.get(key);
    sockets.set(key, socket);
    if (previous && previous.data.room !== state.id) {
      previous.emit("notice", "你已进入另一个房间，这里的连接已断开。");
      previous.disconnect();
    }
    socket.on("disconnect", () => {
      if (sockets.get(key) === socket) sockets.delete(key);
    });
    const isHost = () => rooms.get(state.id) === opened && room.seatOf(key) === 0;
    socket.on("rotate", () => {
      if (!isHost()) return void socket.emit("notice", "只有房主可以换邀请码。");
      state.code = newCode();
      room.dropGuests("邀请码已更换，请向房主索取新链接。");
      room.refresh();
    });
    socket.on("dissolve", () => {
      if (!isHost()) return void socket.emit("notice", "只有房主可以解散房间。");
      dissolve(state.id, "房主已解散房间。");
    });
    room.attach(socket, key);
  });

  http.listen(config.port, config.host ?? "127.0.0.1");
  // 停止服务（不删除存档）。断开连接会触发 presence，所以先清空房间表。
  const close = async () => {
    const opened = [...rooms.values()];
    rooms.clear();
    for (const { room, timer } of opened) {
      clearTimeout(timer);
      room.close();
    }
    await io.close();
  };
  return { http, io, close };
}

if (import.meta.main) {
  let config: CloudConfig;
  try {
    config = configFromEnv(process.env);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  const { http } = serveCloud(config);
  http.on("listening", () => console.log(`云端联机服务器在 ${config.host ?? "127.0.0.1"}:${config.port}，房间上限 ${config.rooms}。`));
}
