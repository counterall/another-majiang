import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { chromium } from "playwright";
import sirv from "sirv";
import { serveCloud } from "../apps/server/cloud.ts";

// 云端联机：用 VITE_CLOUD_URL 构建到临时目录，网页和云端服务器各占一个端口（与 Pages + 云服务器一样跨源）。
const passphrase = "correct horse battery";
const directory = mkdtempSync("dist-cloud-test-");
const free = async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  return port;
};
const cloudPort = await free();
execFileSync("node_modules/.bin/vite", ["build", "--outDir", `${directory}/dist`, "--emptyOutDir", "--logLevel", "error"], {
  stdio: "inherit", env: { ...process.env, VITE_CLOUD_URL: `http://127.0.0.1:${cloudPort}` },
});
const pages = createServer(sirv(`${directory}/dist`)).listen(0, "127.0.0.1");
await once(pages, "listening");
const base = `http://127.0.0.1:${pages.address().port}/`;
const server = serveCloud({ port: cloudPort, origin: base.slice(0, -1), passphrase, rooms: 2, dataDir: `${directory}/data` });
await once(server.http, "listening");

const browser = await chromium.launch();
const errors = [];
const open = async (options = {}) => {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(8000);
  page.on("pageerror", e => errors.push(e.message));
  return page;
};
const fits = page => page.evaluate(() =>
  document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight);
// 用口令建房，返回邀请链接。
async function create(page, secret = passphrase) {
  await page.getByLabel("建房口令").fill(secret);
  await page.getByRole("button", { name: "建房" }).click();
}
const inviteOf = page => page.getByLabel("邀请链接").inputValue();

try {
  // 单机暂停菜单里有「云端联机」入口。
  const host = await open();
  await host.goto(base);
  await host.getByLabel("暂停 · 对手设置").click();
  await host.getByRole("button", { name: "云端联机" }).click();
  await host.getByLabel("建房口令").waitFor();
  assert.ok(await fits(host), "建房表单不应溢出");

  // 口令错误：提示并留在表单。
  await create(host, "wrong passphrase!");
  await host.getByText("建房口令错误。").waitFor();
  await create(host);
  await host.getByText("雀友 · 云端房间").waitFor();
  assert.deepEqual((await host.locator(".place span").allTextContents()).map(t => t.trim()),
    ["东 · 房主 （你）", "南 · 阿花", "西 · 叶师傅", "北 · 雷当"], "云端房间显示新电脑名，房主仍叫房主");
  const invite = await inviteOf(host);
  assert.match(invite, /\?room=[a-f0-9]{8}#[a-f0-9]{32}$/);
  // 地址栏换成邀请链接（刷新后仍回到本房间），口令不留在页面上。
  assert.equal(host.url(), invite);
  assert.deepEqual(await host.getByLabel("南家难度").locator("option").allTextContents(), ["新手", "普通", "困难"]);
  await host.getByLabel("西家难度").selectOption("普通");
  await host.waitForFunction(() => document.querySelector("[aria-label=西家难度]").value === "普通");
  await host.reload();
  await host.getByText("雀友 · 云端房间").waitFor();
  assert.equal(await inviteOf(host), invite);

  // 第二个房间；第三个超过上限。
  const other = await open();
  await other.goto(base + "?cloud");
  await create(other);
  await other.getByText("雀友 · 云端房间").waitFor();
  const otherInvite = await inviteOf(other);
  // 第三位房主用竖拿的手机（旋转成横屏布局）。
  const third = await open({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await third.goto(base + "?cloud");
  await create(third);
  await third.getByText("云端房间已满，请稍后再试。").waitFor();
  await third.getByLabel("建房口令").waitFor();
  assert.ok(await fits(third), "竖拿手机的建房表单不应溢出");

  // 客人（手机横屏）凭邀请链接加入，房主同意。
  const guest = await open({ viewport: { width: 844, height: 390 }, hasTouch: true });
  await guest.goto(invite);
  await guest.getByPlaceholder("输入昵称").waitFor();
  assert.equal(await guest.getByPlaceholder("输入昵称").inputValue(), "", "没有保存昵称时留空");
  await guest.evaluate(() => localStorage.setItem("queyou.name.v1", "你"));
  await guest.reload();
  assert.equal(await guest.getByPlaceholder("输入昵称").inputValue(), "", "单机昵称为「你」时留空");
  await guest.evaluate(() => localStorage.setItem("queyou.name.v1", "小明"));
  await guest.reload();
  assert.equal(await guest.getByPlaceholder("输入昵称").inputValue(), "小明", "云端加入表单预填单机昵称");
  await guest.getByPlaceholder("输入昵称").fill("来客");
  await guest.getByText("申请加入").tap();
  await guest.getByText("等待房主确认…").waitFor();
  await host.getByText("同意").click();
  await guest.getByText("等待房主开局").waitFor();
  assert.equal(await guest.getByLabel("西家难度").inputValue(), "普通");
  assert.equal(await guest.getByLabel("邀请链接").count(), 0, "客人看不到邀请链接");
  assert.ok(await fits(guest), "客人房间页不应溢出");

  // 已入座的客人打开另一个房间的链接：被拒并可以回到原房间。
  await guest.goto(otherInvite);
  await guest.getByText("你已在另一个房间入座，请先回去离座或打完。").waitFor();
  await guest.getByRole("button", { name: "回到原房间" }).tap();
  await guest.getByText("等待房主开局").waitFor();

  // 换邀请码：旧链接失效，已入座的客人照常。
  await host.getByRole("button", { name: "换邀请码" }).click();
  await host.waitForFunction(old => document.querySelector("[aria-label=邀请链接]")?.value !== old, invite);
  const rotated = await inviteOf(host);
  assert.equal(host.url(), rotated);
  const stranger = await open({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await stranger.goto(invite);
  await stranger.getByText("邀请链接已失效，请向房主索取新链接。").waitFor();
  assert.ok(await fits(stranger), "竖拿手机的拒绝页不应溢出");
  await stranger.goto(rotated);
  await stranger.getByPlaceholder("输入昵称").waitFor();
  assert.ok(await fits(stranger), "竖拿手机的房间页不应溢出");
  await stranger.close();
  await guest.reload();
  await guest.getByText("等待房主开局").waitFor();

  // 开局出牌。
  await host.getByText("开始对局").click();
  await host.getByText("云端 · 你是东家").waitFor();
  await guest.getByText("云端 · 你是南家").waitFor();
  assert.equal(await host.locator("footer button").count(), 14);
  await host.locator("footer button").last().click();
  await host.getByRole("button", { name: /^打出/ }).click();
  await host.waitForFunction(() => document.querySelectorAll("footer button").length === 13);
  assert.ok(await fits(guest), "客人牌桌不应溢出");
  // 云端联机同样：自己的名牌显示「你」，电脑用新默认名，房主仍叫「房主」。
  const badgeName = (page, seat) => page.locator(`.${seat} .badge > span`).evaluate(span => span.firstChild.textContent);
  assert.equal(await badgeName(host, "s0"), "你");
  assert.equal(await badgeName(guest, "s0"), "你");
  assert.equal(await badgeName(host, "s1"), "来客");
  assert.equal(await badgeName(host, "s2"), "叶师傅");
  assert.equal(await badgeName(host, "s3"), "雷当");
  assert.equal(await badgeName(guest, "s1"), "叶师傅");
  assert.equal(await badgeName(guest, "s2"), "雷当");
  assert.equal(await badgeName(guest, "s3"), "房主");

  // 解散房间：要确认，所有人收到提示。
  await other.getByRole("button", { name: "解散房间" }).click();
  await other.getByRole("button", { name: "确认解散" }).click();
  await other.getByText("房主已解散房间。").waitFor();
  // 空出的名额可以再建房。
  await third.goto(base + "?cloud");
  await create(third);
  await third.getByText("雀友 · 云端房间").waitFor();
  // 房主房间页（二维码、邀请链接和一排按钮，含确认解散）在手机两种方向下都不溢出。
  await third.getByRole("button", { name: "解散房间" }).tap();
  await third.getByRole("button", { name: "确认解散" }).waitFor();
  for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await third.setViewportSize(size);
    assert.ok(await fits(third), `${size.width}×${size.height} 房主房间页不应溢出`);
  }
  await third.getByRole("button", { name: "取消" }).tap();
  await third.getByRole("button", { name: "解散房间" }).waitFor();

  assert.equal(await host.locator(".notice").count(), 0);
  assert.deepEqual(errors, []);
  console.log("云端建房、口令与上限、邀请审批、一人一房、换码、出牌与解散通过");
} finally {
  await browser.close();
  await server.close();
  pages.close();
  rmSync(directory, { recursive: true });
}
