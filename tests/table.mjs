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
      // 记录吃碰杠弹字（由计时器移除，测试中可能来不及读到）。
      window.pops = [];
      window.lost = [];
      new MutationObserver(records => {
        for (const r of records) for (const node of r.addedNodes) {
          if (node instanceof Element && node.matches(".call-pop")) {
            // 按动画最大放大倍数检查弹字不产生滚动溢出。
            node.style.animation = "none";
            node.style.scale = "1.15";
            const fits = document.documentElement.scrollWidth <= innerWidth &&
              document.documentElement.scrollHeight <= innerHeight;
            node.style.animation = node.style.scale = "";
            window.pops.push({ text: node.textContent, hidden: node.getAttribute("aria-hidden"),
              events: getComputedStyle(node).pointerEvents, fits,
              seat: node.closest(".seat").className.match(/s\d/)[0] });
          }
          // 吃碰被抢提示（固定种子不一定出现）：不接收点击，不产生滚动溢出。
          if (node instanceof Element && node.matches(".claim-lost")) {
            window.lost.push({ text: node.textContent, events: getComputedStyle(node).pointerEvents,
              fits: document.documentElement.scrollWidth <= innerWidth &&
                document.documentElement.scrollHeight <= innerHeight });
          }
        }
      }).observe(document, { childList: true, subtree: true });
      let seed = 42;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    });
    await page.clock.install();
    await page.goto(server.resolvedUrls.local[0]);
    const hand = page.locator("footer button");
    await hand.first().waitFor();
    await page.locator(".immersive canvas").waitFor();
    // 沉浸模式不显示正中的余牌提示；你坐庄，拿 14 张。
    assert.equal(await page.locator(".center").count(), 0);
    assert.equal(await page.locator(".dealer").count(), 1);
    assert.equal(await page.locator(".s0 .dealer").textContent(), "庄");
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
        // 响应期间只高亮自己，不亮起任何电脑座位，以免泄露谁能抢牌。
        assert.equal(await page.locator(":is(.s1, .s2, .s3) .badge.active").count(), 0);
        assert.equal(await page.locator(".s0 .badge.active").count(), 1);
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
    const pops = await page.evaluate(() => window.pops);
    assert.ok(pops.length > 0, "固定种子应出现吃碰杠");
    for (const seat of ["s0", "s1", "s2", "s3"]) {
      const melds = await page.locator(`.${seat} .rack .group`).count();
      // 补杠不新增副露，所以弹字次数不少于副露数。
      assert.ok(pops.filter(pop => pop.seat === seat).length >= melds, `${seat} 每次吃碰杠都应弹字`);
    }
    for (const pop of pops) {
      assert.ok(["吃", "碰", "杠"].includes(pop.text));
      assert.equal(pop.hidden, "true");
      assert.equal(pop.events, "none");
      assert.ok(pop.fits, "弹字不应产生滚动溢出");
    }
    for (const lost of await page.evaluate(() => window.lost)) {
      assert.match(lost.text, /^\S+(吃|碰|明杠)牌?优先，你的(吃|碰|明杠)未成立$/);
      assert.equal(lost.events, "none");
      assert.ok(lost.fits, "抢牌提示不应产生滚动溢出");
    }
    // 你胡牌则连庄，否则（包括流局）由下家小林坐庄。
    const result = await page.locator("article h2").textContent();
    const winners = result === "流局" ? "" : (await page.locator("article p").first().textContent()).split(" · ").at(-1);
    const kept = winners.includes("你");
    await press(page.getByText("复盘本局"));
    await page.getByText(/教练建议：/).waitFor();
    // 复盘页保留余牌张数。
    await page.getByText(/^余牌 \d+ 张/).first().waitFor();
    await press(page.getByText("战绩列表"));
    assert.equal(await page.locator(".game-row").count(), 1);
    await press(page.getByText("关闭"));
    await press(page.getByText("再来一局"));
    await page.locator(`.${kept ? "s0" : "s1"} .dealer`).waitFor();
    assert.equal(await page.locator(".dealer").count(), 1);
    assert.equal(await hand.count(), kept ? 14 : 13);
    // 暂停菜单中途重新开局，庄家不变。
    await press(settings);
    await press(page.getByRole("button", { name: "重新开局" }));
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.locator(`.${kept ? "s0" : "s1"} .dealer`).count(), 1);
    assert.equal(await page.locator(".dealer").count(), 1);
    assert.equal(await hand.count(), kept ? 14 : 13);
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
