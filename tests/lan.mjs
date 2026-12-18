import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { chromium } from "playwright";
import { serve } from "../apps/server/lan.ts";

const directory = mkdtempSync("dist-lan-test-");
const browser = await chromium.launch();
const { http, io } = serve(0, directory, "127.0.0.1");
const errors = [];
try {
  await once(http, "listening");
  const base = `http://127.0.0.1:${http.address().port}/`;
  const host = await browser.newPage();
  const guest = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  for (const page of [host, guest]) {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
  }
  await host.goto(base + "?host");
  await host.getByLabel("西家难度").selectOption("专家");
  await guest.goto(base + "?join");
  await guest.getByPlaceholder("输入昵称").fill("来客");
  await guest.getByText("申请加入").tap();
  await guest.getByText("等待房主确认…").waitFor();
  await host.getByText("同意").click();
  await guest.getByText("等待房主开局").waitFor();
  assert.equal(await guest.getByLabel("西家难度").inputValue(), "专家");
  await host.getByText("开始对局").click();
  await guest.getByText("局域网 · 你是南家").waitFor();
  const hand = () => guest.locator("footer button").evaluateAll(cards => cards.map(c => c.ariaLabel));
  const before = await hand();
  assert.equal(before.length, 13);
  for (const page of [host, guest]) {
    await page.locator(".badge").first().waitFor();
    assert.deepEqual(await page.locator(".badge .bot-level").allTextContents(), ["·专家", "·普通"]);
  }
  await guest.goto("about:blank");
  await host.getByText("对局暂停").waitFor();
  assert.equal(await host.locator("footer").count(), 0);
  await guest.goto(base + "?join");
  await guest.getByText("局域网 · 你是南家").waitFor();
  assert.deepEqual(await hand(), before);

  async function play(page) {
    const options = page.locator("nav button, footer button:enabled, article h2");
    for (let i = 0; i < 150; i++) {
      await options.first().waitFor({ timeout: 25000 });
      if (await page.locator("article h2").isVisible()) return;
      const button = page.locator("nav button").first();
      if (await button.isVisible()) {
        // 连点：第二次点击若已过期应被静默忽略，不出现错误提示。
        await button.dblclick();
        await page.waitForFunction(() => !document.querySelector("nav button"));
      } else {
        await page.locator("footer button").last().click();
        await page.getByRole("button", { name: /^打出/ }).click();
        await page.waitForFunction(() => !document.querySelector("footer button:enabled"));
      }
    }
    assert.fail("对局未结束");
  }
  await Promise.all([play(host), play(guest)]);
  for (const page of [host, guest]) assert.equal(await page.locator(".notice").count(), 0, "连点不应提示错误");
  const settlement = page => page.locator("article h2, article p:has(b)").allTextContents();
  const [hostResult, guestResult] = await Promise.all([settlement(host), settlement(guest)]);
  assert.equal(hostResult.length, 5);
  assert.deepEqual(hostResult, guestResult);
  for (const [page, wind] of [[host, "东"], [guest, "南"]]) {
    await page.getByText("复盘本局").click();
    await page.getByText(`复盘教练 · 联机 · ${wind}家`).waitFor();
    await page.getByText("关闭").click();
  }
  // 房主（0 号座位）坐庄；胡牌则连庄，否则（包括流局）由下家来客坐庄。
  assert.equal(await host.locator(".s0 .dealer").count(), 1);
  const hostName = hostResult[1].replace(/^东 · /, "").replace(/ \S+ 分$/, "");
  const winners = hostResult[0] === "流局" ? "" : (await host.locator("article p").first().textContent()).split(" · ").at(-1);
  const dealer = winners.replace(/胡牌$/, "").split("、").includes(hostName) ? 0 : 1;
  await host.getByText("返回房间").click();
  await guest.getByText("等待房主开局").waitFor();
  await guest.getByText("战绩与复盘").click();
  await guest.locator(".game-row").waitFor();
  assert.equal(await guest.locator(".game-row").count(), 1);
  await guest.getByText("关闭").click();
  await host.getByText("开始对局").click();
  await guest.getByText("局域网 · 你是南家").waitFor();
  await host.locator(`.s${dealer} .dealer`).waitFor();
  await guest.locator(`.s${(dealer + 3) % 4} .dealer`).waitFor();
  assert.equal((await hand()).length, dealer === 1 ? 14 : 13);

  // 客人掉线，房主放弃本局：回到房间，庄家不变。
  await guest.goto("about:blank");
  await host.getByText("对局暂停").waitFor();
  await host.getByText("等待 来客 重新连接").waitFor();
  await host.getByRole("button", { name: "放弃本局" }).click();
  await host.getByText("开始对局").waitFor();
  assert.match(await host.locator(".place").nth(1).textContent(), /来客.*离线/);
  await guest.goto(base + "?join");
  await guest.getByText("等待房主开局").waitFor();
  await host.getByText("开始对局").click();
  await guest.getByText("局域网 · 你是南家").waitFor();
  await host.locator(`.s${dealer} .dealer`).waitFor();

  // 客人掉线不再回来，房主改由电脑接替：显示电脑默认名，对局继续到结束。
  await guest.goto("about:blank");
  await host.getByText("对局暂停").waitFor();
  await host.getByRole("button", { name: "改由电脑接替" }).click();
  await host.locator(".s1 .badge").getByText("小林").waitFor();
  assert.equal(await host.locator(".s1 .badge .bot-level").textContent(), "·普通");
  await guest.goto(base + "?join");
  await guest.getByText(/牌局进行中/).waitFor();
  await play(host);
  await host.getByText("返回房间").waitFor();
  assert.equal(await host.locator(".notice").count(), 0);
  assert.deepEqual(errors, []);
  console.log("房主审批、断线重连、混合牌局与结算一致；放弃本局与电脑接替通过");
} finally {
  await browser.close();
  await io.close();
  rmSync(directory, { recursive: true });
}
