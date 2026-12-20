import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { Server } from "socket.io";
import { io as connect, type Socket } from "socket.io-client";
import type { Commands, Snapshot, Updates } from "../../packages/lan/protocol.ts";
import { defaults } from "../../packages/lan/protocol.ts";
import { loadRoom, openRoom, socketOptions } from "./room.ts";

const key = (n: number) => n.toString(16).padStart(48, "0");

test("loadRoom 给旧存档补默认值，文件不存在时返回空房间", () => {
  const directory = mkdtempSync(`${tmpdir()}/queyou-room-`);
  try {
    const empty = loadRoom(`${directory}/missing.json`);
    assert.deepEqual(empty.players, [null, null, null, null]);
    assert.deepEqual(empty.profiles, defaults);
    assert.equal(empty.dealer, 0);
    assert.equal(empty.voices.length, 4);
    const file = `${directory}/old.json`;
    writeFileSync(file, JSON.stringify({ players: [null, null, null, null], profiles: defaults, revision: 3 }));
    const old = loadRoom(file);
    assert.equal(old.dealer, 0);
    assert.equal(old.revision, 3);
    assert.deepEqual([...old.voices].sort(), [0, 1, 2, 3]);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("同一服务器上的两个房间各自广播、各自存档，消息不串房", async () => {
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
  // 轮询直到条件成立，避免固定等待在慢机器上偶发失败。
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(check(), "等待超时");
  };
  // 没有消息到达的断言需要先等一段时间。
  const settle = () => new Promise(resolve => setTimeout(resolve, 100));
  try {
    const a = open(0, 1);
    const b = open(1, 2);
    await until(() => !!a.states.length && !!b.states.length);
    assert.equal(a.states.at(-1)?.me, 0);
    assert.deepEqual(a.states.at(-1)?.urls, ["url-a"]);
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
    assert.equal(JSON.parse(readFileSync(`${directory}/a.json`, "utf8")).players[1].name, "小王");
    assert.equal(JSON.parse(readFileSync(`${directory}/b.json`, "utf8")).players[1], null);
    assert.equal(guest.states.at(-1)?.me, 1);

    // 同一密钥连进另一个房间不会顶掉它在本房间的连接。
    const elsewhere = open(1, 3);
    await until(() => !!elsewhere.states.length);
    await settle();
    assert.ok(guest.client.connected);
    assert.equal(elsewhere.states.at(-1)?.me, null);
    assert.deepEqual(a.states.at(-1)?.missing, []);
  } finally {
    for (const client of clients) client.disconnect();
    for (const room of rooms) room.close();
    await io.close();
    rmSync(directory, { recursive: true });
  }
});
