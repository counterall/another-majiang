import { blessings } from "../apps/web/look.ts";

// 霞鹜文楷子集包含的字。凡是用 "LXGW WenKai Queyou" 字体显示的新文字，都要先加进这里，
// 再运行 `npm run font` 重新生成 apps/web/fonts/lxgw-wenkai-queyou.woff2；
// 缺字会回退到系统字体。吉祥话直接取自 look.ts。
export const glyphs = [
  "雀友经典麻将单机局域网外观",
  // 吃碰杠弹字与结算（含界面改进 PR 2 预留：按钮牌名、胡牌手牌）。
  "吃碰杠胡过打出自摸胡牌流局放炮听明暗补庄家东南西北中发白",
  "一二三四五六七八九万筒条",
  "0123456789+-·×：，",
  ...blessings,
].join("");
