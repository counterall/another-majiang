import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer, preview } from "vite";
import { blessings } from "../apps/web/look.ts";

const offline = process.argv.includes("--offline");
const network = { host: "127.0.0.1", port: 0 };
const server = offline ? await preview({ preview: network }) : await createServer({ server: network });
let browser;
const fits = () => document.documentElement.scrollWidth <= innerWidth &&
  document.documentElement.scrollHeight <= innerHeight;
// 触屏竖拿时 #root 顺时针转 90°；任何情况下它的屏幕外框都正好等于视口。
const shellOf = () => {
  const root = document.getElementById("root");
  const r = root.getBoundingClientRect();
  const near = (a, b) => Math.abs(a - b) < 1;
  return { rotated: getComputedStyle(root).transform !== "none",
    exact: near(r.left, 0) && near(r.top, 0) && near(r.width, innerWidth) && near(r.height, innerHeight) };
};
// 选中的牌向布局上方抬起（与选中前的屏幕外框比较）：旋转后布局的上方是屏幕右方。点中心仍命中这张牌。
const liftOf = (button, before) => {
  const p = button.getBoundingClientRect();
  const rotated = getComputedStyle(document.getElementById("root")).transform !== "none";
  const hit = document.elementFromPoint((p.left + p.right) / 2, (p.top + p.bottom) / 2)?.closest("footer button");
  return { lift: rotated ? p.left - before.left : before.top - p.top, hit: hit === button };
};
// 原生弹窗在顶层渲染，单独旋转：返回 [rotate, 整个落在视口内, 居中]。
const placed = dialog => {
  const r = dialog.getBoundingClientRect();
  return [getComputedStyle(dialog).rotate, r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
    Math.abs(r.left + r.right - innerWidth) < 2 && Math.abs(r.top + r.bottom - innerHeight) < 2];
};
// 3D 牌桌的手牌画在画布上（DOM 按钮透明）。截取按钮屏幕外框的中间部分，平均亮度应是浅色牌面，
// 而不是深色背景，说明画布上的牌和按钮对齐（旋转时靠 scene.ts 的逆矩阵换算）。
const brightness = async (page, box) => {
  const clip = { x: box.x + box.width / 4, y: box.y + box.height / 4, width: box.width / 2, height: box.height / 2 };
  const png = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async data => {
    const image = new Image();
    image.src = data;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4) sum += .299 * pixels[i] + .587 * pixels[i + 1] + .114 * pixels[i + 2];
    return sum / (pixels.length / 4);
  }, `data:image/png;base64,${png}`);
};
// 提示区按钮：读屏名是精确文字（无结尾空格），按钮里的牌面对读屏隐藏，张数按动作区分。
const faceCounts = { 吃: 3, 碰: 3, 明杠: 4, 暗杠: 4, 补杠: 4, 胡: 1, 自摸: 1, 过: 0 };
let navChecked = 0;
async function checkNav(page) {
  const handWidth = await page.locator("footer button .face").first().evaluate(f => f.offsetWidth);
  const buttons = await page.locator("nav button").evaluateAll(items => items.map(b => ({
    label: b.getAttribute("aria-label"), text: b.textContent, faces: b.querySelectorAll(".face").length,
    faceWidths: [...b.querySelectorAll(".face")].map(f => f.offsetWidth),
    hidden: [...b.querySelectorAll(".face")].every(f => f.getAttribute("aria-hidden") === "true" && !f.title),
    // 牌面要真的画出来：3D 模式的提示区样式曾把按钮里的牌面也当作状态胶囊处理。
    shown: [...b.querySelectorAll(".face")].every(f => f.checkVisibility() && f.offsetWidth > 4),
    picks: b.querySelectorAll(".face.pick").length,
    // 牌间距取按钮（flex）的 column-gap：offsetLeft 取整，不够精确。
    gap: parseFloat(getComputedStyle(b).columnGap),
    inChi: !!b.closest(".chi"),
    font: parseFloat(getComputedStyle(b).fontSize), height: b.offsetHeight,
  })));
  // 多种吃法合进一个「吃」框：只有一个「吃」字，每种吃法一个只画三张牌的按钮。
  const chis = await page.locator("nav .chi").evaluateAll(items => items.map(c => ({
    label: c.getAttribute("aria-label"), role: c.getAttribute("role"), text: c.textContent,
    buttons: c.querySelectorAll("button").length,
  })));
  const chiButtons = buttons.filter(b => b.label?.startsWith("吃 "));
  assert.ok(chis.length <= 1, "提示区最多一个「吃」框");
  if (chiButtons.length) {
    assert.deepEqual(chis, [{ label: "吃", role: "group", text: "吃", buttons: chiButtons.length }]);
    assert.ok(chiButtons.every(b => b.inChi && b.text === ""), "吃法按钮都在「吃」框里且没有文字");
  } else assert.equal(chis.length, 0);
  const expectedFont = Math.max(13, Math.min(handWidth * .3, 24));
  for (const b of buttons) {
    assert.ok(Math.abs(b.font - expectedFont) <= .5, `按钮字号 ${b.font} 应约为 ${expectedFont}`);
    if (b.text.startsWith("打出")) {
      assert.ok(b.height >= 43.5, `打出按钮至少 44px 高，实际 ${b.height}`);
      continue;
    }
    // 吃法按钮没有文字，动作种类取读屏名第一个空格前的部分。
    const kind = b.label.split(" ")[0];
    assert.ok(kind in faceCounts, `未知动作按钮：${JSON.stringify(b)}`);
    assert.equal(b.faces, faceCounts[kind], `${kind} 按钮的牌面张数`);
    for (const width of b.faceWidths) {
      assert.ok(Math.abs(width - handWidth * .8) <= 1,
        `${kind} 按钮牌面宽度 ${width} 应约为手牌 ${handWidth} 的 80%`);
    }
    if (b.faces > 1) assert.ok(b.gap >= handWidth * .8 * .06, `${kind} 按钮牌间距 ${b.gap} 应不小于牌宽的 6%`);
    if (kind !== "吃") assert.equal(b.text, kind, "按钮文字只有动作名");
    assert.ok(b.height >= 43.5, `${kind} 按钮至少 44px 高，实际 ${b.height}`);
    assert.ok(b.hidden, "按钮里的牌面应对读屏隐藏");
    assert.ok(b.shown, `${kind} 按钮里的牌面应可见`);
    assert.equal(b.label, b.label.trim());
    assert.ok(b.label === kind || b.label.startsWith(`${kind} `), `读屏名：${b.label}`);
    assert.equal(b.picks, kind === "吃" ? 1 : 0);
    navChecked++;
  }
  const layout = await page.evaluate(() => {
    // 屏幕外框 → 布局坐标（触屏竖拿时 #root 旋转了 90°）；未旋转时两者相同。
    const root = document.getElementById("root");
    const transform = getComputedStyle(root).transform;
    const inverse = transform === "none" ? null : new DOMMatrix(transform).inverse();
    const rect = el => {
      const r = el.getBoundingClientRect();
      const corners = [[r.left, r.top], [r.right, r.bottom]].map(([x, y]) => {
        if (!inverse) return [x, y];
        const p = new DOMPoint(x, y).matrixTransform(inverse);
        return [p.x, p.y];
      });
      return { l: Math.min(corners[0][0], corners[1][0]), t: Math.min(corners[0][1], corners[1][1]),
        r: Math.max(corners[0][0], corners[1][0]), b: Math.max(corners[0][1], corners[1][1]) };
    };
    const footer = document.querySelector("footer");
    const nav = document.querySelector("nav");
    const status = document.querySelector("nav > span[aria-live]");
    const hintEl = document.querySelector("nav > span:not([aria-live])");
    const style = getComputedStyle(nav);
    return {
      immersive: !!document.querySelector(".immersive"),
      // 轮到出牌且未选牌时是选牌提示；选中后出现「打出」按钮。两种情况下都没有 aria-live 状态文字。
      hint: !!hintEl ||
        [...document.querySelectorAll("nav button")].some(b => b.textContent.startsWith("打出")),
      hintEl: hintEl && { text: hintEl.textContent, ...rect(hintEl), width: hintEl.offsetWidth, height: hintEl.offsetHeight,
        clip: getComputedStyle(hintEl).clipPath, visible: hintEl.checkVisibility() },
      status: status && { width: status.offsetWidth, height: status.offsetHeight, clip: getComputedStyle(status).clipPath },
      buttons: [...document.querySelectorAll("nav button")].map(b => {
        const r = b.getBoundingClientRect();
        return { ...rect(b), label: b.getAttribute("aria-label"),
          hit: document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)?.closest("nav button") === b };
      }),
      badges: [...document.querySelectorAll(".badge")].map(rect),
      footer: footer && rect(footer), width: innerWidth, height: innerHeight,
      rootWidth: root.offsetWidth, rootHeight: root.offsetHeight,
      badgeFont: parseFloat(getComputedStyle(document.querySelector(".s0 .badge")).fontSize),
      nav: { ...rect(nav), paddingLeft: parseFloat(style.paddingLeft), paddingRight: parseFloat(style.paddingRight),
        flexWrap: style.flexWrap, overflowX: style.overflowX,
        scrollWidth: nav.scrollWidth, clientWidth: nav.clientWidth, scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight },
      // 3D 窄竖屏窗口的提示区按设计是单行横向滚动，超出视口宽度的按钮可以滑到。
      scrolls: style.overflowX === "auto" && nav.scrollWidth > nav.clientWidth + 1,
      fits: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight,
    };
  });
  assert.ok(layout.fits, "提示区按钮不应产生滚动溢出");
  if (layout.hintEl) {
    assert.equal(layout.hintEl.text, "点选手牌，再点一次打出", "选牌提示文字");
    assert.ok(layout.hintEl.visible && layout.hintEl.width > 0 && layout.hintEl.height > 0 &&
      layout.hintEl.clip === "none", `选牌提示应保持可见：${JSON.stringify(layout.hintEl)}`);
  }
  if (!layout.immersive) {
    // 二维提示区必须换行，不能横向滚动，行高随内容增长（按钮都落在提示区内且不被裁掉）。
    assert.equal(layout.nav.flexWrap, "wrap", "二维提示区应换行");
    assert.notEqual(layout.nav.overflowX, "auto", "二维提示区不应横向滚动");
    assert.ok(layout.nav.scrollWidth <= layout.nav.clientWidth + 1, "二维提示区不应有横向滚动宽度");
    assert.ok(layout.nav.scrollHeight <= layout.nav.clientHeight + 1, "二维提示区不应被裁掉");
  }
  if (layout.immersive) {
    if (layout.rootWidth > layout.rootHeight) {
      // 3D 横屏：提示区左右各留 13% 边距并换行；自己的名牌更宽时让出名牌的位置（左 2% + 10.5 倍名牌字号，即 --badge-room）。
      assert.equal(layout.nav.flexWrap, "wrap", "3D 横屏提示区应换行");
      const side = Math.max(layout.rootWidth * .13, layout.rootWidth * .02 + 10.5 * layout.badgeFont);
      assert.ok(Math.abs(layout.nav.paddingLeft - side) <= 1 && Math.abs(layout.nav.paddingRight - side) <= 1,
        `3D 横屏提示区左右应各留 ${side.toFixed(1)}px 边距：${JSON.stringify(layout.nav)}`);
    }
    if (layout.rootWidth * 3 <= layout.rootHeight * 2) {
      // 3D 窄竖屏（@container app (max-aspect-ratio: 2/3)）：单行横向滚动。
      assert.equal(layout.nav.flexWrap, "nowrap", "3D 窄竖屏提示区应单行");
      assert.equal(layout.nav.overflowX, "auto", "3D 窄竖屏提示区应可横向滚动");
    }
  }
  if (layout.immersive && !layout.hint && buttons.some(b => !b.text.startsWith("打出"))) {
    // 3D 响应/吃碰后出现动作按钮时（未在选牌提示状态），状态文字只剩读屏可读（1px 裁剪），不占行。
    assert.ok(layout.status && layout.status.width <= 1 && layout.status.height <= 1 &&
      layout.status.clip !== "none", `3D 状态文字应只留给读屏：${JSON.stringify(layout.status)}`);
  }
  const overlap = (a, b) => a.l < b.r - .5 && b.l < a.r - .5 && a.t < b.b - .5 && b.t < a.b - .5;
  for (const b of layout.buttons) {
    // 3D 窄竖屏按设计单行横向滚动，滑出右侧的按钮靠滚动到达，不要求此刻可点中或已在视口内。
    if (!layout.scrolls) assert.ok(b.hit, `提示区按钮应可点中：${JSON.stringify(b)}`);
    assert.ok(b.l >= -.5 && b.t >= -.5 && b.b <= layout.rootHeight + .5 && (layout.scrolls || b.r <= layout.rootWidth + .5),
      `提示区按钮应在视口内：${JSON.stringify(b)}`);
    assert.ok(b.t >= layout.nav.t - .5 && b.b <= layout.nav.b + .5, "提示区按钮应落在提示区高度内");
    if (!layout.scrolls) {
      assert.ok(b.l >= layout.nav.l + layout.nav.paddingLeft - .5 && b.r <= layout.nav.r - layout.nav.paddingRight + .5,
        `提示区按钮应在提示区内容范围内：按钮 ${JSON.stringify(b)}，提示区 ${JSON.stringify(layout.nav)}`);
    }
    for (const badge of layout.badges) assert.ok(!overlap(b, badge), "提示区按钮不应压住名牌");
    if (layout.footer) assert.ok(!overlap(b, layout.footer), "提示区按钮不应压住手牌");
  }
}
// 结算亮牌是 1.5 倍大的立体牌：牌宽 clamp(21px, 4.8 vmin, 45px)（vmin 取 #root 布局尺寸），牌间距不小于牌宽的 6%。
async function checkReveal(page) {
  const rows = await page.locator("article .reveal").evaluateAll(items => {
    const root = document.getElementById("root");
    const vmin = Math.min(root.offsetWidth, root.offsetHeight) / 100;
    return items.map(row => ({
      expected: Math.max(21, Math.min(4.8 * vmin, 45)),
      widths: [...row.querySelectorAll(".face")].map(f => f.offsetWidth),
      gaps: [...row.querySelectorAll(".group")].map(g => parseFloat(getComputedStyle(g).columnGap)),
    }));
  });
  for (const { expected, widths, gaps } of rows) {
    for (const width of widths) assert.ok(Math.abs(width - expected) <= 1, `亮牌宽度 ${width} 应约为 ${expected}`);
    for (const gap of gaps) assert.ok(gap >= expected * .06, `亮牌牌间距 ${gap} 应不小于牌宽的 6%`);
  }
}
// 校验记录到的弹字与胡牌动画：字号为原来的 70%，中心对准该家手牌中心（夹紧后），放大到 1.15 倍仍在牌桌内。
function checkPops(pops, label) {
  for (const pop of pops) {
    assert.notEqual(pop.seat, "s0", `${label}自己的${pop.text}不应弹字或放烟花`);
    assert.ok(["吃", "碰", "杠", "胡", "自摸"].includes(pop.text), `未知弹字：${pop.text}`);
    assert.equal(pop.kind, pop.text === "胡" || pop.text === "自摸" ? "win" : "text", `${pop.text} 的类型`);
    assert.equal(pop.hidden, "true");
    assert.equal(pop.events, "none");
    assert.ok(pop.fits, `${label}弹字不应产生滚动溢出`);
    assert.ok(pop.inside, `${label}${pop.text}${pop.kind === "win" ? "动画框" : "放大到 1.15 倍时"}应留在牌桌范围内`);
    if (pop.kind === "win") {
      assert.equal(pop.content, "", "胡牌动画不显示文字");
      assert.ok(pop.particles > 0, "胡牌动画应有粒子");
    } else {
      const expected = Math.max(34, Math.min(10.5 * Math.min(pop.rootWidth, pop.rootHeight) / 100, 92));
      assert.ok(Math.abs(pop.font - expected) <= .5,
        `${label}弹字字号 ${pop.font} 应为 clamp(34px, 10.5 * vmin, 92px) = ${expected}`);
    }
    // 3D 对手的手牌在画布里，没有 DOM 外框可比：只校验方向（右家在右半边、左家在左半边、对家在上半边）。
    if (!pop.target) {
      const [x, y] = pop.center;
      if (pop.seat === "s1") assert.ok(x > pop.rootWidth / 2, `${label} s1 ${pop.text} 应在右半边：${Math.round(x)}`);
      if (pop.seat === "s3") assert.ok(x < pop.rootWidth / 2, `${label} s3 ${pop.text} 应在左半边：${Math.round(x)}`);
      if (pop.seat === "s2") assert.ok(y < pop.rootHeight / 2, `${label} s2 ${pop.text} 应在上半边：${Math.round(y)}`);
      continue;
    }
    const [x, y] = pop.target;
    const margin = pop.kind === "win" ? pop.width / 2 : .7 * pop.font;
    const clamp = (v, max) => Math.min(Math.max(v, margin), max - margin);
    const expected = [clamp(x, pop.rootWidth), clamp(y, pop.rootHeight)];
    assert.ok(Math.abs(pop.center[0] - expected[0]) <= 2 && Math.abs(pop.center[1] - expected[1]) <= 2,
      `${label} ${pop.seat} ${pop.text} 中心 ${pop.center.map(Math.round)} 应对准手牌中心 ${expected.map(Math.round)}`);
  }
}
// 记录吃碰杠胡自摸弹字（由计时器移除，测试中可能来不及读到），并在动画峰值检查位置。
const installPops = () => {
  window.pops = [];
  window.lost = [];
  // 用 #root 的逆矩阵把屏幕外框换回布局坐标（触屏竖拿时 #root 旋转了 90°）。
  const layoutCorners = node => {
    const root = document.getElementById("root");
    const r = node.getBoundingClientRect();
    const transform = getComputedStyle(root).transform;
    const inverse = transform === "none" ? null : new DOMMatrix(transform).inverse();
    return [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]].map(([x, y]) =>
      inverse ? new DOMPoint(x, y).matrixTransform(inverse) : { x, y });
  };
  const inRoot = node => {
    const root = document.getElementById("root");
    return layoutCorners(node).every(({ x, y }) =>
      x >= -0.5 && y >= -0.5 && x <= root.offsetWidth + 0.5 && y <= root.offsetHeight + 0.5);
  };
  // 一组元素在布局坐标中的外框中心（main 与 #root 左上角重合）。
  const centerOf = nodes => {
    const points = nodes.flatMap(layoutCorners);
    if (!points.length) return null;
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  };
  new MutationObserver(records => {
    for (const r of records) for (const node of r.addedNodes) {
      if (node instanceof Element && node.matches(".call-pop")) {
        // 按动画最大放大倍数检查弹字不产生滚动溢出，并留在牌桌布局范围内（胡牌动画框本身不缩放，粒子由 .pops 裁掉）。
        node.style.animation = "none";
        if (!node.matches(".win")) node.style.scale = "1.15";
        const fits = document.documentElement.scrollWidth <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight;
        const inside = inRoot(node);
        node.style.scale = "";
        const font = parseFloat(getComputedStyle(node).fontSize);
        const center = centerOf([node]);
        node.style.animation = "";
        const root = document.getElementById("root");
        const seat = node.dataset.seat;
        const immersive = !!document.querySelector(".immersive");
        // 手牌中心：自己取 footer 暗手按钮（自己的报牌不弹出，正常不会用到），2D 对手取 .rack；3D 对手在画布里，不比较。
        const target = seat === "s0" ? centerOf([...document.querySelectorAll("footer > button")]) :
          immersive ? null : centerOf([document.querySelector(`.${seat} > .rack`)]);
        window.pops.push({ text: node.dataset.call, kind: node.matches(".win") ? "win" : "text",
          content: node.textContent, particles: node.children.length, hidden: node.getAttribute("aria-hidden"),
          events: getComputedStyle(node).pointerEvents, fits, inside, font, center, target,
          width: node.offsetWidth, height: node.offsetHeight, immersive,
          rootWidth: root.offsetWidth, rootHeight: root.offsetHeight, seat });
      }
      // 吃碰被抢提示（固定种子不一定出现）：不接收点击，不产生滚动溢出。
      if (node instanceof Element && node.matches(".claim-lost")) {
        window.lost.push({ text: node.textContent, events: getComputedStyle(node).pointerEvents,
          fits: document.documentElement.scrollWidth <= innerWidth &&
            document.documentElement.scrollHeight <= innerHeight });
      }
    }
  }).observe(document, { childList: true, subtree: true });
};
// 单机结算行「本局 +3 · 累计 103」：按座位返回 [本局, 累计]；名牌显示累计。累计是余额，不带「+」，前面是元宝图标。
async function settlementTotals(page) {
  await checkIngots(page, "article p b");
  return (await page.locator("article p b").allTextContents()).map(text => {
    const m = text.match(/^本局 ([+-]?\d+) · 累计 (-?\d+)$/);
    assert.ok(m, `结算行格式：${text}`);
    return [Number(m[1]), Number(m[2])];
  });
}
// 单机名牌和结算行的累计分前各有一个元宝图标：纯装饰（aria-hidden、没有 title 和文字），尺寸跟字号缩放，紧挨在数字前面。
async function checkIngots(page, selector) {
  const ingots = await page.locator(selector).evaluateAll(els => els.map(el => {
    const svg = el.querySelector("svg.ingot");
    if (!svg) return null;
    const fontSize = parseFloat(getComputedStyle(el).fontSize), { width, height } = svg.getBoundingClientRect();
    return { count: el.querySelectorAll("svg.ingot").length, hidden: svg.getAttribute("aria-hidden"), title: !!svg.querySelector("title"),
      text: svg.textContent, beforeNumber: /^-?\d+$/.test(svg.nextSibling?.textContent ?? ""),
      scaled: Math.abs(Math.max(width, height) / fontSize - 1.3) < .05 };
  }));
  assert.ok(ingots.length > 0 && ingots.every(i => i && i.count === 1 && i.hidden === "true" && !i.title && i.text === "" && i.beforeNumber && i.scaled),
    `${selector} 的累计分前应有一个元宝图标：${JSON.stringify(ingots)}`);
}
const badgeTotals = async page => {
  await checkIngots(page, ".badge em");
  return (await page.locator(".badge em").allTextContents()).map(Number);
};
const storedTotals = async page => JSON.parse(await page.evaluate(() => localStorage.getItem("queyou.totals.v2")));
// 名牌里的名字和分数都落在名牌框内、名字没有被截断，名牌不超出布局宽度（触屏竖拿时换回布局坐标）。
// 文字宽于 span 说明名字被裁掉（3D 名牌曾限宽 5em 加省略号；被裁的 span 外框仍在名牌框内，只比外框抓不到）。
// clear：名牌互不重叠，自己的名牌（.s0）不压提示区的内容区（nav 去掉左右内边距）。
// offCenter：二维名牌不压中间的状态框（.center）。
const badgeFits = page => page.evaluate(() => {
  const root = document.getElementById("root");
  const transform = getComputedStyle(root).transform;
  const inverse = transform === "none" ? null : new DOMMatrix(transform).inverse();
  const layout = el => {
    const r = el.getBoundingClientRect();
    const points = [[r.left, r.top], [r.right, r.bottom]].map(([x, y]) => {
      const p = inverse ? new DOMPoint(x, y).matrixTransform(inverse) : new DOMPoint(x, y);
      return [p.x, p.y];
    });
    return { l: Math.min(points[0][0], points[1][0]), r: Math.max(points[0][0], points[1][0]),
      t: Math.min(points[0][1], points[1][1]), b: Math.max(points[0][1], points[1][1]) };
  };
  const apart = (a, b) => a.r <= b.l + .5 || b.r <= a.l + .5 || a.b <= b.t + .5 || b.b <= a.t + .5;
  const nav = document.querySelector("nav"), navStyle = getComputedStyle(nav), navBox = layout(nav);
  const navContent = { ...navBox, l: navBox.l + parseFloat(navStyle.paddingLeft), r: navBox.r - parseFloat(navStyle.paddingRight) };
  const badges = [...document.querySelectorAll(".badge")].map(badge => {
    const label = badge.querySelector("span");
    const box = layout(badge), span = layout(label), em = layout(badge.querySelector("em"));
    // 文字的实际宽度取 Range 外框（不受 overflow 裁剪）。不用 scrollWidth/clientWidth：它们取整，
    // 只超出零点几像素也会显示省略号；二维名牌的 span 是行内元素，clientWidth 恒为 0。
    const range = document.createRange();
    range.selectNodeContents(label);
    const text = layout(range);
    return { name: label.textContent, mine: !!badge.closest(".s0"), box, span, em, width: root.offsetWidth,
      text: text.r - text.l,
      fits: span.l >= box.l - .5 && em.r <= box.r + .5 && span.t >= box.t - .5 && em.b <= box.b + .5 &&
        text.r - text.l <= span.r - span.l + .05 && box.l >= -.5 && box.r <= root.offsetWidth + .5 };
  });
  // 二维牌桌：名牌不压中间的状态框（.center，3D 没有）。
  const center = document.querySelector(".center");
  return badges.map((badge, i) => ({ ...badge, offCenter: !center || apart(badge.box, layout(center)),
    clear: badges.every((other, j) => i === j || apart(badge.box, other.box)) && (!badge.mine || apart(badge.box, navContent)) }));
});
// 第一局结束：累计等于 100 + 本局得失（本局零和），名牌与 localStorage 一致，下一局庄家已保存。
async function checkFirstTotals(page, dealer) {
  const rows = await settlementTotals(page);
  assert.deepEqual(rows.map(([, total]) => total), rows.map(([round]) => 100 + round), "第一局的累计应等于 100 + 本局得失");
  assert.equal(rows.reduce((sum, [round]) => sum + round, 0), 0, "本局得失零和");
  assert.deepEqual(await badgeTotals(page), rows.map(([, total]) => total), "名牌应显示累计");
  const stored = await storedTotals(page);
  assert.deepEqual(stored.scores, { 你: rows[0][1], 阿花: rows[1][1], 叶师傅: rows[2][1], 雷当: rows[3][1] });
  assert.equal(stored.dealer, dealer, "应保存下一局的庄家");
  return rows.map(([, total]) => total);
}
// 刚打完的一局的结算：胡牌者名单（流局为空）。
async function winnersOf(page) {
  const result = await page.locator("article h2").textContent();
  return result === "流局" ? [] :
    (await page.locator("article p").first().textContent()).split(" · ").at(-1).replace(/胡牌$/, "").split("、");
}
const lookOf = page => page.locator("html").evaluate(html => [html.dataset.theme, html.dataset.tiles,
  getComputedStyle(html).getPropertyValue("--felt-1").trim(), document.querySelector("meta[name=theme-color]").content]);
// 安全区模拟：覆盖 :root 上原始的 --screen-*（桌面浏览器的 env(safe-area-inset-*) 全为 0）。
// 物理方向 → 布局方向：[宽, 高, 触屏, 物理安全区, 期望的布局 --safe-*]。
// 390×844 触屏竖拿旋转后物理上边 = 布局左边：上 59/下 34 → 布局左 59/右 34；
// 844×390 横屏不旋转：物理左 47/下 21 → 布局左 47/下 21。
const safeCases = [
  [390, 844, true, { top: 59, right: 0, bottom: 34, left: 0 }, { top: 0, right: 34, bottom: 0, left: 59 }],
  [844, 390, true, { top: 0, right: 0, bottom: 21, left: 47 }, { top: 0, right: 0, bottom: 21, left: 47 }],
];
// 拉窄的桌面窗口（鼠标，不旋转）走竖屏布局，安全区在布局上/下，补上手机用例里为 0 的 --safe-top/--safe-bottom。
const safeCases2d = [
  ...safeCases,
  [390, 844, false, { top: 59, right: 0, bottom: 34, left: 0 }, { top: 59, right: 0, bottom: 34, left: 0 }],
];
// 3D 用例需要 WebGL；无 WebGL 的无头环境（如沙箱 Firefox）把这行改成 `const safeCases3d = [];` 跳过。
const safeCases3d = safeCases;
const setScreen = (page, screen) => page.evaluate(screen => {
  for (const side of ["top", "right", "bottom", "left"]) {
    document.documentElement.style.setProperty(`--screen-${side}`, `${screen[side]}px`);
  }
  // 真实设备旋转/切换全屏时浏览器会派发 resize；模拟安全区变化时一并派发，让 3D 能重绘手牌。
  window.dispatchEvent(new Event("resize"));
}, screen);
// 收集布局坐标下的界面元素（用 #root 的逆矩阵换算），对照 #root 上算出的 --safe-*。
const safeReport = page => page.evaluate(() => {
  const root = document.getElementById("root");
  const style = getComputedStyle(root);
  const safe = {};
  for (const side of ["top", "right", "bottom", "left"]) safe[side] = parseFloat(style.getPropertyValue(`--safe-${side}`));
  const transform = style.transform;
  const inverse = transform === "none" ? null : new DOMMatrix(transform).inverse();
  const rect = el => {
    const r = el.getBoundingClientRect();
    const xs = [], ys = [];
    for (const [x, y] of [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]]) {
      const p = inverse ? new DOMPoint(x, y).matrixTransform(inverse) : { x, y };
      xs.push(p.x); ys.push(p.y);
    }
    return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
  };
  const items = [];
  for (const sel of ["header", "header button", ".badge", "footer button", "nav button",
    "nav > span:not([aria-live])", ".center", ".overlay article", ".notice"]) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.checkVisibility() && el.offsetWidth > 0 && el.offsetHeight > 0) items.push({ sel, ...rect(el) });
    }
  }
  return { safe, width: root.offsetWidth, height: root.offsetHeight, items,
    fits: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight };
});
function assertSafe(report, expected, label) {
  for (const side of ["top", "right", "bottom", "left"]) {
    assert.ok(Math.abs(report.safe[side] - expected[side]) <= .01,
      `${label}--safe-${side} 应为 ${expected[side]}，实际 ${report.safe[side]}`);
  }
  assert.ok(report.items.length > 0, `${label}应检查到界面元素`);
  const box = { l: report.safe.left, t: report.safe.top, r: report.width - report.safe.right, b: report.height - report.safe.bottom };
  const center = (box.l + box.r) / 2;
  for (const item of report.items) {
    assert.ok(item.l >= box.l - .5 && item.r <= box.r + .5,
      `${label}${item.sel} 应横向落在安全区内：元素 ${JSON.stringify(item)}，安全区 ${JSON.stringify(box)}`);
    assert.ok(item.t >= box.t - .5 && item.b <= box.b + .5,
      `${label}${item.sel} 应纵向落在安全区内：元素 ${JSON.stringify(item)}，安全区 ${JSON.stringify(box)}`);
    if (item.sel === ".notice") {
      assert.ok(Math.abs((item.l + item.r) / 2 - center) <= 1,
        `${label}提示应居中于安全区内容范围：元素 ${JSON.stringify(item)}，安全区 ${JSON.stringify(box)}`);
    }
  }
  assert.ok(report.fits, `${label}不应产生滚动溢出`);
}
// 临时把 .overlay 里的内容隐藏，放入一个撑到 2000px 的 article：校验 .overlay 的安全区内边距
// 和 article 的最大宽高上限（不是 95% 视口越出安全区）；测完移除并恢复。
async function assertOverlayProbe(page, expected, label) {
  const box = await page.evaluate(() => {
    const overlay = document.querySelector(".overlay");
    const children = [...overlay.children];
    const previous = children.map(child => child.style.display);
    children.forEach(child => { child.style.display = "none"; });
    const probe = document.createElement("article");
    probe.style.width = probe.style.height = "2000px";
    overlay.append(probe);
    const root = document.getElementById("root");
    const style = getComputedStyle(root);
    const inverse = style.transform === "none" ? null : new DOMMatrix(style.transform).inverse();
    const r = probe.getBoundingClientRect();
    const xs = [], ys = [];
    for (const [x, y] of [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]]) {
      const p = inverse ? new DOMPoint(x, y).matrixTransform(inverse) : { x, y };
      xs.push(p.x); ys.push(p.y);
    }
    probe.remove();
    children.forEach((child, i) => { child.style.display = previous[i]; });
    return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys),
      width: root.offsetWidth, height: root.offsetHeight };
  });
  const safe = { l: expected.left, t: expected.top, r: box.width - expected.right, b: box.height - expected.bottom };
  assert.ok(box.l >= safe.l - .5 && box.r <= safe.r + .5,
    `${label}超大 article 应横向落在安全区内：${JSON.stringify(box)}，安全区 ${JSON.stringify(safe)}`);
  assert.ok(box.t >= safe.t - .5 && box.b <= safe.b + .5,
    `${label}超大 article 应纵向落在安全区内：${JSON.stringify(box)}，安全区 ${JSON.stringify(safe)}`);
}
// 原生弹窗的最大宽高按安全区扣减（.history / .look）：临时把高度撑到 2000px 读取上限，再还原。
const clampDialog = dialog => dialog.evaluate(el => {
  const width = el.offsetWidth;
  el.style.height = "2000px";
  const height = el.offsetHeight;
  el.style.height = "";
  return { width, height };
});
function assertDialogClamp(size, layout, shell, widthCap, ratio, label) {
  const maxWidth = Math.min(widthCap, ratio * shell.width - 2 * Math.max(layout.left, layout.right));
  const maxHeight = .94 * shell.height - 2 * Math.max(layout.top, layout.bottom);
  assert.ok(size.width <= maxWidth + 1.5,
    `${label}宽度应扣掉安全区：实际 ${size.width}，上限 ${maxWidth.toFixed(1)}`);
  assert.ok(size.height <= maxHeight + 1.5,
    `${label}最大高度应扣掉安全区：实际 ${size.height}，上限 ${maxHeight.toFixed(1)}`);
}
// 临时在 main 里挂一个提示按钮（.notice 固定在顶部居中），校验它的安全区偏移；测完立即移除。
const addNotice = page => page.evaluate(() => {
  const notice = document.createElement("button");
  notice.className = "notice";
  notice.textContent = "提示 ×";
  document.querySelector("main").append(notice);
});
const removeNotice = page => page.evaluate(() => document.querySelector(".notice")?.remove());
// 原生弹窗在顶层渲染、单独旋转：用物理屏幕坐标检查它整个落在物理安全区内。
async function assertDialogSafe(dialog, screen, label) {
  const r = await dialog.evaluate(el => ({ ...el.getBoundingClientRect().toJSON(), w: innerWidth, h: innerHeight }));
  assert.ok(r.left >= screen.left - .5 && r.top >= screen.top - .5 &&
    r.right <= r.w - screen.right + .5 && r.bottom <= r.h - screen.bottom + .5,
    `${label}应在物理安全区内：弹窗 ${JSON.stringify(r)}，物理安全区 ${JSON.stringify(screen)}`);
}
try {
  if (!offline) await server.listen();
  browser = await chromium.launch();
  // 390×844 触屏旋转成横屏布局；同尺寸的鼠标窗口（拉窄的桌面浏览器）仍用竖屏布局和 scene.ts 的 tall 分支。
  for (const [width, height, touch] of [[1366, 768, false], [844, 390, true], [390, 844, true], [390, 844, false]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const press = locator => touch ? locator.tap() : locator.click();
    await page.addInitScript(installPops);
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
    // 沉浸模式不显示正中的余牌提示；你坐庄，拿 14 张。
    assert.equal(await page.locator(".center").count(), 0);
    assert.equal(await page.locator(".dealer").count(), 1);
    assert.equal(await page.locator(".s0 .dealer").textContent(), "庄");
    // 名牌不显示风位：只有名字（电脑带难度）、分数和庄家印章。
    for (const text of await page.locator(".badge").allTextContents()) assert.doesNotMatch(text, /[东南西北]/, `名牌不应显示风位：${text}`);
    assert.equal(await hand.count(), 14);
    assert.ok(await page.evaluate(fits));
    assert.deepEqual(await page.evaluate(shellOf), { rotated: touch && height > width, exact: true });
    // 顶栏按钮不压对家名牌。
    assert.ok(await page.evaluate(() => {
      const badge = document.querySelector(".s2 .badge").getBoundingClientRect();
      return [...document.querySelectorAll("header button")].every(button => {
        const r = button.getBoundingClientRect();
        return r.right <= badge.left || badge.right <= r.left || r.bottom <= badge.top || badge.bottom <= r.top;
      });
    }), "顶栏按钮不应压住对家名牌");
    // 外观：选了立即生效，刷新后保留；主题与牌型分别校验，无效项回到默认。
    assert.deepEqual(await lookOf(page), ["翡翠绿", "象牙翡翠", "#20816a", "#133a32"]);
    await press(page.getByRole("button", { name: "外观设置" }));
    const look = page.getByRole("dialog", { name: "外观设置" });
    await press(look.getByRole("radio", { name: "中国红" }));
    await press(look.getByRole("radio", { name: "竹背" }));
    assert.deepEqual(await lookOf(page), ["中国红", "竹背", "#b3323a", "#3d1214"]);
    assert.ok(await look.getByRole("radio", { name: "中国红" }).isChecked());
    assert.ok(await page.evaluate(fits), "外观弹窗不应产生滚动溢出");
    // 方向键在同一组内切换。
    await look.getByRole("radio", { name: "中国红" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal((await lookOf(page))[0], "绛紫");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Escape");
    await look.waitFor({ state: "detached" });
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual(await lookOf(page), ["中国红", "竹背", "#b3323a", "#3d1214"]);
    await page.evaluate(() => localStorage.setItem("queyou.look.v1", "{"));
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual(await lookOf(page), ["翡翠绿", "象牙翡翠", "#20816a", "#133a32"]);
    await page.evaluate(() => localStorage.setItem("queyou.look.v1", '{"theme":"绛紫","tiles":"金镶玉"}'));
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual((await lookOf(page)).slice(0, 2), ["绛紫", "象牙翡翠"]);
    const settings = page.getByRole("button", { name: /对手设置/ });
    await press(settings);
    if (offline) {
      await page.getByText("单机已可离线使用").waitFor();
      await page.context().setOffline(true);
    }
    await page.getByLabel("阿花难度").selectOption("新手");
    await page.getByLabel("雷当牌风").selectOption("均衡");
    await page.reload();
    if (offline) {
      // 断网刷新后霞鹜文楷子集仍可用。
      assert.ok(await page.evaluate(async () => {
        const face = [...document.fonts].find(f => f.family.includes("LXGW WenKai Queyou"));
        await face.load();
        return face.status === "loaded" && document.fonts.check('16px "LXGW WenKai Queyou"', "雀友");
      }), "离线时字体应可用");
    }
    const before = await hand.last().evaluate(button => button.getBoundingClientRect().toJSON());
    await press(hand.last());
    assert.equal(await hand.last().getAttribute("aria-pressed"), "true");
    const lift = await hand.last().evaluate(liftOf, before);
    assert.ok(lift.lift > 2 && lift.hit, `选中的牌应向上抬起且可点中：${JSON.stringify(lift)}`);
    // 画布在 requestAnimationFrame 中重绘，而 rAF 受 page.clock 控制。此时轮到你出牌，电脑不会行动。
    await page.clock.runFor(100);
    const box = await hand.last().boundingBox();
    const light = await brightness(page, box);
    // 对照：沿布局上方移开两张牌高的同尺寸区域（旋转后是屏幕右方），那里没有手牌，只有场景。
    // 换算错时牌会画到画布外，两处都只剩场景，亮度差就消失。
    const away = box.width > box.height
      ? { ...box, x: box.x + 2 * box.width } : { ...box, y: box.y - 2 * box.height };
    const scenery = await brightness(page, away);
    console.log(`${width}×${height} 选中牌亮度 ${light.toFixed(0)}，对照 ${scenery.toFixed(0)}`);
    assert.ok(light > 115 && light - scenery > 30,
      `画布上选中的牌应与按钮对齐（亮度 ${light.toFixed(0)}，对照 ${scenery.toFixed(0)}）`);
    await press(settings);
    assert.deepEqual(await page.locator(".profiles select").evaluateAll(items => items.map(item => item.value)),
      ["新手", "速攻", "困难", "防守", "普通", "均衡"]);
    await page.getByLabel("叶师傅牌风").selectOption("大牌");
    await press(page.getByText("继续游戏"));
    assert.deepEqual(await page.locator(".badge .bot-level").allTextContents(), ["·新手", "·困难", "·普通"]);
    // 3D 名牌按内容变宽：「阿花·新手」「叶师傅·困难」完整显示，不截断、不出屏、互不重叠、不压提示区。
    const levelBadges = await badgeFits(page);
    assert.ok(levelBadges.every(badge => badge.fits && badge.clear), `3D 名牌应完整显示且互不遮挡：${JSON.stringify(levelBadges)}`);
    await press(page.locator("nav button").filter({ hasText: "打出" }));
    assert.equal(await hand.count(), 13);
    for (let i = 0; i < 100; i++) {
      await page.clock.runFor(4000);
      if (await page.locator(".s1 .active").isVisible()) {
        await page.locator(".s1 .active").waitFor({ state: "hidden" });
      }
      if (await page.getByRole("dialog").isVisible()) break;
      await checkNav(page);
      if (await hand.last().isEnabled()) {
        await press(hand.last());
        await checkNav(page);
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
    assert.ok(pops.some(pop => pop.kind === "text"), "固定种子应出现吃碰杠");
    // 自己的吃碰杠胡不弹字、不放烟花；别人的补杠不新增副露，所以弹字次数不少于副露数。
    assert.equal(pops.filter(pop => pop.seat === "s0").length, 0, "自己的报牌不应弹字或放烟花");
    for (const seat of ["s1", "s2", "s3"]) {
      const melds = await page.locator(`.${seat} .rack .group`).count();
      assert.ok(pops.filter(pop => pop.seat === seat && pop.kind === "text").length >= melds, `${seat} 每次吃碰杠都应弹字`);
    }
    checkPops(pops, "3D");
    for (const lost of await page.evaluate(() => window.lost)) {
      assert.match(lost.text, /^\S+(吃|碰|明杠)牌?优先，你的(吃|碰|明杠)未成立$/);
      assert.equal(lost.events, "none");
      assert.ok(lost.fits, "抢牌提示不应产生滚动溢出");
    }
    // 你胡牌则连庄，否则（包括流局）由下家阿花坐庄。
    const result = await page.locator("article h2").textContent();
    const winners = result === "流局" ? "" : (await page.locator("article p").first().textContent()).split(" · ").at(-1);
    const kept = winners.includes("你");
    // 累计积分：第一局结束即计入，庄家一起保存。
    const firstTotals = await checkFirstTotals(page, kept ? 0 : 1);
    if (winners && !(await winnersOf(page)).some(name => name !== "你")) {
      assert.ok(!pops.some(pop => pop.kind === "win"), "只有自己胡牌时不放烟花");
    }
    // 结算亮牌：每位胡牌者一行，胡牌张加金框；流局不亮牌。仍不出现滚动溢出，「再来一局」可点到。
    const rows = page.locator("article .reveal");
    assert.equal(await rows.count(), winners ? winners.replace(/胡牌$/, "").split("、").length : 0);
    for (const row of await rows.all()) assert.equal(await row.locator(".face.pick").count(), 1);
    await checkReveal(page);
    assert.ok(await page.evaluate(fits), "结算弹窗不应产生滚动溢出");
    await page.getByText("再来一局").scrollIntoViewIfNeeded();
    assert.ok(await page.getByText("再来一局").isVisible());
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
    assert.deepEqual(await badgeTotals(page), firstTotals, "新的一局名牌仍显示累计");
    // 暂停菜单中途重新开局，庄家不变；这局已付的杠钱计入累计（名牌显示的累计 + 本局目前得失原样保留）。
    await press(settings);
    await page.getByRole("dialog").waitFor();
    const midTotals = await badgeTotals(page);
    await press(page.getByRole("button", { name: "重新开局" }));
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(await page.locator(`.${kept ? "s0" : "s1"} .dealer`).count(), 1);
    assert.equal(await page.locator(".dealer").count(), 1);
    assert.equal(await hand.count(), kept ? 14 : 13);
    assert.deepEqual(await badgeTotals(page), midTotals, "中途重开应计入已付的杠钱");
    // 刷新后累计积分和庄家仍在（进行中的那局不恢复）。
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual(await badgeTotals(page), midTotals, "刷新后累计积分仍在");
    assert.equal(await page.locator(`.${kept ? "s0" : "s1"} .dealer`).count(), 1, "刷新后按保存的庄家开局");
    assert.equal(await hand.count(), kept ? 14 : 13);
    await press(settings);
    await press(page.getByText("战绩与复盘"));
    await page.locator(".game-row").waitFor();
    assert.equal(await page.locator(".game-row").count(), 1);
    await press(page.getByRole("dialog", { name: "战绩与复盘" }).getByRole("button", { name: "关闭" }));
    // 积分重置要点两次；庄家不变。
    await press(page.getByRole("button", { name: "积分重置" }));
    assert.deepEqual(await badgeTotals(page), midTotals, "点一次只变成确认，不重置");
    await press(page.getByRole("button", { name: "确认重置" }));
    assert.deepEqual(await badgeTotals(page), [100, 100, 100, 100]);
    assert.deepEqual(Object.values((await storedTotals(page)).scores), [100, 100, 100, 100]);
    assert.equal((await storedTotals(page)).dealer, kept ? 0 : 1, "重置时庄家不变");
    assert.ok(await page.getByRole("button", { name: "积分重置" }).isVisible());
    // 宽数字和 8 字昵称也不产生滚动溢出；3D 名牌完整显示 8 字昵称，不压提示区。
    await page.evaluate(() => {
      localStorage.setItem("queyou.totals.v2",
        JSON.stringify({ scores: { 你: 128, 阿花: -128, 叶师傅: 1024, 雷当: -1024 }, dealer: 0, counted: "" }));
      localStorage.setItem("queyou.name.v1", "一二三四五六七八");
    });
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual(await page.locator(".badge em").allTextContents(), ["128", "-128", "1024", "-1024"]);
    assert.ok(await page.evaluate(fits), "宽的累计分不应产生滚动溢出");
    const wideBadges = await badgeFits(page);
    assert.deepEqual(wideBadges.map(badge => badge.name), ["一二三四五六七八", "阿花·新手", "叶师傅·困难", "雷当·普通"]);
    assert.ok(wideBadges.every(badge => badge.fits && badge.clear), `8 字昵称的 3D 名牌应完整显示且互不遮挡：${JSON.stringify(wideBadges)}`);
    assert.deepEqual(errors, []);
    console.log(`${width}×${height} ${touch ? "触屏" : "鼠标"}：结算及再开局通过`);
    await page.close();
  }
  assert.ok(navChecked > 0, "固定种子应出现提示区动作按钮");
  // WebGL 不可用时回退到二维牌桌：主题、牌型和吉祥话也要生效。
  // 390×844 触屏会旋转；同尺寸的鼠标窗口（拉窄的桌面浏览器）仍用竖屏布局。844×390 触屏校验横拿时弹字与烟花的位置。
  for (const [width, height, touch] of [[1366, 768, false], [844, 390, true], [390, 844, true], [390, 844, false]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type.startsWith("webgl") ? null : get.call(this, type, ...rest);
      };
    });
    await page.addInitScript(installPops);
    await page.addInitScript(() => {
      let seed = 42;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    });
    await page.clock.install();
    await page.goto(server.resolvedUrls.local[0]);
    const hand = page.locator("footer button");
    await hand.first().waitFor();
    assert.equal(await page.locator(".immersive").count(), 0);
    await page.locator(".center").waitFor();
    // 二维名牌同样不显示风位，庄家印章仍在。
    assert.equal(await page.locator(".s0 .badge .dealer").textContent(), "庄");
    for (const text of await page.locator(".badge").allTextContents()) assert.doesNotMatch(text, /[东南西北]/, `名牌不应显示风位：${text}`);
    const blessing = page.locator(".blessing");
    const text = await blessing.textContent();
    assert.ok(blessings.includes(text), `吉祥话应在列表中：${text}`);
    assert.equal(await blessing.evaluate(e => getComputedStyle(e).pointerEvents), "none");
    // 弹窗只在打开时挂载。
    assert.equal(await page.locator("dialog").count(), 0);
    await page.getByRole("button", { name: "外观设置" }).click();
    const look = page.getByRole("dialog", { name: "外观设置" });
    const rotated = touch && height > width;
    assert.deepEqual(await page.evaluate(shellOf), { rotated, exact: true });
    // 弹窗在顶层渲染，单独旋转，居中且整个落在视口内。
    assert.deepEqual(await look.evaluate(placed), [rotated ? "90deg" : "none", true, true]);
    assert.ok(await page.evaluate(fits), "外观弹窗不应产生滚动溢出");
    // 存储失败时提示，但本次打开仍然生效。
    await page.evaluate(() => {
      window.originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    });
    await look.getByRole("radio", { name: "绛紫" }).click();
    await look.getByRole("radio", { name: "黑金" }).click();
    assert.match(await look.getByRole("alert").textContent(), /本地保存失败/);
    assert.deepEqual((await lookOf(page)).slice(0, 2), ["绛紫", "黑金"]);
    assert.ok(await look.getByRole("radio", { name: "黑金" }).isChecked());
    assert.equal(await page.evaluate(() => localStorage.getItem("queyou.look.v1")), null);
    await page.evaluate(() => { Storage.prototype.setItem = window.originalSetItem; });
    await look.getByRole("button", { name: "完成" }).click();
    await look.waitFor({ state: "detached" });
    assert.match(await page.locator(".felt").evaluate(e => getComputedStyle(e).backgroundImage), /rgb\(124, 76, 150\)/);
    assert.match(await page.locator(".rack i").first().evaluate(e => getComputedStyle(e).backgroundImage), /rgb\(58, 58, 62\)/);
    // 战绩弹窗同样单独旋转、居中，不产生滚动溢出。
    await page.getByRole("button", { name: /对手设置/ }).click();
    // 单机昵称：暂停菜单最上面，修剪后保存，不能与电脑同名，回车/失焦提交，立即生效。
    const nickname = "一二三四五六七八";
    const nick = page.getByLabel("你的昵称");
    await nick.fill(" 小明 ");
    await nick.press("Enter");
    assert.equal(await nick.inputValue(), "小明");
    assert.equal(await page.evaluate(() => localStorage.getItem("queyou.name.v1")), "小明");
    await nick.fill("阿花");
    await nick.press("Enter");
    await page.getByText("昵称已被使用。").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("queyou.name.v1")), "小明", "与电脑同名被拒，不保存");
    // 失焦也提交；8 个字的昵称立即显示在名牌上，暂停菜单不产生滚动溢出。
    await nick.fill(nickname);
    await nick.blur();
    assert.equal(await page.evaluate(() => localStorage.getItem("queyou.name.v1")), nickname);
    assert.equal(await page.locator(".s0 .badge > span").evaluate(span => span.firstChild.textContent), nickname);
    assert.ok(await page.evaluate(fits), "有昵称输入的暂停菜单不应产生滚动溢出");
    // 清空输入后失焦：回到「你」并保存，名牌也恢复「你」；之后再设回 8 字昵称供结算、战绩使用。
    await nick.fill("");
    await nick.blur();
    assert.equal(await nick.inputValue(), "你");
    assert.equal(await page.evaluate(() => localStorage.getItem("queyou.name.v1")), "你");
    assert.equal(await page.locator(".s0 .badge > span").evaluate(span => span.firstChild.textContent), "你");
    await nick.fill(nickname);
    await nick.press("Enter");
    assert.equal(await nick.inputValue(), nickname);
    assert.equal(await page.evaluate(() => localStorage.getItem("queyou.name.v1")), nickname);
    await page.getByText("战绩与复盘").click();
    const history = page.getByRole("dialog", { name: "战绩与复盘" });
    assert.deepEqual(await history.evaluate(placed), [rotated ? "90deg" : "none", true, true]);
    assert.ok(await page.evaluate(fits), "战绩弹窗不应产生滚动溢出");
    await history.getByRole("button", { name: "关闭" }).click();
    await page.getByText("继续游戏").click();
    // 二维牌桌的牌就是按钮：选中后向布局上方抬起（旋转时是屏幕右方），点中心仍命中这张牌。
    const before = await hand.last().evaluate(button => button.getBoundingClientRect().toJSON());
    await hand.last().click();
    await hand.last().evaluate(button => button.getAnimations().forEach(animation => animation.finish()));
    const lift = await hand.last().evaluate(liftOf, before);
    assert.ok(lift.lift > 2 && lift.hit, `选中的牌应向上抬起且可点中：${JSON.stringify(lift)}`);
    // 同一局内吉祥话不变。
    await hand.last().click();
    assert.equal(await hand.count(), 13);
    // 刚打出的牌在二维牌河里加金边，全桌只有这一张（3D 模式下二维牌河隐藏，只在这里断言）。
    // 这里的时钟仍在走，电脑可能已经把它吃碰走：那时牌河里没有这张，也没有金边。
    const discards = await page.locator(".s0 .river .face").evaluateAll(faces => faces.map(f => f.className));
    assert.equal(await page.locator(".river .face.latest").count(), discards.length);
    if (discards.length) assert.deepEqual(discards, ["face latest"]);
    await page.clock.runFor(4000);
    assert.equal(await blessing.textContent(), text);
    assert.ok(await page.evaluate(fits));
    // 二维牌桌用同样的固定种子把一局打完：提示区按钮换行/位置与弹字同样受检。
    const navBefore = navChecked;
    for (let i = 0; i < 100; i++) {
      await page.clock.runFor(4000);
      if (await page.getByRole("dialog").isVisible()) break;
      await checkNav(page);
      if (await hand.last().isEnabled()) {
        await hand.last().click();
        await checkNav(page);
        await hand.last().click();
      } else if (await page.locator("nav button").first().isVisible()) {
        await page.locator("nav button").first().click();
      }
    }
    assert.equal(await page.locator("article p b").count(), 4);
    await checkReveal(page);
    assert.ok(navChecked > navBefore, "二维牌桌固定种子应出现提示区动作按钮");
    const pops2 = await page.evaluate(() => window.pops);
    assert.ok(pops2.length > 0, "二维牌桌固定种子应出现弹字");
    checkPops(pops2, "二维");
    const winners2 = await winnersOf(page);
    if (winners2.some(name => name !== nickname)) assert.ok(pops2.some(pop => pop.kind === "win"), "别人胡牌时应在胡牌者手牌中间放烟花彩带");
    else assert.ok(!pops2.some(pop => pop.kind === "win"), "只有自己胡或流局时不放烟花");
    await checkFirstTotals(page, winners2.includes(nickname) ? 0 : 1);
    // 结算里的胡牌行、各家得分行和亮牌行都用昵称。
    const settleTexts = await page.locator("article p").allTextContents();
    assert.ok(settleTexts.some(text => text.startsWith(`东 · ${nickname} `)), `得分行应显示昵称：${settleTexts}`);
    if (winners2.includes(nickname)) {
      if (winners2.length === 1) assert.equal(await page.locator("article p").first().textContent(), `${nickname}胡牌`);
      const revealed = await page.locator("article .reveal > span:first-child").allTextContents();
      assert.ok(revealed.includes(nickname), `亮牌行应显示昵称：${revealed}`);
    }
    assert.ok(await page.evaluate(fits));
    // 二维牌桌：积分重置两步生效；战绩按当时的昵称保存；宽数字不溢出；保存的数据无效时回到 100 并提示。
    await page.getByText("再来一局").click();
    await page.getByRole("button", { name: /对手设置/ }).click();
    await page.getByText("战绩与复盘").click();
    const savedHistory = page.getByRole("dialog", { name: "战绩与复盘" });
    await savedHistory.locator(".game-row").first().click();
    await savedHistory.getByText(nickname).waitFor();
    await savedHistory.getByRole("button", { name: "关闭" }).click();
    await page.getByRole("button", { name: "积分重置" }).click();
    await page.getByRole("button", { name: "确认重置" }).click();
    assert.deepEqual(await badgeTotals(page), [100, 100, 100, 100]);
    await page.getByText("继续游戏").click();
    await page.evaluate(() => localStorage.setItem("queyou.totals.v2",
      JSON.stringify({ scores: { 你: 128, 阿花: -128, 叶师傅: 1024, 雷当: -1024 }, dealer: 3, counted: "" })));
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual(await page.locator(".badge em").allTextContents(), ["128", "-128", "1024", "-1024"]);
    assert.equal(await page.locator(".s3 .dealer").count(), 1, "按保存的庄家开局");
    assert.deepEqual(await page.locator(".badge > span").evaluateAll(spans => spans.map(s => s.firstChild.textContent)),
      [nickname, "阿花", "叶师傅", "雷当"], "刷新后昵称与电脑名仍在");
    assert.ok(await page.evaluate(fits), "宽的累计分不应产生滚动溢出");
    // 8 字昵称 + 宽分数都落在二维名牌框内，名牌不超出布局宽度。
    const badges = await badgeFits(page);
    assert.ok(badges.every(badge => badge.fits && badge.offCenter), `名牌里的昵称与分数不应溢出，也不压中间的状态框：${JSON.stringify(badges)}`);
    await page.evaluate(() => localStorage.setItem("queyou.totals.v2", '{"scores":{"你":1.5}}'));
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual(await badgeTotals(page), [100, 100, 100, 100]);
    await page.getByRole("button", { name: /对手设置/ }).click();
    await page.getByText("不能读取累计积分，已从 100 开始。").waitFor();
    // 没有 v2 时从旧版 v1 按名字迁移并写入 v2，旧版 v1 保留不动。
    await page.evaluate(() => {
      localStorage.removeItem("queyou.totals.v2");
      localStorage.setItem("queyou.totals.v1",
        JSON.stringify({ scores: { 你: 5, 小林: -1, 老周: -2, 阿晴: -2 }, dealer: 1, counted: "" }));
    });
    await page.reload();
    await hand.first().waitFor();
    assert.deepEqual(await badgeTotals(page), [5, -1, -2, -2]);
    assert.equal(await page.locator(".s1 .dealer").count(), 1, "迁移时保留保存的庄家");
    assert.deepEqual(Object.keys((await storedTotals(page)).scores), ["你", "阿花", "叶师傅", "雷当"]);
    assert.notEqual(await page.evaluate(() => localStorage.getItem("queyou.totals.v1")), null, "旧版 v1 保留不动");
    // 保存的昵称无效（与电脑同名）：刷新后回到「你」并提示；旧战绩仍保留当时保存的昵称。
    await page.evaluate(() => localStorage.setItem("queyou.name.v1", "阿花"));
    await page.reload();
    await hand.first().waitFor();
    assert.equal(await page.locator(".s0 .badge > span").evaluate(span => span.firstChild.textContent), "你");
    await page.getByRole("button", { name: /对手设置/ }).click();
    await page.getByText("不能读取昵称，已使用「你」。").waitFor();
    assert.equal(await page.getByLabel("你的昵称").inputValue(), "你");
    await page.getByText("战绩与复盘").click();
    const oldHistory = page.getByRole("dialog", { name: "战绩与复盘" });
    await oldHistory.locator(".game-row").first().click();
    await oldHistory.getByText(nickname).waitFor();
    assert.equal(await page.locator(".s0 .badge > span").evaluate(span => span.firstChild.textContent), "你",
      "当前昵称回到「你」不影响旧战绩里保存的昵称");
    assert.deepEqual(errors, []);
    console.log(`${width}×${height} ${touch ? "触屏" : "鼠标"}二维牌桌：外观与吉祥话通过`);
    await page.close();
  }
  // 自己点炮胡（固定种子 467、同样的出牌策略）：局中改昵称立即生效，结算的胡牌行、得分行和亮牌行都用昵称。
  // 页面加载时会消耗数量随构建方式（开发服务器/构建产物）不同的 Math.random，所以加载完成后才固定种子「重新开局」。
  for (const [width, height] of [[844, 390], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type.startsWith("webgl") ? null : get.call(this, type, ...rest);
      };
    });
    await page.clock.install();
    await page.goto(server.resolvedUrls.local[0]);
    const hand = page.locator("footer button");
    await hand.first().waitFor();
    const nickname = "一二三四五六七八";
    await page.getByRole("button", { name: /对手设置/ }).click();
    const nick = page.getByLabel("你的昵称");
    await nick.fill(nickname);
    await nick.press("Enter");
    // 在同一个 evaluate 里固定种子并点「重新开局」：发牌紧接在点击处理函数中，不会插入其他随机调用。
    await page.evaluate(() => {
      let seed = 467;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
      [...document.querySelectorAll("button")].find(button => button.textContent.trim() === "重新开局").click();
    });
    await page.getByText("继续游戏").waitFor({ state: "detached" });
    assert.deepEqual(await hand.evaluateAll(buttons => buttons.map(button => button.ariaLabel)),
      ["四万", "五万", "九万", "二筒", "八筒", "一条", "一条", "东", "东", "南", "北", "北", "白", "二万"],
      "重新开局应按固定种子发牌");
    assert.equal(await page.locator(".s0 .badge > span").evaluate(span => span.firstChild.textContent), nickname,
      "局中改昵称立即显示在名牌上");
    const step = async () => {
      await page.clock.runFor(4000);
      if (await page.getByRole("dialog").isVisible()) return false;
      if (await hand.last().isEnabled()) {
        await hand.last().click();
        await hand.last().click();
      } else if (await page.locator("nav button").first().isVisible()) {
        await page.locator("nav button").first().click();
      }
      return true;
    };
    for (let i = 0; i < 100; i++) if (!(await step())) break;
    const winners = await winnersOf(page);
    assert.deepEqual(winners, [nickname], "固定种子应让玩家点炮胡");
    const summary = await page.locator("article p").first().textContent();
    assert.match(summary, new RegExp(` · ${nickname}胡牌$`), `胡牌行应显示昵称：${summary}`);
    const settleTexts = await page.locator("article p").allTextContents();
    assert.ok(settleTexts.some(text => text.startsWith(`东 · ${nickname} `)), `得分行应显示昵称：${settleTexts}`);
    assert.deepEqual(await page.locator("article .reveal > span:first-child").allTextContents(), [nickname],
      "亮牌行应显示昵称");
    assert.ok(await page.evaluate(fits), "自己胡牌的结算弹窗不应产生滚动溢出");
    assert.deepEqual(errors, []);
    console.log(`${width}×${height} 触屏：局中改昵称后的自己点炮胡结算通过`);
    await page.close();
  }
  // 专家/大师已取消（#40）：旧的对手设置里这两档读成困难，牌风保留，不提示，也不写回；下拉只剩三档。
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type.startsWith("webgl") ? null : get.call(this, type, ...rest);
      };
    });
    const saved = JSON.stringify({ 1: { level: "大师", style: "速攻" }, 2: { level: "专家", style: "大牌" }, 3: { level: "新手", style: "防守" } });
    await page.addInitScript(text => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem("queyou.opponents.v1", text);
        sessionStorage.setItem("seeded", "1");
      }
    }, saved);
    await page.clock.install();
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator("footer button").first().waitFor();
    assert.deepEqual(await page.locator(".badge .bot-level").allTextContents(), ["·困难", "·困难", "·新手"]);
    await page.getByRole("button", { name: /对手设置/ }).click();
    await page.getByText("继续游戏").waitFor();
    assert.equal(await page.getByText("不能读取对手设置，已使用默认值。").count(), 0, "旧难度不应提示");
    assert.deepEqual(await page.locator("[role=alert]").allTextContents(), []);
    assert.deepEqual(await page.locator(".profiles select").evaluateAll(items => items.map(item => item.value)),
      ["困难", "速攻", "困难", "大牌", "新手", "防守"]);
    for (const name of ["阿花", "叶师傅", "雷当"]) {
      assert.deepEqual(await page.getByLabel(`${name}难度`).locator("option").allTextContents(), ["新手", "普通", "困难"]);
    }
    assert.equal(await page.evaluate(() => localStorage.getItem("queyou.opponents.v1")), saved, "只读取时不写回");
    // 改任一项后整份保存，旧难度随之存成困难。
    await page.getByLabel("雷当牌风").selectOption("均衡");
    assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("queyou.opponents.v1"))),
      { 1: { level: "困难", style: "速攻" }, 2: { level: "困难", style: "大牌" }, 3: { level: "新手", style: "均衡" } });
    // 真正无效的难度仍回到默认值并提示。
    await page.evaluate(() => localStorage.setItem("queyou.opponents.v1",
      JSON.stringify({ 1: { level: "宗师", style: "速攻" }, 2: { level: "普通", style: "大牌" }, 3: { level: "新手", style: "防守" } })));
    await page.reload();
    await page.locator("footer button").first().waitFor();
    await page.getByRole("button", { name: /对手设置/ }).click();
    await page.getByText("不能读取对手设置，已使用默认值。").waitFor();
    assert.deepEqual(errors, []);
    console.log("旧版专家/大师对手设置迁移为困难通过");
    await page.close();
  }
  // PWA 元信息；离线构建还会提供 manifest.webmanifest 与 180px 的 apple-touch-icon。
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator("footer button").first().waitFor();
    const meta = await page.evaluate(async () => ({
      viewport: document.querySelector('meta[name="viewport"]')?.content ?? "",
      capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content ?? "",
      bar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.content ?? "",
      title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content ?? "",
      scheme: document.querySelector('meta[name="color-scheme"]')?.content ?? "",
      icon: document.querySelector('link[rel="apple-touch-icon"]')?.href ?? "",
      body: document.body.style.background,
      bodyColor: getComputedStyle(document.body).backgroundColor,
      source: await (await fetch(location.href)).text(),
    }));
    assert.match(meta.viewport, /viewport-fit=cover/, "viewport 应含 viewport-fit=cover");
    assert.equal(meta.capable, "yes", "apple-mobile-web-app-capable");
    assert.equal(meta.bar, "black-translucent", "apple-mobile-web-app-status-bar-style");
    assert.equal(meta.title, "雀友", "apple-mobile-web-app-title");
    assert.equal(meta.scheme, "dark", "color-scheme");
    assert.ok(meta.icon.endsWith("tile-180.png"), `apple-touch-icon 应指向 tile-180.png：${meta.icon}`);
    assert.ok(/<body[^>]*background:#081f1c/.test(meta.source), "index.html 的 body 应有内联深色背景 #081f1c 防启动白屏");
    assert.equal(meta.body, "var(--bg)", "加载后 body 背景应跟随主题");
    assert.equal(meta.bodyColor, "rgb(8, 31, 28)", "默认主题下 body 背景为翡翠绿底色");
    if (offline) {
      const manifest = await page.evaluate(async () => {
        const link = document.querySelector('link[rel="manifest"]');
        if (!link) return null;
        const res = await fetch(link.href);
        return { ok: res.ok, ...(res.ok ? await res.json() : {}) };
      });
      assert.ok(manifest?.ok, "离线构建应提供 manifest.webmanifest");
      assert.equal(manifest.display, "standalone", "manifest display 仍为 standalone");
      assert.equal(manifest.orientation, "landscape", "manifest orientation 应为 landscape");
      assert.ok(Array.isArray(manifest.display_override) && manifest.display_override[0] === "fullscreen" &&
        manifest.display_override.includes("standalone"),
        `manifest display_override 应含 fullscreen 并以 standalone 兜底：${JSON.stringify(manifest.display_override)}`);
      const icon = await page.evaluate(async href => {
        const res = await fetch(href);
        if (!res.ok) return { ok: false, status: res.status };
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const image = new Image();
        image.src = url;
        await image.decode();
        URL.revokeObjectURL(url);
        return { ok: true, type: blob.type, width: image.naturalWidth, height: image.naturalHeight };
      }, meta.icon);
      assert.deepEqual(icon, { ok: true, type: "image/png", width: 180, height: 180 }, "apple-touch-icon 应为 180px PNG");
    }
    assert.deepEqual(errors, []);
    console.log(`PWA 元信息${offline ? "与离线清单" : ""}通过`);
    await page.close();
  }
  // 安全区模拟：2D 与 3D 的按钮、名牌、弹窗都在安全区内，无滚动溢出。
  for (const [width, height, touch, screen, layout] of safeCases2d) {
    const kind = touch ? "触屏" : "鼠标";
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type.startsWith("webgl") ? null : get.call(this, type, ...rest);
      };
      let seed = 42;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    });
    await page.clock.install();
    await page.goto(server.resolvedUrls.local[0]);
    const hand = page.locator("footer button");
    await hand.first().waitFor();
    await setScreen(page, screen);
    assert.ok(await page.evaluate(fits), "2D 安全区下不应产生滚动溢出");
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 2D 初始 `);
    await addNotice(page);
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 2D 提示 `);
    await removeNotice(page);
    // 选中一张牌：提示区出现「打出」按钮，同样在安全区内。
    await hand.nth(1).click();
    await page.locator("nav button").first().waitFor();
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 2D 选中 `);
    const rotated = touch && height > width;
    const shell = rotated ? { width: height, height: width } : { width, height };
    // 外观弹窗：单独旋转的原生 dialog，仍相对完整视口居中并落在物理安全区内；最大高度扣掉安全区。
    await page.getByRole("button", { name: "外观设置" }).click();
    const look = page.getByRole("dialog", { name: "外观设置" });
    await look.waitFor();
    assert.deepEqual(await look.evaluate(placed), [rotated ? "90deg" : "none", true, true]);
    await assertDialogSafe(look, screen, `${width}×${height} ${kind} 2D 外观弹窗`);
    assertDialogClamp(await clampDialog(look), layout, shell, 460, .94, `${width}×${height} ${kind} 2D 外观弹窗`);
    await page.keyboard.press("Escape");
    await look.waitFor({ state: "detached" });
    // 暂停菜单（.overlay article）在安全区内；其中的战绩弹窗也在物理安全区内。
    await page.getByRole("button", { name: /对手设置/ }).click();
    const menu = page.locator(".overlay article");
    await menu.waitFor();
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 2D 暂停菜单 `);
    await assertOverlayProbe(page, layout, `${width}×${height} ${kind} 2D 暂停菜单 `);
    await menu.getByText("战绩与复盘").click();
    const history = page.getByRole("dialog", { name: "战绩与复盘" });
    await history.waitFor();
    assert.deepEqual(await history.evaluate(placed), [rotated ? "90deg" : "none", true, true]);
    await assertDialogSafe(history, screen, `${width}×${height} ${kind} 2D 战绩弹窗`);
    assertDialogClamp(await clampDialog(history), layout, shell, 720, .96, `${width}×${height} ${kind} 2D 战绩弹窗`);
    await history.getByRole("button", { name: "关闭" }).click();
    await history.waitFor({ state: "detached" });
    await page.getByText("继续游戏").click();
    await page.getByText("继续游戏").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log(`${width}×${height} ${kind} 2D 安全区通过`);
    await page.close();
  }
  // 3D 安全区：HUD 各元素都在安全区内，画布仍全屏，手牌对齐的亮度检查通过。
  for (const [width, height, touch, screen, layout] of safeCases3d) {
    const kind = touch ? "触屏" : "鼠标";
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      let seed = 42;
      Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
      // 记录画布重绘请求（scene.ts 的 paint 用 requestAnimationFrame）。
      window.framesRequested = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = callback => { window.framesRequested++; return raf(callback); };
    });
    await page.clock.install();
    await page.goto(server.resolvedUrls.local[0]);
    const hand = page.locator("footer button");
    await hand.first().waitFor();
    await page.locator(".immersive canvas").waitFor();
    // 先等字体与贴图加载触发的重绘跑完，再清零计数，确保后面数到的是 resize 触发的重绘。
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.clock.runFor(100);
    await page.evaluate(() => { window.framesRequested = 0; });
    await setScreen(page, screen);
    await page.clock.runFor(100);
    // 安全区变化（旋转/切换全屏）时布局尺寸可能不变，画布的 ResizeObserver 不会触发；
    // 必须由 resize 事件触发重绘，不能等到点击手牌后的状态更新。
    assert.ok(await page.evaluate(() => window.framesRequested) > 0,
      "安全区变化后 3D 画布应自行重绘");
    const press = locator => touch ? locator.tap() : locator.click();
    assert.ok(await page.evaluate(fits), "3D 安全区下不应产生滚动溢出");
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 3D 初始 `);
    // 画布保持全屏铺满（布局尺寸等于 #root，屏幕外框等于视口），不给 .scene 加内边距。
    const scene = await page.locator(".immersive canvas").evaluate(el => {
      const root = document.getElementById("root");
      const r = el.getBoundingClientRect();
      return { layout: [el.offsetWidth, el.offsetHeight], root: [root.offsetWidth, root.offsetHeight],
        screen: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
    });
    assert.deepEqual(scene.layout, scene.root, "3D 画布布局尺寸应等于 #root（全屏铺满）");
    assert.deepEqual(scene.screen, [0, 0, width, height], "3D 画布屏幕外框应等于视口");
    await addNotice(page);
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 3D 提示 `);
    await removeNotice(page);
    // 未点选任何牌时画布上的手牌就应与安全区内的按钮对齐（不靠点击触发的重绘）。
    const restBox = await hand.last().boundingBox();
    const restLight = await brightness(page, restBox);
    const restAway = restBox.width > restBox.height
      ? { ...restBox, x: restBox.x + 2 * restBox.width } : { ...restBox, y: restBox.y - 2 * restBox.height };
    const restScenery = await brightness(page, restAway);
    console.log(`${width}×${height} 3D 安全区未选中牌亮度 ${restLight.toFixed(0)}，对照 ${restScenery.toFixed(0)}`);
    assert.ok(restLight > 115 && restLight - restScenery > 30,
      `3D 安全区下画布上的牌应与按钮对齐（亮度 ${restLight.toFixed(0)}，对照 ${restScenery.toFixed(0)}）`);
    // 选中最后一张手牌：画布上的牌按 footer 按钮的布局矩形对齐。
    await press(hand.last());
    await page.clock.runFor(100);
    assert.equal(await hand.last().getAttribute("aria-pressed"), "true");
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 3D 选中 `);
    const box = await hand.last().boundingBox();
    const light = await brightness(page, box);
    const away = box.width > box.height
      ? { ...box, x: box.x + 2 * box.width } : { ...box, y: box.y - 2 * box.height };
    const scenery = await brightness(page, away);
    console.log(`${width}×${height} 3D 安全区选中牌亮度 ${light.toFixed(0)}，对照 ${scenery.toFixed(0)}`);
    assert.ok(light > 115 && light - scenery > 30,
      `3D 安全区下画布上的牌应与按钮对齐（亮度 ${light.toFixed(0)}，对照 ${scenery.toFixed(0)}）`);
    const rotated = touch && height > width;
    const shell = rotated ? { width: height, height: width } : { width, height };
    await press(page.getByRole("button", { name: "外观设置" }));
    const look = page.getByRole("dialog", { name: "外观设置" });
    await look.waitFor();
    assert.deepEqual(await look.evaluate(placed), [rotated ? "90deg" : "none", true, true]);
    await assertDialogSafe(look, screen, `${width}×${height} ${kind} 3D 外观弹窗`);
    assertDialogClamp(await clampDialog(look), layout, shell, 460, .94, `${width}×${height} ${kind} 3D 外观弹窗`);
    await page.keyboard.press("Escape");
    await look.waitFor({ state: "detached" });
    await press(page.getByRole("button", { name: /对手设置/ }));
    const menu = page.locator(".overlay article");
    await menu.waitFor();
    assertSafe(await safeReport(page), layout, `${width}×${height} ${kind} 3D 暂停菜单 `);
    await assertOverlayProbe(page, layout, `${width}×${height} ${kind} 3D 暂停菜单 `);
    await press(menu.getByText("战绩与复盘"));
    const history = page.getByRole("dialog", { name: "战绩与复盘" });
    await history.waitFor();
    assert.deepEqual(await history.evaluate(placed), [rotated ? "90deg" : "none", true, true]);
    await assertDialogSafe(history, screen, `${width}×${height} ${kind} 3D 战绩弹窗`);
    assertDialogClamp(await clampDialog(history), layout, shell, 720, .96, `${width}×${height} ${kind} 3D 战绩弹窗`);
    await press(history.getByRole("button", { name: "关闭" }));
    await history.waitFor({ state: "detached" });
    await press(page.getByText("继续游戏"));
    await page.getByText("继续游戏").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log(`${width}×${height} ${kind} 3D 安全区通过`);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
