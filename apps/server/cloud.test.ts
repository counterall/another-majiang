import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { io as connect, type Socket } from "socket.io-client";
import { protocolVersion, type Commands, type Snapshot, type Updates } from "../../packages/lan/protocol.ts";
import { configFromEnv, limitKey, serveCloud, type CloudConfig } from "./cloud.ts";

const key = (n: number) => n.toString(16).padStart(48, "0");
const origin = "https://pages.example";
const passphrase = "correct horse battery";

// 轮询直到条件成立，避免固定等待在慢机器上偶发失败。
async function until(check: () => boolean, ms = 2000) {
  for (let i = 0; i < ms / 10 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(check(), "等待超时");
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type Client = {
  client: Socket<Updates, Commands>;
  states: Snapshot[];
  notices: string[];
  refused?: string;
  refusedRoom?: string;
  last: () => Snapshot | undefined;
};

// 在随机端口启动云端服务器；`connectAs` 模拟浏览器（带 Origin 头）连接。
async function serve(options: Partial<CloudConfig> = {}, dataDir = mkdtempSync(`${tmpdir()}/queyou-cloud-`)) {
  const server = serveCloud({ port: 0, origin, passphrase, rooms: 2, dataDir, ...options });
  await once(server.http, "listening");
  const address = server.http.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const clients: Socket[] = [];
  const connectAs = (auth: Record<string, unknown>, headers: Record<string, string> = {}): Client => {
    const client: Socket<Updates, Commands> = connect(url, {
      transports: ["websocket"], reconnection: false, forceNew: true,
      auth: { version: protocolVersion, ...auth }, extraHeaders: { origin, ...headers },
    });
    clients.push(client);
    const result: Client = { client, states: [], notices: [], last: () => result.states.at(-1) };
    client.on("state", s => result.states.push(s));
    client.on("notice", m => result.notices.push(m));
    client.on("connect_error", (error: Error & { data?: { reason?: string; room?: string } }) => {
      result.refused = error.data?.reason ?? error.message;
      result.refusedRoom = error.data?.room;
    });
    return result;
  };
  const host = async (n: number, headers?: Record<string, string>) => {
    const c = connectAs({ key: key(n), passphrase }, headers);
    await until(() => !!c.last()?.invite || !!c.refused);
    return c;
  };
  const files = () => readdirSync(`${dataDir}/rooms`);
  const stop = async () => {
    for (const client of clients) client.disconnect();
    await server.close();
  };
  const close = async () => {
    await stop();
    rmSync(dataDir, { recursive: true });
  };
  return { server, dataDir, url, connectAs, host, files, stop, close };
}

// 客人用邀请码进入、报名并由房主同意。
async function seat(c: Awaited<ReturnType<typeof serve>>, hostClient: Client, n: number, name: string) {
  const { room, code } = hostClient.last()!.invite!;
  const guest = c.connectAs({ key: key(n), room, code });
  await until(() => !!guest.last());
  guest.client.emit("join", name);
  await until(() => !!hostClient.last()?.requests.some(r => r.name === name));
  hostClient.client.emit("approve", hostClient.last()!.requests.find(r => r.name === name)!.id, true);
  await until(() => typeof guest.last()?.me === "number");
  return guest;
}

test("configFromEnv 校验口令长度、房间上限和源", () => {
  const env = { ORIGIN: origin, PASSPHRASE: passphrase };
  assert.deepEqual(configFromEnv(env), { port: 3000, origin, passphrase, rooms: 2, dataDir: ".queyou-cloud" });
  assert.equal(configFromEnv({ ...env, ROOMS: "3", PORT: "4000", DATA_DIR: "/var/lib/q" }).rooms, 3);
  assert.equal(configFromEnv({ ...env, HOST: "0.0.0.0" }).host, "0.0.0.0");
  assert.equal(configFromEnv({ ...env, HOST: "" }).host, undefined);
  assert.throws(() => configFromEnv({ ...env, PASSPHRASE: "short" }), /PASSPHRASE/);
  assert.throws(() => configFromEnv({ ...env, PASSPHRASE: undefined }), /PASSPHRASE/);
  for (const ROOMS of ["0", "4", "1.5", "两"]) assert.throws(() => configFromEnv({ ...env, ROOMS }), /ROOMS/);
  for (const ORIGIN of [undefined, "https://pages.example/", "pages.example", "https://a/b"])
    assert.throws(() => configFromEnv({ ...env, ORIGIN }), /ORIGIN/);
  assert.throws(() => configFromEnv({ ...env, PORT: "x" }), /PORT/);
});

test("限流来源：IPv4 按地址，IPv6 按 /64", () => {
  assert.equal(limitKey("1.2.3.4"), "1.2.3.4");
  assert.equal(limitKey("::ffff:1.2.3.4"), "1.2.3.4");
  assert.equal(limitKey("2001:db8:0:1:aaaa::1"), "2001:db8:0:1::/64");
  assert.equal(limitKey("2001:DB8:0000:0001:bbbb:cccc:dddd:eeee"), "2001:db8:0:1::/64");
  assert.equal(limitKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(limitKey("::1"), "0:0:0:0::/64");
  assert.equal(limitKey(""), "");
});

test("握手校验版本、身份、Origin 和口令，口令错误按 IP 限流", async () => {
  const c = await serve({ attempts: { limit: 2, window: 60_000 } });
  try {
    const old = c.connectAs({ key: key(1), passphrase, version: protocolVersion - 1 });
    const bad = c.connectAs({ key: "xyz", passphrase });
    const wrong = c.connectAs({ key: key(1), passphrase: "wrong passphrase" }, { "x-forwarded-for": "1.1.1.1" });
    await until(() => !!old.refused && !!bad.refused && !!wrong.refused);
    assert.equal(old.refused, "版本不符");
    assert.equal(bad.refused, "身份无效");
    assert.equal(wrong.refused, "口令错误");
    // 不提供网页，只有健康检查。
    assert.equal(await (await fetch(`${c.url}/health`)).text(), "ok");
    assert.equal((await fetch(c.url)).status, 404);

    // Origin 不对的连接在握手前就被拒。
    const foreign = c.connectAs({ key: key(1), passphrase }, { origin: "https://evil.example" });
    await until(() => !!foreign.refused);
    assert.notEqual(foreign.refused, undefined);
    assert.ok(!foreign.client.connected);

    // 同一 IP（X-Forwarded-For 最后一项）第二次输错后，正确口令也被拒。
    const again = c.connectAs({ key: key(1), passphrase: 12345 }, { "x-forwarded-for": "9.9.9.9, 1.1.1.1" });
    await until(() => !!again.refused);
    assert.equal(again.refused, "口令错误");
    const blocked = await c.host(1, { "x-forwarded-for": "1.1.1.1" });
    assert.equal(blocked.refused, "尝试过多");
    // 另一个 IP 不受影响；房间号和邀请码不限流。
    const other = await c.host(1, { "x-forwarded-for": "2.2.2.2" });
    assert.equal(other.refused, undefined);
    assert.equal(other.last()?.me, 0);
    assert.deepEqual(c.files(), [`${other.last()!.invite!.room}.json`]);
  } finally {
    await c.close();
  }
});

test("房间上限、每个密钥只建一个房间、邀请码校验", async () => {
  const c = await serve({ rooms: 1 });
  try {
    const a = await c.host(1);
    const invite = a.last()!.invite!;
    assert.match(invite.room, /^[a-f0-9]{8}$/);
    assert.match(invite.code, /^[a-f0-9]{32}$/);
    assert.deepEqual(a.last()?.levels, ["新手", "普通", "困难"]);
    assert.deepEqual(a.last()?.urls, []);

    // 同一密钥再用口令连接回到自己的房间（并顶掉旧连接），不占新房间。
    const again = await c.host(1);
    assert.deepEqual(again.last()?.invite, invite);
    await until(() => !a.client.connected);
    assert.deepEqual(c.files(), [`${invite.room}.json`]);

    const full = await c.host(2);
    assert.equal(full.refused, "房间已满");

    const wrongCode = c.connectAs({ key: key(3), room: invite.room, code: "0".repeat(32) });
    const badRoom = c.connectAs({ key: key(3), room: "../x", code: invite.code });
    const noRoom = c.connectAs({ key: key(3), room: "00000000", code: invite.code });
    await until(() => !!wrongCode.refused && !!badRoom.refused && !!noRoom.refused);
    assert.deepEqual([wrongCode.refused, badRoom.refused, noRoom.refused], ["邀请失效", "邀请失效", "邀请失效"]);

    // 客人看不到邀请码。
    const guest = c.connectAs({ key: key(3), room: invite.room, code: invite.code });
    await until(() => !!guest.last());
    assert.equal(guest.last()?.me, null);
    assert.equal(guest.last()?.invite, undefined);
    assert.deepEqual(guest.last()?.levels, ["新手", "普通", "困难"]);
  } finally {
    await c.close();
  }
});

test("每人同时只在一个房间：入座后不能进别的房间或建房，未入座的连接换房时断开", async () => {
  const c = await serve();
  try {
    const a = await c.host(1);
    const b = await c.host(2);
    const roomA = a.last()!.invite!.room;
    const inviteB = b.last()!.invite!;
    // 房主不能以客人身份进别的房间。
    const hostElsewhere = c.connectAs({ key: key(1), ...inviteB });
    await until(() => !!hostElsewhere.refused);
    assert.equal(hostElsewhere.refused, "已在其他房间");
    assert.equal(hostElsewhere.refusedRoom, roomA);

    // 在 A 入座的客人：不能进 B，也不能用口令建房；凭密钥回 A 照常。
    const guest = await seat(c, a, 3, "小王");
    const toB = c.connectAs({ key: key(3), ...inviteB });
    const create = c.connectAs({ key: key(3), passphrase });
    await until(() => !!toB.refused && !!create.refused);
    assert.deepEqual([toB.refused, create.refused], ["已在其他房间", "已在其他房间"]);
    assert.equal(toB.refusedRoom, roomA);
    assert.ok(guest.client.connected);

    // 大厅里离座后就可以进 B。
    guest.client.emit("release", guest.last()!.me!);
    await until(() => guest.last()?.me === null);
    const nowB = c.connectAs({ key: key(3), ...inviteB });
    await until(() => !!nowB.last() || !!nowB.refused);
    assert.equal(nowB.refused, undefined);

    // 未入座的连接（含待审批申请）在进入另一个房间时被断开，申请随之清除。
    await until(() => !guest.client.connected);
    assert.ok(guest.notices.includes("你已进入另一个房间，这里的连接已断开。"));
    nowB.client.emit("join", "小王");
    await until(() => b.last()!.requests.length === 1);
    const backA = c.connectAs({ key: key(3), room: roomA, code: a.last()!.invite!.code });
    await until(() => !!backA.last());
    await until(() => !nowB.client.connected && b.last()!.requests.length === 0);
  } finally {
    await c.close();
  }
});

test("邀请、审批、开局出牌；云端电脑只能选新手/普通/困难", async () => {
  const c = await serve();
  try {
    const host = await c.host(1);
    const guest = await seat(c, host, 2, "小王");
    assert.equal(guest.last()?.me, 1);
    assert.equal(guest.last()?.invite, undefined);

    host.client.emit("configure", 2, { level: "专家", style: "均衡" } as never);
    await until(() => host.notices.length > 0);
    assert.deepEqual(host.notices, ["无法修改电脑设置。"]);
    host.client.emit("configure", 2, { level: "困难", style: "均衡" });
    await until(() => host.last()?.profiles[2].style === "均衡");
    assert.equal(host.last()?.profiles[2].level, "困难");

    host.client.emit("start");
    await until(() => !!host.last()?.table && !!guest.last()?.table);
    // 庄家（房主）先出第一张牌：牌局进入响应阶段或下一家，版本递增。
    // （打出的牌要等响应窗口关闭才进牌河，客人或电脑可能吃碰，所以不看牌河。）
    const revision = host.last()!.revision;
    host.client.emit("move", revision, 0);
    await until(() => host.last()!.revision > revision);
    const phase = host.last()!.table!.phase;
    assert.ok(!(phase.kind === "出牌" && phase.seat === 0));
  } finally {
    await c.close();
  }
});

test("换邀请码：旧链接立即失效，未入座连接和申请被清掉，已入座的人照常重连", async () => {
  const c = await serve();
  try {
    const host = await c.host(1);
    const old = host.last()!.invite!;
    const seated = await seat(c, host, 2, "小王");
    const waiting = c.connectAs({ key: key(3), ...old });
    await until(() => !!waiting.last());
    waiting.client.emit("join", "小李");
    await until(() => host.last()?.requests.length === 1);

    // 只有房主能换码。
    seated.client.emit("rotate");
    await until(() => seated.notices.length > 0);
    assert.deepEqual(seated.notices, ["只有房主可以换邀请码。"]);

    host.client.emit("rotate");
    await until(() => !waiting.client.connected && host.last()?.invite?.code !== old.code);
    assert.deepEqual(waiting.notices, ["邀请码已更换，请向房主索取新链接。"]);
    await until(() => host.last()?.requests.length === 0);
    assert.equal(host.last()?.invite?.room, old.room);
    assert.ok(seated.client.connected);

    const stale = c.connectAs({ key: key(4), ...old });
    await until(() => !!stale.refused);
    assert.equal(stale.refused, "邀请失效");
    const fresh = c.connectAs({ key: key(4), ...host.last()!.invite! });
    await until(() => !!fresh.last());
    assert.equal(fresh.last()?.me, null);

    // 已入座的客人用旧链接重连也行（凭本机密钥）。
    seated.client.disconnect();
    await until(() => host.last()?.missing.length === 1);
    const back = c.connectAs({ key: key(2), ...old });
    await until(() => back.last()?.me === 1);
    await until(() => host.last()?.missing.length === 0);
  } finally {
    await c.close();
  }
});

test("解散房间：只有房主可以，所有人收到提示并断开，存档删除", async () => {
  const c = await serve({ rooms: 1 });
  try {
    const host = await c.host(1);
    const { room, code } = host.last()!.invite!;
    const guest = await seat(c, host, 2, "小王");
    guest.client.emit("dissolve");
    await until(() => guest.notices.length > 0);
    assert.deepEqual(guest.notices, ["只有房主可以解散房间。"]);

    host.client.emit("dissolve");
    await until(() => !host.client.connected && !guest.client.connected);
    assert.deepEqual(guest.notices.at(-1), "房主已解散房间。");
    assert.deepEqual(c.files(), []);
    const back = c.connectAs({ key: key(2), room, code });
    await until(() => !!back.refused);
    assert.equal(back.refused, "邀请失效");
    // 名额空出来，可以再建房。
    const next = await c.host(3);
    assert.equal(next.refused, undefined);
  } finally {
    await c.close();
  }
});

test("无人连接满时限关闭并删除存档（含进行中的牌局），时限内回来可以接着打", async () => {
  const c = await serve({ idle: 400 });
  try {
    const host = await c.host(1);
    const { room, code } = host.last()!.invite!;
    host.client.emit("start");
    await until(() => !!host.last()?.table);

    // 断开后 200 毫秒回来：房间和牌局都还在，计时清零。
    host.client.disconnect();
    await wait(200);
    const back = c.connectAs({ key: key(1), room, code });
    await until(() => !!back.last()?.table);
    await wait(400);
    assert.ok(back.client.connected);
    assert.deepEqual(c.files(), [`${room}.json`]);

    // 再断开超过时限：房间关闭、存档删除。
    back.client.disconnect();
    await until(() => c.files().length === 0, 3000);
    const late = c.connectAs({ key: key(1), room, code });
    await until(() => !!late.refused);
    assert.equal(late.refused, "邀请失效");
  } finally {
    await c.close();
  }
});

test("重启后恢复房间与牌局，并重新开始无人计时", async () => {
  const first = await serve();
  const { dataDir } = first;
  try {
    const host = await first.host(1);
    const invite = host.last()!.invite!;
    const guest = await seat(first, host, 2, "小王");
    host.client.emit("start");
    await until(() => !!guest.last()?.table);
    await first.stop();

    const second = await serve({ idle: 300 }, dataDir);
    try {
      const back = second.connectAs({ key: key(2), ...invite, code: "f".repeat(32) });
      await until(() => !!back.last()?.table);
      assert.equal(back.last()?.me, 1);
      assert.deepEqual(back.last()?.levels, ["新手", "普通", "困难"]);
      // 房主仍是建房密钥，邀请码不变。
      const owner = second.connectAs({ key: key(1), ...invite });
      await until(() => !!owner.last()?.invite);
      assert.deepEqual(owner.last()?.invite, invite);
      await second.stop();
    } catch (error) {
      await second.stop();
      throw error;
    }

    // 重启后一直没人回来的房间到时关闭。
    const third = await serve({ idle: 200 }, dataDir);
    try {
      assert.equal(third.files().length, 1);
      await until(() => third.files().length === 0, 3000);
      assert.ok(!existsSync(`${dataDir}/rooms/${invite.room}.json`));
    } finally {
      await third.stop();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("恢复时跳过读不了的存档和没有房主的存档，补上的邀请码立即存档", async () => {
  const dataDir = mkdtempSync(`${tmpdir()}/queyou-cloud-`);
  mkdirSync(`${dataDir}/rooms`);
  writeFileSync(`${dataDir}/rooms/0000000a.json`, "{ 坏的");
  writeFileSync(`${dataDir}/rooms/0000000b.json`, JSON.stringify({ players: [null, null, null, null], revision: 0 }));
  writeFileSync(`${dataDir}/rooms/0000000c.json`, JSON.stringify({
    players: [{ key: key(1), name: "房主" }, null, null, null], revision: 0,
    profiles: { 1: { level: "大师", style: "均衡" }, 2: { level: "新手", style: "防守" }, 3: { level: "专家", style: "大牌" } },
  }));
  const c = await serve({}, dataDir);
  try {
    assert.deepEqual(c.files().sort(), ["0000000a.json.bad", "0000000c.json"]);
    const code = JSON.parse(readFileSync(`${dataDir}/rooms/0000000c.json`, "utf8")).code;
    assert.match(code, /^[a-f0-9]{32}$/);
    const host = c.connectAs({ key: key(1), room: "0000000c", code: "0".repeat(32) });
    await until(() => !!host.last());
    assert.deepEqual(host.last()?.invite, { room: "0000000c", code });
    // 已取消的专家/大师改为困难，牌风保留；新手保持不变。
    assert.deepEqual(host.last()?.profiles, {
      1: { level: "困难", style: "均衡" }, 2: { level: "新手", style: "防守" }, 3: { level: "困难", style: "大牌" },
    });
  } finally {
    await c.close();
  }
});

test("缺少版本号按版本不符拒绝；除新手/普通/困难外的难度都被拒，设置不变", async () => {
  const c = await serve();
  try {
    const noVersion = c.connectAs({ key: key(1), passphrase, version: undefined });
    await until(() => !!noVersion.refused);
    assert.equal(noVersion.refused, "版本不符");

    const host = await c.host(1);
    const before = structuredClone(host.last()!.profiles);
    for (const level of ["专家", "大师", "随便"]) host.client.emit("configure", 1, { level, style: "均衡" } as never);
    await until(() => host.notices.length === 3);
    assert.deepEqual(host.notices, Array(3).fill("无法修改电脑设置。"));
    host.client.emit("configure", 1, { level: "新手", style: "均衡" });
    await until(() => host.last()?.profiles[1].level === "新手");
    assert.equal(host.last()?.profiles[1].style, "均衡");
    assert.deepEqual(host.last()?.profiles[2], before[2]);
  } finally {
    await c.close();
  }
});

test("口令限流：正确口令不计次，窗口过后可以再试，被限流的 IP 仍可凭邀请码加入", async () => {
  const c = await serve({ attempts: { limit: 2, window: 400 } });
  const ip = { "x-forwarded-for": "3.3.3.3" };
  try {
    const host = await c.host(1, ip);
    assert.equal(host.refused, undefined);
    const again = await c.host(1, ip);
    assert.equal(again.refused, undefined);

    for (let i = 0; i < 2; i++) {
      const wrong = c.connectAs({ key: key(2), passphrase: "wrong passphrase" }, ip);
      await until(() => !!wrong.refused);
      assert.equal(wrong.refused, "口令错误");
    }
    const blocked = await c.host(2, ip);
    assert.equal(blocked.refused, "尝试过多");
    // 邀请码不限流：同一 IP 仍可加入。
    const guest = c.connectAs({ key: key(3), ...again.last()!.invite! }, ip);
    await until(() => !!guest.last());
    assert.equal(guest.refused, undefined);

    await wait(500);
    const later = await c.host(2, ip);
    assert.equal(later.refused, undefined);
    assert.equal(later.last()?.me, 0);
  } finally {
    await c.close();
  }
});

test("还有人连接（哪怕只剩未入座的客人）时不关闭；没有牌局的房间同样到时关闭并空出名额", async () => {
  const c = await serve({ rooms: 1, idle: 300 });
  try {
    const host = await c.host(1);
    const { room, code } = host.last()!.invite!;
    const watcher = c.connectAs({ key: key(2), room, code });
    await until(() => !!watcher.last());
    host.client.disconnect();
    await wait(600);
    assert.ok(watcher.client.connected);
    assert.deepEqual(c.files(), [`${room}.json`]);
    assert.equal((await c.host(3)).refused, "房间已满");

    // 最后一个连接离开后到时关闭，名额空出。
    watcher.client.disconnect();
    await until(() => c.files().length === 0, 3000);
    const next = await c.host(3);
    assert.equal(next.refused, undefined);
    assert.notEqual(next.last()?.invite?.room, room);
  } finally {
    await c.close();
  }
});

test("换过的邀请码写入存档，重启后旧链接仍然失效", async () => {
  const first = await serve();
  const { dataDir } = first;
  try {
    const host = await first.host(1);
    const old = host.last()!.invite!;
    host.client.emit("rotate");
    await until(() => !!host.last()?.invite && host.last()!.invite!.code !== old.code);
    const fresh = host.last()!.invite!;
    assert.equal(JSON.parse(readFileSync(`${dataDir}/rooms/${old.room}.json`, "utf8")).code, fresh.code);
    await first.stop();

    const second = await serve({}, dataDir);
    try {
      const stale = second.connectAs({ key: key(2), ...old });
      const ok = second.connectAs({ key: key(3), ...fresh });
      await until(() => !!stale.refused && !!ok.last());
      assert.equal(stale.refused, "邀请失效");
      assert.equal(ok.last()?.me, null);
    } finally {
      await second.stop();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
