import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { Server } from "socket.io";
import { io as connect, type Socket } from "socket.io-client";
import type { Commands, Snapshot, Updates } from "../../packages/lan/protocol.ts";
import { defaults, seatVoices } from "../../packages/lan/protocol.ts";
import { loadRoom, openRoom, socketOptions } from "./room.ts";

const key = (n: number) => n.toString(16).padStart(48, "0");

// 在随机端口上开一个 Socket.IO 服务器，挂两个房间 a、b；客户端用 auth.room 选择房间。
// 这里不校验房主资格（lan.ts 的 Origin 与 127.0.0.1 规则由 tests/lan.mjs 覆盖）。
async function serveRooms() {
  const directory = mkdtempSync(`${tmpdir()}/queyou-room-`);
  const http = createServer();
  const io = new Server<Commands, Updates>(http, socketOptions({ pingInterval: 3500, pingTimeout: 5000 }));
  const rooms = ["a", "b"].map(id => {
    const file = `${directory}/${id}.json`;
    return openRoom(io, loadRoom(file), { file, urls: () => [`url-${id}`] });
  });
  io.on("connection", socket => {
    const { key, room } = socket.handshake.auth;
    const target = rooms[room];
    target.claimHost(key);
    target.attach(socket, key);
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address !== "string");
  const clients: Socket<Updates, Commands>[] = [];
  const open = (room: number, n: number) => {
    const client: Socket<Updates, Commands> = connect(`http://127.0.0.1:${address.port}`, {
      transports: ["websocket"], auth: { key: key(n), room },
    });
    clients.push(client);
    const states: Snapshot[] = [];
    const notices: string[] = [];
    client.on("state", s => states.push(s));
    client.on("notice", m => notices.push(m));
    return { client, states, notices };
  };
  const save = (id: string) => JSON.parse(readFileSync(`${directory}/${id}.json`, "utf8"));
  const close = async () => {
    for (const client of clients) client.disconnect();
    for (const room of rooms) room.close();
    await io.close();
    rmSync(directory, { recursive: true });
  };
  return { rooms, open, save, close };
}

// 轮询直到条件成立，避免固定等待在慢机器上偶发失败。
async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(check(), "等待超时");
}
// 没有消息到达的断言需要先等一段时间。
const settle = () => new Promise(resolve => setTimeout(resolve, 100));

test("loadRoom 给旧存档补默认值，文件不存在时返回空房间", () => {
  const directory = mkdtempSync(`${tmpdir()}/queyou-room-`);
  try {
    const empty = loadRoom(`${directory}/missing.json`);
    assert.deepEqual(empty.players, [null, null, null, null]);
    assert.deepEqual(empty.profiles, defaults);
    assert.equal(empty.dealer, 0);
    assert.equal("voices" in empty, false, "语音固定按座位分配，不再存在房间里");
    const file = `${directory}/old.json`;
    writeFileSync(file, JSON.stringify({ players: [null, null, null, null], profiles: defaults, revision: 3, voices: [0, 1, 2, 3] }));
    const old = loadRoom(file);
    assert.equal(old.dealer, 0);
    assert.equal(old.revision, 3);
    // 局域网存档里已取消的专家/大师改成困难，牌风保留。
    writeFileSync(file, JSON.stringify({ players: [null, null, null, null], revision: 0,
      profiles: { 1: { level: "专家", style: "速攻" }, 2: { level: "大师", style: "大牌" }, 3: { level: "新手", style: "防守" } } }));
    assert.deepEqual(loadRoom(file).profiles, {
      1: { level: "困难", style: "速攻" }, 2: { level: "困难", style: "大牌" }, 3: { level: "新手", style: "防守" },
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("同一服务器上的两个房间各自广播、各自存档，消息不串房", async () => {
  const { rooms, open, save, close } = await serveRooms();
  try {
    const a = open(0, 1);
    const b = open(1, 2);
    await until(() => !!a.states.length && !!b.states.length);
    assert.equal(a.states.at(-1)?.me, 0);
    assert.deepEqual(a.states.at(-1)?.urls, ["url-a"]);
    assert.deepEqual(a.states.at(-1)?.names, ["房主", "阿花", "叶师傅", "雷当"]);
    assert.deepEqual(a.states.at(-1)?.voices, seatVoices);
    assert.equal(b.states.at(-1)?.me, 0);
    assert.deepEqual(b.states.at(-1)?.urls, ["url-b"]);

    // 房间 a 的客人申请加入：只有 a 的房主看到申请。
    const guest = open(0, 3);
    await until(() => !!guest.states.length);
    const bCount = b.states.length;
    guest.client.emit("join", "小王");
    await until(() => !!a.states.at(-1)?.requests.length);
    await settle();
    assert.deepEqual(a.states.at(-1)?.requests.map(r => r.name), ["小王"]);
    assert.equal(b.states.length, bCount);
    assert.deepEqual(b.states.at(-1)?.requests, []);

    // notice 只发给本房间。
    rooms[1].notice("只给 b");
    await until(() => b.notices.length > 0);
    await settle();
    assert.deepEqual(b.notices, ["只给 b"]);
    assert.deepEqual(a.notices, []);
    assert.deepEqual(guest.notices, []);

    // 审批后只写 a 的存档。
    a.client.emit("approve", a.states.at(-1)!.requests[0].id, true);
    await until(() => guest.states.at(-1)?.me === 1);
    assert.equal(save("a").players[1].name, "小王");
    assert.equal(save("b").players[1], null);
    assert.equal(guest.states.at(-1)?.me, 1);

    // 同一密钥连进另一个房间不会顶掉它在本房间的连接。
    const elsewhere = open(1, 3);
    await until(() => !!elsewhere.states.length);
    await settle();
    assert.ok(guest.client.connected);
    assert.equal(elsewhere.states.at(-1)?.me, null);
    assert.deepEqual(a.states.at(-1)?.missing, []);
  } finally {
    await close();
  }
});

test("掉线、拒绝提示、开局与重连顶号只影响本房间", async () => {
  const { open, save, close } = await serveRooms();
  try {
    const a = open(0, 1);
    const b = open(1, 2);
    await until(() => !!a.states.length && !!b.states.length);

    // 拒绝提示只回给发命令的连接。
    b.client.emit("lobby");
    await until(() => b.notices.length > 0);
    await settle();
    assert.deepEqual(b.notices, ["本局尚未结束。"]);
    assert.deepEqual(a.notices, []);

    // a 的客人入座后掉线：只有 a 显示掉线座位，b 收不到任何状态。
    const guest = open(0, 3);
    await until(() => !!guest.states.length);
    guest.client.emit("join", "小王");
    await until(() => !!a.states.at(-1)?.requests.length);
    a.client.emit("approve", a.states.at(-1)!.requests[0].id, true);
    await until(() => guest.states.at(-1)?.me === 1);
    const bCount = b.states.length;
    guest.client.disconnect();
    await until(() => a.states.at(-1)?.missing.length === 1);
    await settle();
    assert.deepEqual(a.states.at(-1)?.missing, [1]);
    assert.equal(b.states.length, bCount);
    assert.deepEqual(b.states.at(-1)?.missing, []);

    // 有人掉线时不能开局；提示只给 a 的房主。
    a.client.emit("start");
    await until(() => a.notices.length > 0);
    await settle();
    assert.deepEqual(a.notices, ["请先处理申请，并确认所有玩家在线。"]);
    assert.deepEqual(b.notices, ["本局尚未结束。"]);

    // 房主在大厅移除掉线座位后开局：只有 a 进入对局、版本递增并存档。
    a.client.emit("release", 1);
    await until(() => a.states.at(-1)?.humans[1] === false);
    a.client.emit("start");
    await until(() => !!a.states.at(-1)?.playing);
    await settle();
    assert.equal(a.states.at(-1)?.revision, 1);
    assert.ok(a.states.at(-1)?.table);
    assert.deepEqual(a.states.at(-1)?.voices, seatVoices, "开局后仍发固定语音表");
    assert.ok(save("a").round);
    assert.equal(save("a").revision, 1);
    assert.equal(b.states.length, bCount);
    assert.equal(b.states.at(-1)?.playing, false);
    assert.equal(save("b").round, undefined);
    assert.equal(save("b").revision, 0);

    // 同一房间里同一密钥重新连接会顶掉旧连接，另一房间不受影响。
    const again = open(0, 1);
    await until(() => !a.client.connected && !!again.states.length);
    await settle();
    assert.equal(again.states.at(-1)?.me, 0);
    assert.equal(again.states.at(-1)?.playing, true);
    assert.ok(b.client.connected);
    assert.equal(b.states.length, bCount);
  } finally {
    await close();
  }
});
