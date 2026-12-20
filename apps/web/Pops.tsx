import type { CSSProperties } from "react";
import type { Seat } from "../../packages/engine/score.ts";
import type { CallPop } from "./callPop.ts";
import { layoutMapper } from "./layout.ts";

// 烟花彩带的粒子：固定的伪随机布局（不能用 Math.random：单机发牌和 E2E 的固定种子都依赖它）。
let noise = 20261220;
const next = () => (noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0) / 2 ** 32;
// 主题的金色和红色。
const colors = ["var(--accent)", "var(--metal-2)", "#e8382d", "var(--metal-1)", "#ff6a4d"];
// 三簇烟花：中心相对动画框的偏移（框边长的比例）与开始时间（秒）。每簇 0.9 秒，最后一簇在 1.4 秒前放完。
const bursts = [{ x: 0, y: -.12, delay: 0 }, { x: -.2, y: .04, delay: .25 }, { x: .19, y: -.02, delay: .5 }];
const sparks = bursts.flatMap((burst, i) => Array.from({ length: 14 }, (_, j) => ({
  "--ox": burst.x, "--oy": burst.y, "--a": `${j * 360 / 14 + next() * 12}deg`, "--d": .14 + next() * .08,
  "--c": colors[(i + j) % colors.length], animationDelay: `${burst.delay}s`,
}) as CSSProperties));
// 彩带：从中心向上散开再旋转飘落，1.5 秒内淡出。粒子（含烟花）都留在半个框以内，夹紧到屏幕边时也不被裁掉。
const ribbons = Array.from({ length: 24 }, (_, i) => {
  const delay = next() * .15;
  return {
    "--rx": (next() - .5) * .7, "--ry": -.2 - next() * .25, "--fall": .4 + next() * .25, "--drift": (next() - .5) * .2,
    "--spin": `${(next() > .5 ? 1 : -1) * (360 + next() * 540)}deg`, "--c": colors[i % colors.length],
    animationDelay: `${delay}s`, animationDuration: `${1.5 - delay}s`,
  } as CSSProperties;
});

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// 吃碰杠弹字与胡牌烟花彩带：放在铺满 main 的 .pops 层里，按座位（data-seat 为相对座位 s0–s3）
// 定位到该家手牌中心，坐标由 placePops 写成 .pops 上的 CSS 变量。减少动态效果时不渲染烟花。
export function Pops({ pops, me }: { pops: CallPop[]; me: Seat }) {
  const reduced = pops.some(pop => pop.kind === "win") && reducedMotion();
  return <div className="pops" aria-hidden="true">
    {pops.map(pop => {
      const seat = `s${(pop.seat - me + 4) % 4}`;
      if (pop.kind === "text") {
        return <strong key={pop.id} className="call-pop" data-seat={seat} data-call={pop.text} aria-hidden="true">
          {pop.text}
        </strong>;
      }
      if (reduced) return null;
      return <div key={pop.id} className="call-pop win" data-seat={seat} data-call={pop.text} aria-hidden="true">
        {sparks.map((style, i) => <i key={i} style={style}/>)}
        {ribbons.map((style, i) => <b key={i} style={style}/>)}
      </div>;
    })}
  </div>;
}

// 测量各家手牌中心，写成 .pops 上的 --s0x/--s0y…（相对 .pops 左上角的布局像素）。
// 自己：footer 里暗手按钮的外框（2D 与 3D 相同）；2D 对手：.rack 的外框；3D 对手：scene 投影的坐标。
// 夹紧到屏幕内由 CSS 完成（按弹字字号或动画框边长）。
export function placePops(main: HTMLElement, anchors3d?: ({ x: number; y: number } | undefined)[]) {
  const layer = main.querySelector<HTMLElement>(":scope > .pops");
  if (!layer?.childElementCount) return;
  const box = layoutMapper(main);
  const origin = box(layer);
  const set = (side: number, x: number, y: number) => {
    layer.style.setProperty(`--s${side}x`, `${x}px`);
    layer.style.setProperty(`--s${side}y`, `${y}px`);
  };
  const hand = [...main.querySelectorAll(":scope > footer > button")].map(box);
  if (hand.length) {
    const left = Math.min(...hand.map(b => b.left)), right = Math.max(...hand.map(b => b.left + b.width));
    const top = Math.min(...hand.map(b => b.top)), bottom = Math.max(...hand.map(b => b.top + b.height));
    set(0, (left + right) / 2 - origin.left, (top + bottom) / 2 - origin.top);
  }
  for (const side of [1, 2, 3]) {
    if (anchors3d) {
      const point = anchors3d[side];
      // 画布与 .pops 都铺满 main（inset: 0），画布坐标即 .pops 内坐标。
      if (point) set(side, point.x, point.y);
      continue;
    }
    const rack = main.querySelector(`.s${side} > .rack`);
    if (!rack) continue;
    const r = box(rack);
    set(side, r.left + r.width / 2 - origin.left, r.top + r.height / 2 - origin.top);
  }
}
