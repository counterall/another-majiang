import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { mkdirSync } from "node:fs";
import { Server } from "socket.io";
import sirv from "sirv";
import type { Commands, Updates } from "../../packages/lan/protocol.ts";
import { loadRoom, openRoom, socketOptions, type Heartbeat } from "./room.ts";

// 局域网心跳很短，掉线能很快显示出来。
export const lanHeartbeat: Heartbeat = { pingInterval: 3500, pingTimeout: 5000 };

// 局域网服务器：一个房间，存档在 `<directory>/table.json`。房主必须从 127.0.0.1 连接。
export function serve(port: number, directory: string, host = "0.0.0.0") {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = `${directory}/table.json`;
  const http = createServer(sirv("dist"));
  const io = new Server<Commands, Updates>(http, {
    ...socketOptions(lanHeartbeat),
    allowRequest: (req, done) => done(null, req.headers.origin === `http://${req.headers.host}`),
  });
  const urls: string[] = [];
  const room = openRoom(io, loadRoom(file), { file, urls: () => urls });
  http.on("close", room.close);

  io.on("connection", socket => {
    const { key, owner } = socket.handshake.auth;
    const local = socket.handshake.address === "127.0.0.1";
    if (typeof key !== "string" || !/^[a-f0-9]{48}$/.test(key) ||
        ((owner || room.seatOf(key) === 0) && !local)) {
      socket.emit("notice", "请在房主电脑使用本机地址开桌，其他设备请用邀请链接。");
      socket.disconnect();
      return;
    }
    if (owner && local) room.claimHost(key);
    room.attach(socket, key);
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
