import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer, preview } from "vite";

const offline = process.argv.includes("--offline");
const network = { host: "127.0.0.1", port: 0 };
const server = offline ? await preview({ preview: network }) : await createServer({ server: network });
let browser;
try {
  if (!offline) await server.listen();
  browser = await chromium.launch();
  for (const [width, height, touch] of [[1366, 768, false], [844, 390, true], [390, 844, true]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const press = locator => touch ? locator.tap() : locator.click();
    await page.addInitScript(() => {
      window.calls = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (time, offset, duration) {
        window.calls.push({ time, offset, duration, length: this.buffer.duration });
        return start.call(this, time, offset, duration);
      };
      let seed = 42;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    });
    await page.clock.install();
    await page.goto(server.resolvedUrls.local[0]);
    const hand = page.locator("footer button");
    await hand.first().waitFor();
    await page.locator(".immersive canvas").waitFor();
    assert.equal(await page.locator(".center").textContent(), "余牌83");
    assert.equal(await hand.count(), 14);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      document.documentElement.scrollHeight <= innerHeight));
    const settings = page.getByRole("button", { name: /对手设置/ });
    await press(settings);
    if (offline) {
      await page.getByText("单机已可离线使用").waitFor();
      await page.context().setOffline(true);
    }
    await page.getByLabel("小林难度").selectOption("大师");
    await page.getByLabel("阿晴牌风").selectOption("均衡");
    await page.reload();
    await press(hand.last());
    await press(settings);
    assert.deepEqual(await page.locator(".profiles select").evaluateAll(items => items.map(item => item.value)),
      ["大师", "速攻", "困难", "防守", "普通", "均衡"]);
    await page.getByLabel("老周牌风").selectOption("大牌");
    await press(page.getByText("继续游戏"));
    assert.deepEqual(await page.locator(".badge .bot-level").allTextContents(), ["·大师", "·困难", "·普通"]);
    await press(page.locator("nav button").filter({ hasText: "打出" }));
    assert.equal(await hand.count(), 13);
    for (let i = 0; i < 100; i++) {
      await page.clock.runFor(4000);
      if (await page.locator(".s1 .active").isVisible()) {
        await page.locator(".s1 .active").waitFor({ state: "hidden" });
      }
      if (await page.getByRole("dialog").isVisible()) break;
      if (await hand.last().isEnabled()) {
        await press(hand.last());
        await press(hand.last());
      } else if (await page.locator("nav button").first().isVisible()) {
        await press(page.locator("nav button").first());
      }
    }
    assert.equal(await page.locator("article p b").count(), 4);
    const calls = await page.evaluate(() => window.calls);
    assert.ok(calls.length > 0);
    for (const [i, call] of calls.entries()) {
      assert.ok(call.duration > 0 && call.offset + call.duration <= call.length + .05);
      if (i) assert.ok(call.time >= calls[i - 1].time + calls[i - 1].duration);
    }
    await press(page.getByText("复盘本局"));
    await page.getByText(/教练建议：/).waitFor();
    await press(page.getByText("战绩列表"));
    assert.equal(await page.locator(".game-row").count(), 1);
    await press(page.getByText("关闭"));
    await press(page.getByText("再来一局"));
    assert.equal(await hand.count(), 14);
    await page.reload();
    await press(settings);
    await press(page.getByText("战绩与复盘"));
    await page.locator(".game-row").waitFor();
    assert.equal(await page.locator(".game-row").count(), 1);
    assert.deepEqual(errors, []);
    console.log(`${width}×${height} ${touch ? "触屏" : "鼠标"}：结算及再开局通过`);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
