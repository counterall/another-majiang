import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { io as connect } from "socket.io-client";
import { serve } from "../apps/server/lan.ts";
import { startRound } from "../packages/engine/round.ts";
import { defaults } from "../packages/lan/protocol.ts";

// 用预先写好的 table.json 开服，直接以 Socket.IO 校验服务器对命令的处理。
async function table(round, dealer, players = [
  { key: "a".repeat(48), name: "房主" }, { key: "b".repeat(48), name: "叶师傅" }, null, null,
]) {
  const directory = mkdtempSync("dist-lan-test-");
  writeFileSync(`${directory}/table.json`, JSON.stringify({
    players,
    profiles: defaults, revision: 7, dealer, round, records: [0, 1, 2, 3].map(i => ({ id: `${i}`, steps: [] })),
  }));
  const server = serve(0, directory, "127.0.0.1");
  await once(server.http, "listening");
  const origin = `http://127.0.0.1:${server.http.address().port}`;
  const client = (key, owner) => {
    const socket = connect(origin, { transports: ["websocket"], auth: { key, owner }, extraHeaders: { origin }, forceNew: true });
    socket.notices = [];
    socket.on("state", state => socket.state = state);
    socket.on("notice", message => socket.notices.push(message));
    return socket;
  };
  return { directory, origin, client, close: async () => { await server.io.close(); rmSync(directory, { recursive: true }); } };
}
// 记录弹字/胡牌动画出现与移除的时间，以及结算行出现的时间（测试要确认动画先出现、结算延后）。
const installEvents = () => {
  window.pops = [];
  window.removed = [];
  window.reveals = [];
  window.startedAt = performance.now();
  new MutationObserver(records => {
    for (const r of records) for (const node of r.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches(".call-pop"))
        window.pops.push({
          text: node.dataset.call, kind: node.matches(".win") ? "win" : "text", content: node.textContent,
          seat: node.dataset.seat, time: performance.now(), box: node.getBoundingClientRect().toJSON(),
          hand: [...document.querySelectorAll("footer > button")].map(b => b.getBoundingClientRect().toJSON()),
          overlay: !!document.querySelector(".overlay"),
          inert: ["nav", "footer"].every(selector => document.querySelector(selector)?.hasAttribute("inert")),
        });
      for (const row of node.matches(".reveal") ? [node] : [...node.querySelectorAll(".reveal")])
        window.reveals.push(performance.now());
    }
    for (const r of records) for (const node of r.removedNodes)
      if (node instanceof Element && node.matches(".call-pop")) window.removed.push({ text: node.dataset.call, time: performance.now() });
  }).observe(document, { childList: true, subtree: true });
};
async function until(check, message) {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.fail(message);
}
// 立体牌：读出所选牌面的宽度、margin-bottom 与 box-shadow 中各层的颜色和纵向偏移，并解析牌型变量的颜色。
// tiles 给出时临时把 <html data-tiles> 换成该牌型，测完恢复。
const stereoOf = (page, selector, tiles) => page.evaluate(([selector, tiles]) => {
  const root = document.documentElement;
  const previous = root.dataset.tiles;
  if (tiles) root.dataset.tiles = tiles;
  const probe = document.createElement("i");
  document.querySelector("main").append(probe);
  const color = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const vars = Object.fromEntries(["--side", "--back-1", "--back-2", "--back-line", "--tile-line"].map(name => [name, color(name)]));
  probe.remove();
  const faces = [...document.querySelectorAll(selector)].map(face => {
    const style = getComputedStyle(face);
    const layers = [...style.boxShadow.matchAll(/(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px[^,]*?(inset)?(?:,|$)/g)]
      .map(m => ({ color: m[1], y: parseFloat(m[3]), inset: !!m[4] }));
    // offsetWidth 取整，用 width 的计算值（局域网用例都不旋转）。
    return { width: parseFloat(style.width), margin: parseFloat(style.marginBottom), layers };
  });
  if (tiles) root.dataset.tiles = previous;
  return { vars, faces };
}, [selector, tiles]);
// 立体牌断言：牌身侧面、（黑金）金线、牌背两层按 0.07/0.09/0.13/0.16 倍牌宽叠在下面，0.2 倍处落地阴影，margin-bottom 让出厚度。
function checkStereo({ vars, faces }, message) {
  assert.ok(faces.length > 0, `${message}：没有牌面`);
  for (const { width, margin, layers } of faces) {
    const outer = layers.filter(l => !l.inset);
    // 取纵向偏移最接近的一层（小牌上相邻两层只差零点几像素），偏差不超过 0.3px。
    const at = k => {
      const best = outer.reduce((a, b) => Math.abs(b.y - width * k) < Math.abs(a.y - width * k) ? b : a, outer[0]);
      return best && Math.abs(best.y - width * k) <= .3 ? best : undefined;
    };
    assert.equal(at(.07)?.color, vars["--side"], `${message}：牌身侧面 ${JSON.stringify(layers)}`);
    assert.equal(at(.09)?.color, vars["--tile-line"], `${message}：牌型线 ${JSON.stringify(layers)}`);
    assert.equal(at(.13)?.color, vars["--back-1"], `${message}：牌背浅层 ${JSON.stringify(layers)}`);
    assert.equal(at(.16)?.color, vars["--back-2"], `${message}：牌背深层 ${JSON.stringify(layers)}`);
    assert.ok(at(.2), `${message}：落地阴影 ${JSON.stringify(layers)}`);
    assert.ok(Math.abs(margin - width * .2) <= 1, `${message}：厚度应由 margin-bottom（${margin}）让出`);
  }
}
// 事件按发送顺序处理：以必定报错的 configure 收尾，可确认之前的命令没有发出提示。
async function notices(socket, emit, expected) {
  socket.notices = [];
  emit();
  socket.emit("configure", 0, { level: "普通", style: "均衡" });
  await until(() => socket.notices.at(-1) === "无法修改电脑设置。", "未收到收尾提示");
  assert.deepEqual(socket.notices, [...expected, "无法修改电脑设置。"]);
}

async function protocol() {
  // 3 号座位打出五万：房主（下家）可吃，客人「叶师傅」（与 2 号座位电脑同名）可碰，电脑无可选操作。
  const round = startRound(() => .5, 2);
  round.hands = [["三万", "四万", "九条"], ["五万", "五万", "东"], ["一筒"], ["二筒"]];
  round.phase = { kind: "响应", seat: 3, tile: "五万", source: "出牌", replies: {} };
  const t = await table(round, 2);
  try {
    const host = t.client("a".repeat(48), true);
    const guest = t.client("b".repeat(48), false);
    await until(() => host.state?.table && guest.state?.table && !host.state.missing.length, "未进入对局");
    assert.deepEqual(host.state.names.slice(1, 3), ["叶师傅", "叶师傅"]);
    const revision = guest.state.revision;
    const index = (socket, kind) => socket.state.table.actions.findIndex(a => a.kind === kind);
    // 按优先级依次询问：能碰的客人回答前，房主的吃不出现，提交也不成立。
    assert.deepEqual(host.state.table.actions, []);
    assert.ok(index(guest, "碰") >= 0);
    await notices(host, () => host.emit("move", revision, 0), ["当前不能执行此操作。"]);
    // 客人选过：同一窗口内重复应答静默忽略，窗口仍开着，房主的吃出现，版本号不变。
    const pass = index(guest, "过");
    await notices(guest, () => { guest.emit("move", revision, pass); guest.emit("move", revision, pass); }, []);
    await until(() => index(host, "吃") >= 0, "客人过后房主未出现吃");
    assert.equal(guest.state.table.phase.kind, "响应");
    assert.deepEqual(guest.state.table.actions, []);
    assert.equal(host.state.revision, revision);
    // 对局中客人不能放弃或离开；房主不能移除在线客人、电脑或自己的座位。
    await notices(guest, () => { guest.emit("abandon"); guest.emit("release", 1); },
      ["当前不能放弃本局。", "不能移除此座位。"]);
    await notices(host, () => { host.emit("release", 1); host.emit("release", 2); host.emit("release", 0); },
      ["不能移除此座位。", "不能移除此座位。", "不能移除此座位。"]);
    // 房主吃，窗口关闭：再用旧版本号出牌静默忽略，其他校验失败照常报错。
    await notices(host, () => host.emit("move", revision, index(host, "吃")), []);
    await until(() => guest.state.table.phase.kind === "出牌" && guest.state.revision === revision + 1, "吃未成立");
    assert.equal(guest.state.table.phase.seat, 0);
    await notices(host, () => host.emit("move", revision, 0), []);
    // 吃后轮到房主出牌，revision + 1 的 0 号动作对房主是合法出牌，所以改由客人验证。
    await notices(guest, () => { guest.emit("move", revision + 5, 0); guest.emit("move", revision + 1, 0); },
      ["对局暂停或操作已过期。", "当前不能执行此操作。"]);
    // 客人掉线：按座位编号报告，而不是同名的 2 号电脑。
    guest.disconnect();
    await until(() => host.state.missing.length, "未报告掉线");
    assert.deepEqual(host.state.missing, [1]);
    // 改由电脑接替：恢复电脑默认名，对局继续。
    host.emit("release", 1);
    await until(() => !host.state.humans[1], "未改由电脑接替");
    assert.deepEqual(host.state.missing, []);
    assert.equal(host.state.names[1], "阿花");
    assert.ok(host.state.table);
    // 放弃本局：回到房间，庄家不变；之后无局可放弃。
    host.emit("abandon");
    await until(() => !host.state.playing, "未放弃本局");
    assert.equal(host.state.table, undefined);
    assert.equal(JSON.parse(readFileSync(`${t.directory}/table.json`, "utf8")).dealer, 2);
    await notices(host, () => host.emit("abandon"), ["当前不能放弃本局。"]);
    host.disconnect();
  } finally {
    await t.close();
  }
  // 已结束的一局不能放弃（应返回房间）。
  const ended = await table({ ...startRound(() => .5), phase: { kind: "结束", result: "流局" } }, 0);
  try {
    const host = ended.client("a".repeat(48), true);
    await until(() => host.state?.table, "未进入对局");
    await notices(host, () => host.emit("abandon"), ["当前不能放弃本局。"]);
    assert.equal(host.state.table.phase.kind, "结束");
    host.disconnect();
  } finally {
    await ended.close();
  }
}

// 结算亮牌：3 号座位打出五万，客人「叶师傅」（1 号座位）听二万/五万点炮胡；房主和电脑都不能响应。
// 结束前快照里 reveal 为空；结束后只亮出胡牌者，没胡的人的手牌不出现在客人收到的任何快照里。
async function reveal() {
  const waiting = ["三万", "四万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒", "七条", "八条", "九条", "中", "中"];
  const round = startRound(() => .5, 0);
  round.hands = [["六条", "白"], [...waiting], ["七万"], ["八筒"]];
  round.phase = { kind: "响应", seat: 3, tile: "五万", source: "出牌", replies: {} };
  const t = await table(round, 0);
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    const frames = [];
    // Firefox 的 Playwright 按 latin1 交出文本帧：两种解码都收下，查找时任一命中即算。
    page.on("websocket", ws => ws.on("framereceived", ({ payload }) => {
      const text = String(payload);
      frames.push(text, Buffer.from(text, "latin1").toString("utf8"));
    }));
    await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
    const host = t.client("a".repeat(48), true);
    await page.goto(`${t.origin}/?join`);
    await until(() => host.state?.table && !host.state.missing.length, "未进入对局");
    assert.deepEqual(host.state.table.reveal, []);
    assert.deepEqual(host.state.table.latest, { seat: 3, index: 0 });
    // 提示区按钮画出胡的那张；读屏名是精确文字，牌面对读屏隐藏。
    const win = page.getByRole("button", { name: "胡", exact: true });
    await win.waitFor();
    assert.deepEqual(await win.locator(".face").evaluateAll(faces =>
      faces.map(f => [f.getAttribute("aria-hidden"), f.className])), [["true", "face"]]);
    assert.equal(await page.getByRole("button", { name: "过", exact: true }).locator(".face").count(), 0);
    await win.click();
    await until(() => host.state.table.phase.kind === "结束", "未结束");
    assert.deepEqual(host.state.table.reveal, [{ seat: 1, melds: [], hand: waiting, tile: "五万" }]);
    assert.equal(host.state.table.latest, null);
    const row = page.locator("article .reveal");
    await row.waitFor();
    assert.equal(await row.count(), 1);
    assert.equal(await row.locator("span").first().textContent(), "叶师傅");
    assert.deepEqual(await row.locator(".face").evaluateAll(faces => faces.map(f => f.ariaLabel)), [...waiting, "五万"]);
    assert.equal(await row.locator(".face.pick").getAttribute("aria-label"), "五万");
    assert.ok(frames.some(f => f.includes("五万")), "应收到快照");
    for (const tile of ["六条", "白", "七万", "八筒"]) {
      assert.ok(!frames.some(f => f.includes(tile)), `客人快照不应出现没胡的人的手牌：${tile}`);
    }
    host.disconnect();
  } finally {
    await page.close();
    await t.close();
  }
}

// 提示区按钮的牌面：用摆好的局面让客人（1 号座位）同时拿到吃三种、碰、明杠，再分别摆暗杠/补杠和自摸。
// 读屏名是精确的旧文字，牌面张数和吃牌的金框位置都按动作区分；自摸后结算行亮出暗杠、排好序的手牌和胡牌张。
async function buttons() {
  const faces = button => button.locator(".face").evaluateAll(items =>
    items.map(f => [f.getAttribute("aria-hidden"), f.className]));
  const open = async (round, check) => {
    const t = await table(round, 0);
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
    try {
      page.setDefaultTimeout(8000);
      page.on("pageerror", e => errors.push(e.message));
      await page.addInitScript(installEvents);
      await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
      const host = t.client("a".repeat(48), true);
      await page.goto(`${t.origin}/?join`);
      await until(() => host.state?.table && !host.state.missing.length, "未进入对局");
      await page.locator("nav button").first().waitFor();
      await check(page, host);
      host.disconnect();
    } finally {
      await page.close();
      await t.close();
    }
  };
  const labels = page => page.locator("nav button").evaluateAll(items => items.map(b => b.getAttribute("aria-label")));

  // 提示区按钮都在视口内、可点中、互不重叠，也不压住名牌和手牌；页面无滚动溢出。
  const checkNavLayout = async (page, message) => {
    const layout = await page.evaluate(() => {
      const rect = el => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
      const footer = document.querySelector("footer");
      const nav = document.querySelector("nav");
      const style = getComputedStyle(nav);
      return {
        buttons: [...document.querySelectorAll("nav button")].map(b => {
          const r = rect(b);
          return { ...r, label: b.getAttribute("aria-label"), visible: b.checkVisibility(),
            hit: document.elementFromPoint((r.l + r.r) / 2, (r.t + r.b) / 2)?.closest("nav button") === b };
        }),
        badges: [...document.querySelectorAll(".badge")].map(rect), footer: footer && rect(footer),
        nav: { ...rect(nav), paddingLeft: parseFloat(style.paddingLeft), paddingRight: parseFloat(style.paddingRight),
          flexWrap: style.flexWrap, overflowX: style.overflowX,
          scrollWidth: nav.scrollWidth, clientWidth: nav.clientWidth, scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight },
        immersive: !!document.querySelector(".immersive"),
        width: innerWidth, height: innerHeight,
        badgeFont: parseFloat(getComputedStyle(document.querySelector(".s0 .badge")).fontSize),
        fits: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight,
      };
    });
    assert.ok(layout.fits, `${message}：不应产生滚动溢出`);
    const scrolls = layout.nav.overflowX === "auto" && layout.nav.scrollWidth > layout.nav.clientWidth + 1;
    if (!layout.immersive) {
      assert.equal(layout.nav.flexWrap, "wrap", `${message}：二维提示区应换行`);
      assert.notEqual(layout.nav.overflowX, "auto", `${message}：二维提示区不应横向滚动`);
    } else if (layout.width > layout.height) {
      assert.equal(layout.nav.flexWrap, "wrap", `${message}：3D 横屏提示区应换行`);
      // 左右各留 13%，自己的名牌更宽时让出名牌的位置（immersive.css 的 --badge-room）。
      const side = Math.max(layout.width * .13, layout.width * .02 + 10.5 * layout.badgeFont);
      assert.ok(Math.abs(layout.nav.paddingLeft - side) <= 1 && Math.abs(layout.nav.paddingRight - side) <= 1,
        `${message}：3D 横屏提示区左右应各留 ${side.toFixed(1)}px 边距：${JSON.stringify(layout.nav)}`);
    }
    assert.ok(layout.nav.scrollHeight <= layout.nav.clientHeight + 1, `${message}：提示区不应被裁掉`);
    const overlap = (a, b) => a.l < b.r - .5 && b.l < a.r - .5 && a.t < b.b - .5 && b.t < a.b - .5;
    for (const b of layout.buttons) {
      assert.ok(b.visible, `${message}：${b.label} 应可见`);
      assert.ok(b.hit, `${message}：${b.label} 应可点中`);
      assert.ok(b.l >= -.5 && b.t >= -.5 && b.r <= layout.width + .5 && b.b <= layout.height + .5,
        `${message}：${b.label} 应在视口内`);
      assert.ok(b.t >= layout.nav.t - .5 && b.b <= layout.nav.b + .5, `${message}：${b.label} 应落在提示区高度内`);
      if (!scrolls) assert.ok(b.l >= layout.nav.l + layout.nav.paddingLeft - .5 &&
        b.r <= layout.nav.r - layout.nav.paddingRight + .5, `${message}：${b.label} 应在提示区内容范围内`);
      for (const badge of layout.badges) assert.ok(!overlap(b, badge), `${message}：${b.label} 不应压住名牌`);
      if (layout.footer) assert.ok(!overlap(b, layout.footer), `${message}：${b.label} 不应压住手牌`);
    }
    for (let i = 0; i < layout.buttons.length; i++) for (let j = i + 1; j < layout.buttons.length; j++) {
      assert.ok(!overlap(layout.buttons[i], layout.buttons[j]), `${message}：按钮之间不应重叠`);
    }
  };

  // 房主打出五万：客人可吃（三种）、碰、明杠。
  const response = startRound(() => .5, 0);
  response.hands = [["六条", "白"], ["三万", "四万", "五万", "五万", "五万", "六万", "七万", "一筒", "二筒", "三筒", "中", "东", "西"], ["七条"], ["八筒"]];
  response.phase = { kind: "响应", seat: 0, tile: "五万", source: "出牌", replies: {} };
  await open(response, async (page, host) => {
    assert.deepEqual(await labels(page), ["碰", "明杠", "吃 三万四万五万", "吃 四万五万六万", "吃 五万六万七万", "过"]);
    const named = name => page.getByRole("button", { name, exact: true });
    const pick = (i, n) => Array.from({ length: n }, (_, j) => ["true", j === i ? "face pick" : "face"]);
    assert.deepEqual(await faces(named("碰")), pick(-1, 3));
    assert.deepEqual(await faces(named("明杠")), pick(-1, 4));
    assert.deepEqual(await faces(named("吃 三万四万五万")), pick(2, 3));
    assert.deepEqual(await faces(named("吃 四万五万六万")), pick(1, 3));
    assert.deepEqual(await faces(named("吃 五万六万七万")), pick(0, 3));
    assert.equal(await named("过").locator(".face").count(), 0);
    // 三种吃法合进一个「吃」框：只有一个「吃」字，吃法按钮里只有牌面，靠 aria-label 读出。
    const chi = page.getByRole("group", { name: "吃", exact: true });
    assert.equal(await page.locator("nav .chi").count(), 1);
    assert.equal(await chi.textContent(), "吃");
    assert.deepEqual(await chi.getByRole("button").evaluateAll(items => items.map(b => b.getAttribute("aria-label"))),
      ["吃 三万四万五万", "吃 四万五万六万", "吃 五万六万七万"]);
    assert.equal(await named("吃 四万五万六万").textContent(), "");
    // 「吃」框放在第一个吃动作原来的位置：碰、明杠、吃框、过。
    assert.deepEqual(await page.locator("nav > :is(button, .chi)").evaluateAll(items => items.map(e => e.getAttribute("aria-label"))),
      ["碰", "明杠", "吃", "过"]);
    // 窗口牌画进房主的牌河并加金边，全桌只有这一张。
    assert.deepEqual(await page.locator(".river .face.latest").evaluateAll(items => items.map(f => f.ariaLabel)), ["五万"]);
    await checkNavLayout(page, "六个按钮的响应窗口");
    // 提示区按钮外观同 3D 名牌：--chip 渐变底、--metal-2 金色细边、圆角、内高光与凸起阴影；动作字金色，「过」浅色。
    // 「吃」框整体是一个这样的按钮，框内吃法按钮不再各自带底和阴影，除第一个外左侧一条细竖线分隔。
    const look = await page.evaluate(() => {
      const probe = document.createElement("i");
      document.querySelector("main").append(probe);
      const color = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
      const vars = { gold: color("--gold"), metal: color("--metal-2") };
      probe.remove();
      const item = el => {
        const s = getComputedStyle(el);
        return { label: el.getAttribute("aria-label"), color: s.color, background: s.backgroundImage, border: s.borderTopColor,
          borderWidth: parseFloat(s.borderTopWidth), radius: parseFloat(s.borderTopLeftRadius), shadow: s.boxShadow,
          height: el.getBoundingClientRect().height, left: parseFloat(s.borderLeftWidth) };
      };
      return { vars, items: [...document.querySelectorAll("nav > :is(button, .chi)")].map(item),
        chi: [...document.querySelectorAll("nav .chi button")].map(item) };
    });
    for (const b of look.items) {
      assert.match(b.background, /linear-gradient/, `${b.label} 应是 --chip 渐变底`);
      assert.equal(b.border, look.vars.metal, `${b.label} 应有金色描边`);
      assert.ok(b.borderWidth >= 1 && b.radius > 0 && b.radius < b.height / 2, `${b.label} 圆角细边（不是胶囊）：${JSON.stringify(b)}`);
      assert.match(b.shadow, /inset/, `${b.label} 应有内高光`);
      assert.ok(b.shadow.split(/,(?![^(]*\))/).length >= 3, `${b.label} 应有凸起阴影：${b.shadow}`);
      assert.ok(b.height >= 43.5, `${b.label} 至少 44px 高`);
      if (b.label === "过") assert.notEqual(b.color, look.vars.gold, "「过」应为浅色字");
      else assert.equal(b.color, look.vars.gold, `${b.label} 的动作字应为金色`);
    }
    assert.equal(look.chi.length, 3);
    for (const [i, b] of look.chi.entries()) {
      assert.equal(b.background, "none", `${b.label} 在「吃」框内不再单独带底`);
      assert.equal(b.shadow, "none", `${b.label} 在「吃」框内不再单独带阴影`);
      assert.equal(b.left, i === 0 ? 0 : 1, `${b.label} 的分隔竖线`);
      assert.ok(b.height >= 43.5, `${b.label} 至少 44px 高`);
    }
    // 立体牌：提示区牌面按 --w 叠出厚度，三种牌型都随之变色，黑金多一道金线；共用的 .face（牌河）不变。
    for (const tiles of ["象牙翡翠", "竹背", "黑金"]) {
      const stereo = await stereoOf(page, "nav .face", tiles);
      checkStereo(stereo, `提示区立体牌（${tiles}）`);
      if (tiles === "黑金") assert.equal(stereo.vars["--tile-line"], stereo.vars["--back-line"], "黑金牌型的金线");
      else assert.equal(stereo.vars["--tile-line"], stereo.vars["--side"], `${tiles} 没有额外金线`);
    }
    const river = await stereoOf(page, ".river .face");
    assert.ok(river.faces.length > 0 && river.faces.every(f => f.margin === 0 &&
      !f.layers.some(l => l.color === river.vars["--back-1"])), `牌河的 .face 不应套用立体牌样式：${JSON.stringify(river.faces[0])}`);
    // 庄家（房主，0 号座位）在客人看来是上家 s3：印章贴在名牌右上角，绝对定位，不显示风位。
    const stamp = await page.evaluate(() => {
      const dealer = document.querySelector(".dealer");
      const badge = dealer.closest(".badge");
      const d = dealer.getBoundingClientRect();
      const b = badge.getBoundingClientRect();
      return { seat: dealer.closest(".seat").className, position: getComputedStyle(dealer).position, text: dealer.textContent,
        d: { l: d.left, t: d.top, r: d.right, b: d.bottom }, b: { l: b.left, t: b.top, r: b.right, b: b.bottom } };
    });
    assert.equal(stamp.seat, "seat s3");
    assert.equal(stamp.text, "庄");
    assert.equal(stamp.position, "absolute");
    assert.ok(stamp.d.r > stamp.b.r - 2 && stamp.d.t < stamp.b.t + 2 && (stamp.d.l + stamp.d.r) / 2 > (stamp.b.l + stamp.b.r) / 2 &&
      (stamp.d.t + stamp.d.b) / 2 < (stamp.b.t + stamp.b.b) / 2, `庄家印章应在名牌右上角：${JSON.stringify(stamp)}`);
    // 六个按钮都可点：「过」能关闭窗口。
    await named("过").click();
    await until(() => host.state.table.phase.kind === "出牌", "过未生效");
  });

  // 只有一种吃法时也用同样的「吃」框：一个「吃」字加一个只画三张牌的按钮，窗口牌加金框；点它能吃成。
  const single = startRound(() => .5, 0);
  single.hands = [["六条", "白"], ["三万", "四万", "九万", "一筒", "二筒", "三筒", "中", "东", "西", "北", "白", "发", "七条"], ["七条"], ["八筒"]];
  single.phase = { kind: "响应", seat: 0, tile: "五万", source: "出牌", replies: {} };
  await open(single, async (page, host) => {
    assert.deepEqual(await labels(page), ["吃 三万四万五万", "过"]);
    const chi = page.getByRole("group", { name: "吃", exact: true });
    assert.equal(await chi.textContent(), "吃");
    assert.deepEqual(await chi.getByRole("button").evaluateAll(items => items.map(b => b.getAttribute("aria-label"))), ["吃 三万四万五万"]);
    assert.deepEqual(await page.locator("nav > :is(button, .chi)").evaluateAll(items => items.map(e => e.getAttribute("aria-label"))),
      ["吃", "过"]);
    assert.deepEqual(await faces(chi.getByRole("button")), [["true", "face"], ["true", "face"], ["true", "face pick"]]);
    await checkNavLayout(page, "只有一种吃法的响应窗口");
    await chi.getByRole("button").click();
    await until(() => host.state.table.phase.kind === "出牌" && host.state.table.melds[1].length === 1, "吃未生效");
    assert.deepEqual(host.state.table.melds[1][0], ["三万", "四万", "五万"]);
  });

  // 客人摸牌后可暗杠东、补杠发（已碰）；上家（房主）牌河为空，没有金边。
  const kongs = startRound(() => .5, 0);
  kongs.hands = [["六条"], ["东", "东", "东", "东", "发", "三万", "四万", "五万", "一筒", "二筒", "三筒"], ["七条"], ["八筒"]];
  kongs.melds[1] = [{ kind: "碰", tiles: ["发", "发", "发"] }];
  kongs.phase = { kind: "出牌", seat: 1, source: "摸牌" };
  await open(kongs, async page => {
    assert.deepEqual(await labels(page), ["暗杠 东", "补杠 发"]);
    assert.deepEqual(await faces(page.getByRole("button", { name: "暗杠 东", exact: true })), Array(4).fill(["true", "face"]));
    assert.deepEqual(await faces(page.getByRole("button", { name: "补杠 发", exact: true })), Array(4).fill(["true", "face"]));
    assert.deepEqual(await page.getByRole("button", { name: "暗杠 东", exact: true }).locator(".face")
      .evaluateAll(items => items.map(f => f.querySelector("svg") !== null)), [true, true, true, true]);
    assert.equal(await page.locator(".river .face.latest").count(), 0);
  });

  // 自摸：手牌未排序，摸到的五万在末尾；结算行亮出暗杠（房主视图里它仍是 null）、排好序的手牌和加金框的五万。
  // 自己的胡牌不放烟花彩带，结算立即出现。
  const self = startRound(() => .5, 0);
  self.hands = [["六条"], ["中", "三万", "一筒", "九条", "二筒", "八条", "四万", "三筒", "七条", "中", "五万"], ["七条"], ["八筒"]];
  self.melds[1] = [{ kind: "暗杠", tiles: ["发", "发", "发", "发"] }];
  self.phase = { kind: "出牌", seat: 1, source: "摸牌" };
  await open(self, async (page, host) => {
    const win = page.getByRole("button", { name: "自摸", exact: true });
    assert.deepEqual(await faces(win), [["true", "face"]]);
    assert.equal(await win.locator(".face").getAttribute("aria-hidden"), "true");
    const clicked = await page.evaluate(() => performance.now());
    await win.click();
    await until(() => host.state.table.phase.kind === "结束", "未结束");
    assert.equal(host.state.table.melds[1][0], null);
    const row = page.locator("article .reveal");
    await row.waitFor();
    await page.waitForFunction(() => window.reveals.length > 0);
    // 多等一会儿，确认之后也没有补放烟花。
    await page.waitForTimeout(300);
    const events = await page.evaluate(() => ({ pops: window.pops, reveals: window.reveals }));
    assert.deepEqual(events.pops, [], "自己自摸不放烟花彩带");
    assert.ok(events.reveals[0] - clicked < 1000, `只有自己胡牌时应立即显示结算：${Math.round(events.reveals[0] - clicked)}ms`);
    assert.equal(await row.count(), 1);
    assert.deepEqual(await row.locator(".face").evaluateAll(items => items.map(f => f.ariaLabel)), [
      "发", "发", "发", "发", "三万", "四万", "一筒", "二筒", "三筒", "七条", "八条", "九条", "中", "中", "五万"]);
    assert.deepEqual(await row.locator(".face.pick").evaluateAll(items => items.map(f => f.ariaLabel)), ["五万"]);
  });
}

// 一炮多响：两位客人同时可胡，各点「胡」后每位客人只在另一位胡牌者手牌上放烟花彩带（自己的不放），结算仍等它播完。
async function multiWin() {
  const waiting = ["三万", "四万", "一筒", "二筒", "三筒", "四筒", "五筒", "六筒", "七条", "八条", "九条", "中", "中"];
  const round = startRound(() => .5, 0);
  round.hands = [["六条", "白"], [...waiting], [...waiting], ["八筒"]];
  round.phase = { kind: "响应", seat: 3, tile: "五万", source: "出牌", replies: {} };
  const t = await table(round, 0, [
    { key: "a".repeat(48), name: "房主" }, { key: "b".repeat(48), name: "叶师傅" },
    { key: "c".repeat(48), name: "雷当" }, null,
  ]);
  const pages = [];
  try {
    const host = t.client("a".repeat(48), true);
    for (const key of ["b".repeat(48), "c".repeat(48)]) {
      const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
      page.setDefaultTimeout(8000);
      page.on("pageerror", e => errors.push(e.message));
      await page.addInitScript(installEvents);
      await page.addInitScript(key => localStorage.setItem("queyou.guest", key), key);
      await page.goto(`${t.origin}/?join`);
      pages.push(page);
    }
    await until(() => host.state?.table && !host.state.missing.length, "未进入对局");
    const wins = pages.map(page => page.getByRole("button", { name: "胡", exact: true }));
    for (const win of wins) await win.waitFor();
    await Promise.all(wins.map(win => win.click()));
    await until(() => host.state?.table?.phase.kind === "结束", "未结束");
    assert.equal(host.state.table.phase.winners.length, 2);
    for (const page of pages) {
      await page.waitForFunction(() => window.pops.length >= 1);
      await page.locator("article .reveal").first().waitFor();
      await page.waitForFunction(() => window.reveals.length > 0);
      const events = await page.evaluate(() => ({ pops: window.pops, reveals: window.reveals }));
      assert.deepEqual(events.pops.map(pop => [pop.text, pop.kind]), [["胡", "win"]], "只为另一位胡牌者放一次烟花彩带");
      // 叶师傅在 1 号座位、雷当在 2 号座位：互为下家/上家。
      assert.equal(events.pops[0].seat, page === pages[0] ? "s1" : "s3", "烟花彩带应在另一位胡牌者的手牌上");
      assert.ok(events.pops.every(pop => !pop.overlay && pop.inert),
        "一炮多响应先放烟花彩带，提示区与手牌 inert，结算延后");
      assert.equal(await page.locator("article .reveal").count(), 2);
      // 两位胡牌者的 1.5 倍立体亮牌：844×390 下牌宽取下限 21px，页面不出现滚动溢出（结算框自身可纵向滚动）。
      const shown = await page.evaluate(() => ({
        widths: [...document.querySelectorAll("article .reveal .face")].map(f => f.offsetWidth),
        fits: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight,
      }));
      assert.ok(shown.fits, "两位胡牌者的结算亮牌不应产生滚动溢出");
      assert.ok(shown.widths.length === 28 && shown.widths.every(w => Math.abs(w - 21) <= 1), `亮牌宽度：${shown.widths}`);
      // 亮牌与提示区同款立体牌（含加金框的胡牌张），每行一张 .pick。
      checkStereo(await stereoOf(page, "article .reveal .face"), "结算亮牌立体牌");
      assert.deepEqual(await page.locator("article .reveal").evaluateAll(rows => rows.map(r => r.querySelectorAll(".face.pick").length)), [1, 1]);
      const delay = events.reveals[0] - Math.max(...events.pops.map(pop => pop.time));
      assert.ok(delay >= 1400 && delay <= 3000,
        `一炮多响的结算也应等烟花彩带播完（约 1.6 秒）：${Math.round(delay)}ms`);
    }
    host.disconnect();
  } finally {
    for (const page of pages) await page.close();
    await t.close();
  }
}

// 页面重连到一个已经结束（有胡牌者）的局面：立即显示结算，不出现弹字。
async function reconnectEnded() {
  const round = startRound(() => .5, 0);
  round.phase = { kind: "结束", result: "自摸", winner: 1 };
  const t = await table(round, 0);
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(installEvents);
    await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
    const host = t.client("a".repeat(48), true);
    await page.goto(`${t.origin}/?join`);
    await page.locator("article .reveal").waitFor();
    await page.waitForFunction(() => window.reveals.length > 0);
    const events = await page.evaluate(() => ({ pops: window.pops, reveals: window.reveals, started: window.startedAt }));
    assert.equal(events.pops.length, 0, "重连到已结束局面不应弹字或放烟花");
    assert.ok(events.reveals[0] - events.started < 1500,
      `已结束局面应立即显示结算：${Math.round(events.reveals[0] - events.started)}ms`);
    assert.equal(await page.locator("article h2").textContent(), "自摸");
    assert.notEqual(await page.locator("nav").getAttribute("inert"), null, "结束阶段提示区应 inert");
    assert.notEqual(await page.locator("footer").getAttribute("inert"), null, "结束阶段手牌应 inert");
    host.disconnect();
  } finally {
    await page.close();
    await t.close();
  }
}

// 房主（0 号座位）摸牌后可自摸，客人（1 号座位）旁观。
function hostSelfDraw() {
  const round = startRound(() => .5, 0);
  round.hands = [["中", "三万", "一筒", "九条", "二筒", "八条", "四万", "三筒", "七条", "中", "五万"], ["六条"], ["七条"], ["八筒"]];
  round.melds[0] = [{ kind: "暗杠", tiles: ["发", "发", "发", "发"] }];
  round.phase = { kind: "出牌", seat: 0, source: "摸牌" };
  return round;
}
const hostWins = async host => {
  await until(() => host.state?.table?.actions.some(a => a.kind === "自摸") && !host.state.missing.length, "房主不能自摸");
  host.emit("move", host.state.revision, host.state.table.actions.findIndex(a => a.kind === "自摸"));
  await until(() => host.state.table.phase.kind === "结束", "未结束");
};

// 别人自摸：在胡牌者（客人视角的上家 s3）手牌上放烟花彩带，约 1.5 秒后移除，结算等它播完才出现。
async function otherWin() {
  const t = await table(hostSelfDraw(), 0);
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(installEvents);
    await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
    const host = t.client("a".repeat(48), true);
    await page.goto(`${t.origin}/?join`);
    await page.locator("footer button").first().waitFor();
    await hostWins(host);
    await page.locator("article .reveal").waitFor();
    await page.waitForFunction(() => window.reveals.length > 0);
    await page.waitForFunction(() => window.removed.some(item => item.text === "自摸"));
    const events = await page.evaluate(() => ({ pops: window.pops, reveals: window.reveals, removed: window.removed }));
    assert.equal(events.pops.length, 1);
    const [pop] = events.pops;
    assert.deepEqual([pop.text, pop.kind, pop.content, pop.seat], ["自摸", "win", "", "s3"], "烟花彩带应在上家（房主）的手牌上，不含文字");
    assert.equal(pop.overlay, false, "烟花彩带出现时结算弹窗应延后");
    assert.equal(pop.inert, true, "结束阶段提示区与手牌应立刻 inert");
    // 上家在左边：动画框中心在左半边，纵向在屏幕内。
    const cx = (pop.box.left + pop.box.right) / 2, cy = (pop.box.top + pop.box.bottom) / 2;
    assert.ok(cx < 844 / 2, `上家的烟花应在左半边：${Math.round(cx)}`);
    assert.ok(cy >= pop.box.height / 2 - 2 && cy <= 390 - pop.box.height / 2 + 2, `烟花应纵向留在屏幕内：${Math.round(cy)}`);
    const shown = events.removed.find(item => item.text === "自摸").time - pop.time;
    assert.ok(shown >= 1400 && shown <= 2500, `烟花彩带应播放约 1.5 秒后移除：${Math.round(shown)}ms`);
    const delay = events.reveals[0] - pop.time;
    assert.ok(delay >= 1400 && delay <= 3000, `结算行应比烟花彩带晚约 1.6 秒：${Math.round(delay)}ms`);
    host.disconnect();
  } finally {
    await page.close();
    await t.close();
  }
}

// 减少动态效果时别人胡牌也不放烟花彩带，不延后结算：结算行立即出现。
async function reducedMotionWin() {
  const t = await table(hostSelfDraw(), 0);
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(installEvents);
    await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
    const host = t.client("a".repeat(48), true);
    await page.goto(`${t.origin}/?join`);
    await page.locator("footer button").first().waitFor();
    const clicked = await page.evaluate(() => performance.now());
    await hostWins(host);
    await page.locator("article .reveal").waitFor();
    await page.waitForFunction(() => window.reveals.length > 0);
    const events = await page.evaluate(() => ({ pops: window.pops, reveals: window.reveals }));
    assert.deepEqual(events.pops, [], "减少动态效果时不放烟花彩带");
    assert.ok(events.reveals[0] - clicked < 1000,
      `减少动态效果时应立即显示结算：${Math.round(events.reveals[0] - clicked)}ms`);
    assert.notEqual(await page.locator("nav").getAttribute("inert"), null, "结束阶段提示区应 inert");
    assert.notEqual(await page.locator("footer").getAttribute("inert"), null, "结束阶段手牌应 inert");
    host.disconnect();
  } finally {
    await page.close();
    await t.close();
  }
}

// 流局立即显示结算，不弹字。
async function drawImmediate() {
  const round = startRound(() => .5, 0);
  round.wall = [];
  round.hands = [["六条"], ["五万", "五万", "一筒", "二筒", "三筒", "四筒", "六筒", "七筒", "八筒", "九筒", "一条", "三条", "五条", "九条"], ["九筒"], ["八筒"]];
  round.phase = { kind: "出牌", seat: 1, source: "摸牌" };
  const t = await table(round, 0);
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(installEvents);
    await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
    const host = t.client("a".repeat(48), true);
    await page.goto(`${t.origin}/?join`);
    const hand = page.locator("footer button");
    await hand.last().waitFor();
    // 最后一张牌墙（这里设为已空）打出后无人能管，直接流局。
    await hand.last().click();
    const started = Date.now();
    await hand.last().click();
    await page.locator("article h2").waitFor();
    const elapsed = Date.now() - started;
    assert.equal(await page.locator("article h2").textContent(), "流局");
    assert.ok(elapsed < 1000, `流局应立即显示结算：${elapsed}ms`);
    assert.equal((await page.evaluate(() => window.pops)).length, 0, "流局不弹字");
    assert.notEqual(await page.locator("nav").getAttribute("inert"), null, "流局结束阶段提示区应 inert");
    assert.notEqual(await page.locator("footer").getAttribute("inert"), null, "流局结束阶段手牌应 inert");
    await until(() => host.state.table.phase.kind === "结束", "未结束");
    host.disconnect();
  } finally {
    await page.close();
    await t.close();
  }
}

// 抢杠胡结算行写「补杠」，点炮仍写「打出」；末尾保留「胡牌」。
async function robKongSettlement() {
  for (const [result, line] of [["抢杠胡", "房主补杠五万 · 叶师傅胡牌"], ["点炮", "房主打出五万 · 叶师傅胡牌"]]) {
    const round = startRound(() => .5, 0);
    round.phase = { kind: "结束", result, payer: 0, winners: [1], tile: "五万" };
    const t = await table(round, 0);
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
    try {
      page.setDefaultTimeout(8000);
      page.on("pageerror", e => errors.push(e.message));
      await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
      await page.goto(`${t.origin}/?join`);
      await page.locator("article .reveal").waitFor();
      assert.equal(await page.locator("article h2").textContent(), result);
      const summary = await page.locator("article p").first().textContent();
      assert.equal(summary, line);
      if (result === "抢杠胡") assert.ok(!summary.includes("打出"), "抢杠胡不应写「打出」");
      assert.equal(summary.split(" · ").at(-1).replace(/胡牌$/, ""), "叶师傅");
    } finally {
      await page.close();
      await t.close();
    }
  }
}

// 补杠后等抢杠：补杠者自己看到「补杠 · 牌」而不是「轮到你出牌」；
// 不能抢的客人仍看到思考中；能抢的客人有胡/过按钮。
async function robKongWindow() {
  const round = startRound(() => .5, 0);
  round.melds[0] = [{ kind: "碰", tiles: ["五万", "五万", "五万"] }];
  round.hands[0] = ["一万", "四万", "七万", "一筒", "四筒", "七筒", "一条", "四条", "七条", "东"];
  round.hands[1] = ["一万", "四万", "七万", "一筒", "四筒", "七筒", "一条", "四条", "七条", "东", "南", "西", "北"];
  // 2 号座位（雷当）可以胡五万；3 号座位（电脑）不能抢。
  round.hands[2] = ["三万", "四万", "六筒", "七筒", "八筒", "一条", "二条", "三条", "中", "中", "中", "发", "发"];
  round.hands[3] = ["二万", "八万", "二筒", "五筒", "八筒", "二条", "五条", "八条", "东", "南", "西", "北", "中"];
  round.phase = { kind: "响应", seat: 0, source: "补杠", tile: "五万", replies: {} };
  const t = await table(round, 0, [
    { key: "a".repeat(48), name: "房主" },
    { key: "b".repeat(48), name: "叶师傅" },
    { key: "c".repeat(48), name: "雷当" },
    null,
  ]);
  const open = async (storage, key, path) => {
    const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(([name, value]) => localStorage.setItem(name, value), [storage, key]);
    await page.goto(`${t.origin}/${path}`);
    return page;
  };
  const pages = [];
  try {
    pages.push(await open("queyou.host", "a".repeat(48), "?host"));
    pages.push(await open("queyou.guest", "b".repeat(48), "?join"));
    pages.push(await open("queyou.guest", "c".repeat(48), "?join"));
    const [host, bystander, robber] = pages;
    const status = page => page.locator('span[aria-live="polite"]').textContent();
    const labels = page => page.locator("nav button").evaluateAll(items => items.map(b => b.getAttribute("aria-label")));
    for (const page of pages) await page.locator('span[aria-live="polite"]').waitFor();
    // 状态栏里自己的座位始终显示「你」，不显示名字（房主 / 昵称）。
    assert.equal(await status(host), "你补杠 · 五万", "补杠者应看到自己补的牌");
    assert.deepEqual(await labels(host), [], "补杠者不应有按钮");
    assert.equal(await status(bystander), "房主思考中…", "不能抢的客人应看到思考中");
    assert.deepEqual(await labels(bystander), [], "不能抢的客人不应有按钮");
    await robber.locator("nav button").first().waitFor();
    assert.deepEqual(await labels(robber), ["胡", "过"]);
    assert.equal(await status(robber), "房主补杠 · 五万", "能抢的客人应看到通用响应行");
    // 真实抢杠胡：点胡后按引擎结算为抢杠胡，结算行写「补杠」而不是「打出」。
    await robber.getByRole("button", { name: "胡", exact: true }).click();
    for (const page of [robber, host]) {
      await page.locator("article h2").waitFor();
      assert.equal(await page.locator("article h2").textContent(), "抢杠胡");
      assert.equal(await page.locator("article p").first().textContent(), "房主补杠五万 · 雷当胡牌");
    }
  } finally {
    for (const page of pages) await page.close();
    await t.close();
  }
}

// 杠上开花在战绩列表里显示「杠上开花」，并计入胡牌率。
async function kongBloomReview() {
  const round = startRound(() => .5, 0);
  round.hands = [["六条"], ["一万", "二万", "三万", "四万", "五万", "六万", "七万", "八万", "九万", "东", "东"], ["七条"], ["八筒"]];
  round.melds[1] = [{ kind: "暗杠", tiles: ["发", "发", "发", "发"] }];
  round.phase = { kind: "出牌", seat: 1, source: "杠后" };
  const t = await table(round, 0);
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(key => localStorage.setItem("queyou.guest", key), "b".repeat(48));
    const host = t.client("a".repeat(48), true);
    await page.goto(`${t.origin}/?join`);
    await page.getByRole("button", { name: "自摸", exact: true }).click();
    await page.locator("article h2").waitFor();
    assert.equal(await page.locator("article h2").textContent(), "杠上开花");
    await page.getByText("复盘本局").click();
    await page.getByText("复盘教练 · 联机 · 南家").waitFor();
    await page.getByText("战绩列表").click();
    await page.locator(".game-row").waitFor();
    const row = await page.locator(".game-row").textContent();
    assert.ok(row.includes("杠上开花"), `战绩行应显示杠上开花：${row}`);
    const rate = await page.locator("p").filter({ hasText: "胡牌率" }).first().textContent();
    assert.ok(rate.includes("胡牌率 100.0%"), `胡牌率应计入杠上开花：${rate}`);
    host.disconnect();
  } finally {
    await page.close();
    await t.close();
  }
}

// 局域网大厅与提示在安全区内：覆盖 :root 的 --screen-* 模拟 iPhone 竖拿旋转（物理上 59/下 34 → 布局左 59/右 34）。
async function safeArea() {
  const directory = mkdtempSync("dist-lan-test-");
  const { http, io } = serve(0, directory, "127.0.0.1");
  await once(http, "listening");
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    page.setDefaultTimeout(8000);
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${http.address().port}/?host`);
    await page.locator(".overlay article.lobby").waitFor();
    const report = await page.evaluate(() => {
      for (const [side, value] of [["top", 59], ["right", 0], ["bottom", 34], ["left", 0]]) {
        document.documentElement.style.setProperty(`--screen-${side}`, `${value}px`);
      }
      const root = document.getElementById("root");
      const style = getComputedStyle(root);
      const safe = Object.fromEntries(["top", "right", "bottom", "left"].map(s => [s, parseFloat(style.getPropertyValue(`--safe-${s}`))]));
      const inverse = style.transform === "none" ? null : new DOMMatrix(style.transform).inverse();
      const rect = el => {
        const r = el.getBoundingClientRect();
        const points = [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]].map(([x, y]) => {
          const p = inverse ? new DOMPoint(x, y).matrixTransform(inverse) : { x, y };
          return [p.x, p.y];
        });
        return { l: Math.min(...points.map(p => p[0])), t: Math.min(...points.map(p => p[1])),
          r: Math.max(...points.map(p => p[0])), b: Math.max(...points.map(p => p[1])) };
      };
      const article = document.querySelector(".overlay article.lobby");
      // 临时挂一个提示按钮（.notice 固定在顶部居中），校验它的安全区偏移；测完移除。
      const notice = document.createElement("button");
      notice.className = "notice";
      notice.textContent = "提示 ×";
      article.append(notice);
      const articleBox = rect(article);
      const noticeBox = rect(notice);
      const noticeMargin = parseFloat(getComputedStyle(notice).marginLeft);
      // 临时隐藏大厅，放入一个撑到 2000px 的 article：校验 .overlay 的安全区内边距与 article 最大宽高；测完恢复。
      const overlay = document.querySelector(".overlay");
      const children = [...overlay.children];
      const previous = children.map(child => child.style.display);
      children.forEach(child => { child.style.display = "none"; });
      const probe = document.createElement("article");
      probe.style.width = probe.style.height = "2000px";
      overlay.append(probe);
      const probeBox = rect(probe);
      const result = { safe, width: root.offsetWidth, height: root.offsetHeight, article: articleBox, notice: noticeBox,
        noticeMargin, probe: probeBox,
        fits: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight };
      probe.remove();
      children.forEach((child, i) => { child.style.display = previous[i]; });
      notice.remove();
      return result;
    });
    assert.deepEqual(report.safe, { top: 0, right: 34, bottom: 0, left: 59 }, "旋转后的布局安全区");
    const safe = { l: 59, t: 0, r: report.width - 34, b: report.height };
    for (const [name, box] of [["大厅", report.article], ["提示", report.notice], ["超大 article", report.probe]]) {
      assert.ok(box.l >= safe.l - .5 && box.t >= safe.t - .5 && box.r <= safe.r + .5 && box.b <= safe.b + .5,
        `${name}应在安全区内：${JSON.stringify(report)}`);
    }
    // 提示在 article 内，带 article button 的 4px 左外边距：居中基准 = 安全区内容中心 + 左外边距。
    assert.ok(Math.abs((report.notice.l + report.notice.r) / 2 - (safe.l + safe.r) / 2 - report.noticeMargin) <= 1,
      `提示应居中于安全区内容范围：${JSON.stringify(report)}`);
    assert.ok(report.fits, "局域网大厅不应产生滚动溢出");
  } finally {
    await page.close();
    await io.close();
    rmSync(directory, { recursive: true });
  }
}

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
  // 专家/大师已取消（#40），局域网房间的难度下拉只剩三档。
  assert.deepEqual(await host.getByLabel("西家难度").locator("option").allTextContents(), ["新手", "普通", "困难"]);
  await host.getByLabel("西家难度").selectOption("新手");
  // 加入表单预填单机昵称（保存在 queyou.name.v1）：是「你」、没有或无效时留空，有效昵称修剪后预填。
  await guest.goto(base + "?join");
  assert.equal(await guest.getByPlaceholder("输入昵称").inputValue(), "", "没有保存昵称时留空");
  for (const stored of ["你", "阿花"]) {
    await guest.evaluate(value => localStorage.setItem("queyou.name.v1", value), stored);
    await guest.reload();
    assert.equal(await guest.getByPlaceholder("输入昵称").inputValue(), "", `保存的昵称「${stored}」应留空`);
  }
  await guest.evaluate(() => localStorage.setItem("queyou.name.v1", " 小明 "));
  await guest.reload();
  assert.equal(await guest.getByPlaceholder("输入昵称").inputValue(), "小明");
  await guest.getByPlaceholder("输入昵称").fill("来客");
  await guest.getByText("申请加入").tap();
  await guest.getByText("等待房主确认…").waitFor();
  await host.getByText("同意").click();
  await guest.getByText("等待房主开局").waitFor();
  assert.equal(await guest.getByLabel("西家难度").inputValue(), "新手");
  await host.getByText("开始对局").click();
  await guest.getByText("局域网 · 你是南家").waitFor();
  const hand = () => guest.locator("footer button").evaluateAll(cards => cards.map(c => c.ariaLabel));
  const before = await hand();
  assert.equal(before.length, 13);
  for (const page of [host, guest]) {
    await page.locator(".badge").first().waitFor();
    assert.deepEqual(await page.locator(".badge .bot-level").allTextContents(), ["·新手", "·普通"]);
  }
  // 联机里自己的名牌仍显示「你」；电脑用新默认名，房主仍叫「房主」。
  const badgeName = (page, seat) => page.locator(`.${seat} .badge > span`).evaluate(span => span.firstChild.textContent);
  assert.equal(await badgeName(host, "s0"), "你");
  assert.equal(await badgeName(guest, "s0"), "你");
  assert.equal(await badgeName(host, "s1"), "来客");
  assert.equal(await badgeName(host, "s2"), "叶师傅");
  assert.equal(await badgeName(host, "s3"), "雷当");
  assert.equal(await badgeName(guest, "s1"), "叶师傅");
  assert.equal(await badgeName(guest, "s2"), "雷当");
  assert.equal(await badgeName(guest, "s3"), "房主");
  // 联机名牌显示本局得失（带正负号），不加单机累计分的元宝图标。
  for (const page of [host, guest]) {
    assert.equal(await page.locator(".ingot").count(), 0, "联机不显示元宝图标");
    for (const text of await page.locator(".badge em").allTextContents()) assert.match(text, /^(0|[+-]\d+)$/);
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
  await host.locator(".s1 .badge").getByText("阿花").waitFor();
  assert.equal(await host.locator(".s1 .badge .bot-level").textContent(), "·普通");
  await guest.goto(base + "?join");
  await guest.getByText(/牌局进行中/).waitFor();
  await play(host);
  await host.getByText("返回房间").waitFor();
  assert.equal(await host.locator(".notice").count(), 0);
  assert.deepEqual(errors, []);
  await protocol();
  await reveal();
  await buttons();
  await multiWin();
  await otherWin();
  await reconnectEnded();
  await reducedMotionWin();
  await drawImmediate();
  await robKongSettlement();
  await robKongWindow();
  await kongBloomReview();
  await safeArea();
  assert.deepEqual(errors, []);
  console.log("房主审批、断线重连、混合牌局与结算一致；放弃本局、电脑接替与协议校验通过");
} finally {
  await browser.close();
  await io.close();
  rmSync(directory, { recursive: true });
}
